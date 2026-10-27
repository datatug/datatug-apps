/**
 * Page-scoped ordinary `/1` walkthrough route coordinator.
 *
 * One owner per rendered walkthrough page: it reads the declaration from the
 * declaring project, admits the chapter access gate before any readiness/target
 * read, restores the same tab's progress and pointer, and exposes signal-based
 * state for the route page (and, later, the persistent shell). Every async
 * continuation is generation-fenced and aborted on the next load; a late
 * project, ref or auth answer can never restore a previous private view.
 *
 * It never executes SQL/Checks/HTTP, never marks a step complete, never emits
 * analytics and never resets a board session.
 */
import {
  DestroyRef,
  InjectionToken,
  Injectable,
  computed,
  inject,
  signal,
} from '@angular/core';
import { ActivatedRoute, Router, type ParamMap } from '@angular/router';
import { tabStorage } from '@datatug/product-profiles';
import type { WalkthroughActivitySubscription } from '@datatug/product-profiles/tab-runtime';
import {
  equalProjectRef,
  isValidProjectRef,
  type IProjectRef,
} from '../core/project-context';
import {
  routingParamProjectId,
  routingParamSpaceId,
  routingParamStoreId,
} from '../core/datatug-routing-params';
import { readProjectApiQuery } from '../nav/project-api-routing';
import { projectPageHref, withQuery } from '../nav/project-page-href';
import { ProductActivityService } from '../services/product-activity.service';
import {
  WALKTHROUGH_STATE_REJECTED_WARNING,
  WalkthroughStateStore,
  type WalkthroughCapture,
  type WalkthroughMode,
  type WalkthroughProgress,
  type WalkthroughProgressBaseline,
  type WalkthroughProgressStore,
} from './walkthrough-state';
import {
  evaluateWalkthroughCondition,
  type WalkthroughConditionEvidence,
  type WalkthroughEvaluationContext,
  type WalkthroughReadinessStatus,
} from './walkthrough-condition-evaluator';
import {
  WALKTHROUGH_ID_PATTERN,
  parseWalkthroughDeclaration,
} from './walkthrough-declaration';
import type {
  WalkthroughChapter,
  WalkthroughDeclaration,
  WalkthroughStep,
} from './walkthrough-contract';
import type { WalkthroughIssue } from './walkthrough-error';
import {
  evaluateWalkthroughChapterAccess,
  resolveWalkthroughChapter,
  walkthroughChapterRequirement,
  walkthroughReadiness,
  walkthroughReadinessBlockedStepIds,
  walkthroughReadinessNotice,
  type WalkthroughAccessDecision,
  type WalkthroughAssetExistence,
} from './walkthrough-access';
import { WalkthroughReadinessService } from './walkthrough-readiness.service';
import {
  WALKTHROUGH_TRAINING_COPY,
  WALKTHROUGH_TRAINING_COPY_OWNER_DEPENDENCY,
  type WalkthroughTrainingCopyAvailability,
} from './walkthrough-training-copy';
import {
  WalkthroughSourceReaderService,
  type WalkthroughSourceRefusalReason,
} from './walkthrough-source-reader.service';
import {
  GITHUB_AUTHORITY_CHANGED_EVENT,
  GITHUB_SIGNED_OUT_EVENT,
} from '../services/repo/github/github-user-token';

/** The one bounded tab store, shared by every walkthrough route in this app tab. */
export const WALKTHROUGH_TAB_STORE = new InjectionToken<WalkthroughStateStore>(
  'WALKTHROUGH_TAB_STORE',
  {
    providedIn: 'root',
    factory: () => new WalkthroughStateStore(tabStorage()),
  },
);

export type WalkthroughPagePhase = 'loading' | 'ready' | 'error';

export type WalkthroughChapterStatus =
  | 'not-started'
  | 'in-progress'
  | 'complete';

export interface WalkthroughChapterRow {
  readonly chapter: WalkthroughChapter;
  readonly requirement: 'anonymous' | 'signed-in' | 'training-copy' | 'unknown';
  readonly status: WalkthroughChapterStatus;
  /** Declared steps of this chapter. */
  readonly stepCount: number;
  /** Genuinely completed steps; skipped steps are never counted here. */
  readonly completedStepCount: number;
  /** Skipped steps, shown separately from completion. */
  readonly skippedStepCount: number;
}

export type WalkthroughStepStatus = 'pending' | 'complete' | 'skipped';

export interface WalkthroughStepRow {
  readonly step: WalkthroughStep;
  readonly status: WalkthroughStepStatus;
  /** The eligible cursor of the current mode (guided or explore). */
  readonly next: boolean;
  /** Marked, not skipped/completed, while the readiness prerequisite is unmet. */
  readonly blocked: boolean;
  readonly needsNewer: boolean;
}

export type WalkthroughPageFailure =
  | { readonly kind: 'invalid-address'; readonly message: string }
  | {
      readonly kind: 'source';
      readonly reason: WalkthroughSourceRefusalReason;
      readonly message: string;
    }
  | {
      readonly kind: 'declaration';
      readonly newerClient: boolean;
      readonly issues: readonly WalkthroughIssue[];
    }
  | {
      readonly kind: 'chapter-not-found';
      readonly chapterId: string;
      readonly message: string;
    }
  | { readonly kind: 'unexpected'; readonly message: string };

export interface WalkthroughResumePointer {
  readonly chapterId: string;
  readonly title: string;
  readonly mode: WalkthroughMode;
}

/**
 * The admitted page context one activity fact is evaluated and applied against.
 * It is captured and rechecked inside one synchronous handler, so it is module
 * private and never a handle a caller may hold across other work.
 */
interface ActivityContext {
  readonly generation: number;
  readonly identity: string;
  readonly credentialGeneration: number;
  readonly declaration: WalkthroughDeclaration;
  readonly chapter: WalkthroughChapter;
  readonly mode: WalkthroughMode;
  /** The eligible cursor step ID, or `''` when no declared step remains. */
  readonly cursorStepId: string;
  readonly declaringProject: IProjectRef;
  readonly resolvedProject: IProjectRef;
  readonly readiness: WalkthroughAssetExistence | undefined;
  readonly progress: WalkthroughProgressStore;
  /** The progress copy and opaque token this context was taken from. */
  readonly baseline: WalkthroughProgressBaseline;
}

const GUIDED = 'guided';
const EXPLORE = 'explore';

/** The identity of a visitor with no authenticated principal. */
export const WALKTHROUGH_ANONYMOUS_IDENTITY = 'anonymous';

/** A query source qualifier that could not be read at all. */
const INVALID_SOURCE_KEY = '\u0000invalid-source';

export type WalkthroughTerminal = 'complete' | 'consumed';

function sourceQualifierKey(
  ref: Pick<IProjectRef, 'projectApi' | 'branch'>,
): string {
  return `${ref.projectApi ?? ''}\u0000${ref.branch ?? ''}`;
}

function snapshotProject(ref: IProjectRef): IProjectRef {
  return {
    storeId: ref.storeId,
    projectId: ref.projectId,
    ...(ref.spaceID === undefined ? {} : { spaceID: ref.spaceID }),
    ...(ref.projectApi === undefined ? {} : { projectApi: ref.projectApi }),
    ...(ref.branch === undefined ? {} : { branch: ref.branch }),
  };
}

/**
 * The opaque identity of one navigation this coordinator issued. It travels in
 * the router's own transient `NavigationExtras.info` (never in the URL, history
 * state, storage or a log) and is compared by object identity only, so a real
 * visitor navigation can never be mistaken for the coordinator's own echo.
 */
interface SelfNavigationToken {
  readonly selfNavigation: true;
}

/**
 * What one issued navigation was for, bound to the context that issued it. Only
 * the reload this exact navigation caused may carry a retained presentation, and
 * only while this identity, credential generation, address, chapter and
 * declaration revision still hold.
 */
