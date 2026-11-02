import { describe, expect, it } from 'vitest';
import vectors from '../fixtures/snapshot-vectors.json';
import { validateSnapshot, exportSnapshot } from '../snapshot-codec';
import type { QueryDockDraftWorkspace } from '../drafts/workspace';
import type {
  QueryDockExecutor,
  QueryDockRunRequest,
  QueryDockRunResult,
} from '../execution';
import { QueryDockWorkspaceController } from './workspace-controller';
import { QueryDockWorkerController } from '../worker-controller';
const fixture = () => validateSnapshot(vectors[0].snapshot);
const result = (value: string): QueryDockRunResult => ({
  engine: 'sqlite',
  engineVersion: '3.54.1',
  durationMs: 2,
  columns: [{ name: 'value', type: 'text' }],
  rows: [[value]],
  changes: 0,
  truncated: false,
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function setup() {
  let stored: QueryDockDraftWorkspace | null = null;
  const requests: QueryDockRunRequest[] = [],
    pending: ReturnType<typeof deferred<QueryDockRunResult>>[] = [];
  const disposed: number[] = [];
  const repository = {
    load: async () => stored,
    save: async (value: QueryDockDraftWorkspace) => {
      stored = value;
    },
    close: () => undefined,
  };
  const controller = new QueryDockWorkspaceController(
    repository,
    fixture(),
    () => {
      const index = pending.length,
        next = deferred<QueryDockRunResult>();
      pending.push(next);
      return {
        run: async (request) => {
          requests.push(request);
          return next.promise;
        },
        cancel: () => undefined,
        dispose: () => {
          disposed.push(index);
        },
      } satisfies QueryDockExecutor;
    },
  );
  return { controller, requests, pending, disposed, repository };
}
describe('QueryDock UI execution and draft orchestration', () => {
  it('restores before enabling editing, then persists full edits and strict snapshot roundtrips', async () => {
    const { controller } = setup();
    controller.update((value) => ({ ...value, title: 'too soon' }));
    expect(controller.snapshot().title).toBe(fixture().title);
    await controller.initialize();
    controller.update((value) => ({
      ...value,
      schemaSql: 'CREATE TABLE t(i INTEGER);\r\n',
    }));
    controller.setParameter('x', { type: 'boolean', value: false });
    await controller.drafts.flush();
    expect(controller.downloadSnapshot().content).toBe(
      exportSnapshot(controller.snapshot()),
    );
    controller.importSnapshot(controller.downloadSnapshot().content);
    expect(controller.drafts.workspace().drafts).toHaveLength(2);
    controller.dispose();
  });
  it('fences stale completion after fixture edits, query selection, engine change, cancellation and disposal', async () => {
    for (const action of ['edit', 'select', 'engine', 'cancel', 'dispose']) {
      const { controller, pending, disposed } = setup();
      await controller.initialize();
      const running = controller.run();
      if (action === 'edit')
        controller.updateQuery((value) => ({ ...value, sql: 'SELECT 2' }));
      else if (action === 'select')
        controller.mutate((drafts) => drafts.selectQuery('vessels'));
      else if (action === 'engine') controller.changeEngine('postgres');
      else if (action === 'cancel') controller.cancel();
      else controller.dispose();
      pending[0].resolve(result('stale'));
      await running;
      expect(controller.result()).toBeNull();
      expect(disposed).toContain(0);
      expect(controller.running()).toBeNull();
    }
  });
  it('keeps actual plans separate from data results and leaves the saved snapshot/digest preimage unchanged', async () => {
    const { controller, pending, requests } = setup();
    await controller.initialize();
    const snapshot = controller.downloadSnapshot().content;
    const run = controller.run();
    pending[0].resolve(result('data'));
    await run;
    const plan = controller.run('explain');
    expect(requests[1].mode).toBe('explain');
    pending[1].resolve(result('SEARCH t USING INDEX'));
    await plan;
    expect(controller.result()?.rows).toEqual([['data']]);
    expect(controller.plan()?.rows).toEqual([['SEARCH t USING INDEX']]);
    expect(controller.downloadSnapshot().content).toBe(snapshot);
    controller.dispose();
  });
  it('keeps edits and readiness when explicit restore races an in-flight save', async () => {
    const { controller, repository } = setup();
    await controller.initialize();
    await controller.drafts.flush();
    const saving = deferred<void>();
    repository.save = async () => saving.promise;
    controller.update((snapshot) => ({
      ...snapshot,
      title: 'Unsaved current edit',
    }));
    await Promise.resolve();
    expect(await controller.reloadStored()).toBe(false);
    expect(controller.ready()).toBe(true);
    expect(controller.snapshot().title).toBe('Unsaved current edit');
    expect(controller.error()).toContain('current save');
    saving.resolve();
    await controller.drafts.flush();
    controller.dispose();
  });
  it('returns explicit false for empty/failed/disposed restores and fences an older concurrent restore', async () => {
    const { controller, repository } = setup();
    await controller.initialize();
    await controller.drafts.flush();
    repository.load = async () => null;
    expect(await controller.reloadStored()).toBe(false);
    await controller.drafts.flush();
    repository.load = async () => {
      throw new Error('blocked');
    };
    expect(await controller.reloadStored()).toBe(false);
    const restored = controller.drafts.workspace();
    const loading = deferred<QueryDockDraftWorkspace | null>();
    repository.load = async () => loading.promise;
    const older = controller.reloadStored(),
      latest = controller.reloadStored();
    loading.resolve(restored);
    expect(await older).toBe(false);
    expect(await latest).toBe(true);
    expect(controller.ready()).toBe(true);
    const disposed = deferred<QueryDockDraftWorkspace | null>();
    repository.load = async () => disposed.promise;
    const pending = controller.reloadStored();
    controller.dispose();
    disposed.resolve(restored);
    expect(await pending).toBe(false);
  });
  it('preserves invalid editor content and blocks silent loss on query/fiddle switch', async () => {
    const { controller } = setup();
    await controller.initialize();
    controller.update((value) => ({ ...value, title: '' }));
    expect(controller.validationError()).toBeTruthy();
    expect(controller.snapshot().title).toBe('');
    expect(() =>
      controller.mutate((drafts) => drafts.selectQuery('vessels')),
    ).toThrow('invalid');
    expect(
      JSON.parse(controller.downloadRecovery().content).unsavedSnapshot.title,
    ).toBe('');
    await controller.run();
    expect(controller.error()).toBeTruthy();
    controller.dispose();
  });
  it('preserves meaningful pane/line errors and ignores late failures from an older run', async () => {
    const { controller, pending } = setup();
    await controller.initialize();
    const old = controller.run();
    const current = controller.run();
    pending[0].reject({ pane: 'seed', line: 9, message: 'old' });
    await old;
    expect(controller.error()).toBe('');
    pending[1].reject({ pane: 'schema', line: 3, message: 'syntax' });
    await current;
    expect(controller.error()).toBe('schema:3: syntax');
    controller.dispose();
  });
});

describe('engine initialization presentation phase', () => {
  it('keeps parameter preflight errors out of startup recovery while retaining genuine worker-start failures', async () => {
    let workerCreations = 0;
    const { repository } = setup();
    const controller = new QueryDockWorkspaceController(
      repository,
      fixture(),
      () =>
        new QueryDockWorkerController(() => {
          workerCreations++;
          throw new Error('Worker could not start');
        }),
    );
    await controller.initialize();
    controller.updateQuery((query) => ({
      ...query,
      sql: 'SELECT 9 AS retained;',
      parameters: { minimum: { type: 'number', value: 1 } },
    }));
    const before = exportSnapshot(controller.snapshot());
    await controller.run();
    expect(workerCreations).toBe(0);
    expect(controller.error()).toContain(
      'parameters: Unused or invalid parameter :minimum.',
    );
    expect(controller.failedPhase()).toBeNull();
    expect(controller.phase()).toBeNull();
    expect(controller.view()).toBe('messages');
    expect(exportSnapshot(controller.snapshot())).toBe(before);
    controller.updateQuery((query) => ({
      ...query,
      sql: 'SELECT 9 AS retained WHERE :minimum >= 0;',
    }));
    await controller.run();
    expect(workerCreations).toBe(1);
    expect(controller.error()).toContain(
      'The database worker could not start.',
    );
    expect(controller.failedPhase()).toBe('initializing');
    expect(controller.query().parameters.minimum).toEqual({
      type: 'number',
      value: 1,
    });
    controller.dispose();
  });
  it('shows initializing before executor work, then running, and clears on completion', async () => {
    const { controller, requests, pending } = setup();
    await controller.initialize();
    const running = controller.run();
    expect(controller.phase()).toBe('initializing');
    requests[0].onPhase?.('preparing');
    expect(controller.phase()).toBe('preparing');
    requests[0].onPhase?.('running');
    expect(controller.phase()).toBe('running');
    pending[0].resolve(result('native'));
    await running;
    expect(controller.phase()).toBeNull();
    controller.dispose();
  });
  it('retains the full edited snapshot after startup failure and retries it in a new execution generation', async () => {
    const { controller, requests, pending, disposed } = setup();
    await controller.initialize();
    controller.updateQuery((query) => ({
      ...query,
      sql: 'SELECT :minimum AS kept;',
    }));
    const before = exportSnapshot(controller.snapshot());
    const first = controller.run();
    const generation = controller.executionGeneration;
    pending[0].reject(new Error('runtime download failed'));
    await first;
    expect(controller.failedPhase()).toBe('initializing');
    expect(exportSnapshot(controller.snapshot())).toBe(before);
    const retry = controller.run();
    expect(controller.executionGeneration).toBeGreaterThan(generation);
    expect(controller.failedPhase()).toBeNull();
    expect(requests[1].snapshot).toEqual(requests[0].snapshot);
    pending[1].resolve(result('recovered'));
    await retry;
    expect(controller.result()?.rows).toEqual([['recovered']]);
    expect(exportSnapshot(controller.snapshot())).toBe(before);
    expect(disposed).toContain(0);
    controller.dispose();
  });
  it('clears on error/cancel/edit/dispose and prevents late phases from reviving stale loading state', async () => {
    for (const action of ['error', 'cancel', 'edit', 'dispose']) {
      const { controller, requests, pending } = setup();
      await controller.initialize();
      const running = controller.run();
      const phase = requests[0].onPhase;
      if (action === 'error')
        pending[0].reject(new Error('asset fetch failed'));
      else if (action === 'cancel') controller.cancel();
      else if (action === 'edit')
        controller.update((v) => ({ ...v, title: 'Changed' }));
      else controller.dispose();
      if (action !== 'error') {
        phase?.('running');
        pending[0].resolve(result('late'));
      }
      await running;
      expect(controller.phase()).toBeNull();
      phase?.('running');
      expect(controller.phase()).toBeNull();
      controller.dispose();
    }
  });
});
