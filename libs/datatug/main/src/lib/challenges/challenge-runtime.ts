import { CHALLENGE_LIMITS } from './challenge-limits';
import type { ChallengeAllowedOperation } from './challenge-contract';
import {
  ChallengeRuntimeError,
  challengeErrorFromInfo,
  challengeErrorInfo,
  type ChallengeErrorCode,
  type ChallengeErrorInfo,
} from './challenge-errors';
import { snapshotChallengeFixture, type ChallengeFixturePin } from './challenge-fixture-pin';
import type { ChallengeEngineDiagnostics, ChallengeQueryResult } from './challenge-sqlite-engine';
import type { ChallengeWorkerReply, ChallengeWorkerRequest } from './challenge-runtime-protocol';

export interface ChallengeWorkerMessageEvent {
  readonly data: unknown;
}

/** The only worker surface the runtime needs; tests can provide a deterministic double. */
export interface ChallengeWorkerLike {
  onmessage: ((event: ChallengeWorkerMessageEvent) => void) | null;
  onerror: ((event: unknown) => void) | null;
  postMessage(message: unknown): void;
  terminate(): void;
}

export type ChallengeWorkerFactory = () => ChallengeWorkerLike;

export interface ChallengeRuntimeOptions {
  readonly createWorker?: ChallengeWorkerFactory;
}

type ChallengeWorkerCommand =
  | {
      readonly op: 'open';
      readonly allowedOperation: ChallengeAllowedOperation;
      readonly fixture: Uint8Array;
    }
  | { readonly op: 'exec'; readonly sql: string }
  | {
      readonly op: 'reset';
      readonly allowedOperation: ChallengeAllowedOperation;
      readonly fixture: Uint8Array;
    }
  | { readonly op: 'close' };

let generationCounter = 0;

/** Monotonic per tab; a reply carrying any other generation is ignored. */
export function nextChallengeGeneration(): number {
  generationCounter += 1;
  return generationCounter;
}

export function validateChallengeSql(sql: string): void {
  if (typeof sql !== 'string' || !sql.trim())
    throw new ChallengeRuntimeError('sql_error', 'Enter a SQL statement.');
  if (new TextEncoder().encode(sql).byteLength > CHALLENGE_LIMITS.sqlBytes)
    throw new ChallengeRuntimeError('sql_bytes', 'The SQL exceeds the 64 KiB challenge limit.');
}

interface PendingRequest {
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

function isChallengeWorkerReply(value: unknown): value is ChallengeWorkerReply {
  if (typeof value !== 'object' || value === null) return false;
  const reply = value as { readonly generation?: unknown; readonly ok?: unknown };
  return typeof reply.generation === 'number' && typeof reply.ok === 'boolean';
}

/**
 * One worker and one mutable database. Termination is the only way to stop a
 * synchronous WASM loop, so a deadline, cancel or error detaches the handlers
 * and terminates the worker; the generation makes any later message inert.
 */
class ChallengeWorkerSession {
  public readonly generation: number;
  readonly #worker: ChallengeWorkerLike;
  #pending: PendingRequest | undefined;
  #disposed = false;

  public constructor(factory: ChallengeWorkerFactory, generation: number = nextChallengeGeneration()) {
    this.generation = generation;
    this.#worker = factory();
    this.#worker.onmessage = (event): void => { this.#receive(event.data); };
    this.#worker.onerror = (): void => { this.#fail('worker', 'The challenge worker failed.'); };
  }

  public get disposed(): boolean {
    return this.#disposed;
  }

