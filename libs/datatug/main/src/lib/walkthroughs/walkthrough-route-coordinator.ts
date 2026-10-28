/**
 * The one ordinary `/1` walkthrough session owner for this app tab.
 *
 * It is root-provided: the walkthrough page is a binding client of the same
 * coordinator, and the lazily rendered session host re-admits the admitted
 * chapter lifetime on a generic target route of the same project. It reads the
 * declaration from the declaring project, admits the chapter access gate before
 * any readiness/target read, restores the same tab's progress and pointer, and
 * exposes signal-based state for the route page and the later shell. Every async
 * continuation is generation-fenced and aborted on the next load; a late
 * project, ref or auth answer can never restore a previous private view.
 *
 * A same-project target transfer keeps the pointer and re-admits the same
 * chapter under the actual visible project. A recognized outside-project,
 * identity, credential, Exit or destruction change fences and clears the private
 * presentation synchronously. It never executes SQL/Checks/HTTP, never marks a
 * step complete, never emits analytics and never resets a board session.
 */
import {
  DestroyRef,
  InjectionToken,
  Injectable,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, type ParamMap } from '@angular/router';
import { SneatAuthStateService, type ISneatAuthState } from '@sneat/auth-core';
import { tabStorage } from '@datatug/product-profiles';
import type {
  WalkthroughActivity,
  WalkthroughActivitySubscription,
} from '@datatug/product-profiles/tab-runtime';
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
import { parseProjectUrl } from '../nav/nav-models';
import { ProductActivityService } from '../services/product-activity.service';
import {
  WALKTHROUGH_STATE_REJECTED_WARNING,
  WalkthroughStateStore,
  type WalkthroughCapture,
  type WalkthroughMode,
  type WalkthroughProgress,
  type WalkthroughProgressBaseline,
  type WalkthroughProgressFormat,
  type WalkthroughProgressStore,
  type WalkthroughTrainingCompletion,
  type WalkthroughTrainingPins,
  type WalkthroughTrainingPresentation,
  type WalkthroughTrainingPresentationMode,
  type WalkthroughTrainingSpeed,
  type WalkthroughTrainingState,
  type WalkthroughTrainingTypingPreset,
} from './walkthrough-state';
import {
  evaluateWalkthroughCondition,
  resolveWalkthroughTarget,
  type WalkthroughConditionEvidence,
  type WalkthroughEvaluationContext,
  type WalkthroughReadinessStatus,
  type WalkthroughRouteBinding,
} from './walkthrough-condition-evaluator';
import {
  WALKTHROUGH_ID_PATTERN,
  parseWalkthroughDeclaration,
  parseWalkthroughTrainingDeclaration,
} from './walkthrough-declaration';
import type {
  WalkthroughChapter,
  WalkthroughDeclaration,
  WalkthroughStep,
  WalkthroughTarget,
} from './walkthrough-contract';
import type {
  WalkthroughShellCommand,
  WalkthroughShellNotice,
  WalkthroughShellView,
  WalkthroughTrainingCompletionView,
} from './walkthrough-shell-model';
import {
  walkthroughTargetName,
  walkthroughTargetRoute,
  type WalkthroughTargetRoute,
} from './walkthrough-target-route';
import {
  buildWalkthroughCaseView,
  resolveWalkthroughCaseSelection,
  type WalkthroughCaseSelectionRefusal,
  type WalkthroughCaseView,
} from './walkthrough-training-case';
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
import type {
  ChallengeNativeAttemptContext,
  ChallengeNativeValidation,
  ChallengeRoutePin,
} from '../challenges/challenge-page-coordinator';
import type { ChallengeDeclaredAssets } from '../challenges/challenge-execution';
import {
  walkthroughChallengeTargetRoute,
} from './walkthrough-target-route';
import type { WalkthroughTrainingSourceReady } from './walkthrough-training-source-loader';
import { sha256Hex } from './walkthrough-digest';
import {
  buildWalkthroughTrainingSummary,
  type WalkthroughTrainingSummary,
} from './walkthrough-training-summary';
import {
  matchWalkthroughCheckpointEnvelope,
  matchWalkthroughRetainedCompletion,
} from './walkthrough-envelope';
import type {
  WalkthroughActiveWait,
  WalkthroughCheckpointEnvelope,
  WalkthroughCompletionRecord,
} from './walkthrough-envelope';
import {
  equalContentPin,
  type WalkthroughProjectAuthority,
} from './walkthrough-source';
import type {
  WalkthroughChatwrightPresentation,
  WalkthroughChatwrightStep,
} from './walkthrough-chatwright-adapter';
import type {
  PresentationState,
  PresentationTransport,
} from '@chatwright/player-core';
import type {
  WalkthroughDialogueCommand,
  WalkthroughDialogueItem,
  WalkthroughDialogueMarkerView,
  WalkthroughDialogueView,
} from './walkthrough-dialogue-model';

/** The one bounded tab store, shared by every walkthrough route in this app tab. */
export const WALKTHROUGH_TAB_STORE = new InjectionToken<WalkthroughStateStore>(
  'WALKTHROUGH_TAB_STORE',
  {
    providedIn: 'root',
    factory: () => new WalkthroughStateStore(tabStorage()),
  },
);

export type WalkthroughPagePhase = 'idle' | 'loading' | 'ready' | 'error';

export type WalkthroughChapterStatus =
  'not-started' | 'in-progress' | 'complete';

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
      readonly reason:
        | WalkthroughSourceRefusalReason
        | import('./walkthrough-training-source-loader').WalkthroughTrainingSourceRefusalReason;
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
 * The native-owner-validated attempt evidence this tab retains for one
 * whole-challenge checkpoint. The extra attempt/generation fields are private
 * to this runtime (never exposed) and let a revisit re-verify the identical
 * wait against the accepted attempt without resubmitting.
 */
interface RetainedTrainingCompletion {
  readonly record: WalkthroughCompletionRecord;
  readonly attemptId: string;
  readonly submissionGeneration: string;
  /** Absent for a record written before assistance was retained. */
  readonly assisted?: boolean;
}

interface DialogueSegmentContext {
  readonly chapter: WalkthroughChapter;
  readonly step: WalkthroughStep;
  readonly segment: WalkthroughChatwrightPresentation['segments'][number];
  readonly firstIndex: number;
  readonly lastIndex: number;
}

/**
 * The one message currently revealing itself in this dialogue. It is a
 * presentation-only transient: the settled transcript, the catalogue text and
 * every identity stay untouched.
 */
interface DialogueTypingReveal {
  readonly itemId: string;
  readonly durationMs: number;
  readonly transition: 'none' | 'fade';
  readonly characterCount: number;
}

function opaqueProjectEqual(
  left: { readonly ownerOpaque: unknown } | undefined,
  right: { readonly ownerOpaque: unknown } | undefined,
): boolean {
  const a = left?.ownerOpaque;
  const b = right?.ownerOpaque;
  if (typeof a !== 'object' || a === null) return Object.is(a, b);
  if (typeof b !== 'object' || b === null) return false;
  const leftRecord = a as Record<string, unknown>;
  const rightRecord = b as Record<string, unknown>;
  return (
    leftRecord['storeId'] === rightRecord['storeId'] &&
    leftRecord['projectId'] === rightRecord['projectId'] &&
    leftRecord['commit'] === rightRecord['commit']
  );
}

/**
 * One validated admission address. A route-derived address comes from the
 * matched route; a pointer-derived address comes from the tab's active pointer
 * only after its resolved project matched the actual visible project on all
 * five fields (optional absence included).
 *
 * `declaringProject` is present only when the declaration must be read from a
 * recorded origin that differs from the visible project (a training copy). A
 * load whose origin no longer matches the pointer fails instead of reading the
 * visible clone's declaration as a fallback.
 */
export interface WalkthroughSessionAddress {
  /** The full visible project scope, all five fields and optional absence. */
  readonly project: IProjectRef;
  readonly declaringProject?: IProjectRef;
  readonly walkthroughId: string;
  /** Empty for the walkthrough index. */
  readonly chapterId: string;
  readonly mode?: WalkthroughMode;
  readonly stepId?: string;
}

/**
 * How one load was addressed: from the matched walkthrough route (so a former
 * chapter id or an unsupported mode may be canonicalized), or from the tab
 * pointer (so an unrelated native target URL is never rewritten).
 */
interface BoundWalkthroughAddress {
  readonly address: WalkthroughSessionAddress;
  readonly fromRoute: boolean;
  /** The presentation query as addressed, including an unsupported spelling. */
  readonly rawMode: string | null;
  /** Whether an internal one-shot `?step=` continuation belongs to the route. */
  readonly stepQuery: boolean;
}

type BoundAddressResult =
  | { readonly kind: 'address'; readonly bound: BoundWalkthroughAddress }
  | { readonly kind: 'not-walkthrough' }
  | { readonly kind: 'invalid'; readonly message: string };

/**
 * The admitted page context one activity fact is evaluated and applied against.
 * It is captured inside the one synchronous handler, so it is module private
 * and never a handle a caller may hold across other work. The store baseline it
 * carries is the authority a write presents, and its token is what refuses a
 * proposal a sibling handle has already superseded.
 */
interface ActivityContext {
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

/**
 * The private-context identity: a real Firebase uid only for an authenticated,
 * non-anonymous principal. The raw token/email never enters it. It lives with
 * the root session owner so an identity change is observed even when the
 * walkthrough page has been destroyed.
 */
function walkthroughIdentity(
  authState: ISneatAuthState | null | undefined,
): string {
  const user = authState?.user;
  return authState?.status === 'authenticated' &&
    !!user?.uid &&
    user.isAnonymous !== true
    ? `user:${user.uid}`
    : WALKTHROUGH_ANONYMOUS_IDENTITY;
}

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
  /**
   * Whether the load that issued this navigation already applied the whole
   * change and keeps running after it (a query-only mode switch or the
   * one-shot step cleanup). Such an echo must not start a second admission. A
   * navigation whose address change the issuer does not settle itself (the
   * canonical chapter, the Guided base entry, a training-copy continuation) is
   * a genuine transition and its settled route must still be admitted.
   */
  readonly handledByIssuer: boolean;
}

/**
 * Project-scope params of the matched route path. The OUTERMOST value wins:
 * child pages may reuse `storeId`/`projectId` for their own records (the
 * Incident detail routes do), and a shadowed leaf value must never become the
 * project authority for an admission.
 */
function routeParams(route: ActivatedRoute): Record<string, string> {
  const params: Record<string, string> = {};
  for (const snapshot of route.snapshot.pathFromRoot) {
    for (const [key, value] of Object.entries(snapshot.params)) {
      if (!(key in params)) params[key] = value;
    }
  }
  return params;
}

/**
 * The full visible project scope the matched route names, or `undefined` when
 * the route is not a project address (home, login, a store page) or its
 * transport qualifiers are invalid. Never inferred from URL text alone.
 */
function projectOfRoute(route: ActivatedRoute): IProjectRef | undefined {
  const params = routeParams(route);
  const storeId = params[routingParamStoreId] ?? '';
  const projectId = params[routingParamProjectId] ?? '';
  const spaceId = params[routingParamSpaceId];
  let ref: IProjectRef;
  try {
    ref = {
      storeId,
      projectId,
      ...(spaceId === undefined || spaceId === '' ? {} : { spaceID: spaceId }),
      ...readProjectApiQuery(route.snapshot.queryParamMap),
    };
  } catch {
    return undefined;
  }
  return isValidProjectRef(ref) ? snapshotProject(ref) : undefined;
}

/**
 * A failure only the `/2` training path can produce. Every other source or
 * access refusal is compatible with an ordinary `/1` walkthrough, so it must
 * not turn a standalone challenge into a training error.
 */
function trainingOnlyFailure(failure: WalkthroughPageFailure): boolean {
  if (failure.kind === 'declaration') return failure.newerClient;
  if (failure.kind !== 'source') return false;
  switch (failure.reason) {
    case 'authority-changed':
    case 'not-training':
    case 'newer-client':
    case 'package-refused':
    case 'narrative-refused':
    case 'pin-mismatch':
      return true;
    default:
      return false;
  }
}

/**
 * The project a navigation-start URL names, used only to recognize a
 * conservative outside-project fence before the target activates. The actual
 * admission always re-reads the matched route, never this value.
 */
function projectOfAddressText(url: string): IProjectRef | undefined {
  const withoutFragment = url.split('#')[0] ?? '';
  const parsed = parseProjectUrl(withoutFragment);
  if (!parsed.ok) return undefined;
  let qualifiers: Pick<IProjectRef, 'projectApi' | 'branch'>;
  try {
    qualifiers = readProjectApiQuery(
      new URL(withoutFragment || '/', 'https://datatug.invalid').searchParams,
    );
  } catch {
    return undefined;
  }
  const ref: IProjectRef = {
    storeId: parsed.storeId,
    projectId: parsed.projectId,
    ...(parsed.spaceID === undefined ? {} : { spaceID: parsed.spaceID }),
    ...qualifiers,
  };
  return isValidProjectRef(ref) ? snapshotProject(ref) : undefined;
}

