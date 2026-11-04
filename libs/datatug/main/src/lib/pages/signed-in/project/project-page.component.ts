import { OpenInTerminalComponent } from '../../../components/open-in-terminal/open-in-terminal.component';
import { GraphActionsComponent } from '../../../codegrapher/graph-actions.component';
import { ProjectForkButtonComponent } from '../../../project/new-project/project-fork-button.component';
import { CopyToCloudButtonComponent } from '../../../project/new-project/copy-to-cloud-button.component';
import { ProjectCloneSourceComponent } from '../../../project/project-clone-source.component';
import { LocalProjectActionsComponent } from '../../../project/local-project-actions.component';
import { ImproveItFeedbackTrigger } from '@datatug/product-profiles';
import {
  ProjectItemCreationService,
  NewProjectItem,
} from '../../../services/project/project-item-creation.service';
import { ProjectChallengesComponent } from '../../../challenges/project-challenges.component';
import { SourceEntriesComponent } from '../../../source-workspace/source-entries.component';
import { SharedEvidenceLinkComponent } from '../../../evidence/shared-evidence-link.component';
import { BusinessClockChipComponent } from '../../../source-workspace/business-clock-chip.component';
import {
  Component,
  OnDestroy,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { merge, race, Subject, of, Observable } from 'rxjs';
import { catchError, shareReplay, switchMap, takeUntil } from 'rxjs/operators';
import { SneatAuthStateService } from '@sneat/auth-core';
import { ErrorLogger, IErrorLogger } from '@sneat/core';
import { IRecord } from '@sneat/data';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  IonBackButton,
  IonBadge,
  IonButton,
  IonButtons,
  IonCard,
  IonCardContent,
  IonChip,
  IonContent,
  IonHeader,
  IonIcon,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonList,
  IonMenuButton,
  IonSegment,
  IonSegmentButton,
  IonSkeletonText,
  IonTitle,
  IonToolbar,
  NavController,
  ViewDidLeave,
  ViewWillEnter,
} from '@ionic/angular';
import { DatatugCoreModule } from '../../../core/datatug-core.module';
import {
  IProjectRef,
  equalProjectRef,
  isSharedProjectRef,
} from '../../../core/project-context';
import { projectKindOf } from '../../../core/project-kind';
import { isCanonicalDemoDbProject } from '../../../core/demo-db-project';
import { IEnvironmentFull } from '../../../models/definition/environments';
import { environmentPresentation } from '../../../models/definition/environment-presentation';
import { IEntity } from '../../../models/definition/metapedia/entity';
import {
  IProjBoard,
  IProjectSummary,
  IProjEntity,
  IProjEnv,
  IProjItemBrief,
  ProjectItem,
  ProjectItemType,
} from '../../../models/definition/project';
import {
  IProjectContext,
  parseDatatugStoreRef,
  storeIdToDisplayLabel,
  tryProjectUrl,
} from '../../../nav/nav-models';
import { ProjectTracker } from '../../../services/nav/contexts/project.tracker';
import { DatatugNavService } from '../../../services/nav/datatug-nav.service';
import { DatatugServicesNavModule } from '../../../services/nav/datatug-services-nav.module';
import { DatatugServicesProjectModule } from '../../../services/project/datatug-services-project.module';
import { ProjectService } from '../../../services/project/project.service';
import { DatatugServicesStoreModule } from '../../../services/repo/datatug-services-store.module';
import { DatatugServicesUnsortedModule } from '../../../services/unsorted/datatug-services-unsorted.module';
import { ProjectAssetsReadService } from '../../../services/project/project-assets-read.service';
import { qualifiedLocalReadVersionGuidance } from '../../../services/project/project-query-api.service';
import { DemoDbConnectionsComponent } from './demo-db-connections.component';
import {
  type FirstProjectConnection,
  SpaceProjectDatabasesComponent,
} from './space-project-databases.component';
import { ProjectIntroPanelComponent } from './intro-panel/project-intro-panel.component';
import {
  QueriesService,
  isGithubReadOnlyProject,
} from '../../../queries/queries.service';
import type { IQueryFolder } from '../../../models/definition/query-def';
import { ProjectQueriesPreviewComponent } from './project-queries-preview.component';
import { ProjectDatabaseServersPreviewComponent } from './project-database-servers-preview.component';
import { NoticeCardComponent } from '../../../components/notice-card/notice-card.component';
import {
  MetaBadge,
  MetaBadgesComponent,
} from '../../../components/meta-badges/meta-badges.component';
import { PageContentComponent } from '../../../components/page-content/page-content.component';
import {
  ListSortDirection,
  SORT_BY_NAME,
  applyListDirection,
  compareNames,
} from '../../../components/list-card/list-sort';
import { ListCardComponent } from '../../../components/list-card/list-card.component';
import { matchesListFilter } from '../../../components/list-card/list-filter';
import { ErrorStateComponent } from '../../../components/error-state/error-state.component';
import { CloudProjectActionsComponent } from '../../../project/cloud-project-actions.component';
import { ProjectHeaderMenuComponent } from '../../../project/project-header-menu.component';
import { ProjectQuickSearchBoxComponent } from '../../../quick-search/project-quick-search-box.component';
import { projectPageHref } from '../../../nav/project-page-href';
import { GitHubReauthorizationBannerComponent } from '../../../project/new-project/github-reauthorization-banner.component';
import { GithubAuthorizationStateService } from '../../../services/project/github-authorization-state.service';
import { readGithubProjectId } from '@datatug/project-address';
import {
  isHostedReadRefused,
  isSignedOut,
} from '../../../services/project/hosted-read-refused';

