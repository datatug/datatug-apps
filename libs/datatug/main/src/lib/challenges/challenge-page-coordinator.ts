import {
  DestroyRef,
  Injectable,
  InjectionToken,
  computed,
  inject,
  signal,
} from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { firstValueFrom, fromEvent } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import type { TypedValue } from '@sneat/datatug-semantic';
import type { IProjectRef } from '../core/project-context';
import {
  GithubBinaryAssetError,
  GithubProjectBinaryReaderService,
} from '../services/repo/github/github-project-binary-reader.service';
import {
  GithubProjectReaderService,
  type IGithubWireQueryItem,
} from '../services/repo/github/github-project-reader.service';
import {
  GITHUB_AUTHORITY_CHANGED_EVENT,
  GITHUB_SIGNED_OUT_EVENT,
} from '../services/repo/github/github-user-token';
import type { FederatedQueryResult } from '../queries/federated-query-executor';
import {
  ChallengeAttemptStore,
  CHALLENGE_ATTEMPT_MEMORY_WARNING,
  type ChallengeAttemptLease,
  type ChallengeAttemptMode,
  type ChallengeAttemptPins,
  type ChallengeAttemptRecord,
  type ChallengeAttemptState,
} from './challenge-attempt-store';
import type {
  ChallengeManifest,
  ChallengePart,
  ChallengeValidator,
} from './challenge-contract';
import { CHALLENGE_LIMITS } from './challenge-limits';
import type { ChallengeQueryResult, ChallengeResultValue } from './challenge-sqlite-engine';
import type { OpenedChallengeBundle } from './challenge-bundle';
import {
  ChallengeExecutionService,
  type ChallengeDeclaredAssets,
  type ChallengePartAnswer,
  type ChallengeSubmissionResult,
} from './challenge-execution';
import { ChallengeRuntimeError } from './challenge-errors';
import {
  ChallengeGuidedAssetError,
  challengeGithubSource,
  githubChallengeAssetReader,
} from './challenge-github-asset-reader';
import {
  ChallengeTimer,
  type ChallengePauseReason,
  type ChallengeTimerSnapshot,
} from './challenge-timer';
import { ChallengeRuntime } from './challenge-runtime';
import { challengeGuidedRouteSuffix } from './challenge-manifest';

/** The disposable runtime, injectable so a focused test supplies a deterministic worker factory. */
export const CHALLENGE_RUNTIME = new InjectionToken<ChallengeRuntime>(
  'CHALLENGE_RUNTIME',
  { providedIn: 'root', factory: () => new ChallengeRuntime() },
);

export interface ChallengeRoutePin {
  readonly challengeId: string;
  readonly revision: number;
  /** The route's exact git-commit pin; never a branch, tag or `latest`. */
  readonly commit: string;
}

/**
 * The narrow, native-owner summary of the attempt this challenge page actually
 * opened. It is published only after the real attempt store restored or created
 * that attempt, so a page-level URL or a caller's guess can never name one.
 */
export interface ChallengeNativeAttemptContext {
  readonly challengeId: string;
  readonly revision: number;
  /** The exact git commit the manifest and fixtures were read at. */
  readonly commit: string;
  /** The execution-owned opaque attempt identity. */
  readonly attemptId: string;
  /**
   * The submission generation the next real submit will report. A waiting
   * walkthrough binds this value, so an older reply can never match.
   */
  readonly nextSubmissionGeneration: number;
  readonly definitionDigest: string;
}

/**
 * One real `ChallengeExecutionService.submit` result, summarised by the native
 * owner. `complete` is the whole-attempt verdict over every required named
 * part; `assisted` only records help used. It carries no SQL, rows or evidence.
 */
export interface ChallengeNativeValidation {
  readonly challengeId: string;
  readonly revision: number;
  readonly commit: string;
  readonly attemptId: string;
  readonly submissionGeneration: number;
  readonly definitionDigest: string;
  readonly outcome: 'passed' | 'failed' | 'cancelled' | 'timed-out' | 'error';
  readonly complete: boolean;
  readonly assisted: boolean;
}

export interface ChallengeQueryHost {
  /** Writes training SQL into the page's existing editor (never a second editor). */
  setEditorSql(sql: string): void;
  readEditorSql(): string;
  /** Shows exploration rows through the existing results grid presentation path. */
  showResult(result: FederatedQueryResult): void;
  clearResult(): void;
  setRunError(message: string | undefined): void;
  setRunning(running: boolean): void;
  /** Asks the person to confirm losing edits before Reset. */
  confirmReset(): boolean | Promise<boolean>;
  /** Closes the training editor identity when the page is left. */
  relinquishEditor(): void;
  /**
   * Optional: the page's admitted native attempt identity is now known (or has
   * been cleared). Called only from the real attempt-restore/start path.
   */
  onAttemptContext?(context: ChallengeNativeAttemptContext | undefined): void;
  /**
   * Optional: one actual service submission settled against every required
   * part. Called after the generation fence, never for an acknowledgement, a
   * preview, a row count or an absent result.
   */
  onValidatedAttempt?(validation: ChallengeNativeValidation): void;
  /**
   * Optional: the exact package-declared manifest/fixture paths this page's
   * challenge route is admitted with, from the native training owner. When it
   * answers, those bytes are the only ones read; otherwise the ordinary
   * canonical project path is used. A cold training target may answer only
   * after the root walkthrough owner re-admits its package, so the answer may
   * be a promise; the caller fences that await with its own open generation and
   * abort signal.
   */
  declaredChallengeAssets?(
    ref: IProjectRef,
    pin: ChallengeRoutePin,
    signal?: AbortSignal,
  ):
    | ChallengeDeclaredAssets
    | undefined
    | Promise<ChallengeDeclaredAssets | undefined>;
}

export interface ChallengePartFeedback {
  readonly partId: string;
  readonly title: string;
  readonly required: boolean;
  readonly answerKind: string;
  readonly outcome: string;
  readonly executionStatus: string;
  readonly problem?: string;
  readonly message?: string;
  readonly cases: readonly {
    readonly fixture: string;
    readonly label: string;
    readonly outcome: string;
    readonly problem?: string;
    readonly message?: string;
    readonly invariantId?: string;
    /** Bounded missing/unexpected row examples for a same-count wrong-value diff. */
    readonly examples?: readonly string[];
  }[];
  readonly fields: readonly {
    readonly fieldId: string;
    readonly outcome: string;
    readonly problem?: string;
    readonly message?: string;
  }[];
}

export type ChallengePhase = 'idle' | 'loading' | 'ready' | 'error';

interface ParsedChallengeRoute {
  readonly active: boolean;
  readonly pin?: ChallengeRoutePin;
  readonly error?: string;
}

const GIT_COMMIT = /^[a-f0-9]{40}$/u;
const MAX_FEEDBACK_MESSAGE = 600;
/**
 * Bound on re-opening a revoked pending lease before a new attempt. A pending
 * lease is invalidated by any structural store change, so one fresh open is
 * normally enough; the bound keeps a pathological storage hook from looping.
 */
const MAX_ATTEMPT_START_RETRIES = 3;

/**
 * An independent copy of the native owner's declared asset map, so a later
 * caller mutation cannot retarget an open that already started.
 */
function copyDeclaredAssets(
  source: ChallengeDeclaredAssets | undefined,
): ChallengeDeclaredAssets | undefined {
  if (source === undefined) return undefined;
  return {
    manifest: { ...source.manifest },
    fixtures: source.fixtures.map((entry) => ({
      fixtureId: entry.fixtureId,
      asset: { ...entry.asset },
    })),
  };
}

export function parseChallengeRoute(
  data: unknown,
  params: { get(name: string): string | null },
  queryParams: { get(name: string): string | null },
): ParsedChallengeRoute {
  if (
    typeof data !== 'object' ||
    data === null ||
    (data as { challenge?: unknown }).challenge !== true
  )
    return { active: false };
  const challengeId = params.get('challengeId') ?? '';
  const revisionRaw = params.get('revision') ?? '';
  const revision = Number(revisionRaw);
  const commit = (queryParams.get('commit') ?? '').toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/u.test(challengeId)) {
    return {
      active: true,
      error: 'This challenge address does not name a valid immutable challenge.',
    };
  }
  if (
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    revision > 1_000_000
  ) {
    return {
      active: true,
      error: 'This challenge address does not name a valid immutable revision.',
    };
  }
  if (!GIT_COMMIT.test(commit)) {
    return {
      active: true,
      error:
        'This challenge link is not pinned to an exact commit. Open it from the project challenge list so the definition and fixtures stay immutable.',
    };
  }
  return {
    active: true,
    pin: { challengeId, revision, commit },
  };
}

