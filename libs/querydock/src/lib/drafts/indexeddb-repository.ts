import {
  validateDraftWorkspace,
  type QueryDockDraftWorkspace,
} from './workspace';

export interface QueryDockDraftRepository {
  load(): Promise<QueryDockDraftWorkspace | null>;
  save(workspace: QueryDockDraftWorkspace): Promise<void>;
  close(): void;
}
export class DraftStorageConflictError extends Error {
  constructor() {
    super(
      'Drafts changed in another browser tab. Download your edits before reloading.',
    );
    this.name = 'DraftStorageConflictError';
  }
}
const STORE = 'workspace';
const KEY = 'current';
interface StoredWorkspace {
  revision: number;
  workspace: QueryDockDraftWorkspace;
}
function stored(value: unknown): StoredWorkspace | undefined {
  if (value === undefined) return undefined;
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length !== 2 ||
    !Object.hasOwn(value, 'revision') ||
    !Object.hasOwn(value, 'workspace')
  )
    throw new Error('Invalid stored draft envelope.');
  const data = value as StoredWorkspace;
  if (!Number.isSafeInteger(data.revision) || data.revision < 1)
    throw new Error('Invalid stored draft revision.');
  return {
    revision: data.revision,
    workspace: validateDraftWorkspace(data.workspace),
  };
}
/** Atomic workspace writes with compare-and-swap protection against racing tabs. */
export class IndexedDbQueryDockDraftRepository implements QueryDockDraftRepository {
  #closed = false;
  #revision: number | undefined;
  readonly #connections = new Set<IDBDatabase>();
  readonly #transactions = new Set<IDBTransaction>();
  readonly #opening = new Set<(error: Error) => void>();
  constructor(
    private readonly factory: () => IDBFactory | undefined = () =>
      globalThis.indexedDB,
    private readonly databaseName = 'querydock-local-drafts',
    private readonly timeoutMs = 10_000,
  ) {}
  async load(): Promise<QueryDockDraftWorkspace | null> {
    const result = stored(
      await this.#transaction('readonly', (store, done) => {
        const request = store.get(KEY);
        request.onsuccess = () => done(request.result);
      }),
    );
    this.#revision = result?.revision ?? 0;
    return result?.workspace ?? null;
  }
  async save(workspace: QueryDockDraftWorkspace): Promise<void> {
    const detached = validateDraftWorkspace(workspace);
    const expected = this.#revision;
    if (expected === undefined)
      throw new Error('Load draft storage before saving.');
    if (expected === Number.MAX_SAFE_INTEGER)
      throw new Error('Draft storage revision limit reached.');
    await this.#transaction('readwrite', (store, done, fail) => {
      const request = store.get(KEY);
      request.onsuccess = () => {
        try {
          if ((stored(request.result)?.revision ?? 0) !== expected)
            throw new DraftStorageConflictError();
          store.put({ revision: expected + 1, workspace: detached }, KEY);
          done(undefined);
        } catch (error) {
          fail(error);
        }
      };
    });
    this.#revision = expected + 1;
  }
  close(): void {
    this.#closed = true;
    for (const reject of this.#opening)
      reject(new Error('Draft storage is closed.'));
    for (const transaction of this.#transactions) {
      try {
        transaction.abort();
      } catch {
        /* A committed transaction may be awaiting its completion event. */
      }
    }
    for (const database of this.#connections) database.close();
    this.#connections.clear();
  }
  async #open(): Promise<IDBDatabase> {
    if (this.#closed) throw new Error('Draft storage is closed.');
    const factory = this.factory();
    if (!factory) throw new Error('IndexedDB is unavailable in this browser.');
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (error: Error): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.#opening.delete(fail);
        reject(error);
      };
      const timer = setTimeout(
        () => fail(new Error('Opening draft storage timed out.')),
        this.timeoutMs,
      );
      this.#opening.add(fail);
      let request: IDBOpenDBRequest;
      try {
        request = factory.open(this.databaseName, 1);
      } catch (error) {
        fail(
          error instanceof Error
            ? error
            : new Error('Draft storage could not open.'),
        );
        return;
      }
      request.onblocked = () =>
        fail(new Error('Draft storage is blocked by another browser tab.'));
      request.onerror = () =>
        fail(request.error ?? new Error('Draft storage could not open.'));
      request.onupgradeneeded = () => {
        if (settled || this.#closed) {
          request.transaction?.abort();
          return;
        }
        if (!request.result.objectStoreNames.contains(STORE))
          request.result.createObjectStore(STORE);
      };
      request.onsuccess = () => {
        const database = request.result;
        if (settled || this.#closed) {
          database.close();
          return;
        }
        settled = true;
        clearTimeout(timer);
        this.#opening.delete(fail);
        this.#connections.add(database);
        database.onversionchange = () => database.close();
        resolve(database);
      };
    });
  }
  async #transaction(
    mode: IDBTransactionMode,
    operation: (
      store: IDBObjectStore,
      done: (result: unknown) => void,
      fail: (error: unknown) => void,
    ) => void,
  ): Promise<unknown> {
    const database = await this.#open();
    try {
      if (this.#closed) throw new Error('Draft storage is closed.');
      return await new Promise((resolve, reject) => {
        const transaction = database.transaction(STORE, mode);
        this.#transactions.add(transaction);
        let result: unknown;
        let failure: unknown;
        const timer = setTimeout(() => {
          failure = new Error('Draft storage transaction timed out.');
          transaction.abort();
        }, this.timeoutMs);
        const finish = (): void => {
          clearTimeout(timer);
          this.#transactions.delete(transaction);
        };
        transaction.oncomplete = () => {
          finish();
          resolve(result);
        };
        transaction.onabort = () => {
          finish();
          reject(
            failure ??
              transaction.error ??
              new Error('Draft storage transaction aborted.'),
          );
        };
        // Request success alone is insufficient: quota failures can abort at commit.
        transaction.onerror = () => {
          failure ??= transaction.error;
        };
        const fail = (error: unknown): void => {
          failure = error;
          transaction.abort();
        };
        try {
          operation(
            transaction.objectStore(STORE),
            (value) => {
              result = value;
            },
            fail,
          );
        } catch (error) {
          fail(error);
        }
      });
    } finally {
      this.#connections.delete(database);
      database.close();
    }
  }
}
