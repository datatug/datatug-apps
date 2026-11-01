import { DemoMutationActionsComponent } from '../../../project/new-project/demo-mutation-actions.component';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  signal,
} from '@angular/core';
import { KeyValuePipe } from '@angular/common';
import { addIcons } from 'ionicons';
import {
  arrowBackOutline,
  cubeOutline,
  documentTextOutline,
  informationCircleOutline,
} from 'ionicons/icons';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink, UrlTree } from '@angular/router';
import {
  IonBackButton,
  IonBadge,
  IonButton,
  IonButtons,
  IonCard,
  IonContent,
  IonHeader,
  IonIcon,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonList,
  IonListHeader,
  IonMenuButton,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';
import { ErrorStateComponent } from '../../../components/error-state/error-state.component';
import { ListCardComponent } from '../../../components/list-card/list-card.component';
import { matchesListFilter } from '../../../components/list-card/list-filter';
import { NoticeCardComponent } from '../../../components/notice-card/notice-card.component';
import { PageContentComponent } from '../../../components/page-content/page-content.component';
import {
  applyListDirection,
  compareNames,
  SORT_BY_NAME,
  type ListSortDirection,
} from '../../../components/list-card/list-sort';
import { BehaviorSubject, combineLatest, defer, of } from 'rxjs';
import {
  catchError,
  distinctUntilChanged,
  map,
  startWith,
  switchMap,
} from 'rxjs/operators';
import {
  NativeDataModelsService,
  type DataModelDetail,
  type DataModelSummary,
} from '../../../logical-models/native-data-models.service';
import { DatatugNavContextService } from '../../../services/nav/datatug-nav-context.service';
import { projectPageHref } from '../../../nav/project-page-href';

type PageState =
  | { kind: 'loading' }
  | { kind: 'list-loading' }
  | { kind: 'list'; models: readonly DataModelSummary[] }
  | { kind: 'detail-loading'; modelId: string; commit: string }
  | { kind: 'detail'; model: DataModelDetail }
  | { kind: 'error'; message: string };

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : 'An unexpected error occurred.';
}

@Component({
  selector: 'sneat-datatug-data-models-page',
  standalone: true,
  templateUrl: './data-models-page.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DemoMutationActionsComponent,
    KeyValuePipe,
    RouterLink,
    ErrorStateComponent,
    ListCardComponent,
    NoticeCardComponent,
    PageContentComponent,
    IonBackButton,
    IonBadge,
    IonButton,
    IonButtons,
    IonCard,
    IonContent,
    IonHeader,
    IonIcon,
    IonItem,
    IonItemDivider,
    IonLabel,
    IonList,
    IonListHeader,
    IonMenuButton,
    IonTitle,
    IonToolbar,
  ],
  styles: `
    ion-label p,
    ion-label h3,
    ion-label code {
      white-space: normal;
      overflow-wrap: anywhere;
    }
    .data-model-field ion-label p + p {
      margin-top: 2px;
    }
  `,
})
export class DataModelsPageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly dataModels = inject(NativeDataModelsService);
  private readonly selectedProject = toSignal(
    inject(DatatugNavContextService).currentProject,
    { initialValue: undefined },
  );
  private readonly queryParams = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });

  constructor() {
    addIcons({
      arrowBackOutline,
      cubeOutline,
      documentTextOutline,
      informationCircleOutline,
    });
  }

  readonly configured = this.dataModels.configured;
  get listUrl(): UrlTree | undefined {
    return this.projectPageUrl(['data-models']);
  }

  private readonly reload$ = new BehaviorSubject(0);

  retry(): void {
    this.reload$.next(this.reload$.value + 1);
  }

  readonly state = toSignal<PageState, PageState>(
    combineLatest([
      this.route.paramMap.pipe(
        map((params) => ({
          modelId: params.get('modelId') ?? undefined,
          commit: params.get('commit') ?? undefined,
        })),
        distinctUntilChanged(
          (left, right) =>
            left.modelId === right.modelId && left.commit === right.commit,
        ),
      ),
      this.reload$,
    ]).pipe(
      switchMap(([{ modelId, commit }]) => {
        if (!this.dataModels.configured)
          return of<PageState>({ kind: 'loading' });
        if (modelId && commit) {
          return defer(() => this.dataModels.detail(modelId, commit)).pipe(
            map((model): PageState => ({ kind: 'detail', model })),
            startWith<PageState>({ kind: 'detail-loading', modelId, commit }),
            catchError((error: unknown) =>
              of<PageState>({ kind: 'error', message: errorMessage(error) }),
            ),
          );
        }
        return defer(() => this.dataModels.list()).pipe(
          map((models): PageState => ({ kind: 'list', models })),
          startWith<PageState>({ kind: 'list-loading' }),
          catchError((error: unknown) =>
            of<PageState>({ kind: 'error', message: errorMessage(error) }),
          ),
        );
      }),
      takeUntilDestroyed(this.destroyRef),
    ),
    { initialValue: { kind: 'loading' } },
  );

  protected readonly sortOptions = [SORT_BY_NAME] as const;
  readonly filter = signal('');
  readonly sort = signal<string>(SORT_BY_NAME.id);
  readonly direction = signal<ListSortDirection>('asc');
  protected readonly filteredModels = computed(() => {
    const view = this.state();
    if (view.kind !== 'list') return [];
    const filter = this.filter();
    const direction = this.direction();
    return view.models
      .filter((model) =>
        matchesListFilter(
          filter,
          model.title,
          model.id,
          model.moduleId,
          model.moduleVersion,
          model.commit,
        ),
      )
      .sort((a, b) =>
        applyListDirection(compareNames(a.title, b.title), direction),
      );
  });

  private projectPageUrl(page: string[]): UrlTree | undefined {
    const ref = this.selectedProject()?.ref;
    // Lazy/Ionic route depth is not project identity. The existing project
    // builder owns folder, Space and transport/branch addressing.
    const href = ref ? projectPageHref(ref, page) : undefined;
    if (href === '/') return undefined;
    const tree = href
      ? this.router.parseUrl(href)
      : this.router.createUrlTree(['/data-models', ...page.slice(1)]);
    for (const key of ['environment', 'env']) {
      const values = this.queryParams().getAll(key);
      if (values.length)
        tree.queryParams[key] = values.length === 1 ? values[0] : values;
    }
    return tree;
  }

  modelUrl(model: DataModelSummary): UrlTree | undefined {
    return this.projectPageUrl([
      'data-models',
      model.id,
      'versions',
      model.commit,
    ]);
  }
}
