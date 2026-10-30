import { describe, expect, it } from 'vitest';
import {
  CHALLENGE_PAUSE_REASONS,
  ChallengeTimer,
  ChallengeTimerError,
  type ChallengePauseReason,
  type ChallengeTimerSnapshot,
  type ChallengeTimerState,
} from './challenge-timer';

/**
 * Deterministic vectors ported from
 * `datatug-core/pkg/challengetimer/timer_test.go` (4cf05dc), plus the
 * browser-specific reload/resume behaviours the coordinator relies on.
 */

class FakeClock {
  public now = 0;
  public calls = 0;
  public read = (): number => {
    this.calls += 1;
    return this.now;
  };
  public set(millis: number): void {
    this.now = millis;
  }
}

function newTimer(): { timer: ChallengeTimer; clock: FakeClock } {
  const clock = new FakeClock();
  return { timer: new ChallengeTimer(clock.read), clock };
}

function snapshot(timer: ChallengeTimer): ChallengeTimerSnapshot {
  return timer.snapshot();
}

function errorCode(call: () => unknown): string | undefined {
  try {
    call();
    return undefined;
  } catch (error) {
    return error instanceof ChallengeTimerError ? error.code : 'other';
  }
}

describe('ChallengeTimer (Core challenge timer port)', () => {
  it('runs the lifecycle without reading the clock while ready', () => {
    const { timer, clock } = newTimer();
    clock.set(10 * 3_600_000);
    expect(snapshot(timer)).toEqual({ state: 'ready', activeMillis: 0, hints: 0, retries: 0, assisted: false, pauseReasons: [] });
    expect(clock.calls).toBe(0);
    timer.start();
    clock.set(10 * 3_600_000 + 1_250);
    expect(snapshot(timer)).toEqual({ state: 'running', activeMillis: 1_250, hints: 0, retries: 0, assisted: false, pauseReasons: [] });
    clock.set(10 * 3_600_000 + 2_000);
    expect(timer.finish()).toEqual({ state: 'finished', activeMillis: 2_000, hints: 0, retries: 0, assisted: false, pauseReasons: [] });
    clock.set(20 * 3_600_000);
    expect(snapshot(timer)).toEqual({ state: 'finished', activeMillis: 2_000, hints: 0, retries: 0, assisted: false, pauseReasons: [] });
    const before = clock.calls;
    expect(timer.finish()).toEqual({ state: 'finished', activeMillis: 2_000, hints: 0, retries: 0, assisted: false, pauseReasons: [] });
    expect(clock.calls).toBe(before);
  });

  it.each<ChallengeTimerState>(['ready', 'running', 'paused', 'finished'])(
    'invalid operations in %s do not mutate state or read the clock',
    (state) => {
      const { timer, clock } = newTimer();
      if (state !== 'ready') {
        timer.start();
        timer.hint();
        timer.retry();
      }
      if (state === 'paused' || state === 'finished') {
        clock.set(1_000);
        timer.pause('manual');
      }
      if (state === 'finished') timer.finish();
      const before = snapshot(timer);
      const calls = clock.calls;
      clock.set(24 * 3_600_000);
      expect(errorCode(() => timer.pause('invalid' as ChallengePauseReason))).toBe('invalid-reason');
      expect(errorCode(() => timer.pause('' as ChallengePauseReason))).toBe('invalid-reason');
      expect(errorCode(() => timer.resume('invalid' as ChallengePauseReason))).toBe('invalid-reason');
      expect(errorCode(() => timer.resume('' as ChallengePauseReason))).toBe('invalid-reason');
      if (state !== 'ready') expect(errorCode(() => timer.start())).toBe('invalid-state');
      if (state === 'ready' || state === 'finished') {
        expect(errorCode(() => timer.pause('query'))).toBe('invalid-state');
        expect(errorCode(() => timer.resume('playback'))).toBe('invalid-state');
        expect(errorCode(() => timer.hint())).toBe('invalid-state');
        expect(errorCode(() => timer.retry())).toBe('invalid-state');
      }
      if (state === 'ready') {
        expect(errorCode(() => timer.finish())).toBe('invalid-state');
        expect(snapshot(timer)).toEqual(before);
      }
      expect(clock.calls).toBe(calls);
      clock.set(1_000);
      // A running timer keeps its last observation at the previous instant.
      if (state === 'running') clock.set(0);
      expect(snapshot(timer)).toEqual(before);
    },
  );

  it('treats overlapping pauses as a set and advances the high-water clock while paused', () => {
    const { timer, clock } = newTimer();
    timer.start();
    clock.set(1_000);
    timer.resume('manual'); // Absent while running.
    timer.pause('manual');
    clock.set(2_000);
    timer.pause('hidden');
    timer.pause('manual'); // Already set, not reference-counted.
    clock.set(3_000);
    timer.resume('manual');
    timer.resume('manual');
    // The paused snapshot advances `last` to 3_000 but charges nothing.
    expect(snapshot(timer)).toEqual({ state: 'paused', activeMillis: 1_000, hints: 0, retries: 0, assisted: false, pauseReasons: ['hidden'] });
    clock.set(4_000);
    timer.resume('hidden');
    clock.set(5_000);
    expect(snapshot(timer)).toEqual({ state: 'running', activeMillis: 2_000, hints: 0, retries: 0, assisted: false, pauseReasons: [] });
  });

  it('excludes query and playback pauses from charged time', () => {
    const { timer, clock } = newTimer();
    timer.start();
    clock.set(1_000);
    timer.pause('query');
    clock.set(3_000);
    timer.pause('playback');
    clock.set(5_000);
    timer.resume('query');
    expect(snapshot(timer)).toEqual({ state: 'paused', activeMillis: 1_000, hints: 0, retries: 0, assisted: false, pauseReasons: ['playback'] });
    clock.set(7_000);
    timer.resume('playback');
    clock.set(8_000);
    expect(timer.finish()).toEqual({ state: 'finished', activeMillis: 2_000, hints: 0, retries: 0, assisted: false, pauseReasons: [] });
  });

  it('counts hints and retries while paused and finishes frozen', () => {
    const { timer, clock } = newTimer();
    timer.start();
    clock.set(1_000);
    timer.retry();
    expect(snapshot(timer)).toEqual({ state: 'running', activeMillis: 1_000, hints: 0, retries: 1, assisted: false, pauseReasons: [] });
    clock.set(2_000);
    timer.hint();
    timer.pause('query');
    clock.set(10_000);
    timer.hint();
    timer.retry();
    expect(timer.finish()).toEqual({ state: 'finished', activeMillis: 2_000, hints: 2, retries: 2, assisted: true, pauseReasons: [] });
    clock.set(100_000);
    expect(timer.finish()).toEqual({ state: 'finished', activeMillis: 2_000, hints: 2, retries: 2, assisted: true, pauseReasons: [] });
  });

  it.each<ChallengeTimerState>(['ready', 'running', 'paused', 'finished'])('resets from %s to a fresh epoch', (state) => {
    const { timer, clock } = newTimer();
    clock.set(10 * 3_600_000);
    if (state !== 'ready') {
      timer.start();
      clock.set(11 * 3_600_000);
      timer.hint();
      timer.retry();
    }
    if (state === 'paused' || state === 'finished') timer.pause('hidden');
    if (state === 'finished') timer.finish();
    timer.reset();
    expect(snapshot(timer)).toEqual({ state: 'ready', activeMillis: 0, hints: 0, retries: 0, assisted: false, pauseReasons: [] });
    clock.set(-1_000);
    timer.start();
    clock.set(0);
    expect(snapshot(timer)).toEqual({ state: 'running', activeMillis: 1_000, hints: 0, retries: 0, assisted: false, pauseReasons: [] });
  });

  it('never loses elapsed time on a backwards clock', () => {
    const { timer, clock } = newTimer();
    clock.set(100);
    timer.start();
    clock.set(200);
    expect(snapshot(timer)).toEqual({ state: 'running', activeMillis: 100, hints: 0, retries: 0, assisted: false, pauseReasons: [] });
    clock.set(150);
    timer.pause('manual');
    clock.set(180);
    timer.resume('manual');
    clock.set(230);
    expect(snapshot(timer)).toEqual({ state: 'running', activeMillis: 130, hints: 0, retries: 0, assisted: false, pauseReasons: [] });
    clock.set(240);
    timer.pause('query');
    clock.set(300);
    expect(snapshot(timer)).toEqual({ state: 'paused', activeMillis: 140, hints: 0, retries: 0, assisted: false, pauseReasons: ['query'] });
    clock.set(260);
    timer.resume('query');
    clock.set(320);
    expect(snapshot(timer)).toEqual({ state: 'running', activeMillis: 160, hints: 0, retries: 0, assisted: false, pauseReasons: [] });
    clock.set(250);
    expect(timer.finish()).toMatchObject({ activeMillis: 160, state: 'finished' });
  });

  it('accumulates sub-millisecond intervals before truncating', () => {
    const { timer, clock } = newTimer();
    timer.start();
    clock.set(0.6);
    timer.pause('manual');
    expect(snapshot(timer)).toEqual({ state: 'paused', activeMillis: 0, hints: 0, retries: 0, assisted: false, pauseReasons: ['manual'] });
    clock.set(1_000);
    timer.resume('manual');
    clock.set(1_000.3);
    expect(snapshot(timer)).toEqual({ state: 'running', activeMillis: 0, hints: 0, retries: 0, assisted: false, pauseReasons: [] });
    clock.set(1_000.6);
    timer.pause('hidden');
    clock.set(2_000);
    timer.resume('hidden');
    clock.set(2_000.9);
    expect(timer.finish()).toMatchObject({ activeMillis: 2, state: 'finished' });
  });

  it('returns sorted, independently owned pause reasons', () => {
    const { timer } = newTimer();
    timer.start();
    for (const reason of CHALLENGE_PAUSE_REASONS) timer.pause(reason);
    const want = { state: 'paused', activeMillis: 0, hints: 0, retries: 0, assisted: false, pauseReasons: ['hidden', 'manual', 'playback', 'query'] };
    expect(snapshot(timer)).toEqual(want);
    const old = snapshot(timer) as unknown as { pauseReasons: string[] };
    old.pauseReasons[0] = 'corrupt';
    expect(snapshot(timer)).toEqual(want);
    timer.resume('manual');
    expect(old.pauseReasons).toEqual(['corrupt', 'manual', 'playback', 'query']);
  });

  it('marks an untimed assistance model with hints even though no timer runs', () => {
    // The coordinator keeps untimed assistance outside this timer; this vector
    // documents that a timer's counters are available only after Start.
    const { timer } = newTimer();
    expect(errorCode(() => timer.hint())).toBe('invalid-state');
    expect(errorCode(() => timer.retry())).toBe('invalid-state');
  });
});