  public request<T>(
    command: ChallengeWorkerCommand,
    timeoutMs: number,
    timeoutCode: Extract<ChallengeErrorCode, 'deadline' | 'submission_deadline'>,
  ): Promise<T> {
    if (this.#disposed)
      return Promise.reject(new ChallengeRuntimeError('disposed', 'The challenge attempt is no longer available.'));
    if (this.#pending !== undefined)
      return Promise.reject(new ChallengeRuntimeError('busy', 'The challenge runtime is still finishing the previous request.'));
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#fail(
          timeoutCode,
          timeoutCode === 'deadline'
            ? 'The fixture exceeded the 10 second challenge limit.'
            : 'The submission exceeded the 60 second challenge limit.',
        );
      }, timeoutMs);
      this.#pending = { resolve: resolve as (value: unknown) => void, reject, timer };
      try {
        this.#worker.postMessage({ ...command, generation: this.generation } as ChallengeWorkerRequest);
      } catch (error) {
        this.#fail('worker', error instanceof Error ? error.message : 'The challenge worker could not receive the request.');
      }
    });
  }

  public cancel(): void {
    this.#fail('cancelled', 'The challenge attempt was cancelled.');
  }

  public dispose(): void {
    this.#fail('disposed', 'The challenge attempt is no longer available.');
  }

  #receive(data: unknown): void {
    if (this.#disposed || !isChallengeWorkerReply(data)) return;
    if (data.generation !== this.generation) return;
    const pending = this.#pending;
    if (pending === undefined) return;
    this.#pending = undefined;
    clearTimeout(pending.timer);
    if (data.ok) {
      pending.resolve(data.result);
      return;
    }
    pending.reject(challengeErrorFromInfo(data.error ?? {
      code: 'engine',
      message: 'The challenge worker returned no result.',
      recoverable: true,
    }));
  }

  #fail(code: ChallengeErrorCode, message: string): void {
    if (this.#disposed) return;
    this.#disposed = true;
    const pending = this.#pending;
    this.#pending = undefined;
    this.#worker.onmessage = null;
    this.#worker.onerror = null;
    this.#worker.terminate();
    if (pending !== undefined) {
      clearTimeout(pending.timer);
      pending.reject(new ChallengeRuntimeError(code, message));
    }
  }
}

export class ChallengeExploration {
  readonly #createWorker: ChallengeWorkerFactory;
  readonly #allowedOperation: ChallengeAllowedOperation;
  #session: ChallengeWorkerSession | undefined;
  #generation: number;
  #opened = false;
  #disposed = false;
  #epoch = 0;

  public constructor(
    createWorker: ChallengeWorkerFactory,
    allowedOperation: ChallengeAllowedOperation = 'read',
  ) {
    this.#createWorker = createWorker;
    this.#allowedOperation = allowedOperation;
    this.#generation = nextChallengeGeneration();
  }

  public get generation(): number {
    return this.#generation;
  }

