import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import {
  IonApp,
  IonContent,
  IonCard,
  IonItemDivider,
  IonLabel,
  IonCardContent,
  IonButton,
  IonSpinner,
} from '@ionic/angular';
import {
  createQueryDockExecutor,
  resultCellText,
  type QueryDockSnapshot,
  type QueryDockRunResult,
  type QueryDockRunPhase,
  type QueryDockWorkerController,
} from '@datatug/querydock';
import { readPublication } from '../publishing/api';
import { embedRoute } from './route';
const en = {
  loading: 'Loading public revision…',
  unavailable: 'Public revision unavailable.',
  retry: 'Retry',
  open: 'Open in QueryDock',
  run: 'Run',
  cancel: 'Cancel',
  initializing: 'Loading engine…',
  preparing: 'Preparing schema and seed data…',
  running: 'Running query…',
  schema: 'Schema',
  seed: 'Seed',
  queries: 'Queries and parameters',
  results: 'Results',
  truncated: 'Results truncated to the execution limits.',
  empty: 'No result rows.',
  active: 'Saved active query',
  readOnly: 'Read-only saved revision',
} satisfies Record<QueryDockRunPhase, string> & Record<string, string>;
const ru: typeof en = {
  loading: 'Загрузка публичной ревизии…',
  unavailable: 'Публичная ревизия недоступна.',
  retry: 'Повторить',
  open: 'Открыть в QueryDock',
  run: 'Выполнить',
  cancel: 'Отмена',
  initializing: 'Загрузка движка…',
  preparing: 'Подготовка схемы и данных…',
  running: 'Выполнение запроса…',
  schema: 'Схема',
  seed: 'Данные',
  queries: 'Запросы и параметры',
  results: 'Результат',
  truncated: 'Результат ограничен лимитами выполнения.',
  empty: 'Нет строк результата.',
  active: 'Сохранённый активный запрос',
  readOnly: 'Неизменяемая сохранённая ревизия',
};
@Component({
  selector: 'querydock-root',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    IonApp,
    IonContent,
    IonCard,
    IonItemDivider,
    IonLabel,
    IonCardContent,
    IonButton,
    IonSpinner,
  ],
  templateUrl: './viewer.html',
  styleUrl: './viewer.scss',
})
export class EmbedViewer {
  readonly labels = navigator.language.startsWith('ru') ? ru : en;
  readonly snapshot = signal<QueryDockSnapshot | null>(null);
  readonly loading = signal(false);
  readonly unavailable = signal(false);
  readonly error = signal('');
  readonly phase = signal<QueryDockRunPhase | null>(null);
  readonly result = signal<QueryDockRunResult | null>(null);
  readonly route = embedRoute(location.pathname);
  readonly canonical = this.route
    ? `https://querydock.run/sql/${this.route.id}/${this.route.revision}`
    : '';
  readonly cellText = resultCellText;
  readonly json = (value: unknown) => JSON.stringify(value, null, 2);
  #read: AbortController | undefined;
  #executor: QueryDockWorkerController | undefined;
  #generation = 0;
  #disposed = false;
  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.#disposed = true;
      this.#generation++;
      this.#read?.abort();
      this.#executor?.dispose();
    });
    // A bfcache restoration is another public view: revalidate revocation.
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) void this.load();
    };
    window.addEventListener('pageshow', restore);
    inject(DestroyRef).onDestroy(() =>
      window.removeEventListener('pageshow', restore),
    );
    void this.load();
  }
  async load(): Promise<void> {
    const generation = ++this.#generation;
    this.#read?.abort();
    this.#executor?.dispose();
    this.#executor = undefined;
    this.snapshot.set(null);
    this.result.set(null);
    this.phase.set(null);
    this.error.set('');
    this.unavailable.set(false);
    if (!this.route) {
      this.unavailable.set(true);
      return;
    }
    this.loading.set(true);
    const controller = (this.#read = new AbortController());
    try {
      const saved = await readPublication(
        this.route.id,
        this.route.revision,
        fetch,
        controller.signal,
      );
      if (!this.#disposed && generation === this.#generation)
        this.snapshot.set(saved.snapshot);
    } catch {
      if (!this.#disposed && generation === this.#generation)
        this.unavailable.set(true);
    } finally {
      if (!this.#disposed && generation === this.#generation)
        this.loading.set(false);
    }
  }
  async run(): Promise<void> {
    const snapshot = this.snapshot();
    if (!snapshot || this.phase() || this.#disposed) return;
    const generation = ++this.#generation;
    this.error.set('');
    this.result.set(null);
    this.phase.set('initializing');
    const executor = (this.#executor ??= createQueryDockExecutor(
      snapshot.engine,
    ));
    try {
      const result = await executor.run({
        snapshot,
        onPhase: (phase) => {
          if (generation === this.#generation && !this.#disposed)
            this.phase.set(phase);
        },
      });
      if (generation === this.#generation && !this.#disposed)
        this.result.set(result);
    } catch (error) {
      if (generation === this.#generation && !this.#disposed)
        this.error.set(error instanceof Error ? error.message : String(error));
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