/** Converts the engine's typed rows to the existing grid's presentation union. */
export function challengeResultAsFederated(
  result: ChallengeQueryResult,
  options: {
    readonly challengeId: string;
    readonly revision: number;
    readonly fixtureId: string;
    readonly fixtureLabel: string;
    readonly fixtureSha256: string;
    readonly observedAt: string;
  },
): FederatedQueryResult {
  const rows = result.rows.slice(0, CHALLENGE_LIMITS.resultRows).map((row) =>
    row.slice(0, CHALLENGE_LIMITS.resultColumns).map(toTypedValue),
  );
  const columns = result.columns
    .slice(0, CHALLENGE_LIMITS.resultColumns)
    .map((name, index) => ({
      name,
      type: observeColumnType(result, index),
    }));
  return {
    recordset: { columns, rows },
    limitations: [],
    bindingsApplied: [],
    provenance: {
      source: `Challenge ${options.challengeId} v${String(options.revision)} · ${options.fixtureLabel}`,
      mode: 'snapshot',
      observedAt: options.observedAt,
    },
    truncated:
      result.rows.length > CHALLENGE_LIMITS.resultRows ||
      result.columns.length > CHALLENGE_LIMITS.resultColumns,
    totalRows: result.rows.length,
    hasMore: false,
    browserExecution: {
      runtime: 'sqlite-fixture',
      fixtureSha256: options.fixtureSha256,
    },
  };
}

function observeColumnType(
  result: ChallengeQueryResult,
  index: number,
): string {
  const storage = result.columnStorage[index];
  if (storage === 'integer' || storage === 'number' || storage === 'string')
    return storage;
  for (const row of result.rows) {
    const value = row[index];
    if (value === null || value === undefined) continue;
    if (typeof value === 'bigint') return 'integer';
    if (typeof value === 'number') return 'number';
    if (typeof value === 'string') return 'string';
  }
  return 'string';
}

function toTypedValue(value: ChallengeResultValue): TypedValue {
  if (value === null) return { type: 'null', value: null };
  if (typeof value === 'bigint')
    return { type: 'integer', value: value.toString() };
  if (typeof value === 'number') {
    if (!Number.isFinite(value))
      throw new ChallengeRuntimeError(
        'engine',
        'The challenge runtime returned a non-finite number.',
      );
    return { type: 'number', value };
  }
  if (typeof value === 'string') return { type: 'string', value };
  throw new ChallengeRuntimeError(
    'engine',
    'The challenge runtime returned an unsupported value.',
  );
}

export function challengePartFeedback(
  manifest: ChallengeManifest,
  submission: ChallengeSubmissionResult,
): readonly ChallengePartFeedback[] {
  const fixtures = new Map(
    manifest.fixtureSuite.fixtures.map((fixture) => [fixture.id, fixture.label]),
  );
  return manifest.parts.map((part) => {
    const outcome = submission.parts.find((item) => item.partId === part.id);
    const detail = submission.details.find((item) => item.partId === part.id);
    const cases: ChallengePartFeedback['cases'][number][] = [];
    const fields: ChallengePartFeedback['fields'][number][] = [];
    if (detail !== undefined && 'result' in detail) {
      if (detail.answerKind === 'sql') {
        for (const item of detail.result.cases) {
          cases.push({
            fixture: item.fixture,
            label: fixtures.get(item.fixture) ?? item.fixture,
            outcome: item.outcome,
            ...(item.problem === undefined ? {} : { problem: item.problem }),
            ...(item.message === undefined ? {} : { message: bounded(item.message) }),
            ...(item.invariantId === undefined
              ? {}
              : { invariantId: item.invariantId }),
            ...(item.examples === undefined
              ? {}
              : { examples: item.examples }),
          });
        }
      } else if (detail.answerKind === 'structured') {
        for (const item of detail.result.fields) {
          fields.push({
            fieldId: item.fieldId,
            outcome: item.outcome,
            ...(item.problem === undefined ? {} : { problem: item.problem }),
            ...(item.message === undefined ? {} : { message: bounded(item.message) }),
          });
        }
      } else if (detail.answerKind === 'check-definition') {
        for (const item of detail.result.cases) {
          cases.push({
            fixture: item.fixture,
            label: fixtures.get(item.fixture) ?? item.fixture,
            outcome: item.outcome,
            ...(item.problem === undefined ? {} : { problem: item.problem }),
            ...(item.message === undefined ? {} : { message: bounded(item.message) }),
          });
        }
      }
    } else if (detail !== undefined && 'message' in detail) {
      cases.push({
        fixture: '-',
        label: 'Answer',
        outcome: 'unknown',
        problem: 'invalid-answer',
        message: bounded(detail.message),
      });
    }
    return {
      partId: part.id,
      title: part.title,
      required: part.required,
      answerKind: part.answerKind,
      outcome: outcome?.outcome ?? 'unknown',
      executionStatus: outcome?.executionStatus ?? 'error',
      ...(outcome?.problem === undefined ? {} : { problem: outcome.problem }),
      ...(outcome?.message === undefined ? {} : { message: bounded(outcome.message) }),
      cases,
      fields,
    };
  });
}

function bounded(message: string): string {
  return message.length <= MAX_FEEDBACK_MESSAGE
    ? message
    : `${message.slice(0, MAX_FEEDBACK_MESSAGE)}…`;
}

/**
 * Assembles one independent answer per declared part. Every SQL part reads its
 * own retained draft (one shared editor, per-part selection), and a
 * Check-definition answer carries the learner's own typed expectation — never
 * the manifest oracle.
 */
export function challengePartAnswers(
  manifest: ChallengeManifest,
  sqlDrafts: Readonly<Record<string, string>>,
  structured: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>,
  checkQueries: Readonly<Record<string, string>>,
  checkExpectations: Readonly<Record<string, ChallengeValidator>>,
): readonly ChallengePartAnswer[] {
  return manifest.parts.map((part): ChallengePartAnswer => {
    if (part.answerKind === 'sql')
      return {
        partId: part.id,
        answerKind: 'sql',
        sql: sqlDrafts[part.id] ?? '',
      };
    if (part.answerKind === 'structured') {
      const selections: Record<string, readonly string[]> = {
        ...(structured[part.id] ?? {}),
      };
      for (const field of part.structured?.fields ?? []) {
        selections[field.id] = selections[field.id] ?? [];
      }
      return { partId: part.id, answerKind: 'structured', selections };
    }
    return {
      partId: part.id,
      answerKind: 'check-definition',
      queryId: checkQueries[part.id] ?? '',
      expectation: checkExpectations[part.id] ?? emptyExpectation(part.id),
    };
  });
}

/** A blank, learner-owned expectation: validation refuses it until the learner fills it in. */
export function emptyExpectation(partId: string): ChallengeValidator {
  return { id: `${partId}-check`, scope: '', kind: '', severity: '' };
}

/**
 * The page-scoped guided-mode coordinator. It is provided on the challenge
 * route only, so an ordinary query/project page never gets a training context.
 * All state read by the template is signal-based (zoneless safe), and every
 * async continuation is generation-fenced.
 */
@Injectable()
export class ChallengePageCoordinator {
  /**
   * Real routed pages bind the matched child route here before `establish()`.
   * The route-level provider's own `ActivatedRoute` is the router's root route,
   * so the page-injected child is the only correct source of challenge params.
   */
  readonly #injectedRoute = inject(ActivatedRoute, { optional: true });
  #route?: ActivatedRoute;
  readonly #binary = inject(GithubProjectBinaryReaderService);
  readonly #github = inject(GithubProjectReaderService);
  readonly #runtime = inject(CHALLENGE_RUNTIME);
  readonly #attemptStore = new ChallengeAttemptStore();
  readonly #destroyRef = inject(DestroyRef);

  readonly active = signal(false);
  readonly phase = signal<ChallengePhase>('idle');
  readonly error = signal<string | undefined>(undefined);
  readonly manifest = signal<ChallengeManifest | undefined>(undefined);
  readonly notice = signal<string | undefined>(undefined);
  readonly storageWarning = signal<string | undefined>(undefined);
  readonly evictionNotice = signal<string | undefined>(undefined);
  readonly definitionDigest = signal<string | undefined>(undefined);
  readonly timingResumed = signal(false);
  readonly mode = signal<ChallengeAttemptMode | undefined>(undefined);
  readonly started = signal(false);
  readonly paused = signal(false);
  readonly pauseReasons = signal<readonly ChallengePauseReason[]>([]);
  readonly elapsedMillis = signal(0);
  /** The frozen solve time of a completed attempt; absent after a reload (not persisted). */
  readonly frozenSolveMillis = signal<number | undefined>(undefined);
  readonly hintsRevealed = signal(0);
  readonly revealed = signal(false);
  readonly retries = signal(0);
  readonly completed = signal(false);
  readonly attemptsHistory = signal<readonly ChallengeAttemptRecord[]>([]);
  readonly submitting = signal(false);
  readonly running = signal(false);
  readonly submission = signal<ChallengeSubmissionResult | undefined>(undefined);
  readonly structuredSelections = signal<
    Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>
  >({});
  readonly checkQuerySelections = signal<Readonly<Record<string, string>>>({});
  /** Learner-owned Check expectations, keyed by part id. Never preloaded from the oracle. */
  readonly checkExpectations = signal<
    Readonly<Record<string, ChallengeValidator>>
  >({});
  /**
   * True only when the native training owner admitted this route with
   * package-declared challenge bytes. In that `/2` session a Check part grades
   * the learner's own editor draft; the declared saved-query id is a binding,
   * never the executable body.
   */
  readonly trainingAuthoredCheck = signal(false);
  /** The one shared editor's retained per-SQL-part drafts. */
  readonly sqlDrafts = signal<Readonly<Record<string, string>>>({});
  readonly selectedSqlPartId = signal<string | undefined>(undefined);
  /** A meaningful transition for assistive technology; timer digits stay out of live regions. */
  readonly announcement = signal<string | undefined>(undefined);
  readonly identity = signal('anonymous');

