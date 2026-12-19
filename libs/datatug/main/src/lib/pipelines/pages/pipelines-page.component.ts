import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  IonBackButton,
  IonBadge,
  IonButton,
  IonButtons,
  IonCard,
  IonCardContent,
  IonContent,
  IonHeader,
  IonInput,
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
import {
  Subscription,
  catchError,
  concatMap,
  firstValueFrom,
  throwError,
} from 'rxjs';
import { NoticeCardComponent } from '../../components/notice-card/notice-card.component';
import { PageContentComponent } from '../../components/page-content/page-content.component';
import {
  PipelinesApiService,
  toPipelineApiError,
} from '../pipelines-api.service';
import {
  pipelineIdError,
  usePipelinesPageContext,
} from '../pipelines-page-context';
import type { ProjectRouterCommand } from '../../nav/project-page-href';
import type { PipelineSummary } from '../pipelines.models';

type Validity = 'ready' | 'draft' | 'unreadable';

interface Row {
  readonly pipeline: PipelineSummary;
  readonly validity: Validity;
  readonly href: readonly ProjectRouterCommand[];
}

/**
 * The pipelines of a project: open one in the designer, create, rename and delete. A pipeline is a folder of
 * the project (`pipelines/<id>/pipeline.yaml`), so its name is its id.
 */
@Component({
  selector: 'sneat-datatug-pipelines-page',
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
    IonInput,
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
    RouterLink,
  ],
  templateUrl: './pipelines-page.component.html',
  styles: `
    .form-error {
      margin: 4px 16px 8px;
      font-size: 13px;
    }
    .actions {
      display: flex;
      flex-wrap: wrap;
      justify-content: flex-end;
    }
    .empty p {
      margin: 0 0 8px;
    }
    form {
      padding: 0 16px 16px;
    }
    form ion-button {
      margin-top: 12px;
    }
  `,
})
export class PipelinesPageComponent {
  private readonly api = inject(PipelinesApiService);
  private readonly router = inject(Router);
  protected readonly page = usePipelinesPageContext();

  /** A row action: the click must not also follow the link of the row it sits in. */
  protected stop(event: Event): void {
    event.stopPropagation();
    event.preventDefault();
  }

  protected readonly pipelines = signal<readonly PipelineSummary[] | undefined>(
    undefined,
  );
  protected readonly loadError = signal('');
  protected readonly newId = signal('');
  protected readonly createError = signal('');
  protected readonly creating = signal(false);
  protected readonly touched = signal(false);
  /** The row being renamed or asked about deleting, and what went wrong with it. */
  protected readonly renaming = signal<string | undefined>(undefined);
  protected readonly renameTo = signal('');
  protected readonly deleting = signal<string | undefined>(undefined);
  protected readonly rowError = signal<{ id: string; message: string } | undefined>(
    undefined,
  );
  protected readonly busy = signal<string | undefined>(undefined);
  protected readonly readOnly = signal(false);

  private load$?: Subscription;

  protected readonly rows = computed<readonly Row[]>(() =>
    (this.pipelines() ?? []).map((pipeline) => ({
      pipeline,
      validity:
        pipeline.nodes < 0 ? 'unreadable' : pipeline.draft ? 'draft' : 'ready',
      href: this.page.pipelineLink(pipeline.id),
    })),
  );

  private readonly ids = computed(() =>
    (this.pipelines() ?? []).map((pipeline) => pipeline.id),
  );

  protected readonly newIdError = computed(() =>
    this.touched() ? pipelineIdError(this.newId().trim(), this.ids()) : '',
  );

  protected readonly renameError = computed(() => {
    const from = this.renaming();
    const to = this.renameTo().trim();
    if (!from || to === from) return '';
    return pipelineIdError(to, this.ids());
  });

  constructor() {
    effect((onCleanup) => {
      const context = this.page.context();
      untracked(() => this.reload());
      if (!context) return;
      onCleanup(() => this.load$?.unsubscribe());
    });
  }

  protected reload(): void {
    const context = this.page.context();
    this.load$?.unsubscribe();
    this.loadError.set('');
    if (!context) return;
    this.load$ = this.api.list(context).subscribe({
      next: (pipelines) => this.pipelines.set(pipelines),
      error: (error) => {
        this.pipelines.set(undefined);
        this.loadError.set(toPipelineApiError(error).message);
      },
    });
  }