interface SelfNavigationRecord {
  readonly issuedGeneration: number;
  readonly identity: string;
  readonly credentialGeneration: number;
  readonly walkthroughId: string;
  readonly chapterId: string;
  readonly declaringProject: IProjectRef | undefined;
  readonly resolvedProject: IProjectRef | undefined;
  /** The declaration revision of the issuing context; never another revision. */
  readonly revision: string;
}

function routeParams(route: ActivatedRoute): Record<string, string> {
  const params: Record<string, string> = {};
  for (const snapshot of route.snapshot.pathFromRoot) {
    Object.assign(params, snapshot.params);
  }
  return params;
}

function modeOf(raw: string | null): WalkthroughMode | undefined {
  return raw === GUIDED || raw === EXPLORE ? raw : undefined;
}

function chapterHasMode(
  chapter: WalkthroughChapter,
  mode: WalkthroughMode,
): boolean {
  return chapter.steps.some((step) => step.modes.includes(mode));
}

function chapterStatus(
  chapter: WalkthroughChapter,
  progress: WalkthroughProgress,
): WalkthroughChapterStatus {
  const total = chapter.steps.length;
  if (total === 0) return 'not-started';
  const completed = chapter.steps.filter((step) =>
    progress.completed.includes(step.id),
  ).length;
  // Only genuinely completed steps may claim completion; skipping every step
  // consumes the chapter but never completes it.
  if (completed === total) return 'complete';
  const skipped = chapter.steps.some((step) =>
    progress.skipped.includes(step.id),
  );
  return completed > 0 || skipped ? 'in-progress' : 'not-started';
}

function chapterRow(
  chapter: WalkthroughChapter,
  progress: WalkthroughProgress,
): WalkthroughChapterRow {
  return {
    chapter,
    requirement: walkthroughChapterRequirement(chapter),
    status: chapterStatus(chapter, progress),
    stepCount: chapter.steps.length,
    completedStepCount: chapter.steps.filter((step) =>
      progress.completed.includes(step.id),
    ).length,
    skippedStepCount: chapter.steps.filter((step) =>
      progress.skipped.includes(step.id),
    ).length,
  };
}

/**
 * The chapter prerequisite as the evaluator's readiness answer. A chapter that
 * declares none is `not-required`; a declared one is `ready` only for a genuine
 * `exists`, and otherwise `blocked` with the owner's own answer, so
 * `unavailable` is never read as existence.
 */
function evaluatorReadiness(
  chapter: WalkthroughChapter,
  existence: WalkthroughAssetExistence | undefined,
): WalkthroughReadinessStatus {
  if (walkthroughReadiness(chapter) === undefined) {
    return { kind: 'not-required' };
  }
  return existence?.kind === 'exists'
    ? { kind: 'ready' }
    : { kind: 'blocked', existence: existence ?? { kind: 'unavailable' } };
}

function stepStatus(
  step: WalkthroughStep,
  progress: WalkthroughProgress,
): WalkthroughStepStatus {
  if (progress.completed.includes(step.id)) return 'complete';
  if (progress.skipped.includes(step.id)) return 'skipped';
  return 'pending';
}

/**
 * The first step of one chapter that is eligible in `mode` and neither
 * completed nor skipped. This is only the entry fallback; it never overrides an
 * explicit stored cursor.
 */
function firstUnconsumedStepId(
  chapter: WalkthroughChapter,
  progress: Pick<WalkthroughProgress, 'completed' | 'skipped'>,
  mode: WalkthroughMode,
): string {
  const consumed = new Set([...progress.completed, ...progress.skipped]);
  return (
    chapter.steps.find(
      (step) => step.modes.includes(mode) && !consumed.has(step.id),
    )?.id ?? ''
  );
}

/**
 * The eligible cursor of one chapter and mode; never another chapter's cursor.
 * A stored cursor declared in this chapter and eligible in this mode is
 * preserved even when that step is completed or skipped, so an explicit
 * Previous/revisit position survives a reload. Only an absent cursor, or one
 * that left this chapter or is not eligible in this mode, falls back to the
 * first step neither completed nor skipped. All-consumed is the honest empty
 * cursor: it never points back at a step the tab did not select.
 */
export function chapterCursorStepId(
  chapter: WalkthroughChapter,
  progress: Pick<WalkthroughProgress, 'cursor' | 'completed' | 'skipped'>,
  mode: WalkthroughMode,
): string {
  const eligible = chapter.steps.filter((step) => step.modes.includes(mode));
  if (eligible.length === 0) return '';
  if (
    progress.cursor !== null &&
    eligible.some((step) => step.id === progress.cursor)
  ) {
    return progress.cursor;
  }
  return firstUnconsumedStepId(chapter, progress, mode);
}

/**
 * The chapter a Guided base URL (`?mode=guided` on the walkthrough index)
 * opens: the chapter declaring this walkthrough's stored cursor when that step
 * is eligible in Guided mode, even when it is completed or skipped; otherwise
 * the first chapter with a Guided step neither completed nor skipped; otherwise
 * the preferred (active-pointer) or first Guided chapter as the honest
 * all-consumed terminal. The active pointer is only a terminal hint: it never
 * substitutes for an eligible stored cursor or the first-unconsumed fallback.
 * It never writes a cursor or prunes another chapter's progress.
 */
function guidedEntryChapter(
  declaration: WalkthroughDeclaration,
  progress: WalkthroughProgress,
  preferredChapterId: string | undefined,
): WalkthroughChapter | undefined {
  if (progress.cursor !== null) {
    for (const chapter of declaration.chapters) {
      if (
        chapter.steps.some(
          (step) =>
            step.id === progress.cursor && step.modes.includes(GUIDED),
        )
      ) {
        return chapter;
      }
    }
  }
  const unfinished = declaration.chapters.find(
    (chapter) => firstUnconsumedStepId(chapter, progress, GUIDED) !== '',
  );
  if (unfinished !== undefined) return unfinished;
  const preferred =
    preferredChapterId === undefined
      ? undefined
      : resolveWalkthroughChapter(declaration.chapters, preferredChapterId);
  if (preferred !== undefined && chapterHasMode(preferred, GUIDED)) {
    return preferred;
  }
  return declaration.chapters.find((chapter) =>
    chapterHasMode(chapter, GUIDED),
  );
}

@Injectable()
export class WalkthroughRouteCoordinator {
  /**
   * A route-level provider's own ActivatedRoute is the router root route; the
   * page binds its matched child here before the first load.
   */
  readonly #injectedRoute = inject(ActivatedRoute, { optional: true });
  #route?: ActivatedRoute;
  #installed = false;

  readonly #store = inject(WALKTHROUGH_TAB_STORE);
  readonly #reader = inject(WalkthroughSourceReaderService);
  readonly #readiness = inject(WalkthroughReadinessService);
  readonly #trainingCopies = inject(WALKTHROUGH_TRAINING_COPY);
  readonly #router = inject(Router);
  readonly #destroyRef = inject(DestroyRef);
  readonly #activity = inject(ProductActivityService);