  readonly pin = signal<ChallengeRoutePin | undefined>(undefined);
  readonly editorId = signal('');
  readonly routePath = signal('');

  readonly timing = computed(() => this.manifest()?.timing ?? 'off');
  readonly ready = computed(() => this.phase() === 'ready');
  readonly editorLocked = computed(() => {
    if (this.phase() !== 'ready') return true;
    if (!this.started()) return true;
    return this.mode() === 'timed' && this.paused();
  });
  readonly canSolve = computed(
    () =>
      this.ready() &&
      !this.editorLocked() &&
      !this.submitting() &&
      !this.completed(),
  );
  readonly lockReason = computed(() => {
    if (this.phase() === 'loading') return 'Loading the pinned challenge…';
    if (this.phase() === 'error') return 'This challenge cannot be opened.';
    if (this.phase() !== 'ready') return 'This challenge is not ready.';
    if (!this.started()) {
      return this.timing() === 'required'
        ? 'Start the timed attempt to open the editor.'
        : 'Start a timed attempt or continue untimed to open the editor.';
    }
    if (this.mode() === 'timed' && this.paused()) {
      const reasons = this.pauseReasons();
      return reasons.length
        ? `The timed attempt is paused (${reasons.join(', ')}). Resume to continue.`
        : 'The timed attempt is paused. Resume to continue.';
    }
    return undefined;
  });
  readonly hints = computed(() =>
    (this.manifest()?.hints ?? []).slice(0, this.hintsRevealed()),
  );
  readonly hasMoreHints = computed(
    () => this.hintsRevealed() < (this.manifest()?.hints.length ?? 0),
  );
  readonly completedAttempts = computed(() =>
    this.attemptsHistory().filter((attempt) => attempt.completed),
  );
  readonly feedback = computed(() => {
    const manifest = this.manifest();
    const submission = this.submission();
    return manifest && submission
      ? challengePartFeedback(manifest, submission)
      : [];
  });

