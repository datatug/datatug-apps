import { ChallengeRuntime, type ChallengeWorkerLike } from './challenge-runtime';
import { CHALLENGE_LIMITS } from './challenge-limits';
import { loadChallengeSqliteModule } from './challenge-sqlite-engine';
import {
  DelayedReplyChallengeWorker,
  InProcessChallengeWorker,
  ScriptedChallengeWorker,
} from './challenge-runtime.spec-helper';
import type { Sqlite3Static } from '@sqlite.org/sqlite-wasm';

const OPEN_RESULT = Object.freeze({
  sqliteVersion: '3.54.1',
  memoryBytes: 8 * 1024 * 1024,
  databases: [{ name: 'main', file: '' }],
});

function sha256(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return crypto.subtle.digest('SHA-256', copy.buffer).then((digest) =>
    [...new Uint8Array(digest)].map((part) => part.toString(16).padStart(2, '0')).join(''));
}

describe('challenge runtime', () => {
  let fixtureSqlite: Sqlite3Static;

  beforeAll(async () => {
    fixtureSqlite = (await loadChallengeSqliteModule()).sqlite3;
  });

  const makeFixture = (sql: string): Uint8Array => {
    const db = new fixtureSqlite.oo1.DB(':memory:', 'c');
    try {
      db.exec(sql);
      return fixtureSqlite.capi.sqlite3_js_db_export(db) as Uint8Array;
    } finally {
      db.close();
    }
  };

  const withScriptedWorkers = (): {
    readonly runtime: ChallengeRuntime;
    readonly workers: ScriptedChallengeWorker[];
  } => {
    const workers: ScriptedChallengeWorker[] = [];
    return {
      runtime: new ChallengeRuntime({
        createWorker: (): ChallengeWorkerLike => {
          const worker = new ScriptedChallengeWorker();
          workers.push(worker);
          return worker;
        },
      }),
      workers,
    };
  };

  it('invalidates a cancelled generation, ignores its late reply and lets a new attempt start', async () => {
    const { runtime, workers } = withScriptedWorkers();
    const attempt = runtime.createExploration();
    const generation = attempt.generation;

    const opened = attempt.open(new Uint8Array());
    expect(workers[0].lastRequest()).toMatchObject({ generation, op: 'open' });
    const lateHandler = workers[0].onmessage;
    workers[0].reply({ generation, ok: true, result: OPEN_RESULT });
    await expect(opened).resolves.toEqual(OPEN_RESULT);

    attempt.cancel();
    expect(workers[0].terminated).toBe(true);
    await expect(attempt.run('SELECT 1')).rejects.toMatchObject({ code: 'disposed' });

    expect(() => lateHandler?.({ data: { generation, ok: true, result: { rows: [['late']] } } })).not.toThrow();

    const successor = runtime.createExploration();
    expect(successor.generation).toBeGreaterThan(generation);
    const successorOpen = successor.open(new Uint8Array());
    workers[1].reply({ generation: successor.generation, ok: true, result: OPEN_RESULT });
    await expect(successorOpen).resolves.toEqual(OPEN_RESULT);
  });

  it('disposes the worker at the 10 second per-fixture deadline and starts a fresh attempt', async () => {
    vi.useFakeTimers();
    try {
      const { runtime, workers } = withScriptedWorkers();
      const attempt = runtime.createExploration();
      const opened = attempt.open(new Uint8Array());
      const timedOut = expect(opened).rejects.toMatchObject({ code: 'deadline', recoverable: true });
      await vi.advanceTimersByTimeAsync(0);

      expect(CHALLENGE_LIMITS.fixtureTimeMs).toBe(10_000);
      await vi.advanceTimersByTimeAsync(CHALLENGE_LIMITS.fixtureTimeMs);

      await timedOut;
      expect(workers[0].terminated).toBe(true);
      await expect(attempt.run('SELECT 1')).rejects.toMatchObject({ code: 'disposed' });

      const successor = runtime.createExploration();
      const successorOpen = successor.open(new Uint8Array());
      await vi.advanceTimersByTimeAsync(0);
      workers[1].reply({ generation: successor.generation, ok: true, result: OPEN_RESULT });
      await expect(successorOpen).resolves.toEqual(OPEN_RESULT);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops a submission at 60 seconds across independently disposed fixture workers', async () => {
    vi.useFakeTimers();
    try {
      const workers: DelayedReplyChallengeWorker[] = [];
      const runtime = new ChallengeRuntime({
        createWorker: (): ChallengeWorkerLike => {
          const worker = new DelayedReplyChallengeWorker(4_900);
          workers.push(worker);
          return worker;
        },
      });
      const runner = runtime.createGradeRunner();
      const fixture = makeFixture('CREATE TABLE t (id INTEGER); INSERT INTO t VALUES (1);');
      const cases = Array.from({ length: 7 }, (_, index) => ({
        id: `case-${index + 1}`,
        fixture,
        steps: [{ sql: 'SELECT count(*) FROM t' }],
      }));

      expect(CHALLENGE_LIMITS.submissionTimeMs).toBe(60_000);
      const graded = runner.grade(cases);
      await vi.advanceTimersByTimeAsync(60_000);
      const result = await graded;

      expect(result.ok).toBe(false);
      expect(result.error).toMatchObject({ code: 'submission_deadline', recoverable: true });
      expect(result.cases.filter((entry) => entry.ok)).toHaveLength(6);
      expect(result.cases.at(-1)?.error).toMatchObject({ code: 'submission_deadline' });
      expect(workers).toHaveLength(7);
      expect(workers.every((worker) => worker.terminated)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('clamps a later finite caller deadline to the approved 60 second cap', async () => {
    vi.useFakeTimers();
    try {
      const workers: DelayedReplyChallengeWorker[] = [];
      const runtime = new ChallengeRuntime({
        createWorker: (): ChallengeWorkerLike => {
          const worker = new DelayedReplyChallengeWorker(4_900);
          workers.push(worker);
          return worker;
        },
      });
      const runner = runtime.createGradeRunner();
      const fixture = makeFixture('CREATE TABLE t (id INTEGER); INSERT INTO t VALUES (1);');
      const cases = Array.from({ length: 7 }, (_, index) => ({
        id: `case-${index + 1}`,
        fixture,
        steps: [{ sql: 'SELECT count(*) FROM t' }],
      }));
      const started = Date.now();

      const graded = runner.grade(cases, {
        deadline: started + 10 * CHALLENGE_LIMITS.submissionTimeMs,
      });
      await vi.advanceTimersByTimeAsync(CHALLENGE_LIMITS.submissionTimeMs);
      const result = await graded;

      expect(Date.now()).toBe(started + CHALLENGE_LIMITS.submissionTimeMs);
      expect(result.ok).toBe(false);
      expect(result.error).toMatchObject({ code: 'submission_deadline' });
      expect(result.cases.filter((entry) => entry.ok)).toHaveLength(6);
      expect(result.cases.at(-1)?.error).toMatchObject({ code: 'submission_deadline' });
      expect(workers).toHaveLength(7);
      expect(workers.every((worker) => worker.terminated)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses an invalid (non-finite) caller deadline before starting a worker', async () => {
    const { runtime, workers } = withScriptedWorkers();
    const runner = runtime.createGradeRunner();
    const cases = [{ id: 'case', fixture: new Uint8Array(), steps: [] }];

    await expect(runner.grade(cases, { deadline: Number.POSITIVE_INFINITY }))
      .rejects.toMatchObject({ code: 'submission_deadline', recoverable: true });
    await expect(runner.grade(cases, { deadline: Number.NaN }))
      .rejects.toMatchObject({ code: 'submission_deadline', recoverable: true });
    expect(workers).toHaveLength(0);
  });

  it('honours an earlier caller deadline and ignores a late fixture reply', async () => {
    vi.useFakeTimers();
    try {
      const workers: DelayedReplyChallengeWorker[] = [];
      const runtime = new ChallengeRuntime({
        createWorker: (): ChallengeWorkerLike => {
          const worker = new DelayedReplyChallengeWorker(4_900);
          workers.push(worker);
          return worker;
        },
      });
      const runner = runtime.createGradeRunner();
      const started = Date.now();

      const graded = runner.grade(
        [{ id: 'short-budget', fixture: new Uint8Array(), steps: [{ sql: 'SELECT 1' }] }],
        { deadline: started + 5_000 },
      );
      await vi.advanceTimersByTimeAsync(5_000);
      const result = await graded;

      expect(Date.now()).toBe(started + 5_000);
      expect(result.ok).toBe(false);
      expect(result.error).toMatchObject({ code: 'submission_deadline' });
      expect(result.cases[0]?.steps.at(-1)).toMatchObject({
        ok: false,
        error: { code: 'submission_deadline' },
      });
      expect(workers[0]?.terminated).toBe(true);

      // The worker's own 4.9 second reply arrives after termination; it must not
      // turn the failed step into a completed one.
      await vi.advanceTimersByTimeAsync(20_000);
      expect(result.cases[0]?.steps.at(-1)).toMatchObject({
        ok: false,
        error: { code: 'submission_deadline' },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('uses the approved 60 second budget when no deadline is supplied', async () => {
    vi.useFakeTimers();
    try {
      const workers: DelayedReplyChallengeWorker[] = [];
      const runtime = new ChallengeRuntime({
        createWorker: (): ChallengeWorkerLike => {
          const worker = new DelayedReplyChallengeWorker(4_900);
          workers.push(worker);
          return worker;
        },
      });
      const runner = runtime.createGradeRunner();
      const started = Date.now();

      const graded = runner.grade([
        { id: 'default-budget', fixture: new Uint8Array(), steps: [{ sql: 'SELECT 1' }] },
      ]);
      await vi.advanceTimersByTimeAsync(9_800);
      const result = await graded;

      expect(Date.now()).toBe(started + 9_800);
      expect(result).toMatchObject({ ok: true, durationMs: 9_800 });
      expect(result.cases[0]?.steps).toHaveLength(1);
      expect(workers[0]?.terminated).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('threads the closed read/write capability through exploration, reset and grading', async () => {
    const { runtime, workers } = withScriptedWorkers();
    const read = runtime.createExploration('read');
    const readOpen = read.open(new Uint8Array());
    expect(workers[0].lastRequest()).toMatchObject({
      op: 'open',
      allowedOperation: 'read',
    });
    workers[0].reply({ generation: read.generation, ok: true, result: OPEN_RESULT });
    await readOpen;

    const readReset = read.reset(new Uint8Array());
    const resetWorker = workers.at(-1);
    expect(resetWorker).toBeDefined();
    expect(resetWorker?.lastRequest()).toMatchObject({
      op: 'open',
      allowedOperation: 'read',
    });
    resetWorker?.reply({
      generation: read.generation,
      ok: true,
      result: OPEN_RESULT,
    });
    await readReset;

    const writer = runtime.createExploration('write');
    const writeOpen = writer.open(new Uint8Array());
    const writerWorker = workers.at(-1);
    expect(writerWorker?.lastRequest()).toMatchObject({
      op: 'open',
      allowedOperation: 'write',
    });
    if (writerWorker !== undefined) {
      writerWorker.reply({
        generation: writer.generation,
        ok: true,
        result: OPEN_RESULT,
      });
    }
    await writeOpen;

    const runner = runtime.createGradeRunner('read');
    const graded = runner.grade([
      { id: 'read-case', fixture: new Uint8Array(), steps: [] },
    ]);
    await vi.waitFor(() => expect(workers.length).toBe(4));
    const gradeWorker = workers.at(-1);
    expect(gradeWorker?.lastRequest()).toMatchObject({
      op: 'open',
      allowedOperation: 'read',
    });
    if (gradeWorker !== undefined) {
      gradeWorker.reply({
        generation: gradeWorker.lastRequest().generation,
        ok: true,
        result: OPEN_RESULT,
      });
    }
    await expect(graded).resolves.toMatchObject({ ok: true });
  });

  it('keeps exploration, grading and other tabs on independent database copies', async () => {
    const workers: InProcessChallengeWorker[] = [];
    const runtime = new ChallengeRuntime({
      createWorker: (): ChallengeWorkerLike => {
        const worker = new InProcessChallengeWorker();
        workers.push(worker);
        return worker;
      },
    });
    const fixture = makeFixture(
      'CREATE TABLE customers (id INTEGER PRIMARY KEY); INSERT INTO customers VALUES (1), (2), (3);',
    );
    const firstTab = runtime.createExploration('write');
    const secondTab = runtime.createExploration('write');
    await firstTab.open(fixture);
    await secondTab.open(fixture);
    const firstGeneration = firstTab.generation;

    await expect(firstTab.run('DELETE FROM customers WHERE id = 1')).resolves.toMatchObject({ changes: 1 });
    await expect(secondTab.run('SELECT count(*) FROM customers')).resolves.toMatchObject({ rows: [[3n]] });

    const runner = runtime.createGradeRunner('write');
    const graded = await runner.grade([
      {
        id: 'delete-one',
        fixture,
        steps: [
          { sql: 'DELETE FROM customers WHERE id = 1' },
          { sql: 'SELECT count(*) FROM customers' },
        ],
      },
    ]);
    expect(graded.ok).toBe(true);
    expect(graded.cases[0].steps.map((step) => step.result?.rows)).toEqual([[], [[2n]]]);

    await expect(firstTab.run('SELECT count(*) FROM customers')).resolves.toMatchObject({ rows: [[2n]] });
    await expect(secondTab.run('INSERT INTO customers VALUES (4)')).resolves.toMatchObject({ changes: 1 });
    await firstTab.reset(fixture);

    expect(firstTab.generation).toBeGreaterThan(firstGeneration);
    await expect(firstTab.run('SELECT count(*) FROM customers')).resolves.toMatchObject({ rows: [[3n]] });
    await expect(secondTab.run('SELECT count(*) FROM customers')).resolves.toMatchObject({ rows: [[4n]] });
  });

  it('refuses fixture pins that do not match before starting any worker', async () => {
    const { runtime, workers } = withScriptedWorkers();
    const attempt = runtime.createExploration();
    const fixture = new Uint8Array([1, 2, 3, 4]);
    const correctSha256 = await sha256(fixture);

    await expect(attempt.open(fixture, { sha256: '0'.repeat(64), bytes: fixture.byteLength }))
      .rejects.toMatchObject({ code: 'fixture_hash', recoverable: true });
    await expect(attempt.open(fixture, { sha256: correctSha256, bytes: fixture.byteLength + 1 }))
      .rejects.toMatchObject({ code: 'fixture_bytes', recoverable: true });
    expect(workers).toHaveLength(0);

    const accepted = attempt.open(fixture, { sha256: correctSha256, bytes: fixture.byteLength });
    await vi.waitFor(() => expect(workers).toHaveLength(1));
    expect(workers[0].lastRequest()).toMatchObject({ generation: attempt.generation, op: 'open' });
    workers[0].reply({
      generation: attempt.generation,
      ok: false,
      error: { code: 'not_a_database', message: 'The fixture is not a SQLite database.' },
    });
    await expect(accepted).rejects.toMatchObject({ code: 'not_a_database' });
  });

  it('hashes and executes exactly the snapshot it took when the caller mutates during the hash', async () => {
    const { runtime, workers } = withScriptedWorkers();
    const fixture = makeFixture('CREATE TABLE t (id INTEGER); INSERT INTO t VALUES (1);');
    const pinned = fixture.slice();
    const pin = { sha256: await sha256(pinned), bytes: pinned.byteLength };
    const attempt = runtime.createExploration();

    const opened = attempt.open(fixture, pin);
    // Mutate the caller-owned bytes while SHA-256 is still in flight.
    fixture.fill(0);

    await vi.waitFor(() => expect(workers).toHaveLength(1));
    const request = workers[0].sent[0] as { readonly fixture: Uint8Array };
    expect([...request.fixture]).toEqual([...pinned]);
    workers[0].reply({ generation: attempt.generation, ok: true, result: OPEN_RESULT });
    await expect(opened).resolves.toEqual(OPEN_RESULT);
  });

  it('terminates the worker on a memory failure and allows a fresh attempt', async () => {
    const { runtime, workers } = withScriptedWorkers();
    const attempt = runtime.createExploration();
    const opened = attempt.open(new Uint8Array());
    await vi.waitFor(() => expect(workers).toHaveLength(1));
    workers[0].reply({ generation: attempt.generation, ok: true, result: OPEN_RESULT });
    await opened;

    const failed = attempt.run('SELECT length(randomblob(140 * 1024 * 1024))');
    await vi.waitFor(() => expect(workers[0].lastRequest()).toMatchObject({ op: 'exec' }));
    workers[0].reply({
      generation: attempt.generation,
      ok: false,
      error: { code: 'memory', message: 'The query exceeded the 128 MiB challenge memory limit.', recoverable: true },
    });

    await expect(failed).rejects.toMatchObject({ code: 'memory', recoverable: true });
    expect(workers[0].terminated).toBe(true);
    await expect(attempt.run('SELECT 1')).rejects.toMatchObject({ code: 'disposed' });

    const successor = runtime.createExploration();
    const successorOpen = successor.open(new Uint8Array());
    await vi.waitFor(() => expect(workers).toHaveLength(2));
    expect(workers[1].lastRequest()).toMatchObject({ generation: successor.generation, op: 'open' });
    workers[1].reply({ generation: successor.generation, ok: true, result: OPEN_RESULT });
    await expect(successorOpen).resolves.toEqual(OPEN_RESULT);
  });

  it('checks SQL and fixture bounds on the main thread before posting a request', async () => {
    const { runtime, workers } = withScriptedWorkers();
    const attempt = runtime.createExploration();

    await expect(attempt.open(new Uint8Array(CHALLENGE_LIMITS.fixtureBytes + 1)))
      .rejects.toMatchObject({ code: 'fixture_bytes' });
    expect(workers).toHaveLength(0);

    const opened = attempt.open(new Uint8Array());
    expect(workers[0].lastRequest()).toMatchObject({ op: 'open' });
    workers[0].reply({ generation: attempt.generation, ok: true, result: OPEN_RESULT });
    await opened;

    await expect(attempt.run(`SELECT 1 ${' '.repeat(CHALLENGE_LIMITS.sqlBytes)}`))
      .rejects.toMatchObject({ code: 'sql_bytes' });
    expect(workers[0].sent).toHaveLength(1);
  });
});
