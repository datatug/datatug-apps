import { computed, signal } from '@angular/core';
import { AlertController } from '@ionic/angular/alert-controller';
import {
  QUERYDOCK_ENGINE_VERSIONS,
  type QueryDockEngine,
  type QueryDockParameter,
  type QueryDockSeed,
} from '@datatug/querydock';
import { QueryDockWorkspaceController } from '@datatug/querydock';
import { importSeedFile } from '@datatug/querydock';
import { resultCellText, resultGridRows } from '@datatug/querydock';
import { columnKind, resultColumnDef } from '@datatug/query-ui/result-data';
import { resultCsvText } from '@datatug/query-ui/csv';
import { blankSnapshot } from './blank-snapshot';
import { LABELS, RUSSIAN_GRID_TEXT, type LabelKey } from './labels';
import { localCategoryBars } from './local-chart';

export class LocalWorkspaceController {
  readonly #alerts: AlertController;
  readonly locale = signal<'en' | 'ru'>(
    document.documentElement.lang === 'ru' ? 'ru' : 'en',
  );
  readonly engines = QUERYDOCK_ENGINE_VERSIONS;
  readonly engineNames = ['postgres', 'sqlite', 'duckdb'] as const;
  readonly snapshot = this.workspace.snapshot;
  readonly query = this.workspace.query;
  readonly seedTableIndex = signal(0);
  readonly actionError = signal('');
  readonly deletingFiddle = signal<string | null>(null);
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
        floatingFilter: false,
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
  constructor(
    readonly workspace: QueryDockWorkspaceController,
    alerts: AlertController,
  ) {
    this.#alerts = alerts;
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
  executionStageText(): string {
    if (this.workspace.phase() === 'initializing')
      return (
        this.engineLoadingText() +
        (this.locale() === 'ru'
          ? ' Загрузка среды и файлов WebAssembly; первый запуск может занять до 60 секунд.'
          : ' Loading runtime and WebAssembly assets; the first start can take up to 60 seconds.')
      );
    if (this.workspace.phase() === 'preparing')
      return this.locale() === 'ru'
        ? 'Подготовка базы: создание схемы и загрузка данных…'
        : 'Preparing database: applying schema and loading seed data…';
    return this.t('running');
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
  protected resetTransitionBuffers(): void {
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
  async deleteFiddle(
    id = this.workspace.drafts.activeDraft().id,
  ): Promise<void> {
    if (
      !this.workspace.ready() ||
      this.workspace.running() ||
      this.deletingFiddle()
    )
      return;
    const target = this.workspace.drafts
      .workspace()
      .drafts.find((draft) => draft.id === id);
    if (!target) return;
    this.deletingFiddle.set(id);
    this.actionError.set('');
    try {
      const message =
        this.locale() === 'ru'
          ? `Удалить локальный черновик «${target.snapshot.title}» из этого браузера? Онлайн-копии не изменятся.`
          : `Delete local draft “${target.snapshot.title}” from this browser? Online copies are unchanged.`;
      if (!(await this.confirm(message))) return;
      if (!this.workspace.ready() || this.workspace.running()) return;
      const active = this.workspace.drafts.activeDraft().id === id;
      const replacement =
        this.workspace.drafts.workspace().drafts.length === 1
          ? blankSnapshot(target.snapshot.engine, this.t('defaultTitle'))
          : undefined;
      const remove = () => this.workspace.drafts.deleteFiddle(id, replacement);
      // Another row's deletion must not replace active raw parameters/editor state.
      if (active) this.mutate(remove);
      else this.attempt(remove);
    } catch (error) {
      this.actionError.set(
        error instanceof Error ? error.message : this.t('failed'),
      );
    } finally {
      this.deletingFiddle.set(null);
    }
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
  onKey(event: KeyboardEvent): void {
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
