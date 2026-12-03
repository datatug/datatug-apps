import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  IonBackButton,
  IonBadge,
  IonButton,
  IonButtons,
  IonCard,
  IonCardContent,
  IonContent,
  IonHeader,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonList,
  IonMenuButton,
  IonNote,
  IonSpinner,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';
import { Subject, Subscription, firstValueFrom, takeUntil } from 'rxjs';
import { NoticeCardComponent } from '../../components/notice-card/notice-card.component';
import { PageContentComponent } from '../../components/page-content/page-content.component';
import { PipelineRowsGridComponent } from '../designer/pipeline-rows-grid.component';
import {
  PipelinesApiService,
  toPipelineApiError,
} from '../pipelines-api.service';
import { usePipelinesPageContext } from '../pipelines-page-context';
import {
  isTerminal,
  type DatasetRows,
  type PipelineDataset,
  type PipelineDatasets,
} from '../pipelines.models';

/** "12 seconds ago", "3 hours ago": how old a dataset is, in the largest unit that fits. */
export function ageText(seconds: number | undefined): string {
  if (seconds === undefined || seconds < 0) return '';
  if (seconds < 5) return 'just now';
  const units: readonly [number, string][] = [
    [86400, 'day'],
    [3600, 'hour'],
    [60, 'minute'],
    [1, 'second'],
  ];
  for (const [size, name] of units) {
    if (seconds >= size) {
      const count = Math.floor(seconds / size);
      return `${count} ${name}${count === 1 ? '' : 's'} ago`;
    }
  }
  return 'just now';
}

const STALE_REASONS: Readonly<Record<string, string>> = {
  'pipeline-changed': 'the pipeline changed since it was written',
  'pipeline-missing': 'the pipeline that wrote it is gone',
};

export function staleText(reason: string | undefined): string {
  return STALE_REASONS[reason ?? ''] ?? reason ?? 'it may be out of date';
}

export function sourceText(dataset: PipelineDataset): string {
  return (dataset.sources ?? [])
    .map((source) =>
      [
        source.queryId ? `query ${source.queryId}` : source.kind,
        source.environment && `environment ${source.environment}`,
        source.connection && `connection ${source.connection}`,
      ]
        .filter(Boolean)
        .join(', '),
    )
    .filter(Boolean)
    .join('; ');
}

interface RowsState {
  readonly name: string;
  readonly loading: boolean;
  readonly rows?: DatasetRows;
  readonly error?: string;
  readonly refused?: boolean;
}

/**
 * Pipeline datasets: what the `builtin:datatug/dataset` nodes of this project's pipelines keep on the agent's
 * host. Each shows where it came from and how fresh it is; its rows open in the results grid; it can be
 * refreshed (the pipeline that wrote it runs again) or deleted.
 */
@Component({
  selector: 'sneat-datatug-pipeline-datasets-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    IonBackButton,
    IonBadge,
    IonButton,
    IonButtons,
    IonCard,
    IonCardContent,
    IonContent,
    IonHeader,
    IonItem,
    IonItemDivider,
    IonLabel,
    IonList,
    IonMenuButton,
    IonNote,
    IonSpinner,
    IonTitle,
    IonToolbar,
    NoticeCardComponent,
    PageContentComponent,
    PipelineRowsGridComponent,
    RouterLink,
  ],
  templateUrl: './pipeline-datasets-page.component.html',
  styles: `
    /* Text first, then the actions under it: on a phone nothing squeezes the name and the provenance. */
    .dataset {
      flex: 1;
      min-width: 0;
      padding: 4px 0;
    }
    .name {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      margin-left: -8px;
    }
    .grid {
      height: 50vh;
      min-height: 240px;
      padding: 0 8px 8px;
    }
    .empty p {
      margin: 0 0 8px;
    }
  `,
})
export class PipelineDatasetsPageComponent {
  private readonly api = inject(PipelinesApiService);
  protected readonly page = usePipelinesPageContext();
  private readonly gone$ = new Subject<void>();

  protected readonly state = signal<PipelineDatasets | undefined>(undefined);
  protected readonly loadError = signal('');
  protected readonly rows = signal<RowsState | undefined>(undefined);
  protected readonly deleting = signal<string | undefined>(undefined);
  protected readonly busy = signal<string | undefined>(undefined);
  protected readonly refreshing = signal<string | undefined>(undefined);
  protected readonly rowError = signal<{ name: string; message: string } | undefined>(
    undefined,
  );
  protected readonly notice = signal('');

