import type { QueryDockSnapshot } from '@datatug/querydock';
import type { LocalWorkspaceController } from '@datatug/querydock-ui/controller';
import { signal } from '@angular/core';
import { sha256 } from './cache';
const MAX = 2 * 1024 ** 2;
interface EditorState {
  readonly snapshot: QueryDockSnapshot;
  readonly parameters: Readonly<Record<string, string>>;
  readonly mapping: string | null;
  readonly seedTable: number;
}
interface StoredEditor {
  readonly revision: number;
  readonly base: string;
  readonly generation: number;
  readonly state: EditorState;
}
const fail = (): never => {
  throw new Error('Local editor recovery is unavailable.');
};
function record(value: unknown, keys?: string[]): Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    (keys && Object.keys(value).sort().join(',') !== [...keys].sort().join(','))
  )
    return fail();
  return value as Record<string, unknown>;
}
function text(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX;
}
/** Structural validation deliberately permits invalid editable names/SQL/columns; it cannot execute them. */
export function editorState(value: unknown): EditorState {
  const serialized = JSON.stringify(value);
  if (
    typeof serialized !== 'string' ||
    serialized.length > MAX ||
    new TextEncoder().encode(serialized).byteLength > MAX
  )
    return fail();
  const raw = record(value, ['snapshot', 'parameters', 'mapping', 'seedTable']);
  const snapshot = record(raw['snapshot'], [
    'format',
    'language',
    'engine',
    'engineVersion',
    'title',
    'schemaSql',
    'seed',
    'queries',
    'activeQueryId',
  ]);
  if (
    snapshot['format'] !== 'querydock-fiddle/1' ||
    snapshot['language'] !== 'sql' ||
    !['sqlite', 'postgres', 'duckdb'].includes(String(snapshot['engine'])) ||
    !['engineVersion', 'title', 'schemaSql', 'activeQueryId'].every((key) =>
      text(snapshot[key]),
    )
  )
    return fail();
  const queries = snapshot['queries'];
  if (!Array.isArray(queries) || !queries.length || queries.length > 128)
    return fail();
  const ids = new Set<string>();
  for (const input of queries) {
    const query = record(input, ['id', 'name', 'sql', 'parameters']);
    if (
      !text(query['id']) ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(query['id']) ||
      ids.has(query['id']) ||
      !text(query['name']) ||
      !text(query['sql'])
    )
      return fail();
    ids.add(query['id']);
    const parameters = record(query['parameters']);
    if (Object.keys(parameters).length > 256) return fail();
    for (const [name, input] of Object.entries(parameters)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(name)) return fail();
      const parameter = record(input, ['type', 'value']);
      const type = parameter['type'],
        val = parameter['value'];
      if (!(
        (type === 'string' && text(val)) ||
        (type === 'number' &&
          typeof val === 'number' &&
          Number.isFinite(val)) ||
        (type === 'boolean' && typeof val === 'boolean') ||
        (type === 'null' && val === null)
      ))
        return fail();
    }
  }
  if (!ids.has(String(snapshot['activeQueryId']))) return fail();
  const seed = record(snapshot['seed']);
  if (seed['format'] === 'sql') {
    record(seed, ['format', 'sql']);
    if (!text(seed['sql'])) return fail();
  } else {
    record(seed, ['format', 'tables']);
    if (
      !['json', 'csv'].includes(String(seed['format'])) ||
      !Array.isArray(seed['tables']) ||
      seed['tables'].length > 128
    )
      return fail();
    for (const input of seed['tables']) {
      const table = record(input, ['table', 'fileName', 'content', 'columns']);
      if (
        !['table', 'fileName', 'content'].every((key) => text(table[key])) ||
        !Array.isArray(table['columns']) ||
        table['columns'].length > 1000 ||
        !table['columns'].every(text)
      )
        return fail();
    }
  }
  const parameters = record(raw['parameters']);
  if (
    Object.keys(parameters).length > 256 ||
    Object.entries(parameters).some(
      ([key, value]) =>
        !/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(key) || !text(value),
    ) ||
    !(raw['mapping'] === null || text(raw['mapping'])) ||
    !Number.isSafeInteger(raw['seedTable']) ||
    Number(raw['seedTable']) < 0 ||
    Number(raw['seedTable']) > 127
  )
    return fail();
  return raw as unknown as EditorState;
}
/** Separate from portable valid drafts: stores local-only invalid input with atomic cross-tab CAS. */
export class EditorRepository {
  #revision = 0;
  #loaded = false;
  #closed = false;
  #database: IDBDatabase | undefined;
  constructor(
    private readonly factory: IDBFactory | undefined = globalThis.indexedDB,
  ) {}
  async transaction(
    write?: Omit<StoredEditor, 'revision'>,
  ): Promise<StoredEditor | undefined> {
    if (this.#closed || (write && !this.#loaded)) return fail();
    return new Promise((resolve, reject) => {
      let database: IDBDatabase | undefined,
        transaction: IDBTransaction | undefined,
        result: StoredEditor | undefined,
        settled = false;
      const finish = (error?: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        database?.close();
        this.#database = undefined;
        if (error)
          reject(new Error('Local editor recovery could not be saved.'));
        else {
          this.#loaded = true;
          this.#revision = result?.revision ?? 0;
          resolve(result);
        }
      };
      const timer = setTimeout(() => {
        try {
          transaction?.abort();
        } catch {
          /* Already completed. */
        }
        finish(new Error());
      }, 10_000);
      if (!this.factory) {
        finish(new Error());
        return;
      }
      const opening = this.factory.open('querydock-editor-recovery', 1);
      opening.onupgradeneeded = () =>
        opening.result.createObjectStore('editor');
      opening.onerror = opening.onblocked = () => finish(new Error());
      opening.onsuccess = () => {
        database = opening.result;
        if (settled || this.#closed) {
          database.close();
          finish(new Error());
          return;
        }
        this.#database = database;
        transaction = database.transaction(
          'editor',
          write ? 'readwrite' : 'readonly',
        );
        transaction.oncomplete = () => finish();
        transaction.onerror = transaction.onabort = () => finish(new Error());
        const store = transaction.objectStore('editor');
        const request = store.get('current');
        request.onerror = () => finish(new Error());
        request.onsuccess = () => {
          try {
            if (request.result !== undefined) {
              const current = record(request.result, [
                'revision',
                'base',
                'generation',
                'state',
              ]);
              if (
                !Number.isSafeInteger(current['revision']) ||
                Number(current['revision']) < 1 ||
                !/^[a-f0-9]{64}$/.test(String(current['base'])) ||
                !Number.isSafeInteger(current['generation']) ||
                Number(current['generation']) < 0
              )
                return fail();
              result = {
                revision: Number(current['revision']),
                base: String(current['base']),
                generation: Number(current['generation']),
                state: editorState(current['state']),
              };
            }
            if (write) {
              if (
                (result?.revision ?? 0) !== this.#revision ||
                this.#revision === Number.MAX_SAFE_INTEGER
              )
                return fail();
              result = {
                ...write,
                state: editorState(write.state),
                revision: this.#revision + 1,
              };
              store.put(result, 'current');
            }
          } catch {
            transaction?.abort();
          }
        };
      };
    });
  }
  close(): void {
    this.#closed = true;
    this.#database?.close();
  }
}
export class OfflineEditor {
  readonly status = signal<'loading' | 'saving' | 'saved' | 'error'>('loading');
  readonly generation = signal(0);
  #initialized = false;
  #disposed = false;
  #saving: Promise<boolean> | undefined;
  #savedIdentity = '';
  #recovery = '';
  #observedIdentity = '';
  constructor(
    readonly controller: LocalWorkspaceController,
    private readonly repository = new EditorRepository(),
  ) {}
  capture(): EditorState {
    return editorState(
      JSON.parse(
        JSON.stringify({
          snapshot: this.controller.snapshot(),
          parameters: this.controller.parameterBuffers(),
          mapping: this.controller.mappingBuffer(),
          seedTable: this.controller.seedTableIndex(),
        }),
      ),
    );
  }
  identity(): string {
    return JSON.stringify([
      this.controller.workspace.drafts.workspace(),
      this.capture(),
    ]);
  }
  changed(input = false): void {
    if (this.#disposed) return;
    // Native input also fences an A-to-B-to-A edit before a signal effect runs.
    if (input) this.generation.update((value) => value + 1);
    try {
      const identity = this.identity();
      if (!input && identity === this.#observedIdentity) return;
      this.#observedIdentity = identity;
      if (!input) this.generation.update((value) => value + 1);
      if (this.#initialized) void this.flush();
    } catch {
      this.status.set('error');
    }
  }
  async initialize(): Promise<void> {
    try {
      const generation = this.generation(),
        identity = this.identity();
      this.#observedIdentity = identity;
      const current = () =>
        !this.#disposed &&
        generation === this.generation() &&
        identity === this.identity();
      const stored = await this.repository.transaction();
      if (this.#disposed) return;
      if (stored) this.#recovery = JSON.stringify(stored, null, 2);
      const base = await this.base();
      // Recovery is an asynchronous replacement: preserve live edits and the
      // stored recovery separately if any input/context changed while reading.
      if (!current()) {
        if (!this.#disposed) this.status.set('error');
        return;
      }
      if (stored) {
        if (stored.base !== base) return fail();
        this.controller.workspace.update(() => stored.state.snapshot);
        this.controller.seedTableIndex.set(stored.state.seedTable);
        this.controller.parameterBuffers.set(stored.state.parameters);
        this.controller.parameterErrors.set(
          Object.fromEntries(
            Object.entries(stored.state.parameters)
              .filter(
                ([key, value]) =>
                  this.controller.query().parameters[key]?.type === 'number' &&
                  (!value.trim() || !Number.isFinite(Number(value))),
              )
              .map(([key]) => [key, this.controller.t('invalidNumber')]),
          ),
        );
        this.controller.mappingBuffer.set(stored.state.mapping);
        this.controller.mappingError.set(
          stored.state.mapping === null ? '' : this.controller.t('columns'),
        );
        this.generation.set(stored.generation);
      }
      this.#initialized = true;
      this.#savedIdentity = this.identity();
      this.#observedIdentity = this.#savedIdentity;
      this.status.set('saved');
    } catch {
      if (!this.#disposed) this.status.set('error');
    }
  }
  async base(): Promise<string> {
    return sha256(
      new TextEncoder().encode(
        JSON.stringify(this.controller.workspace.drafts.workspace()),
      ),
    );
  }
  async flush(): Promise<boolean> {
    if (!this.#initialized || this.#disposed) return false;
    if (this.#saving) return this.#saving;
    this.#saving = this.save();
    try {
      return await this.#saving;
    } finally {
      this.#saving = undefined;
      if (
        !this.#disposed &&
        this.status() !== 'error' &&
        this.#savedIdentity !== this.identity()
      )
        void this.flush();
    }
  }
  private async save(): Promise<boolean> {
    try {
      this.status.set('saving');
      const generation = this.generation(),
        identity = this.identity(),
        state = this.capture();
      await this.controller.workspace.drafts.flush();
      const drafts = this.controller.workspace.drafts;
      if (
        drafts.status().phase !== 'saved' ||
        JSON.stringify(drafts.workspace()) !==
          JSON.stringify(drafts.lastSavedWorkspace())
      )
        return fail();
      const base = await this.base();
      if (
        generation !== this.generation() ||
        identity !== this.identity() ||
        this.#disposed
      ) {
        this.status.set('saved');
        return false;
      }
      await this.repository.transaction({ base, generation, state });
      this.#savedIdentity = identity;
      this.status.set('saved');
      return generation === this.generation() && identity === this.identity();
    } catch {
      this.status.set('error');
      return false;
    }
  }
  async canReload(): Promise<boolean> {
    try {
      const generation = this.generation(),
        identity = this.identity();
      const safe = () =>
        !this.controller.workspace.running() &&
        !this.controller.workspace.validationError() &&
        !this.controller.hasParameterError() &&
        !this.#disposed;
      if (!safe() || !(await this.flush())) return false;
      return (
        safe() &&
        generation === this.generation() &&
        identity === this.identity() &&
        identity === this.#savedIdentity &&
        this.status() === 'saved'
      );
    } catch {
      this.status.set('error');
      return false;
    }
  }

  downloadStoredRecovery(): void {
    if (!this.#recovery || this.status() !== 'error') return;
    const url = URL.createObjectURL(
      new Blob([this.#recovery], { type: 'application/json' }),
    );
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'querydock-stored-editor-recovery.json';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
  dispose(): void {
    this.#disposed = true;
    this.repository.close();
  }
}