  readonly phase = signal<WalkthroughPagePhase>('loading');
  readonly failure = signal<WalkthroughPageFailure | undefined>(undefined);
  readonly declaration = signal<WalkthroughDeclaration | undefined>(undefined);
  readonly chapter = signal<WalkthroughChapter | undefined>(undefined);
  readonly walkthroughId = signal('');
  readonly chapterId = signal('');
  readonly mode = signal<WalkthroughMode>(EXPLORE);
  readonly chapters = signal<readonly WalkthroughChapterRow[]>([]);
  readonly steps = signal<readonly WalkthroughStepRow[]>([]);
  readonly cursorStepId = signal('');
  readonly access = signal<WalkthroughAccessDecision | undefined>(undefined);
  readonly readiness = signal<WalkthroughAssetExistence | undefined>(undefined);
  readonly readinessNotice = signal<string | undefined>(undefined);
  readonly trainingCopy = signal<
    WalkthroughTrainingCopyAvailability | undefined
  >(undefined);
  readonly trainingCopyBusy = signal(false);
  readonly declaringProject = signal<IProjectRef | undefined>(undefined);
  readonly resolvedProject = signal<IProjectRef | undefined>(undefined);
  readonly storageWarning = signal<string | undefined>(undefined);
  readonly resume = signal<WalkthroughResumePointer | undefined>(undefined);
  /** The current principal, `user:<uid>` or the anonymous identity. */
  readonly identity = signal(WALKTHROUGH_ANONYMOUS_IDENTITY);
  /** The chapter this one continues from, when the declaration still has it. */
  readonly prerequisiteChapter = computed(() => {
    const declaration = this.declaration();
    const chapter = this.chapter();
    if (!declaration || !chapter || chapter.continuesFrom === '') {
      return undefined;
    }
    return resolveWalkthroughChapter(
      declaration.chapters,
      chapter.continuesFrom,
    );
  });
  /**
   * The honest terminal of the current chapter/mode: every eligible step is
   * completed, or every eligible step is consumed with at least one skip. It
   * never navigates and never turns a skip into a completion.
   */
  readonly terminal = computed<WalkthroughTerminal | undefined>(() => {
    const rows = this.steps();
    const mode = this.mode();
    const eligible = rows.filter((row) => row.step.modes.includes(mode));
    if (eligible.length === 0) return undefined;
    if (eligible.some((row) => row.status === 'pending')) return undefined;
    return eligible.every((row) => row.status === 'complete')
      ? 'complete'
      : 'consumed';
  });

  readonly loading = computed(() => this.phase() === 'loading');
  readonly chapterRequirement = computed(() => {
    const chapter = this.chapter();
    return chapter ? walkthroughChapterRequirement(chapter) : undefined;
  });
  readonly guidedAvailable = computed(() => {
    const chapter = this.chapter();
    return chapter ? chapterHasMode(chapter, GUIDED) : false;
  });
  readonly indexHref = computed(() => {
    const project = this.resolvedProject();
    const id = this.walkthroughId();
    return project && id ? projectPageHref(project, ['walkthrough', id]) : '/';
  });
  readonly projectHref = computed(() => {
    const project = this.resolvedProject();
    return project ? projectPageHref(project) : '/';
  });
  readonly previousChapter = computed(() =>
    this.#neighbourChapter(-1),
  );
  readonly nextChapter = computed(() => this.#neighbourChapter(1));

  #signedIn = false;
  #resolved?: IProjectRef;
  #progress?: WalkthroughProgressStore;
  #generation = 0;
  #controller?: AbortController;
  /** The source qualifiers (`projectApi`/`branch`) of the last load. */
  #sourceKey = '';
  /**
   * The newest presentation (`?mode=`) query observed for the admitted load of
   * the current generation, from the source wait through any deferred
   * canonicalization, training-copy resolve and readiness check. A same-source
   * query-only navigation cannot re-enter `#load`, so every later seam
   * reconciles this value instead of the mode captured in its initial route
   * snapshot. A source, identity or disposal change fences the generation and
   * clears it.
   */
  #pendingPresentation:
    | {
        readonly generation: number;
        readonly walkthroughId: string;
        readonly identity: string;
        readonly credentialGeneration: number;
        readonly raw: string | null;
      }
    | undefined;
  /**
   * The navigations this coordinator itself issued, each under its own opaque
   * token. A query echo is ignored only while the router is executing the very
   * navigation that token was issued for, so a genuine visitor navigation to the
   * same mode/address is still a real presentation choice. A reload may carry
   * the retained presentation across only when it is the exact navigation
   * recorded here and that record's whole context is still current.
   */
  readonly #selfNavigations = new Map<
    SelfNavigationToken,
    SelfNavigationRecord
  >();
  /** Changes on a same-uid credential authority event, never on a plain reload. */
  #credentialGeneration = 0;
  #suspended = false;
  #destroyed = false;
  #ownerEventsBound = false;
  #activitySubscription?: WalkthroughActivitySubscription;

  public constructor() {
    // A same-uid credential change never changes the Firebase uid, so the page's
    // auth stream cannot carry it; both GitHub authority events own their own
    // fencing here. No token, fingerprint or payload is read.
    try {
      globalThis.addEventListener?.(GITHUB_SIGNED_OUT_EVENT, this.#onSignedOut);
      globalThis.addEventListener?.(
        GITHUB_AUTHORITY_CHANGED_EVENT,
        this.#onAuthorityChanged,
      );
      this.#ownerEventsBound = true;
    } catch {
      this.#ownerEventsBound = false;
    }
    // The one ordinary-activity bridge: this page owner listens to the app-root
    // bus and applies each fact to the progress it already owns. No queue,
    // history, logging or second state owner.
    this.#activitySubscription = this.#activity.subscribe((activity) => {
      this.#applyEvidence({ kind: 'activity', activity });
    });
    this.#destroyRef.onDestroy(() => this.destroy());
  }

