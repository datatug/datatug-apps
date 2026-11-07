import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
} from '@angular/core';
import { IonApp, IonContent, IonButton, IonSpinner } from '@ionic/angular';
import {
  createQueryDockExecutor,
  resultCellText,
  type QueryDockParameter,
  type QueryDockRunPhase,
  type QueryDockRunResult,
  type QueryDockSnapshot,
  type QueryDockWorkerController,
} from '@datatug/querydock';
import { decodeEmbedFragment, type EmbedTheme } from './fragment';
import { QUERYDOCK_ORIGIN } from './snippets';

const en = {
  loading: 'Reading the example…',
  invalid: 'This embed link cannot be opened',
  open: 'Open in QueryDock',
  run: 'Run',
  cancel: 'Cancel',
  initializing: 'Loading engine…',
  preparing: 'Preparing schema and seed data…',
  running: 'Running query…',
  schema: 'Schema',
  seed: 'Seed data',
  query: 'Query',
  parameters: 'Parameters',
  results: 'Results',
  truncated: 'Results truncated to the execution limits.',
  empty: 'No result rows.',
  rows: 'rows',
  invalidNumber: 'Enter a number for',
  nothingRun: 'Nothing runs until you press Run.',
} satisfies Record<QueryDockRunPhase, string> & Record<string, string>;
const ru: typeof en = {
  loading: 'Читаем пример…',
  invalid: 'Не удалось открыть ссылку встраивания',
  open: 'Открыть в QueryDock',
  run: 'Выполнить',
  cancel: 'Отмена',
  initializing: 'Загрузка движка…',
  preparing: 'Подготовка схемы и данных…',
  running: 'Выполнение запроса…',
  schema: 'Схема',
  seed: 'Данные',
  query: 'Запрос',
  parameters: 'Параметры',
  results: 'Результат',
  truncated: 'Результат ограничен лимитами выполнения.',
  empty: 'Нет строк результата.',
  rows: 'строк',
  invalidNumber: 'Введите число для',
  nothingRun: 'Ничего не выполняется, пока вы не нажмёте «Выполнить».',
};
const ENGINE_NAMES = {
  postgres: 'PostgreSQL',
  sqlite: 'SQLite',
  duckdb: 'DuckDB',
} as const;