  #host?: ChallengeQueryHost;
  #projectRef?: IProjectRef;
  #bundle?: OpenedChallengeBundle;
  #service?: ChallengeExecutionService;
  #exploration?: ReturnType<ChallengeRuntime['createExploration']>;
  #explorationOpened = false;
  #timer?: ChallengeTimer;
  #ticker?: ReturnType<typeof setInterval>;
  #loadController?: AbortController;
  #generation = 0;
  /**
   * Monotonic private-context epoch. Every genuine invalidation (project, pin,
   * identity, same-uid credential authority, leave or destroy) advances it, so
   * an already-running open can never be mistaken for the current context.
   */
  #contextEpoch = 0;
  /** The one asset open in flight for the current admitted context. */
  #inflightOpen?: {
    readonly key: string;
    readonly promise: Promise<void>;
  };
  #state?: ChallengeAttemptState;
  #lease?: ChallengeAttemptLease;
  #attempt?: ChallengeAttemptRecord;
  #pins?: ChallengeAttemptPins;
  #editorSql = '';
  #lastPinKey = '';
  #suspended = false;
  #installed = false;
  /** Monotonic per-page submission generation reported to an external waiter. */
  #submissionGeneration = 0;
  /** The retained drafts of the one shared editor, one per editable answer part. */
  #sqlDraftByPart = new Map<string, string>();
  /**
   * The exact editor-draft snapshot one in-flight submission was built from.
   * A Check resolution reads only this map, so an edit made after Submit (or
   * another part's text) can never decide the submitted Check.
   */
  #submissionDrafts?: ReadonlyMap<string, string>;
  /** Set from the already-validated owner handoff; never from a URL or flag. */
  #trainingAuthoredCheck = false;
  /** In-memory only: first-release persistence keeps no solve duration. */
  readonly #solveMillis = new Map<string, number>();

  public constructor() {
    const signedOut = (): void => {
      this.setIdentity('anonymous');
    };
    const authorityChanged = (): void => {
      this.#credentialAuthorityChanged();
    };
    globalThis.addEventListener?.(GITHUB_SIGNED_OUT_EVENT, signedOut);
    globalThis.addEventListener?.(
      GITHUB_AUTHORITY_CHANGED_EVENT,
      authorityChanged,
    );
    const visibility = (): void => {
      const hidden = globalThis.document?.visibilityState === 'hidden';
      if (hidden) this.#pause('hidden');
      else this.#resume('hidden');
    };
    globalThis.document?.addEventListener?.('visibilitychange', visibility);
    this.#destroyRef.onDestroy(() => {
      globalThis.removeEventListener?.(GITHUB_SIGNED_OUT_EVENT, signedOut);
      globalThis.removeEventListener?.(
        GITHUB_AUTHORITY_CHANGED_EVENT,
        authorityChanged,
      );
      globalThis.document?.removeEventListener?.(
        'visibilitychange',
        visibility,
      );
      this.destroy();
    });
  }

  /**
   * Binds the page's matched child route before `establish()`. Ionic caches a
   * routed page per URL, so a later page instance may bind the same coordinator
   * after it is installed; the newest live page's route is always the authority
   * (the coordinator itself is route-scoped and shared by those page instances).
   */
  public bindRoute(route: ActivatedRoute): void {
    this.#route = route;
  }

  /** Establishes guided mode before ordinary query/project subscriptions start. */
  public establish(): boolean {
    if (this.#installed) return this.active();
    this.#route ??= this.#injectedRoute ?? undefined;
    const parsed = this.#parse();
    if (!parsed.active) return false;
    this.#installed = true;
    this.active.set(true);
    if (parsed.error !== undefined || parsed.pin === undefined) {
      this.phase.set('error');
      this.error.set(parsed.error ?? 'This challenge route is invalid.');
      return true;
    }
    this.#setPin(parsed.pin);
    return true;
  }

  public attachHost(host: ChallengeQueryHost): void {
    this.#host = host;
    if (this.#attempt !== undefined && this.active())
      host.setEditorSql(this.#attempt.editorSql);
  }

  /**
   * Whether this page is the coordinator's current native owner. Ionic keeps
   * previously routed query pages cached (hidden); only the visible page may
   * drive editor installation, leave/re-enter suspension or teardown. A cached
   * page's late lifecycle event must never overwrite or suspend the active
   * page's challenge context.
   */
  public ownsHost(host: ChallengeQueryHost): boolean {
    return this.#host === host;
  }
  public setIdentity(identity: string): void {
    if (identity === this.identity()) return;
    this.identity.set(identity);
    if (!this.active()) return;
    // Private source state must not survive an account change: cancel all
    // private work, keep no visible rows or SQL, and restore only this
    // authority's own bounded attempt state. This runs even when no attempt
    // state has loaded yet (the initial asset load is exactly such a case).
    this.#invalidateOpened();
    this.notice.set(undefined);
    this.storageWarning.set(undefined);
    this.evictionNotice.set(undefined);
    this.error.set(undefined);
    this.#clearAttemptSurface();
    this.#host?.setEditorSql('');
    void this.ensureOpen();
  }

  /**
   * A GitHub credential was set, replaced, forgotten or refused while the app
   * identity (Firebase uid) did not change, so {@link setIdentity} would return
   * early. The opened bundle, worker and any visible private SQL/results were
   * read with the old authority and are torn down now; the old source-owned
   * attempt is cleared from the bounded store (including a transition during
   * the initial load, before pins exist), then reopened under the current
   * credential. No token or fingerprint is read here.
   */
  #credentialAuthorityChanged(): void {
    if (!this.active()) return;
    this.#attemptStore.clearIdentity(this.identity());
    this.#invalidateOpened();
    this.#clearAttemptSurface();
    this.#host?.setEditorSql('');
    this.notice.set(
      'The GitHub connection changed. This training attempt was cleared; a fresh attempt is opened under the current connection.',
    );
    if (this.#projectRef !== undefined) void this.ensureOpen();
  }

  /** Called by the page whenever the project ref (or its resolved summary) changes. */
  public setProject(ref: IProjectRef | undefined): void {
    if (!this.active()) return;
    const key = ref ? JSON.stringify(ref) : '';
    const previous = this.#projectRef ? JSON.stringify(this.#projectRef) : '';
    this.#projectRef = ref === undefined ? undefined : snapshotProjectRef(ref);
    if (previous === key) return;
    // An invalid route's error must survive a project emission; there is no
    // old challenge identity left to reopen or clear.
    if (this.pin() === undefined) return;
    this.#invalidateOpened();
    void this.ensureOpen();
  }

  /** Called on every route parameter emission; reacts to challenge/route/pin changes only. */
  public syncFromRoute(): void {
    if (!this.active()) return;
    const parsed = this.#parse();
    if (parsed.error !== undefined || parsed.pin === undefined) {
      const message = parsed.error ?? 'This challenge route is invalid.';
      // Tear the old challenge down completely, including its pin identity, so
      // a cached page cannot reopen it from under an invalid address.
      this.#invalidateOpened();
      this.#clearRouteIdentity();
      this.#clearAttemptSurface();
      this.#host?.setEditorSql('');
      this.phase.set('error');
      this.error.set(message);
      this.notice.set(undefined);
      return;
    }
    const key = `${parsed.pin.challengeId}@${String(parsed.pin.revision)}@${parsed.pin.commit}`;
    if (key === this.#lastPinKey) return;
    this.#setPin(parsed.pin);
    this.#invalidateOpened();
    this.#clearAttemptSurface();
    if (this.#projectRef !== undefined) void this.ensureOpen();
  }

  /** Opens (or re-opens) the pinned revision. Idempotent for the same pin/project. */
  public async ensureOpen(): Promise<void> {
    if (
      !this.active() ||
      this.#suspended ||
      this.#projectRef === undefined ||
      this.#host === undefined ||
      this.pin() === undefined
    )
      return;
    const pin = this.pin();
    if (pin === undefined) return;
    const ref = snapshotProjectRef(this.#projectRef);
    if (this.#bundle !== undefined && this.phase() === 'ready') return;
    // Re-entry, a retry button and the page's own subscriptions may all ask for
    // the SAME admitted context while its first read is still in flight. Join
    // that exact operation: a second caller still awaits the real open, but no
    // duplicate pinned request is issued and the first is not aborted. A
    // genuine context/authority change advances the epoch and opens afresh.
    const key = this.#openKey(ref, pin);
    const inflight = this.#inflightOpen;
    if (inflight !== undefined && inflight.key === key)
      return inflight.promise;
    const generation = ++this.#generation;
    this.#abortLoad();
    const controller = new AbortController();
    this.#loadController = controller;
    this.phase.set('loading');
    this.error.set(undefined);
    const opening = this.#openBundle({ ref, pin, controller, generation });
    this.#inflightOpen = { key, promise: opening };
    try {
      await opening;
    } finally {
      // A superseded open must never clear the newer context's operation; a
      // settled error/retry clears its own so the next attempt starts fresh.
      if (this.#inflightOpen?.promise === opening)
        this.#inflightOpen = undefined;
    }
  }

  async #openBundle(options: {
    readonly ref: IProjectRef;
    readonly pin: ChallengeRoutePin;
    readonly controller: AbortController;
    readonly generation: number;
  }): Promise<void> {
    const { ref, pin, controller, generation } = options;
    try {
      const source = challengeGithubSource(ref, pin.commit);
      // A cold training target may be opened before the persistent walkthrough
      // owner has re-admitted its package; that owner answers through this
      // promise only for its exact declared pin. The await is fenced by the
      // open's own generation and controller, so a superseded/left context
      // never starts a read.
      const declared = this.#host?.declaredChallengeAssets?.(
        ref,
        pin,
        controller.signal,
      );
      const declaredAssets = copyDeclaredAssets(
        declared instanceof Promise ? await declared : declared,
      );
      if (generation !== this.#generation || controller.signal.aborted) return;
      const assets = githubChallengeAssetReader({
        reader: this.#binary,
        projectRef: source,
        commit: pin.commit,
        signal: controller.signal,
        generation: () => this.#generation,
        ...(declaredAssets === undefined ? {} : { declaredAssets }),
      });
      const service = new ChallengeExecutionService({
        assets,
        checkQueries: (queryId, options) =>
          this.#resolveCheckQuery(
            queryId,
            options?.signal,
            options?.partId,
          ),
        runtime: this.#runtime,
      });
      const bundle = await service.open({
        projectId: source.projectId,
        projectPin: { kind: 'git-commit', commit: pin.commit },
        challengeId: pin.challengeId,
        revision: pin.revision,
        ...(declaredAssets === undefined ? {} : { declaredAssets }),
      });
      if (generation !== this.#generation || controller.signal.aborted) return;
      this.#service = service;
      this.#bundle = bundle;
      this.#setTrainingAuthoredCheck(declaredAssets !== undefined);
      this.manifest.set(bundle.manifest);
      this.definitionDigest.set(bundle.definitionDigest);
      this.#restoreAttempt(bundle);
      this.phase.set('ready');
      this.error.set(undefined);
      this.#publishAttemptContext();
      if (this.#attempt !== undefined)
        this.#host?.setEditorSql(this.#editorSql);
    } catch (error) {
      if (generation !== this.#generation || controller.signal.aborted) return;
      this.#bundle = undefined;
      this.#service = undefined;
      this.#setTrainingAuthoredCheck(false);
      this.phase.set('error');
      this.error.set(recoverableMessage(error));
    }
  }

  /** The exact admitted context one in-flight open belongs to. */
  #openKey(ref: IProjectRef, pin: ChallengeRoutePin): string {
    return JSON.stringify([
      this.#contextEpoch,
      this.identity(),
      ref.storeId,
      ref.projectId,
      ref.spaceID ?? '',
      ref.projectApi ?? '',
      ref.branch ?? '',
      pin.challengeId,
      pin.revision,
      pin.commit,
    ]);
  }

  /** Disposes a page's worker, editor identity and private loads on ionic leave. */
  public leave(): void {
    if (!this.active()) return;
    this.#suspended = true;
    this.#invalidatePrivateWork();
    this.#host?.relinquishEditor();
    this.#exploration = undefined;
    this.#explorationOpened = false;
    this.#bundle = undefined;
    this.#service = undefined;
    this.#stopTicker();
    this.#timer = undefined;
    this.#clearAttemptSurface();
    this.#state = undefined;
    this.#lease = undefined;
    this.#attempt = undefined;
    this.phase.set('idle');
  }

  /** Re-establishes after an Ionic-cached page becomes visible again. */
  public reenter(): void {
    if (!this.active()) return;
    // The page's ionViewWillEnter also runs on the very first entry, not only
    // after an Ionic-cached leave. An initial open that already settled an
    // error must keep showing that exact error: reopening here would repeat the
    // same admitted pinned read and briefly replace the message with loading.
    // Only an explicit Retry (or a genuine context change) may reopen it. A
    // real leave/reenter still clears the suspension and opens afresh.
    const wasSuspended = this.#suspended;
    this.#suspended = false;
    this.#installEditorIfMissing();
    if (!wasSuspended && this.phase() === 'error') return;
    void this.ensureOpen();
  }

  public destroy(): void {
    this.#invalidatePrivateWork();
    this.#stopTicker();
    this.#timer = undefined;
    this.#host?.relinquishEditor();
    this.#host = undefined;
  }

  public startTimed(): void {
    if (!this.ready() || this.timing() === 'off') return;
    if (this.mode() !== undefined) return;
    this.mode.set('timed');
    this.started.set(true);
    this.timingResumed.set(false);
    this.#timer = new ChallengeTimer();
    this.#timer.start();
    this.#syncTimer();
    this.#startTicker();
    this.announcement.set('Timed attempt started.');
    this.#persistAttempt();
  }

  public continueUntimed(): void {
    if (!this.ready() || this.timing() !== 'optional') return;
    if (this.mode() !== undefined) return;
    this.mode.set('untimed');
    this.started.set(true);
    this.announcement.set('Untimed attempt started.');
    this.#persistAttempt();
  }

  public pauseTimed(): void {
    if (this.mode() !== 'timed' || !this.started() || this.completed()) return;
    this.#pause('manual');
    this.announcement.set('Attempt paused.');
  }

  public resumeTimed(): void {
    if (this.mode() !== 'timed' || !this.started() || this.completed()) return;
    this.#resume('manual');
    if (!this.paused()) this.announcement.set('Attempt resumed.');
  }

  public runExploration(sql: string): void {
    if (!this.canSolve() || this.running()) return;
    const bundle = this.#bundle;
    const host = this.#host;
    if (bundle === undefined || host === undefined) return;
    if (!this.#explorationOpened) {
      const first = bundle.manifest.fixtureSuite.fixtures[0];
      if (first === undefined) {
        host.setRunError('This challenge has no pinned exploration fixture.');
        return;
      }
      const fixture = bundle.fixture(first.id);
      if (fixture === undefined) {
        host.setRunError('The pinned exploration fixture is unavailable.');
        return;
      }
      this.#exploration = this.#runtime.createExploration(
        bundle.manifest.allowedOperation,
      );
      this.#explorationOpened = true;
      const generation = this.#generation;
      this.running.set(true);
      host.setRunning(true);
      host.setRunError(undefined);
      this.#pause('query');
      void this.#exploration
        .open(fixture, { sha256: first.sha256, bytes: first.bytes })
        .then(() => {
          if (generation !== this.#generation || !this.#explorationOpened)
            return;
          this.#runOnExploration(sql, generation);
        })
        .catch((error: unknown) => {
          if (generation !== this.#generation) return;
          this.#failExploration(error, true);
        });
      return;
    }
    this.#runOnExploration(sql, this.#generation);
  }

  public cancelExploration(): void {
    if (this.#exploration === undefined) return;
    ++this.#generation;
    this.#exploration.dispose();
    this.#exploration = undefined;
    this.#explorationOpened = false;
    this.running.set(false);
    this.#host?.setRunning(false);
    this.#endQuery();
    this.notice.set(
      'The exploration copy was disposed. Your edits are kept; Reset restores a pristine fixture before running again.',
    );
  }

  public async submit(): Promise<void> {
    if (!this.canSolve() || this.running() || this.submitting()) return;
    const bundle = this.#bundle;
    const service = this.#service;
    const host = this.#host;
    if (bundle === undefined || service === undefined || host === undefined)
      return;
    const generation = this.#generation;
    // The exact native attempt this submission belongs to. A stale lease can
    // make the store adopt a different active attempt below; the finished
    // grading must then stay attributed to the attempt that actually ran.
    const submittedAttemptId = this.#attempt?.attemptId;
    // One immutable draft snapshot decides this submission's SQL and Check
    // bodies. A later edit or another part's retained text cannot change it.
    const drafts = new Map(this.#sqlDraftByPart);
    this.#submissionDrafts = drafts;
    this.submitting.set(true);
    this.notice.set(undefined);
    this.#host?.setRunError(undefined);
    const submissionGeneration = ++this.#submissionGeneration;
    // Grading compute is never part of the learner's solve time. A query pause
    // excludes the whole submission interval; an existing manual/hidden pause
    // stays in the set and is not resumed by this call.
    this.#pause('query');
    this.announcement.set('Grading the attempt…');
    let finished = false;
    try {
      const result = await service.submit(bundle, this.#answers(bundle.manifest, drafts));
      if (generation !== this.#generation) return;
      if (this.#attempt?.attemptId !== submittedAttemptId) {
        // The page adopted a different store-owned attempt while grading ran
        // (for example a stale editor write after another page replaced it).
        // This result belongs to the captured attempt only: never apply it to
        // the adopted one, record it under that one or publish it.
        const pins = this.#pins;
        if (pins !== undefined) this.#adoptStoredAttempt(pins);
        this.announcement.set(
          'Grading finished for an attempt that is no longer shown.',
        );
        this.notice.set(
          'The attempt changed while grading, so this result was not recorded for it. The store-owned attempt is shown instead.',
        );
        return;
      }
      this.submission.set(result);
      this.completed.update((value) => value || result.complete);
      if (!result.complete) {
        this.retries.update((value) => value + 1);
        this.#timer?.retry();
      }
      if (result.complete) {
        this.#freezeCompletedTimer();
        finished = true;
      }
      this.#syncTimer();
      // The write is fenced to the exact attempt that was graded, so a stale
      // lease can never write this result into a replacement attempt.
      const persisted = this.#persistAttempt(submittedAttemptId);
      const published = persisted && submittedAttemptId !== undefined;
      if (published && submittedAttemptId !== undefined) {
        this.#publishValidation(
          result,
          submissionGeneration,
          submittedAttemptId,
        );
      }
      if (result.cancelled) {
        this.announcement.set('Grading was cancelled.');
        this.notice.set(
          'Grading was cancelled. Your edits and the exploration copy remain available.',
        );
      } else if (result.complete) {
        // The completion announcement must match the mode that actually ran:
        // only a timed attempt has a solve time to freeze. An untimed attempt
        // records no solve time at all, and a timed result without a retained
        // duration must not claim one.
        const mode = this.mode();
        if (mode === 'timed') {
          this.announcement.set(
            this.frozenSolveMillis() === undefined
              ? 'Grading complete. Every required part passed; the solve time is not available.'
              : 'Grading complete. Every required part passed and the solve time is frozen.',
          );
        } else {
          this.announcement.set(
            mode === 'untimed'
              ? 'Grading complete. Every required part passed; this untimed attempt recorded no solve time.'
              : 'Grading complete. Every required part passed.',
          );
        }
        this.notice.set(
          'Every required part passed. This attempt is recorded as complete.',
        );
      } else {
        this.announcement.set(
          'Grading complete. The attempt is not complete yet.',
        );
        this.notice.set(undefined);
      }
      if (!published) {
        // A dead/superseded lease adopted store-owned history instead of
        // recording this attempt. Never publish this grading against the
        // adopted attempt: say so and leave the store's attempt authoritative.
        this.notice.set(
          'The attempt changed while grading, so this result was not recorded for it. The store-owned attempt is shown instead.',
        );
      }
    } catch (error) {
      if (generation === this.#generation) {
        this.announcement.set('Grading failed.');
        this.notice.set(
          `The submission could not be graded: ${recoverableMessage(error)}`,
        );
      }
    } finally {
      if (this.#submissionDrafts === drafts) this.#submissionDrafts = undefined;
      if (generation === this.#generation) {
        this.submitting.set(false);
        if (!finished) this.#endQuery();
      }
    }
  }

  public cancelSubmission(): void {
    this.#service?.cancel();
    this.notice.set(
      'Grading was cancelled. Your edits and the exploration copy remain available.',
    );
  }

  public requestHint(): void {
    if (!this.canSolve()) return;
    const manifest = this.manifest();
    if (manifest === undefined) return;
    const next = Math.min(this.hintsRevealed() + 1, manifest.hints.length);
    if (next === this.hintsRevealed()) return;
    this.hintsRevealed.set(next);
    this.#timer?.hint();
    this.#syncTimer();
    this.#persistAttempt();
  }

  public revealReference(): void {
    if (!this.canSolve()) return;
    const manifest = this.manifest();
    if (manifest === undefined) return;
    this.revealed.set(true);
    // Revealing is assistance in both timed and untimed attempts. It never
    // submits, never injects an answer and never marks the attempt complete.
    this.#timer?.hint();
    this.#syncTimer();
    this.#persistAttempt();
  }

  public setStructuredSelection(
    partId: string,
    fieldId: string,
    values: readonly string[],
  ): void {
    if (!this.canSolve()) return;
    this.structuredSelections.update((current) => ({
      ...current,
      [partId]: { ...(current[partId] ?? {}), [fieldId]: [...values] },
    }));
  }

  public setCheckQuery(partId: string, queryId: string): void {
    if (!this.canSolve()) return;
    this.checkQuerySelections.update((current) => ({
      ...current,
      [partId]: queryId,
    }));
  }

  /** Selects which SQL part the one shared editor is showing; drafts are retained. */
  public selectSqlPart(partId: string): void {
    this.#selectDraftPart(partId, 'sql');
  }

  /**
   * Selects a Check-definition part in that same editor during an admitted `/2`
   * training challenge. The editor is loaded from this part's own retained
   * draft only; a saved query's body is never preloaded.
   */
  public selectCheckPart(partId: string): void {
    if (!this.trainingAuthoredCheck()) return;
    this.#selectDraftPart(partId, 'check-definition');
  }

  #selectDraftPart(
    partId: string,
    answerKind: 'sql' | 'check-definition',
  ): void {
    if (!this.canSolve()) return;
    const parts = this.manifest()?.parts ?? [];
    if (
      !parts.some(
        (part) => part.id === partId && part.answerKind === answerKind,
      )
    )
      return;
    if (this.selectedSqlPartId() === partId) return;
    const current = this.selectedSqlPartId();
    if (current !== undefined) {
      this.#sqlDraftByPart.set(
        current,
        this.#host?.readEditorSql() ?? this.#editorSql,
      );
    }
    this.selectedSqlPartId.set(partId);
    this.#editorSql = this.#sqlDraftByPart.get(partId) ?? '';
    this.sqlDrafts.set(Object.fromEntries(this.#sqlDraftByPart));
    this.#host?.setEditorSql(this.#editorSql);
    this.#persistAttempt();
  }

  /** Replaces the learner's typed Check expectation for one part (never the oracle). */
  public setCheckExpectation(
    partId: string,
    patch: Partial<ChallengeValidator>,
  ): void {
    if (!this.canSolve()) return;
    const parts = this.manifest()?.parts ?? [];
    if (
      !parts.some(
        (part) => part.id === partId && part.answerKind === 'check-definition',
      )
    )
      return;
    this.checkExpectations.update((current) => ({
      ...current,
      [partId]: {
        ...(current[partId] ?? emptyExpectation(partId)),
        ...patch,
        id: (current[partId] ?? emptyExpectation(partId)).id,
      },
    }));
  }

  /** Confirms loss of edits through the page before restoring pristine state. */
  public async resetWithConfirmation(): Promise<boolean> {
    const host = this.#host;
    if (host === undefined) return false;
    const confirmed = await host.confirmReset();
    return this.reset(confirmed);
  }

  public async reset(confirmed: boolean): Promise<boolean> {
    if (!confirmed) return false;
    if (this.phase() !== 'ready' || this.#state === undefined) return false;
    ++this.#generation;
    this.#abortLoad();
    this.#service?.cancel();
    this.#exploration?.dispose();
    this.#exploration = undefined;
    this.#explorationOpened = false;
    this.running.set(false);
    this.#host?.setRunning(false);
    this.#host?.setRunError(undefined);
    this.#host?.clearResult();
    this.#timer = undefined;
    this.#stopTicker();
    this.#editorSql = '';
    const prior = this.#attempt;
    const pins = this.#pins;
    const lease = this.#lease;
    if (prior !== undefined && pins !== undefined && lease !== undefined) {
      // A Reset is a retry of the previous attempt; keep its history and mark
      // one retry without discarding a completion it already earned. The store
      // merges this update into its own retained history; the lease fences a
      // cached page.
      const written = this.#attemptStore.update(
        this.identity(),
        pins,
        lease,
        {
          ...prior,
          retries: prior.retries + 1,
          updatedAt: Date.now(),
        },
      );
      if (written.applied) {
        if (written.lease !== undefined) this.#lease = written.lease;
        if (written.state !== undefined) this.#state = written.state;
      } else {
        this.#adoptStoredAttempt(pins);
      }
    }
    this.#addAttempt('');
    this.submission.set(undefined);
    this.structuredSelections.set({});
    this.checkQuerySelections.set({});
    this.checkExpectations.set({});
    this.notice.set(
      'Reset restored the pinned fixture and starter SQL. Previous completed attempts remain in this tab’s history.',
    );
    this.announcement.set('A new attempt was started.');
    this.#host?.setEditorSql('');
    return true;
  }

  public fixtureLabel(id: string): string {
    return (
      this.manifest()?.fixtureSuite.fixtures.find(
        (fixture) => fixture.id === id,
      )?.label ?? id
    );
  }

  public referenceFor(part: ChallengePart): string | undefined {
    const answer = this.manifest()?.referenceSolutions.find(
      (solution) => solution.partId === part.id,
    )?.answer;
    if (answer === undefined) return undefined;
    if (answer.sql !== undefined) return answer.sql;
    if (answer.structured !== undefined)
      return JSON.stringify(answer.structured.selections, null, 2);
    if (answer.checkDefinition !== undefined)
      return JSON.stringify(
        {
          queryId: answer.checkDefinition.queryId,
          expectation: answer.checkDefinition.expectation,
        },
        null,
        2,
      );
    return undefined;
  }

  #runOnExploration(sql: string, generation: number): void {
    const exploration = this.#exploration;
    const host = this.#host;
    if (exploration === undefined || host === undefined) return;
    this.running.set(true);
    host.setRunning(true);
    host.setRunError(undefined);
    this.#pause('query');
    void exploration
      .run(sql)
      .then((result) => {
        if (generation !== this.#generation) return;
        const bundle = this.#bundle;
        const fixture = bundle?.manifest.fixtureSuite.fixtures[0];
        if (bundle === undefined || fixture === undefined) return;
        host.showResult(
          challengeResultAsFederated(result, {
            challengeId: bundle.manifest.challengeId,
            revision: bundle.manifest.revision,
            fixtureId: fixture.id,
            fixtureLabel: fixture.label,
            fixtureSha256: fixture.sha256,
            observedAt: new Date().toISOString(),
          }),
        );
      })
      .catch((error: unknown) => {
        if (generation !== this.#generation) return;
        this.#failExploration(error, false);
      })
      .finally(() => {
        if (generation !== this.#generation) return;
        this.running.set(false);
        host.setRunning(false);
        this.#endQuery();
      });
  }

  #failExploration(error: unknown, opening: boolean): void {
    this.running.set(false);
    this.#host?.setRunning(false);
    this.#endQuery();
    const code = error instanceof ChallengeRuntimeError ? error.code : '';
    const disposedByLimit =
      code === 'deadline' ||
      code === 'disposed' ||
      code === 'cancelled' ||
      code === 'worker' ||
      code === 'memory';
    if (opening || disposedByLimit) {
      this.#exploration?.dispose();
      this.#exploration = undefined;
      this.#explorationOpened = false;
      if (!opening || disposedByLimit) {
        this.notice.set(
          'The exploration copy was disposed after cancellation or a limit. Your edits are kept; Reset restores a pristine fixture before running again.',
        );
      }
    }
    this.#host?.setRunError(
      error instanceof Error
        ? error.message
        : 'The challenge exploration failed.',
    );
  }

  #answers(
    manifest: ChallengeManifest,
    drafts: ReadonlyMap<string, string> = this.#sqlDraftByPart,
  ): readonly ChallengePartAnswer[] {
    const checkQueries: Record<string, string> = {
      ...this.checkQuerySelections(),
    };
    if (this.#trainingAuthoredCheck) {
      // The declared saved-query id is the Check's honest binding. In a `/2`
      // training challenge its saved body is never the executable answer, so
      // the binding is fixed to the first declared id when the learner has not
      // chosen one. The SQL still comes only from this part's editor draft.
      for (const part of manifest.parts) {
        if (part.answerKind !== 'check-definition') continue;
        if ((checkQueries[part.id] ?? '') !== '') continue;
        const declared = part.checkDefinition?.queryIds[0];
        if (declared !== undefined) checkQueries[part.id] = declared;
      }
    }
    return challengePartAnswers(
      manifest,
      Object.fromEntries(drafts),
      this.structuredSelections(),
      checkQueries,
      this.checkExpectations(),
    );
  }

  async #resolveCheckQuery(
    queryId: string,
    signal: AbortSignal | undefined,
    partId: string | undefined,
  ): Promise<string | undefined> {
    if (this.#trainingAuthoredCheck) {
      // A `/2` training Check grades the learner's disposable editor draft for
      // exactly this part. No saved query is read and no other part's text can
      // stand in. An empty draft resolves to no SQL, which never passes.
      if (partId === undefined) return undefined;
      if (signal?.aborted) return undefined;
      return this.#submissionDrafts?.get(partId);
    }
    const ref = this.#projectRef;
    const pin = this.pin();
    if (ref === undefined || pin === undefined || queryId === '') return undefined;
    if (signal?.aborted) return undefined;
    let pinnedProjectId: string;
    try {
      pinnedProjectId = challengeGithubSource(ref, pin.commit).pinnedProjectId;
    } catch {
      return undefined;
    }
    try {
      const query = await firstValueFrom(
        this.#github
          .getQuery(pinnedProjectId, queryId)
          .pipe(
            takeUntil(
              fromEvent(signal ?? new AbortController().signal, 'abort'),
            ),
          ),
      );
      if (signal?.aborted) return undefined;
      return querySql(query);
    } catch {
      return undefined;
    }
  }

  #parse(): ParsedChallengeRoute {
    const route = this.#route;
    if (route === undefined) return { active: false };
    const snapshot = route.snapshot;
    return parseChallengeRoute(
      snapshot.data,
      snapshot.paramMap,
      snapshot.queryParamMap,
    );
  }

  /**
   * Publishes exactly the native attempt this page restored or created. This is
   * the only source of an attempt identity for an external waiter; it is called
   * from the real attempt owner path, never from a URL, a rendering effect or a
   * caller-supplied value.
   */
  #publishAttemptContext(): void {
    const host = this.#host;
    if (host?.onAttemptContext === undefined) return;
    const manifest = this.manifest();
    const pin = this.pin();
    const attempt = this.#attempt;
    if (
      manifest === undefined ||
      pin === undefined ||
      attempt === undefined ||
      this.phase() !== 'ready' ||
      this.#bundle === undefined
    ) {
      host.onAttemptContext(undefined);
      return;
    }
    host.onAttemptContext({
      challengeId: manifest.challengeId,
      revision: manifest.revision,
      commit: pin.commit,
      attemptId: attempt.attemptId,
      nextSubmissionGeneration: this.#submissionGeneration + 1,
      definitionDigest: this.#bundle.definitionDigest,
    });
  }

  /**
   * Reports one settled native submission. `complete` is the execution owner's
   * whole-attempt verdict; assistance is orthogonal. No structural guess is
   * reported when no result exists (a thrown grading failure leaves the attempt
   * incomplete and publishes nothing).
   */
  #publishValidation(
    result: ChallengeSubmissionResult,
    submissionGeneration: number,
    submittedAttemptId: string,
  ): void {
    const host = this.#host;
    if (host?.onValidatedAttempt === undefined) return;
    const manifest = this.manifest();
    const pin = this.pin();
    const attempt = this.#attempt;
    if (
      manifest === undefined ||
      pin === undefined ||
      attempt === undefined ||
      attempt.attemptId !== submittedAttemptId ||
      this.#bundle === undefined ||
      this.#bundle.definitionDigest !== result.definitionDigest
    ) {
      return;
    }
    const deadline = result.errors.some(
      (error) => error.code === 'submission_deadline',
    );
    const outcome: ChallengeNativeValidation['outcome'] = result.cancelled
      ? 'cancelled'
      : deadline
        ? 'timed-out'
        : result.complete
          ? 'passed'
          : result.errors.length > 0
            ? 'error'
            : 'failed';
    host.onValidatedAttempt({
      challengeId: manifest.challengeId,
      revision: manifest.revision,
      commit: pin.commit,
      attemptId: attempt.attemptId,
      submissionGeneration,
      definitionDigest: this.#bundle.definitionDigest,
      outcome,
      complete: outcome === 'passed' && result.complete,
      assisted: this.hintsRevealed() > 0 || this.revealed(),
    });
    // A failed attempt may be corrected and submitted again. Republishing the
    // attempt context advances the next generation an external waiter binds, so
    // the next genuine submit can match without weakening stale-reply fencing.
    this.#publishAttemptContext();
  }

  #setTrainingAuthoredCheck(value: boolean): void {
    this.#trainingAuthoredCheck = value;
    this.trainingAuthoredCheck.set(value);
  }

  #setPin(pin: ChallengeRoutePin): void {
    this.pin.set(pin);
    this.#lastPinKey = `${pin.challengeId}@${String(pin.revision)}@${pin.commit}`;
    this.routePath.set(
      challengeGuidedRouteSuffix(pin.challengeId, pin.revision),
    );
    this.editorId.set(
      `challenge/${pin.challengeId}/v/${String(pin.revision)}/${pin.commit}`,
    );
    this.#installEditorIfMissing();
  }

  #installEditorIfMissing(): void {
    if (!this.active() || this.#host === undefined || !this.pin()) return;
    // The page installs the editor state before ordinary query subscriptions,
    // using its own QueryEditorStateService; this method only re-installs after
    // an Ionic leave, an identity clear or a part switch.
    this.#host.setEditorSql(this.#editorSql);
  }

  #restoreAttempt(bundle: OpenedChallengeBundle): void {
    const identity = this.identity();
    const pins: ChallengeAttemptPins = {
      projectId: this.#projectRef?.projectId ?? '',
      projectPin: { kind: 'git-commit', commit: this.pin()?.commit ?? '' },
      challengeId: bundle.manifest.challengeId,
      revision: bundle.manifest.revision,
      definitionDigest: bundle.definitionDigest,
    };
    this.#pins = pins;
    const read = this.#attemptStore.open(identity, pins);
    this.storageWarning.set(read.warning);
    this.#lease = read.lease;
    let state = read.state;
    if (state === undefined) {
      state = {
        version: 1,
        identity,
        pins,
        activeAttemptId: '',
        attempts: [],
      };
    }
    this.#state = state;
    this.attemptsHistory.set(state.attempts);
    const active = state.attempts.find(
      (attempt) => attempt.attemptId === state?.activeAttemptId,
    );
    if (active === undefined) {
      this.#addAttempt('');
      return;
    }
    this.#attempt = active;
    this.#applyAttempt(active);
    this.#persistAttempt();
  }

  #addAttempt(editorSql: string): void {
    const state = this.#state;
    const pins = this.#pins;
    if (state === undefined || pins === undefined) return;
    const now = Date.now();
    const off = this.manifest()?.timing === 'off';
    const attempt: ChallengeAttemptRecord = {
      attemptId: newAttemptId(),
      ...(off ? { mode: 'untimed' as const } : {}),
      started: off,
      timingResumed: false,
      editorSql,
      hintsRevealed: 0,
      revealed: false,
      retries: 0,
      completed: false,
      createdAt: now,
      updatedAt: now,
    };
    this.#state = {
      ...state,
      activeAttemptId: attempt.attemptId,
      attempts: [attempt, ...state.attempts],
    };
    let lease = this.#lease;
    if (lease === undefined) {
      const reopened = this.#attemptStore.open(this.identity(), pins);
      this.#lease = reopened.lease;
      lease = reopened.lease;
      this.storageWarning.set(reopened.warning);
      if (reopened.state !== undefined) {
        this.#state = reopened.state;
        this.attemptsHistory.set(reopened.state.attempts);
      }
    }
    let written = this.#attemptStore.startAttempt(
      this.identity(),
      pins,
      lease,
      attempt,
    );
    // A pending lease is revocable even for a key that retained nothing: an
    // unrelated clear, authority purge, eviction or competing first write
    // advances the store's shared structural epoch. Ask for a fresh lease and
    // start this draft again from the CURRENT history; never resurrect state
    // the store no longer owns, and never drop a draft the learner still sees.
    for (
      let retry = 0;
      !written.applied && retry < MAX_ATTEMPT_START_RETRIES;
      retry += 1
    ) {
      const reopened = this.#attemptStore.open(this.identity(), pins);
      this.#lease = reopened.lease;
      this.storageWarning.set(reopened.warning);
      if (reopened.state !== undefined) {
        // Another cached page created or changed this attempt first. Never
        // overwrite its retained history with this page's stale copy.
        this.#adoptStoredAttempt(pins);
        return;
      }
      // The store owns no retained attempt for this key, so the draft starts
      // fresh in the current epoch.
      this.#state = {
        version: 1,
        identity: this.identity(),
        pins,
        activeAttemptId: attempt.attemptId,
        attempts: [attempt],
      };
      written = this.#attemptStore.startAttempt(
        this.identity(),
        pins,
        reopened.lease,
        attempt,
      );
    }
    if (!written.applied) {
      this.#adoptStoredAttempt(pins);
      return;
    }
    if (written.lease !== undefined) this.#lease = written.lease;
    if (written.state !== undefined) {
      this.#state = written.state;
      this.#attempt =
        written.state.attempts.find(
          (item) => item.attemptId === attempt.attemptId,
        ) ?? attempt;
    } else {
      this.#attempt = attempt;
    }
    this.storageWarning.set(written.warning);
    if (written.evictionNotice !== undefined)
      this.evictionNotice.set(written.evictionNotice);
    this.#applyAttempt(this.#attempt);
  }

  #applyAttempt(attempt: ChallengeAttemptRecord): void {
    this.mode.set(attempt.mode);
    this.started.set(attempt.started);
    this.hintsRevealed.set(attempt.hintsRevealed);
    this.revealed.set(attempt.revealed);
    this.retries.set(attempt.retries);
    this.completed.set(attempt.completed);
    this.#publishAttemptContext();
    this.attemptsHistory.set(this.#state?.attempts ?? []);
    this.submission.set(undefined);
    this.structuredSelections.set({});
    this.checkQuerySelections.set({});
    this.checkExpectations.set({});
    this.#stopTicker();
    this.#timer = undefined;
    this.paused.set(false);
    this.pauseReasons.set([]);
    this.elapsedMillis.set(0);
    this.frozenSolveMillis.set(undefined);
    this.#initSqlDrafts(
      attempt,
      this.manifest()?.parts.filter(
        (part) =>
          part.answerKind === 'sql' ||
          (this.#trainingAuthoredCheck &&
            part.answerKind === 'check-definition'),
      ) ?? [],
    );
    if (attempt.completed) {
      // A completed result never restarts its clock, not even after a reload.
      // Its solve duration is in-memory only in this release, so an unknown
      // duration stays absent rather than inventing time.
      const frozen = this.#solveMillis.get(attempt.attemptId);
      this.frozenSolveMillis.set(frozen);
      this.elapsedMillis.set(frozen ?? 0);
      this.timingResumed.set(false);
      return;
    }
    if (attempt.mode === 'timed' && attempt.started) {
      this.#timer = new ChallengeTimer();
      this.#timer.start();
      this.timingResumed.set(true);
      this.#syncTimer();
      this.#startTicker();
    } else {
      this.timingResumed.set(false);
    }
  }

  #initSqlDrafts(
    attempt: ChallengeAttemptRecord,
    sqlParts: readonly ChallengePart[],
  ): void {
    const known = new Set(sqlParts.map((part) => part.id));
    const drafts = new Map<string, string>();
    if (attempt.sqlDrafts === undefined) {
      // A legacy record had one editor text for the first SQL part only. A
      // Check-definition part is never an SQL answer, so it cannot inherit that
      // text even when it is declared first.
      const firstSql = sqlParts.find((part) => part.answerKind === 'sql')?.id;
      if (firstSql !== undefined) drafts.set(firstSql, attempt.editorSql);
    } else {
      for (const [partId, text] of Object.entries(attempt.sqlDrafts)) {
        // A part no longer declared is ignored rather than shown under another
        // part: an unknown persisted id must never become some part's SQL.
        if (known.has(partId) && typeof text === 'string') {
          drafts.set(partId, text);
        }
      }
    }
    const firstSql = sqlParts.find((part) => part.answerKind === 'sql')?.id;
    const requested = attempt.activeSqlPartId;
    const selected =
      requested !== undefined && drafts.has(requested)
        ? requested
        : attempt.sqlDrafts === undefined && firstSql !== undefined
          ? firstSql
          : sqlParts[0]?.id;
    this.#sqlDraftByPart = drafts;
    this.selectedSqlPartId.set(selected);
    this.sqlDrafts.set(Object.fromEntries(drafts));
    this.#editorSql = selected === undefined ? '' : (drafts.get(selected) ?? '');
  }

  #persistAttempt(expectedAttemptId?: string): boolean {
    const state = this.#state;
    const pins = this.#pins;
    const attempt = this.#attempt;
    if (state === undefined || pins === undefined || attempt === undefined)
      return false;
    if (
      expectedAttemptId !== undefined &&
      attempt.attemptId !== expectedAttemptId
    ) {
      // A grading result may only ever be recorded under the exact attempt
      // that ran. The page adopted another store-owned attempt meanwhile, so
      // refuse before building or writing anything and show the store's one.
      this.#adoptStoredAttempt(pins);
      return false;
    }
    const updated: ChallengeAttemptRecord = {
      ...attempt,
      ...(this.mode() === undefined ? {} : { mode: this.mode() }),
      started: this.started(),
      timingResumed: this.timingResumed(),
      editorSql: this.#editorSql,
      // Only bounded editor text keyed by a declared part id, plus the part the
      // shared editor is showing. Results, answers and evidence are never here.
      sqlDrafts: Object.fromEntries(this.#sqlDraftByPart),
      ...(this.selectedSqlPartId() === undefined
        ? {}
        : { activeSqlPartId: this.selectedSqlPartId() }),
      hintsRevealed: this.hintsRevealed(),
      revealed: this.revealed(),
      retries: this.retries(),
      completed: this.completed(),
      updatedAt: Date.now(),
    };
    this.#attempt = updated;
    const lease = this.#lease;
    if (lease === undefined) {
      this.#adoptStoredAttempt(pins);
      return false;
    }
    const written = this.#attemptStore.update(
      this.identity(),
      pins,
      lease,
      updated,
    );
    if (!written.applied) {
      // A dead or superseded lease must not remove or rewrite what another
      // page retained. Adopt the store-owned history instead.
      this.#adoptStoredAttempt(pins);
      return false;
    }
    if (written.lease !== undefined) this.#lease = written.lease;
    if (written.state !== undefined) {
      this.#state = written.state;
      this.attemptsHistory.set(written.state.attempts);
      this.#attempt =
        written.state.attempts.find(
          (item) => item.attemptId === updated.attemptId,
        ) ?? this.#attempt;
    } else {
      this.#state = {
        ...state,
        attempts: state.attempts.map((item) =>
          item.attemptId === updated.attemptId ? updated : item,
        ),
      };
      this.attemptsHistory.set(this.#state.attempts);
    }
    this.storageWarning.set(written.warning);
    // An eviction notice describes attempts already removed from this tab. A
    // later successful write (an edit, a reset) does not un-evict them, so the
    // notice survives until the challenge context changes (project, challenge
    // address or identity/credential authority) or the page reloads.
    if (written.evictionNotice !== undefined)
      this.evictionNotice.set(written.evictionNotice);
    // The published attempt must still be the one this write recorded. A store
    // write that applied for a different native attempt is never this result's.
    return this.#attempt?.attemptId === updated.attemptId;
  }

  /**
   * Takes the store-owned state after a stale write. The page never imports its
   * own cached array back into storage; a fresh open is the only authority.
   */
  #adoptStoredAttempt(pins: ChallengeAttemptPins): void {
    const read = this.#attemptStore.open(this.identity(), pins);
    this.#lease = read.lease;
    this.storageWarning.set(read.warning);
    const state = read.state;
    if (state === undefined) {
      this.#state = undefined;
      this.#attempt = undefined;
      this.attemptsHistory.set([]);
      return;
    }
    this.#state = state;
    this.attemptsHistory.set(state.attempts);
    const active = state.attempts.find(
      (attempt) => attempt.attemptId === state.activeAttemptId,
    );
    if (active !== undefined) {
      this.#attempt = active;
      this.#applyAttempt(active);
    }
  }

  /** Called by the page's editor change handler. */
  public updateEditorSql(sql: string): void {
    if (!this.active() || this.#attempt === undefined) return;
    if (this.completed()) return;
    this.#editorSql = sql;
    const selected = this.selectedSqlPartId();
    if (selected !== undefined) this.#sqlDraftByPart.set(selected, sql);
    this.sqlDrafts.set(Object.fromEntries(this.#sqlDraftByPart));
    this.#attempt = { ...this.#attempt, editorSql: sql };
    this.#persistAttempt();
  }

  public reinstallEditor(): void {
    this.#installEditorIfMissing();
  }

  #startTicker(): void {
    this.#stopTicker();
    if (typeof setInterval !== 'function') return;
    this.#ticker = setInterval(() => this.#syncTimer(), 250);
  }

  #stopTicker(): void {
    if (this.#ticker !== undefined) {
      clearInterval(this.#ticker);
      this.#ticker = undefined;
    }
  }

  #syncTimer(): void {
    const snapshot: ChallengeTimerSnapshot | undefined = this.#timer?.snapshot();
    if (snapshot === undefined) return;
    this.elapsedMillis.set(snapshot.activeMillis);
    this.paused.set(snapshot.state === 'paused');
    this.pauseReasons.set(snapshot.pauseReasons);
  }

  #pause(reason: ChallengePauseReason): void {
    if (this.mode() !== 'timed' || !this.started()) return;
    try {
      this.#timer?.pause(reason);
      this.#syncTimer();
    } catch {
      // A pause outside a running state changes nothing.
    }
  }

  #resume(reason: ChallengePauseReason): void {
    if (this.mode() !== 'timed' || !this.started()) return;
    try {
      this.#timer?.resume(reason);
      this.#syncTimer();
    } catch {
      // A resume outside a paused/running state changes nothing.
    }
  }

  #endQuery(): void {
    this.#resume('query');
  }

  /** Freezes a successful timed result exactly once; later edits/reset never mutate it. */
  #freezeCompletedTimer(): void {
    const attemptId = this.#attempt?.attemptId;
    if (this.#timer !== undefined) {
      try {
        const frozen = this.#timer.finish();
        this.elapsedMillis.set(frozen.activeMillis);
        this.frozenSolveMillis.set(frozen.activeMillis);
        if (attemptId !== undefined)
          this.#solveMillis.set(attemptId, frozen.activeMillis);
      } catch {
        // An already-ready timer has no solve time to freeze.
      }
    }
    this.#stopTicker();
    this.#timer = undefined;
    this.paused.set(false);
    this.pauseReasons.set([]);
  }

  /** Clears every visible attempt/solving signal without touching the route pin. */
  #clearAttemptSurface(): void {
    this.#stopTicker();
    this.#timer = undefined;
    this.mode.set(undefined);
    this.started.set(false);
    this.timingResumed.set(false);
    this.paused.set(false);
    this.pauseReasons.set([]);
    this.elapsedMillis.set(0);
    this.hintsRevealed.set(0);
    this.revealed.set(false);
    this.retries.set(0);
    this.completed.set(false);
    this.attemptsHistory.set([]);
    this.submission.set(undefined);
    this.structuredSelections.set({});
    this.checkQuerySelections.set({});
    this.checkExpectations.set({});
    this.sqlDrafts.set({});
    this.selectedSqlPartId.set(undefined);
    this.announcement.set(undefined);
    this.#sqlDraftByPart = new Map();
    this.#submissionDrafts = undefined;
    this.#setTrainingAuthoredCheck(false);
    this.#editorSql = '';
    this.#host?.onAttemptContext?.(undefined);
  }

  /** Removes every trace of the old challenge identity after an invalid address. */
  #clearRouteIdentity(): void {
    this.#host?.relinquishEditor();
    this.pin.set(undefined);
    this.#lastPinKey = '';
    this.routePath.set('');
    this.editorId.set('');
  }

  #abortLoad(): void {
    this.#loadController?.abort();
    this.#loadController = undefined;
  }

  #invalidatePrivateWork(): void {
    ++this.#generation;
    // A genuine context/authority invalidation makes any in-flight open belong
    // to a different admitted context, so a later ensureOpen must not join it.
    ++this.#contextEpoch;
    this.#submissionDrafts = undefined;
    this.#setTrainingAuthoredCheck(false);
    this.#abortLoad();
    this.#service?.cancel();
    this.#service = undefined;
    this.#exploration?.dispose();
    this.#exploration = undefined;
    this.#explorationOpened = false;
    this.running.set(false);
    this.submitting.set(false);
    this.#stopTicker();
    this.#timer = undefined;
  }

  #invalidateOpened(): void {
    this.#invalidatePrivateWork();
    this.#bundle = undefined;
    this.#state = undefined;
    this.#lease = undefined;
    this.#attempt = undefined;
    this.#pins = undefined;
    this.#editorSql = '';
    this.#sqlDraftByPart = new Map();
    this.#submissionDrafts = undefined;
    this.sqlDrafts.set({});
    this.selectedSqlPartId.set(undefined);
    this.#setTrainingAuthoredCheck(false);
    this.manifest.set(undefined);
    this.definitionDigest.set(undefined);
    this.submission.set(undefined);
    this.phase.set('idle');
    this.notice.set(undefined);
    // An eviction notice describes attempts removed from the history that was
    // open here. This method is the context-change teardown (project, challenge
    // address, identity or same-uid credential authority), so a fresh context's
    // history must not inherit the previous context's notice. It is deliberately
    // not cleared by a surface-only suspension or by an ordinary edit/Reset.
    this.evictionNotice.set(undefined);
    this.#host?.setRunError(undefined);
    this.#host?.clearResult();
    this.#host?.setRunning(false);
    this.#host?.setEditorSql('');
    this.#host?.onAttemptContext?.(undefined);
  }
}

