import { assertSafeAuthLocation } from './publishing/auth-location';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  EnvironmentInjector,
  HostListener,
  InjectionToken,
  computed,
  inject,
  signal,
  effect,
  untracked,
} from '@angular/core';
import {
  AlertController,
  IonApp,
  IonButton,
  IonButtons,
  IonCard,
  IonCardContent,
  IonCheckbox,
  IonContent,
  IonFooter,
  IonHeader,
  IonInput,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonSelect,
  IonSelectOption,
  IonSegment,
  IonSegmentButton,
  IonSpinner,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';
import {
  IndexedDbQueryDockDraftRepository,
  QUERYDOCK_ENGINE_VERSIONS,
  type QueryDockEngine,
  type QueryDockParameter,
  type QueryDockSeed,
  exportSnapshot,
  snapshotDigest,
} from '@datatug/querydock';
import { QueryDockWorkspaceController } from '@datatug/querydock';
import { importSeedFile } from '@datatug/querydock';
import { resultCellText, resultGridRows } from '@datatug/querydock';
import { SqlEditorComponent } from '@datatug/query-ui/sql-editor';
import { ResultsGridComponent } from '@datatug/query-ui/results-grid';
import { columnKind, resultColumnDef } from '@datatug/query-ui/result-data';
import { resultCsvText } from '@datatug/query-ui/csv';
import { iframeMarkup } from './embed/route';
import { blankSnapshot, SAMPLE_SNAPSHOT } from './sample';
import { LABELS, RUSSIAN_GRID_TEXT, type LabelKey } from './labels';
import { localCategoryBars } from './local-chart';
import { QueryDockPublicationCoordinator } from './publishing/coordinator';
import { IndexedDbPublicationMetadata } from './publishing/metadata';
import {
  PUBLIC_ID,
  readPublication,
  PublicationApiError,
} from './publishing/api';
import type {
  PublicationMetadataRepository,
  PublicationSession,
  PublicationReceipt,
  PendingDeletion,
} from './publishing/contracts';
import { PUBLICATION_LABELS, type PublicationLabel } from './publishing/labels';
export const QUERYDOCK_PUBLICATION_REPOSITORY =
  new InjectionToken<PublicationMetadataRepository>(
    'QUERYDOCK_PUBLICATION_REPOSITORY',
    { providedIn: 'root', factory: () => new IndexedDbPublicationMetadata() },
  );
export const QUERYDOCK_LOGIN = new InjectionToken<
  (language: string) => Promise<PublicationSession | null>
>('QUERYDOCK_LOGIN', {
  providedIn: 'root',
  factory: () => {
    const injector = inject(EnvironmentInjector);
    return async (language: string) => {
      assertSafeAuthLocation(language);
      const { openQueryDockLogin } = await import('./publishing/login-modal');
      return openQueryDockLogin(injector, language);
    };
  },
});
export const QUERYDOCK_WORKSPACE =
  new InjectionToken<QueryDockWorkspaceController>('QUERYDOCK_WORKSPACE', {
    providedIn: 'root',
    factory: () =>
      new QueryDockWorkspaceController(
        new IndexedDbQueryDockDraftRepository(),
        SAMPLE_SNAPSHOT,
      ),
  });
@Component({
  selector: 'querydock-root',
  imports: [
    IonApp,
    IonButton,
    IonButtons,
    IonCard,
    IonCardContent,
    IonCheckbox,
    IonContent,
    IonFooter,
    IonHeader,
    IonInput,
    IonItem,
    IonItemDivider,
    IonLabel,
    IonSelect,
    IonSelectOption,
    IonSegment,
    IonSegmentButton,
    IonSpinner,
    IonTitle,
    IonToolbar,
    SqlEditorComponent,
    ResultsGridComponent,
  ],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App {
  readonly workspace = inject(QUERYDOCK_WORKSPACE);
  readonly #login = inject(QUERYDOCK_LOGIN);
  readonly #publicationRepository = inject(QUERYDOCK_PUBLICATION_REPOSITORY);
  #session: PublicationSession | null = null;
  #publicRead = 0;
  #publicReadController: AbortController | undefined;
  readonly signedIn = signal(false);
  readonly publication = new QueryDockPublicationCoordinator(
    this.#publicationRepository,
    {
      context: () => ({
        localId: this.workspace.drafts.workspace().activeFiddleId,
        snapshot: this.snapshot(),
        bufferKey: JSON.stringify([
          this.parameterBuffers(),
          this.parameterErrors(),
          this.mappingBuffer(),
          this.mappingError(),
        ]),
        valid:
          this.workspace.ready() &&
          !this.workspace.validationError() &&
          !this.hasParameterError(),
      }),
      session: () => this.#session,
      login: async () => {
        this.#session = await this.#login(this.locale());
        this.signedIn.set(!!this.#session);
        return this.#session;
      },
    },
  );
  readonly recoveredPublications = computed(() => {
    const data = this.publication.currentMetadata();
    return (data.publications ?? []).filter(
      (p) => !Object.values(data.receipts).some((r) => r.id === p.receipt.id),
    );
  });
  readonly publicNotice = signal('');
  readonly copiedLink = signal('');
  readonly pendingDeletions = computed(() =>
    Object.entries(this.publication.metadata()).flatMap(([localId, data]) =>
      data.deletions.map((value) => ({ ...value, localId })),
    ),
  );
  readonly #alerts = inject(AlertController);
  readonly locale = signal<'en' | 'ru'>(
    document.documentElement.lang === 'ru' ? 'ru' : 'en',
  );
  readonly engines = QUERYDOCK_ENGINE_VERSIONS;
  readonly engineNames = ['postgres', 'sqlite', 'duckdb'] as const;
  readonly snapshot = this.workspace.snapshot;
  readonly query = this.workspace.query;
  readonly seedTableIndex = signal(0);
  readonly actionError = signal('');
  readonly parameterErrors = signal<Readonly<Record<string, string>>>({});
  readonly parameterBuffers = signal<Readonly<Record<string, string>>>({});
  readonly mappingBuffer = signal<string | null>(null);
  readonly mappingError = signal('');
  readonly safeCsv = signal(true);
  readonly categoryIndex = signal(-1);
  readonly measureIndex = signal(-1);
  readonly tableSeed = computed(() => {
    const seed = this.snapshot().seed;
    return seed.format === 'sql'
      ? null
      : (seed.tables[this.seedTableIndex()] ?? null);
  });
  readonly seedSource = computed(() => {
    const seed = this.snapshot().seed;
    return seed.format === 'sql' ? seed.sql : (this.tableSeed()?.content ?? '');
  });
  readonly columnsText = computed(
    () =>
      this.mappingBuffer() ?? JSON.stringify(this.tableSeed()?.columns ?? []),
  );
  readonly schemaTables = computed(
    () => (this.workspace.result() ?? this.workspace.plan())?.schema,
  );
  readonly gridColumns = computed(
    () =>
      this.workspace.result()?.columns.map((column, index) => ({
        ...resultColumnDef(column, `c${index}`),
        // Native decimal/date text must not pass through Number/Date locale formatting.
        valueFormatter: (params: { value: unknown }) =>
          params.value == null ? 'NULL' : String(params.value),
        filter: false,
        sortable: !['number', 'date', 'datetime'].includes(
          columnKind(column.type),
        ),
      })) ?? [],
  );
  readonly gridRows = computed(() => {
    const result = this.workspace.result();
    return result ? resultGridRows(result) : [];
  });
  readonly gridLocale = computed(() =>
    this.locale() === 'ru' ? RUSSIAN_GRID_TEXT : undefined,
  );
  readonly categoryOptions = computed(() =>
    (this.workspace.result()?.columns ?? [])
      .map((column, index) => ({ ...column, index }))
      .filter((column) => columnKind(column.type) === 'text'),
  );
  readonly measureOptions = computed(() =>
    (this.workspace.result()?.columns ?? [])
      .map((column, index) => ({ ...column, index }))
      .filter((column) => columnKind(column.type) === 'number'),
  );
  readonly chart = computed(() =>
    localCategoryBars(
      this.workspace.result(),
      this.categoryIndex() < 0
        ? (this.categoryOptions()[0]?.index ?? -1)
        : this.categoryIndex(),
      this.measureIndex() < 0
        ? (this.measureOptions()[0]?.index ?? -1)
        : this.measureIndex(),
    ),
  );
  readonly chartMaximum = computed(() =>
    Math.max(1, ...(this.chart()?.map((bar) => bar.value) ?? [])),
  );
  readonly planText = computed(
    () =>
      this.workspace
        .plan()
        ?.rows.map((row) => row.map(resultCellText).join('\t'))
        .join('\n') ?? '',
  );
  readonly hasParameterError = computed(
    () =>
      Object.keys(this.parameterErrors()).length > 0 || !!this.mappingError(),
  );
  readonly saveLabel = computed(() => {
    if (this.workspace.validationError() || this.hasParameterError())
      return this.t('unsaved');
    const phase = this.workspace.drafts.status().phase;
    return this.t(
      phase === 'saved'
        ? 'saved'
        : phase === 'saving'
          ? 'saving'
          : phase === 'loading'
            ? 'loading'
            : 'unsaved',
    );
  });
  constructor() {
    void this.workspace.initialize().then(() => this.openRoute());
    void this.publication.initialize();
    effect(() => {
      this.workspace.ready();
      this.snapshot();
      this.workspace.drafts.workspace();
      this.workspace.validationError();
      this.hasParameterError();
      untracked(() => {
        this.publication.contextChanged();
        this.copiedLink.set('');
      });
    });
    effect(() => {
      const url = this.publication.shareReceipt()?.canonicalUrl;
      untracked(() => {
        if (this.copiedLink() !== url) this.copiedLink.set('');
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.#publicRead++;
      this.#publicReadController?.abort();
      this.workspace.dispose();
      this.publication.dispose();
    });
  }
  engineLoadingText(): string {
    const engine = this.snapshot().engine;
    const name =
      engine === 'postgres'
        ? 'PostgreSQL'
        : engine === 'duckdb'
          ? 'DuckDB'
          : 'SQLite';
    return this.locale() === 'ru'
      ? `Загрузка движка ${name}…`
      : `Loading ${name} engine…`;
  }
  p(key: PublicationLabel): string {
    return PUBLICATION_LABELS[this.locale()][key];
  }
  async signOutOnline(): Promise<void> {
    this.publication.accountChanged();
    this.#session = null;
    this.signedIn.set(false);
    try {
      const { signOutPublication } =
        await import('./publishing/firebase-session');
      await signOutPublication();
    } catch {
      this.publicNotice.set('Sign-out failed. Browser edits are unchanged.');
    }
  }
  saveOnline(): void {
    void this.publication.save(() => this.confirm(this.p('unlisted')));
  }
  async shareOnline(embed = false): Promise<void> {
    this.publicNotice.set('');
    try {
      const frame = this.snapshot(),
        localId = this.workspace.drafts.workspace().activeFiddleId;
      if (this.workspace.validationError() || this.hasParameterError())
        throw new Error(this.p('needsSave'));
      const saved = this.publication.shareReceipt();
      if (!saved) throw new Error(this.p('needsSave'));
      if (
        (await snapshotDigest(frame)) !== saved.digest ||
        exportSnapshot(frame) !== exportSnapshot(this.snapshot()) ||
        localId !== this.workspace.drafts.workspace().activeFiddleId ||
        this.hasParameterError() ||
        this.workspace.validationError()
      )
        throw new Error(this.p('needsSave'));
      await navigator.clipboard.writeText(
        embed
          ? iframeMarkup(saved.canonicalUrl, frame.title)
          : saved.canonicalUrl,
      );
      this.copiedLink.set(saved.canonicalUrl);
      this.publicNotice.set(this.p(embed ? 'embedCopied' : 'copied'));
    } catch (error) {
      this.publicNotice.set(
        error instanceof Error ? error.message : this.t('failed'),
      );
    }
  }
  forkLocally(): void {
    const source = this.publication.shareReceipt() ?? this.latestReceipt();
    if (!source) return;
    let id: string | undefined;
    this.mutate((drafts) => {
      id = drafts.createFiddle(this.snapshot());
    });
    if (id) {
      void this.publication.setSource(id, source).then(
        () => this.publicNotice.set(this.p('forked')),
        (error) => this.publicNotice.set(String(error)),
      );
    }
  }
  readonly deleteConfirmation = () => this.confirm(this.p('deleteConfirm'));
  deleteOnline(): void {
    const saved = this.latestReceipt();
    if (saved)
      void this.publication.delete(
        this.workspace.drafts.workspace().activeFiddleId,
        saved.id,
        () => this.confirm(this.p('deleteConfirm')),
      );
    else this.publicNotice.set(this.p('signIn'));
  }
  retryDeletion(pending: PendingDeletion & { localId: string }): void {
    void this.publication.delete(pending.localId, pending.id, () =>
      this.confirm(this.p('deleteConfirm')),
    );
  }
  resolveRevision(): void {
    const saved = this.latestReceipt();
    if (saved)
      void this.publication.refreshBase(saved.id, (revision) =>
        this.confirm(
          this.locale() === 'ru'
            ? `Использовать ревизию ${revision} как основу следующего сохранения? Локальные правки останутся.`
            : `Use revision ${revision} as the next append base? Your local edits remain unchanged.`,
        ),
      );
  }
  async openRoute(): Promise<void> {
    const route =
      /^\/sql\/([A-Za-z0-9_-]{16,128})(?:\/([1-9][0-9]*))?\/?$/.exec(
        location.pathname,
      );
    if (route)
      await this.openPublic(route[1], route[2] ? Number(route[2]) : undefined);
  }
  async openPublic(id: string, revision?: number): Promise<void> {
    if (!PUBLIC_ID.test(id)) return;
    if (
      !this.workspace.ready() ||
      this.workspace.validationError() ||
      this.hasParameterError()
    ) {
      this.publicNotice.set(this.t('editInvalid'));
      return;
    }
    const generation = ++this.#publicRead;
    this.#publicReadController?.abort();
    const controller = (this.#publicReadController = new AbortController());
    const localId = this.workspace.drafts.workspace().activeFiddleId,
      before = exportSnapshot(this.snapshot());
    try {
      await this.publication.initialize();
      const saved = await readPublication(
        id,
        revision,
        fetch,
        controller.signal,
      );
      if (
        generation !== this.#publicRead ||
        !this.workspace.ready() ||
        this.workspace.validationError() ||
        this.hasParameterError() ||
        localId !== this.workspace.drafts.workspace().activeFiddleId ||
        before !== exportSnapshot(this.snapshot())
      )
        throw new Error(
          'Draft changed while loading. Your edits are preserved.',
        );
      this.publication.markAvailable(saved.receipt.id);
      const savedJson = exportSnapshot(saved.snapshot);
      const existing = this.workspace.drafts
        .workspace()
        .drafts.find((draft) => {
          const data = this.publication.metadata()[draft.id];
          const known = [
            ...(data?.source ? [data.source] : []),
            ...Object.values(data?.receipts ?? {}),
          ];
          return (
            known.some(
              (r) =>
                r.id === saved.receipt.id &&
                r.revision === saved.receipt.revision &&
                r.digest === saved.receipt.digest,
            ) && exportSnapshot(draft.snapshot) === savedJson
          );
        });
      let created = '';
      this.workspace.mutate((drafts) => {
        if (existing) {
          created = existing.id;
          drafts.selectFiddle(existing.id);
        } else created = drafts.createFiddle(saved.snapshot);
      });
      this.resetTransitionBuffers();
      if (!existing) await this.publication.setSource(created, saved.receipt);
      this.publicNotice.set(
        `${this.p('source')}: ${saved.receipt.id}/${saved.receipt.revision}`,
      );
    } catch (error) {
      if (generation !== this.#publicRead) return;
      if (error instanceof PublicationApiError && error.status === 404)
        this.publication.markUnavailable(id);
      let unchanged = false;
      try {
        unchanged =
          localId === this.workspace.drafts.workspace().activeFiddleId &&
          before === exportSnapshot(this.snapshot());
      } catch {
        /* Invalid late edits are retained without an unrelated read error. */
      }
      if (unchanged) this.publicNotice.set(this.p('unavailable'));
    }
  }
  latestReceipt(): PublicationReceipt | undefined {
    const data = this.publication.currentMetadata(),
      uid = this.#session?.uid;
    if (uid)
      return (
        (Object.hasOwn(data.receipts, uid) ? data.receipts[uid] : undefined) ??
        data.source
      );
    return data.source ?? Object.values(data.receipts)[0];
  }
  t(key: LabelKey): string {
    return LABELS[this.locale()][key];
  }
  setLocale(value: string): void {
    if (value === 'en' || value === 'ru') {
      this.locale.set(value);
      document.documentElement.lang = value;
    }
  }
  async confirm(message: string): Promise<boolean> {
    const alert = await this.#alerts.create({
      header: message,
      buttons: [
        { text: this.t('cancel'), role: 'cancel' },
        { text: this.t('confirm'), role: 'confirm' },
      ],
    });
    await alert.present();
    return (await alert.onDidDismiss()).role === 'confirm';
  }
  attempt(action: () => void): void {
    this.actionError.set('');
    try {
      action();
    } catch (error) {
      this.actionError.set(
        error instanceof Error ? error.message : this.t('failed'),
      );
    }
  }
  mutate(action: Parameters<QueryDockWorkspaceController['mutate']>[0]): void {
    this.attempt(() => {
      if (this.hasParameterError()) throw new Error(this.t('editInvalid'));
      this.workspace.mutate(action);
      this.resetTransitionBuffers();
    });
  }
  private resetTransitionBuffers(): void {
    this.seedTableIndex.set(0);
    this.parameterBuffers.set({});
    this.parameterErrors.set({});
    this.mappingBuffer.set(null);
    this.mappingError.set('');
    this.categoryIndex.set(-1);
    this.measureIndex.set(-1);
  }
  createFiddle(): void {
    this.mutate((drafts) =>
      drafts.createFiddle(
        blankSnapshot(this.snapshot().engine, this.t('defaultTitle')),
      ),
    );
  }
  duplicateFiddle(): void {
    this.mutate((drafts) => drafts.duplicateFiddle(drafts.activeDraft().id));
  }
  async deleteFiddle(): Promise<void> {
    if (await this.confirm(this.t('confirmDelete')))
      this.mutate((drafts) => drafts.deleteFiddle(drafts.activeDraft().id));
  }
  selectFiddle(id: string): void {
    this.mutate((drafts) => drafts.selectFiddle(id));
  }
  renameFiddle(title: string): void {
    this.workspace.update((snapshot) => ({ ...snapshot, title }));
  }
  createQuery(): void {
    this.mutate((drafts) => drafts.createQuery(this.t('defaultQuery')));
  }
  duplicateQuery(): void {
    this.mutate((drafts) => drafts.duplicateQuery(this.query().id));
  }
  async deleteQuery(): Promise<void> {
    const id = this.query().id;
    if (await this.confirm(this.t('confirmDelete')))
      this.mutate((drafts) => drafts.deleteQuery(id));
  }
  selectQuery(id: string): void {
    this.mutate((drafts) => drafts.selectQuery(id));
  }
  renameQuery(name: string): void {
    this.workspace.updateQuery((query) => ({ ...query, name }));
  }
  setEngine(value: string): void {
    if (this.engineNames.includes(value as QueryDockEngine))
      this.workspace.changeEngine(value as QueryDockEngine);
  }
  setSchema(schemaSql: string): void {
    this.workspace.update((snapshot) => ({ ...snapshot, schemaSql }));
  }
  setQuery(sql: string): void {
    this.workspace.updateQuery((query) => ({ ...query, sql }));
  }
  async setSeedFormat(format: string): Promise<void> {
    if (
      !['sql', 'json', 'csv'].includes(format) ||
      format === this.snapshot().seed.format
    )
      return;
    if (!(await this.confirm(this.t('confirmFormat')))) return;
    this.workspace.update((snapshot) => ({
      ...snapshot,
      seed:
        format === 'sql'
          ? { format, sql: '' }
          : { format: format as 'json' | 'csv', tables: [] },
    }));
    this.seedTableIndex.set(0);
    this.mappingBuffer.set(null);
    this.mappingError.set('');
  }
  setSeedSource(content: string): void {
    this.workspace.update((snapshot) => ({
      ...snapshot,
      seed:
        snapshot.seed.format === 'sql'
          ? { format: 'sql', sql: content }
          : {
              ...snapshot.seed,
              tables: snapshot.seed.tables.map((table, i) =>
                i === this.seedTableIndex() ? { ...table, content } : table,
              ),
            },
    }));
  }
  setTableField(field: 'table' | 'fileName', value: string): void {
    this.workspace.update((snapshot) => ({
      ...snapshot,
      seed:
        snapshot.seed.format === 'sql'
          ? snapshot.seed
          : {
              ...snapshot.seed,
              tables: snapshot.seed.tables.map((table, i) =>
                i === this.seedTableIndex()
                  ? { ...table, [field]: value }
                  : table,
              ),
            },
    }));
  }
  selectSeedTable(index: number): void {
    this.attempt(() => {
      if (this.hasParameterError() || this.workspace.validationError())
        throw new Error(this.t('editInvalid'));
      this.seedTableIndex.set(index);
      this.mappingBuffer.set(null);
    });
  }
  setColumns(text: string): void {
    if (!this.workspace.ready()) return;
    this.mappingBuffer.set(text);
    this.workspace.invalidate();
    try {
      const columns: unknown = JSON.parse(text);
      if (
        !Array.isArray(columns) ||
        !columns.every((value) => typeof value === 'string')
      )
        throw new Error(this.t('columns'));
      this.workspace.update((snapshot) => ({
        ...snapshot,
        seed:
          snapshot.seed.format === 'sql'
            ? snapshot.seed
            : {
                ...snapshot.seed,
                tables: snapshot.seed.tables.map((table, i) =>
                  i === this.seedTableIndex() ? { ...table, columns } : table,
                ),
              },
      }));
      this.mappingError.set('');
      this.mappingBuffer.set(null);
    } catch (error) {
      this.mappingError.set(
        error instanceof Error ? error.message : this.t('columns'),
      );
    }
  }
  addTable(): void {
    this.workspace.update((snapshot) => {
      if (snapshot.seed.format === 'sql') return snapshot;
      const name = `table_${snapshot.seed.tables.length + 1}`;
      this.seedTableIndex.set(snapshot.seed.tables.length);
      return {
        ...snapshot,
        seed: {
          ...snapshot.seed,
          tables: [
            ...snapshot.seed.tables,
            {
              table: name,
              fileName: `${name}.${snapshot.seed.format}`,
              columns: [],
              content: snapshot.seed.format === 'json' ? '[]' : '',
            },
          ],
        },
      };
    });
  }
  async removeTable(): Promise<void> {
    if (!(await this.confirm(this.t('confirmDelete')))) return;
    this.workspace.update((snapshot) => ({
      ...snapshot,
      seed:
        snapshot.seed.format === 'sql'
          ? snapshot.seed
          : {
              ...snapshot.seed,
              tables: snapshot.seed.tables.filter(
                (_, i) => i !== this.seedTableIndex(),
              ),
            },
    }));
    this.seedTableIndex.set(0);
  }
  parameterType(name: string): string {
    return this.query().parameters[name]?.type ?? '';
  }
  parameterValue(name: string): string {
    return (
      this.parameterBuffers()[name] ??
      String(this.query().parameters[name]?.value ?? '')
    );
  }
  setParameterType(name: string, type: string): void {
    if (!this.workspace.ready()) return;
    this.clearParameterError(name);
    const parameter: QueryDockParameter | undefined =
      type === 'string'
        ? { type, value: '' }
        : type === 'number'
          ? { type, value: 0 }
          : type === 'boolean'
            ? { type, value: false }
            : type === 'null'
              ? { type, value: null }
              : undefined;
    this.workspace.setParameter(name, parameter);
  }
  setParameterValue(name: string, value: string): void {
    if (!this.workspace.ready()) return;
    const type = this.parameterType(name);
    this.parameterBuffers.update((current) => ({ ...current, [name]: value }));
    if (
      type === 'number' &&
      (!value.trim() || !Number.isFinite(Number(value)))
    ) {
      this.workspace.invalidate();
      this.parameterErrors.update((current) => ({
        ...current,
        [name]: this.t('invalidNumber'),
      }));
      return;
    }
    this.clearParameterError(name, false);
    if (type === 'number')
      this.workspace.setParameter(name, { type, value: Number(value) });
    else if (type === 'string')
      this.workspace.setParameter(name, { type, value });
  }
  setBoolean(name: string, value: string): void {
    if (!this.workspace.ready()) return;
    this.workspace.setParameter(name, {
      type: 'boolean',
      value: value === 'true',
    });
  }
  removeParameter(name: string): void {
    if (!this.workspace.ready()) return;
    this.clearParameterError(name);
    this.workspace.setParameter(name, undefined);
  }
  clearParameterError(name: string, buffer = true): void {
    this.parameterErrors.update((current) => {
      const next = { ...current };
      delete next[name];
      return next;
    });
    if (buffer)
      this.parameterBuffers.update((current) => {
        const next = { ...current };
        delete next[name];
        return next;
      });
  }
  cancelRun(): void {
    this.workspace.cancel();
    this.workspace.messages.set([this.t('cancel')]);
  }
  async run(mode?: 'explain'): Promise<void> {
    if (this.workspace.running()) return;
    if (this.hasParameterError()) {
      this.actionError.set(this.t('editInvalid'));
      return;
    }
    await this.workspace.run(mode);
  }
  @HostListener('document:keydown', ['$event']) onKey(
    event: KeyboardEvent,
  ): void {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      void this.run();
    } else if (event.key === 'Escape' && this.workspace.running()) {
      event.preventDefault();
      this.cancelRun();
    }
  }
  async importFile(
    event: Event,
    kind: 'snapshot' | 'schema' | 'query' | 'seed',
  ): Promise<void> {
    const input = event.target as HTMLInputElement,
      file = input.files?.[0];
    if (!file) return;
    const captured = this.snapshot();
    this.actionError.set('');
    try {
      if (file.size > (kind === 'seed' ? 384 : 512) * 1024)
        throw new Error('File exceeds the UTF-8 payload limit.');
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (this.snapshot() !== captured)
        throw new Error('Import cancelled because the draft changed.');
      if (this.hasParameterError()) throw new Error(this.t('editInvalid'));
      if (kind === 'snapshot') {
        this.workspace.importSnapshot(bytes);
        this.resetTransitionBuffers();
        return;
      }
      const source = new TextDecoder('utf-8', {
        fatal: true,
        ignoreBOM: true,
      }).decode(bytes);
      if (kind === 'schema') this.setSchema(source);
      else if (kind === 'query') this.setQuery(source);
      else {
        const format: QueryDockSeed['format'] = /\.json$/i.test(file.name)
          ? 'json'
          : /\.csv$/i.test(file.name)
            ? 'csv'
            : 'sql';
        const name = file.name.replace(/\.[^.]+$/, '');
        const seed = importSeedFile(format, source, file.name, name);
        if (!(await this.confirm(this.t('confirmImport')))) return;
        if (this.snapshot() !== captured)
          throw new Error('Import cancelled because the draft changed.');
        this.workspace.update((snapshot) => ({ ...snapshot, seed }));
        this.seedTableIndex.set(0);
      }
    } catch (error) {
      this.actionError.set(
        error instanceof Error ? error.message : this.t('failed'),
      );
    } finally {
      input.value = '';
    }
  }
  download(
    content: string,
    fileName: string,
    mediaType = 'application/json',
  ): void {
    const url = URL.createObjectURL(new Blob([content], { type: mediaType }));
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
  exportSnapshot(): void {
    this.attempt(() => {
      if (this.hasParameterError()) throw new Error(this.t('editInvalid'));
      const value = this.workspace.downloadSnapshot();
      this.download(value.content, value.fileName);
    });
  }
  exportRecovery(): void {
    this.attempt(() => {
      const value = this.workspace.downloadRecovery();
      this.download(
        this.hasParameterError()
          ? JSON.stringify({
              recovery: JSON.parse(value.content),
              parameterBuffers: this.parameterBuffers(),
              parameterErrors: this.parameterErrors(),
              mappingBuffer: this.mappingBuffer(),
              mappingError: this.mappingError(),
            })
          : value.content,
        value.fileName,
      );
    });
  }
  exportCsv(): void {
    const result = this.workspace.result();
    if (!result) return;
    this.download(
      resultCsvText(
        [
          result.columns.map((column) => column.name),
          ...result.rows.map((row) => row.map(resultCellText)),
        ],
        this.safeCsv(),
      ),
      'querydock-results.csv',
      'text/csv;charset=utf-8',
    );
  }
  async reload(): Promise<void> {
    if (await this.confirm(this.t('confirmReload'))) {
      if (await this.workspace.reloadStored()) this.resetTransitionBuffers();
    }
  }
}
