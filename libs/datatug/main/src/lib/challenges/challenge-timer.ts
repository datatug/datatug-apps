/**
 * Browser port of the selected Sol Go timer semantics
 * (`datatug-core/pkg/challengetimer/timer.go` at 4cf05dc).
 *
 * The port is pure TypeScript: it reads only an injected monotonic clock, owns
 * no worker, storage, DOM or browser dependency, and is safe to drive from
 * deterministic tests. Timing is self-reported by the browser; it is never a
 * server-authoritative score.
 *
 * Semantics kept verbatim:
 * - a ready timer has never read the clock;
 * - time is charged only while `running`, never while paused;
 * - a snapshot taken after Start observes the clock and advances the high-water
 *   mark, including while paused (a paused snapshot still moves `last`);
 * - `Pause` adds a reason, `Resume` removes it; overlapping reasons are a set,
 *   not reference-counted, and the timer stays paused until the set is empty;
 * - a backwards clock never reduces elapsed time (the high-water mark wins);
 * - sub-millisecond intervals accumulate before truncation to whole millis;
 * - `Finish` while paused charges nothing further, clears reasons and a second
 *   `Finish` returns the same frozen snapshot without reading the clock;
 * - `Reset` returns to ready and clears the epoch and every counter.
 */

export const CHALLENGE_PAUSE_REASONS = Object.freeze([
  'manual',
  'hidden',
  'query',
  'playback',
] as const);

export type ChallengePauseReason = (typeof CHALLENGE_PAUSE_REASONS)[number];

export type ChallengeTimerState = 'ready' | 'running' | 'paused' | 'finished';

export interface ChallengeTimerSnapshot {
  readonly state: ChallengeTimerState;
  readonly activeMillis: number;
  readonly hints: number;
  readonly retries: number;
  readonly assisted: boolean;
  readonly pauseReasons: readonly ChallengePauseReason[];
}

export class ChallengeTimerError extends Error {
  public constructor(
    public readonly code: 'invalid-state' | 'invalid-reason',
    message: string,
  ) {
    super(message);
    this.name = 'ChallengeTimerError';
  }
}

const NANOS_PER_MILLI = 1_000_000;

export class ChallengeTimer {
  readonly #now: () => number;
  #state: ChallengeTimerState = 'ready';
  #last = 0;
  #elapsedNanos = 0;
  #reasons = new Set<ChallengePauseReason>();
  #hints = 0;
  #retries = 0;

  /** `now` answers milliseconds (monotonic). Defaults to the browser's monotonic clock. */
  public constructor(now: () => number = defaultNow) {
    this.#now = now;
  }

  public start(): void {
    if (this.#state !== 'ready') {
      throw new ChallengeTimerError(
        'invalid-state',
        'A timer can be started only once, from ready.',
      );
    }
    this.#last = this.#now();
    this.#state = 'running';
  }

  public pause(reason: ChallengePauseReason): void {
    this.#assertReason(reason);
    this.#assertStarted();
    this.#observe();
    this.#reasons.add(reason);
    this.#state = 'paused';
  }

  public resume(reason: ChallengePauseReason): void {
    this.#assertReason(reason);
    this.#assertStarted();
    this.#observe();
    this.#reasons.delete(reason);
    if (this.#reasons.size === 0) this.#state = 'running';
  }

  /** Records assistance without a time penalty. Works while paused, too. */
  public hint(): void {
    this.#assertStarted();
    this.#observe();
    this.#hints += 1;
  }

  /** Records a retry without a time penalty. Works while paused, too. */
  public retry(): void {
    this.#assertStarted();
    this.#observe();
    this.#retries += 1;
  }

  public snapshot(): ChallengeTimerSnapshot {
    if (this.#isStarted()) this.#observe();
    return this.#snapshot();
  }

  /** Freezes the result. From ready it throws without reading the clock or mutating state. */
  public finish(): ChallengeTimerSnapshot {
    if (this.#state === 'ready') {
      throw new ChallengeTimerError(
        'invalid-state',
        'A ready timer has nothing to finish.',
      );
    }
    if (this.#state !== 'finished') {
      this.#observe();
      this.#state = 'finished';
      this.#reasons.clear();
    }
    return this.#snapshot();
  }

  public reset(): void {
    this.#state = 'ready';
    this.#last = 0;
    this.#elapsedNanos = 0;
    this.#reasons.clear();
    this.#hints = 0;
    this.#retries = 0;
  }

  #isStarted(): boolean {
    return this.#state === 'running' || this.#state === 'paused';
  }

  #assertStarted(): void {
    if (!this.#isStarted()) {
      throw new ChallengeTimerError(
        'invalid-state',
        'The timer is not running.',
      );
    }
  }

  #assertReason(reason: string): asserts reason is ChallengePauseReason {
    if (!(CHALLENGE_PAUSE_REASONS as readonly string[]).includes(reason)) {
      throw new ChallengeTimerError(
        'invalid-reason',
        `Unknown pause reason "${reason}".`,
      );
    }
  }

  /** Charges only a running interval and always advances the high-water mark. */
  #observe(): void {
    const read = this.#now();
    const now = read < this.#last ? this.#last : read;
    if (this.#state === 'running') {
      this.#elapsedNanos += (now - this.#last) * NANOS_PER_MILLI;
    }
    this.#last = now;
  }

  #snapshot(): ChallengeTimerSnapshot {
    return {
      state: this.#state,
      activeMillis: Math.trunc(this.#elapsedNanos / NANOS_PER_MILLI),
      hints: this.#hints,
      retries: this.#retries,
      assisted: this.#hints > 0,
      pauseReasons: [...this.#reasons].sort(),
    };
  }
}

function defaultNow(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