  public async open(fixture: Uint8Array, pin?: ChallengeFixturePin): Promise<ChallengeEngineDiagnostics> {
    this.#assertUsable();
    const epoch = ++this.#epoch;
    const pending = snapshotChallengeFixture(fixture, pin);
    const snapshot = pending instanceof Uint8Array ? pending : await pending;
    this.#assertEpoch(epoch);
    const session = this.#ensureSession();
    this.#opened = false;
    const result = await this.#request<ChallengeEngineDiagnostics>(session, {
      op: 'open',
      allowedOperation: this.#allowedOperation,
      fixture: snapshot,
    });
    this.#assertEpoch(epoch);
    this.#opened = true;
    return result;
  }

  public async run(sql: string): Promise<ChallengeQueryResult> {
    this.#assertUsable();
    if (!this.#opened) throw new ChallengeRuntimeError('not_open', 'Open a challenge fixture before running SQL.');
    validateChallengeSql(sql);
    return this.#request<ChallengeQueryResult>(this.#ensureSession(), { op: 'exec', sql });
  }

  /**
   * Restores the pinned fixture by disposing the whole worker and starting a new
   * one. No mutable state survives a reset, and a reply from the old generation
   * can never reach the new database.
   */
  public async reset(fixture: Uint8Array, pin?: ChallengeFixturePin): Promise<ChallengeEngineDiagnostics> {
    this.#assertUsable();
    const epoch = ++this.#epoch;
    const pending = snapshotChallengeFixture(fixture, pin);
    const snapshot = pending instanceof Uint8Array ? pending : await pending;
    this.#assertEpoch(epoch);
    this.#session?.dispose();
    this.#session = undefined;
    this.#opened = false;
    this.#generation = nextChallengeGeneration();
    const session = this.#ensureSession();
    const result = await this.#request<ChallengeEngineDiagnostics>(session, {
      op: 'open',
      allowedOperation: this.#allowedOperation,
      fixture: snapshot,
    });
    this.#assertEpoch(epoch);
    this.#opened = true;
    return result;
  }

  public cancel(): void {
    this.#epoch += 1;
    this.#disposed = true;
    this.#opened = false;
    this.#session?.cancel();
    this.#session = undefined;
  }

  public dispose(): void {
    this.#epoch += 1;
    this.#disposed = true;
    this.#opened = false;
    this.#session?.dispose();
    this.#session = undefined;
  }

  async #request<T>(
    session: ChallengeWorkerSession,
    command: ChallengeWorkerCommand,
  ): Promise<T> {
    try {
      return await session.request<T>(command, CHALLENGE_LIMITS.fixtureTimeMs, 'deadline');
    } catch (error) {
      if (error instanceof ChallengeRuntimeError &&
        (error.code === 'deadline' || error.code === 'worker' || error.code === 'memory')) {
        // A worker that hit a limit may still be spinning in WASM; terminate it
        // before dropping the reference so no late reply can reach the next attempt.
        session.dispose();
        if (this.#session === session) this.#session = undefined;
        this.#disposed = true;
        this.#opened = false;
      }
      throw error;
    }
  }

  #ensureSession(): ChallengeWorkerSession {
    this.#assertUsable();
    this.#session ??= new ChallengeWorkerSession(this.#createWorker, this.#generation);
    return this.#session;
  }

  #assertUsable(): void {
    if (this.#disposed) throw new ChallengeRuntimeError('disposed', 'The challenge attempt is no longer available.');
  }

  #assertEpoch(epoch: number): void {
    if (epoch !== this.#epoch)
      throw new ChallengeRuntimeError(this.#disposed ? 'disposed' : 'cancelled', 'The challenge attempt changed while opening its fixture.');
  }
}

export interface ChallengeGradeStep {
  readonly sql: string;
}

export interface ChallengeGradeCase {
  readonly id: string;
  readonly fixture: Uint8Array;
  readonly pin?: ChallengeFixturePin;
  readonly steps: readonly ChallengeGradeStep[];
}

export interface ChallengeGradeStepResult {
  readonly sql: string;
  readonly ok: boolean;
  readonly result?: ChallengeQueryResult;
  readonly error?: ChallengeErrorInfo;
}

export interface ChallengeGradeCaseResult {
  readonly id: string;
  readonly ok: boolean;
  readonly steps: readonly ChallengeGradeStepResult[];
  readonly error?: ChallengeErrorInfo;
  readonly durationMs: number;
}

export interface ChallengeGradeRunResult {
  readonly ok: boolean;
  readonly cases: readonly ChallengeGradeCaseResult[];
  readonly error?: ChallengeErrorInfo;
  readonly durationMs: number;
}

export interface ChallengeGradeRunOptions {
  /**
   * Absolute epoch-ms deadline shared with query resolution and every case. A
   * caller may only shorten the approved 60-second submission budget: a later
   * finite deadline is clamped and a non-finite one is refused.
   */
  readonly deadline?: number;
}

/**
 * Grades a submission by giving every case its own worker and fresh fixture
 * copy, enforcing 10 seconds per fixture and one shared 60 second submission
 * budget. Disposing a case never touches exploration or another case.
 */
