import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import vectors from './fixtures/snapshot-vectors.json';
import { validateSnapshot } from './snapshot-codec';
import { QueryDockWorkerController } from './worker-controller';
import type {
  QueryDockWorkerLike,
  QueryDockWorkerReply,
  QueryDockWorkerRequest,
} from './worker-protocol';
class FakeWorker implements QueryDockWorkerLike {
  onmessage: QueryDockWorkerLike['onmessage'] = null;
  onerror: QueryDockWorkerLike['onerror'] = null;
  onmessageerror: QueryDockWorkerLike['onmessageerror'] = null;
  readonly requests: QueryDockWorkerRequest[] = [];
  terminated = false;
  postMessage(message: QueryDockWorkerRequest): void {
    this.requests.push(message);
  }
  terminate(): void {
    this.terminated = true;
  }
  emit(reply: QueryDockWorkerReply): void {
    this.onmessage?.({ data: reply });
  }
  get generation(): number {
    return this.requests[0].generation;
  }
  ready(): void {
    this.emit({
      op: 'initialized',
      generation: this.generation,
      engine: 'sqlite',
      engineVersion: '3.54.1',
    });
  }
  complete(): void {
    this.emit({ op: 'columns', generation: this.generation, columns: [] });
    this.emit({
      op: 'complete',
      generation: this.generation,
      durationMs: 1,
      changes: 0,
      truncated: false,
    });
  }
}
function setup() {
  const workers: FakeWorker[] = [];
  const controller = new QueryDockWorkerController(() => {
    const worker = new FakeWorker();
    workers.push(worker);
    return worker;
  });
  return {
    controller,
    workers,
    request: () => ({ snapshot: validateSnapshot(vectors[0].snapshot) }),
  };
}
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
describe('dedicated-worker run lifecycle (protocol doubles, not engine acceptance)', () => {
  it('owns the runtime explain mode and rejects unknown caller modes before worker allocation', async () => {
    const { controller, workers, request } = setup();
    await expect(
      controller.run({ ...request(), mode: 'analyze' } as unknown as Parameters<
        typeof controller.run
      >[0]),
    ).rejects.toMatchObject({ code: 'protocol' });
    expect(workers).toHaveLength(0);
    const pending = controller.run({ ...request(), mode: 'explain' });
    workers[0].ready();
    expect(workers[0].requests[1]).toMatchObject({
      op: 'run',
      mode: 'explain',
    });
    workers[0].complete();
    await pending;
  });

  it('separates 60 second initialization and 10 second fixture/query deadlines', async () => {
    const { controller, workers, request } = setup();
    const pending = controller.run(request());
    const failed = expect(pending).rejects.toMatchObject({
      code: 'execution_deadline',
    });
    expect(workers[0].requests.map((r) => r.op)).toEqual(['initialize']);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(workers[0].terminated).toBe(false);
    workers[0].ready();
    expect(workers[0].requests.map((r) => r.op)).toEqual(['initialize', 'run']);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(workers[0].terminated).toBe(false);
    // Transitioning from schema/seed preparation to query execution must not
    // restart the shared ten-second fixture/query deadline.
    workers[0].emit({ op: 'executing', generation: workers[0].generation });
    await vi.advanceTimersByTimeAsync(1);
    await failed;
    expect(workers[0].terminated).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('terminates an engine that never initializes at exactly 60 seconds', async () => {
    const { controller, workers, request } = setup();
    const failed = expect(controller.run(request())).rejects.toMatchObject({
      code: 'initialization_deadline',
      pane: 'engine',
    });
    await vi.advanceTimersByTimeAsync(60_000);
    await failed;
    expect(workers[0].requests).toHaveLength(1);
    expect(workers[0].terminated).toBe(true);
  });
  it.each(['cancel', 'fixture', 'engine', 'replacement'] as const)(
    'invalidates %s, fences even captured old callbacks and permits a fresh worker',
    async (reason) => {
      const { controller, workers, request } = setup();
      const old = controller.run(request());
      const rejected = expect(old).rejects.toMatchObject({ code: 'cancelled' });
      const late = workers[0].onmessage;
      if (reason === 'cancel') controller.cancel();
      else controller.invalidate(reason);
      await rejected;
      expect(workers[0].terminated).toBe(true);
      expect(workers[0].requests.at(-1)?.op).toBe('cancel');
      const current = controller.run(request());
      let settled = false;
      void current.then(() => {
        settled = true;
      });
      expect(workers[1].generation).toBeGreaterThan(workers[0].generation);
      late?.({
        data: {
          op: 'error',
          generation: workers[0].generation,
          error: { pane: 'query', message: 'stale' },
        },
      });
      workers[1].emit({
        op: 'initialized',
        generation: workers[0].generation,
        engine: 'sqlite',
        engineVersion: '3.54.1',
      });
      await Promise.resolve();
      expect(settled).toBe(false);
      expect(workers[1].requests.map((r) => r.op)).toEqual(['initialize']);
      workers[1].ready();
      workers[1].complete();
      await expect(current).resolves.toMatchObject({
        rows: [],
        truncated: false,
      });
      expect(workers[1].terminated).toBe(true);
    },
  );
  it('a replacement Run terminates the previous worker before constructing another', async () => {
    const { controller, workers, request } = setup();
    const rejected = expect(controller.run(request())).rejects.toMatchObject({
      code: 'cancelled',
    });
    const next = controller.run(request());
    await rejected;
    expect(workers[0].terminated).toBe(true);
    workers[1].ready();
    workers[1].complete();
    await next;
  });
  it('preflights missing, extra and mismatched values before allocating a worker', async () => {
    const { controller, workers, request } = setup();
    for (const parameters of [
      {},
      { unused: { type: 'null', value: null } },
      { minimum: { type: 'number', value: 'bad' } },
    ]) {
      const snapshot = {
        ...request().snapshot,
        activeQueryId: 'vessels',
        queries: [
          { id: 'vessels', name: 'x', sql: 'SELECT :minimum', parameters },
        ],
      };
      await expect(
        controller.run({ snapshot } as unknown as ReturnType<typeof request>),
      ).rejects.toMatchObject({ pane: 'parameters', code: 'parameters' });
    }
    expect(workers).toEqual([]);
  });
  it('disposes handlers and timers on malformed protocol and worker errors', async () => {
    for (const mode of [
      'error',
      'messageerror',
      'malformed',
      'wrong-version',
    ] as const) {
      const { controller, workers, request } = setup();
      const rejected = expect(controller.run(request())).rejects.toMatchObject({
        pane: 'engine',
      });
      if (mode === 'error') workers[0].onerror?.({});
      else if (mode === 'messageerror') workers[0].onmessageerror?.({});
      else if (mode === 'malformed')
        workers[0].onmessage?.({
          data: { op: 'wat', generation: workers[0].generation },
        });
      else
        workers[0].emit({
          op: 'initialized',
          generation: workers[0].generation,
          engine: 'sqlite',
          engineVersion: 'wrong',
        });
      await rejected;
      expect(workers[0].terminated).toBe(true);
      expect(workers[0].onmessage).toBeNull();
      expect(vi.getTimerCount()).toBe(0);
    }
  });
  it('preserves engine pane and supplied line, without inventing one', async () => {
    for (const line of [undefined, 7]) {
      const { controller, workers, request } = setup();
      const rejected = expect(controller.run(request())).rejects.toMatchObject({
        pane: 'seed',
        line,
      });
      workers[0].ready();
      workers[0].emit({
        op: 'error',
        generation: workers[0].generation,
        error: {
          pane: 'seed',
          message: 'bad seed',
          ...(line === undefined ? {} : { line }),
        },
      });
      await rejected;
    }
  });
  it('independently caps streamed rows and clears the deadline on success', async () => {
    const { controller, workers, request } = setup();
    const pending = controller.run(request());
    const worker = workers[0];
    worker.ready();
    worker.emit({
      op: 'columns',
      generation: worker.generation,
      columns: [{ name: 'n', type: 'integer' }],
    });
    worker.emit({
      op: 'rows',
      generation: worker.generation,
      rows: Array.from({ length: 1000 }, (_, i) => [i]),
    });
    worker.emit({ op: 'rows', generation: worker.generation, rows: [[1000]] });
    worker.emit({
      op: 'complete',
      generation: worker.generation,
      durationMs: 1,
      changes: 0,
      truncated: false,
    });
    const result = await pending;
    expect(result.rows).toHaveLength(1000);
    expect(result.truncated).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('requires initialized phase and columns before a completion', async () => {
    const { controller, workers, request } = setup();
    const rejected = expect(controller.run(request())).rejects.toMatchObject({
      code: 'protocol',
    });
    workers[0].ready();
    workers[0].emit({
      op: 'complete',
      generation: workers[0].generation,
      durationMs: 0,
      changes: 0,
      truncated: false,
    });
    await rejected;
  });
  it('handles factory/send failures and refuses runs after dispose', async () => {
    await expect(
      new QueryDockWorkerController(() => {
        throw new Error('fail');
      }).run({ snapshot: validateSnapshot(vectors[0].snapshot) }),
    ).rejects.toMatchObject({ code: 'worker' });
    const worker = new FakeWorker();
    worker.postMessage = () => {
      throw new Error('clone');
    };
    await expect(
      new QueryDockWorkerController(() => worker).run({
        snapshot: validateSnapshot(vectors[0].snapshot),
      }),
    ).rejects.toMatchObject({ code: 'worker' });
    expect(worker.terminated).toBe(true);
    const { controller, request } = setup();
    controller.dispose();
    await expect(controller.run(request())).rejects.toMatchObject({
      code: 'disposed',
    });
  });
  it('rejects native/canonical bind collisions and missing native values before worker creation for every dialect', async () => {
    const { controller, workers, request } = setup();
    for (const [engine, markers] of [
      ['postgres', ['$1']],
      ['sqlite', ['?', '?1', '@name', '$name']],
      ['duckdb', ['?', '$1', '$name']],
    ] as const) {
      for (const marker of markers) {
        for (const mixed of [false, true]) {
          const snapshot = {
            ...request().snapshot,
            engine,
            activeQueryId: 'q',
            queries: [
              {
                id: 'q',
                name: 'q',
                sql: `SELECT ${marker}${mixed ? ', :x' : ''}`,
                parameters: mixed
                  ? { x: { type: 'number' as const, value: 7 } }
                  : {},
              },
            ],
          };
          await expect(controller.run({ snapshot })).rejects.toMatchObject({
            pane: 'parameters',
            code: 'parameters',
          });
        }
      }
    }
    expect(workers).toEqual([]);
  });
  it('rejects malformed optional schema metadata before closing its pending promise', async () => {
    const { controller, workers, request } = setup();
    const rejected = expect(controller.run(request())).rejects.toMatchObject({
      code: 'protocol',
    });
    const worker = workers[0];
    worker.ready();
    worker.emit({ op: 'columns', generation: worker.generation, columns: [] });
    worker.onmessage?.({
      data: {
        op: 'complete',
        generation: worker.generation,
        durationMs: 1,
        changes: 0,
        truncated: false,
        schema: [{ schema: 42, name: 't', kind: 'table', columns: [] }],
      },
    });
    await rejected;
    expect(worker.terminated).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('local runtime phase observer', () => {
  it.each(['sqlite', 'postgres', 'duckdb'] as const)(
    'reports real initialization/running boundaries for %s without serializing observers',
    async (engine) => {
      const { controller, workers, request } = setup(),
        onPhase = vi.fn();
      const versions = { sqlite: '3.54.1', postgres: '18.6', duckdb: '1.5.4' };
      const pending = controller.run({
        snapshot: {
          ...request().snapshot,
          engine,
          engineVersion: versions[engine],
        },
        onPhase,
      });
      expect(onPhase.mock.calls).toEqual([['initializing']]);
      expect(workers[0].requests).toHaveLength(1);
      expect(JSON.stringify(workers[0].requests)).not.toContain('onPhase');
      workers[0].emit({
        op: 'initialized',
        generation: workers[0].generation,
        engine,
        engineVersion: versions[engine],
      });
      expect(onPhase.mock.calls).toEqual([['initializing'], ['preparing']]);
      expect(workers[0].requests[1].op).toBe('run');
      workers[0].emit({ op: 'executing', generation: workers[0].generation });
      expect(onPhase.mock.calls).toEqual([
        ['initializing'],
        ['preparing'],
        ['running'],
      ]);
      workers[0].complete();
      await pending;
      controller.dispose();
    },
  );
  it('ignores observer errors and fences callbacks from cancelled sessions', async () => {
    const { controller, workers, request } = setup(),
      callback = vi.fn(() => {
        throw new Error('view observer failed');
      });
    const pending = controller.run({ ...request(), onPhase: callback });
    const failure = expect(pending).rejects.toMatchObject({
      code: 'cancelled',
    });
    const late = workers[0].onmessage;
    controller.cancel();
    late?.({
      data: {
        op: 'initialized',
        generation: workers[0].generation,
        engine: 'sqlite',
        engineVersion: '3.54.1',
      },
    });
    await failure;
    expect(callback).toHaveBeenCalledExactlyOnceWith('initializing');
    controller.dispose();
  });
});