  protected text(event: Event): string {
    return String((event as CustomEvent).detail?.value ?? '');
  }

  protected nodesText(row: Row): string {
    const nodes = row.pipeline.nodes;
    return nodes < 0
      ? 'The file cannot be read'
      : `${nodes} node${nodes === 1 ? '' : 's'}`;
  }

  private fail(id: string, error: unknown): void {
    const failure = toPipelineApiError(error);
    if (failure.writeRefused) this.readOnly.set(true);
    this.rowError.set({ id, message: failure.message });
  }

  protected async create(): Promise<void> {
    const context = this.page.context();
    const id = this.newId().trim();
    this.touched.set(true);
    if (!context || this.creating() || pipelineIdError(id, this.ids())) return;
    this.creating.set(true);
    this.createError.set('');
    try {
      // A new pipeline has no node yet, so it starts as a draft.
      await firstValueFrom(
        // `ifHash: ""`: only if no pipeline has this name yet (the list may be older than the folder).
        this.api.save(context, id, {
          document: { nodes: [] },
          draft: true,
          ifHash: '',
        }),
      );
      await this.router.navigateByUrl(this.page.pipelineUrl(id));
    } catch (error) {
      const failure = toPipelineApiError(error);
      if (failure.writeRefused) this.readOnly.set(true);
      if (failure.conflict) {
        this.createError.set(
          `A pipeline named ${id} already exists. Open it from the list, or choose another name.`,
        );
        this.reload();
      } else this.createError.set(failure.message);
    } finally {
      this.creating.set(false);
    }
  }

  protected startRename(id: string): void {
    this.renaming.set(id);
    this.renameTo.set(id);
    this.deleting.set(undefined);
    this.rowError.set(undefined);
  }

  /**
   * The agent has no rename: the pipeline is written under the new name (only if that name is free), then the old
   * one is removed (only if it did not change meanwhile). If a step does not hold, nothing is overwritten or lost:
   * both may exist, and the list says so.
   */
  protected rename(): void {
    const context = this.page.context();
    const from = this.renaming();
    const to = this.renameTo().trim();
    if (!context || !from || this.busy()) return;
    if (to === from) {
      this.renaming.set(undefined);
      return;
    }
    if (pipelineIdError(to, this.ids())) return;
    this.busy.set(from);
    this.api
      .get(context, from)
      .pipe(
        concatMap((pipeline) =>
          this.api
            .save(context, to, {
              yaml: pipeline.yaml,
              ...(pipeline.manifest ? { manifest: pipeline.manifest } : {}),
              ...(pipeline.layout ? { layout: pipeline.layout } : {}),
              // A pipeline that was ready stays ready; a draft stays a draft.
              ...(pipeline.draft ? { draft: true } : {}),
              ifHash: '',
            })
            .pipe(
              catchError((error: unknown) =>
                throwError(() =>
                  toPipelineApiError(error).conflict
                    ? new Error(
                        `A pipeline named ${to} already exists; nothing was renamed.`,
                      )
                    : error,
                ),
              ),
              concatMap(() => this.api.get(context, from)),
              concatMap((now) =>
                now.hash === pipeline.hash
                  ? this.api.delete(context, from)
                  : throwError(
                      () =>
                        new Error(
                          `${from} was changed while it was renamed, so it was kept: ${to} has the version before the change.`,
                        ),
                    ),
              ),
            ),
        ),
      )
      .subscribe({
        next: () => {
          this.busy.set(undefined);
          this.renaming.set(undefined);
          this.reload();
        },
        error: (error) => {
          this.busy.set(undefined);
          // Back to the row, where the reason shows.
          this.renaming.set(undefined);
          this.fail(from, error);
          this.reload();
        },
      });
  }

  protected remove(id: string): void {
    const context = this.page.context();
    if (!context || this.busy()) return;
    this.busy.set(id);
    this.api.delete(context, id).subscribe({
      next: () => {
        this.busy.set(undefined);
        this.deleting.set(undefined);
        this.pipelines.update((all) => all?.filter((p) => p.id !== id));
      },
      error: (error) => {
        this.busy.set(undefined);
        this.fail(id, error);
      },
    });
  }
}
