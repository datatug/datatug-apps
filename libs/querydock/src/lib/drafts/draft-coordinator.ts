import { computed, signal } from '@angular/core';
import type { QueryDockQuery, QueryDockSnapshot } from '../snapshot';
import { QUERY_ID } from '../snapshot';
import { exportSnapshot, validateSnapshot } from '../snapshot-codec';
import type { QueryDockDraftRepository } from './indexeddb-repository';
import {
  freezeDraftWorkspace,
  validateDraftWorkspace,
  type QueryDockDraftWorkspace,
} from './workspace';

export const LOCAL_DRAFT_NOTICE =
  'Saved only in this browser. Browser cleanup and private browsing may remove drafts. There is no cross-device backup; download JSON to keep a copy.';
export type DraftSavePhase =
  'loading' | 'saving' | 'saved' | 'error' | 'disposed';
export interface DraftSaveStatus {
  readonly phase: DraftSavePhase;
  readonly message: string;
}
/** A filename/content pair for the UI's download action; creates no URL or side effect. */
export interface DraftDownload {
  readonly fileName: string;
  readonly mediaType: 'application/json';
  readonly content: string;
}
/** Explicit mutations drive zoneless signals and a serialized, coalescing autosave queue. */
export class QueryDockDraftCoordinator {
  readonly #workspace;
  readonly #status = signal<DraftSaveStatus>({
    phase: 'loading',
    message: 'Loading browser drafts…',
  });
  readonly #lastSaved = signal<QueryDockDraftWorkspace | null>(null);
  readonly workspace;
  readonly status = this.#status.asReadonly();
  readonly lastSavedWorkspace = this.#lastSaved.asReadonly();
  readonly activeDraft;
  readonly activeQuery;
  readonly notice = LOCAL_DRAFT_NOTICE;
  #initialized = false;
  #disposed = false;
  #loading: Promise<boolean> | undefined;
  #initializing: Promise<void> | undefined;
  #saving: Promise<void> | undefined;
  #revision = 1;
  #savedRevision = 0;
  #readFailed = false;
  constructor(
    private readonly repository: QueryDockDraftRepository,
    initialSnapshot: QueryDockSnapshot,
    private readonly newId: () => string = () => crypto.randomUUID(),
  ) {
    const id = this.#id();
    this.#workspace = signal(
      freezeDraftWorkspace(
        validateDraftWorkspace({
          format: 'querydock-drafts/1',
          drafts: [{ id, snapshot: initialSnapshot }],
          activeFiddleId: id,
        }),
      ),
    );
    this.workspace = this.#workspace.asReadonly();
    this.activeDraft = computed(() => {
      const workspace = this.#workspace();
      const active = workspace.drafts.find(
        (draft) => draft.id === workspace.activeFiddleId,
      );
      if (!active) throw new Error('Active local draft is unavailable.');
      return active;
    });
    this.activeQuery = computed(() => {
      const snapshot = this.activeDraft().snapshot;
      return snapshot.queries.find(
        (query) => query.id === snapshot.activeQueryId,
      ) as QueryDockQuery;
    });
  }
  /** Call before enabling edit controls. Concurrent callers share the same restore. */
  initialize(): Promise<void> {
    this.#alive();
    if (this.#initializing) return this.#initializing;
    if (this.#initialized && !this.#loading) return Promise.resolve();
    const pending = (this.#loading ?? this.#load())
      .then(() => undefined)
      .finally(() => {
        this.#initializing = undefined;
      });
    this.#initializing = pending;
    return pending;
  }
  /** Explicit destructive restore. True means stored data was applied; false keeps recovery buffers necessary. */
  reloadStored(): Promise<boolean> {
    this.#alive();
    if (this.#saving)
      throw new Error('Wait for the current save before reloading drafts.');
    if (this.#loading) return this.#loading;
    return this.#load();
  }
  #load(): Promise<boolean> {
    this.#status.set({ phase: 'loading', message: 'Loading browser drafts…' });
    const pending = (async () => {
      try {
        const restored = await this.repository.load();
        if (this.#disposed) return false;
        if (restored) {
          const valid = freezeDraftWorkspace(validateDraftWorkspace(restored));
          this.#workspace.set(valid);
          this.#revision++;
          this.#savedRevision = this.#revision;
          this.#lastSaved.set(valid);
          this.#status.set({
            phase: 'saved',
            message: 'Saved only in this browser',
          });
        }
        this.#readFailed = false;
        this.#initialized = true;
        if (!restored) {
          this.#savedRevision = 0;
          this.#lastSaved.set(null);
          this.#revision++;
        }
        return Boolean(restored);
      } catch (error) {
        if (this.#disposed) return false;
        this.#initialized = true;
        this.#readFailed = true;
        this.#failure(
          error,
          'Could not restore browser drafts. Download JSON to protect your in-memory draft; retry loading before saving.',
        );
        return false;
      }
    })().finally(() => {
      this.#loading = undefined;
      if (
        !this.#disposed &&
        !this.#readFailed &&
        this.#savedRevision !== this.#revision
      )
        this.#schedule();
    });
    this.#loading = pending;
    return pending;
  }
  createFiddle(snapshot: QueryDockSnapshot): string {
    this.#editable();
    const id = this.#id(this.#workspace().drafts.map((draft) => draft.id));
    this.#change({
      ...this.#workspace(),
      drafts: [...this.#workspace().drafts, { id, snapshot }],
      activeFiddleId: id,
    });
    return id;
  }
  renameFiddle(id: string, title: string): void {
    this.#replace(id, (snapshot) => ({ ...snapshot, title }));
  }
  duplicateFiddle(id: string, title?: string): string {
    this.#editable();
    const source = this.#draft(id).snapshot;
    return this.createFiddle({ ...source, title: title ?? source.title });
  }
  /** The final row requires an explicit validated replacement; never publishes an empty workspace. */
  deleteFiddle(id: string, replacement?: QueryDockSnapshot): void {
    this.#editable();
    this.#draft(id);
    const current = this.#workspace();
    if (current.drafts.length === 1 && !replacement)
      throw new Error(
        'Keep at least one local fiddle. Create a replacement before deleting the last one.',
      );
    const index = current.drafts.findIndex((draft) => draft.id === id);
    const drafts = current.drafts.length === 1
      ? [{
          id: this.#id(current.drafts.map((draft) => draft.id)),
          snapshot: validateSnapshot(replacement),
        }]
      : current.drafts.filter((draft) => draft.id !== id);
    this.#change({
      ...current,
      drafts,
      activeFiddleId:
        current.activeFiddleId === id
          ? drafts[Math.min(index, drafts.length - 1)].id
          : current.activeFiddleId,
    });
  }
  selectFiddle(id: string): void {
    this.#editable();
    this.#draft(id);
    if (this.#workspace().activeFiddleId !== id)
      this.#change({ ...this.#workspace(), activeFiddleId: id });
  }
  /** Full validated replacement supports schema/seed/engine/parameter editor updates. */
  updateSnapshot(
    snapshot: QueryDockSnapshot,
    id = this.activeDraft().id,
  ): void {
    this.#replace(id, () => snapshot);
  }
  createQuery(
    name: string,
    sql = '',
    fiddleId = this.activeDraft().id,
  ): string {
    this.#editable();
    const snapshot = this.#draft(fiddleId).snapshot;
    const id = this.#id(snapshot.queries.map((query) => query.id));
    this.#replace(fiddleId, () => ({
      ...snapshot,
      queries: [...snapshot.queries, { id, name, sql, parameters: {} }],
      activeQueryId: id,
    }));
    return id;
  }
  renameQuery(
    id: string,
    name: string,
    fiddleId = this.activeDraft().id,
  ): void {
    this.#queryChange(fiddleId, id, (query) => ({ ...query, name }));
  }
  duplicateQuery(
    id: string,
    name?: string,
    fiddleId = this.activeDraft().id,
  ): string {
    this.#editable();
    const snapshot = this.#draft(fiddleId).snapshot;
    const source = this.#query(snapshot, id);
    const duplicateId = this.#id(snapshot.queries.map((query) => query.id));
    this.#replace(fiddleId, () => ({
      ...snapshot,
      queries: [
        ...snapshot.queries,
        { ...source, id: duplicateId, name: name ?? source.name },
      ],
      activeQueryId: duplicateId,
    }));
    return duplicateId;
  }
  deleteQuery(id: string, fiddleId = this.activeDraft().id): void {
    this.#editable();
    const snapshot = this.#draft(fiddleId).snapshot;
    this.#query(snapshot, id);
    if (snapshot.queries.length === 1)
      throw new Error('Keep at least one query in each fiddle.');
    const queries = snapshot.queries.filter((query) => query.id !== id);
    this.#replace(fiddleId, () => ({
      ...snapshot,
      queries,
      activeQueryId:
        snapshot.activeQueryId === id ? queries[0].id : snapshot.activeQueryId,
    }));
  }
  selectQuery(id: string, fiddleId = this.activeDraft().id): void {
    this.#editable();
    const snapshot = this.#draft(fiddleId).snapshot;
    this.#query(snapshot, id);
    if (snapshot.activeQueryId !== id)
      this.#replace(fiddleId, () => ({ ...snapshot, activeQueryId: id }));
  }
  /** Await the queue; failures are reported by status, preserving all in-memory edits. */
  async flush(): Promise<void> {
    await this.initialize();
    this.#alive();
    if (!this.#readFailed) await this.#save();
  }
  retrySave(): Promise<void> {
    return this.flush();
  }
  downloadSnapshot(id = this.activeDraft().id): DraftDownload {
    return {
      fileName: `querydock-${id}.json`,
      mediaType: 'application/json',
      content: exportSnapshot(this.#draft(id).snapshot),
    };
  }
  /** Includes every fiddle and selection, including edits not present in lastSavedWorkspace. */
  downloadWorkspace(): DraftDownload {
    return {
      fileName: 'querydock-drafts.json',
      mediaType: 'application/json',
      content: JSON.stringify(this.#workspace()),
    };
  }
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.repository.close();
    this.#status.set({
      phase: 'disposed',
      message:
        'Draft workspace closed. Download any unsaved edits before leaving.',
    });
  }
  #id(existing: readonly string[] = []): string {
    const id = this.newId();
    if (!QUERY_ID.test(id) || existing.includes(id))
      throw new Error('Unable to create a unique local ID.');
    return id;
  }
  #alive(): void {
    if (this.#disposed) throw new Error('Draft workspace is disposed.');
  }
  #editable(): void {
    this.#alive();
    if (!this.#initialized || this.#loading)
      throw new Error(
        'Wait for browser drafts to finish loading before editing.',
      );
  }
  #draft(id: string) {
    const draft = this.#workspace().drafts.find((draft) => draft.id === id);
    if (!draft) throw new Error('Local fiddle does not exist.');
    return draft;
  }
  #query(snapshot: QueryDockSnapshot, id: string): QueryDockQuery {
    const query = snapshot.queries.find((query) => query.id === id);
    if (!query) throw new Error('Local query does not exist.');
    return query;
  }
  #queryChange(
    fiddleId: string,
    id: string,
    change: (query: QueryDockQuery) => QueryDockQuery,
  ): void {
    this.#editable();
    const snapshot = this.#draft(fiddleId).snapshot;
    this.#query(snapshot, id);
    this.#replace(fiddleId, () => ({
      ...snapshot,
      queries: snapshot.queries.map((query) =>
        query.id === id ? change(query) : query,
      ),
    }));
  }
  #replace(
    id: string,
    change: (snapshot: QueryDockSnapshot) => QueryDockSnapshot,
  ): void {
    this.#editable();
    const snapshot = validateSnapshot(change(this.#draft(id).snapshot));
    this.#change({
      ...this.#workspace(),
      drafts: this.#workspace().drafts.map((draft) =>
        draft.id === id ? { id, snapshot } : draft,
      ),
    });
  }
  #change(value: QueryDockDraftWorkspace): void {
    const valid = freezeDraftWorkspace(validateDraftWorkspace(value));
    this.#workspace.set(valid);
    this.#revision++;
    this.#schedule();
  }
  #schedule(): void {
    if (this.#readFailed || this.#disposed) return;
    this.#status.set({ phase: 'saving', message: 'Saving in this browser…' });
    queueMicrotask(() => {
      if (!this.#disposed) void this.#save();
    });
  }
  #save(): Promise<void> {
    if (this.#saving) return this.#saving;
    if (
      this.#disposed ||
      this.#loading ||
      !this.#initialized ||
      this.#readFailed ||
      this.#savedRevision === this.#revision
    )
      return Promise.resolve();
    const pending = (async () => {
      while (!this.#disposed && this.#savedRevision !== this.#revision) {
        const revision = this.#revision;
        const workspace = this.#workspace();
        this.#status.set({
          phase: 'saving',
          message: 'Saving in this browser…',
        });
        try {
          await this.repository.save(workspace);
          if (this.#disposed) return;
          this.#savedRevision = revision;
          this.#lastSaved.set(workspace);
          if (this.#revision === revision)
            this.#status.set({
              phase: 'saved',
              message: 'Saved only in this browser',
            });
        } catch (error) {
          if (!this.#disposed)
            this.#failure(
              error,
              'Not saved. Your edits remain in memory. Download JSON for recovery.',
            );
          return;
        }
      }
    })().finally(() => {
      this.#saving = undefined;
    });
    this.#saving = pending;
    return pending;
  }
  #failure(error: unknown, prefix: string): void {
    const detail =
      error instanceof Error ? error.message : 'Browser storage failed.';
    this.#status.set({ phase: 'error', message: `${prefix} ${detail}` });
  }
}
