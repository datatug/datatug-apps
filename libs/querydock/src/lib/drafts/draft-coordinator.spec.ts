import { describe, expect, it, vi } from 'vitest';
import vectors from '../fixtures/snapshot-vectors.json';
import { validateSnapshot } from '../snapshot-codec';
import { QueryDockDraftCoordinator } from './draft-coordinator';
import type { QueryDockDraftRepository } from './indexeddb-repository';
import {
  validateDraftWorkspace,
  type QueryDockDraftWorkspace,
} from './workspace';
const snapshot = () => validateSnapshot(vectors[0].snapshot);
const workspace = (): QueryDockDraftWorkspace => ({
  format: 'querydock-drafts/1',
  drafts: [{ id: 'first', snapshot: snapshot() }],
  activeFiddleId: 'first',
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
class MemoryRepository implements QueryDockDraftRepository {
  value: QueryDockDraftWorkspace | null = workspace();
  error: Error | undefined;
  readonly saves: QueryDockDraftWorkspace[] = [];
  closed = false;
  async load() {
    return this.value;
  }
  async save(value: QueryDockDraftWorkspace) {
    this.saves.push(value);
    if (this.error) throw this.error;
    this.value = structuredClone(value);
  }
  close() {
    this.closed = true;
  }
}
function setup(repository = new MemoryRepository()) {
  let next = 0;
  const coordinator = new QueryDockDraftCoordinator(
    repository,
    snapshot(),
    () => `local-${++next}`,
  );
  return { repository, coordinator };
}
describe('signal-driven browser draft coordinator', () => {
  it('creates the initial draft only after a successful empty restore', async () => {
    const repository = new MemoryRepository();
    repository.value = null;
    const { coordinator } = setup(repository);
    expect(() => coordinator.renameFiddle('local-1', 'too early')).toThrow(
      'loading',
    );
    await coordinator.initialize();
    await coordinator.flush();
    expect(repository.saves).toHaveLength(1);
    expect(coordinator.status().phase).toBe('saved');
    expect(coordinator.notice).toContain('private browsing');
    expect(coordinator.notice).toContain('no cross-device backup');
  });
  it('restores full snapshots, multiple fiddles and active query/fiddle across a new coordinator', async () => {
    const { coordinator, repository } = setup();
    await coordinator.initialize();
    const second = coordinator.createFiddle({
      ...snapshot(),
      title: 'Second',
      seed: {
        format: 'csv',
        tables: [
          {
            table: 't',
            fileName: 't.csv',
            columns: ['v'],
            content: 'v\r\n"é"\r\n',
          },
        ],
      },
    });
    const query = coordinator.createQuery('New query', 'SELECT :flag');
    const current = coordinator.activeDraft().snapshot;
    coordinator.updateSnapshot({
      ...current,
      queries: current.queries.map((q) =>
        q.id === query
          ? { ...q, parameters: { flag: { type: 'boolean', value: false } } }
          : q,
      ),
    });
    await coordinator.flush();
    const restored = setup(repository).coordinator;
    await restored.initialize();
    expect(restored.workspace()).toEqual(coordinator.workspace());
    expect(restored.activeDraft().id).toBe(second);
    expect(restored.activeQuery().id).toBe(query);
    expect(repository.saves).toHaveLength(1);
    expect(restored.lastSavedWorkspace()).toEqual(restored.workspace());
  });
  it('renames, duplicates, switches and deletes fiddles and queries, detaching duplicate parameters', async () => {
    const { coordinator } = setup();
    await coordinator.initialize();
    coordinator.renameFiddle('first', 'Original');
    const duplicate = coordinator.duplicateFiddle('first', 'Copy');
    expect(coordinator.activeDraft().snapshot.title).toBe('Copy');
    const copiedQuery = coordinator.duplicateQuery('vessels', 'Copied query');
    expect(coordinator.activeQuery().name).toBe('Copied query');
    coordinator.renameQuery(copiedQuery, 'Renamed');
    coordinator.selectQuery('count');
    coordinator.deleteQuery(copiedQuery);
    coordinator.deleteQuery('count');
    expect(coordinator.activeQuery().id).toBe('vessels');
    expect(() => coordinator.deleteQuery('vessels')).toThrow('at least one');
    coordinator.selectFiddle('first');
    coordinator.deleteFiddle('first');
    expect(coordinator.activeDraft().id).toBe(duplicate);
    expect(() => coordinator.deleteFiddle(duplicate)).toThrow('at least one');
    await coordinator.flush();
  });
  it('atomically replaces the last local draft only with an explicit valid snapshot', async () => {
    const { coordinator, repository } = setup();
    await coordinator.initialize();
    expect(() => coordinator.deleteFiddle('first')).toThrow('at least one');
    const before = coordinator.workspace();
    expect(() => coordinator.deleteFiddle('first', { ...snapshot(), queries: [] })).toThrow();
    expect(coordinator.workspace()).toBe(before);
    const blank = validateSnapshot({ ...snapshot(), title: 'Blank local draft', schemaSql: '', seed: { format: 'sql', sql: '' }, queries: [{ id: 'blank', name: 'Query', sql: '', parameters: {} }], activeQueryId: 'blank' });
    coordinator.deleteFiddle('first', blank);
    expect(coordinator.workspace().drafts).toHaveLength(1);
    expect(coordinator.activeDraft().id).not.toBe('first');
    expect(coordinator.activeDraft().snapshot).toEqual(blank);
    await coordinator.flush();
    expect(repository.value).toEqual(coordinator.workspace());
  });
  it('keeps selection on another deletion and selects the next then previous surviving row', async () => {
    const { coordinator } = setup();
    await coordinator.initialize();
    const second = coordinator.createFiddle(snapshot());
    const third = coordinator.createFiddle(snapshot());
    coordinator.selectFiddle(second);
    coordinator.deleteFiddle('first');
    expect(coordinator.activeDraft().id).toBe(second);
    coordinator.deleteFiddle(second);
    expect(coordinator.activeDraft().id).toBe(third);
    const fourth = coordinator.createFiddle(snapshot());
    coordinator.deleteFiddle(fourth);
    expect(coordinator.activeDraft().id).toBe(third);
  });
  it('validates every mutation before changing visible state or queuing writes', async () => {
    const { coordinator, repository } = setup();
    await coordinator.initialize();
    const before = coordinator.workspace();
    expect(() => coordinator.renameFiddle('first', '')).toThrow();
    expect(() => coordinator.selectFiddle('missing')).toThrow();
    expect(() => coordinator.selectQuery('missing')).toThrow();
    expect(() => coordinator.renameQuery('missing', 'x')).toThrow();
    expect(() => coordinator.createQuery('')).toThrow();
    expect(() =>
      coordinator.updateSnapshot({ ...snapshot(), activeQueryId: 'missing' }),
    ).toThrow();
    expect(coordinator.workspace()).toBe(before);
    expect(repository.saves).toHaveLength(0);
    expect(
      Object.isFrozen(before.drafts[0].snapshot.queries[0].parameters),
    ).toBe(true);
  });
  it('preserves source arguments separately from immutable signal state', async () => {
    const { coordinator } = setup();
    await coordinator.initialize();
    const source = structuredClone(snapshot());
    coordinator.updateSnapshot(source);
    source.queries[0].parameters['minimum'] = { type: 'number', value: 99 };
    expect(
      coordinator.activeDraft().snapshot.queries[0].parameters['minimum'].value,
    ).not.toBe(99);
    await coordinator.flush();
  });
  it('serializes saves, coalesces synchronous edits and never lets a late save rewind selection/edits', async () => {
    const { coordinator, repository } = setup();
    await coordinator.initialize();
    const firstSave = deferred<void>();
    const original = repository.save.bind(repository);
    const save = vi
      .spyOn(repository, 'save')
      .mockImplementationOnce(async (value) => {
        await firstSave.promise;
        await original(value);
      });
    coordinator.renameFiddle('first', 'A');
    await Promise.resolve();
    coordinator.renameFiddle('first', 'B');
    const second = coordinator.createFiddle({ ...snapshot(), title: 'Second' });
    coordinator.selectQuery('vessels');
    expect(save).toHaveBeenCalledTimes(1);
    const latest = coordinator.workspace();
    expect(coordinator.status().phase).toBe('saving');
    firstSave.resolve();
    await coordinator.flush();
    expect(save).toHaveBeenCalledTimes(2);
    expect(coordinator.workspace()).toBe(latest);
    expect(coordinator.activeDraft().id).toBe(second);
    expect(repository.value).toEqual(latest);
    expect(coordinator.lastSavedWorkspace()).toBe(latest);
  });
  it('keeps in-memory edits, selection and last successful save through quota failure; retry restores saving', async () => {
    const { coordinator, repository } = setup();
    await coordinator.initialize();
    const lastGood = coordinator.lastSavedWorkspace();
    repository.error = new DOMException('Quota exceeded', 'QuotaExceededError');
    const id = coordinator.createFiddle({ ...snapshot(), title: 'Unsaved' });
    coordinator.selectQuery('vessels');
    await coordinator.flush();
    expect(coordinator.status().phase).toBe('error');
    expect(coordinator.status().message).toContain('Download JSON');
    expect(coordinator.activeDraft().id).toBe(id);
    expect(coordinator.lastSavedWorkspace()).toBe(lastGood);
    expect(repository.value).toEqual(lastGood);
    expect(JSON.parse(coordinator.downloadWorkspace().content)).toEqual(
      coordinator.workspace(),
    );
    expect(JSON.parse(coordinator.downloadSnapshot().content)).toEqual(
      coordinator.activeDraft().snapshot,
    );
    repository.error = undefined;
    await coordinator.retrySave();
    expect(coordinator.status().phase).toBe('saved');
    expect(repository.value).toEqual(coordinator.workspace());
  });
  it('does not save a fallback over corrupt/unsupported storage after restore fails', async () => {
    const { coordinator, repository } = setup();
    vi.spyOn(repository, 'load').mockRejectedValue(
      new Error('Unsupported workspace'),
    );
    await coordinator.initialize();
    coordinator.renameFiddle('local-1', 'Recovered in memory');
    await coordinator.flush();
    expect(repository.saves).toHaveLength(0);
    expect(coordinator.status().phase).toBe('error');
    expect(coordinator.lastSavedWorkspace()).toBeNull();
    expect(
      JSON.parse(coordinator.downloadWorkspace().content).drafts[0].snapshot
        .title,
    ).toBe('Recovered in memory');
  });
  it('shares pending initialization, rejects edits while loading and supports explicit later restore', async () => {
    const { coordinator, repository } = setup();
    const pending = deferred<QueryDockDraftWorkspace | null>();
    vi.spyOn(repository, 'load').mockReturnValueOnce(pending.promise);
    const first = coordinator.initialize();
    expect(coordinator.initialize()).toBe(first);
    expect(() => coordinator.createFiddle(snapshot())).toThrow('loading');
    pending.resolve(workspace());
    await first;
    coordinator.renameFiddle('first', 'changed');
    await coordinator.flush();
    repository.value = workspace();
    await coordinator.reloadStored();
    expect(coordinator.activeDraft().snapshot.title).toBe(snapshot().title);
  });
  it('disposal fences late load/save completion, closes storage and keeps recovery available', async () => {
    const { coordinator, repository } = setup();
    const load = deferred<QueryDockDraftWorkspace | null>();
    vi.spyOn(repository, 'load').mockReturnValueOnce(load.promise);
    const pending = coordinator.initialize();
    coordinator.dispose();
    load.resolve(workspace());
    await pending;
    expect(coordinator.workspace().activeFiddleId).toBe('local-1');
    expect(coordinator.status().phase).toBe('disposed');
    expect(repository.closed).toBe(true);
    expect(() => coordinator.createQuery('x')).toThrow('disposed');
    expect(coordinator.downloadWorkspace().content).toContain('local-1');
    const next = setup();
    await next.coordinator.initialize();
    const save = deferred<void>();
    vi.spyOn(next.repository, 'save').mockReturnValueOnce(save.promise);
    next.coordinator.renameFiddle('first', 'unsaved');
    await Promise.resolve();
    next.coordinator.dispose();
    save.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(next.coordinator.status().phase).toBe('disposed');
    expect(
      next.coordinator.lastSavedWorkspace()?.drafts[0].snapshot.title,
    ).toBe(snapshot().title);
  });
  it('never starts a queued autosave after disposal and refuses reload while a save is pending', async () => {
    const { coordinator, repository } = setup();
    await coordinator.initialize();
    coordinator.renameFiddle('first', 'queued');
    coordinator.dispose();
    await Promise.resolve();
    expect(repository.saves).toHaveLength(0);
    const next = setup();
    await next.coordinator.initialize();
    const pending = deferred<void>();
    vi.spyOn(next.repository, 'save').mockReturnValueOnce(pending.promise);
    next.coordinator.renameFiddle('first', 'saving');
    await Promise.resolve();
    expect(() => next.coordinator.reloadStored()).toThrow('current save');
    pending.resolve();
    await next.coordinator.flush();
  });
  it('does not let a queued pre-reload edit overwrite the restored workspace', async () => {
    const { coordinator, repository } = setup();
    await coordinator.initialize();
    coordinator.renameFiddle('first', 'Queued stale edit');
    const loading = deferred<QueryDockDraftWorkspace | null>();
    vi.spyOn(repository, 'load').mockReturnValueOnce(loading.promise);
    const restored = coordinator.reloadStored();
    await Promise.resolve();
    expect(repository.saves).toHaveLength(0);
    const external = workspace();
    loading.resolve(external);
    await restored;
    await coordinator.flush();
    expect(coordinator.workspace()).toEqual(external);
    expect(repository.saves).toHaveLength(0);
  });
  it('recovers from a synchronous storage exception and explicitly retries loading', async () => {
    const { coordinator, repository } = setup();
    const load = vi.spyOn(repository, 'load').mockImplementationOnce(() => {
      throw new Error('denied');
    });
    await coordinator.initialize();
    coordinator.renameFiddle('local-1', 'Retained');
    expect(coordinator.status().phase).toBe('error');
    await coordinator.reloadStored();
    expect(load).toHaveBeenCalledTimes(2);
    expect(coordinator.workspace()).toEqual(workspace());
    expect(coordinator.status().phase).toBe('saved');
  });
  it('re-saves the in-memory workspace if explicit reload finds storage was cleared', async () => {
    const { coordinator, repository } = setup();
    await coordinator.initialize();
    repository.value = null;
    await coordinator.reloadStored();
    await coordinator.flush();
    expect(repository.saves).toHaveLength(1);
    expect(repository.value).toEqual(coordinator.workspace());
  });
  it('rejects corrupt local workspace metadata and oversized snapshots', () => {
    for (const value of [
      { ...workspace(), format: 'querydock-drafts/2' },
      { ...workspace(), activeFiddleId: 'absent' },
      { ...workspace(), drafts: [] },
      {
        ...workspace(),
        drafts: [workspace().drafts[0], workspace().drafts[0]],
      },
      { ...workspace(), account: 'secret' },
    ])
      expect(() => validateDraftWorkspace(value)).toThrow();
    expect(() =>
      validateDraftWorkspace({
        ...workspace(),
        drafts: [
          {
            id: 'x',
            snapshot: { ...snapshot(), schemaSql: 'a'.repeat(512 * 1024) },
          },
        ],
      }),
    ).toThrow('512 KiB');
  });
});
