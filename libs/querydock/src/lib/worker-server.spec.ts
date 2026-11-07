import { describe, expect, it, vi } from 'vitest';
import vectors from './fixtures/snapshot-vectors.json';
import { validateSnapshot } from './snapshot-codec';
import {
  serveQueryDockWorker,
  type QueryDockDatabase,
  type QueryDockEngineAdapter,
} from './worker-server';
import type {
  QueryDockWorkerReply,
  QueryDockWorkerRequest,
  QueryDockWorkerScope,
} from './worker-protocol';
const deferred = <T = void>() => {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
};
class Scope implements QueryDockWorkerScope {
  listener: ((event: { data: unknown }) => void) | undefined;
  readonly messages: QueryDockWorkerReply[] = [];
  readonly waiting = new Map<
    string,
    ((reply: QueryDockWorkerReply) => void)[]
  >();
  addEventListener(
    _type: 'message',
    listener: (event: { data: unknown }) => void,
  ): void {
    this.listener = listener;
  }
  postMessage(message: QueryDockWorkerReply): void {
    this.messages.push(message);
    for (const resolve of this.waiting.get(message.op) ?? []) resolve(message);
    this.waiting.delete(message.op);
  }
  send(message: QueryDockWorkerRequest): void {
    this.listener?.({ data: message });
  }
  until(op: QueryDockWorkerReply['op']): Promise<QueryDockWorkerReply> {
    const found = this.messages.find((message) => message.op === op);
    if (found) return Promise.resolve(found);
    return new Promise((resolve) =>
      this.waiting.set(op, [...(this.waiting.get(op) ?? []), resolve]),
    );
  }
}
function setup(overrides: Partial<QueryDockDatabase> = {}) {
  const scope = new Scope();
  const steps: string[] = [];
  const disposed = deferred();
  const db: QueryDockDatabase = {
    applySchema: vi.fn(async () => {
      steps.push('schema');
    }),
    applySeed: vi.fn(async () => {
      steps.push('seed');
    }),
    query: vi.fn(async (_query, sink) => {
      steps.push('query');
      sink.columns([]);
      return { changes: 0 };
    }),
    dispose: vi.fn(() => {
      disposed.resolve();
    }),
    ...overrides,
  };
  const adapter: QueryDockEngineAdapter = {
    engine: 'sqlite',
    engineVersion: '3.54.1',
    createDatabase: vi.fn(async () => db),
    dispose: vi.fn(),
  };
  const factory = vi.fn(async () => adapter);
  serveQueryDockWorker(scope, factory);
  const initialize = async () => {
    scope.send({
      op: 'initialize',
      generation: 1,
      engine: 'sqlite',
      engineVersion: '3.54.1',
    });
    await scope.until('initialized');
  };
  const run = () =>
    scope.send({
      op: 'run',
      generation: 1,
      snapshot: validateSnapshot(vectors[0].snapshot),
    });
  return { scope, db, adapter, factory, steps, disposed, initialize, run };
}
describe('worker server phase/stream boundary (fake adapters)', () => {
  it('reports executing only after schema and seed preparation really finish', async () => {
    const held = deferred(),
      entered = deferred();
    const h = setup({
      applySeed: async () => {
        entered.resolve();
        await held.promise;
      },
    });
    await h.initialize();
    h.run();
    await entered.promise;
    expect(h.scope.messages.some((message) => message.op === 'executing')).toBe(
      false,
    );
    held.resolve();
    await h.scope.until('complete');
    const operations = h.scope.messages.map((message) => message.op);
    expect(operations.indexOf('executing')).toBeGreaterThan(
      operations.indexOf('initialized'),
    );
    expect(operations.indexOf('executing')).toBeLessThan(
      operations.indexOf('columns'),
    );
  });
  it('passes runtime-only explain mode and rejects unknown modes before applying schema or executing queries', async () => {
    const h = setup();
    await h.initialize();
    h.scope.send({
      op: 'run',
      generation: 1,
      mode: 'explain',
      snapshot: validateSnapshot(vectors[0].snapshot),
    });
    await h.scope.until('complete');
    expect(h.db.query).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'explain' }),
      expect.anything(),
    );
    const invalid = setup();
    await invalid.initialize();
    invalid.scope.listener?.({
      data: {
        op: 'run',
        generation: 1,
        mode: 'analyze',
        snapshot: validateSnapshot(vectors[0].snapshot),
      },
    });
    await invalid.scope.until('error');
    expect(invalid.db.query).not.toHaveBeenCalled();
    expect(invalid.db.applySchema).not.toHaveBeenCalled();
  });

  it('opens fresh state, applies schema then seed, and only then executes a separately bound query', async () => {
    const fixture = validateSnapshot(vectors[0].snapshot);
    const snapshot = {
      ...fixture,
      activeQueryId: 'vessels',
      queries: [
        {
          id: 'vessels',
          name: 'x',
          sql: 'SELECT :name, :name',
          parameters: {
            name: { type: 'string' as const, value: "O'Brien; --" },
          },
        },
      ],
    };
    const h = setup();
    await h.initialize();
    h.scope.send({ op: 'run', generation: 1, snapshot });
    await h.scope.until('complete');
    await h.disposed.promise;
    expect(h.steps).toEqual(['schema', 'seed', 'query']);
    expect(h.adapter.createDatabase).toHaveBeenCalledTimes(1);
    expect(h.db.query).toHaveBeenCalledWith(
      { sql: 'SELECT ?1, ?1', names: ['name'], values: ["O'Brien; --"] },
      expect.any(Object),
    );
    expect(h.db.dispose).toHaveBeenCalledTimes(1);
  });
  it.each(['schema', 'seed', 'query'] as const)(
    'reports %s error with only the supplied engine line',
    async (pane) => {
      const method =
        pane === 'schema'
          ? 'applySchema'
          : pane === 'seed'
            ? 'applySeed'
            : 'query';
      const h = setup({
        [method]: async () => {
          throw { message: 'engine says no', line: 4 };
        },
      });
      await h.initialize();
      h.run();
      expect(await h.scope.until('error')).toMatchObject({
        error: { pane, message: 'engine says no', line: 4 },
      });
      await h.disposed.promise;
      if (pane === 'schema') expect(h.db.applySeed).not.toHaveBeenCalled();
      if (pane !== 'query') expect(h.db.query).not.toHaveBeenCalled();
    },
  );
  it('does not invent a line when the engine supplies none', async () => {
    const h = setup({
      applySchema: async () => {
        throw new Error('schema failed');
      },
    });
    await h.initialize();
    h.run();
    const reply = await h.scope.until('error');
    expect(reply).toEqual({
      op: 'error',
      generation: 1,
      error: { pane: 'schema', message: 'schema failed' },
    });
  });
  it('enforces parameter preflight again inside the worker before creating a database', async () => {
    const h = setup();
    await h.initialize();
    const fixture = validateSnapshot(vectors[0].snapshot);
    h.scope.send({
      op: 'run',
      generation: 1,
      snapshot: {
        ...fixture,
        activeQueryId: 'vessels',
        queries: [
          { id: 'vessels', name: 'x', sql: 'SELECT :missing', parameters: {} },
        ],
      },
    });
    expect(await h.scope.until('error')).toMatchObject({
      error: { pane: 'parameters' },
    });
    expect(h.adapter.createDatabase).not.toHaveBeenCalled();
  });
  it('bounds outgoing stream rows and columns before posting messages', async () => {
    let stoppedAt = -1;
    const h = setup({
      query: async (_query, sink) => {
        sink.columns(
          Array.from({ length: 101 }, (_, i) => ({
            name: String(i),
            type: 'integer',
          })),
        );
        for (let i = 0; i < 1002; i++)
          if (!sink.row(Array(101).fill(i))) {
            stoppedAt = i;
            break;
          }
        return { changes: 0 };
      },
    });
    await h.initialize();
    h.run();
    expect(await h.scope.until('complete')).toMatchObject({ truncated: true });
    expect(stoppedAt).toBe(1000);
    const columns = h.scope.messages.find(
      (message) => message.op === 'columns',
    );
    expect(columns?.op === 'columns' && columns.columns.length).toBe(100);
    const rows = h.scope.messages.filter((message) => message.op === 'rows');
    expect(rows).toHaveLength(1000);
    expect(
      rows.every(
        (message) => message.op === 'rows' && message.rows[0].length === 100,
      ),
    ).toBe(true);
  });
  it('never posts an oversized serialized cell', async () => {
    const h = setup({
      query: async (_query, sink) => {
        sink.columns([{ name: 'x', type: 'text' }]);
        expect(sink.row(['é'.repeat(1024 * 1024)])).toBe(false);
        return { changes: 0 };
      },
    });
    await h.initialize();
    h.run();
    expect(await h.scope.until('complete')).toMatchObject({ truncated: true });
    expect(h.scope.messages.some((message) => message.op === 'rows')).toBe(
      false,
    );
  });
  it('cancellation while applying schema suppresses seed, query and late replies', async () => {
    const entered = deferred();
    const blocked = deferred();
    const h = setup({
      applySchema: async () => {
        entered.resolve();
        await blocked.promise;
      },
    });
    await h.initialize();
    h.run();
    await entered.promise;
    h.scope.send({ op: 'cancel', generation: 1 });
    blocked.resolve();
    await h.disposed.promise;
    expect(h.db.applySeed).not.toHaveBeenCalled();
    expect(h.db.query).not.toHaveBeenCalled();
    expect(h.scope.messages.map((message) => message.op)).toEqual([
      'initialized',
    ]);
  });
  it('disposes an engine that finishes initializing after cancellation', async () => {
    const scope = new Scope();
    const ready = deferred<QueryDockEngineAdapter>();
    const disposed = deferred();
    const dispose = vi.fn(() => {
      disposed.resolve();
    });
    serveQueryDockWorker(scope, () => ready.promise);
    scope.send({
      op: 'initialize',
      generation: 1,
      engine: 'sqlite',
      engineVersion: '3.54.1',
    });
    scope.send({ op: 'cancel', generation: 1 });
    ready.resolve({
      engine: 'sqlite',
      engineVersion: '3.54.1',
      createDatabase: async () => {
        throw new Error('must not run');
      },
      dispose,
    });
    await disposed.promise;
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(scope.messages).toEqual([]);
  });
  it('rejects engine/version mismatches and non-run operations without executing', async () => {
    const h = setup();
    await h.initialize();
    h.scope.send({
      op: 'run',
      generation: 1,
      snapshot: {
        ...validateSnapshot(vectors[0].snapshot),
        engine: 'postgres',
      },
    });
    expect(await h.scope.until('error')).toMatchObject({
      error: { pane: 'engine' },
    });
    expect(h.adapter.createDatabase).not.toHaveBeenCalled();
  });
  it('ignores stale generations and rejects duplicate initialization', async () => {
    const h = setup();
    await h.initialize();
    h.scope.send({ op: 'cancel', generation: 2 });
    h.scope.send({
      op: 'initialize',
      generation: 1,
      engine: 'sqlite',
      engineVersion: '3.54.1',
    });
    expect(await h.scope.until('error')).toMatchObject({
      error: { pane: 'engine' },
    });
    expect(h.factory).toHaveBeenCalledTimes(1);
  });
  it('supplies empty metadata for mutation statements that produce no columns', async () => {
    const h = setup({ query: async () => ({ changes: 3 }) });
    await h.initialize();
    h.run();
    expect(await h.scope.until('complete')).toMatchObject({ changes: 3 });
    expect(h.scope.messages).toContainEqual({
      op: 'columns',
      generation: 1,
      columns: [],
    });
  });
  it('protocol failure during an awaited phase is terminal and suppresses the resumed pipeline', async () => {
    const entered = deferred();
    const blocked = deferred();
    const h = setup({
      applySchema: async () => {
        entered.resolve();
        await blocked.promise;
      },
    });
    await h.initialize();
    h.run();
    await entered.promise;
    h.run();
    await h.scope.until('error');
    blocked.resolve();
    await h.disposed.promise;
    expect(h.db.applySeed).not.toHaveBeenCalled();
    expect(h.db.query).not.toHaveBeenCalled();
    expect(
      h.scope.messages.filter((message) => message.op === 'error'),
    ).toHaveLength(1);
    expect(h.scope.messages.some((message) => message.op === 'complete')).toBe(
      false,
    );
  });
  it('cleanup failure cannot publish a second terminal reply after completion', async () => {
    const disposed = deferred();
    const h = setup({
      dispose: async () => {
        disposed.resolve();
        throw new Error('cleanup');
      },
    });
    await h.initialize();
    h.run();
    await h.scope.until('complete');
    await disposed.promise;
    h.run();
    await Promise.resolve();
    expect(
      h.scope.messages.filter((message) => message.op === 'complete'),
    ).toHaveLength(1);
    expect(h.scope.messages.some((message) => message.op === 'error')).toBe(
      false,
    );
  });
});