  private load$?: Subscription;

  protected readonly datasets = computed(() => this.state()?.datasets ?? []);

  protected readonly age = ageText;
  protected readonly stale = staleText;
  protected readonly sources = sourceText;

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.gone$.next();
      this.load$?.unsubscribe();
    });
    effect(() => {
      this.page.context();
      untracked(() => this.reload());
    });
  }

  protected reload(): void {
    const context = this.page.context();
    this.load$?.unsubscribe();
    this.loadError.set('');
    if (!context) return;
    this.load$ = this.api.datasets(context).subscribe({
      next: (state) => this.state.set(state),
      error: (error) => {
        this.state.set(undefined);
        this.loadError.set(toPipelineApiError(error).message);
      },
    });
  }

  protected rowsText(dataset: PipelineDataset): string {
    const columns = dataset.columns?.length ?? 0;
    return `${dataset.rows} row${dataset.rows === 1 ? '' : 's'}, ${columns} column${columns === 1 ? '' : 's'}`;
  }

  protected shownText(rows: DatasetRows): string {
    const shown = rows.items?.length ?? 0;
    return rows.truncated || rows.rows > shown
      ? `First ${shown} of ${rows.rows} rows`
      : `${rows.rows} row${rows.rows === 1 ? '' : 's'}`;
  }

  protected showRows(name: string): void {
    const context = this.page.context();
    if (!context) return;
    this.rows.set({ name, loading: true });
    this.api
      .datasetRows(context, name)
      .pipe(takeUntil(this.gone$))
      .subscribe({
        next: (rows) => {
          if (this.rows()?.name === name)
            this.rows.set({ name, loading: false, rows });
        },
        error: (error) => {
          const failure = toPipelineApiError(error);
          if (this.rows()?.name === name)
            this.rows.set({
              name,
              loading: false,
              error: failure.message,
              refused: failure.rowsRefused,
            });
        },
      });
  }

  private fail(name: string, error: unknown): void {
    const failure = toPipelineApiError(error);
    this.rowError.set({
      name,
      message: failure.hint
        ? `${failure.message} (${failure.hint})`
        : failure.message,
    });
  }

  /** Runs the pipeline that wrote the dataset again, and follows that run until it ends. */
  protected async refresh(dataset: PipelineDataset): Promise<void> {
    const context = this.page.context();
    const securityContextId = this.page.securityContextId();
    if (!context || !securityContextId || this.refreshing()) return;
    const environment =
      dataset.sources?.find((source) => source.environment)?.environment ||
      this.page.currentEnvironment() ||
      this.page.environments()[0] ||
      '';
    this.refreshing.set(dataset.name);
    this.rowError.set(undefined);
    this.notice.set('');
    try {
      let run = await firstValueFrom(
        this.api
          .refreshDataset(context, dataset.name, { environment, securityContextId })
          .pipe(takeUntil(this.gone$)),
      );
      while (!isTerminal(run.state))
        run = await firstValueFrom(
          this.api
            .run(context, run.pipelineId, run.runId, { since: run.revision, wait: 20 })
            .pipe(takeUntil(this.gone$)),
        );
      if (run.state === 'completed') {
        this.notice.set(`Refreshed ${dataset.name}.`);
        if (this.rows()?.name === dataset.name) this.showRows(dataset.name);
      } else
        this.rowError.set({
          name: dataset.name,
          message:
            run.error?.message ??
            `The run that refreshes it ended as ${run.state}.`,
        });
      this.reload();
    } catch (error) {
      if ((error as { name?: string })?.name !== 'EmptyError')
        this.fail(dataset.name, error);
    } finally {
      this.refreshing.set(undefined);
    }
  }

  protected remove(name: string): void {
    const context = this.page.context();
    if (!context || this.busy()) return;
    this.busy.set(name);
    this.api
      .deleteDataset(context, name)
      .pipe(takeUntil(this.gone$))
      .subscribe({
        next: () => {
          this.busy.set(undefined);
          this.deleting.set(undefined);
          if (this.rows()?.name === name) this.rows.set(undefined);
          this.notice.set(`Deleted ${name}.`);
          this.reload();
        },
        error: (error) => {
          this.busy.set(undefined);
          this.fail(name, error);
        },
      });
  }
}