export class ChallengeGradeRunner {
  readonly #createWorker: ChallengeWorkerFactory;
  readonly #allowedOperation: ChallengeAllowedOperation;
  readonly #sessions = new Set<ChallengeWorkerSession>();
  #cancelled = false;

  public constructor(
    createWorker: ChallengeWorkerFactory,
    allowedOperation: ChallengeAllowedOperation = 'read',
  ) {
    this.#createWorker = createWorker;
    this.#allowedOperation = allowedOperation;
  }

  public async grade(
    cases: readonly ChallengeGradeCase[],
    options: ChallengeGradeRunOptions = {},
  ): Promise<ChallengeGradeRunResult> {
    const started = Date.now();
    const totalDeadline = this.#submissionDeadline(options.deadline, started);
    const results: ChallengeGradeCaseResult[] = [];
    let runError: ChallengeErrorInfo | undefined;
    for (let index = 0; index < cases.length; index += 1) {
      if (this.#cancelled) {
        runError = challengeErrorInfo(new ChallengeRuntimeError('cancelled', 'The submission was cancelled.'));
        this.#markRemaining(cases, index, results, 'cancelled');
        break;
      }
      if (Date.now() >= totalDeadline) {
        runError = challengeErrorInfo(new ChallengeRuntimeError('submission_deadline', 'The submission exceeded the 60 second challenge limit.'));
        this.#markRemaining(cases, index, results, 'submission_deadline');
        break;
      }
      const result = await this.#gradeCase(cases[index], totalDeadline);
      results.push(result);
      if (result.error?.code === 'submission_deadline' || result.error?.code === 'cancelled') {
        runError = result.error;
        this.#markRemaining(cases, index + 1, results, result.error.code);
        break;
      }
    }
    return {
      ok: runError === undefined && results.every((entry) => entry.ok),
      cases: results,
      error: runError,
      durationMs: Date.now() - started,
    };
  }

  public cancel(): void {
    this.#cancelled = true;
    for (const session of this.#sessions) session.cancel();
    this.#sessions.clear();
  }

  /**
   * A caller may only shorten the approved submission budget. A later finite
   * deadline is clamped to `started + 60s`, and a non-finite deadline is
   * refused before any worker starts.
   */
  #submissionDeadline(
    requested: number | undefined,
    started: number,
  ): number {
    const approved = started + CHALLENGE_LIMITS.submissionTimeMs;
    if (requested === undefined) return approved;
    if (typeof requested !== 'number' || !Number.isFinite(requested)) {
      throw new ChallengeRuntimeError(
        'submission_deadline',
        'The supplied submission deadline must be a finite epoch-millisecond value.',
      );
    }
    return Math.min(requested, approved);
  }