/**
 * The words for a read the hosted API declined to answer, before the shared friendly mapping sees it: signed out gets
 * a quiet "sign in" note, a refused actor or a missing resource (403/404) says access is needed. Undefined for any
 * other failure, which the error state words itself.
 */
/** The environment `create_cloud_project` makes, which board reads and saves of a Space project use. */
const SPACE_PROJECT_ENVIRONMENT = 'dev';
/** Stands for "the boards read failed" in the stream of reads, so the list already on screen is left alone. */
const KEEP_LISTED_BOARDS = Symbol('keep-listed-boards');

function refusedReadHint(error: unknown, what: string): string | undefined {
  if (isSignedOut(error)) return `Sign in to see ${what}.`;
  if (isHostedReadRefused(error))
    return `Seeing ${what} needs access to this project in DataTug.`;
  return undefined;
}

@Component({
  selector: 'sneat-datatug-project',
  templateUrl: './project-page.component.html',
  styleUrls: ['./project-page.component.scss'],
  imports: [
    OpenInTerminalComponent,
    ProjectForkButtonComponent,
    CopyToCloudButtonComponent,
    ProjectCloneSourceComponent,
    LocalProjectActionsComponent,
    GraphActionsComponent,
    CloudProjectActionsComponent,
    ProjectHeaderMenuComponent,
    SharedEvidenceLinkComponent,
    SourceEntriesComponent,
    ProjectChallengesComponent,
    BusinessClockChipComponent,
    RouterLink,
    ErrorStateComponent,
    DatatugCoreModule,
    DatatugServicesNavModule,
    DatatugServicesProjectModule,
    DatatugServicesStoreModule,
    DatatugServicesUnsortedModule,
    DemoDbConnectionsComponent,
    SpaceProjectDatabasesComponent,
    ProjectIntroPanelComponent,
    ProjectQueriesPreviewComponent,
    ProjectDatabaseServersPreviewComponent,
    NoticeCardComponent,
    MetaBadgesComponent,
    PageContentComponent,
    ListCardComponent,
    ProjectQuickSearchBoxComponent,
    GitHubReauthorizationBannerComponent,
    IonHeader,
    IonToolbar,
    IonButtons,
    IonMenuButton,
    IonBackButton,
    IonTitle,
    IonContent,
    IonCard,
    IonCardContent,
    IonBadge,
    IonChip,
    IonSegment,
    IonSegmentButton,
    IonButton,
    IonItem,
    IonItemDivider,
    IonLabel,
    IonIcon,
    IonList,
    IonSkeletonText,
  ],
})
export class ProjectPageComponent
  implements OnDestroy, ViewWillEnter, ViewDidLeave
{
  protected readonly feedback = inject(ImproveItFeedbackTrigger);
  private readonly creation = inject(ProjectItemCreationService);
  addItem(kind: NewProjectItem): void {
    void this.creation.open(this.project()?.ref, kind, {
      cloudProject: this.cloudProject(),
    });
  }
  private readonly githubAuthorization = inject(
    GithubAuthorizationStateService,
  );
  protected readonly githubRequestFloor = signal(0);
  private readonly errorLogger = inject<IErrorLogger>(ErrorLogger);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly datatugNavService = inject(DatatugNavService);
  private readonly projectService = inject(ProjectService);
  private readonly auth = inject(SneatAuthStateService);
  private readonly projectAssets = inject(ProjectAssetsReadService);
  private readonly queriesService = inject(QueriesService);
  protected readonly querySource = signal<
    Observable<IQueryFolder | null | undefined> | undefined
  >(undefined);
  private readonly navController = inject(NavController);
  /**
   * A DataTug Cloud project in its Space (not a branch or project API view): its Overview has the tab strip, each tab
   * reading through the Space-scoped backend reads (journey REQ space-project-routes-and-overview).
   */
  protected readonly spaceOverview = computed(() => {
    const ref = this.project()?.ref;
    return !!ref && isSharedProjectRef(ref) && !ref.projectApi && !ref.branch;
  });
  /**
   * A project `create_cloud_project` made in its own Space (`dedicatedSpace` in its summary, read by `projectKindOf`).
   * Only these get the Databases default tab, their own catalog list, boards in `dev` and the DemoDB Add sheet; until
   * the summary says so, a Space project keeps the legacy behaviour.
   */
  protected readonly cloudProject = computed(
    () => this.spaceOverview() && projectKindOf(this.project()) === 'cloud',
  );
  /** The first database the Databases tab last read; kept when the tab is left, dropped for another project. */
  protected readonly firstConnectionRead = signal<
    FirstProjectConnection | undefined
  >(undefined);
  /** The intro panel's Browse stage target, from the Databases tab's own read: no catalog read of its own. */
  protected readonly firstConnectionId = computed(() => {
    const read = this.firstConnectionRead();
    return read && equalProjectRef(read.projectRef, this.project()?.ref)
      ? read.connectionId
      : undefined;
  });
  /** The Databases tab has answered for this project, with or without a database. */
  protected readonly firstConnectionKnown = computed(() =>
    equalProjectRef(
      this.firstConnectionRead()?.projectRef,
      this.project()?.ref,
    ),
  );
  private spaceBoardsRequested = false;
  private spaceCancel?: Observable<unknown>;

  // readonly DbModel = ProjectItem.dbModel as const;

  protected goEnvironments(): void {
    this.datatugNavService.goProject(this.project(), 'environments');
  }

  // Summary responses repaint the zoneless project identity and metadata.
  protected readonly project = signal<IProjectContext | undefined>(undefined);
  private readonly authState = toSignal(this.auth.authState, {
    initialValue: undefined,
  });
  protected readonly signedIn = computed(() => {
    const state = this.authState();
    return (
      state?.status === 'authenticated' &&
      !!state.user?.uid &&
      state.user.isAnonymous !== true
    );
  });
  protected readonly projectTitle = computed(() => {
    const project = this.project();
    if (project?.brief?.title) return project.brief.title;
    const ref = project?.ref;
    if (!ref) return 'Project';
    if (ref.storeId === 'github.com' || ref.storeId === 'github') {
      const address = readGithubProjectId(ref.projectId);
      if (address.ok) return address.id.folder || address.id.repo;
    }
    return ref.projectId;
  });
  /**
   * The title the ⋯ menu's Archive sheet shows as its header. A Space project's title comes only from its brief or
   * summary, never the project id fallback above, so the Archive sheet can't name the project by its id while the
   * summary loads; an empty value lets the menu fall back to the user's brief.
   */
  protected readonly actionsProjectTitle = computed(() => {
    const project = this.project();
    return project?.ref?.spaceID
      ? (project.brief?.title ?? '')
      : this.projectTitle();
  });
  protected readonly projectMetadata = computed((): readonly MetaBadge[] => {
    const project = this.project();
    if (!project) return [];
    const { ref } = project;
    return [
      ref.storeId !== 'firestore'
        ? { label: 'Store', value: this.storeDisplayLabel(ref.storeId) }
        : undefined,
      ref.branch ? { label: 'Branch', value: ref.branch } : undefined,
    ].filter((value): value is MetaBadge => !!value);
  });
  /** The project's access level, as a badge beside its title in the header. */
  protected readonly projectAccess = computed(
    () => this.project()?.brief?.access,
  );
  /** The ⋯ menu's Open graph item opens it here, where its follow-up content (download, publish) shows. */
  protected readonly graphActions = viewChild(GraphActionsComponent);
  /** The overview Quick Search text; cleared when the project changes. */
  readonly quickSearchQuery = signal('');

  protected readonly publicDataHref = computed(() => {
    const ref = this.project()?.ref;
    return ref && !ref.spaceID
      ? this.router.parseUrl(projectPageHref(ref, 'public-data'))
      : undefined;
  });
  protected readonly projectItemsUnsupported = computed(() => {
    const ref = this.project()?.ref;
    return !!(ref?.spaceID || ref?.projectApi || ref?.branch);
  });
  protected readonly projectAssetsUnsupported = computed(
    () => !!this.project()?.ref.spaceID,
  );

  /**
   * The read-only "Store" field shows this instead of the raw
   * `project.ref.storeId` so an agent store reads as the actual URL the
   * browser calls (`http://localhost:8989`), not the raw id
   * (`http-localhost:8989`) — see `storeIdToDisplayLabel()` in
   * `nav-models.ts` and its twin use in `DatatugStorePageComponent`. A
   * plain function, not a stored field: purely derived from
   * `project.ref.storeId`, called directly from the template.
   */
  protected readonly storeDisplayLabel = storeIdToDisplayLabel;

  protected readonly metadataState = signal<
    'loading' | 'available' | 'unavailable' | 'contextual'
  >('loading');
  protected readonly metadataReadError = signal<string | undefined>(undefined);
  /** The failure behind `metadataReadError`, so the error state can word a rate limit or an outage plainly. */
  protected readonly metadataFailure = signal<unknown>(undefined);
  protected readonly metadataGuidance = signal<string | undefined>(undefined);
  protected readonly activeTab = signal<
    'boards' | 'queries' | 'entities' | 'databases'
  >('boards');
  protected readonly overviewTabs = [
    { id: 'boards', label: 'Boards' },
    { id: 'queries', label: 'Queries' },
    { id: 'entities', label: 'Meanings' },
    { id: 'databases', label: 'Databases' },
  ] as const;
  protected readonly environments = signal<IEnvironmentFull[] | undefined>(
    undefined,
  );
  protected readonly environmentFailure = signal<unknown>(undefined);
  protected readonly environmentError = signal(false);
  protected readonly environmentErrorMessage = signal<string | undefined>(
    undefined,
  );
  protected readonly boards = signal<IProjBoard[] | undefined>(undefined);
  protected readonly boardFailure = signal<unknown>(undefined);
  /** All the overview reads failed together (a rate limit, an outage): the page shows one state, not one per section. */
  protected readonly everythingFailed = computed(
    () =>
      this.metadataState() !== 'contextual' &&
      !this.project()?.ref?.spaceID &&
      this.environmentError() &&
      this.boardError() &&
      this.entityError(),
  );
  protected readonly boardError = signal(false);
  protected readonly boardErrorMessage = signal<string | undefined>(undefined);
  protected readonly entities = signal<IRecord<IEntity>[] | undefined>(
    undefined,
  );
  protected readonly entityFailure = signal<unknown>(undefined);
  protected readonly entityError = signal(false);
  protected readonly entityErrorMessage = signal<string | undefined>(undefined);
  protected readonly environmentPresentation = environmentPresentation;
  protected readonly canListChallenges = isGithubReadOnlyProject;
  /** Quick client-side filters typed in the Boards and Entities overview cards. */
  readonly boardFilter = signal('');
  readonly entityFilter = signal('');
  /** Boards and entities have no date, so A-Z / Z-A is their only ordering. */
  protected readonly nameSortOptions = [SORT_BY_NAME] as const;
  readonly boardSort = signal<string>(SORT_BY_NAME.id);
  readonly boardDirection = signal<ListSortDirection>('asc');
  readonly entitySort = signal<string>(SORT_BY_NAME.id);
  readonly entityDirection = signal<ListSortDirection>('asc');
  protected readonly filteredBoards = computed(() => {
    const filter = this.boardFilter();
    const direction = this.boardDirection();
    return (this.boards() ?? [])
      .filter((board) => matchesListFilter(filter, board.title, board.id))
      .sort((a, b) =>
        applyListDirection(
          compareNames(a.title || a.id, b.title || b.id),
          direction,
        ),
      );
  });
  protected readonly filteredEntities = computed(() => {
    const filter = this.entityFilter();
    const direction = this.entityDirection();
    return (this.entities() ?? [])
      .filter((entity) =>
        matchesListFilter(filter, entity.dbo?.title, entity.id),
      )
      .sort((a, b) =>
        applyListDirection(
          compareNames(a.dbo?.title || a.id, b.dbo?.title || b.id),
          direction,
        ),
      );
  });
  /** Each overview card's title links to the section's full page. */
  protected readonly sectionHref = computed(() => {
    const ref = this.project()?.ref;
    return {
      boards: ref ? projectPageHref(ref, 'boards') : undefined,
      entities: ref ? projectPageHref(ref, 'meanings') : undefined,
      servers: ref ? projectPageHref(ref, 'servers') : undefined,
      access: ref?.spaceID ? projectPageHref(ref, 'access') : undefined,
    };
  });
  protected readonly sandboxHref = computed(() => {
    const ref = this.project()?.ref;
    return isCanonicalDemoDbProject(ref)
      ? projectPageHref(ref, 'demo-db-sandbox')
      : undefined;
  });
  private readonly scopeChanged = new Subject<void>();

  protected destroyed = new Subject<boolean>();

  protected isActiveView = false;

  private readonly projectTracker: ProjectTracker;

  constructor() {
    const route = this.route;
    console.log(
      'ProjectPageComponent.constructor()',
      route?.snapshot?.paramMap,
    );
    route.fragment
      ?.pipe(takeUntil(this.destroyed))
      .subscribe((fragment) => this.applyFragment(fragment));
    this.projectTracker = new ProjectTracker(this.destroyed, route);
    this.projectTracker.projectRef.subscribe({
      next: this.setProjRef,
      error: this.errorLogger.logErrorHandler(
        'Failed to get project ref for ProjectPageComponent',
      ),
    });
  }

  private setProjRef = (ref: IProjectRef) => {
    try {
      this.githubRequestFloor.set(this.githubAuthorization.captureFloor());
      this.scopeChanged.next();
      if (!equalProjectRef(this.project()?.ref, ref))
        this.quickSearchQuery.set('');
      this.project.set({
        ref,
        store: { ref: parseDatatugStoreRef(ref.storeId) },
      });
      this.metadataState.set('loading');
      this.metadataReadError.set(undefined);
      this.metadataFailure.set(undefined);
      this.applyFragment(this.route.snapshot?.fragment);
      this.querySource.set(undefined);
      this.environments.set(undefined);
      this.entities.set(undefined);
      this.boards.set(undefined);
      this.boardFilter.set('');
      this.entityFilter.set('');
      this.environmentError.set(false);
      this.environmentErrorMessage.set(undefined);
      this.environmentFailure.set(undefined);
      this.entityError.set(false);
      this.entityErrorMessage.set(undefined);
      this.entityFailure.set(undefined);
      this.boardError.set(false);
      this.boardErrorMessage.set(undefined);
      this.boardFailure.set(undefined);
      // These fixed-asset reads use the complete project ref so branch and
      // connection selectors stay aligned. Shared Space asset shortcuts remain
      // excluded because that API does not expose these asset collections.
      const cancel$ = race([this.scopeChanged, this.destroyed]);
      if (!ref.spaceID) {
        const queries$ = this.queriesService
          .getQueriesFolder(ref, '~', 'shared')
          .pipe(shareReplay({ bufferSize: 1, refCount: true }));
        this.querySource.set(queries$);
        const environments$ = this.projectAssets.environments(ref);
        environments$
          .pipe(
            takeUntil(cancel$),
            catchError((error) => {
              this.environmentError.set(true);
              this.environmentFailure.set(error);
              this.environmentErrorMessage.set(
                qualifiedLocalReadVersionGuidance(error) ??
                  refusedReadHint(error, 'environments'),
              );
              if (!isSignedOut(error)) {
                this.errorLogger.logError(
                  error,
                  'Failed to load overview environments',
                  { show: false },
                );
              }
              return of(undefined);
            }),
          )
          .subscribe((items) => this.environments.set(items));
        this.projectAssets
          .boards(ref)
          .pipe(
            takeUntil(cancel$),
            catchError((error) => {
              this.boardError.set(true);
              this.boardFailure.set(error);
              this.boardErrorMessage.set(
                qualifiedLocalReadVersionGuidance(error) ??
                  refusedReadHint(error, 'boards'),
              );
              if (!isSignedOut(error)) {
                this.errorLogger.logError(
                  error,
                  'Failed to load overview boards',
                  { show: false },
                );
              }
              return of(undefined);
            }),
          )
          .subscribe((items) => this.boards.set(items));
        this.projectAssets
          .entities(ref)
          .pipe(
            takeUntil(cancel$),
            catchError((error) => {
              this.entityError.set(true);
              this.entityFailure.set(error);
              this.entityErrorMessage.set(
                qualifiedLocalReadVersionGuidance(error) ??
                  refusedReadHint(error, 'entities'),
              );
              if (!isSignedOut(error)) {
                this.errorLogger.logError(
                  error,
                  'Failed to load overview entities',
                  { show: false },
                );
              }
              return of(undefined);
            }),
          )
          .subscribe((items) =>
            this.entities.set(
              items
                ?.map((item) => ({
                  id: item.id,
                  dbo: item as unknown as IEntity,
                }))
                .toSorted((a, b) => a.id.localeCompare(b.id)),
            ),
          );
      } else if (this.spaceOverview()) {
        this.loadSpaceOverview(ref, cancel$);
      }
      this.projectService
        .watchProjectSummaryStatus(ref)
        .pipe(takeUntil(cancel$))
        .subscribe({
          next: (status) => {
            if (!equalProjectRef(this.project()?.ref, ref)) return;
            if (status.status === 'contextual') {
              // No summary/title/access/owner fields are fabricated from a bound projection.
              this.onProjectSummaryChanged(ref, undefined);
              this.metadataState.set('contextual');
              this.metadataFailure.set(undefined);
              this.metadataReadError.set(undefined);
              this.metadataGuidance.set(undefined);
              this.environments.set([...status.view.items]);
              this.environmentError.set(false);
              this.environmentFailure.set(undefined);
              this.environmentErrorMessage.set(status.view.reason);
              return;
            }
            if (
              status.status === 'pending' &&
              this.metadataState() === 'contextual'
            ) {
              this.environments.set(undefined);
              this.metadataState.set('loading');
              return;
            }
            this.onProjectSummaryChanged(
              ref,
              status.status === 'ready' ? status.summary : undefined,
            );
          },
          complete: () => {
            if (
              equalProjectRef(this.project()?.ref, ref) &&
              this.metadataState() === 'loading'
            ) {
              this.onProjectSummaryChanged(ref, undefined);
            }
          },
          error: (error) => {
            if (!equalProjectRef(this.project()?.ref, ref)) return;
            this.onProjectSummaryChanged(ref, undefined);
            this.metadataFailure.set(error);
            this.metadataGuidance.set(
              qualifiedLocalReadVersionGuidance(error) ?? undefined,
            );
            this.metadataReadError.set(
              qualifiedLocalReadVersionGuidance(error) ??
                'Project details could not be loaded. Check access and refresh to try again.',
            );
            this.errorLogger.logError(
              error,
              'Failed to load project summary for project page',
              { show: false },
            );
          },
        });
    } catch (e) {
      this.errorLogger.logError(
        e,
        'Failed to set projectRef at ProjectPageComponent',
      );
    }
  };

  /** Queries from `all_queries` and boards from `all_boards` in the project's `dev` environment. */
  private loadSpaceOverview(
    ref: IProjectRef,
    cancel$: Observable<unknown>,
  ): void {
    this.querySource.set(
      this.queriesService
        .getQueriesFolder(ref, '~', 'shared')
        .pipe(shareReplay({ bufferSize: 1, refCount: true })),
    );
    this.spaceCancel = cancel$;
    this.spaceBoardsRequested = false;
  }

  /**
   * Boards of a DataTug Cloud project, from `all_boards` in its `dev` environment; read once its summary marks it,
   * and again each time a board is saved in it (Add to dashboard, the board page), so the tab and its count follow.
   */
  private loadCloudProjectBoards(ref: IProjectRef): void {
    if (this.spaceBoardsRequested || !this.spaceCancel) return;
    this.spaceBoardsRequested = true;
    merge(
      of(undefined),
      this.projectAssets.boardsChanged(ref, SPACE_PROJECT_ENVIRONMENT),
      this.boardsRetry,
    )
      .pipe(
        // A newer read replaces an older one still in flight; a failed read does not end the saves it waits for.
        switchMap(() =>
          this.projectAssets.boards(ref, SPACE_PROJECT_ENVIRONMENT).pipe(
            catchError((error) => {
              this.boardError.set(true);
              this.boardFailure.set(error);
              this.boardErrorMessage.set(refusedReadHint(error, 'boards'));
              if (!isSignedOut(error))
                this.errorLogger.logError(
                  error,
                  'Failed to load overview boards',
                  { show: false },
                );
              return of(KEEP_LISTED_BOARDS);
            }),
          ),
        ),
        takeUntil(this.spaceCancel),
      )
      .subscribe((items) => {
        // A failed re-read leaves a list that loaded once on screen; the error is shown beside it.
        if (items === KEEP_LISTED_BOARDS) return;
        this.boardError.set(false);
        this.boardFailure.set(undefined);
        this.boardErrorMessage.set(undefined);
        this.boards.set(items);
      });
  }

  ionViewWillEnter(): void {
    if (this.githubRequestFloor() === Number.MAX_SAFE_INTEGER)
      this.githubRequestFloor.set(this.githubAuthorization.captureFloor());
    this.isActiveView = true;
  }

  ionViewDidLeave(): void {
    this.githubRequestFloor.set(Number.MAX_SAFE_INTEGER);
    this.isActiveView = false;
  }

  ngOnDestroy(): void {
    this.scopeChanged.next();
    this.scopeChanged.complete();
    this.destroyed.next(true);
    this.destroyed.complete();
  }

  // noinspection JSUnusedGlobalSymbols
  protected goDbModel(): void {
    this.goProjItemPage(ProjectItem.dbModel);
  }

  // public createEntity = (title: string) => {
  // 	return this.createProjItem(ProjectItem.Entity, title, this.entityService.createEntity);
  // }

  // noinspection JSUnusedGlobalSymbols
  protected goEnvironment(projEnv: IProjEnv): void {
    this.datatugNavService.goEnvironment(this.project(), projEnv);
  }

  private applyFragment(fragment: string | null | undefined): void {
    const tab = fragment?.startsWith('tab=') ? fragment.slice(4) : undefined;
    const known = this.overviewTabs.find((candidate) => candidate.id === tab);
    this.activeTab.set(
      known?.id ??
        (isCanonicalDemoDbProject(this.project()?.ref)
          ? 'queries'
          : this.cloudProject()
            ? 'databases'
            : 'boards'),
    );
  }

  protected selectTab(tab: unknown): void {
    const known = this.overviewTabs.find((candidate) => candidate.id === tab);
    if (!known || known.id === this.activeTab()) return;
    this.activeTab.set(known.id);
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParamsHandling: 'preserve',
      fragment: `tab=${known.id}`,
    });
  }

  // noinspection JSUnusedGlobalSymbols
  protected goProjFolder(projItemType: ProjectItemType): void {
    const project = this.project();
    if (!project?.ref?.projectId) {
      this.errorLogger.logError(
        new Error('Can not navigate to project folder'),
        '!this.projBrief.id',
      );
      return;
    }
    const url = tryProjectUrl(
      project.ref,
      projItemType === 'query' ? 'queries' : `${projItemType}s`,
    );
    if (typeof url !== 'string') {
      this.errorLogger.logError(
        new Error(`no exact address for the project (${url.reason})`),
        'Failed to navigate to project item page: ' + projItemType,
      );
      return;
    }
    this.navController
      .navigateForward(url, {
        state: {
          project,
        },
      })
      .catch((err) =>
        this.errorLogger.logError(
          err,
          'Failed to navigate to project item page: ' + url,
        ),
      );
  }

  // noinspection JSUnusedGlobalSymbols
  protected goEntity(entity: IProjEntity): void {
    const project = this.project();
    if (!project) {
      return;
    }
    this.datatugNavService.goEntity(project, entity);
  }

  // noinspection JSUnusedGlobalSymbols
  protected goBoard(board: IProjBoard): void {
    const project = this.project();
    if (!project) {
      return;
    }
    this.datatugNavService.goBoard(project, board);
  }

  // noinspection JSUnusedGlobalSymbols
  protected getItemLink = (path: string) => (item: IProjItemBrief) =>
    `${path}/${item.id}`;

  // private onProjectIdChanged(): void {
  // 	console.log('ProjectPageComponent.onProjectIdChanged()', this.project.ref);
  // 	if (this.projectSubscription) {
  // 		this.projectSubscription.unsubscribe();
  // 	}
  // 	if (this.project?.ref) {
  // 		this.projectSubscription = this.projectService.watchProjectSummary(this.project.ref).pipe(
  // 			takeUntil(this.destroyed),
  // 		).subscribe({
  // 			next: projectSummary => this.onProjectSummaryChanged(this.project.ref, projectSummary),
  //
  // 		});
  // 	}
  // }

  private onProjectSummaryChanged(
    ref: IProjectRef,
    summary?: IProjectSummary,
  ): void {
    console.log(
      'ProjectPageComponent.onProjectSummaryChanged():',
      ref,
      summary,
    );
    if (!equalProjectRef(this.project()?.ref, ref)) return;
    this.metadataState.set(summary ? 'available' : 'unavailable');
    if (!summary) {
      this.project.set({
        ref,
        store: { ref: parseDatatugStoreRef(ref.storeId) },
      });
      return;
    }
    const wasCloudProject = this.cloudProject();
    this.project.set({
      ...this.project(),
      ref,
      brief: { access: summary.access, title: summary.title },
      summary,
    });
    if (this.cloudProject()) {
      this.loadCloudProjectBoards(ref);
      // The summary just marked a DataTug Cloud project: with no tab chosen, open on Databases.
      if (!wasCloudProject) this.applyFragment(this.route.snapshot?.fragment);
    }
  }

  /** Retry on a failed re-read: reads the boards again and keeps the list that loaded on screen meanwhile. */
  private readonly boardsRetry = new Subject<void>();
  protected retryBoards(): void {
    this.boardsRetry.next();
  }

  protected retryMetadata(): void {
    const ref = this.project()?.ref;
    if (ref) this.setProjRef(ref);
  }

  private goProjItemPage(page: ProjectItemType): void {
    switch (page) {
      case ProjectItem.environment:
        page = 'env' as ProjectItemType;
        break;
    }
    const project = this.project();
    this.datatugNavService.goProjPage(page, project, {
      projectContext: project,
    });
  }
}
