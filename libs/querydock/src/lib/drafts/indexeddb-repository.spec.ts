import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import vectors from '../fixtures/snapshot-vectors.json';
import { validateSnapshot } from '../snapshot-codec';
import {
  DraftStorageConflictError,
  IndexedDbQueryDockDraftRepository,
} from './indexeddb-repository';
import type { QueryDockDraftWorkspace } from './workspace';
const workspace = (): QueryDockDraftWorkspace => ({
  format: 'querydock-drafts/1',
  drafts: [{ id: 'first', snapshot: validateSnapshot(vectors[0].snapshot) }],
  activeFiddleId: 'first',
});
function rawOpen(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open('test', 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore('workspace');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function writeRaw(factory: IDBFactory, value: unknown): Promise<void> {
  const database = await rawOpen(factory);
  await new Promise<void>((resolve, reject) => {
    const tx = database.transaction('workspace', 'readwrite');
    tx.objectStore('workspace').put(value, 'current');
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error);
  });
  database.close();
}
afterEach(() => vi.useRealTimers());
describe('IndexedDB atomic browser-only repository (fake-indexeddb transport)', () => {
  it('round-trips complete drafts and selection through a new repository instance', async () => {
    const factory = new IDBFactory();
    const repository = new IndexedDbQueryDockDraftRepository(
      () => factory,
      'test',
    );
    expect(await repository.load()).toBeNull();
    const input = workspace();
    await repository.save(input);
    const second = new IndexedDbQueryDockDraftRepository(() => factory, 'test');
    expect(await second.load()).toEqual(input);
    const changed: QueryDockDraftWorkspace = {
      ...input,
      drafts: [
        ...input.drafts,
        {
          id: 'second',
          snapshot: { ...input.drafts[0].snapshot, title: 'Second' },
        },
      ],
      activeFiddleId: 'second',
    };
    await second.save(changed);
    expect(await repository.load()).toEqual(changed);
    repository.close();
    second.close();
  });
  it('detects racing tabs atomically and preserves the winning workspace', async () => {
    const factory = new IDBFactory();
    const a = new IndexedDbQueryDockDraftRepository(() => factory, 'test');
    const b = new IndexedDbQueryDockDraftRepository(() => factory, 'test');
    await Promise.all([a.load(), b.load()]);
    const first = workspace();
    const second = {
      ...first,
      drafts: [
        {
          ...first.drafts[0],
          snapshot: { ...first.drafts[0].snapshot, title: 'Other tab' },
        },
      ],
    };
    const results = await Promise.allSettled([a.save(first), b.save(second)]);
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    const failure = results.find(
      (result) => result.status === 'rejected',
    ) as PromiseRejectedResult;
    expect(failure.reason).toBeInstanceOf(DraftStorageConflictError);
    const reader = new IndexedDbQueryDockDraftRepository(() => factory, 'test');
    const actual = await reader.load();
    expect(actual).toEqual(results[0].status === 'fulfilled' ? first : second);
    a.close();
    b.close();
    reader.close();
  });
  it.each([
    { revision: 1, workspace: { ...workspace(), format: 'future' } },
    { revision: 0, workspace: workspace() },
    { revision: 1, workspace: workspace(), owner: 'secret' },
    { revision: 1, workspace: { ...workspace(), activeFiddleId: 'missing' } },
  ])(
    'refuses corrupt records without silently writing defaults',
    async (value) => {
      const factory = new IDBFactory();
      await writeRaw(factory, value);
      const repository = new IndexedDbQueryDockDraftRepository(
        () => factory,
        'test',
      );
      await expect(repository.load()).rejects.toThrow();
      await expect(repository.save(workspace())).rejects.toThrow('Load');
      repository.close();
      const database = await rawOpen(factory);
      const actual = await new Promise((resolve) => {
        const request = database
          .transaction('workspace')
          .objectStore('workspace')
          .get('current');
        request.onsuccess = () => resolve(request.result);
      });
      expect(actual).toEqual(value);
      database.close();
    },
  );
  it('does not advance the stored revision or contents after an aborted write transaction', async () => {
    const factory = new IDBFactory();
    const repository = new IndexedDbQueryDockDraftRepository(
      () => factory,
      'test',
    );
    await repository.load();
    await repository.save(workspace());
    const realOpen = factory.open.bind(factory);
    const spy = vi.spyOn(factory, 'open').mockImplementation((...args) => {
      const request = realOpen(...args);
      request.addEventListener('success', () => {
        const database = request.result;
        const transaction = database.transaction.bind(database);
        vi.spyOn(database, 'transaction').mockImplementation((...txArgs) => {
          const tx = transaction(...txArgs);
          if (txArgs[1] === 'readwrite') queueMicrotask(() => tx.abort());
          return tx;
        });
      });
      return request;
    });
    await expect(
      repository.save({
        ...workspace(),
        drafts: [
          {
            id: 'first',
            snapshot: {
              ...workspace().drafts[0].snapshot,
              title: 'Not committed',
            },
          },
        ],
      }),
    ).rejects.toThrow();
    spy.mockRestore();
    expect(await repository.load()).toEqual(workspace());
    await repository.save(workspace());
    repository.close();
  });
  it('reports unavailable/private-mode access failures without changing source data', async () => {
    const unavailable = new IndexedDbQueryDockDraftRepository(() => undefined);
    await expect(unavailable.load()).rejects.toThrow('unavailable');
    unavailable.close();
    const denied = new IndexedDbQueryDockDraftRepository(() => {
      throw new DOMException('Access denied', 'SecurityError');
    });
    await expect(denied.load()).rejects.toThrow('Access denied');
    denied.close();
  });
  it('settles blocked opens promptly and closes a connection that succeeds later', async () => {
    let request!: IDBOpenDBRequest;
    const close = vi.fn();
    const factory = {
      open: () => {
        request = {} as IDBOpenDBRequest;
        return request;
      },
    } as unknown as IDBFactory;
    const repository = new IndexedDbQueryDockDraftRepository(() => factory);
    const failed = expect(repository.load()).rejects.toThrow('blocked');
    request.onblocked?.call(request, {} as IDBVersionChangeEvent);
    await failed;
    Object.defineProperty(request, 'result', { value: { close } });
    request.onsuccess?.call(request, {} as Event);
    expect(close).toHaveBeenCalledTimes(1);
    repository.close();
  });
  it('times out stalled opens and closes late connections', async () => {
    vi.useFakeTimers();
    let request!: IDBOpenDBRequest;
    const close = vi.fn();
    const factory = {
      open: () => {
        request = {} as IDBOpenDBRequest;
        return request;
      },
    } as unknown as IDBFactory;
    const repository = new IndexedDbQueryDockDraftRepository(
      () => factory,
      'test',
      20,
    );
    const failed = expect(repository.load()).rejects.toThrow('timed out');
    await vi.advanceTimersByTimeAsync(20);
    await failed;
    Object.defineProperty(request, 'result', { value: { close } });
    request.onsuccess?.call(request, {} as Event);
    expect(close).toHaveBeenCalledTimes(1);
    repository.close();
  });
  it('close cancels pending opens, fences late successes and refuses subsequent calls', async () => {
    let request!: IDBOpenDBRequest;
    const close = vi.fn();
    const factory = {
      open: () => {
        request = {} as IDBOpenDBRequest;
        return request;
      },
    } as unknown as IDBFactory;
    const repository = new IndexedDbQueryDockDraftRepository(() => factory);
    const failed = expect(repository.load()).rejects.toThrow('closed');
    repository.close();
    await failed;
    Object.defineProperty(request, 'result', { value: { close } });
    request.onsuccess?.call(request, {} as Event);
    expect(close).toHaveBeenCalledTimes(1);
    await expect(repository.load()).rejects.toThrow('closed');
  });
});