/** Account-free embed: the example comes only from the URL fragment. No API, storage or sign-in. */
@Component({
  selector: 'querydock-root',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonApp, IonContent, IonButton, IonSpinner],
  templateUrl: './hash-viewer.html',
  styleUrl: './hash-viewer.scss',
})
export class HashEmbedViewer {
  readonly labels = navigator.language.startsWith('ru') ? ru : en;
  readonly engines = ENGINE_NAMES;
  readonly snapshot = signal<QueryDockSnapshot | null>(null);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly runError = signal('');
  readonly phase = signal<QueryDockRunPhase | null>(null);
  readonly result = signal<QueryDockRunResult | null>(null);
  /** Raw input text per parameter; typed only when Run is pressed. */
  readonly inputs = signal<Readonly<Record<string, string | boolean>>>({});
  readonly fragment = signal(location.hash);
  readonly openUrl = computed(
    () => `${QUERYDOCK_ORIGIN}/sql/${this.fragment()}`,
  );
  readonly query = computed(
    () =>
      this.snapshot()?.queries.find(
        (q) => q.id === this.snapshot()?.activeQueryId,
      ) ?? null,
  );
  readonly parameters = computed(() =>
    Object.entries(this.query()?.parameters ?? {}).map(([name, value]) => ({
      name,
      type: value.type,
    })),
  );
  readonly seedTables = computed(() => {
    const seed = this.snapshot()?.seed;
    return seed && seed.format !== 'sql' ? seed.tables : [];
  });
  readonly seedSql = computed(() => {
    const seed = this.snapshot()?.seed;
    return seed?.format === 'sql' ? seed.sql : '';
  });
  readonly cellText = resultCellText;
  #executor: QueryDockWorkerController | undefined;
  #decode: AbortController | undefined;
  #generation = 0;
  #disposed = false;
  #media = window.matchMedia?.('(prefers-color-scheme: dark)');
  #theme: EmbedTheme = 'auto';
  readonly #applyTheme = () => {
    const dark =
      this.#theme === 'dark' ||
      (this.#theme === 'auto' && !!this.#media?.matches);
    document.documentElement.classList.toggle('ion-palette-dark', dark);
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  };
  constructor() {
    const robots = document.createElement('meta');
    robots.name = 'robots';
    robots.content = 'noindex';
    document.head.append(robots);
    const changed = () => void this.load();
    window.addEventListener('hashchange', changed);
    this.#media?.addEventListener?.('change', this.#applyTheme);
    inject(DestroyRef).onDestroy(() => {
      this.#disposed = true;
      this.#generation++;
      this.#decode?.abort();
      this.#executor?.dispose();
      window.removeEventListener('hashchange', changed);
      this.#media?.removeEventListener?.('change', this.#applyTheme);
    });
    void this.load();
  }
  /** Re-reads the fragment; never runs. A changed fragment discards earlier results. */
  async load(): Promise<void> {
    const generation = ++this.#generation;
    this.#decode?.abort();
    this.#executor?.dispose();
    this.#executor = undefined;
    const controller = (this.#decode = new AbortController());
    this.fragment.set(location.hash);
    this.snapshot.set(null);
    this.result.set(null);
    this.phase.set(null);
    this.error.set('');
    this.runError.set('');
    this.loading.set(true);
    try {
      const decoded = await decodeEmbedFragment(
        location.hash,
        controller.signal,
      );
      if (this.#disposed || generation !== this.#generation) return;
      this.#theme = decoded.theme;
      this.#applyTheme();
      const active = decoded.snapshot.queries.find(
        (q) => q.id === decoded.snapshot.activeQueryId,
      );
      this.inputs.set(
        Object.fromEntries(
          Object.entries(active?.parameters ?? {}).map(([name, value]) => [
            name,
            value.type === 'boolean'
              ? value.value
              : value.type === 'null'
                ? ''
                : String(value.value),
          ]),
        ),
      );
      this.snapshot.set(decoded.snapshot);
      document.title = `${decoded.snapshot.title} — QueryDock`;
    } catch (error) {
      if (this.#disposed || generation !== this.#generation) return;
      this.#theme = 'auto';
      this.#applyTheme();
      this.error.set(error instanceof Error ? error.message : String(error));
    } finally {
      if (!this.#disposed && generation === this.#generation)
        this.loading.set(false);
    }
  }
  setInput(name: string, value: string | boolean): void {
    this.inputs.update((inputs) => ({ ...inputs, [name]: value }));
  }
  /** Typed values for Run; the declared type of each parameter never changes. */
  private typedParameters(): Record<string, QueryDockParameter> | undefined {
    const query = this.query();
    if (!query) return;
    const typed: Record<string, QueryDockParameter> = {};
    for (const [name, declared] of Object.entries(query.parameters)) {
      const raw = this.inputs()[name];
      switch (declared.type) {
        case 'string':
          typed[name] = { type: 'string', value: String(raw ?? '') };
          break;
        case 'number': {
          const text = String(raw ?? '').trim(),
            value = Number(text);
          if (!text || !Number.isFinite(value)) {
            this.runError.set(`${this.labels.invalidNumber} :${name}.`);
            return;
          }
          typed[name] = {
            type: 'number',
            value: Object.is(value, -0) ? 0 : value,
          };
          break;
        }
        case 'boolean':
          typed[name] = { type: 'boolean', value: raw === true };
          break;
        case 'null':
          typed[name] = { type: 'null', value: null };
      }
    }
    return typed;
  }
  async run(): Promise<void> {
    const snapshot = this.snapshot(),
      query = this.query();
    if (!snapshot || !query || this.phase() || this.#disposed) return;
    this.runError.set('');
    const parameters = this.typedParameters();
    if (!parameters) return;
    const generation = ++this.#generation;
    this.result.set(null);
    this.phase.set('initializing');
    const runnable: QueryDockSnapshot = {
      ...snapshot,
      queries: snapshot.queries.map((q) =>
        q.id === query.id ? { ...q, parameters } : q,
      ),
    };
    const executor = (this.#executor ??= createQueryDockExecutor(
      snapshot.engine,
    ));
    try {
      const result = await executor.run({
        snapshot: runnable,
        onPhase: (phase) => {
          if (generation === this.#generation && !this.#disposed)
            this.phase.set(phase);
        },
      });
      if (generation === this.#generation && !this.#disposed)
        this.result.set(result);
    } catch (error) {
      if (generation === this.#generation && !this.#disposed)
        this.runError.set(
          error instanceof Error ? error.message : String(error),
        );
    } finally {
      if (generation === this.#generation && !this.#disposed)
        this.phase.set(null);
    }
  }
  cancel(): void {
    this.#generation++;
    this.#executor?.cancel();
    this.phase.set(null);
  }
}