function querySql(query: IGithubWireQueryItem): string | undefined {
  if (query.type !== 'SQL' || typeof query.text !== 'string') return undefined;
  return query.text;
}

/** An immutable copy of the caller's project ref for one load. */
function snapshotProjectRef(ref: IProjectRef): IProjectRef {
  return {
    storeId: ref.storeId,
    projectId: ref.projectId,
    ...(ref.spaceID === undefined ? {} : { spaceID: ref.spaceID }),
    ...(ref.projectApi === undefined ? {} : { projectApi: ref.projectApi }),
    ...(ref.branch === undefined ? {} : { branch: ref.branch }),
  };
}

function recoverableMessage(error: unknown): string {
  if (
    error instanceof ChallengeGuidedAssetError ||
    error instanceof GithubBinaryAssetError
  )
    return error.message;
  if (error instanceof Error) return error.message;
  return 'The pinned challenge could not be opened.';
}

function newAttemptId(): string {
  try {
    return globalThis.crypto?.randomUUID?.() ?? fallbackId();
  } catch {
    return fallbackId();
  }
}

function fallbackId(): string {
  return `attempt-${String(Date.now())}-${String(Math.floor(Math.random() * 1e9))}`;
}

export { CHALLENGE_ATTEMPT_MEMORY_WARNING };