/** The exact five-field identity of one address, for admission de-duplication. */
function addressKey(address: WalkthroughSessionAddress): string {
  const project = address.project;
  return JSON.stringify([
    project.storeId,
    project.projectId,
    project.spaceID ?? null,
    project.projectApi ?? null,
    project.branch ?? null,
    address.walkthroughId,
    address.chapterId,
    address.mode ?? null,
    address.stepId ?? null,
  ]);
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
          (step) => step.id === progress.cursor && step.modes.includes(GUIDED),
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

@Injectable({ providedIn: 'root' })
export class WalkthroughRouteCoordinator {
  /**
   * The router's root ActivatedRoute is only a fallback: the page binds its own
   * matched route and the session host binds the actual deepest primary route
   * on every real entry, so an obsolete destroyed route is never retained.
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
  readonly #auth = inject(SneatAuthStateService, { optional: true });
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
  /**
   * The admitted `/2` training source of this session, or `undefined` for an
   * ordinary `/1` walkthrough. It carries typed projections and verified pins,
   * never raw fixture bytes.
   */
  readonly training = signal<WalkthroughTrainingSourceReady | undefined>(
    undefined,
  );
  /**
   * Genuine learner progress of this `/2` story: accepted scoped native
   * completions and completed declared steps only. `undefined` for `/1`.
   */
  readonly trainingSummary = computed<WalkthroughTrainingSummary | undefined>(
    () => {
      // Read the revision so a progress or completion write re-evaluates this
      // view even though its owners are intentionally not signals.
      this.#summaryRevision();
      const training = this.training();
      const declaration = this.declaration();
      const progress = this.#progress;
      const pins = this.#trainingPins;
      if (
        training === undefined ||
        declaration === undefined ||
        progress === undefined ||
        pins === undefined
      ) {
        return undefined;
      }
      return buildWalkthroughTrainingSummary({
        declaration,
        progress: progress.progress,
        completions: this.#retainedCompletions.map((completion) => ({
          chapterId: completion.record.chapterId,
          challengeStepId: completion.record.challengeStepId,
          checkpointId: completion.record.checkpointId,
          outcome: 'passed' as const,
          complete: true as const,
          ...(completion.assisted === undefined
            ? {}
            : { assisted: completion.assisted }),
          contentPin: completion.record.contentPin,
          declarationSha256: completion.record.declarationSha256,
          narrativeSha256: completion.record.narrativeSha256,
          trainingPackageSha256: completion.record.trainingPackageSha256,
        })),
        pins,
        mode: this.mode(),
        currentChapterId: this.chapterId(),
        contentCommit: this.#trainingCommit ?? '',
        packageRevision: training.packageRevision,
        chapterHref: (chapterId) => this.chapterHref(chapterId, this.mode()),
      });
    },
  );
  readonly #summaryRevision = signal(0);
  /**
   * The supplied fictional Case selected by the `?case=` chapter query, or
   * `undefined` when the chapter guide is showing. The selection is untrusted
   * navigation input: it is validated against the admitted package and the
   * current chapter before any content is exposed.
   */
  readonly caseView = signal<WalkthroughCaseView | undefined>(undefined);
  /** The honest refusal of an untrusted Case selection; never a Work fallback. */
  readonly caseRefusal = signal<WalkthroughCaseSelectionRefusal | undefined>(
    undefined,
  );
  /** The current scripted-dialogue segment, or `undefined` on an ordinary step. */
  readonly dialogue = signal<WalkthroughDialogueView | undefined>(undefined);
  /** Play/Watch are presentation modes; Guided/Explore stay `mode()`. */
  readonly presentationMode = signal<WalkthroughTrainingPresentationMode>('play');
  readonly presentationSpeed = signal<WalkthroughTrainingSpeed>(1);
  readonly reducedMotion = signal(false);
  /** The visitor's typing-rate choice; presentation only. */
  readonly typingPreset = signal<WalkthroughTrainingTypingPreset>('authored');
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
  readonly previousChapter = computed(() => this.#neighbourChapter(-1));
  readonly nextChapter = computed(() => this.#neighbourChapter(1));
  /**
   * The current chapter's canonical guide address without the `?case=` selector.
   * It is the real link back from the Case view to the same chapter and mode.
   */
  readonly caseGuideHref = computed(() => {
    const chapter = this.chapter();
    return chapter === undefined
      ? this.indexHref()
      : this.chapterHref(chapter.id, this.mode());
  });

  /**
   * The narrow view of the one persistent Guided/Explore shell. It exists only
   * for an admitted, allowed chapter: loading, sign-in, training-copy and
   * refusal states keep their own page prompt and never expose stale private
   * controls here.
   */
  readonly shellView = computed<WalkthroughShellView | undefined>(() => {
    if (this.phase() !== 'ready' || this.access()?.kind !== 'allowed') {
      return undefined;
    }
    const chapter = this.chapter();
    const resolved = this.resolvedProject();
    const declaring = this.declaringProject();
    if (chapter === undefined || resolved === undefined || declaring === undefined)
      return undefined;
    const mode = this.mode();
    const eligible = chapter.steps.filter((step) => step.modes.includes(mode));
    const rows = this.steps();
    const cursor = this.cursorStepId();
    const index = eligible.findIndex((step) => step.id === cursor);
    const current =
      index < 0 ? undefined : rows.find((row) => row.step.id === cursor);
    const target = current?.step.target;
    const route = target === undefined ? undefined : this.#targetRoute(target);
    const boardAction =
      current !== undefined &&
      target?.kind === 'board' &&
      target.tutorial === true &&
      route?.kind === 'href';
    const completion = this.#completionView();
    return {
      chapter: { title: chapter.title, why: chapter.why },
      step:
        current === undefined
          ? null
          : {
              id: current.step.id,
              title: current.step.title,
              why: current.step.why,
              hint: current.step.hint,
              status: current.status,
              ordinal: index + 1,
              total: eligible.length,
            },
      mode,
      boardAction,
      ...(target?.kind === 'training-case'
        ? { showTargetLabel: 'Show Case' }
        : {}),
      checklist: rows
        .filter((row) => row.step.modes.includes(mode))
        .map((row) => ({
          id: row.step.id,
          title: row.step.title,
          status: row.status,
          current: row.step.id === cursor,
        })),
      busy: false,
      notice: this.#shellNoticeFor(current?.step, route),
      canPrevious: index > 0,
      canNext: true,
      nextExitLabel: this.#nextExitLabel(),
      acknowledgeEligible:
        current?.step.done.kind === 'acknowledged' &&
        current.status === 'pending',
      focusRequest: this.#shellFocusRequest(),
      announcement: this.#shellAnnouncement(),
      ...(this.dialogue() === undefined ? {} : { dialogue: this.dialogue() }),
      ...(completion === undefined ? {} : { completion }),
    };
  });

  /** The narrow `/2` progress/end-offer view, or nothing for `/1`. */
  #completionView(): WalkthroughTrainingCompletionView | undefined {
    const summary = this.trainingSummary();
    const declaration = this.declaration();
    if (summary === undefined || declaration === undefined) return undefined;
    const final = declaration.chapters[declaration.chapters.length - 1];
    return {
      solvedLabel: summary.solvedLabel,
      checkpointLabel: summary.checkpointLabel,
      assistanceLabel: summary.assistanceLabel,
      revisionLabel: summary.revisionLabel,
      completionLabel: summary.completionLabel,
      complete: summary.storyComplete,
      incomplete: summary.incompleteEarlier.map((chapter) => ({
        chapterId: chapter.chapterId,
        title: chapter.title,
        href: chapter.href,
        statusLabel:
          chapter.status === 'skipped'
            ? 'Skipped earlier steps'
            : chapter.status === 'not-started'
              ? 'Not started'
              : 'Not completed',
      })),
      endOffer: final !== undefined && this.chapterId() === final.id,
    };
  }

  readonly #shellFocusRequest = signal(0);
  readonly #shellAnnouncement = signal('');
  readonly #shellNotice = signal<WalkthroughShellNotice | undefined>(undefined);
  /** The one Explore entry-target navigation of this admission. */
  #entryTargetOpenedKey = '';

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
  /** A recognized outside-project navigation fenced the surface before activation. */
  #navigationFenced = false;
  /** The address of the newest admitted load and the fence epoch it belongs to. */
  #admittedKey = '';
  #admittedEpoch = -1;
  /**
   * The one admission load in flight. A cold training challenge target joins
   * this real load (never a sleep, a second cache or a parallel waiter) before
   * it may open its declared package assets.
   */
  #admission?: Promise<void>;
  /** Identifies the newest admission so an older finalizer never clears it. */
  #admissionToken = 0;
  /** The exact addressed (not resolved) chapter of the newest admission. */
  #admittedAddress?: WalkthroughSessionAddress;
  /**
   * The raw `?mode=` of the newest address actually settled for the admitted
   * chapter, `null` when that address named none. A settled no-mode address
   * that follows a mode-naming one is a deliberate removal (Explore); one that
   * follows another no-mode address — a bookmark, a history entry, an unrelated
   * native target — makes no presentation claim, so the retained pointer mode
   * of the same admitted chapter stands.
   */
  #addressedRawMode: string | null = null;
  #fenceEpoch = 0;
  #authSubscription?: { unsubscribe(): void };
  #activitySubscription?: WalkthroughActivitySubscription;

  /** Lazily imported heavy `/2` presentation modules; never loaded for `/1`. */
  #adapterModule?: typeof import('./walkthrough-chatwright-adapter');
  #playerModule?: typeof import('@chatwright/player-core');
  #projection?: WalkthroughChatwrightPresentation;
  #transport?: PresentationTransport;
  #transportState?: PresentationState;
  #dialogueSegment?: DialogueSegmentContext;
  #dialogueStepId = '';
  #presentationGeneration = 0;
  #playTimer?: ReturnType<typeof setTimeout>;
  /** Deadline of the timer scheduled for the current step, when playing. */
  #playDeadlineAt?: number;
  /** The current step's unelapsed delay captured by a pause. */
  #remainingStepMs?: number;
  #playing = false;
  #typingReveal?: DialogueTypingReveal;
  readonly #dialogueAnnouncement = signal('');
  #activeWait?: WalkthroughActiveWait;
  #nativeAttempt?: ChallengeNativeAttemptContext;
  /** A context that arrived while the training source was still loading. */
  #pendingNativeAttempt?: ChallengeNativeAttemptContext;
  #trainingPins?: WalkthroughTrainingPins;
  #trainingCommit?: string;
  #retainedCompletions: RetainedTrainingCompletion[] = [];
  #authorityGeneration = 1;
  #persistedPresentation?: WalkthroughTrainingPresentation;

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
    // The root owner observes the existing auth state itself, so a UID or
    // anonymous distinction is still fenced after the page is destroyed. It
    // never creates a second auth storage or reads a token.
    this.#authSubscription = this.#auth?.authState
      ?.pipe(takeUntilDestroyed(this.#destroyRef))
      .subscribe((state) => this.setIdentity(walkthroughIdentity(state)));
    // The one ordinary-activity bridge: this page owner listens to the app-root
    // bus and applies each fact to the progress it already owns. No queue,
    // history, logging or second state owner.
    this.#activitySubscription = this.#activity.subscribe((activity) => {
      const routeBinding = this.#queryRouteBinding(activity);
      this.#applyEvidence(
        routeBinding === undefined
          ? { kind: 'activity', activity }
          : { kind: 'activity', activity, routeBinding },
      );
    });
    this.#destroyRef.onDestroy(() => this.destroy());
  }

  readonly #onSignedOut = (): void => {
    this.setIdentity(WALKTHROUGH_ANONYMOUS_IDENTITY);
  };

  readonly #onAuthorityChanged = (): void => {
    this.#invalidateCredential();
  };

  /**
   * Binds the newest actual route. Always replacing is deliberate: a cached or
   * destroyed page's old route must never stay the authority of a later load.
   */
  public bindRoute(route: ActivatedRoute): void {
    this.#route = route;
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

  /**
   * A navigation started. When its target is not this exact visible project,
   * fence and clear the private presentation synchronously, before the target
   * activates. The pointer is retained until the router settles, so a cancelled
   * or failed outside navigation can re-admit the still-visible chapter.
   */
  public observeNavigationStart(url: string): void {
    if (this.#destroyed || this.#suspended || !this.#installed) return;
    const active = this.#resolved;
    if (active === undefined) return;
    const destination = projectOfAddressText(url);
    if (destination !== undefined && equalProjectRef(destination, active)) {
      return;
    }
    this.#navigationFenced = true;
    this.#fence();
    this.#resetSurface();
    this.phase.set('idle');
  }

  /**
   * The router settled on an actual visible route (completion, cancellation or
   * error): bind it, then re-admit the chapter it names. A walkthrough route is
   * loaded from its own matched address; any other route of the same project is
   * re-admitted from the tab pointer, which names the declaring origin. A route
   * outside the pointer's project clears the private context and the pointer.
   */
  public enterRoute(route: ActivatedRoute): Promise<void> {
    if (this.#destroyed || this.#suspended) return Promise.resolve();
    this.bindRoute(route);
    const self = this.#currentSelfNavigation();
    if (self?.handledByIssuer === true) {
      this.#addressedRawMode = route.snapshot.queryParamMap.get('mode');
      // The router is executing exactly the query-only navigation this owner
      // issued and already applied (a mode switch or the consumed `?step=`).
      // A second admission here would abort the live load, re-read the source
      // and flicker the surface. Only this exact navigation is skipped: a
      // genuine visitor chapter/source transition is a different router
      // navigation, and an address transition the issuer does not settle is
      // admitted below.
      return Promise.resolve();
    }
    const force = this.#navigationFenced;
    this.#navigationFenced = false;
    const bound = this.#boundForRoute(route);
    if (bound.kind === 'invalid') {
      this.#failInvalid(bound.message);
      return Promise.resolve();
    }
    if (bound.kind === 'address') {
      // A settled mode-only query/Back-Forward on the same full source,
      // walkthrough and chapter is presentation, not a new admission. The
      // same rule the page's query subscription applies keeps this route's
      // read/training-copy/readiness calls from running twice.
      if (this.#isPresentationOnly(bound.bound)) {
        this.applyRouteMode(bound.bound.rawMode);
        this.#applyCaseSelection(
          route.snapshot.queryParamMap.get('case'),
        );
        return Promise.resolve();
      }
      return this.#beginLoad(bound.bound, { force });
    }
    const project = projectOfRoute(route);
    if (project === undefined) {
      this.#leaveVisibleProject();
      return Promise.resolve();
    }
    const resume = this.#pointerForVisibleProject(project);
    if (resume === undefined) {
      this.#leaveVisibleProject();
      return Promise.resolve();
    }
    // A pointer re-entry while its own admission is still in flight is that
    // same real load (the cold challenge target and the host both bind one
    // navigation); once it settled, a pointer re-entry re-admits the retained
    // chapter under the currently visible project.
    return this.#beginLoad(resume, {
      force: force || this.#admission === undefined,
    });
  }

  /**
   * Whether a route-derived address differs from the newest admitted one only
   * by its presentation (`?mode=` or the consumed one-shot `?step=`), so it
   * must stay a lightweight switch. The full five-field project (source
   * qualifiers included), walkthrough and *addressed* chapter must all match; a
   * former chapter id (canonicalization) or any project/source change is a real
   * admission, exactly as before.
   */
  #isPresentationOnly(bound: BoundWalkthroughAddress): boolean {
    if (!bound.fromRoute) return false;
    if (bound.address.stepId !== undefined) return false;
    if (bound.address.declaringProject !== undefined) return false;
    const phase = this.phase();
    if (phase !== 'loading' && phase !== 'ready') return false;
    const admitted = this.#admittedAddress;
    return (
      admitted !== undefined &&
      equalProjectRef(admitted.project, bound.address.project) &&
      admitted.walkthroughId === bound.address.walkthroughId &&
      admitted.chapterId === bound.address.chapterId
    );
  }

  /** Applies a `?mode=` restored by Back/Forward without re-reading the declaration. */
  public applyRouteMode(raw: string | null): void {
    if (this.#isSelfNavigationEcho()) {
      this.#addressedRawMode = raw;
      // The router is running exactly the navigation this coordinator issued.
      // Its own query echo never overwrites the newest presentation a visitor
      // chose while that navigation was still in flight. A user navigation to
      // the same mode/address is a different router navigation, and is real.
      return;
    }
    // An address that names no mode makes no presentation claim when the
    // previously settled address named none either: re-entering the page or
    // settling the host on a bookmarked, history or native no-mode address must
    // retain the mode restored from the pointer. Dropping a mode the address
    // itself named is a deliberate removal, which still settles to Explore.
    if (raw === null && this.#addressedRawMode === null) return;
    this.#addressedRawMode = raw;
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
    if (this.phase() === 'loading' || this.access()?.kind === 'training-copy') {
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
    this.#applyCaseSelection(query.get('case'));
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

  /**
   * One explicit shell intent. Every branch re-reads the admitted context it
   * currently owns, so a control rendered for another step or another chapter
   * cannot act on the newest one. Exit alone works while there is no admitted
   * chapter, because it is the way out of a refusal.
   */
  public runShellCommand(command: WalkthroughShellCommand): void {
    if (command.kind === 'exit') {
      this.exitWalkthrough();
      return;
    }
    const context = this.#admittedContext();
    if (context === undefined) return;
    // A board-action step delegates every control but Exit to the board
    // tutorial; the shell already hides them, and this is the second guard.
    if (this.shellView()?.boardAction === true) return;
    switch (command.kind) {
      case 'show-target':
        this.#openCurrentTarget(false);
        return;
      case 'previous':
        this.#openPreviousStep();
        return;
      case 'next':
        if (this.mode() === EXPLORE) this.#leaveChapter();
        else this.#advanceGuidedCursor();
        return;
      case 'skip':
        if (this.mode() === GUIDED) this.#skipCurrentAndAdvance();
        return;
      case 'acknowledge':
        if (command.stepId === this.cursorStepId())
          this.acknowledgeCurrentStep();
        return;
      case 'restart':
        void this.restart();
        return;
      case 'explore':
        this.setMode(EXPLORE);
        return;
      case 'copy-link':
        void this.copyChapterLink();
        return;
      case 'select-step':
        this.#selectExploreStep(command.stepId);
        return;
      case 'open-chapter':
        this.openChapter(command.chapterId, this.mode());
        return;
    }
  }

  /**
   * Copies the stable DECLARING chapter address as a complete URL: the actual
   * app origin plus the declaring project, the walkthrough and its canonical
   * chapter id, with no mode, resolved clone, captured value or other query
   * content. A pasted link therefore opens the chapter from outside the app.
   */
  public async copyChapterLink(): Promise<void> {
    const href = this.#declaringChapterHref();
    if (href === '') return;
    const clipboard = globalThis.navigator?.clipboard;
    if (clipboard === undefined || typeof clipboard.writeText !== 'function') {
      this.#shellNotice.set({
        text: 'This browser did not allow copying the chapter link.',
        tone: 'warning',
      });
      return;
    }
    try {
      await clipboard.writeText(this.#absoluteAppLink(href));
      this.#shellNotice.set(undefined);
      this.#shellAnnouncement.set('Chapter link copied.');
    } catch {
      this.#shellNotice.set({
        text: 'This browser did not allow copying the chapter link.',
        tone: 'warning',
      });
    }
  }

  /**
   * The complete URL of an in-app address: the origin this app actually runs
   * on, never a hardcoded host. A context without a usable origin (no location
   * at all) keeps the app-relative address rather than inventing one.
   */
  #absoluteAppLink(href: string): string {
    const location = globalThis.location;
    if (location === undefined) return href;
    try {
      return new URL(href, location.origin).href;
    } catch {
      return href;
    }
  }

  /**
   * Exit clears the active pointer and the private guide, exactly as the owner
   * already did. A native target route stays where it is; a standalone
   * walkthrough page returns to the project page.
   */
  public exitWalkthrough(): void {
    const onWalkthroughPage = this.#onWalkthroughRoute();
    const projectHref = this.projectHref();
    this.clearActivePointer();
    if (onWalkthroughPage && projectHref !== '/') {
      void this.#router.navigateByUrl(projectHref);
    }
  }

  /**
   * Restart clears this walkthrough's progress and pointer in this tab, then
   * re-enters the first chapter through the ordinary admission gates. It does
   * not touch project data; a board-tutorial reset is requested only through a
   * real owner port.
   */
  public async restart(): Promise<void> {
    const declaration = this.declaration();
    const declaring = this.declaringProject();
    const resolved = this.resolvedProject();
    const walkthroughId = this.walkthroughId();
    const chapterId = this.chapterId();
    if (
      declaration === undefined ||
      declaring === undefined ||
      resolved === undefined ||
      !walkthroughId
    ) {
      return;
    }
    const first = declaration.chapters[0];
    if (first === undefined) return;
    const mode = this.mode();
    const targetHref = withQuery(
      projectPageHref(resolved, ['walkthrough', walkthroughId, first.id]),
      `mode=${mode}`,
    );
    const warning = this.storageWarning();
    let result: ReturnType<WalkthroughStateStore['restart']>;
    try {
      result = this.#store.restart({
        declaringProject: declaring,
        walkthroughId,
        format: this.training() === undefined ? '1' : '2',
        // The declaration's board-action steps name the sessions a real owner
        // reset would clear. No reset callback means no board session is
        // touched; it never falls back to project data.
        boardIds: declaration.chapters.flatMap((chapter) =>
          chapter.steps
            .filter(
              (step) =>
                step.target.kind === 'board' && step.target.tutorial === true,
            )
            .map((step) => step.target.boardId ?? ''),
        ),
      });
    } catch {
      this.#shellNotice.set({
        text: 'This walkthrough could not be restarted.',
        tone: 'danger',
      });
      return;
    }
    this.#fence();
    // Reset story clears this tab's narrative position and presentation choices
    // but keeps the bounded accepted-attempt evidence: resetting learner
    // attempts is a separate, explicit owner action.
    this.#persistedPresentation = undefined;
    this.#persistTraining();
    this.#resetSurface();
    this.phase.set('loading');
    this.#mergeWarning(warning);
    this.#mergeWarning(result.warning);
    this.#shellAnnouncement.set('');
    this.#shellNotice.set(undefined);
    if (
      this.#onWalkthroughRoute() &&
      chapterId === first.id &&
      targetHref !== '/'
    ) {
      // Already on the canonical first chapter address: a navigation to the
      // same URL is ignored, so re-admit the bound address explicitly.
      await this.load();
      return;
    }
    if (targetHref !== '/') {
      await this.#navigateToChapter(
        declaring,
        resolved,
        walkthroughId,
        first.id,
        mode,
        false,
        false,
      );
    }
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

  /**
   * Loads the walkthrough address the coordinator is bound to, or the exact
   * validated address a caller supplies (the host's pointer resume). Both go
   * through the same source/access/readiness/progress pipeline.
   */
  public load(address?: WalkthroughSessionAddress): Promise<void> {
    if (this.#destroyed || this.#suspended) return Promise.resolve();
    if (address !== undefined) {
      const bound = this.#boundAddress(address);
      if (bound.kind === 'invalid') {
        this.#failInvalid(bound.message);
        return Promise.resolve();
      }
      if (bound.kind !== 'address') return Promise.resolve();
      return this.#beginLoad(bound.bound, { force: true });
    }
    const route = this.#route ?? this.#injectedRoute ?? undefined;
    if (!route) return Promise.resolve();
    this.bindRoute(route);
    const bound = this.#boundForRoute(route);
    if (bound.kind === 'invalid') {
      this.#failInvalid(bound.message);
      return Promise.resolve();
    }
    if (bound.kind === 'address') {
      return this.#beginLoad(bound.bound, { force: true });
    }
    const project = projectOfRoute(route);
    if (project === undefined) {
      this.#leaveVisibleProject();
      return Promise.resolve();
    }
    const resume = this.#pointerForVisibleProject(project);
    if (resume === undefined) {
      this.#leaveVisibleProject();
      return Promise.resolve();
    }
    return this.#beginLoad(resume, { force: true });
  }

  /**
   * Starts one admission. A non-forced entry for the exact address already
   * loading/ready in this fence epoch is the same admission (the page and the
   * host both bind one real navigation); a forced entry re-admits the same
   * chapter under a newly visible context.
   */
  #beginLoad(
    bound: BoundWalkthroughAddress,
    options: { readonly force?: boolean } = {},
  ): Promise<void> {
    if (this.#destroyed || this.#suspended) return Promise.resolve();
    const key = addressKey(bound.address);
    if (key === this.#admittedKey && this.#admittedEpoch === this.#fenceEpoch) {
      // An ordinary (non-forced) entry for an address already loading is the
      // SAME real admission: every ordinary caller, including a cold challenge
      // target that starts from the matched route, must await that promise
      // instead of beginning a parallel read. Only a settled ready admission
      // may be joined without awaiting. A forced entry (manual refresh, source
      // fence) never joins: it restarts the read even while one is loading,
      // aborting the older one so its late answer stays fenced out.
      if (options.force !== true) {
        if (this.phase() === 'loading') {
          return this.#admission ?? Promise.resolve();
        }
        if (this.phase() === 'ready') {
          return Promise.resolve();
        }
      }
    }
    this.#admittedKey = key;
    this.#admittedEpoch = this.#fenceEpoch;
    this.#admittedAddress = bound.address;
    // Only a real walkthrough address owns a presentation; a pointer resume on
    // an unrelated native target names none.
    this.#addressedRawMode = bound.fromRoute ? bound.rawMode : null;
    const generation = ++this.#generation;
    this.#controller?.abort();
    const controller = new AbortController();
    this.#controller = controller;
    const token = ++this.#admissionToken;
    const admission = this.#load(generation, controller, bound)
      .catch(() => {
        if (generation === this.#generation && !controller.signal.aborted) {
          this.#fail({
            kind: 'unexpected',
            message: 'This walkthrough could not be opened.',
          });
        }
      })
      .finally(() => {
        if (this.#admissionToken === token) this.#admission = undefined;
      });
    this.#admission = admission;
    return admission;
  }

  /**
   * Waits for the one real admission, but never past this challenge open's own
   * abort. The root admission itself keeps running for the visible guide; the
   * caller simply stops waiting, so a leave/destroy/superseded open cannot hang.
   */
  #waitForAdmission(
    admission: Promise<void>,
    signal: AbortSignal | undefined,
  ): Promise<void> {
    if (signal === undefined) return admission;
    if (signal.aborted) {
      return Promise.reject(new Error('Opening this challenge was cancelled.'));
    }
    return new Promise<void>((resolve, reject) => {
      const abort = (): void => {
        signal.removeEventListener('abort', abort);
        reject(new Error('Opening this challenge was cancelled.'));
      };
      signal.addEventListener('abort', abort, { once: true });
      void admission.then(
        () => {
          signal.removeEventListener('abort', abort);
          resolve();
        },
        () => {
          signal.removeEventListener('abort', abort);
          resolve();
        },
      );
    });
  }

  /** One route-derived address, or `not-walkthrough`/`invalid`. */
  #boundForRoute(route: ActivatedRoute): BoundAddressResult {
    const snapshot = route.snapshot;
    const walkthroughId = snapshot.paramMap.get('walkthroughId') ?? '';
    if (walkthroughId === '') return { kind: 'not-walkthrough' };
    const project = projectOfRoute(route);
    if (project === undefined) {
      return {
        kind: 'invalid',
        message: 'This address is not a valid project address.',
      };
    }
    if (!WALKTHROUGH_ID_PATTERN.test(walkthroughId)) {
      return {
        kind: 'invalid',
        message: 'This address does not name a valid walkthrough.',
      };
    }
    const rawMode = snapshot.queryParamMap.get('mode');
    const mode = modeOf(rawMode);
    const step = snapshot.queryParamMap.get('step');
    return {
      kind: 'address',
      bound: {
        fromRoute: true,
        rawMode,
        stepQuery: step !== null,
        address: {
          project,
          walkthroughId,
          chapterId: snapshot.paramMap.get('chapterId') ?? '',
          ...(mode === undefined ? {} : { mode }),
          ...(step === null ? {} : { stepId: step }),
        },
      },
    };
  }

  /** One explicit address from a caller, validated before any read. */
  #boundAddress(address: WalkthroughSessionAddress): BoundAddressResult {
    if (!isValidProjectRef(address.project)) {
      return {
        kind: 'invalid',
        message: 'This address is not a valid project address.',
      };
    }
    if (!WALKTHROUGH_ID_PATTERN.test(address.walkthroughId)) {
      return {
        kind: 'invalid',
        message: 'This address does not name a valid walkthrough.',
      };
    }
    if (
      address.declaringProject !== undefined &&
      !isValidProjectRef(address.declaringProject)
    ) {
      return {
        kind: 'invalid',
        message: 'This address does not name a valid declaring project.',
      };
    }
    return {
      kind: 'address',
      bound: {
        fromRoute: false,
        rawMode: address.mode ?? null,
        stepQuery: address.stepId !== undefined,
        address: {
          ...address,
          project: snapshotProject(address.project),
          ...(address.declaringProject === undefined
            ? {}
            : {
                declaringProject: snapshotProject(address.declaringProject),
              }),
        },
      },
    };
  }

  /**
   * The pointer's own address, only when its resolved project equals the
   * actual visible project on all five fields (optional absence included).
   * The declaring origin travels with it, so a clone's declaration is never
   * read as a fallback.
   */
  #pointerForVisibleProject(
    visible: IProjectRef,
  ): BoundWalkthroughAddress | undefined {
    const read = this.#store.readActivePointer();
    this.#mergeWarning(read.warning);
    if (read.status !== 'found') return undefined;
    const pointer = read.pointer;
    if (!equalProjectRef(pointer.resolvedProject, visible)) return undefined;
    return {
      fromRoute: false,
      rawMode: pointer.mode,
      stepQuery: false,
      address: {
        project: snapshotProject(visible),
        declaringProject: snapshotProject(pointer.declaringProject),
        walkthroughId: pointer.walkthroughId,
        chapterId: pointer.chapterId,
        mode: pointer.mode,
      },
    };
  }

  /**
   * No active chapter belongs to the actual visible context: fence, clear the
   * private presentation and drop the pointer, whose project this route is not.
   */
  #leaveVisibleProject(): void {
    const warning = this.storageWarning();
    const cleared = this.#store.clearActivePointer();
    this.#fence();
    this.#resetSurface();
    this.phase.set('idle');
    // A rejected pointer's own warning survives the surface reset that keeps
    // no private presentation around it.
    this.#mergeWarning(warning);
    this.#mergeWarning(cleared.warning);
  }

  /** The native route of one declared target, or the honest unavailable state. */
  #targetRoute(target: WalkthroughTarget): WalkthroughTargetRoute {
    const resolved = this.resolvedProject();
    const progress = this.#progress;
    if (resolved === undefined || progress === undefined) {
      return {
        kind: 'unavailable',
        reason: 'No admitted project owns this step.',
        target: walkthroughTargetName(target),
      };
    }
    if (target.kind === 'challenge') {
      // The `/2` challenge target is mapped here, not in the ordinary
      // evaluator: the challenge route needs the exact admitted commit.
      return walkthroughChallengeTargetRoute(target, {
        project: resolved,
        commit: this.#trainingCommit,
      });
    }
    if (target.kind === 'training-case') {
      const chapter = this.chapter();
      const training = this.training();
      const caseId = target.manifestCaseId ?? '';
      if (chapter === undefined || training === undefined) {
        return {
          kind: 'unavailable',
          reason:
            'This chapter has no admitted training package, so its Case cannot be opened.',
          target: walkthroughTargetName(target),
        };
      }
      const selection = resolveWalkthroughCaseSelection(
        training.admittedPackage,
        this.declaration()?.chapters ?? [],
        chapter.id,
        caseId,
      );
      if (selection.kind !== 'admitted') {
        return {
          kind: 'unavailable',
          reason:
            'This supplied training Case is not bound to this chapter, so it cannot be opened.',
          target: walkthroughTargetName(target),
        };
      }
      const href = withQuery(
        this.chapterHref(chapter.id, this.mode()),
        `case=${encodeURIComponent(caseId)}`,
      );
      return href.split(/[?#]/u)[0] === '/'
        ? {
            kind: 'unavailable',
            reason: 'This Case cannot be opened from this project.',
            target: walkthroughTargetName(target),
          }
        : { kind: 'href', href };
    }
    const resolution = resolveWalkthroughTarget(
      target,
      progress.progress.captures,
    );
    if (resolution.kind === 'refused') {
      return {
        kind: 'unavailable',
        reason:
          resolution.detail ??
          'This version of DataTug does not know this target.',
        target: walkthroughTargetName(target),
      };
    }
    // The board tutorial's eligibility provider is a separate native contract;
    // until it exists, opening the board with the tutorial query would silently
    // show the ordinary board and claim a step the visitor cannot take.
    if (resolution.target.kind === 'board' && resolution.target.tutorial) {
      return {
        kind: 'unavailable',
        reason:
          'The board tutorial eligibility provider is not wired yet, so this board-action step cannot run.',
        target: walkthroughTargetName(target),
      };
    }
    return walkthroughTargetRoute(resolution.target, {
      project: resolved,
      walkthroughId: this.walkthroughId(),
    });
  }

  /** Plain visitor words for the current step's state, never admission jargon. */
  #shellNoticeFor(
    step: WalkthroughStep | undefined,
    route: WalkthroughTargetRoute | undefined,
  ): WalkthroughShellNotice | null {
    const transient = this.#shellNotice();
    if (transient !== undefined) return transient;
    if (step === undefined) return null;
    if (step.support === 'needs-newer') {
      return {
        text: 'This step needs a newer version of DataTug.',
        tone: 'warning',
      };
    }
    if (step.needs === 'readiness') {
      const prerequisite = this.prerequisiteChapter();
      return {
        text:
          prerequisite === undefined
            ? 'This step needs a prerequisite from an earlier chapter.'
            : `This step needs "${prerequisite.title}" first.`,
        tone: 'warning',
      };
    }
    const readiness = this.readinessNotice();
    if (readiness !== undefined) return { text: readiness, tone: 'warning' };
    if (route?.kind === 'unavailable') {
      return {
        text: `This step is not available in this project (${route.target}).`,
        tone: 'warning',
      };
    }
    if (route?.kind === 'none') {
      // A scripted-dialogue step is presented by this guide itself; its
      // authored target is deliberately empty, so there is no missing page to
      // report on every automatic narrative transition.
      if (step.kind === 'scripted-dialogue') return null;
      return { text: 'This step has no page to open.', tone: 'info' };
    }
    return null;
  }

  #declaringChapterHref(): string {
    const declaring = this.declaringProject();
    const walkthroughId = this.walkthroughId();
    const chapter = this.chapter();
    if (declaring === undefined || !walkthroughId || chapter === undefined)
      return '';
    const href = projectPageHref(declaring, [
      'walkthrough',
      walkthroughId,
      chapter.id,
    ]);
    return href === '/' ? '' : href;
  }

  #openCurrentTarget(replaceUrl: boolean): void {
    const stepId = this.cursorStepId();
    if (stepId === '') return;
    this.#openStepTarget(stepId, replaceUrl);
  }

  #openStepTarget(stepId: string, replaceUrl: boolean): void {
    const chapter = this.chapter();
    const step = chapter?.steps.find((candidate) => candidate.id === stepId);
    if (step === undefined) return;
    this.#openTarget(step.target, replaceUrl);
  }

  #openTarget(target: WalkthroughTarget, replaceUrl: boolean): boolean {
    const route = this.#targetRoute(target);
    if (route.kind === 'href') {
      // The Show Case action is presentation only: validate and apply the
      // untrusted selection before navigating, and never touch step progress.
      if (target.kind === 'training-case') {
        this.#applyCaseSelection(target.manifestCaseId ?? '');
      }
      this.#shellNotice.set(undefined);
      this.#navigateToHref(route.href, replaceUrl);
      return true;
    }
    if (route.kind === 'unavailable') {
      this.#shellNotice.set({
        text: `This step is not available in this project (${route.target}).`,
        tone: 'warning',
      });
      return false;
    }
    this.#shellNotice.set({
      text: 'This step has no page to open.',
      tone: 'info',
    });
    return false;
  }

  #openPreviousStep(): void {
    const chapter = this.chapter();
    if (chapter === undefined) return;
    const eligible = chapter.steps.filter((step) =>
      step.modes.includes(this.mode()),
    );
    const index = eligible.findIndex(
      (step) => step.id === this.cursorStepId(),
    );
    if (index <= 0) return;
    const previous = eligible[index - 1];
    if (this.#moveCursor(previous.id)) {
      this.#openStepTarget(previous.id, false);
    }
  }

  /**
   * Applies the untrusted `?case=` selection against the newest admitted
   * chapter and package. It only sets presentation signals: no progress fact,
   * capture, challenge attempt, SQL or Check is touched.
   */
  #applyCaseSelection(rawCaseId: string | null): void {
    const chapter = this.chapter();
    const training = this.training();
    if (rawCaseId === null || rawCaseId === '') {
      this.#clearCaseSelection();
      return;
    }
    if (
      this.phase() !== 'ready' ||
      this.access()?.kind !== 'allowed' ||
      chapter === undefined ||
      training === undefined
    ) {
      // A load still in progress applies its newest route query when it
      // settles; a denied or absent chapter keeps no Case content.
      this.#clearCaseSelection();
      return;
    }
    const selection = resolveWalkthroughCaseSelection(
      training.admittedPackage,
      this.declaration()?.chapters ?? [],
      chapter.id,
      rawCaseId,
    );
    if (selection.kind === 'admitted') {
      const view = buildWalkthroughCaseView(
        training.admittedPackage,
        selection.caseId,
      );
      if (view !== undefined) {
        this.caseRefusal.set(undefined);
        this.caseView.set(view);
        return;
      }
    }
    this.caseView.set(undefined);
    this.caseRefusal.set(
      selection.kind === 'refused'
        ? selection.refusal
        : { kind: 'missing', caseId: rawCaseId },
    );
  }

  #clearCaseSelection(): void {
    this.caseView.set(undefined);
    this.caseRefusal.set(undefined);
  }

  /** Guided Next moves the cursor only: it never completes, executes or runs. */
  #advanceGuidedCursor(): void {
    const chapter = this.chapter();
    if (chapter === undefined) return;
    const eligible = chapter.steps.filter((step) =>
      step.modes.includes(GUIDED),
    );
    const index = eligible.findIndex(
      (step) => step.id === this.cursorStepId(),
    );
    if (index < 0) {
      // The honest empty cursor is the all-consumed terminal: its Next is the
      // real chapter-next/finish exit, never a silent jump back to step one.
      this.#leaveChapter();
      return;
    }
    if (index < eligible.length - 1) {
      this.#moveCursor(eligible[index + 1].id);
      return;
    }
    // The last step's Next is the real chapter-next/finish exit.
    this.#leaveChapter();
  }

  /** Explicit Skip records the skip, then advances without completing. */
  #skipCurrentAndAdvance(): void {
    const chapter = this.chapter();
    const progress = this.#progress;
    const stepId = this.cursorStepId();
    if (chapter === undefined || progress === undefined || stepId === '')
      return;
    const step = chapter.steps.find((candidate) => candidate.id === stepId);
    if (step === undefined) return;
    const write = progress.skip(stepId);
    if (!write.applied && write.reason !== 'no-change') {
      this.#mergeWarning(write.warning);
      return;
    }
    this.#mergeWarning(write.warning);
    this.#refreshSteps(
      chapter,
      progress.progress,
      this.mode(),
      this.readiness(),
      stepId,
    );
    this.#shellNotice.set(undefined);
    this.#advanceGuidedCursor();
    this.#shellAnnouncement.set(`Step "${step.title}" skipped.`);
  }

  /** Explore checklist selection: its cursor and its target, never a completion. */
  #selectExploreStep(stepId: string): void {
    if (this.mode() !== EXPLORE) return;
    if (!this.#moveCursor(stepId)) return;
    this.#openStepTarget(stepId, false);
  }

  /**
   * One manual cursor move. It writes only the bounded tab cursor, refreshes
   * the displayed rows, asks the shell to focus its heading and never treats
   * the move as a completion, skip, navigation or execution.
   */
  #moveCursor(stepId: string): boolean {
    const chapter = this.chapter();
    const progress = this.#progress;
    if (chapter === undefined || progress === undefined) return false;
    if (
      !chapter.steps.some(
        (step) => step.id === stepId && step.modes.includes(this.mode()),
      )
    ) {
      return false;
    }
    const write = progress.moveTo(stepId);
    if (!write.applied && write.reason !== 'no-change') {
      this.#mergeWarning(write.warning);
      return false;
    }
    this.#mergeWarning(write.warning);
    this.#refreshSteps(
      chapter,
      progress.progress,
      this.mode(),
      this.readiness(),
    );
    this.#shellFocusRequest.update((request) => request + 1);
    this.#shellAnnouncement.set('');
    this.#shellNotice.set(undefined);
    return true;
  }

  /**
   * The visible label of the chapter's real Next exit (REQ:chapter-next-exit):
   * the following chapter's authored title, or the declaration's `finish` exit
   * when this is the last chapter. It names the actual destination and nothing
   * else — no resolved clone, mode or capture value.
   */
  #nextExitLabel(): string | undefined {
    const next = this.nextChapter();
    if (next !== undefined) return `Next: ${next.title}`;
    const declaration = this.declaration();
    if (declaration === undefined) return undefined;
    const finish = declaration.finish;
    if (finish.kind === 'chapter') {
      const chapter = declaration.chapters.find(
        (candidate) => candidate.id === finish.chapter,
      );
      if (chapter !== undefined) return `Next: ${chapter.title}`;
    }
    return 'Finish';
  }

  /** Next chapter, else the declaration's real finish exit. */
  #leaveChapter(): void {
    const next = this.nextChapter();
    if (next !== undefined) {
      this.openChapter(next.id, this.mode());
      return;
    }
    const finish = this.declaration()?.finish;
    switch (finish?.kind) {
      case 'chapter':
        this.openChapter(finish.chapter, this.mode());
        return;
      case 'walkthrough': {
        const project = this.resolvedProject();
        if (project === undefined) return;
        const href = projectPageHref(project, [
          'walkthrough',
          finish.walkthrough,
        ]);
        if (href !== '/')
          void this.#router.navigateByUrl(href).catch(() => false);
        return;
      }
      case 'target':
        this.#openTarget(finish.target, false);
        return;
      default:
        this.openIndex();
    }
  }

  /**
   * A cold Explore chapter link opens the chapter's declared entry target once,
   * replacing the chapter address so Back leaves the walkthrough instead of
   * looping. It never derives route.loaded from the resulting URL.
   */
  #maybeOpenExploreEntry(
    bound: BoundWalkthroughAddress,
    chapter: WalkthroughChapter,
  ): void {
    if (this.mode() !== EXPLORE) return;
    // Only an actual settled navigation can back a visible chapter link; a
    // route object bound directly by a unit harness is not one.
    if (!this.#router.navigated) return;
    if (!bound.fromRoute || bound.address.chapterId === '' || bound.stepQuery)
      return;
    const key = addressKey(bound.address);
    if (this.#entryTargetOpenedKey === key) return;
    this.#entryTargetOpenedKey = key;
    const entry =
      chapter.steps.find((step) => step.id === chapter.entryStepId) ??
      chapter.steps.find(
        (step) => step.modes.includes(EXPLORE) && step.target.kind !== 'none',
      );
    if (entry === undefined) return;
    const route = this.#targetRoute(entry.target);
    if (route.kind === 'href') {
      this.#navigateToHref(route.href, true);
      return;
    }
    if (route.kind === 'unavailable') {
      this.#shellNotice.set({
        text: `This chapter's first step is not available in this project (${route.target}).`,
        tone: 'warning',
      });
    }
  }

  async #load(
    generation: number,
    controller: AbortController,
    bound: BoundWalkthroughAddress,
  ): Promise<void> {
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

    const address = bound.address;
    const routed = snapshotProject(address.project);
    const rawId = address.walkthroughId;
    const rawChapter = address.chapterId;
    this.walkthroughId.set(rawId);
    this.chapterId.set(rawChapter);
    this.#sourceKey = sourceQualifierKey(routed);
    this.#resolved = routed;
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
    const recordedOrigin = address.declaringProject;
    if (recordedOrigin !== undefined) {
      const origin = snapshotProject(recordedOrigin);
      const pointerProvesOrigin =
        pointer !== undefined &&
        pointer.walkthroughId === rawId &&
        equalProjectRef(pointer.resolvedProject, routed) &&
        equalProjectRef(pointer.declaringProject, origin);
      if (!pointerProvesOrigin && !equalProjectRef(origin, routed)) {
        // The pointer this load was derived from is gone or changed. Read the
        // visible project's declaration only when it *is* the origin; never a
        // clone's declaration as a fallback.
        this.#fail({
          kind: 'source',
          reason: 'source-unavailable',
          message:
            'This walkthrough origin is no longer available in this tab.',
        });
        return;
      }
      declaring = origin;
    } else if (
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
    let declaration: WalkthroughDeclaration;
    let trainingReady: WalkthroughTrainingSourceReady | undefined;
    if (parsed.accepted && parsed.definition !== undefined) {
      declaration = parsed.definition;
    } else {
      // A `/2` declaration is a `newerClient` result of the ordinary parser, so
      // the explicit training entry point decides whether this is exactly `/2`
      // or a later major. Only the explicit `/2` path may read a package, a
      // sidecar or native definitions.
      const training = parseWalkthroughTrainingDeclaration(rawId, source.bytes);
      if (!alive()) return;
      if (!training.accepted || training.definition === undefined) {
        if (training.newerClient || parsed.newerClient) {
          this.#fail({
            kind: 'declaration',
            newerClient: true,
            issues: parsed.issues,
          });
          return;
        }
        this.#fail({
          kind: 'declaration',
          newerClient: false,
          issues:
            training.issues.length > 0 ? training.issues : parsed.issues,
        });
        return;
      }
      const readTraining = this.#reader.readTraining?.bind(this.#reader);
      if (readTraining === undefined) {
        this.#fail({
          kind: 'source',
          reason: 'source-unavailable',
          message:
            'This build cannot read a /2 training source in this project context.',
        });
        return;
      }
      const loaded = await readTraining({
        project: declaring,
        walkthroughId: rawId,
        signal: controller.signal,
      });
      if (!alive()) return;
      if (loaded.kind !== 'ready') {
        this.#fail({
          kind: 'source',
          reason: loaded.reason,
          message: loaded.message,
        });
        return;
      }
      // The same source that was just addressed must back every declared pin.
      // A branch that moved between the two reads is refused, never accepted
      // as newer content or mixed with the first read's declaration.
      if (
        loaded.walkthroughId !== rawId ||
        loaded.commit !== source.commit ||
        loaded.declaringProject.storeId !== declaring.storeId ||
        loaded.declaringProject.projectId !== declaring.projectId ||
        loaded.declarationSha256 !== sha256Hex(source.bytes) ||
        loaded.training.declaration.revision !== loaded.declarationSha256
      ) {
        this.#fail({
          kind: 'source',
          reason: 'pin-mismatch',
          message:
            'The training declaration changed while it was being read, so this chapter was not opened. Reload to use the current pinned content.',
        });
        return;
      }
      declaration = loaded.training.declaration;
      trainingReady = loaded;
    }
    this.declaration.set(declaration);
    this.training.set(trainingReady);

    let chapter: WalkthroughChapter | undefined;
    if (rawChapter !== '') {
      chapter = resolveWalkthroughChapter(declaration.chapters, rawChapter);
      if (chapter === undefined) {
        if (!bound.fromRoute) {
          // This chapter came from the tab pointer on an unrelated native
          // target: the declaration no longer has it. Deactivate the pointer
          // and leave the target alone instead of pinning an error overlay
          // (and re-reading the declaration) on every project navigation. A
          // genuine walkthrough address still reports the honest refusal.
          this.#leaveVisibleProject();
          return;
        }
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
    const rawMode = this.#takePendingPresentation(generation, bound.rawMode);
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
      // the admitted load continues here instead of waiting for a reload. A
      // pointer-derived load on an unrelated native target never rewrites that
      // target's address; it normalizes the retained state only.
      const addressedMode = bound.fromRoute
        ? (this.#route?.snapshot.queryParamMap.get('mode') ?? rawMode)
        : rawMode;
      if (
        bound.fromRoute &&
        (rawChapter !== chapter.id ||
          (addressedMode !== null && addressedMode !== mode))
      ) {
        await this.#navigateToChapter(
          startedDeclaring,
          routed,
          rawId,
          chapter.id,
          mode,
          true,
          // The canonical address is a genuine chapter transition; the settled
          // route admits it once with the retained presentation carried across.
          false,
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
            false,
          );
          if (!alive()) return;
          mode = this.#adoptPresentation(chapter, mode);
        }
      }
    }

    const stepIds = declaration.chapters.flatMap((candidate) =>
      candidate.steps.map((step) => step.id),
    );
    const progressFormat: WalkthroughProgressFormat =
      trainingReady === undefined ? '1' : '2';

    if (chapter === undefined) {
      const progress = this.#openProgress(
        declaring,
        rawId,
        declaration,
        stepIds,
        progressFormat,
      );
      if (!alive()) return;
      if (progress === undefined) return;
      // A Guided base URL opens the chapter owning the stored eligible cursor,
      // else the first unfinished chapter; a no-mode (or Explore) index remains
      // the index. `rawMode` already reconciled any query change during the
      // source wait.
      if (bound.fromRoute && rawMode === GUIDED) {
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
            // The entry chapter is admitted by the settled route's own load.
            false,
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
            progressFormat,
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
        if (!bound.fromRoute) {
          // A pointer-derived admission on an unrelated native target never
          // rewrites that target's URL. Expose the copy gate instead.
          this.access.set({
            kind: 'training-copy',
            reason: decision.reason,
            availability,
          });
          this.#pendingPresentation = undefined;
          this.phase.set('ready');
          return;
        }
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
          // The copy's own settled route admits the resolved project.
          false,
        );
        return;
      }
      case 'allowed':
        break;
    }

    const resolved = decision.resolvedProject;
    this.#resolved = snapshotProject(resolved);
    this.resolvedProject.set(this.#resolved);

    let progress = this.#openProgress(
      declaring,
      rawId,
      declaration,
      stepIds,
      progressFormat,
    );
    if (!alive()) return;
    if (progress === undefined) return;

    if (trainingReady !== undefined) {
      const openedProgress = await this.#openTrainingSession(
        trainingReady,
        declaration,
        progress,
      );
      if (!alive()) return;
      if (openedProgress === undefined) return;
      progress = openedProgress;
    }

    // An internal `?step=` continuation from sign-in is admitted only against
    // this declared chapter and mode, then consumed exactly once. A stale or
    // hostile step value is stripped without touching progress.
    const requestedStep = bound.address.stepId ?? '';
    if (requestedStep !== '') {
      if (
        chapter.steps.some(
          (step) => step.id === requestedStep && step.modes.includes(mode),
        )
      ) {
        progress.moveTo(requestedStep);
      }
      if (bound.stepQuery) this.#consumeStepQuery();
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
      this.readinessNotice.set(walkthroughReadinessNotice(chapter, readiness));
      // The newest presentation chosen while readiness was pending owns the
      // settled cursor and pointer; a stale local mode never overwrites them.
      mode = this.#adoptPresentation(chapter, mode);
    }

    this.#writePointer(declaring, rawId, chapter.id, mode, resolved);
    this.#refreshSteps(chapter, progress.progress, mode, this.readiness());
    this.#pendingPresentation = undefined;
    this.phase.set('ready');
    // A cold deep link or refresh restores its Case only after this exact
    // chapter and package were admitted. A pointer-derived admission on a
    // native target never reads that target's unrelated `case` query.
    this.#applyCaseSelection(
      this.#onWalkthroughRoute()
        ? (this.#route?.snapshot.queryParamMap.get('case') ?? null)
        : null,
    );
    this.#maybeOpenExploreEntry(bound, chapter);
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
    // A pointer-derived admission on a native target never moves that target's
    // URL into a walkthrough address; only a real walkthrough route owns one.
    if (this.#onWalkthroughRoute()) this.#navigateOwnQuery({ mode });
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

  /**
   * The real Show Case link of one declared step, or '' when this chapter/
   * package does not bind that Case. It is a plain href; opening it is ordinary
   * chapter navigation and never a step completion or execution.
   */
  public caseHrefForStep(step: WalkthroughStep): string {
    if (step.target.kind !== 'training-case') return '';
    const route = this.#targetRoute(step.target);
    return route.kind === 'href' ? route.href : '';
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
      // The explicit continuation's settled route admits the ready copy.
      false,
    );
  }

  /**
   * The shell's Exit/dismiss control (C) clears exactly this tab's pointer and
   * synchronously fences and clears the private presentation.
   */
  public clearActivePointer(): void {
    // An earlier durable-storage rejection is still true after Exit; the
    // surface reset must not silently replace it with the clear result.
    const warning = this.storageWarning();
    const result = this.#store.clearActivePointer();
    this.#fence();
    this.#resetSurface();
    this.phase.set('idle');
    this.#mergeWarning(warning);
    this.#mergeWarning(result.warning);
  }

  public destroy(): void {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.#suspended = true;
    this.#fence();
    this.#resetSurface();
    this.#authSubscription?.unsubscribe();
    this.#authSubscription = undefined;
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
  #issueSelfNavigation(input: {
    readonly handledByIssuer: boolean;
    readonly walkthroughId?: string;
    readonly chapterId?: string;
    readonly declaringProject?: IProjectRef;
    readonly resolvedProject?: IProjectRef;
  }): SelfNavigationToken {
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
      handledByIssuer: input.handledByIssuer,
    });
    return token;
  }

  /** Consumes exactly one issued navigation's record; never another's. */
  #settleSelfNavigation(token: SelfNavigationToken): void {
    this.#selfNavigations.delete(token);
  }

  /**
   * One native target navigation this coordinator issues itself. The token
   * proves it to the host's own router subscription, so the already-admitted
   * chapter survives the same-project transfer without a second declaration
   * read; a manual navigation to the same route still admits normally.
   */
  #navigateToHref(href: string, replaceUrl: boolean): void {
    const token = this.#issueSelfNavigation({ handledByIssuer: true });
    void this.#router
      .navigateByUrl(href, { replaceUrl, info: token })
      .catch(() => false)
      .finally(() => this.#settleSelfNavigation(token));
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
    // The presentation was already applied by the load issuing this query; its
    // echo must not start a second admission.
    const token = this.#issueSelfNavigation({ handledByIssuer: true });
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
    ++this.#fenceEpoch;
    this.#controller?.abort();
    this.#controller = undefined;
    this.#progress = undefined;
    this.#pendingPresentation = undefined;
    this.#resetDialoguePlayback();
    this.#activeWait = undefined;
    this.#nativeAttempt = undefined;
    this.#pendingNativeAttempt = undefined;
    // Every navigation issued for the fenced context loses its origin proof:
    // its later completion is just another router navigation, never a carry.
    this.#selfNavigations.clear();
  }

  /** Clear the old private view before any async answer of the new context. */
  #invalidateAndReload(): void {
    // A new principal/credential is a new tab authority: every private `/2`
    // presentation and accepted-attempt record is dropped before the reload.
    this.#clearTrainingPrivate();
    this.#authorityGeneration += 1;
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
      this.#clearTrainingPrivate();
      this.#authorityGeneration += 1;
      this.#fence();
      return;
    }
    this.#invalidateAndReload();
  }

  /** One-shot internal step continuation: remove it from the address. */
  #consumeStepQuery(): void {
    this.#navigateOwnQuery({ step: null });
  }

  /**
   * Whether the actually bound route is a walkthrough address. A native target
   * may carry a `walkthrough` *query* for board tutorial eligibility, but never
   * a `walkthroughId` path parameter, so it cannot be mistaken for one.
   */
  #onWalkthroughRoute(): boolean {
    return (this.#route?.snapshot.paramMap.get('walkthroughId') ?? '') !== '';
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
    const preferred: WalkthroughMode = requested ?? fromPointer ?? EXPLORE;
    return preferred === GUIDED && !chapterHasMode(chapter, GUIDED)
      ? EXPLORE
      : preferred;
  }

  #bumpSummary(): void {
    this.#summaryRevision.update((revision) => revision + 1);
  }

  #openProgress(
    declaring: IProjectRef,
    walkthroughId: string,
    declaration: WalkthroughDeclaration,
    stepIds: readonly string[],
    format: WalkthroughProgressFormat = '1',
  ): WalkthroughProgressStore | undefined {
    try {
      // `/2` progress is opened against the same four pins as the `/2` session,
      // so the record itself rejects older content on every open path.
      const training = format === '2' ? this.training() : undefined;
      const progress = this.#store.openProgress({
        declaringProject: declaring,
        walkthroughId,
        revision: declaration.revision,
        // The whole walkthrough's ids: opening one chapter never prunes
        // another chapter's retained progress.
        stepIds,
        format,
        ...(training === undefined
          ? {}
          : { pins: this.#pinsFor(training) }),
      });
      this.#progress = progress;
      this.#mergeWarning(progress.openResult.warning);
      this.#bumpSummary();
      return progress;
    } catch {
      this.#fail({
        kind: 'unexpected',
        message: 'This tab progress could not be opened.',
      });
      return undefined;
    }
  }

  /** The exact four immutable pins a `/2` load is admitted under. */
  #pinsFor(training: WalkthroughTrainingSourceReady): WalkthroughTrainingPins {
    return {
      contentPin: training.training.contentPin,
      declarationSha256: training.training.declarationSha256,
      narrativeSha256: training.training.narrativeSha256,
      trainingPackageSha256: training.training.trainingPackageSha256,
    };
  }

  /**
   * Renders one chapter's rows from a progress copy. A caller that is reflecting
   * a fact passes the cursor this page already displays, so a refresh never
   * advances the visitor's position; an absent display keeps the existing
   * stored-cursor-or-first-unconsumed rule.
   */
  #refreshSteps(
    chapter: WalkthroughChapter,
    progress: WalkthroughProgress,
    mode: WalkthroughMode,
    readiness: WalkthroughAssetExistence | undefined,
    displayedCursor?: string,
  ): void {
    const blocked = new Set(
      readiness !== undefined && readiness.kind !== 'exists'
        ? walkthroughReadinessBlockedStepIds(chapter)
        : [],
    );
    const cursor =
      displayedCursor !== undefined &&
      (displayedCursor === '' ||
        chapter.steps.some(
          (step) =>
            step.id === displayedCursor && step.modes.includes(mode),
        ))
        ? displayedCursor
        : chapterCursorStepId(chapter, progress, mode);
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
    this.#bumpSummary();
    this.#syncDialogueWithCursor();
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
   * The one route binding a genuine `route.loaded` fact can witness here.
   *
   * Only the saved-query route has an admitted adapter today: `routeKind` must
   * be `query`, and the fact must name exactly one non-empty query id. The
   * descriptor target is built from that id alone with an empty parameter list;
   * an authored step's parameters are never copied into it, so this signal can
   * never manufacture a match for a parameterized target. Every other target
   * kind stays unsupported instead of being guessed from a URL or wildcard.
   */
  #queryRouteBinding(
    activity: WalkthroughActivity,
  ): WalkthroughRouteBinding | undefined {
    if (activity.signal !== 'route.loaded') return undefined;
    if (activity.routeKind !== 'query') return undefined;
    if (!Array.isArray(activity.assetIds) || activity.assetIds.length !== 1)
      return undefined;
    const queryId: unknown = activity.assetIds[0];
    if (typeof queryId !== 'string' || queryId.length === 0) return undefined;
    return {
      target: { kind: 'query', queryId, parameters: [] },
      routeKind: 'query',
      assetIds: [queryId],
    };
  }

  /**
   * Applies one evidence fact to exactly the context this page owns now.
   *
   * The pure evaluator runs synchronously over the admitted context. The one
   * write presents that context's store baseline token, so `applyBatch` itself
   * refuses a proposal a sibling write has already superseded; there is no
   * second context capture to compare. This one fact's completions and captures
   * commit together. Nothing here moves the cursor, switches chapter or mode,
   * navigates, runs a target or enqueues a replay; a refusal leaves both fields
   * untouched.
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
    const write = context.progress.applyBatch(context.baseline.token, {
      completed,
      captures,
    });
    if (write.applied) {
      this.#mergeWarning(write.warning);
      this.#refreshActivityRows(context);
      const titles = completed
        .map(
          (stepId) =>
            context.chapter.steps.find((step) => step.id === stepId)?.title,
        )
        .filter((title): title is string => title !== undefined);
      if (titles.length === 1) {
        this.#shellAnnouncement.set(`Step "${titles[0]}" completed.`);
      } else if (titles.length > 1) {
        this.#shellAnnouncement.set(`${titles.length} steps completed.`);
      }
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
   * Renders the step rows this page actually shows from the applied progress.
   * The displayed cursor is preserved: a fact refreshes statuses but never
   * advances the visitor's position. The stored cursor is not written.
   */
  #refreshActivityRows(context: ActivityContext): void {
    this.#refreshSteps(
      context.chapter,
      context.progress.progress,
      context.mode,
      context.readiness,
      this.cursorStepId(),
    );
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
      this.training() === undefined ? '1' : '2',
    );
    if (reopened === undefined) return;
    this.#refreshSteps(
      context.chapter,
      reopened.progress,
      context.mode,
      context.readiness,
      this.cursorStepId(),
    );
  }

  // -------------------------------------------------------------------------
  // /2 training runtime: presentation, native validation and pin fencing
  // -------------------------------------------------------------------------

  /**
   * One explicit dialogue intent. Every branch re-reads the admitted dialogue
   * context it currently owns, so a stale control cannot act on newer content.
   * Seek and Watch are pure presentation: they never run SQL or a Check, open a
   * Work item, consume an outcome or grant credit.
   */
  public runDialogueCommand(command: WalkthroughDialogueCommand): void {
    const context = this.#currentDialogueSegment();
    const transport = this.#transport;
    if (context === undefined || transport === undefined) return;
    if (this.#suspended || this.#destroyed) return;
    switch (command.kind) {
      case 'play':
        this.#playDialogue();
        return;
      case 'pause':
        this.#pauseDialogue('Paused.');
        return;
      case 'seek': {
        if (!Number.isSafeInteger(command.index)) return;
        const index = Math.min(
          context.lastIndex,
          Math.max(context.firstIndex, command.index),
        );
        this.#pauseDialogue('');
        // The captured remainder belongs to the old position, not this seek.
        this.#remainingStepMs = undefined;
        // A seek is a direct reconstruction: the settled text is shown, never
        // a partially typed animation. It revokes the transport ticket, so the
        // wait that was bound to that ticket no longer exists.
        this.#typingReveal = undefined;
        this.#activeWait = undefined;
        const state = transport.seek(index);
        this.#transportState = state;
        this.#dialogueAnnouncement.set(
          state.status === 'preview'
            ? 'Preview position. Previewing grants no completion.'
            : '',
        );
        this.#refreshDialogue();
        this.#persistPresentation();
        return;
      }
      case 'mode': {
        if (command.mode === this.presentationMode()) return;
        this.presentationMode.set(command.mode);
        this.#dialogueAnnouncement.set(
          command.mode === 'watch'
            ? 'Watch shows labelled reference outcomes and grants no learner credit.'
            : 'Play waits for a genuine challenge validation at each checkpoint.',
        );
        if (command.mode === 'watch') {
          // Watch may pass a barrier as a labelled reference presentation.
          if (this.#transportState?.wait) this.#releaseTicketAsReference();
        } else {
          // Reference playback releases barriers inside one transport lifetime.
          // Returning to Play must not inherit those releases, or a watched
          // outcome would silently count as learner validation. A fresh
          // lifetime keeps the accepted-attempt evidence but re-opens every
          // unresolved mapped checkpoint.
          this.#restartPlaybackLifetime();
        }
        this.#persistPresentation();
        this.#refreshDialogue();
        return;
      }
      case 'speed': {
        if (command.speed === this.presentationSpeed()) return;
        this.presentationSpeed.set(command.speed);
        this.#typingReveal = undefined;
        void this.#reprojectPresentation();
        this.#persistPresentation();
        return;
      }
      case 'typing': {
        if (command.preset === this.typingPreset()) return;
        this.typingPreset.set(command.preset);
        this.#typingReveal = undefined;
        void this.#reprojectPresentation();
        this.#persistPresentation();
        this.#refreshDialogue();
        return;
      }
      case 'reduced-motion': {
        if (command.enabled === this.reducedMotion()) return;
        this.reducedMotion.set(command.enabled);
        this.#typingReveal = undefined;
        void this.#reprojectPresentation();
        this.#persistPresentation();
        return;
      }
      case 'open-challenge': {
        const step = context.chapter.steps.find(
          (candidate) =>
            candidate.id === command.stepId &&
            candidate.target.kind === 'challenge',
        );
        if (step === undefined) return;
        // An explicit learner action, never an automatic playback effect.
        this.#openTarget(step.target, false);
        return;
      }
    }
  }

  /**
   * The page's real native attempt identity. It binds a wait only when its
   * challenge/revision/commit equal an admitted challenge step of this session;
   * nothing from a URL, caller string or another project is accepted.
   */
  public acceptChallengeAttemptContext(
    context: ChallengeNativeAttemptContext | undefined,
  ): void {
    if (this.#destroyed || this.#suspended) return;
    if (context === undefined) {
      this.#nativeAttempt = undefined;
      this.#pendingNativeAttempt = undefined;
      this.#activeWait = undefined;
      return;
    }
    if (this.training() === undefined || this.#trainingPins === undefined) {
      // The page may publish its attempt before this tab re-admits the training
      // source. Keep the narrow summary until the exact pins are admitted.
      this.#pendingNativeAttempt = { ...context };
      return;
    }
    const step = this.#challengeStepFor(context);
    if (step === undefined) return;
    if (context.attemptId.length === 0) return;
    this.#nativeAttempt = { ...context };
    this.#bindWaitForCurrentBarrier(step);
  }

  /**
   * One settled native submission. Only a complete pass from the challenge
   * owner's whole-attempt validation and the exact active attempt/generation
   * can satisfy the one mapped checkpoint; every other reply is a no-op.
   */
  public acceptChallengeValidation(
    validation: ChallengeNativeValidation,
  ): void {
    if (this.#destroyed || this.#suspended) return;
    const step = this.#challengeStepFor(validation);
    if (step === undefined) return;
    const native = this.#nativeAttempt;
    if (native !== undefined && native.attemptId !== validation.attemptId) {
      // A stale attempt's late reply can never satisfy anything here.
      return;
    }
    const wait = this.#activeWait;
    if (wait === undefined) {
      // The learner may solve the challenge step before the dialogue step is
      // current. The native owner's whole-attempt pass is the same evidence;
      // retain it once so the later dialogue barrier can resume without a
      // second submission. It still requires the exact admitted pins and a
      // complete pass over every required part.
      this.#consumeDirectCompletion(step, validation);
      return;
    }
    if (
      wait.chapterId !== this.chapter()?.id ||
      wait.challengeStepId !== step.id
    ) {
      return;
    }
    if (
      native === undefined ||
      native.attemptId !== validation.attemptId
    ) {
      return;
    }
    if (String(validation.submissionGeneration) !== wait.submissionGeneration) {
      return;
    }
    const envelope = this.#envelopeFor(validation, step, wait.chapterId);
    if (envelope === undefined) return;
    const decision = matchWalkthroughCheckpointEnvelope(
      wait,
      envelope,
      this.#trainingAuthority(),
    );
    if (decision.verdict !== 'consume') return;
    this.#activeWait = undefined;
    this.#consumeCompletion(wait, validation);
    this.#completeCurrentTrainingStep(step.id);
    this.#dialogueAnnouncement.set(
      'Validation accepted. The dialogue resumes from this checkpoint.',
    );
    this.#releaseTicketAndContinue();
  }

  /**
   * The exact package-declared manifest/fixture bytes for a challenge route in
   * this admitted training session. Only the same declaring project, commit and
   * declared challenge revision can receive them; any other route gets nothing
   * and keeps the ordinary canonical project path.
   */
  public declaredChallengeAssets(
    ref: IProjectRef,
    pin: ChallengeRoutePin,
  ): ChallengeDeclaredAssets | undefined {
    if (this.#destroyed || this.#suspended) return undefined;
    const training = this.training();
    const declaring = this.declaringProject();
    if (
      training === undefined ||
      this.#trainingPins === undefined ||
      declaring === undefined ||
      pin.commit !== this.#trainingCommit ||
      !equalProjectRef(ref, declaring)
    ) {
      return undefined;
    }
    const revision = String(pin.revision);
    const step = training.training.challengeSteps.find(
      (candidate) =>
        candidate.challengeId === pin.challengeId &&
        candidate.revision === revision &&
        candidate.assets !== undefined,
    );
    if (step?.assets === undefined) return undefined;
    const manifestBytes = Number(step.assets.manifest.bytes);
    if (!Number.isSafeInteger(manifestBytes) || manifestBytes <= 0) {
      return undefined;
    }
    const fixtures: {
      readonly fixtureId: string;
      readonly asset: {
        readonly path: string;
        readonly sha256: string;
        readonly bytes: number;
      };
    }[] = [];
    for (const fixture of step.assets.fixtures) {
      const bytes = Number(fixture.asset.bytes);
      if (!Number.isSafeInteger(bytes) || bytes <= 0) return undefined;
      fixtures.push({
        fixtureId: fixture.fixtureId,
        asset: {
          path: fixture.asset.path,
          sha256: fixture.asset.sha256,
          bytes,
        },
      });
    }
    return {
      manifest: {
        path: step.assets.manifest.path,
        sha256: step.assets.manifest.sha256,
        bytes: manifestBytes,
      },
      fixtures,
    };
  }

  /**
   * The cold-open form of {@link declaredChallengeAssets}, driven by the page's
   * actual matched route. The query page already holds that route, so this
   * reuses the ONE root admission (`enterRoute`) instead of installing another
   * router consumer or a parallel waiter registry:
   *
   * - `enterRoute` starts the pointer admission when this page is the first to
   *   ask; `#beginLoad` joins the real in-flight load the root host began. The
   *   challenge open awaits that exact promise.
   * - A genuinely non-training context (no pointer, or an ordinary `/1`
   *   pointer) keeps the canonical challenge folder; its failure or gate is not
   *   a training error.
   * - An admitted package that declares this challenge but not these exact
   *   bytes/revision (or a confirmed training-only refusal) throws, so training
   *   bytes are never replaced by canonical ones.
   *
   * Caller abort stops the wait; it never aborts the guide's own admission and
   * never leaves a pending open.
   */
  public async declaredChallengeAssetsForRoute(
    route: ActivatedRoute,
    ref: IProjectRef,
    pin: ChallengeRoutePin,
    signal?: AbortSignal,
  ): Promise<ChallengeDeclaredAssets | undefined> {
    if (this.#destroyed || this.#suspended) return undefined;
    if (signal?.aborted) {
      throw new Error('Opening this challenge was cancelled.');
    }
    const immediate = this.declaredChallengeAssets(ref, pin);
    if (immediate !== undefined) return immediate;
    if (this.training() !== undefined) {
      return this.#settledDeclaredAnswer(ref, pin);
    }
    // No admitted training context yet. Only a pointer that claims this very
    // visible project can turn this open into a training admission.
    if (!this.#pointerClaimsProject(ref)) return undefined;
    let admission = this.#admission;
    if (
      admission === undefined &&
      (this.phase() === 'idle' || this.phase() === 'loading')
    ) {
      // Start or join the exact same pointer admission the persistent host
      // runs for this route; never a parallel load. A fresh owner starts in
      // `loading` before any pointer admission exists, so `#admission` — not
      // the phase alone — is the in-flight marker.
      admission = this.enterRoute(route);
    }
    if (admission !== undefined) {
      await this.#waitForAdmission(admission, signal);
    }
    if (signal?.aborted) {
      throw new Error('Opening this challenge was cancelled.');
    }
    if (this.#destroyed || this.#suspended) return undefined;
    return this.#settledDeclaredAnswer(ref, pin);
  }

  /**
   * The answer after an admission settled: exact declared bytes, or a refusal
   * for a confirmed training claim. An ordinary `/1` pointer (or a failure that
   * cannot be identified as training) keeps the canonical challenge path.
   */
  #settledDeclaredAnswer(
    ref: IProjectRef,
    pin: ChallengeRoutePin,
  ): ChallengeDeclaredAssets | undefined {
    const assets = this.declaredChallengeAssets(ref, pin);
    if (assets !== undefined) return assets;
    const declaring = this.declaringProject();
    if (
      this.training() !== undefined &&
      declaring !== undefined &&
      equalProjectRef(ref, declaring)
    ) {
      if (this.#trainingDeclaresChallenge(pin)) {
        // The package declares this challenge identity, but not for the
        // exact requested pin/project: never fall through to canonical bytes.
        throw new Error(
          'The admitted training package does not declare these exact challenge bytes for this project and pin.',
        );
      }
      // The same project's pointer names a walkthrough that does not declare
      // this challenge: a genuinely standalone challenge target.
      return undefined;
    }
    // A failed ordinary `/1` source is not a training claim and keeps the
    // ordinary compatibility path. A training read that failed before any
    // declaration could be parsed is indistinguishable here; falling back to
    // canonical bytes awards no training credit (validation still requires the
    // admitted exact pins), while throwing would break a standalone challenge.
    // A confirmed training-only refusal is still refused.
    const failure = this.failure();
    if (
      failure !== undefined &&
      this.#pointerClaimsProject(ref) &&
      trainingOnlyFailure(failure)
    ) {
      throw new Error(
        'message' in failure
          ? failure.message
          : 'The training package for this challenge could not be admitted.',
      );
    }
    return undefined;
  }

  /** A tab pointer names this exact visible project as its training session. */
  #pointerClaimsProject(ref: IProjectRef): boolean {
    const read = this.#store.readActivePointer();
    return (
      read.status === 'found' &&
      equalProjectRef(read.pointer.resolvedProject, ref)
    );
  }

  /** The admitted package declares package bytes for this challenge id/revision. */
  #trainingDeclaresChallenge(pin: ChallengeRoutePin): boolean {
    const training = this.training();
    if (training === undefined) return false;
    const revision = String(pin.revision);
    return training.training.challengeSteps.some(
      (step) =>
        step.challengeId === pin.challengeId &&
        step.revision === revision &&
        step.assets !== undefined,
    );
  }

  /**
   * Records the native pass for the challenge step itself. No dialogue segment
   * is bound here because no dialogue wait exists yet; the bounded record keeps
   * the same exact pins and attempt identity for the later revisit.
   */
  #consumeDirectCompletion(
    step: WalkthroughStep,
    validation: ChallengeNativeValidation,
  ): void {
    if (
      validation.outcome !== 'passed' ||
      !validation.complete ||
      validation.definitionDigest.length === 0 ||
      step.done.kind !== 'challenge-passed'
    ) {
      return;
    }
    const training = this.training();
    const pins = this.#trainingPins;
    const binding = training?.training.challengeSteps.find(
      (candidate) =>
        candidate.stepId === step.id &&
        candidate.challengeId === validation.challengeId &&
        candidate.revision === String(validation.revision) &&
        candidate.chapterId === (this.chapter()?.id ?? ''),
    );
    const checkpointId = step.done.checkpoints?.[0]?.id ?? '';
    if (
      training === undefined ||
      pins === undefined ||
      binding === undefined ||
      checkpointId === '' ||
      binding.checkpointId !== checkpointId
    ) {
      return;
    }
    const duplicate = this.#retainedCompletions.some(
      (completion) =>
        completion.record.chapterId === binding.chapterId &&
        completion.record.challengeStepId === step.id &&
        completion.record.checkpointId === checkpointId &&
        completion.attemptId === validation.attemptId &&
        completion.submissionGeneration ===
          String(validation.submissionGeneration),
    );
    if (duplicate) return;
    this.#retainedCompletions = [
      ...this.#retainedCompletions.filter(
        (completion) =>
          !(
            completion.record.chapterId === binding.chapterId &&
            completion.record.challengeStepId === step.id &&
            completion.record.checkpointId === checkpointId
          ),
      ),
      {
        record: {
          project: training.training.project,
          authorityGeneration: String(this.#authorityGeneration),
          contentPin: pins.contentPin,
          declarationSha256: pins.declarationSha256,
          narrativeSha256: pins.narrativeSha256,
          trainingPackageSha256: pins.trainingPackageSha256,
          walkthroughId: training.walkthroughId,
          chapterId: binding.chapterId,
          challengeStepId: step.id,
          challengeId: validation.challengeId,
          challengeRevision: String(validation.revision),
          checkpointId,
          outcome: 'passed',
          complete: true,
        },
        attemptId: validation.attemptId,
        submissionGeneration: String(validation.submissionGeneration),
        assisted: validation.assisted,
      },
    ].slice(-32);
    this.#persistTraining();
    this.#completeCurrentTrainingStep(step.id);
    this.#shellAnnouncement.set('Challenge validated. This step is complete.');
  }

  /**
   * Opens the one `/2` tab session for this load. A record written under any
   * other pin is discarded and no challenge-step completion from the previous
   * pins survives; a restored record only provides presentation position and
   * its own already-consumed attempt evidence.
   *
   * Returns the progress handle this load must render from. It is normally the
   * one passed in, but a refused restart reopens it, and an honest failure
   * returns `undefined` after the failure surface has already been set.
   */
  async #openTrainingSession(
    training: WalkthroughTrainingSourceReady,
    declaration: WalkthroughDeclaration,
    progress: WalkthroughProgressStore,
  ): Promise<WalkthroughProgressStore | undefined> {
    const pins: WalkthroughTrainingPins = this.#pinsFor(training);
    this.#trainingPins = pins;
    this.#trainingCommit = training.commit;
    let opened: ReturnType<WalkthroughStateStore['openTraining']>;
    try {
      opened = this.#store.openTraining({
        declaringProject: training.declaringProject,
        walkthroughId: training.walkthroughId,
        pins,
      });
    } catch {
      opened = {
        status: 'fresh',
        state: {
          namespace: 'datatug-walkthrough/2',
          version: 1,
          declaringProject: training.declaringProject,
          walkthroughId: training.walkthroughId,
          pins,
          authorityGeneration: '1',
          completions: [],
        },
        persisted: false,
      };
    }
    this.#mergeWarning(opened.warning);
    const generation = Number(opened.state.authorityGeneration);
    this.#authorityGeneration =
      Number.isSafeInteger(generation) && generation > 0 ? generation : 1;
    this.#retainedCompletions = opened.state.completions.map((completion) => ({
      record: {
        project: training.training.project,
        authorityGeneration: opened.state.authorityGeneration,
        contentPin: pins.contentPin,
        declarationSha256: pins.declarationSha256,
        narrativeSha256: pins.narrativeSha256,
        trainingPackageSha256: pins.trainingPackageSha256,
        walkthroughId: training.walkthroughId,
        chapterId: completion.chapterId,
        challengeStepId: completion.challengeStepId,
        challengeId: completion.challengeId,
        challengeRevision: completion.challengeRevision,
        checkpointId: completion.checkpointId,
        outcome: 'passed',
        complete: true,
      },
      attemptId: completion.attemptId,
      submissionGeneration: completion.submissionGeneration,
      ...(completion.assisted === undefined
        ? {}
        : { assisted: completion.assisted }),
    }));
    this.#bumpSummary();
    const pendingAttempt = this.#pendingNativeAttempt;
    if (
      pendingAttempt !== undefined &&
      pendingAttempt.commit === this.#trainingCommit &&
      this.#challengeStepFor(pendingAttempt) !== undefined
    ) {
      this.#nativeAttempt = pendingAttempt;
    }
    this.#pendingNativeAttempt = undefined;
    this.#persistedPresentation = opened.state.presentation;
    this.presentationMode.set(opened.state.presentation?.mode ?? 'play');
    this.presentationSpeed.set(opened.state.presentation?.speed ?? 1);
    this.reducedMotion.set(
      opened.state.presentation?.reducedMotion ?? this.#prefersReducedMotion(),
    );
    this.typingPreset.set(
      opened.state.presentation?.typingPreset ?? 'authored',
    );

    // A changed declaration/training pin or a progress record from older bytes
    // cannot keep any `/2` credit or narrative position: restart the distinct
    // `/2` progress record instead of clearing only challenge-step IDs. This is
    // what stops a same-ID completed dialogue step from skipping new narration.
    const progressDiscarded =
      opened.status === 'discarded' ||
      progress.openResult.status === 'discarded' ||
      progress.openResult.status === 'migrated';
    if (progressDiscarded) {
      const write = progress.restart();
      this.#mergeWarning(write.warning);
      this.#retainedCompletions = [];
      this.#persistedPresentation = undefined;
      this.#persistTraining();
      if (!write.applied) {
        // The restart was refused (a superseded generation, a full tab budget
        // or an over-size record), so this handle can still hold the older
        // credit it was meant to drop. Never render it: reopen through the same
        // owner path, and treat a restore that brings credit back as an honest
        // failure rather than a stale completed step. A memory-fallback write
        // is `applied` and is not a failure.
        const reopened = this.#openProgress(
          training.declaringProject,
          training.walkthroughId,
          declaration,
          declaration.chapters.flatMap((chapter) =>
            chapter.steps.map((step) => step.id),
          ),
          '2',
        );
        if (reopened === undefined) return undefined;
        if (reopened.openResult.status === 'restored') {
          this.#fail({
            kind: 'unexpected',
            message:
              'This tab could not clear the earlier training progress, so this chapter was not opened. Reload to try again.',
          });
          return undefined;
        }
        progress = reopened;
      }
    } else {
      // A challenge step completed without its accepted attempt evidence cannot
      // keep `/2` credit even when the pins are unchanged.
      const challengeStepIds = declaration.chapters.flatMap((chapter) =>
        chapter.steps
          .filter((step) => step.kind === 'challenge')
          .map((step) => step.id),
      );
      const hasEvidence = (stepId: string): boolean =>
        this.#retainedCompletions.some(
          (completion) => completion.record.challengeStepId === stepId,
        );
      const loseCredit = challengeStepIds.some(
        (stepId) =>
          progress.progress.completed.includes(stepId) && !hasEvidence(stepId),
      );
      if (loseCredit) {
        const write = progress.uncomplete(challengeStepIds);
        this.#mergeWarning(write.warning);
      }
    }
    await this.#loadPresentationModules(training);
    return progress;
  }

  /** Loads the real adapter/player modules only on the `/2` path. */
  async #loadPresentationModules(
    training: WalkthroughTrainingSourceReady,
  ): Promise<void> {
    if (this.#adapterModule === undefined) {
      this.#adapterModule = await import('./walkthrough-chatwright-adapter');
    }
    if (this.#playerModule === undefined) {
      this.#playerModule = await import('@chatwright/player-core');
    }
    const adapter = this.#adapterModule;
    const player = this.#playerModule;
    const projection = adapter.projectWalkthroughChatwrightPresentation(
      training.training,
      training.narrative,
      this.#presentationOptions(),
    );
    this.#projection = projection;
    if (this.#transport === undefined) {
      this.#transport = new player.PresentationTransport(
        projection.timeline.length,
        projection.presentationPlan,
      );
      this.#transportState = this.#transport.state;
    }
  }

  /** The projection options this tab currently owns; never authored content. */
  #presentationOptions(): {
    readonly speed: WalkthroughTrainingSpeed;
    readonly reducedMotion: boolean;
    readonly typingPreset?: 'natural' | 'fast' | 'deliberate';
  } {
    const typing = this.typingPreset();
    return {
      speed: this.presentationSpeed(),
      reducedMotion: this.reducedMotion(),
      ...(typing === 'authored' ? {} : { typingPreset: typing }),
    };
  }

  /** The OS default for motion; an explicit stored choice still wins. */
  #prefersReducedMotion(): boolean {
    try {
      return (
        globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ===
        true
      );
    } catch {
      return false;
    }
  }

  /** Rebuilds the pure projection with new presentation options, keeping transport. */
  async #reprojectPresentation(): Promise<void> {
    const training = this.training();
    if (training === undefined) return;
    const speed = this.presentationSpeed();
    const reducedMotion = this.reducedMotion();
    const typingPreset = this.typingPreset();
    if (this.#adapterModule === undefined) {
      this.#adapterModule = await import('./walkthrough-chatwright-adapter');
    }
    if (this.#playerModule === undefined) {
      this.#playerModule = await import('@chatwright/player-core');
    }
    if (
      speed !== this.presentationSpeed() ||
      reducedMotion !== this.reducedMotion() ||
      typingPreset !== this.typingPreset()
    ) {
      // A newer choice arrived while the lazy modules loaded; its own request
      // owns the resulting projection.
      return;
    }
    const projection = this.#adapterModule.projectWalkthroughChatwrightPresentation(
      training.training,
      training.narrative,
      this.#presentationOptions(),
    );
    if (
      this.#transport !== undefined &&
      projection.timeline.length !== this.#projection?.timeline.length
    ) {
      // The declared timeline must not change with presentation options.
      return;
    }
    this.#projection = projection;
    const wasPlaying = this.#playing;
    const hadStepRemainder =
      this.#playing || this.#remainingStepMs !== undefined;
    const cursor = this.#transportState?.cursor;
    this.#pauseDialogue('');
    if (hadStepRemainder && cursor !== undefined) {
      // A reprojection replaces timing fields, so the old remainder is not a
      // valid duration. Resume with the current step's recomputed delay: the
      // change must never advance the cursor on its own.
      this.#remainingStepMs = Math.max(0, this.#dialogueStepDelay(cursor));
    }
    this.#refreshDialogue();
    if (wasPlaying) this.#playDialogue();
  }

  #currentDialogueSegment(): DialogueSegmentContext | undefined {
    if (
      this.#dialogueSegment === undefined ||
      this.#dialogueStepId !== this.cursorStepId()
    ) {
      return undefined;
    }
    return this.#dialogueSegment;
  }

  /**
   * Keeps the persistent dialogue synchronized with the one admitted cursor.
   * It never changes chapters, steps or negotiation modes.
   */
  #syncDialogueWithCursor(): void {
    const chapter = this.chapter();
    const cursor = this.cursorStepId();
    const step = chapter?.steps.find((candidate) => candidate.id === cursor);
    if (
      chapter === undefined ||
      step === undefined ||
      step.kind !== 'scripted-dialogue' ||
      this.#projection === undefined ||
      this.#transport === undefined
    ) {
      if (this.#dialogueStepId !== '') this.#leaveDialogue();
      return;
    }
    if (this.#dialogueStepId === step.id && this.#dialogueSegment !== undefined) {
      this.#refreshDialogue();
      return;
    }
    const segment = this.#projection.segments.find(
      (candidate) =>
        candidate.chapterId === chapter.id && candidate.stepId === step.id,
    );
    if (segment === undefined || segment.empty) {
      this.#leaveDialogue();
      this.#shellNotice.set({
        text: 'This dialogue step has no admitted scripted events.',
        tone: 'warning',
      });
      return;
    }
    this.#resetDialoguePlayback();
    this.#typingReveal = undefined;
    this.#dialogueSegment = {
      chapter,
      step,
      segment,
      firstIndex: segment.timelineStartIndex,
      lastIndex: segment.timelineEndIndex,
    };
    this.#dialogueStepId = step.id;
    this.#transport.enterSegment(segment.id);
    const saved = this.#persistedPresentation;
    if (
      saved !== undefined &&
      saved.chapterId === chapter.id &&
      saved.stepId === step.id &&
      saved.segmentId === segment.id &&
      saved.cursor >= segment.timelineStartIndex &&
      saved.cursor <= segment.timelineEndIndex
    ) {
      // A restored position is a direct reconstruction, never an animation.
      this.#transportState = this.#transport.seek(saved.cursor);
    } else {
      this.#transportState = this.#transport.state;
    }
    this.#dialogueAnnouncement.set('');
    this.#refreshDialogue();
    this.#persistPresentation();
  }

  #leaveDialogue(): void {
    this.#resetDialoguePlayback();
    this.#typingReveal = undefined;
    this.#transport?.reset();
    this.#transportState = this.#transport?.state;
    this.#dialogueSegment = undefined;
    this.#dialogueStepId = '';
    this.#activeWait = undefined;
    this.dialogue.set(undefined);
  }

  #resetDialoguePlayback(): void {
    this.#playing = false;
    this.#presentationGeneration += 1;
    if (this.#playTimer !== undefined) {
      clearTimeout(this.#playTimer);
      this.#playTimer = undefined;
    }
    this.#playDeadlineAt = undefined;
    this.#remainingStepMs = undefined;
  }

  /**
   * Rebuilds this dialogue's playback lifetime while preserving everything
   * that is genuinely the learner's: accepted-attempt evidence, the native
   * attempt context and the presentation position. `reset()` revokes the live
   * ticket and clears the barrier releases of reference playback, so returning
   * to Play re-opens every mapped checkpoint that has no accepted receipt.
   */
  #restartPlaybackLifetime(): void {
    const transport = this.#transport;
    const context = this.#currentDialogueSegment();
    if (transport === undefined || context === undefined) return;
    const state = this.#transportState;
    const cursor =
      state === undefined
        ? context.firstIndex
        : Math.min(
            context.lastIndex,
            Math.max(context.firstIndex, state.cursor),
          );
    this.#pauseDialogue('');
    // The lifetime restart seeks to the same cursor: it is a direct
    // reconstruction, never a continuation of the paused step's remainder.
    this.#remainingStepMs = undefined;
    this.#activeWait = undefined;
    this.#typingReveal = undefined;
    transport.reset();
    transport.enterSegment(context.segment.id);
    this.#transportState = transport.seek(cursor);
  }

  #pauseDialogue(announcement: string): void {
    const wasPlaying = this.#playing;
    // A pause freezes the current step where it actually is: the unelapsed
    // authored delay (including typing and pause) survives until resume.
    const remaining =
      wasPlaying && this.#playDeadlineAt !== undefined
        ? Math.max(0, this.#playDeadlineAt - Date.now())
        : undefined;
    this.#resetDialoguePlayback();
    if (remaining !== undefined) this.#remainingStepMs = remaining;
    if (announcement !== '') this.#dialogueAnnouncement.set(announcement);
    if (wasPlaying) this.#refreshDialogue();
  }

  #playDialogue(): void {
    const context = this.#currentDialogueSegment();
    if (context === undefined || this.#transport === undefined) return;
    const state = this.#transportState;
    if (state?.status === 'waiting' && this.presentationMode() === 'play') {
      return;
    }
    if (state?.status === 'segment-end' || state?.status === 'ended') return;
    this.#playing = true;
    this.#dialogueAnnouncement.set(
      this.presentationMode() === 'watch'
        ? 'Watching the reference presentation.'
        : 'Playing the dialogue.',
    );
    this.#refreshDialogue();
    // Resuming after a pause waits out the rest of the current step; a speed,
    // typing-preset or reduced-motion change also reprojects through here and
    // must not silently advance the cursor.
    const remaining = this.#remainingStepMs;
    this.#remainingStepMs = undefined;
    this.#scheduleDialogueStep(remaining ?? 0);
  }

  #scheduleDialogueStep(delayMs: number): void {
    if (!this.#playing || this.#transport === undefined) return;
    const generation = ++this.#presentationGeneration;
    if (this.#playTimer !== undefined) clearTimeout(this.#playTimer);
    // Each authored delay/typing/pause field is already bounded by the format
    // (and remains finite). The composed step wait must not be capped at the
    // per-field maximum, or a valid long typing duration would be cut short.
    const wait = Number.isFinite(delayMs) ? Math.max(0, delayMs) : 0;
    this.#playDeadlineAt = Date.now() + wait;
    this.#playTimer = setTimeout(
      () => {
        this.#playTimer = undefined;
        this.#playDeadlineAt = undefined;
        this.#remainingStepMs = undefined;
        if (generation !== this.#presentationGeneration) return;
        this.#dialogueTick();
      },
      wait,
    );
  }

  /**
   * Marks the message the forward tick just landed on as typing. Everything
   * here is presentation only; the settled transcript stays authoritative.
   */
  #beginTypingAt(cursor: number): void {
    const step = this.#projection?.steps[cursor];
    if (
      step === undefined ||
      step.type !== 'chat.message' ||
      this.reducedMotion() ||
      step.presentation.typingDurationMs <= 0
    ) {
      this.#typingReveal = undefined;
      return;
    }
    this.#typingReveal = {
      itemId: `${step.eventId}:${String(cursor)}`,
      durationMs: step.presentation.typingDurationMs,
      transition: step.presentation.transition,
      characterCount: Array.from(step.text).length,
    };
  }

  #dialogueTick(): void {
    const transport = this.#transport;
    const context = this.#currentDialogueSegment();
    if (!this.#playing || transport === undefined || context === undefined) {
      return;
    }
    const state = transport.advance();
    this.#transportState = state;
    if (state.status === 'running') this.#beginTypingAt(state.cursor);
    else this.#typingReveal = undefined;
    this.#refreshDialogue();
    if (state.status === 'waiting') {
      if (this.presentationMode() === 'watch') {
        // Watch continues past a barrier as labelled reference presentation;
        // the transport still requires the release, and nothing is credited.
        this.#playing = true;
        this.#releaseTicketAsReference();
        return;
      }
      this.#playing = false;
      this.#handlePlayBarrier(state);
      return;
    }
    if (state.status === 'segment-end' || state.status === 'ended') {
      this.#playing = false;
      if (this.presentationMode() === 'play') {
        this.#completeDialogueStep(context);
      } else {
        this.#dialogueAnnouncement.set(
          'Reference playback ended. Choose Play to complete this step.',
        );
        this.#refreshDialogue();
      }
      return;
    }
    this.#persistPresentation();
    this.#scheduleDialogueStep(this.#dialogueStepDelay(state.cursor));
  }

  #dialogueStepDelay(cursor: number): number {
    const step = this.#projection?.steps[cursor];
    if (step === undefined) return 0;
    const timing = step.presentation;
    return timing.delayBeforeMs + timing.typingDurationMs + timing.pauseAfterMs;
  }

  #releaseTicketAsReference(): void {
    const transport = this.#transport;
    const state = this.#transportState;
    const ticket = state?.wait ?? undefined;
    if (transport === undefined || ticket === undefined) return;
    if (!transport.releaseWait(ticket)) return;
    this.#transportState = transport.state;
    this.#dialogueAnnouncement.set(
      'Reference outcome shown. Watch grants no learner completion.',
    );
    this.#refreshDialogue();
    if (this.#playing) this.#scheduleDialogueStep(0);
  }

  #releaseTicketAndContinue(): void {
    const transport = this.#transport;
    const ticket = this.#transportState?.wait ?? undefined;
    if (transport === undefined || ticket === undefined) {
      this.#refreshDialogue();
      return;
    }
    transport.releaseWait(ticket);
    this.#transportState = transport.state;
    this.#refreshDialogue();
    if (this.presentationMode() === 'play') {
      this.#playing = true;
      this.#scheduleDialogueStep(0);
    }
  }

  /** Binds the wait for the barrier the dialogue is actually stopped on. */
  #bindWaitForCurrentBarrier(step: WalkthroughStep): void {
    const context = this.#currentDialogueSegment();
    const state = this.#transportState;
    if (context === undefined || state?.status !== 'waiting') return;
    const ticket = state.wait ?? undefined;
    if (ticket === undefined) return;
    const marker = this.#awaitMarkerAt(context, ticket.atIndex);
    if (marker === undefined || marker.stepId !== step.id) return;
    const native = this.#nativeAttempt;
    if (native === undefined) return;
    this.#activeWait = this.#activeWaitFor(
      context,
      step,
      marker.checkpointId,
      native.attemptId,
      String(native.nextSubmissionGeneration),
    );
    this.#tryRetainedRevisit(context, step, marker.checkpointId);
  }

  #handlePlayBarrier(state: PresentationState): void {
    const context = this.#currentDialogueSegment();
    const ticket = state.wait ?? undefined;
    if (context === undefined || ticket === undefined) return;
    const marker = this.#awaitMarkerAt(context, ticket.atIndex);
    if (marker === undefined) {
      this.#dialogueAnnouncement.set('This checkpoint has no declared challenge.');
      this.#refreshDialogue();
      return;
    }
    const step = this.#challengeStepById(marker.stepId);
    if (step === undefined) {
      this.#dialogueAnnouncement.set(
        'This dialogue waits for a challenge step that is not declared here.',
      );
      this.#refreshDialogue();
      return;
    }
    const native = this.#nativeAttempt;
    if (native !== undefined && native.challengeId === step.target.challengeId) {
      this.#activeWait = this.#activeWaitFor(
        context,
        step,
        marker.checkpointId,
        native.attemptId,
        String(native.nextSubmissionGeneration),
      );
    }
    if (this.#tryRetainedRevisit(context, step, marker.checkpointId)) return;
    this.#dialogueAnnouncement.set(
      'Play is waiting for a validated pass of the pinned challenge.',
    );
    this.#refreshDialogue();
    this.#persistPresentation();
  }

  #tryRetainedRevisit(
    context: DialogueSegmentContext,
    step: WalkthroughStep,
    checkpointId: string,
  ): boolean {
    const completion = this.#retainedCompletionFor(
      context.chapter.id,
      step.id,
      checkpointId,
    );
    if (completion === undefined) return false;
    const wait = this.#activeWaitFor(
      context,
      step,
      checkpointId,
      completion.attemptId,
      completion.submissionGeneration,
    );
    if (wait === undefined) return false;
    const decision = matchWalkthroughRetainedCompletion(
      completion.record,
      wait,
      this.#trainingAuthority(),
    );
    if (decision.verdict !== 'revisit') return false;
    this.#activeWait = undefined;
    this.#completeCurrentTrainingStep(step.id);
    this.#dialogueAnnouncement.set(
      'This checkpoint already has an accepted validation in this tab. Continuing without resubmitting.',
    );
    this.#releaseTicketAndContinue();
    return true;
  }

  #activeWaitFor(
    context: DialogueSegmentContext,
    step: WalkthroughStep,
    checkpointId: string,
    attemptId: string,
    submissionGeneration: string,
  ): WalkthroughActiveWait | undefined {
    const training = this.training();
    const pins = this.#trainingPins;
    if (training === undefined || pins === undefined) return undefined;
    if (
      step.target.kind !== 'challenge' ||
      step.done.kind !== 'challenge-passed'
    ) {
      return undefined;
    }
    const mapped = step.done.checkpoints?.[0];
    if (
      mapped === undefined ||
      mapped.id !== checkpointId ||
      mapped.completion !== 'whole-challenge'
    ) {
      return undefined;
    }
    const challengeId = step.target.challengeId ?? '';
    const revision = step.target.revision ?? '';
    if (
      training.training.walkthroughId !== training.walkthroughId ||
      !training.training.challengeSteps.some(
        (binding) =>
          binding.chapterId === context.chapter.id &&
          binding.stepId === step.id &&
          binding.challengeId === challengeId &&
          binding.revision === revision &&
          binding.checkpointId === checkpointId,
      )
    ) {
      return undefined;
    }
    return {
      project: training.training.project,
      authorityGeneration: String(this.#authorityGeneration),
      contentPin: pins.contentPin,
      declarationSha256: pins.declarationSha256,
      narrativeSha256: pins.narrativeSha256,
      trainingPackageSha256: pins.trainingPackageSha256,
      walkthroughId: training.walkthroughId,
      chapterId: context.chapter.id,
      challengeStepId: step.id,
      challengeId,
      challengeRevision: revision,
      checkpointId,
      attemptId,
      submissionGeneration,
      dialogue: {
        validated: true,
        segmentId: context.segment.id,
        chapterId: context.chapter.id,
        dialogueStepId: context.step.id,
        challengeStepId: step.id,
      },
    };
  }

  #envelopeFor(
    validation: ChallengeNativeValidation,
    step: WalkthroughStep,
    chapterId: string,
  ): WalkthroughCheckpointEnvelope | undefined {
    const training = this.training();
    const pins = this.#trainingPins;
    if (
      training === undefined ||
      pins === undefined ||
      step.target.kind !== 'challenge'
    ) {
      return undefined;
    }
    if (
      validation.challengeId !== step.target.challengeId ||
      String(validation.revision) !== step.target.revision ||
      validation.commit !== this.#trainingCommit ||
      validation.definitionDigest.length === 0
    ) {
      return undefined;
    }
    const checkpointId = step.done.checkpoints?.[0]?.id ?? '';
    if (checkpointId === '') return undefined;
    return {
      // The in-memory native path never parses this field; the admitted opaque
      // project identity below is the value matching compares.
      projectRaw: '',
      project: training.training.project,
      authorityGeneration: String(this.#authorityGeneration),
      contentPin: pins.contentPin,
      declarationSha256: pins.declarationSha256,
      narrativeSha256: pins.narrativeSha256,
      trainingPackageSha256: pins.trainingPackageSha256,
      walkthroughId: training.walkthroughId,
      chapterId,
      stepId: step.id,
      challengeId: validation.challengeId,
      challengeRevision: String(validation.revision),
      checkpointId,
      attemptId: validation.attemptId,
      submissionGeneration: String(validation.submissionGeneration),
      outcome: validation.outcome,
      complete: validation.complete,
      assisted: validation.assisted,
    };
  }

  #trainingAuthority(): WalkthroughProjectAuthority | undefined {
    const training = this.training();
    if (training === undefined) return undefined;
    const identity = training.training.project;
    const commit = this.#trainingCommit ?? '';
    return {
      bindProject: () => ({
        identity,
        canonicalUrl: '',
        public: false,
        commit,
        digestAddressed: false,
      }),
      admitProject: () => identity,
      equalProject: (left, right) => opaqueProjectEqual(left, right),
    };
  }

  #challengeStepFor(
    context: ChallengeNativeAttemptContext | ChallengeNativeValidation,
  ): WalkthroughStep | undefined {
    const training = this.training();
    if (training === undefined) return undefined;
    if (context.commit !== this.#trainingCommit) return undefined;
    const bindings = training.training.challengeSteps.filter(
      (candidate) =>
        candidate.challengeId === context.challengeId &&
        candidate.revision === String(context.revision),
    );
    const binding =
      bindings.find(
        (candidate) => candidate.chapterId === (this.chapter()?.id ?? ''),
      ) ?? bindings[0];
    if (binding === undefined) return undefined;
    const chapter = this.declaration()?.chapters.find(
      (candidate) => candidate.id === binding.chapterId,
    );
    return chapter?.steps.find((step) => step.id === binding.stepId);
  }

  #challengeStepById(stepId: string): WalkthroughStep | undefined {
    const chapter = this.chapter();
    const step = chapter?.steps.find((candidate) => candidate.id === stepId);
    return step?.kind === 'challenge' && step.target.kind === 'challenge'
      ? step
      : undefined;
  }

  #awaitMarkerAt(
    context: DialogueSegmentContext,
    timelineIndex: number,
  ): { readonly stepId: string; readonly checkpointId: string } | undefined {
    const step = this.#projection?.steps[timelineIndex];
    if (
      step === undefined ||
      step.type !== 'challenge.await_validation' ||
      step.marker.kind !== 'challenge.await_validation'
    ) {
      return undefined;
    }
    if (step.chapterId !== context.chapter.id) return undefined;
    return {
      stepId: step.marker.stepId,
      checkpointId: step.marker.checkpointId,
    };
  }

  #retainedCompletionFor(
    chapterId: string,
    stepId: string,
    checkpointId: string,
  ): RetainedTrainingCompletion | undefined {
    return this.#retainedCompletions.find(
      (completion) =>
        completion.record.chapterId === chapterId &&
        completion.record.challengeStepId === stepId &&
        completion.record.checkpointId === checkpointId,
    );
  }

  #consumeCompletion(
    wait: WalkthroughActiveWait,
    validation: ChallengeNativeValidation,
  ): void {
    const record: WalkthroughCompletionRecord = {
      project: wait.project,
      authorityGeneration: wait.authorityGeneration,
      contentPin: wait.contentPin,
      declarationSha256: wait.declarationSha256,
      narrativeSha256: wait.narrativeSha256,
      trainingPackageSha256: wait.trainingPackageSha256,
      walkthroughId: wait.walkthroughId,
      chapterId: wait.chapterId,
      challengeStepId: wait.challengeStepId,
      challengeId: wait.challengeId,
      challengeRevision: wait.challengeRevision,
      checkpointId: wait.checkpointId,
      outcome: 'passed',
      complete: true,
    };
    this.#retainedCompletions = [
      ...this.#retainedCompletions.filter(
        (completion) =>
          !(
            completion.record.chapterId === record.chapterId &&
            completion.record.challengeStepId === record.challengeStepId &&
            completion.record.checkpointId === record.checkpointId
          ),
      ),
      {
        record,
        attemptId: validation.attemptId,
        submissionGeneration: String(validation.submissionGeneration),
        assisted: validation.assisted,
      },
    ].slice(-32);
    this.#persistTraining();
  }

  /** Completes one declared `/2` step through the existing progress owner. */
  #completeCurrentTrainingStep(stepId: string): void {
    const context = this.#admittedContext();
    if (context === undefined) return;
    const write = context.progress.applyBatch(context.baseline.token, {
      completed: [stepId],
      captures: [],
    });
    this.#mergeWarning(write.warning);
    if (write.applied || write.reason === 'no-change') {
      this.#refreshActivityRows(context);
    }
  }

  #completeDialogueStep(context: DialogueSegmentContext): void {
    if (this.presentationMode() !== 'play') return;
    // Defence in depth for every reference/preview path: a dialogue segment
    // that declares a mapped challenge checkpoint may only be credited from an
    // accepted native completion for that exact checkpoint. Reaching the end
    // of the segment is never itself evidence.
    if (this.#hasUnresolvedMappedCheckpoint(context)) {
      this.#dialogueAnnouncement.set(
        'This dialogue still waits for a validated pass at its challenge checkpoint.',
      );
      this.#refreshDialogue();
      return;
    }
    const current = this.#admittedContext();
    if (current === undefined) return;
    const write = current.progress.applyBatch(current.baseline.token, {
      completed: [context.step.id],
      captures: [],
    });
    this.#mergeWarning(write.warning);
    if (write.applied) {
      this.#dialogueAnnouncement.set('Dialogue complete.');
      this.#refreshActivityRows(current);
    } else if (write.reason === 'no-change') {
      this.#dialogueAnnouncement.set('Dialogue already complete.');
    }
    this.#refreshDialogue();
  }

  /**
   * True when this segment declares a challenge checkpoint that has no accepted
   * native completion under this exact source pin. Watch releases, preview seeks
   * and animation timing are not evidence; only the retained receipt is.
   */
  #hasUnresolvedMappedCheckpoint(context: DialogueSegmentContext): boolean {
    const projection = this.#projection;
    const pins = this.#trainingPins;
    if (projection === undefined) return false;
    if (pins === undefined) return true;
    for (const step of projection.steps) {
      if (
        step.timelineIndex < context.firstIndex ||
        step.timelineIndex > context.lastIndex
      ) {
        continue;
      }
      if (
        step.type !== 'challenge.await_validation' ||
        step.marker.kind !== 'challenge.await_validation' ||
        step.chapterId !== context.chapter.id
      ) {
        continue;
      }
      const marker = step.marker;
      const owner = this.#declaredChallengeStep(marker.stepId);
      if (owner === undefined) return true;
      const accepted = this.#retainedCompletions.some(
        (completion) =>
          completion.record.challengeStepId === owner.step.id &&
          completion.record.checkpointId === marker.checkpointId &&
          completion.record.outcome === 'passed' &&
          completion.record.complete &&
          (completion.record.chapterId === owner.chapter.id ||
            completion.record.chapterId === context.chapter.id) &&
          completion.record.declarationSha256 === pins.declarationSha256 &&
          completion.record.narrativeSha256 === pins.narrativeSha256 &&
          completion.record.trainingPackageSha256 ===
            pins.trainingPackageSha256 &&
          equalContentPin(completion.record.contentPin, pins.contentPin),
      );
      if (!accepted) return true;
    }
    return false;
  }

  #declaredChallengeStep(
    stepId: string,
  ): { readonly chapter: WalkthroughChapter; readonly step: WalkthroughStep } | undefined {
    for (const chapter of this.declaration()?.chapters ?? []) {
      const step = chapter.steps.find(
        (candidate) =>
          candidate.id === stepId &&
          candidate.kind === 'challenge' &&
          candidate.target.kind === 'challenge',
      );
      if (step !== undefined) return { chapter, step };
    }
    return undefined;
  }

  #refreshDialogue(): void {
    const context = this.#currentDialogueSegment();
    const projection = this.#projection;
    const player = this.#playerModule;
    const state = this.#transportState;
    if (
      context === undefined ||
      projection === undefined ||
      player === undefined ||
      state === undefined
    ) {
      this.dialogue.set(undefined);
      return;
    }
    const first = context.firstIndex;
    const last = context.lastIndex;
    const cursor = Math.min(last, Math.max(first, state.cursor));
    const settled = player.settledStateAt([...projection.timeline], cursor);
    const settledByIndex = new Map<
      number,
      { readonly text: string; readonly deleted: boolean }
    >();
    for (const chat of settled.chats) {
      for (const item of chat.items) {
        if (item.kind === 'message') {
          settledByIndex.set(item.message.timelineIndex, {
            text: item.message.text,
            deleted: item.message.deleted,
          });
        }
      }
    }
    const items: WalkthroughDialogueItem[] = [];
    let messageCount = 0;
    for (const step of projection.steps) {
      if (step.timelineIndex < first || step.timelineIndex > Math.min(last, cursor)) {
        continue;
      }
      if (step.type === 'chat.message') {
        const message = settledByIndex.get(step.timelineIndex);
        if (message === undefined || message.deleted) continue;
        items.push({
          kind: 'message',
          id: `${step.eventId}:${String(step.timelineIndex)}`,
          actorId: step.actor.id,
          actorName: step.actor.name,
          text: message.text,
          attachmentIds: step.attachmentIds,
          prerequisite: step.prerequisite,
          timelineIndex: step.timelineIndex,
        });
        messageCount += 1;
        continue;
      }
      const marker = this.#dialogueMarkerView(step);
      if (marker !== undefined) items.push(marker);
    }
    const ticket = state.wait ?? undefined;
    const marker =
      ticket === undefined ? undefined : this.#awaitMarkerAt(context, ticket.atIndex);
    const waiting =
      state.status === 'waiting' &&
      this.presentationMode() === 'play' &&
      marker !== undefined;
    const waitStep =
      marker === undefined ? undefined : this.#challengeStepById(marker.stepId);
    const reveal = this.#typingReveal;
    const typing =
      reveal !== undefined &&
      state.status !== 'waiting' &&
      state.status !== 'segment-end' &&
      state.status !== 'ended' &&
      items.some((item) => item.id === reveal.itemId)
        ? reveal
        : undefined;
    this.dialogue.set({
      chapterId: context.chapter.id,
      stepId: context.step.id,
      segmentId: context.segment.id,
      mode: this.presentationMode(),
      status: waiting
        ? 'waiting'
        : this.#playing
          ? 'playing'
          : state.status === 'segment-end' || state.status === 'ended'
            ? 'ended'
            : 'paused',
      speed: this.presentationSpeed(),
      reducedMotion: this.reducedMotion(),
      typingPreset: this.typingPreset(),
      ...(typing === undefined ? {} : { typing }),
      firstIndex: first,
      lastIndex: last,
      cursor,
      messageCount,
      items,
      waiting,
      ...(waiting && marker !== undefined
        ? {
            wait: {
              stepId: marker.stepId,
              checkpointId: marker.checkpointId,
              label: waitStep?.title ?? marker.stepId,
            },
          }
        : {}),
      playable: !waiting,
      canSeek: first >= 0,
      announcement: this.#dialogueAnnouncement(),
    });
  }

  #dialogueMarkerView(
    step: WalkthroughChatwrightStep,
  ): WalkthroughDialogueMarkerView | undefined {
    if (step.type === 'chat.message') return undefined;
    const marker = step.marker;
    const contextSuffix = step.prerequisite ? ' · supplied context' : '';
    const id = `${step.eventId}:${String(step.timelineIndex)}`;
    const base = {
      kind: 'marker' as const,
      id,
      timelineIndex: step.timelineIndex,
    };
    switch (marker.kind) {
      case 'challenge.prompt': {
        const target = this.#challengeStepById(marker.stepId);
        return {
          ...base,
          label: `Challenge: ${target?.title ?? marker.stepId}${contextSuffix}`,
          ...(target === undefined
            ? {}
            : {
                action: {
                  kind: 'open-challenge' as const,
                  stepId: target.id,
                  label: 'Open the challenge',
                },
              }),
        };
      }
      case 'challenge.await_validation':
        return {
          ...base,
          label: 'Challenge validation checkpoint',
          detail: `checkpoint ${marker.checkpointId}${contextSuffix}`,
        };
      case 'evidence.reveal': {
        const asset = this.#projection?.assets.find(
          (candidate) => candidate.id === marker.assetId,
        );
        return {
          ...base,
          label: `Evidence revealed: ${marker.assetId}${contextSuffix}`,
          ...(asset === undefined ? {} : { detail: asset.path }),
        };
      }
      case 'check.run':
        return {
          ...base,
          label:
            this.presentationMode() === 'watch'
              ? `Reference check outcome: ${marker.check.referenceOutcome}${
                  marker.check.referenceAssisted ? ' (assisted)' : ''
                }${contextSuffix}`
              : `Check: ${marker.check.checkId}${contextSuffix}`,
          detail:
            this.presentationMode() === 'watch'
              ? 'Reference presentation only; no learner completion.'
              : 'Run it in the pinned challenge when the challenge step asks for a Check.',
        };
      case 'detective.create':
      case 'detective.open': {
        // Reuse the current chapter's declared training-case step and its
        // normal, guarded Case address. The Case step itself may be declared for
        // Explore only, but its admitted target is still the one this chapter
        // shows in Guided; nothing is selected from another chapter or package.
        const caseStep = this.chapter()?.steps.find(
          (candidate) =>
            candidate.target.kind === 'training-case' &&
            candidate.target.manifestCaseId === marker.manifestCaseId,
        );
        const href =
          caseStep === undefined ? '' : this.caseHrefForStep(caseStep);
        return {
          ...base,
          label: `Training case: ${marker.manifestCaseId}${contextSuffix}`,
          detail: 'Fictional training projection; no Work record is created.',
          ...(caseStep === undefined || href === ''
            ? {}
            : {
                action: {
                  kind: 'view-case' as const,
                  stepId: caseStep.id,
                  href,
                  label: 'View the Case',
                },
              }),
        };
      }
      case 'postmortem.recommend':
        return {
          ...base,
          label: `Recommendation: ${marker.proposal.proposalId}${contextSuffix}`,
          detail: 'Unsaved training proposal; no production Watch is enrolled.',
        };
      case 'camera.focus':
      case 'branch':
      case 'checkpoint':
        return undefined;
      default:
        return undefined;
    }
  }

  /** Stores the current presentation position, speed and mode for this tab. */
  #persistPresentation(): void {
    const context = this.#dialogueSegment;
    const state = this.#transportState;
    if (context === undefined || state === undefined) return;
    const cursor = Math.min(
      context.lastIndex,
      Math.max(context.firstIndex, state.cursor),
    );
    this.#persistedPresentation = {
      chapterId: context.chapter.id,
      stepId: context.step.id,
      segmentId: context.segment.id,
      cursor,
      timelineStartIndex: context.firstIndex,
      timelineEndIndex: context.lastIndex,
      mode: this.presentationMode(),
      speed: this.presentationSpeed(),
      reducedMotion: this.reducedMotion(),
      typingPreset: this.typingPreset(),
    };
    this.#persistTraining();
  }

  #persistTraining(): void {
    const training = this.training();
    const pins = this.#trainingPins;
    if (training === undefined || pins === undefined) return;
    const completions: WalkthroughTrainingCompletion[] =
      this.#retainedCompletions.map((completion) => ({
        chapterId: completion.record.chapterId,
        challengeStepId: completion.record.challengeStepId,
        challengeId: completion.record.challengeId,
        challengeRevision: completion.record.challengeRevision,
        checkpointId: completion.record.checkpointId,
        attemptId: completion.attemptId,
        submissionGeneration: completion.submissionGeneration,
        outcome: 'passed' as const,
        complete: true as const,
        ...(completion.assisted === undefined
          ? {}
          : { assisted: completion.assisted }),
      }));
    const state: WalkthroughTrainingState = {
      namespace: 'datatug-walkthrough/2',
      version: 1,
      declaringProject: training.declaringProject,
      walkthroughId: training.walkthroughId,
      pins,
      authorityGeneration: String(this.#authorityGeneration),
      ...(this.#persistedPresentation === undefined
        ? {}
        : { presentation: this.#persistedPresentation }),
      completions,
    };
    try {
      const write = this.#store.writeTraining(state);
      this.#mergeWarning(write.warning);
    } catch {
      this.#mergeWarning(WALKTHROUGH_STATE_REJECTED_WARNING);
    }
  }

  /** Drops every private `/2` presentation and accepted-attempt record. */
  #clearTrainingPrivate(): void {
    const declaring = this.declaringProject();
    const walkthroughId = this.walkthroughId();
    this.#resetTrainingSurface();
    this.#retainedCompletions = [];
    this.#persistedPresentation = undefined;
    this.#bumpSummary();
    if (declaring !== undefined && walkthroughId !== '') {
      const cleared = this.#store.clearTraining(declaring, walkthroughId);
      this.#mergeWarning(cleared.warning);
      const clearedProgress = this.#store.clearTrainingProgress(
        declaring,
        walkthroughId,
      );
      this.#mergeWarning(clearedProgress.warning);
    }
  }

  /** Disposes this load's presentation resources but keeps tab storage intact. */
  #resetTrainingSurface(): void {
    this.#resetDialoguePlayback();
    this.#typingReveal = undefined;
    this.#transport?.dispose();
    this.#transport = undefined;
    this.#transportState = undefined;
    this.#projection = undefined;
    this.#dialogueSegment = undefined;
    this.#dialogueStepId = '';
    this.#activeWait = undefined;
    this.#nativeAttempt = undefined;
    this.#pendingNativeAttempt = undefined;
    this.#trainingPins = undefined;
    this.#trainingCommit = undefined;
    this.#dialogueAnnouncement.set('');
    this.dialogue.set(undefined);
    this.training.set(undefined);
    this.#clearCaseSelection();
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
    handledByIssuer: boolean,
  ): Promise<void> {
    const generation = this.#generation;
    const href = withQuery(
      projectPageHref(project, ['walkthrough', walkthroughId, chapterId]),
      `mode=${mode}`,
    );
    if (href === '/') {
      this.#fail({
        kind: 'invalid-address',
        message:
          'The walkthrough address cannot be represented for this project.',
      });
      return;
    }
    // The opaque token marks exactly this navigation: the router hands it back
    // through its own current Navigation while this navigation executes.
    const token = this.#issueSelfNavigation({
      handledByIssuer,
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

  /**
   * An address refused before any source read: fence the old context and clear
   * every private signal synchronously, then publish the refusal. The tab
   * pointer is not a fallback for an invalid address.
   */
  #failInvalid(message: string): void {
    const cleared = this.#store.clearActivePointer();
    this.#fence();
    this.#resetSurface();
    this.#fail({ kind: 'invalid-address', message });
    this.#mergeWarning(cleared.warning);
  }

  #resetSurface(): void {
    this.#progress = undefined;
    this.#resolved = undefined;
    this.#entryTargetOpenedKey = '';
    this.#resetTrainingSurface();
    this.#shellAnnouncement.set('');
    this.#shellNotice.set(undefined);
    this.failure.set(undefined);
    this.declaration.set(undefined);
    this.chapter.set(undefined);
    this.walkthroughId.set('');
    this.chapterId.set('');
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
    this.#clearCaseSelection();
    this.failure.set(failure);
    this.phase.set('error');
    this.chapters.set([]);
    this.steps.set([]);
    this.access.set(undefined);
    this.readiness.set(undefined);
    this.readinessNotice.set(undefined);
  }
}