  async #gradeCase(entry: ChallengeGradeCase, totalDeadline: number): Promise<ChallengeGradeCaseResult> {
    if (typeof entry.id !== 'string' || entry.id.length === 0)
      throw new ChallengeRuntimeError('engine', 'Every grading case needs a non-empty id.');
    const started = Date.now();
    const caseDeadline = Math.min(started + CHALLENGE_LIMITS.fixtureTimeMs, totalDeadline);
    const steps: ChallengeGradeStepResult[] = [];
    let error: ChallengeErrorInfo | undefined;
    let snapshot: Uint8Array;
    try {
      const pendingSnapshot = snapshotChallengeFixture(entry.fixture, entry.pin);
      snapshot = pendingSnapshot instanceof Uint8Array ? pendingSnapshot : await pendingSnapshot;
    } catch (fixtureError) {
      return {
        id: entry.id,
        ok: false,
        steps,
        error: challengeErrorInfo(fixtureError),
        durationMs: Date.now() - started,
      };
    }
    if (this.#cancelled) {
      return {
        id: entry.id,
        ok: false,
        steps,
        error: challengeErrorInfo(new ChallengeRuntimeError('cancelled', 'The submission was cancelled.')),
        durationMs: Date.now() - started,
      };
    }
    const session = new ChallengeWorkerSession(this.#createWorker);
    this.#sessions.add(session);
    try {
      const opened = this.#remaining(caseDeadline, totalDeadline);
      if (opened.remaining <= 0) {
        error = challengeErrorInfo(new ChallengeRuntimeError(opened.code, this.#deadlineMessage(opened.code)));
      } else {
        await session.request(
          {
            op: 'open',
            allowedOperation: this.#allowedOperation,
            fixture: snapshot,
          },
          opened.remaining,
          opened.code,
        );
        for (const step of entry.steps) {
          if (this.#cancelled) {
            error = challengeErrorInfo(new ChallengeRuntimeError('cancelled', 'The submission was cancelled.'));
            break;
          }
          try {
            validateChallengeSql(step.sql);
            const next = this.#remaining(caseDeadline, totalDeadline);
            if (next.remaining <= 0) {
              error = challengeErrorInfo(new ChallengeRuntimeError(next.code, this.#deadlineMessage(next.code)));
              break;
            }
            const result = await session.request<ChallengeQueryResult>({ op: 'exec', sql: step.sql }, next.remaining, next.code);
            steps.push({ sql: step.sql, ok: true, result });
          } catch (stepError) {
            const info = challengeErrorInfo(stepError);
            steps.push({ sql: step.sql, ok: false, error: info });
            error = info;
            break;
          }
        }
      }
    } catch (openError) {
      error = challengeErrorInfo(openError);
    } finally {
      this.#sessions.delete(session);
      session.dispose();
    }
    return {
      id: entry.id,
      ok: error === undefined,
      steps,
      error,
      durationMs: Date.now() - started,
    };
  }

  #remaining(caseDeadline: number, totalDeadline: number): {
    readonly remaining: number;
    readonly code: 'deadline' | 'submission_deadline';
  } {
    const now = Date.now();
    const caseRemaining = caseDeadline - now;
    const totalRemaining = totalDeadline - now;
    return {
      remaining: Math.min(caseRemaining, totalRemaining),
      code: totalRemaining <= caseRemaining ? 'submission_deadline' : 'deadline',
    };
  }

  #deadlineMessage(code: 'deadline' | 'submission_deadline'): string {
    return code === 'deadline'
      ? 'The fixture exceeded the 10 second challenge limit.'
      : 'The submission exceeded the 60 second challenge limit.';
  }

  #markRemaining(
    cases: readonly ChallengeGradeCase[],
    from: number,
    results: ChallengeGradeCaseResult[],
    code: 'cancelled' | 'submission_deadline',
  ): void {
    const message = code === 'cancelled'
      ? 'The submission was cancelled.'
      : this.#deadlineMessage(code);
    const error = challengeErrorInfo(new ChallengeRuntimeError(code, message));
    for (let index = from; index < cases.length; index += 1)
      results.push({ id: cases[index].id, ok: false, steps: [], error, durationMs: 0 });
  }
}

function createBrowserChallengeWorker(): ChallengeWorkerLike {
  return new Worker(new URL('./challenge-runtime.worker-entry.ts', import.meta.url), {
    type: 'module',
    name: 'datatug-challenge-runtime',
  }) as unknown as ChallengeWorkerLike;
}

/** Creates disposable exploration and grading workers for one tab. */
export class ChallengeRuntime {
  readonly #createWorker: ChallengeWorkerFactory;

  public constructor(options: ChallengeRuntimeOptions = {}) {
    this.#createWorker = options.createWorker ?? createBrowserChallengeWorker;
  }

  public createExploration(
    allowedOperation: ChallengeAllowedOperation = 'read',
  ): ChallengeExploration {
    return new ChallengeExploration(this.#createWorker, allowedOperation);
  }

  public createGradeRunner(
    allowedOperation: ChallengeAllowedOperation = 'read',
  ): ChallengeGradeRunner {
    return new ChallengeGradeRunner(this.#createWorker, allowedOperation);
  }
}
