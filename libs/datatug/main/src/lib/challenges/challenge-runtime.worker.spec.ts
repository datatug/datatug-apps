import type { Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { CHALLENGE_LIMITS } from './challenge-limits';
import { loadChallengeSqliteModule } from './challenge-sqlite-engine';
import { serveChallengeWorker, type ChallengeWorkerScope } from './challenge-runtime.worker';

interface WorkerMessageEvent {
  readonly data: unknown;
}

class TestWorkerScope implements ChallengeWorkerScope {
  #listener: ((event: WorkerMessageEvent) => void) | undefined;
  #queued: unknown[] = [];
  #waiters: ((message: unknown) => void)[] = [];

  public addEventListener(_type: 'message', listener: (event: WorkerMessageEvent) => void): void {
    this.#listener = listener;
  }

  public postMessage(message: unknown): void {
    const waiter = this.#waiters.shift();
    if (waiter) waiter(message);
    else this.#queued.push(message);
  }

  public send(message: unknown): void {
    this.#listener?.({ data: message });
  }

  public next(): Promise<unknown> {
    const queued = this.#queued.shift();
    if (queued !== undefined) return Promise.resolve(queued);
    return new Promise((resolve) => this.#waiters.push(resolve));
  }
}

describe('challenge runtime worker shell', () => {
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

  it('runs open, write, read, reset and close against real SQLite and echoes the generation', async () => {
    const scope = new TestWorkerScope();
    serveChallengeWorker({ scope });
    const fixture = makeFixture(
      'CREATE TABLE customers (id INTEGER PRIMARY KEY); INSERT INTO customers VALUES (1), (2);',
    );

    scope.send({ generation: 11, op: 'open', allowedOperation: 'write', fixture });
    const opened = await scope.next() as { generation: number; ok: boolean; result: { databases: unknown; memoryBytes: number; sqliteVersion: string } };
    expect(opened).toMatchObject({
      generation: 11,
      ok: true,
      result: { databases: [{ name: 'main', file: '' }], sqliteVersion: '3.54.1' },
    });
    expect(opened.result.memoryBytes).toBeLessThanOrEqual(CHALLENGE_LIMITS.wasmMemoryBytes);

    scope.send({ generation: 12, op: 'exec', sql: 'DELETE FROM customers WHERE id = 1' });
    await expect(scope.next()).resolves.toMatchObject({ generation: 12, ok: true, result: { changes: 1, rows: [] } });

    scope.send({ generation: 13, op: 'exec', sql: 'SELECT id FROM customers ORDER BY id' });
    await expect(scope.next()).resolves.toMatchObject({ generation: 13, ok: true, result: { rows: [[2n]] } });

    scope.send({ generation: 14, op: 'reset', allowedOperation: 'write', fixture });
    await expect(scope.next()).resolves.toMatchObject({ generation: 14, ok: true, result: { databases: [{ name: 'main', file: '' }] } });
    scope.send({ generation: 15, op: 'exec', sql: 'SELECT count(*) FROM customers' });
    await expect(scope.next()).resolves.toMatchObject({ generation: 15, ok: true, result: { rows: [[2n]] } });

    scope.send({ generation: 16, op: 'close' });
    await expect(scope.next()).resolves.toMatchObject({ generation: 16, ok: true });
    scope.send({ generation: 17, op: 'exec', sql: 'SELECT 1' });
    await expect(scope.next()).resolves.toMatchObject({ generation: 17, ok: false, error: { code: 'not_open' } });
  });

  it('reports bounds, forbidden SQL and memory violations from the capped engine', async () => {
    const scope = new TestWorkerScope();
    serveChallengeWorker({ scope });

    scope.send({ generation: 1, op: 'exec', sql: 'SELECT 1' });
    await expect(scope.next()).resolves.toMatchObject({ ok: false, error: { code: 'not_open' } });

    scope.send({ generation: 2, op: 'open', allowedOperation: 'write', fixture: makeFixture('CREATE TABLE t (id INTEGER); INSERT INTO t VALUES (1);') });
    await expect(scope.next()).resolves.toMatchObject({ ok: true });

    scope.send({ generation: 3, op: 'exec', sql: 'SELECT 1; SELECT 2' });
    await expect(scope.next()).resolves.toMatchObject({ ok: false, error: { code: 'sql_multiple' } });

    scope.send({ generation: 4, op: 'exec', sql: "ATTACH DATABASE ':memory:' AS other" });
    await expect(scope.next()).resolves.toMatchObject({ ok: false, error: { code: 'sql_forbidden' } });

    scope.send({ generation: 5, op: 'exec', sql: 'SELECT length(randomblob(140 * 1024 * 1024))' });
    const exhausted = await scope.next() as { ok: boolean; error: { code: string }; memoryBytes: number };
    expect(exhausted.ok).toBe(false);
    expect(exhausted.error.code).toBe('memory');
    expect(exhausted.memoryBytes).toBeLessThanOrEqual(CHALLENGE_LIMITS.wasmMemoryBytes);
  });

  it('ignores malformed requests and keeps serving the generation that follows', async () => {
    const scope = new TestWorkerScope();
    serveChallengeWorker({ scope });

    scope.send({ op: 'open' });
    scope.send('not a request');

    scope.send({ generation: 21, op: 'open', allowedOperation: 'read', fixture: new Uint8Array() });
    await expect(scope.next()).resolves.toMatchObject({ generation: 21, ok: true, result: { sqliteVersion: '3.54.1' } });
  });

  it('starts the server from the dedicated worker entry without starting it on server import', async () => {
    const listeners: ((event: WorkerMessageEvent) => void)[] = [];
    const posted: unknown[] = [];
    // Importing the server module above did not register a global listener; the
    // entry does exactly one registration.
    vi.stubGlobal('addEventListener', (type: string, listener: (event: WorkerMessageEvent) => void): void => {
      if (type === 'message') listeners.push(listener);
    });
    vi.stubGlobal('postMessage', (message: unknown): void => {
      posted.push(message);
    });
    try {
      await import('./challenge-runtime.worker-entry');
      expect(listeners).toHaveLength(1);

      listeners[0]({ data: { generation: 31, op: 'open', allowedOperation: 'read', fixture: new Uint8Array() } });
      await vi.waitFor(() => expect(posted).toHaveLength(1));
      expect(posted[0]).toMatchObject({ generation: 31, ok: true, result: { sqliteVersion: '3.54.1' } });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