  readonly #onSignedOut = (): void => {
    this.setIdentity(WALKTHROUGH_ANONYMOUS_IDENTITY);
  };

  readonly #onAuthorityChanged = (): void => {
    this.#invalidateCredential();
  };

  /** Binds the page's matched child route before the first `load()`. */
  public bindRoute(route: ActivatedRoute): void {
    this.#route ??= route;
  }

  /**
   * The page's current principal (`user:<uid>` or anonymous). Every genuine
   * change — including user A to user B while both are authenticated — fences
   * the old private context, clears it synchronously and reloads.
   */
  public setIdentity(identity: string): void {
    const next = identity === '' ? WALKTHROUGH_ANONYMOUS_IDENTITY : identity;
    if (this.identity() === next) return;
    this.identity.set(next);
    this.#signedIn = next !== WALKTHROUGH_ANONYMOUS_IDENTITY;
    if (!this.#installed || this.#suspended || this.#destroyed) return;
    this.#invalidateAndReload();
  }

  /** Applies a `?mode=` restored by Back/Forward without re-reading the declaration. */
  public applyRouteMode(raw: string | null): void {
    if (this.#isSelfNavigationEcho()) {
      // The router is running exactly the navigation this coordinator issued.
      // Its own query echo never overwrites the newest presentation a visitor
      // chose while that navigation was still in flight. A user navigation to
      // the same mode/address is a different router navigation, and is real.
      return;
    }
    const chapter = this.chapter();
    if (!chapter) {
      if (this.phase() === 'loading') {
        // The declaration is still being read: retain the newest presentation
        // query so the admitted load of this same source reconciles it instead
        // of publishing the mode captured before the navigation.
        this.#retainPresentation(raw);
        return;
      }
      // A Guided base URL on the ready index is not a presentation-only change.
      if (raw === GUIDED) void this.load();
      return;
    }
    const requested = modeOf(raw);
    const next: WalkthroughMode =
      requested !== undefined && chapterHasMode(chapter, requested)
        ? requested
        : EXPLORE;
    // An in-flight admitted load and a training-copy gate both have a later
    // continuation that must use the newest presentation. A settled allowed
    // chapter switches below; a settled other gate keeps its existing behavior.
    if (
      this.phase() === 'loading' ||
      this.access()?.kind === 'training-copy'
    ) {
      this.#retainPresentation(raw);
    }
    if (this.access()?.kind === 'allowed') {
      if (next !== this.mode()) this.#switchMode(next);
      if (raw !== null && raw !== next) {
        this.#navigateOwnQuery({ mode: next });
      }
    }
  }

  /**
   * Applies a query-only navigation. A `projectApi`/`branch` change is a real
   * source/transport change and reloads (refusing an invalid qualifier); a
   * `?mode=` change stays a lightweight mode switch.
   */
  public applyRouteQuery(query: ParamMap): void {
    let nextKey: string;
    try {
      nextKey = sourceQualifierKey(readProjectApiQuery(query));
    } catch {
      nextKey = INVALID_SOURCE_KEY;
    }
    if (nextKey !== this.#sourceKey) {
      void this.load();
      return;
    }
    this.applyRouteMode(query.get('mode'));
  }

  /**
   * The visitor's explicit intent for the step this page currently shows. It is
   * the only producer of an `acknowledged` fact: no activity signal can stand in
   * for it, and the evaluator still refuses it unless it names the admitted
   * cursor.
   */
  public acknowledgeCurrentStep(): void {
    const stepId = this.cursorStepId();
    if (stepId === '') return;
    this.#applyEvidence({ kind: 'acknowledged', stepId });
  }

  /** Ionic has kept this page alive but left it: show no private content. */
  public suspend(): void {
    if (this.#destroyed) return;
    this.#suspended = true;
    this.#fence();
    this.#resetSurface();
    this.phase.set('loading');
  }

  /** A cached page is visible again: re-read under the current identity. */
  public reenter(): void {
    if (this.#destroyed) return;
    const wasSuspended = this.#suspended;
    this.#suspended = false;
    if (wasSuspended) void this.load();
  }

  public async load(): Promise<void> {
    if (this.#destroyed || this.#suspended) return;
    const generation = ++this.#generation;
    this.#controller?.abort();
    const controller = new AbortController();
    this.#controller = controller;
    try {
      await this.#load(generation, controller);
    } catch {
      if (generation === this.#generation && !controller.signal.aborted) {
        this.#fail({
          kind: 'unexpected',
          message: 'This walkthrough could not be opened.',
        });
      }
    }
  }

  async #load(
    generation: number,
    controller: AbortController,
  ): Promise<void> {
    const route = this.#route ?? this.#injectedRoute ?? undefined;
    if (!route) return;
    this.#route = route;
    this.#installed = true;
    const alive = (): boolean =>
      generation === this.#generation && !controller.signal.aborted;

    // The actual router navigation this load belongs to, captured while the
    // router still executes it. Only the exact recorded coordinator navigation
    // may carry a retained presentation across a reload it caused.
    const selfNavigation = this.#currentSelfNavigation();

    // A presentation query retained for a different source, walkthrough or
    // user navigation belongs to that older context only; the carry decision
    // is made once this load's started address and declaration are known below.
    this.#resetSurface();
    this.phase.set('loading');

    const snapshot = route.snapshot;
    const params = routeParams(route);
    const rawId = snapshot.paramMap.get('walkthroughId') ?? '';
    const rawChapter = snapshot.paramMap.get('chapterId') ?? '';
    this.walkthroughId.set(rawId);
    this.chapterId.set(rawChapter);

    const storeId = params[routingParamStoreId] ?? '';
    const projectId = params[routingParamProjectId] ?? '';
    const spaceId = params[routingParamSpaceId];
    let routed: IProjectRef;
    try {
      routed = {
        storeId,
        projectId,
        ...(spaceId === undefined || spaceId === ''
          ? {}
          : { spaceID: spaceId }),
        ...readProjectApiQuery(snapshot.queryParamMap),
      };
    } catch {
      this.#sourceKey = INVALID_SOURCE_KEY;
      this.#fail({
        kind: 'invalid-address',
        message: 'This address is not a valid project address.',
      });
      return;
    }
    this.#sourceKey = sourceQualifierKey(routed);
    if (!isValidProjectRef(routed)) {
      this.#fail({
        kind: 'invalid-address',
        message: 'This address is not a valid project address.',
      });
      return;
    }
    this.#resolved = snapshotProject(routed);
    this.resolvedProject.set(this.#resolved);
    if (!WALKTHROUGH_ID_PATTERN.test(rawId)) {
      this.#fail({
        kind: 'invalid-address',
        message: 'This address does not name a valid walkthrough.',
      });
      return;
    }

    const pointerRead = this.#store.readActivePointer();
    this.#mergeWarning(pointerRead.warning);
    const pointer =
      pointerRead.status === 'found' ? pointerRead.pointer : undefined;
    let declaring = snapshotProject(routed);
    if (
      pointer !== undefined &&
      pointer.walkthroughId === rawId &&
      equalProjectRef(pointer.resolvedProject, routed) &&
      !equalProjectRef(pointer.declaringProject, routed)
    ) {
      declaring = snapshotProject(pointer.declaringProject);
    }
    this.declaringProject.set(declaring);
    // The declaring origin this load started from, before the reader's own
    // normalization: a carry record is issued against this same value.
    const startedDeclaring = snapshotProject(declaring);

    const source = await this.#reader.read({
      project: declaring,
      walkthroughId: rawId,
      signal: controller.signal,
    });
    if (!alive()) return;
    if (source.kind === 'unavailable') {
      this.#fail({
        kind: 'source',
        reason: source.reason,
        message: source.message,
      });
      return;
    }
    declaring = source.declaringProject;
    this.declaringProject.set(declaring);

    const parsed = parseWalkthroughDeclaration(rawId, source.bytes);
    if (!alive()) return;
    if (!parsed.accepted || parsed.definition === undefined) {
      this.#fail({
        kind: 'declaration',
        newerClient: parsed.newerClient,
        issues: parsed.issues,
      });
      return;
    }
    const declaration = parsed.definition;
    this.declaration.set(declaration);

    let chapter: WalkthroughChapter | undefined;
    if (rawChapter !== '') {
      chapter = resolveWalkthroughChapter(declaration.chapters, rawChapter);
      if (chapter === undefined) {
        this.#fail({
          kind: 'chapter-not-found',
          chapterId: rawChapter,
          message: `This walkthrough has no chapter "${rawChapter}".`,
        });
        return;
      }
    }

    // Only the reload caused by the exact coordinator navigation recorded here
    // may carry the retained presentation across generations; every other
    // source, chapter, project or principal change drops it and follows the
    // address it actually named.
    this.#carryPresentation(generation, selfNavigation, {
      routed,
      declaring: startedDeclaring,
      walkthroughId: rawId,
      chapterId: chapter?.id ?? '',
      revision: declaration.revision,
    });

    // Reconcile the newest presentation query for this same admitted source:
    // a query-only mode navigation during the source wait cannot re-enter this
    // load, so its retained value wins over the initial route snapshot. A
    // source/identity/disposal change already fenced this generation above.
    const rawMode = this.#takePendingPresentation(
      generation,
      snapshot.queryParamMap.get('mode'),
    );
    let mode: WalkthroughMode = chapter
      ? this.#modeFor(chapter, rawMode, pointer, rawId, declaring, routed)
      : EXPLORE;
    this.mode.set(mode);

    if (chapter !== undefined) {
      this.chapterId.set(chapter.id);
      this.chapter.set(chapter);
      // A former id or an unsupported/invalid explicit mode is replaced before
      // the access gate and before any readiness read. A query-only
      // canonicalization may reuse this very component (no new paramMap), so
      // the admitted load continues here instead of waiting for a reload.
      const addressedMode =
        this.#route?.snapshot.queryParamMap.get('mode') ?? rawMode;
      if (
        rawChapter !== chapter.id ||
        (addressedMode !== null && addressedMode !== mode)
      ) {
        await this.#navigateToChapter(
          startedDeclaring,
          routed,
          rawId,
          chapter.id,
          mode,
          true,
        );
        if (!alive()) return;
        // A presentation the visitor chose while the canonicalization
        // navigation was in flight is newer than the address it just replaced.
        mode = this.#adoptPresentation(chapter, mode);
        const settledMode =
          this.#route?.snapshot.queryParamMap.get('mode') ?? mode;
        if (settledMode !== mode) {
          await this.#navigateToChapter(
            startedDeclaring,
            routed,
            rawId,
            chapter.id,
            mode,
            true,
          );
          if (!alive()) return;
          mode = this.#adoptPresentation(chapter, mode);
        }
      }
    }

    const stepIds = declaration.chapters.flatMap((candidate) =>
      candidate.steps.map((step) => step.id),
    );

    if (chapter === undefined) {
      const progress = this.#openProgress(declaring, rawId, declaration, stepIds);
      if (!alive()) return;
      if (progress === undefined) return;
      // A Guided base URL opens the chapter owning the stored eligible cursor,
      // else the first unfinished chapter; a no-mode (or Explore) index remains
      // the index. `rawMode` already reconciled any query change during the
      // source wait.
      if (rawMode === GUIDED) {
        const entry = guidedEntryChapter(
          declaration,
          progress.progress,
          pointer !== undefined &&
            pointer.walkthroughId === rawId &&
            equalProjectRef(pointer.declaringProject, declaring) &&
            equalProjectRef(pointer.resolvedProject, routed)
            ? pointer.chapterId
            : undefined,
        );
        if (entry !== undefined) {
          await this.#navigateToChapter(
            startedDeclaring,
            routed,
            rawId,
            entry.id,
            GUIDED,
            true,
          );
          return;
        }
      }
      this.chapters.set(
        declaration.chapters.map((candidate) =>
          chapterRow(candidate, progress.progress),
        ),
      );
      if (
        pointer !== undefined &&
        pointer.walkthroughId === rawId &&
        equalProjectRef(pointer.declaringProject, declaring) &&
        equalProjectRef(pointer.resolvedProject, routed)
      ) {
        const resume = declaration.chapters.find(
          (candidate) => candidate.id === pointer.chapterId,
        );
        if (resume !== undefined) {
          this.resume.set({
            chapterId: resume.id,
            title: resume.title,
            mode:
              pointer.mode === GUIDED && !chapterHasMode(resume, GUIDED)
                ? EXPLORE
                : pointer.mode,
          });
        }
      }
      this.#pendingPresentation = undefined;
      this.phase.set('ready');
      return;
    }

    let availability: WalkthroughTrainingCopyAvailability = { kind: 'none' };
    // The copy owner is consulted only for a signed-in visitor: an anonymous
    // training-copy chapter is a sign-in gate, not a copy request.
    if (
      walkthroughChapterRequirement(chapter) === 'training-copy' &&
      this.#signedIn
    ) {
      availability = await this.#resolveTrainingCopy(
        declaring,
        rawId,
        chapter.id,
      );
      if (!alive()) return;
      this.trainingCopy.set(availability);
      // The visitor may have chosen the other presentation while the copy
      // owner was answering; the gate and any copy continuation use the newest.
      mode = this.#adoptPresentation(chapter, mode);
    }
    const decision = evaluateWalkthroughChapterAccess(chapter, {
      signedIn: this.#signedIn,
      declaringProject: declaring,
      resolvedProject: routed,
      trainingCopy: availability,
    });
    if (!alive()) return;
    this.access.set(decision);
    switch (decision.kind) {
      case 'sign-in':
      case 'training-copy':
      case 'unknown-requirement': {
        // The sign-in continuation carries the current eligible step, but a
        // denied chapter's steps are never rendered or marked.
        if (decision.kind === 'sign-in') {
          const progress = this.#openProgress(
            declaring,
            rawId,
            declaration,
            stepIds,
          );
          if (!alive()) return;
          if (progress === undefined) return;
          this.cursorStepId.set(
            chapterCursorStepId(chapter, progress.progress, mode),
          );
        }
        this.#pendingPresentation = undefined;
        this.phase.set('ready');
        return;
      }
      case 'continue-to-copy': {
        this.#writePointer(
          declaring,
          rawId,
          chapter.id,
          mode,
          decision.resolvedProject,
        );
        await this.#navigateToChapter(
          declaring,
          decision.resolvedProject,
          rawId,
          chapter.id,
          mode,
          true,
        );
        return;
      }
      case 'allowed':
        break;
    }

    const resolved = decision.resolvedProject;
    this.#resolved = snapshotProject(resolved);
    this.resolvedProject.set(this.#resolved);

    const progress = this.#openProgress(declaring, rawId, declaration, stepIds);
    if (!alive()) return;
    if (progress === undefined) return;

    // An internal `?step=` continuation from sign-in is admitted only against
    // this declared chapter and mode, then consumed exactly once. A stale or
    // hostile step value is stripped without touching progress.
    const requestedStep = snapshot.queryParamMap.get('step') ?? '';
    if (requestedStep !== '') {
      if (
        chapter.steps.some(
          (step) =>
            step.id === requestedStep && step.modes.includes(mode),
        )
      ) {
        progress.moveTo(requestedStep);
      }
      this.#consumeStepQuery();
    }

    // Only now, after access is admitted, may the readiness asset be read.
    const prerequisite = walkthroughReadiness(chapter);
    if (prerequisite !== undefined) {
      const readiness = await this.#readiness.check({
        resolvedProject: resolved,
        readiness: prerequisite,
        signal: controller.signal,
      });
      if (!alive()) return;
      this.readiness.set(readiness);
      this.readinessNotice.set(
        walkthroughReadinessNotice(chapter, readiness),
      );
      // The newest presentation chosen while readiness was pending owns the
      // settled cursor and pointer; a stale local mode never overwrites them.
      mode = this.#adoptPresentation(chapter, mode);
    }

    this.#writePointer(declaring, rawId, chapter.id, mode, resolved);
    this.#refreshSteps(chapter, progress.progress, mode, this.readiness());
    this.#pendingPresentation = undefined;
    this.phase.set('ready');
  }

  public setMode(mode: WalkthroughMode): void {
    const chapter = this.chapter();
    if (
      chapter === undefined ||
      this.access()?.kind !== 'allowed' ||
      mode === this.mode() ||
      !chapterHasMode(chapter, mode)
    ) {
      return;
    }
    this.#switchMode(mode);
    this.#navigateOwnQuery({ mode });
  }

  public openChapter(chapterId: string, mode?: WalkthroughMode): void {
    const href = this.chapterHref(chapterId, mode);
    if (href !== '/') void this.#router.navigateByUrl(href);
  }

  /** The canonical address of one chapter in the project this page is reading. */
  public chapterHref(
    chapterId: string,
    mode: WalkthroughMode = EXPLORE,
  ): string {
    const project = this.resolvedProject();
    const id = this.walkthroughId();
    if (!project || !id) return '/';
    return withQuery(
      projectPageHref(project, ['walkthrough', id, chapterId]),
      `mode=${mode}`,
    );
  }

  public openIndex(): void {
    const href = this.indexHref();
    if (href !== '/') void this.#router.navigateByUrl(href);
  }

  /**
   * The sign-in continuation is rebuilt from admitted state, never from the
   * current URL: declaring project + canonical chapter + mode + validated
   * current step only. Unknown SQL/q/captured/token/referrer query and fragment
   * content, an editor return URL and a resolved copy identity are all dropped.
   */
  public signIn(): void {
    void this.#router.navigate(['/login'], {
      queryParams: { returnTo: this.#signInReturnTo() },
    });
  }

  #signInReturnTo(): string {
    const declaring = this.declaringProject();
    const id = this.walkthroughId();
    if (!declaring || !id) return '/';
    const chapter = this.chapter();
    if (!chapter) return projectPageHref(declaring, ['walkthrough', id]);
    const mode = this.mode();
    const href = withQuery(
      projectPageHref(declaring, ['walkthrough', id, chapter.id]),
      `mode=${mode}`,
    );
    const stepId = this.cursorStepId();
    return stepId !== '' &&
      chapter.steps.some(
        (step) => step.id === stepId && step.modes.includes(mode),
      )
      ? withQuery(href, `step=${encodeURIComponent(stepId)}`)
      : href;
  }

  public async requestTrainingCopy(): Promise<void> {
    const chapter = this.chapter();
    const declaring = this.declaringProject();
    const id = this.walkthroughId();
    if (
      chapter === undefined ||
      declaring === undefined ||
      !id ||
      this.#suspended ||
      this.#destroyed ||
      !this.#signedIn ||
      walkthroughChapterRequirement(chapter) !== 'training-copy' ||
      this.access()?.kind !== 'training-copy'
    ) {
      return;
    }
    const generation = this.#generation;
    this.trainingCopyBusy.set(true);
    let availability: WalkthroughTrainingCopyAvailability;
    try {
      availability = await this.#trainingCopies.requestCopy({
        declaringProject: declaring,
        walkthroughId: id,
        chapterId: chapter.id,
      });
    } catch {
      availability = {
        kind: 'unavailable',
        message:
          'The project copy could not be started, so this chapter was not opened.',
        ownerDependency: WALKTHROUGH_TRAINING_COPY_OWNER_DEPENDENCY,
      };
    }
    if (generation !== this.#generation) return;
    this.trainingCopyBusy.set(false);
    this.trainingCopy.set(availability);
    if (availability.kind !== 'ready') {
      this.access.set({
        kind: 'training-copy',
        reason: chapter.requiresReason,
        availability,
      });
      return;
    }
    // The copy continuation follows the newest admitted presentation, even one
    // chosen while the owner was starting the copy.
    const mode = this.#adoptPresentation(chapter, this.mode());
    this.#pendingPresentation = undefined;
    const resolved = this.resolvedProject();
    if (resolved && equalProjectRef(availability.resolvedProject, resolved)) {
      await this.load();
      return;
    }
    this.#writePointer(
      declaring,
      id,
      chapter.id,
      mode,
      availability.resolvedProject,
    );
    await this.#navigateToChapter(
      declaring,
      availability.resolvedProject,
      id,
      chapter.id,
      this.mode(),
      true,
    );
  }

  /** The shell's Exit/dismiss control (C) clears exactly this tab's pointer. */
  public clearActivePointer(): void {
    const result = this.#store.clearActivePointer();
    this.#mergeWarning(result.warning);
  }

  public destroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.#suspended = true;
    this.#fence();
    this.#resetSurface();
    this.#activitySubscription?.unsubscribe();
    this.#activitySubscription = undefined;
    if (this.#ownerEventsBound) {
      this.#ownerEventsBound = false;
      try {
        globalThis.removeEventListener?.(
          GITHUB_SIGNED_OUT_EVENT,
          this.#onSignedOut,
        );
        globalThis.removeEventListener?.(
          GITHUB_AUTHORITY_CHANGED_EVENT,
          this.#onAuthorityChanged,
        );
      } catch {
        // A restricted global cannot hold this page's listener either.
      }
    }
  }

  /**
   * Consumes the presentation query retained for this load's generation. A
   * value retained for an older generation, another principal or another
   * credential generation (or none) leaves the route snapshot value
   * authoritative.
   */
  #takePendingPresentation(
    generation: number,
    fallback: string | null,
  ): string | null {
    const pending = this.#pendingPresentation;
    this.#pendingPresentation = undefined;
    return pending !== undefined &&
      pending.generation === generation &&
      pending.identity === this.identity() &&
      pending.credentialGeneration === this.#credentialGeneration
      ? pending.raw
      : fallback;
  }

  /** Retains the newest presentation observed for the admitted load. */
  #retainPresentation(raw: string | null): void {
    this.#pendingPresentation = {
      generation: this.#generation,
      walkthroughId: this.walkthroughId(),
      identity: this.identity(),
      credentialGeneration: this.#credentialGeneration,
      raw,
    };
  }

  /**
   * Adopts the newest retained presentation for an admitted chapter and mode.
   * A requested mode the chapter does not support falls back to Explore, the
   * same rule `applyRouteMode` uses for a settled page.
   */
  #adoptPresentation(
    chapter: WalkthroughChapter,
    fallback: WalkthroughMode,
  ): WalkthroughMode {
    const pending = this.#pendingPresentation;
    if (
      pending === undefined ||
      pending.generation !== this.#generation ||
      pending.identity !== this.identity() ||
      pending.credentialGeneration !== this.#credentialGeneration
    ) {
      return fallback;
    }
    const requested = modeOf(pending.raw);
    const next: WalkthroughMode =
      requested !== undefined && chapterHasMode(chapter, requested)
        ? requested
        : EXPLORE;
    if (next !== this.mode()) this.mode.set(next);
    return next;
  }

  /**
   * A reload this coordinator's own navigation caused may carry the newest
   * presentation across it, so a visitor's mode choice made while that
   * navigation was in flight is not replaced by the address the coordinator was
   * already dispatching. The decision binds the actual router navigation (its
   * opaque token), the full declaring-origin and destination project identity,
   * the principal, the credential generation, the walkthrough, the canonical
   * chapter and the declaration revision. Every other reload drops the value and
   * follows the address it named.
   */
  #carryPresentation(
    generation: number,
    self: SelfNavigationRecord | undefined,
    context: {
      readonly routed: IProjectRef;
      readonly declaring: IProjectRef;
      readonly walkthroughId: string;
      readonly chapterId: string;
      readonly revision: string;
    },
  ): void {
    const pending = this.#pendingPresentation;
    if (pending === undefined) return;
    if (pending.generation === generation) {
      // Retained while this very load was pending: that is the newest
      // presentation for this load, not a carry from an older context.
      return;
    }
    if (
      self === undefined ||
      pending.generation > generation ||
      self.issuedGeneration >= generation ||
      self.identity !== this.identity() ||
      pending.identity !== self.identity ||
      self.credentialGeneration !== this.#credentialGeneration ||
      pending.credentialGeneration !== self.credentialGeneration ||
      self.walkthroughId !== context.walkthroughId ||
      pending.walkthroughId !== context.walkthroughId ||
      self.chapterId !== context.chapterId ||
      self.revision !== context.revision ||
      self.declaringProject === undefined ||
      self.resolvedProject === undefined ||
      !equalProjectRef(self.declaringProject, context.declaring) ||
      !equalProjectRef(self.resolvedProject, context.routed)
    ) {
      this.#pendingPresentation = undefined;
      return;
    }
    this.#pendingPresentation = { ...pending, generation };
  }

  /**
   * Whether the router is executing exactly a navigation this coordinator
   * issued. Only that navigation's own query echo is ignored; a genuine visitor
   * navigation to the same mode/address is a different router navigation.
   */
  #isSelfNavigationEcho(): boolean {
    return this.#currentSelfNavigation() !== undefined;
  }

  /**
   * The recorded coordinator navigation the router is executing, looked up by
   * the opaque token carried in the router's own transient `info` (assigned
   * directly to the current `Navigation`, never cloned); never by a mode, URL
   * or stored value.
   */
  #currentSelfNavigation(): SelfNavigationRecord | undefined {
    const navigation = this.#router.currentNavigation();
    const info = navigation?.extras?.info;
    return info !== null && typeof info === 'object'
      ? this.#selfNavigations.get(info as SelfNavigationToken)
      : undefined;
  }

  /**
   * Records one navigation this coordinator is about to issue. The token is the
   * only proof of origin; its record is settled exactly once by that
   * navigation's own completion, cancellation or error, and a stale settlement
   * never touches another navigation's record.
   */
  #issueSelfNavigation(
    input: {
      readonly walkthroughId?: string;
      readonly chapterId?: string;
      readonly declaringProject?: IProjectRef;
      readonly resolvedProject?: IProjectRef;
    } = {},
  ): SelfNavigationToken {
    const token: SelfNavigationToken = Object.freeze({
      selfNavigation: true as const,
    });
    const declaring = input.declaringProject ?? this.declaringProject();
    const resolved = input.resolvedProject ?? this.resolvedProject();
    this.#selfNavigations.set(token, {
      issuedGeneration: this.#generation,
      identity: this.identity(),
      credentialGeneration: this.#credentialGeneration,
      walkthroughId: input.walkthroughId ?? this.walkthroughId(),
      chapterId: input.chapterId ?? this.chapter()?.id ?? '',
      declaringProject:
        declaring === undefined ? undefined : snapshotProject(declaring),
      resolvedProject:
        resolved === undefined ? undefined : snapshotProject(resolved),
      revision: this.declaration()?.revision ?? '',
    });
    return token;
  }

  /** Consumes exactly one issued navigation's record; never another's. */
  #settleSelfNavigation(token: SelfNavigationToken): void {
    this.#selfNavigations.delete(token);
  }

  /**
   * One query-only navigation this coordinator issues itself (mode
   * canonicalization, a settled mode switch, the one-shot step cleanup): it
   * carries its own token, so only its echo is ignored and only its own
   * completion settles it.
   */
  #navigateOwnQuery(queryParams: Record<string, string | null>): void {
    const route = this.#route;
    if (!route) return;
    const token = this.#issueSelfNavigation();
    void this.#router
      .navigate([], {
        relativeTo: route,
        queryParams,
        queryParamsHandling: 'merge',
        replaceUrl: true,
        info: token,
      })
      .catch(() => false)
      .finally(() => this.#settleSelfNavigation(token));
  }

  /** Fences every in-flight answer of the previous context. */
  #fence(): void {
    ++this.#generation;
    this.#controller?.abort();
    this.#controller = undefined;
    this.#progress = undefined;
    this.#pendingPresentation = undefined;
    // Every navigation issued for the fenced context loses its origin proof:
    // its later completion is just another router navigation, never a carry.
    this.#selfNavigations.clear();
  }

  /** Clear the old private view before any async answer of the new context. */
  #invalidateAndReload(): void {
    this.#fence();
    this.#resetSurface();
    this.phase.set('loading');
    void this.load();
  }

  /**
   * The GitHub credential authority changed while the app identity did not:
   * fence and clear now, then reload under the current credential. A hidden
   * cached page stays fenced and reloads only on entry.
   */
  #invalidateCredential(): void {
    if (this.#destroyed || !this.#installed) return;
    // A same-uid credential change is a new authority generation even when the
    // page is hidden: no presentation retained under the old one may carry.
    ++this.#credentialGeneration;
    if (this.#suspended) {
      this.#fence();
      return;
    }
    this.#invalidateAndReload();
  }

  /** One-shot internal step continuation: remove it from the address. */
  #consumeStepQuery(): void {
    this.#navigateOwnQuery({ step: null });
  }

  #neighbourChapter(offset: number): WalkthroughChapter | undefined {
    const declaration = this.declaration();
    const chapter = this.chapter();
    if (!declaration || !chapter) return undefined;
    const index = declaration.chapters.findIndex(
      (candidate) => candidate.id === chapter.id,
    );
    return index < 0 ? undefined : declaration.chapters[index + offset];
  }

  #modeFor(
    chapter: WalkthroughChapter,
    raw: string | null,
    pointer:
      | {
          readonly walkthroughId: string;
          readonly chapterId: string;
          readonly mode: WalkthroughMode;
          readonly declaringProject: IProjectRef;
          readonly resolvedProject: IProjectRef;
        }
      | undefined,
    walkthroughId: string,
    declaring: IProjectRef,
    routed: IProjectRef,
  ): WalkthroughMode {
    const requested = modeOf(raw);
    const fromPointer =
      pointer !== undefined &&
      pointer.walkthroughId === walkthroughId &&
      pointer.chapterId === chapter.id &&
      equalProjectRef(pointer.declaringProject, declaring) &&
      equalProjectRef(pointer.resolvedProject, routed)
        ? pointer.mode
        : undefined;
    const preferred: WalkthroughMode =
      requested ?? fromPointer ?? EXPLORE;
    return preferred === GUIDED && !chapterHasMode(chapter, GUIDED)
      ? EXPLORE
      : preferred;
  }

  #openProgress(
    declaring: IProjectRef,
    walkthroughId: string,
    declaration: WalkthroughDeclaration,
    stepIds: readonly string[],
  ): WalkthroughProgressStore | undefined {
    try {
      const progress = this.#store.openProgress({
        declaringProject: declaring,
        walkthroughId,
        revision: declaration.revision,
        // The whole walkthrough's ids: opening one chapter never prunes
        // another chapter's retained progress.
        stepIds,
      });
      this.#progress = progress;
      this.#mergeWarning(progress.openResult.warning);
      return progress;
    } catch {
      this.#fail({
        kind: 'unexpected',
        message: 'This tab progress could not be opened.',
      });
      return undefined;
    }
  }

  #refreshSteps(
    chapter: WalkthroughChapter,
    progress: WalkthroughProgress,
    mode: WalkthroughMode,
    readiness: WalkthroughAssetExistence | undefined,
  ): void {
    const blocked = new Set(
      readiness !== undefined && readiness.kind !== 'exists'
        ? walkthroughReadinessBlockedStepIds(chapter)
        : [],
    );
    const cursor = chapterCursorStepId(chapter, progress, mode);
    this.cursorStepId.set(cursor);
    this.steps.set(
      chapter.steps.map((step) => ({
        step,
        status: stepStatus(step, progress),
        next: step.id === cursor,
        blocked: blocked.has(step.id),
        needsNewer: step.support === 'needs-newer',
      })),
    );
  }

  /**
   * The exact admitted context a fact may be applied against, or `undefined`
   * when this page does not currently own one (loading, suspended, destroyed,
   * index, gated, missing a project or progress). Reading it mutates nothing.
   */
  #admittedContext(): ActivityContext | undefined {
    if (this.#destroyed || this.#suspended || this.phase() !== 'ready') {
      return undefined;
    }
    const declaration = this.declaration();
    const chapter = this.chapter();
    const access = this.access();
    const declaring = this.declaringProject();
    const resolved = this.resolvedProject();
    const progress = this.#progress;
    if (
      declaration === undefined ||
      chapter === undefined ||
      access?.kind !== 'allowed' ||
      declaring === undefined ||
      resolved === undefined ||
      progress === undefined ||
      !equalProjectRef(access.resolvedProject, resolved)
    ) {
      return undefined;
    }
    return {
      generation: this.#generation,
      identity: this.identity(),
      credentialGeneration: this.#credentialGeneration,
      declaration,
      chapter,
      mode: this.mode(),
      cursorStepId: this.cursorStepId(),
      declaringProject: snapshotProject(declaring),
      resolvedProject: snapshotProject(resolved),
      readiness: this.readiness(),
      progress,
      baseline: progress.batchBaseline,
    };
  }

  /**
   * Whether every field the context was taken from is still the live owner
   * context. Recaptured immediately before the one write, because a generation
   * alone cannot witness the chapter, mode, cursor, project, admission,
   * readiness, identity, credential or the exact progress handle.
   */
  #contextCurrent(context: ActivityContext): boolean {
    const live = this.#admittedContext();
    return (
      live !== undefined &&
      live.generation === context.generation &&
      live.identity === context.identity &&
      live.credentialGeneration === context.credentialGeneration &&
      live.declaration === context.declaration &&
      live.chapter === context.chapter &&
      live.mode === context.mode &&
      live.cursorStepId === context.cursorStepId &&
      live.readiness === context.readiness &&
      live.progress === context.progress &&
      equalProjectRef(live.declaringProject, context.declaringProject) &&
      equalProjectRef(live.resolvedProject, context.resolvedProject)
    );
  }

  /** The evaluator context of the admitted context, never a second live read. */
  #evaluationContext(context: ActivityContext): WalkthroughEvaluationContext {
    return {
      declarationId: context.declaration.id,
      declarationRevision: context.declaration.revision,
      activeChapterId: context.chapter.id,
      mode: context.mode,
      cursorStepId: context.cursorStepId === '' ? null : context.cursorStepId,
      declaringProject: context.declaringProject,
      resolvedProject: context.resolvedProject,
      admission: { kind: 'allowed' },
      readiness: evaluatorReadiness(context.chapter, context.readiness),
      completedStepIds: context.baseline.progress.completed,
      skippedStepIds: context.baseline.progress.skipped,
      captures: context.baseline.progress.captures,
    };
  }

  /**
   * Applies one evidence fact to exactly the context this page owns now.
   *
   * The pure evaluator runs synchronously, every captured field is rechecked
   * immediately before the ONE `applyBatch`, and this one fact's completions and
   * captures commit together. Nothing here moves the cursor, switches chapter
   * or mode, navigates, runs a target or enqueues a replay; a refusal leaves
   * both fields untouched.
   */
  #applyEvidence(evidence: WalkthroughConditionEvidence): void {
    const context = this.#admittedContext();
    if (context === undefined) return;
    const evaluation = evaluateWalkthroughCondition(
      evidence,
      context.declaration,
      this.#evaluationContext(context),
    );
    if (evaluation.kind === 'refused' || evaluation.matches.length === 0)
      return;
    const completed: string[] = [];
    const captures: WalkthroughCapture[] = [];
    for (const match of evaluation.matches) {
      if (!completed.includes(match.stepId)) completed.push(match.stepId);
      if (match.capture !== undefined) captures.push(match.capture);
    }
    if (!this.#contextCurrent(context)) return;
    const write = context.progress.applyBatch(context.baseline.token, {
      completed,
      captures,
    });
    if (write.applied) {
      this.#mergeWarning(write.warning);
      this.#refreshActivityRows(context);
      return;
    }
    if (write.reason === 'no-change') return;
    this.#mergeWarning(write.warning);
    if (write.reason === 'stale') {
      // A sibling handle or another tab generation already superseded this
      // progress. The durable owner state is newer than this proposal, so the
      // fact is refused rather than claimed, and the handle is reopened through
      // the existing progress owner path so later facts can write again.
      this.#reopenProgress(context);
    }
  }

  /**
   * Renders the rows this page actually shows from the applied progress. The
   * cursor is not written: `chapterCursorStepId` keeps a stored cursor and only
   * falls back to the first unconsumed step exactly as every other refresh does.
   */
  #refreshActivityRows(context: ActivityContext): void {
    this.#refreshSteps(
      context.chapter,
      context.progress.progress,
      context.mode,
      context.readiness,
    );
    if (this.chapters().length > 0) {
      const progress = context.progress.progress;
      this.chapters.set(
        context.declaration.chapters.map((candidate) =>
          chapterRow(candidate, progress),
        ),
      );
    }
  }

  /** Reopens this page's handle after a sibling write superseded it. */
  #reopenProgress(context: ActivityContext): void {
    if (this.#progress !== context.progress) return;
    const stepIds = context.declaration.chapters.flatMap((candidate) =>
      candidate.steps.map((step) => step.id),
    );
    const reopened = this.#openProgress(
      context.declaringProject,
      this.walkthroughId(),
      context.declaration,
      stepIds,
    );
    if (reopened === undefined) return;
    this.#refreshSteps(
      context.chapter,
      reopened.progress,
      context.mode,
      context.readiness,
    );
  }

  #switchMode(mode: WalkthroughMode): void {
    const chapter = this.chapter();
    const progress = this.#progress;
    this.mode.set(mode);
    if (chapter !== undefined && progress !== undefined) {
      this.#refreshSteps(chapter, progress.progress, mode, this.readiness());
    }
    const declaring = this.declaringProject();
    const resolved = this.resolvedProject();
    const id = this.walkthroughId();
    if (declaring && resolved && id && chapter) {
      this.#writePointer(declaring, id, chapter.id, mode, resolved);
    }
  }

  #writePointer(
    declaring: IProjectRef,
    walkthroughId: string,
    chapterId: string,
    mode: WalkthroughMode,
    resolvedProject: IProjectRef,
  ): void {
    try {
      const result = this.#store.writeActivePointer({
        declaringProject: declaring,
        walkthroughId,
        chapterId,
        mode,
        resolvedProject,
      });
      this.#mergeWarning(result.warning);
      if (!result.applied && result.reason) {
        this.#mergeWarning(
          result.reason === 'too-large'
            ? 'This walkthrough location is too large to remember in this tab.'
            : WALKTHROUGH_STATE_REJECTED_WARNING,
        );
      }
    } catch {
      this.#mergeWarning(WALKTHROUGH_STATE_REJECTED_WARNING);
    }
  }

  async #resolveTrainingCopy(
    declaring: IProjectRef,
    walkthroughId: string,
    chapterId: string,
  ): Promise<WalkthroughTrainingCopyAvailability> {
    try {
      return await this.#trainingCopies.resolve({
        declaringProject: declaring,
        walkthroughId,
        chapterId,
      });
    } catch {
      return {
        kind: 'unavailable',
        message:
          'The project copy owner could not confirm a ready training copy, so this chapter was not opened.',
        ownerDependency: WALKTHROUGH_TRAINING_COPY_OWNER_DEPENDENCY,
      };
    }
  }

  async #navigateToChapter(
    declaringProject: IProjectRef,
    project: IProjectRef,
    walkthroughId: string,
    chapterId: string,
    mode: WalkthroughMode,
    replaceUrl: boolean,
  ): Promise<void> {
    const generation = this.#generation;
    const href = withQuery(
      projectPageHref(project, ['walkthrough', walkthroughId, chapterId]),
      `mode=${mode}`,
    );
    if (href === '/') {
      this.#fail({
        kind: 'invalid-address',
        message: 'The walkthrough address cannot be represented for this project.',
      });
      return;
    }
    // The opaque token marks exactly this navigation: the router hands it back
    // through its own current Navigation while this navigation executes.
    const token = this.#issueSelfNavigation({
      walkthroughId,
      chapterId,
      declaringProject,
      resolvedProject: project,
    });
    let navigated: boolean;
    try {
      navigated = await this.#router.navigateByUrl(href, {
        replaceUrl,
        info: token,
      });
    } catch {
      navigated = false;
    } finally {
      // Settles this navigation's own record only; a newer one is untouched.
      this.#settleSelfNavigation(token);
    }
    if (!navigated && generation === this.#generation) {
      // The router ignores a navigation to the address already displayed: the
      // address already shows exactly what this navigation asked for.
      if (this.#router.isActive(this.#router.parseUrl(href), true)) return;
      this.#fail({
        kind: 'unexpected',
        message: 'The walkthrough address could not be opened.',
      });
    }
  }

  #mergeWarning(warning: string | undefined): void {
    if (warning !== undefined && this.storageWarning() === undefined) {
      this.storageWarning.set(warning);
    }
  }

  #resetSurface(): void {
    this.#progress = undefined;
    this.failure.set(undefined);
    this.declaration.set(undefined);
    this.chapter.set(undefined);
    this.chapters.set([]);
    this.steps.set([]);
    this.cursorStepId.set('');
    this.access.set(undefined);
    this.readiness.set(undefined);
    this.readinessNotice.set(undefined);
    this.trainingCopy.set(undefined);
    this.trainingCopyBusy.set(false);
    this.storageWarning.set(undefined);
    this.resume.set(undefined);
    this.declaringProject.set(undefined);
    this.resolvedProject.set(undefined);
    this.mode.set(EXPLORE);
  }

  #fail(failure: WalkthroughPageFailure): void {
    this.#pendingPresentation = undefined;
    this.failure.set(failure);
    this.phase.set('error');
    this.chapters.set([]);
    this.steps.set([]);
    this.access.set(undefined);
    this.readiness.set(undefined);
    this.readinessNotice.set(undefined);
  }
}
