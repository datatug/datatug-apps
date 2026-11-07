import { importTransferSnapshot } from '../snapshot-transfer';
import { computed, signal } from '@angular/core';
import { QueryDockDraftCoordinator } from '../drafts/draft-coordinator';
import type { DraftDownload } from '../drafts/draft-coordinator';
import type { QueryDockDraftRepository } from '../drafts/indexeddb-repository';
import type {
  QueryDockExecutor,
  QueryDockRunResult,
  QueryDockRunPhase,
} from '../execution';
import { QUERYDOCK_ENGINE_VERSIONS } from '../engine-versions';
import { createQueryDockExecutor } from '../browser-executor';
import { namedParameterTokens } from '../parameters';
import type {
  QueryDockEngine,
  QueryDockParameter,
  QueryDockSnapshot,
} from '../snapshot';
import { exportSnapshot, validateSnapshot } from '../snapshot-codec';
export class QueryDockWorkspaceController {
  readonly drafts: QueryDockDraftCoordinator;
  readonly snapshot;
  readonly query;
  readonly ready = signal(false);
  readonly validationError = signal('');
  readonly error = signal('');
  readonly running = signal<'query' | 'explain' | null>(null);
  readonly phase = signal<QueryDockRunPhase | null>(null);
  readonly failedPhase = signal<QueryDockRunPhase | null>(null);
  readonly result = signal<QueryDockRunResult | null>(null);
  readonly plan = signal<QueryDockRunResult | null>(null);
  readonly view = signal<'results' | 'chart' | 'plan' | 'messages'>('results');
  readonly messages = signal<readonly string[]>([]);
  readonly parameterNames;
  #executor: QueryDockExecutor | undefined;
  #generation = 0;
  #disposed = false;
  #restoreGeneration = 0;
  /** Identity for UI effects that must stop when execution is replaced or cancelled. */
  get executionGeneration(): number {
    return this.#generation;
  }
  constructor(
    repository: QueryDockDraftRepository,
    initial: QueryDockSnapshot,
    private readonly executorFactory: (
      engine: QueryDockEngine,
    ) => QueryDockExecutor = createQueryDockExecutor,
  ) {
    this.drafts = new QueryDockDraftCoordinator(repository, initial);
    this.snapshot = signal(validateSnapshot(initial));
    this.query = computed(() => {
      const value = this.snapshot();
      const query = value.queries.find(
        (query) => query.id === value.activeQueryId,
      );
      if (!query) throw new Error('Active query is unavailable.');
      return query;
    });
    this.parameterNames = computed(() => {
      let names: string[] = [];
      try {
        names = namedParameterTokens(
          this.query().sql,
          this.snapshot().engine,
        ).map((token) => token.name);
      } catch {
        /* Run reports source errors with the query pane. */
      }
      return [...new Set([...names, ...Object.keys(this.query().parameters)])];
    });
  }
  async initialize(): Promise<void> {
    await this.drafts.initialize();
    if (!this.#disposed) {
      this.snapshot.set(this.drafts.activeDraft().snapshot);
      this.ready.set(true);
    }
  }
  /** Keep invalid editor text in memory; never falsely show the older saved snapshot as current. */
  update(change: (value: QueryDockSnapshot) => QueryDockSnapshot): void {
    if (!this.ready() || this.#disposed) return;
    this.invalidate();
    const candidate = change(this.snapshot());
    this.snapshot.set(candidate);
    try {
      this.drafts.updateSnapshot(candidate);
      this.validationError.set('');
    } catch (error) {
      this.validationError.set(
        error instanceof Error ? error.message : 'Invalid snapshot.',
      );
    }
  }
  updateQuery(
    change: (
      value: QueryDockSnapshot['queries'][number],
    ) => QueryDockSnapshot['queries'][number],
  ): void {
    this.update((snapshot) => ({
      ...snapshot,
      queries: snapshot.queries.map((query) =>
        query.id === snapshot.activeQueryId ? change(query) : query,
      ),
    }));
  }
  setParameter(name: string, parameter: QueryDockParameter | undefined): void {
    this.updateQuery((query) => {
      const parameters = { ...query.parameters };
      if (parameter) parameters[name] = parameter;
      else delete parameters[name];
      return { ...query, parameters };
    });
  }
  changeEngine(engine: QueryDockEngine): void {
    this.update((snapshot) => ({
      ...snapshot,
      engine,
      engineVersion: QUERYDOCK_ENGINE_VERSIONS[engine],
    }));
  }
  /** Fiddle/tab mutations must not discard an invalid, unsaved editor buffer. */
  mutate(action: (drafts: QueryDockDraftCoordinator) => unknown): void {
    if (this.validationError())
      throw new Error(
        'Fix the invalid draft or download recovery JSON before switching.',
      );
    this.invalidate();
    action(this.drafts);
    this.snapshot.set(this.drafts.activeDraft().snapshot);
  }
  importSnapshot(source: string | Uint8Array): void {
    const snapshot = importTransferSnapshot(source);
    this.mutate((drafts) => drafts.createFiddle(snapshot));
  }
  /** True only when this request actually restored a stored workspace and remains current. */
  async reloadStored(): Promise<boolean> {
    const restoration = ++this.#restoreGeneration;
    this.invalidate();
    this.ready.set(false);
    try {
      const restored = await this.drafts.reloadStored();
      if (this.#disposed || restoration !== this.#restoreGeneration)
        return false;
      if (restored) {
        this.snapshot.set(this.drafts.activeDraft().snapshot);
        this.validationError.set('');
      }
      return restored;
    } catch (error) {
      if (!this.#disposed && restoration === this.#restoreGeneration) {
        this.error.set(
          error instanceof Error ? error.message : 'Unable to reload drafts.',
        );
        this.view.set('messages');
      }
      return false;
    } finally {
      if (!this.#disposed && restoration === this.#restoreGeneration)
        this.ready.set(true);
    }
  }
  downloadSnapshot(): DraftDownload {
    return {
      fileName: `querydock-${this.drafts.activeDraft().id}.json`,
      mediaType: 'application/json',
      content: exportSnapshot(this.snapshot()),
    };
  }
  downloadRecovery(): DraftDownload {
    if (!this.validationError()) return this.drafts.downloadWorkspace();
    return {
      fileName: 'querydock-unsaved-recovery.json',
      mediaType: 'application/json',
      content: JSON.stringify({
        workspace: this.drafts.workspace(),
        unsavedSnapshot: this.snapshot(),
        validationError: this.validationError(),
      }),
    };
  }
  invalidate(): void {
    this.#generation++;
    this.#executor?.dispose();
    this.#executor = undefined;
    this.running.set(null);
    this.phase.set(null);
    this.failedPhase.set(null);
    this.result.set(null);
    this.plan.set(null);
    this.error.set('');
  }
  cancel(): void {
    this.invalidate();
    this.messages.set(['Cancelled.']);
  }
  async run(mode?: 'explain'): Promise<void> {
    if (!this.ready() || this.#disposed) return;
    if (this.validationError()) {
      this.error.set(this.validationError());
      this.view.set('messages');
      return;
    }
    const snapshot = validateSnapshot(this.snapshot());
    this.#generation++;
    const generation = this.#generation;
    this.#executor?.dispose();
    this.error.set('');
    this.messages.set([]);
    this.failedPhase.set(null);
    if (mode) this.plan.set(null);
    else {
      this.result.set(null);
      this.plan.set(null);
    }
    this.running.set(mode ?? 'query');
    this.phase.set('initializing');
    this.view.set(mode ? 'plan' : 'results');
    try {
      this.#executor = this.executorFactory(snapshot.engine);
      const result = await this.#executor.run({
        snapshot,
        onPhase: (phase) => {
          if (
            !this.#disposed &&
            generation === this.#generation &&
            this.running()
          )
            this.phase.set(phase);
        },
        ...(mode ? { mode } : {}),
      });
      if (this.#disposed || generation !== this.#generation) return;
      if (mode) this.plan.set(result);
      else this.result.set(result);
      this.messages.set([
        `${result.engine} ${result.engineVersion} · ${result.durationMs.toFixed(1)} ms · ${result.rows.length} rows · ${result.changes} changes${result.truncated ? ' · TRUNCATED' : ''}`,
      ]);
    } catch (error) {
      if (this.#disposed || generation !== this.#generation) return;
      const failure = error as {
        pane?: string;
        line?: number;
        message?: string;
      };
      const message = `${failure.pane ?? 'engine'}${failure.line ? `:${failure.line}` : ''}: ${failure.message ?? 'Execution failed.'}`;
      this.error.set(message);
      this.failedPhase.set(
        failure.pane === 'parameters' && this.phase() === 'initializing'
          ? null
          : this.phase(),
      );
      this.messages.set([message]);
      this.view.set('messages');
    } finally {
      if (generation === this.#generation && !this.#disposed) {
        this.#executor?.dispose();
        this.#executor = undefined;
        this.running.set(null);
        this.phase.set(null);
      }
    }
  }
  dispose(): void {
    this.#disposed = true;
    this.#restoreGeneration++;
    this.invalidate();
    this.drafts.dispose();
  }
}
