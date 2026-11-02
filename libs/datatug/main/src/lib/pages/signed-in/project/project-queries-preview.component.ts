import { ProjectLifecycleService } from '../../../project/lifecycle/project-lifecycle.service';
import { ellipsisVertical } from 'ionicons/icons';
import { IonButtons, IonIcon } from '@ionic/angular';
import { ErrorStateComponent } from '../../../components/error-state/error-state.component';
import { isQueryCreationTime } from '../../../queries/query-creation-time';
import {
  Component,
  Input,
  OnDestroy,
  computed,
  effect,
  inject,
  Injector,
  input,
  signal,
} from '@angular/core';
import { Router, RouterLink, UrlTree } from '@angular/router';
import {
  IonBadge,
  IonButton,
  IonItem,
  IonLabel,
  IonList,
} from '@ionic/angular';
import { Observable, Subscription, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import {
  equalProjectRef,
  type IProjectRef,
} from '../../../core/project-context';
import type { IQueryFolder } from '../../../models/definition/query-def';
import { projectPageHref } from '../../../nav/project-page-href';
import { QueriesService } from '../../../queries/queries.service';
import { QueriesUiService } from '../../../queries/queries-ui.service';
import { ErrorLogger, type IErrorLogger } from '@sneat/core';
import { QueryListItemComponent } from '../../../components/query-list-item/query-list-item.component';
import { QueryTextPreviewService } from '../../../components/query-list-item/query-text-preview.service';
import { queryTypeLabel } from '../../../components/query-type-icon/query-type-icon.component';
import { ListCardComponent } from '../../../components/list-card/list-card.component';
import {
  ListSortDirection,
  SORT_BY_NAME,
  SORT_BY_NEWEST,
  applyListDirection,
  compareNames,
} from '../../../components/list-card/list-sort';
import { matchesListFilter } from '../../../components/list-card/list-filter';
import {
  SelectableChip,
  SelectableChipsComponent,
} from '../../../components/selectable-chips/selectable-chips.component';

interface QueryLink {
  readonly id: string;
  readonly title: string;
  readonly type: string;
  readonly href: UrlTree;
  /** Undefined when the definition has no valid creation timestamp: no date is shown and it sorts last. */
  readonly createdAt: string | undefined;
  readonly createdTime: number;
  /** Comes from the user's personal queries rather than the shared tree. */
  readonly personal: boolean;
  /** Lazily reads the query text for the row's hover preview. */
  readonly loadText: () => Observable<string | undefined>;
}

const defaultLimit = 100;

function queryHref(router: Router, ref: IProjectRef, id: string): UrlTree {
  const page = projectPageHref(ref, ['query', id]);
  const parsed = router.parseUrl(page);
  return new UrlTree(
    parsed.root,
    {
      id,
      ...(ref.projectApi ? { projectApi: ref.projectApi } : {}),
      ...(ref.branch ? { branch: ref.branch } : {}),
    },
    parsed.fragment,
  );
}

function previewQueries(
  router: Router,
  ref: IProjectRef,
  root: IQueryFolder,
  textOf: (id: string, listed?: string) => () => Observable<string | undefined>,
  personal = false,
): QueryLink[] {
  const queries: QueryLink[] = [];
  const visit = (folder: IQueryFolder, path: string): void => {
    for (const query of folder.items ?? []) {
      const id = [path, query.id].filter(Boolean).join('/');
      const dated = isQueryCreationTime(query.createdAt);
      queries.push({
        id,
        title: query.title || query.id,
        type: query.request.queryType,
        createdAt: dated ? query.createdAt : undefined,
        createdTime: dated ? Date.parse(query.createdAt) : NaN,
        personal,
        href: queryHref(router, ref, id),
        loadText: textOf(
          id,
          (query.request as { readonly text?: string } | undefined)?.text,
        ),
      });
    }
    for (const child of folder.folders ?? []) {
      visit(child, [path, child.id].filter(Boolean).join('/'));
    }
  };
  visit(root, '');
  return queries.sort((a, b) => a.title.localeCompare(b.title));
}

/**
 * A read-only flat list of the shared query tree, in a list card: filter, sort (newest first by default) and a row
 * limit. Used by the project overview (limit 100, a link to the Queries page when more match) and by the Queries
 * page (`showAllButton`: the first `limit` rows and a "Show all" button; `typeChips`: query types as selectable
 * chips; `syncUrl`: filter and sort in the URL).
 */
@Component({
  selector: 'sneat-datatug-project-queries-preview',
  standalone: true,
  imports: [
    IonButtons,
    IonIcon,
    ErrorStateComponent,
    RouterLink,
    ListCardComponent,
    QueryListItemComponent,
    SelectableChipsComponent,
    IonBadge,
    IonButton,
    IonItem,
    IonLabel,
    IonList,
  ],
  template: `
    <sneat-datatug-list-card
      cardTitle="Queries"
      filterNoun="queries"
      testId="overview-queries-panel"
      [titleHref]="linkToPage() ? listHref() : undefined"
      [filterable]="state() === 'ready'"
      [count]="state() === 'ready' ? allQueries().length : undefined"
      [matchCount]="matchCount()"
      [sortOptions]="sortOptions"
      [hideSort]="state() !== 'ready'"
      [syncUrl]="syncUrl()"
      [sortAsSelect]="!linkToPage()"
      [(filter)]="filter"
      [(sort)]="sortOrder"
      [(direction)]="sortDirection"
    >
      @if (state() === 'loading') {
        <ion-list>
          <ion-item><ion-label>Loading project queries…</ion-label></ion-item>
        </ion-list>
      } @else if (state() === 'error') {
        <sneat-datatug-error-state
          compact
          what="the queries"
          [error]="failure()"
          (retry)="retry()"
        />
      } @else if (state() === 'empty') {
        <ion-list>
          <ion-item
            ><ion-label
              >No shared queries saved in this project yet.</ion-label
            ></ion-item
          >
        </ion-list>
      }
      @if (linkToPage()) {
        <ion-button
          listActions
          size="small"
          fill="outline"
          [disabled]="!ref()"
          (click)="newQuery()"
          >+ Add</ion-button
        >
      }
      <div listHeader>
        @if (state() === 'ready' && typeChips() && typeItems().length > 1) {
          <sneat-datatug-selectable-chips
            class="type-chips"
            groupLabel="Query type"
            [items]="typeItems()"
            [(selected)]="selectedTypes"
          />
        }
      </div>
      @if (mutationError()) {
        <p role="alert" class="ion-padding">{{ mutationError() }}</p>
      }
      @if (state() === 'ready') {
        <ion-list listRows>
          @for (query of queries(); track query.id) {
            <sneat-datatug-query-list-item
              [queryTitle]="query.title"
              [type]="query.type"
              [createdAt]="query.createdAt"
              [href]="query.href"
              [titleTestId]="'saved-query-' + query.id"
              [loadText]="query.loadText"
            >
              @if (canRemove(query)) {
                <ion-buttons slot="end" queryRowActions>
                  <ion-button
                    [attr.aria-label]="'Manage query ' + query.title"
                    [disabled]="!!removing()"
                    (click)="removeQuery(query)"
                  >
                    <ion-icon slot="icon-only" [icon]="manageIcon" />
                  </ion-button>
                </ion-buttons>
              }
              @if (query.personal) {
                <p queryRowSubtitle>
                  <ion-badge color="medium">Personal</ion-badge>
                </p>
              }
            </sneat-datatug-query-list-item>
          }
        </ion-list>
      }
      @if (state() === 'ready' && matchCount() > queries().length) {
        <div class="query-limit" role="status" listFooter>
          <span
            >Showing {{ queries().length }} of {{ matchCount() }} queries.</span
          >
          @if (showAllButton()) {
            <ion-button
              fill="clear"
              size="small"
              data-testid="queries-show-all"
              (click)="expanded.set(true)"
              >Show all</ion-button
            >
          } @else {
            <a [routerLink]="listHref()">View all queries</a>
          }
        </div>
      }
    </sneat-datatug-list-card>
  `,
  styles: [
    `
      [listHeader]:empty {
        display: none;
      }
      .type-chips {
        padding: 0;
      }
      .query-limit {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 4px 12px;
        padding: 4px 16px 8px;
        color: var(--dt-text-muted);
        font-size: 0.875rem;
      }
    `,
  ],
})
export class ProjectQueriesPreviewComponent implements OnDestroy {
  private mutationEpoch = 0;
  constructor() {
    effect(() => {
      this.ref();
      ++this.mutationEpoch;
      this.removing.set('');
      this.mutationError.set('');
    });
    // Personal queries load beside the shared ones; a tree that cannot be read here contributes nothing.
    effect((onCleanup) => {
      const ref = this.ref();
      this.personalQueries.set([]);
      if (!ref || !this.includePersonal()) return;
      const personal = this.queriesService
        .getQueriesFolder(ref, '~', 'personal')
        .pipe(catchError(() => of(undefined)))
        .subscribe((folder) => {
          this.personalQueries.set(
            folder
              ? previewQueries(
                  this.router,
                  ref,
                  folder,
                  (id, listed) => this.textPreviews.loader(ref, id, listed),
                  true,
                )
              : [],
          );
        });
      onCleanup(() => personal.unsubscribe());
    });
  }
  protected readonly mutationError = signal('');
  protected readonly removing = signal('');
  protected readonly manageIcon = ellipsisVertical;
  private readonly lifecycle = inject(ProjectLifecycleService);
  protected canRemove(query: QueryLink): boolean {
    return !query.personal && !!this.ref();
  }
  protected async removeQuery(query: QueryLink): Promise<void> {
    const ref = this.ref();
    if (
      !ref ||
      !this.sharedQueries().includes(query) ||
      !this.canRemove(query) ||
      this.removing()
    )
      return;
    const epoch = ++this.mutationEpoch;
    const current = () =>
      epoch === this.mutationEpoch &&
      equalProjectRef(ref, this.ref()) &&
      this.sharedQueries().includes(query);
    this.removing.set(query.id);
    this.mutationError.set('');
    try {
      const result = await this.lifecycle.manage(
        ref,
        { kind: 'query', id: query.id.replace(/^~\//, '') },
        query.title,
        { scopeCurrent: current },
      );
      if (current() && result?.refresh) this.retry();
    } catch {
      if (current())
        this.mutationError.set('Project usage could not be opened. Try again.');
    } finally {
      if (epoch === this.mutationEpoch) this.removing.set('');
    }
  }
  private readonly queriesService = inject(QueriesService);
  private readonly injector = inject(Injector);
  protected newQuery(): void {
    const ref = this.ref();
    if (ref)
      this.injector
        .get(QueriesUiService)
        .openNewQuery(ref)
        .catch(
          this.injector
            .get<IErrorLogger>(ErrorLogger)
            .logErrorHandler('Failed to open new query'),
        );
  }
  private readonly router = inject(Router);
  private readonly textPreviews = inject(QueryTextPreviewService);
  private load?: Subscription;
  private readonly sharedState = signal<
    'loading' | 'ready' | 'empty' | 'error'
  >('loading');
  private readonly sharedQueries = signal<readonly QueryLink[]>([]);
  private readonly personalQueries = signal<readonly QueryLink[]>([]);
  /** Shared queries, then the personal ones that no shared query already has. */
  protected readonly allQueries = computed<readonly QueryLink[]>(() => {
    const shared = this.sharedQueries();
    const ids = new Set(shared.map((query) => query.id));
    return [
      ...shared,
      ...this.personalQueries().filter((query) => !ids.has(query.id)),
    ];
  });
  /** Personal queries alone are enough to leave the empty state. */
  protected readonly state = computed(() =>
    this.sharedState() === 'empty' && this.allQueries().length
      ? 'ready'
      : this.sharedState(),
  );
  @Input() querySource?: Observable<IQueryFolder | null | undefined>;
  /** Rows shown before the "Show all" button / "View all queries" link. */
  readonly limit = input(defaultLimit);
  /** Offer a "Show all" button instead of a link to the Queries page. */
  readonly showAllButton = input(false);
  /** Whether the title links to the Queries page (off on that page itself). */
  readonly linkToPage = input(true);
  /**
   * Also list the user's personal queries (marked with a badge). A personal tree that cannot be read here (no agent
   * for a GitHub project, an agent without personal support) just contributes nothing.
   */
  readonly includePersonal = input(false);
  /** Show the query types present as selectable chips. */
  readonly typeChips = input(false);
  readonly syncUrl = input(false);
  protected readonly expanded = signal(false);
  protected readonly sortOptions = [SORT_BY_NEWEST, SORT_BY_NAME] as const;
  protected readonly sortOrder = signal<string>(SORT_BY_NEWEST.id);
  protected readonly sortDirection = signal<ListSortDirection>(
    SORT_BY_NEWEST.defaultDirection,
  );
  /** The quick filter typed in the card; matches a query's title, type or id. */
  readonly filter = signal('');
  /** Types switched on; none selected means every type. */
  protected readonly selectedTypes = signal<ReadonlySet<string>>(new Set());
  protected readonly typeItems = computed<readonly SelectableChip[]>(() =>
    [...new Set(this.allQueries().map((query) => query.type))]
      .sort(compareNames)
      .map((type) => ({ id: type, label: queryTypeLabel(type) })),
  );
  private readonly matching = computed(() => {
    const filter = this.filter();
    const types = this.selectedTypes();
    return this.allQueries().filter(
      (query) =>
        (!types.size || types.has(query.type)) &&
        matchesListFilter(
          filter,
          query.title,
          query.type,
          queryTypeLabel(query.type),
          query.id,
        ),
    );
  });
  protected readonly matchCount = computed(() => this.matching().length);
  /** Newest first by default, undated queries last, ties A-Z; or by name. */
  protected readonly sorted = computed(() => {
    const direction = this.sortDirection();
    const byName = this.sortOrder() === SORT_BY_NAME.id;
    return [...this.matching()].sort((a, b) => {
      const name = compareNames(a.title, b.title) || compareNames(a.id, b.id);
      if (byName) return applyListDirection(name, direction);
      const aDated = Number.isFinite(a.createdTime);
      const bDated = Number.isFinite(b.createdTime);
      if (aDated !== bDated) return aDated ? -1 : 1;
      if (aDated && a.createdTime !== b.createdTime) {
        return applyListDirection(a.createdTime - b.createdTime, direction);
      }
      return name;
    });
  });
  protected readonly queries = computed(() =>
    this.expanded() ? this.sorted() : this.sorted().slice(0, this.limit()),
  );
  protected readonly failure = signal<unknown>(undefined);
  private currentRef?: IProjectRef;
  private readonly ref = signal<IProjectRef | undefined>(undefined);

  /** Re-read a retained list only for its still-current owning project. */
  public reload(expectedRef: IProjectRef): void {
    if (equalProjectRef(expectedRef, this.currentRef)) this.retry();
  }

  protected retry(): void {
    this.projectRef = this.currentRef;
  }
  protected readonly listHref = signal<UrlTree | undefined>(undefined);

  @Input() set projectRef(ref: IProjectRef | undefined) {
    this.load?.unsubscribe();
    // A retry (same project) keeps what the person typed, or what the URL restored, and the personal rows (the
    // personal-queries effect does not rerun for the same ref object, so clearing them here would lose them).
    if (!equalProjectRef(this.currentRef, ref)) {
      this.personalQueries.set([]);
      this.filter.set('');
      this.selectedTypes.set(new Set());
      this.expanded.set(false);
    }
    this.currentRef = ref;
    this.ref.set(ref);
    this.failure.set(undefined);
    this.sharedQueries.set([]);
    this.listHref.set(
      ref ? this.router.parseUrl(projectPageHref(ref, 'queries')) : undefined,
    );
    this.sharedState.set('loading');
    if (!ref) return;
    this.load = (
      this.querySource ??
      this.queriesService.getQueriesFolder(ref, '~', 'shared')
    ).subscribe({
      next: (folder) => {
        try {
          const all = folder
            ? previewQueries(this.router, ref, folder, (id, listed) =>
                // The folder listing leaves `text` unset (the body is a sidecar file); read one query on demand.
                this.textPreviews.loader(ref, id, listed),
              )
            : [];
          this.sharedQueries.set(all);
          this.sharedState.set(all.length ? 'ready' : 'empty');
        } catch (error) {
          this.failure.set(error);
          this.sharedQueries.set([]);
          this.sharedState.set('error');
        }
      },
      error: (error) => {
        this.failure.set(error);
        this.sharedState.set('error');
      },
    });
  }

  ngOnDestroy(): void {
    this.load?.unsubscribe();
  }
}

export function countProjectQueries(
  folder: IQueryFolder | null | undefined,
): number {
  return (
    (folder?.items?.length ?? 0) +
    (folder?.folders ?? []).reduce(
      (total, child) => total + countProjectQueries(child),
      0,
    )
  );
}
