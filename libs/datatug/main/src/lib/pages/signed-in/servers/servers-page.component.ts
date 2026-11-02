import { HttpErrorResponse } from '@angular/common/http';
import { isCanonicalPublicDemo } from '../../../detective/public-scenario-catalog';
import type { IDeclaredDbServerHeader } from '../../../models/definition/apis/database';
import { ProjectLifecycleService } from '../../../project/lifecycle/project-lifecycle.service';
import {
  projectServerKey,
  PROJECT_SERVER_LIFECYCLE_UNAVAILABLE,
} from '../../../project/lifecycle/project-server-identity';
import { ProjectMutationService } from '../../../services/project/project-mutation.service';
import { ProjectDatabase } from '../../../models/definition/project';
import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  IonBackButton,
  IonBadge,
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonMenuButton,
  IonNote,
  IonSegment,
  IonSegmentButton,
  IonToolbar,
  ModalController,
  NavController,
} from '@ionic/angular';
import {
  Observable,
  Subject,
  Subscription,
  forkJoin,
  of,
  throwError,
} from 'rxjs';
import { catchError, map, switchMap, take, takeUntil } from 'rxjs/operators';
import {
  ErrorLogger,
  IErrorLogger,
  STORE_ID_GITHUB_COM,
  STORE_TYPE_GITHUB,
} from '@sneat/core';
import {
  equalProjectRef,
  IProjectRef,
  isSharedProjectRef,
} from '../../../core/project-context';
import { AddDbServerComponent } from '../../../db/modals/add-db-serve/add-db-server.component';
import {
  getDbServerId,
  IDbServer,
  IProjDbServerSummary,
} from '../../../models/definition/apis/database';
import { IEnvironmentFull } from '../../../models/definition/environments';
import { tryProjectUrl } from '../../../nav/nav-models';
import { ProjectContextService } from '../../../services/project/project-context.service';
import { ProjectService } from '../../../services/project/project.service';
import { ProjectQueryApiService } from '../../../services/project/project-query-api.service';
import { DatatugServicesProjectModule } from '../../../services/project/datatug-services-project.module';
import { DatatugServicesUnsortedModule } from '../../../services/unsorted/datatug-services-unsorted.module';
import { DbServerService } from '../../../services/unsorted/db-server.service';
import { ListCardComponent } from '../../../components/list-card/list-card.component';
import { matchesListFilter } from '../../../components/list-card/list-filter';
import {
  ListSortDirection,
  SORT_BY_NAME,
  applyListDirection,
  compareNames,
} from '../../../components/list-card/list-sort';
import { PageContentComponent } from '../../../components/page-content/page-content.component';
import {
  SelectableChip,
  SelectableChipsComponent,
} from '../../../components/selectable-chips/selectable-chips.component';
import { SneatDatatugPageTitleComponent } from '../../../components/page-title/sneat-datatug-page-title.component';
import { EnvironmentService } from '../../../services/unsorted/environment.service';
import { GithubProjectReaderService } from '../../../services/repo/github/github-project-reader.service';
import { isHostedReadRefused } from '../../../services/project/hosted-read-refused';
import {
  ProjectDatabaseGroup,
  ProjectDatabaseSourcesComponent,
  ProjectDatabaseTarget,
} from './project-database-sources.component';

// Same one-off `isGithubStoreId` idiom `EnvironmentService`,
// `DbServerService` and `EnvironmentsPageComponent` each already define for
// themselves — no shared util exists for it in this codebase yet.
const isGithubStoreId = (storeId: string): boolean =>
  storeId === STORE_ID_GITHUB_COM || storeId === STORE_TYPE_GITHUB;

interface ProjectConnectionSource {
  readonly archived?: boolean;
  readonly id?: string;
  readonly dataset?: string;
  readonly storage?: string;
  readonly source?: string;
  readonly readiness?: string;
  readonly query?: string;
  readonly environments?: readonly string[];
}

interface ProjectConnectionCatalog {
  readonly connections?: readonly ProjectConnectionSource[];
}

@Component({
  selector: 'sneat-datatug-servers',
  templateUrl: './servers-page.component.html',
  styleUrls: ['./servers-page.component.scss'],
  imports: [
    // `ProjectContextService` (injected below) and `DbServerService`
    // (injected below, itself needing `ProjectContextService`/
    // `ProjectService`) were plain `@Injectable()`s provided by
    // `DatatugServicesProjectModule`/`DatatugServicesUnsortedModule`
    // respectively. `ProjectContextService` and `ProjectService` are now
    // `providedIn: 'root'` (nav-context-root-singletons), so only
    // `DbServerService` still needs `DatatugServicesUnsortedModule`; the
    // project-module import is now redundant, left for a follow-up cleanup.
    // Neither was declared here before, so navigating to this page from
    // the project side menu's "Servers" item threw `NG0201: No provider
    // found for ProjectContextService` (confirmed live, S135, 2026-09-10).
    // Same cause as `EnvironmentsPageComponent`/`QueriesPageComponent`'s own
    // documented `DatatugNavContextService` fix (S120 PR #89, S121 Task 17
    // item B.1) — this page doesn't inject `DatatugNavContextService`
    // itself, so it needs this narrower two-module subset, not the full
    // five-module bundle those pages declare.
    //
    // This page's own constructor reads `ProjectContextService.current$`
    // directly (rather than `DatatugNavContextService.currentProject`, the
    // pattern most other side-menu pages use): that stream previously never
    // actually emitted here, because `ProjectContextService` was a plain
    // `@Injectable()` and this page's own lazy-loaded route held a SEPARATE
    // instance from whichever page's `DatatugNavContextService` fed the
    // "real" one (S136, found live before `nav-context-root-singletons`
    // landed). Now that `ProjectContextService` is `providedIn: 'root'`,
    // every page shares the one true instance and this stream resolves
    // correctly again — confirmed live, S136, against a GitHub-store project
    // whose database inventory is aggregated from its environments.
    DatatugServicesProjectModule,
    DatatugServicesUnsortedModule,
    FormsModule,
    SneatDatatugPageTitleComponent,
    IonHeader,
    IonToolbar,
    IonButtons,
    IonBackButton,
    IonContent,
    IonItem,
    IonLabel,
    IonList,
    IonNote,
    IonSegment,
    IonSegmentButton,
    IonIcon,
    IonButton,
    IonBadge,
    IonMenuButton,
    ListCardComponent,
    PageContentComponent,
    SelectableChipsComponent,
    ProjectDatabaseSourcesComponent,
  ],
})
export class ServersPageComponent implements OnDestroy {
  private readonly mutations = inject(ProjectMutationService);
  private readonly lifecycle = inject(ProjectLifecycleService);
  protected readonly getDbServerId = getDbServerId;
  private readonly projectContextService = inject(ProjectContextService);
  private readonly errorLogger = inject<IErrorLogger>(ErrorLogger);
  private readonly modalCtrl = inject(ModalController);
  private readonly navCtrl = inject(NavController);
  private readonly dbServerService = inject(DbServerService);
  private readonly environmentService = inject(EnvironmentService);
  private readonly projectService = inject(ProjectService);
  private readonly projectQueries = inject(ProjectQueryApiService);
  private readonly githubReader = inject(GithubProjectReaderService);

  protected tab: 'db' | 'web' | 'api' = 'db';

  // A signal, not a plain field: this app is zoneless
  // (provideZonelessChangeDetection(), main.ts) — written from inside
  // `.subscribe()` callbacks below, which never trigger change detection on
  // their own for a plain field. See AGENTS.md's "Change detection & state"
  // section and pages/signed-in/project/project-page.component.ts (PR #95)
  // for the established pattern.
  protected readonly dbServers = signal<IProjDbServerSummary[] | undefined>(
    undefined,
  );
  protected readonly declaredServerHeaders = signal<
    readonly IDeclaredDbServerHeader[]
  >([]);
  protected readonly visibleDeclaredServerHeaders = computed(() => {
    const filter = this.filterText().trim().toLowerCase();
    return this.declaredServerHeaders()
      .filter(
        (row) => !filter || row.lifecycleId.toLowerCase().includes(filter),
      )
      .sort((a, b) =>
        applyListDirection(
          compareNames(a.lifecycleId, b.lifecycleId),
          this.direction(),
        ),
      );
  });
  protected readonly filterText = signal('');
  protected readonly declaredServerFilterEmpty = computed(
    () =>
      this.declaredServerHeaders().length > 0 &&
      this.visibleDeclaredServerHeaders().length === 0 &&
      !!this.filterText().trim(),
  );
  protected readonly sortOptions = [SORT_BY_NAME] as const;
  protected readonly direction = signal<ListSortDirection>('asc');
  protected readonly dbServersError = signal<string | undefined>(undefined);
  protected readonly catalogSources = signal<
    readonly ProjectConnectionSource[] | undefined
  >(undefined);
  protected readonly projectDatabases = signal<readonly ProjectDatabase[]>([]);
  protected readonly catalogError = signal<string | undefined>(undefined);

  // Every source group the checked environments contribute, before the text filter (the list card's count).
  private readonly environmentGroups = computed((): ProjectDatabaseGroup[] => {
    const groups = new Map<string, ProjectDatabaseGroup>();
    const selected = this.selectedEnvironmentIds();
    const environmentFilterAvailable = this.environments() !== undefined;
    const add = (
      key: string,
      title: string,
      kind: ProjectDatabaseGroup['kind'],
      instance: ProjectDatabaseGroup['instances'][number],
    ) => {
      const existing = groups.get(key);
      if (existing?.instances.some((item) => item.key === instance.key)) return;
      groups.set(key, {
        key,
        title,
        kind,
        instances: [...(existing?.instances ?? []), instance],
      });
    };
    for (const environment of this.environments() ?? []) {
      if (!selected.has(environment.id)) continue;
      for (const server of environment.dbServers ??
        environment.dbServer ??
        []) {
        for (const catalog of server.catalogs ?? []) {
          if (!catalog) continue;
          add(`database:${catalog}`, catalog, 'database', {
            key: scopedKey('catalog', [
              environment.id,
              catalog,
              serverKey(server),
            ]),
            // Named as the catalog page titles it, "<catalog> (<environment>)", so two placements of one
            // catalog (e.g. dev and local) read apart instead of both showing "Registered catalog".
            title: `${catalog} (${environment.id})`,
            driver: server.driver,
            detail: serverLocation(server),
            environments: [environment.id],
            availability:
              'Registered catalog · metadata available when scanned',
            target: {
              kind: 'catalog',
              environment: environment.id,
              catalog,
            },
          });
        }
      }
    }
    for (const source of this.catalogSources() ?? []) {
      const dataset = source.dataset;
      if (
        !dataset ||
        this.projectDatabases().some(
          (database) => database.connectionId === source.id,
        )
      )
        continue;
      if (
        environmentFilterAvailable &&
        source.environments?.length &&
        !source.environments.some((environment) => selected.has(environment))
      ) {
        continue;
      }
      const environments = [...(source.environments ?? [])].sort();
      add(`database:${dataset}`, dataset, 'database', {
        key: scopedKey('declaration', [
          dataset,
          source.id ?? '',
          source.storage ?? '',
          source.source ?? '',
          source.readiness ?? '',
          source.query ?? '',
          ...environments,
        ]),
        title: source.id || source.storage || 'Declared connection',
        driver: this.sourceFormat(source),
        detail: '',
        environments,
        availability: this.sourceAccess(source),
        source: source.source,
      });
    }
    for (const database of this.projectDatabases()) {
      const source = this.catalogSources()?.find(
        (item) => item.id === database.connectionId,
      );
      const environments = source?.environments ?? [];
      if (
        environmentFilterAvailable &&
        environments.length &&
        !environments.some((id) => selected.has(id))
      )
        continue;
      add(
        `database:${source?.dataset || database.id}`,
        source?.dataset || database.title || database.id,
        'database',
        {
          key: `project-database:${database.id}`,
          title: database.id,
          driver: source ? this.sourceFormat(source) : 'OpenVaultDB',
          detail: '',
          environments,
          availability: 'OpenVaultDB · browse tables and run queries',
          source: source?.source,
          target: { kind: 'database', databaseId: database.id },
        },
      );
    }
    for (const summary of this.filteredDbServers() ?? []) {
      if (!summary.dbServer.host?.trim() && !summary.dbServer.path?.trim())
        continue;
      const location = serverLocation(summary.dbServer);
      add(
        `server:${summary.lifecycleId ?? serverKey(summary.dbServer)}`,
        location,
        'server',
        {
          key: `server:${summary.lifecycleId ?? serverKey(summary.dbServer)}`,
          title: summary.lifecycleId ?? 'Configured server',
          driver: summary.dbServer.driver,
          detail: location,
          environments: summary.environments?.map((item) => item.envId) ?? [],
          availability: summary.dbServer.path?.trim()
            ? 'File source · server inventory'
            : 'Server inventory',
          deleting: this.isDeleting(summary.dbServer),
          ...(this.canOpenDbServer(summary.dbServer)
            ? {
                target: {
                  kind: 'server' as const,
                  server: summary.dbServer,
                  declaredServerId: summary.lifecycleId,
                },
              }
            : {}),
        },
      );
    }
    return [...groups.values()].map((group) => ({
      ...group,
      instances: [...group.instances].sort((a, b) =>
        a.key.localeCompare(b.key),
      ),
    }));
  });

  // The rows shown: text-filtered and ordered A-Z (or Z-A) by name.
  protected readonly databaseGroups = computed((): ProjectDatabaseGroup[] => {
    const filter = this.filterText();
    const direction = this.direction();
    return this.environmentGroups()
      .filter((group) =>
        matchesListFilter(
          filter,
          group.title,
          ...group.instances.flatMap((instance) => [
            instance.title,
            instance.driver,
            instance.detail,
            instance.availability,
            ...instance.environments,
          ]),
        ),
      )
      .sort((a, b) =>
        applyListDirection(compareNames(a.title, b.title), direction),
      );
  });

  protected readonly databaseCount = computed(
    () =>
      this.environmentGroups().filter((group) => group.kind === 'database')
        .length,
  );

  // Same basis as `databaseCount`: everything the checked environments contribute, before the text filter.
  protected readonly instanceCount = computed(() =>
    this.environmentGroups().reduce(
      (total, group) => total + group.instances.length,
      0,
    ),
  );

  protected readonly environmentChips = computed((): SelectableChip[] =>
    (this.environments() ?? []).map((environment) => ({
      id: environment.id,
      label: environment.title || environment.id,
    })),
  );

  protected readonly databaseSourcesLoading = computed(
    () =>
      (this.environments() === undefined && !this.environmentsError()) ||
      (this.catalogSources() === undefined && !this.catalogError()) ||
      (this.dbServers() === undefined && !this.dbServersError()),
  );

  protected readonly databaseSourcesEmptyMessage = computed(() => {
    const hasDefinitions =
      (this.catalogSources()?.length ?? 0) > 0 ||
      (this.dbServers()?.some((server) => !!server.dbServer.host?.trim()) ??
        false) ||
      (this.environments()?.some((environment) =>
        (environment.dbServers ?? environment.dbServer ?? []).some(
          (server) => !!server.catalogs?.length,
        ),
      ) ??
        false);
    return this.filterText().trim() ||
      (!!this.environments()?.length &&
        this.selectedEnvironmentIds().size === 0) ||
      hasDefinitions
      ? 'No database sources match the current filters.'
      : 'No databases are configured in this project.';
  });

  // The project's environment list. The previous "Local"/"PROD" checkboxes
  // were hard-coded text with no binding to project configuration.
  // `undefined` while loading.
  protected readonly environments = signal<IEnvironmentFull[] | undefined>(
    undefined,
  );
  protected readonly environmentsError = signal<string | undefined>(undefined);

  // Which environment ids are currently checked — seeded to "every
  // environment" once `environments` arrives (loadEnvironments() below),
  // matching this page's previous all-checked-by-default look. Drives
  // `filteredDbServers` below.
  protected readonly selectedEnvironmentIds = signal<ReadonlySet<string>>(
    new Set<string>(),
  );

  // The list the template actually renders: `dbServers()` narrowed to the
  // environments currently checked. A row whose `environments` breakdown is
  // `undefined` (the live-agent read path — see `IProjDbServerSummary`'s own
  // doc comment) always passes through unfiltered; a row WITH a breakdown is
  // dropped once none of its contributing environments remain checked, and
  // otherwise gets its own `databasesCount` recomputed from only the checked
  // environments. The DB-servers tab badge and the footer "Total:" line both
  // read this same signal's `.length`, so — unlike the hard-coded `2` badge
  // this replaces — they can never disagree with each other or with the
  // rows actually shown (S153, the founder's "numbers mismatch" ruling).
  protected readonly filteredDbServers = computed(
    (): IProjDbServerSummary[] | undefined => {
      const servers = this.dbServers();
      if (!servers) {
        return undefined;
      }
      const selected = this.selectedEnvironmentIds();
      const environmentFilterAvailable = this.environments() !== undefined;
      return servers
        .map((server) => {
          if (!server.environments || !environmentFilterAvailable) {
            return server;
          }
          const environments = server.environments.filter((e) =>
            selected.has(e.envId),
          );
          return {
            ...server,
            databasesCount: environments.reduce(
              (sum, e) => sum + e.databasesCount,
              0,
            ),
            environments,
          };
        })
        .filter(
          (server) => !server.environments || server.environments.length > 0,
        );
    },
  );

  private readonly destroyed = new Subject<void>();
  private loadEpoch = 0;
  private dbServersRequest = 0;
  private environmentsRequest = 0;
  private catalogRequest = 0;
  private catalogSummary?: Subscription;
  // Written from the same `.subscribe()` callback as `dbServers` above.
  // Never read by the template, but kept as a signal too for consistency
  // and so tools/check-zoneless-fields.mjs doesn't need a carve-out for it.
  private readonly target = signal<IProjectRef | undefined>(undefined);
  // A signal, not a plain field mutated in place: `this.isDeletingServer[id]
  // = ...` / `delete this.isDeletingServer[id]` from deleteDbServer()'s
  // `.subscribe()` callback below used to mutate a plain `Record` — a
  // different zoneless-unsafe shape than the "this.field = ..." pattern
  // tools/check-zoneless-fields.mjs originally looked for (in-place
  // mutation, not reassignment of this field), flagged as a follow-up in
  // the S138 report and fixed here (S147) once the detector was extended to
  // also catch this shape. Written via `.update()` with an immutable copy —
  // see `setDeleting()` below.
  private readonly isDeletingServer = signal<Record<string, boolean>>({});

  constructor() {
    this.projectContextService.current$
      .pipe(takeUntil(this.destroyed))
      .subscribe((target) => {
        const previousTarget = this.target();
        if (!equalProjectRef(previousTarget, target)) {
          const epoch = ++this.loadEpoch;
          this.clearLoadedState();
          if (target) {
            this.loadDbServers(target, epoch);
            this.loadEnvironments(target, epoch);
            this.loadCatalogSources(target, epoch);
          }
        }
        this.target.set(target);
      });
  }

  ngOnDestroy() {
    this.catalogSummary?.unsubscribe();
    this.loadEpoch++;
    this.destroyed.next();
    this.destroyed.complete();
  }

  protected selectAllEnvironments(): void {
    this.selectedEnvironmentIds.set(
      new Set(this.environments()?.map((environment) => environment.id) ?? []),
    );
  }

  protected clearEnvironments(): void {
    this.selectedEnvironmentIds.set(new Set());
  }

  /** A searchable label for configured server inventory. */
  protected serverLabel(dbServer: IDbServer): string {
    return (
      dbServer.host?.trim() ||
      dbServer.path?.trim() ||
      (dbServer.driver === 'sqlite3'
        ? 'Local SQLite databases'
        : 'Host not declared')
    );
  }

  protected canOpenDbServer(dbServer: IDbServer): boolean {
    return !!dbServer.host?.trim() && !dbServer.path?.trim();
  }

  protected sourceFormat(source: ProjectConnectionSource): string {
    switch (source.storage) {
      case 'sqlite':
        return 'SQLite';
      case 'postgresql':
        return 'PostgreSQL';
      case 'ingitdb':
        return 'inGitDB';
      default:
        return source.storage || 'Unknown format';
    }
  }

  protected sourceAccess(source: ProjectConnectionSource): string {
    if (source.readiness === 'public-api') return 'Public API declared';
    if (
      source.readiness === 'hosted-repository' &&
      source.query === 'local-checkout-required'
    )
      return 'Hosted repository declared · local checkout required';
    if (source.readiness === 'hosted-repository')
      return 'Hosted repository declared';
    return source.readiness || 'Setup required';
  }

  protected retryDbServers(): void {
    const target = this.target();
    if (target) this.loadDbServers(target, this.loadEpoch);
  }

  protected retryCatalogSources(): void {
    const target = this.target();
    if (target) this.loadCatalogSources(target, this.loadEpoch);
  }

  protected retryEnvironments(): void {
    const target = this.target();
    if (target) this.loadEnvironments(target, this.loadEpoch);
  }

  protected openDatabaseTarget(target: ProjectDatabaseTarget): void {
    if (target.kind === 'server' && target.server) {
      this.goDbServer({
        dbServer: target.server,
        databasesCount: 0,
        lifecycleId: target.declaredServerId,
      });
      return;
    }
    const project = this.target();
    if (project && target.kind === 'database' && target.databaseId) {
      const url = tryProjectUrl(project, ['database', target.databaseId]);
      if (typeof url === 'string') void this.navCtrl.navigateForward(url);
      return;
    }
    if (!project || !target.environment || !target.catalog) return;
    const url = tryProjectUrl(project, [
      'env',
      target.environment,
      'db',
      target.catalog,
    ]);
    if (typeof url !== 'string') {
      this.errorLogger.logError(
        new Error(`no exact address for the project (${url.reason})`),
        'Failed to navigate to database catalog',
      );
      return;
    }
    this.navCtrl
      .navigateForward(url)
      .catch((err) =>
        this.errorLogger.logError(
          err,
          'Failed to navigate to database catalog',
        ),
      );
  }

  protected removeDatabaseServer(
    event: Event,
    target: ProjectDatabaseTarget,
  ): void {
    const server = target.server;
    const summary = this.dbServers()?.find(
      (candidate) =>
        server &&
        candidate.dbServer === server &&
        candidate.lifecycleId === target.declaredServerId,
    );
    if (summary) this.deleteDbServer(event, summary);
  }

  /**
   * S160 (NG04002, 100% reproducible on every store/project — founder
   * report, 2026-09-10): this used to build `['project', '.@' +
   * this.target()?.storeId, 'servers', 'db', driver, host]` — an ABSOLUTE
   * array starting at a bare `'project'` segment with no `store/:storeId`
   * prefix at all, and a `host` segment left blank (`NaN`-producing) for
   * any host-less server. The real route lives at `/store/:storeId/
   * project/:projectId/servers/db/:dbDriver/:dbServerId`
   * (`datatug-routing-proj.ts`'s `'servers'` entry, now `loadChildren` into
   * `ServersPageRoutingModule`) — same `store/<id>/project/<id>/...` shape
   * every other project sub-page link uses (`projectUrl()`,
   * `nav/nav-models.ts`; c.f. `DatatugNavService.projectPageUrl()`/
   * `goCatalog()`; a GitHub project is at its short address). `getDbServerId()` (database.ts) supplies the
   * `:dbServerId` segment, including the host-less placeholder.
   */
  goDbServer(dbServer: IProjDbServerSummary): void {
    const target = this.target();
    if (!target) {
      return;
    }
    if (!this.canOpenDbServer(dbServer.dbServer)) {
      return;
    }
    const url = tryProjectUrl(target, [
      'servers',
      'db',
      dbServer.dbServer.driver,
      getDbServerId(dbServer.dbServer),
    ]);
    if (typeof url !== 'string') {
      this.errorLogger.logError(
        new Error(`no exact address for the project (${url.reason})`),
        'Failed to navigate to DB server page',
      );
      return;
    }
    const navigation =
      dbServer.dbServer.path || dbServer.lifecycleId
        ? this.navCtrl.navigateForward(url, {
            queryParams: {
              serverPath: dbServer.dbServer.path ?? null,
              declaredServerId: dbServer.lifecycleId ?? null,
            },
            queryParamsHandling: 'merge',
          })
        : this.navCtrl.navigateForward(url);
    navigation.catch((err) =>
      this.errorLogger.logError(err, 'Failed to navigate to DB server page'),
    );
  }

  async deleteDbServer(
    event: Event,
    dbServer: IProjDbServerSummary,
  ): Promise<void> {
    event.preventDefault();
    event.stopPropagation();
    const target = this.target(),
      epoch = this.loadEpoch;
    if (!target || !this.dbServers()?.includes(dbServer)) return;
    const id = serverId(dbServer.dbServer);
    const current = () =>
      epoch === this.loadEpoch &&
      this.target() === target &&
      !!this.dbServers()?.includes(dbServer);
    this.setDeleting(id, true);
    try {
      const result = await this.lifecycle.manage(
        target,
        { kind: 'server', id: dbServer.lifecycleId || id },
        id,
        {
          scopeCurrent: current,
          unavailableReason: dbServer.lifecycleId
            ? undefined
            : PROJECT_SERVER_LIFECYCLE_UNAVAILABLE,
        },
      );
      if (current() && result?.refresh) this.loadDbServers(target, epoch);
    } catch (error) {
      if (epoch === this.loadEpoch)
        this.errorLogger.logError(
          error,
          'Failed to open database server usage',
        );
    } finally {
      if (epoch === this.loadEpoch) this.setDeleting(id, false);
    }
  }

  public isDeleting(dbServer: IDbServer): boolean {
    return this.isDeletingServer()[serverId(dbServer)] ?? false;
  }

  /** Immutable `isDeletingServer` update: `true` marks `id` as deleting,
   * `false` removes it from the map (rather than storing `false`) so the map
   * doesn't grow unboundedly across the page's lifetime. */
  private setDeleting(id: string, deleting: boolean): void {
    this.isDeletingServer.update((byId) => {
      if (deleting) {
        return { ...byId, [id]: true };
      }
      if (!(id in byId)) {
        return byId;
      }
      const next = { ...byId };
      delete next[id];
      return next;
    });
  }

  async addDbServer() {
    if (!(await this.mutations.allow(this.target(), 'New database server')))
      return;
    const epoch = this.loadEpoch;
    this.modalCtrl
      .create({
        component: AddDbServerComponent,
        componentProps: { projectRef: this.target() },
      })
      .then((modal) => {
        modal.onDidDismiss().then((result) => {
          if (!result.data || epoch !== this.loadEpoch) return;
          const projDbServerSummary = result.data as IProjDbServerSummary;
          const dbServers = this.dbServers();
          // Matches the pre-signal behaviour: if the list hasn't loaded yet,
          // this silently no-ops (same as the old `this.dbServers?.push()`).
          if (dbServers) {
            this.dbServers.set([...dbServers, projDbServerSummary]);
          }
        });
        modal
          .present()
          .catch((err) =>
            this.errorLogger.logError(
              err,
              'Failed to present AddDbServerComponent as modal',
            ),
          );
      })
      .catch((err) =>
        this.errorLogger.logError(
          err,
          'Failed to create a modal for AddDbServerComponent',
        ),
      );
  }

  private serverDiscoveryError(error: unknown, fallback: string): string {
    return error instanceof HttpErrorResponse &&
      error.status === 501 &&
      error.error?.error?.code === 'server_discovery_scope_unsupported'
      ? 'Server discovery is not supported for this project with your current access.'
      : fallback;
  }

  private loadDbServers(target: IProjectRef, epoch: number): void {
    const request = ++this.dbServersRequest;
    this.dbServers.set(undefined);
    this.dbServersError.set(undefined);
    this.declaredServerHeaders.set([]);
    if (target.storeId === 'firestore') {
      this.dbServerService
        .listActiveDeclaredServerHeaders(target)
        .pipe(takeUntil(this.destroyed))
        .subscribe({
          next: (headers) => {
            if (epoch !== this.loadEpoch || request !== this.dbServersRequest)
              return;
            this.declaredServerHeaders.set(headers);
            this.dbServers.set([]);
          },
          error: (err) => {
            if (epoch !== this.loadEpoch || request !== this.dbServersRequest)
              return;
            this.dbServersError.set(
              this.serverDiscoveryError(
                err,
                'Saved server identities could not be loaded. The provider may need an update.',
              ),
            );
            this.errorLogger.logError(
              err,
              'Failed to load saved server identities',
            );
          },
        });
      return;
    }
    const inventory =
      isGithubStoreId(target.storeId) && !isCanonicalPublicDemo(target);
    (inventory
      ? this.dbServerService.listActiveServerInventory(target)
      : this.dbServerService
          .listActiveDbServers(target)
          .pipe(map((rows) => ({ rows, headers: [] })))
    )
      .pipe(takeUntil(this.destroyed))
      .subscribe({
        next: ({ rows, headers }) => {
          if (epoch !== this.loadEpoch || request !== this.dbServersRequest)
            return;
          this.declaredServerHeaders.set(headers);
          this.dbServers.set(rows);
        },
        error: (err) => {
          if (epoch !== this.loadEpoch || request !== this.dbServersRequest)
            return;
          this.dbServers.set(undefined);
          this.dbServersError.set(
            inventory
              ? this.serverDiscoveryError(
                  err,
                  'Database servers could not be loaded.',
                )
              : 'Database servers could not be loaded.',
          );
          this.errorLogger.logError(err, 'Failed to load list of DB servers');
        },
      });
  }

  /** Same GitHub-vs-agent split `EnvironmentsPageComponent` already uses
   * (pages/signed-in/environments) — reused here rather than reimplemented,
   * since it already knows how to read each store's real environment list
   * (`EnvironmentService.listEnvironments()` for GitHub, `ProjectService`'s
   * own `getFull()` for a live agent). Every environment starts checked,
   * matching this page's previous (hard-coded) all-checked look. */
  private loadEnvironments(target: IProjectRef, epoch: number): void {
    const request = ++this.environmentsRequest;
    let initialized = false;
    this.environments.set(undefined);
    this.environmentsError.set(undefined);
    const environments$ = isGithubStoreId(target.storeId)
      ? this.environmentService
          .listEnvironments(target)
          .pipe(
            switchMap((environments) =>
              this.withGithubCatalogs(target, environments),
            ),
          )
      : this.projectService
          .getFull(target)
          .pipe(map((full) => full.environments || []));
    environments$.pipe(takeUntil(this.destroyed)).subscribe({
      next: (environments) => {
        if (epoch !== this.loadEpoch || request !== this.environmentsRequest)
          return;
        this.environments.set(environments);
        const live = new Set(environments.map((environment) => environment.id));
        this.selectedEnvironmentIds.set(
          initialized
            ? new Set(
                [...this.selectedEnvironmentIds()].filter((id) => live.has(id)),
              )
            : live,
        );
        initialized = true;
      },
      error: (err) => {
        if (epoch !== this.loadEpoch || request !== this.environmentsRequest)
          return;
        this.environments.set(undefined);
        this.environmentsError.set('Environments could not be loaded.');
        this.errorLogger.logError(err, 'Failed to load project environments');
      },
    });
  }

  private loadCatalogSources(target: IProjectRef, epoch: number): void {
    const request = ++this.catalogRequest;
    this.catalogSources.set(undefined);
    this.catalogError.set(undefined);
    this.catalogSummary?.unsubscribe();
    if (isSharedProjectRef(target)) {
      this.catalogSources.set([]);
      this.catalogError.set(
        'Database connection declarations are unavailable for shared projects.',
      );
      return;
    }
    this.projectDatabases.set([]);
    this.catalogSummary = this.projectService
      .watchProjectSummary(target)
      .pipe(
        takeUntil(this.destroyed),
        catchError(() => of(undefined)),
      )
      .subscribe((summary) => {
        if (epoch === this.loadEpoch && request === this.catalogRequest)
          this.projectDatabases.set(
            Array.isArray(summary?.databases) ? summary.databases : [],
          );
      });
    this.connectionCatalog(target)
      .pipe(take(1))
      .pipe(takeUntil(this.destroyed))
      .subscribe({
        next: (catalog) => {
          if (epoch !== this.loadEpoch || request !== this.catalogRequest)
            return;
          this.catalogSources.set(
            (catalog?.connections ?? []).filter(
              (connection) => !connection.archived,
            ),
          );
        },
        error: () => {
          if (epoch !== this.loadEpoch || request !== this.catalogRequest)
            return;
          this.catalogSources.set([]);
          this.catalogError.set(
            'Database connection declarations could not be loaded.',
          );
        },
      });
  }

  /**
   * The authenticated catalogue API refuses a signed-out visitor (the client
   * rejects before sending, or the API answers 401), which
   * hid every declared connection (e.g. the public demo's Northwind) behind
   * "could not be loaded". A GitHub project's `connections/*.json` files are
   * ordinary repository files, so when the API refuses (401/403) or has no
   * such catalogue (404) fall back to the same browser-direct repository
   * reader the other public pages use. Any other failure (409 when the
   * signed-in user has no connected GitHub credential, outage, network,
   * malformed response) also tries that reader, and is surfaced as the error
   * banner only when the repository read yields nothing as well.
   */
  private connectionCatalog(
    target: IProjectRef,
  ): Observable<ProjectConnectionCatalog> {
    const api$ =
      this.projectQueries.connectionCatalog<ProjectConnectionCatalog>(target);
    if (!isGithubStoreId(target.storeId)) return api$;
    return api$.pipe(
      catchError((error: unknown) => {
        if (isHostedReadRefused(error))
          return this.readGithubConnections(target);
        // A signed-in visitor whose hosted API read fails for any other
        // reason (e.g. 409 github_not_connected when no GitHub credential has
        // ever been connected, 409 reauthorization_required when the grant
        // expired or was revoked, 503 while GitHub is unavailable) still gets what the
        // repository itself publishes. If that read finds nothing, or fails
        // too, the original API error is what the page reports.
        return this.readGithubConnections(target).pipe(
          map((catalog) => {
            if (!catalog.connections?.length) throw error;
            return catalog;
          }),
          catchError(() => throwError(() => error)),
        );
      }),
    );
  }

  /**
   * The shared environment list deliberately carries no connection data, so a
   * public GitHub project's registered catalogs (each environment's
   * `dbServers[].catalogs`) are read here from the same repository reader,
   * keeping only the driver, location and catalog names this page lists. The
   * reader caches each file per commit, so this adds no request for files the
   * environment list already read. An environment the hosted API already
   * returned with servers is kept as it is.
   */
  private withGithubCatalogs(
    target: IProjectRef,
    environments: IEnvironmentFull[],
  ): Observable<IEnvironmentFull[]> {
    if (!environments.length) return of(environments);
    return forkJoin(
      environments.map((environment) =>
        environment.dbServers || environment.dbServer
          ? of(environment)
          : this.githubReader
              .getEnvironmentSummary(target.projectId, environment.id)
              .pipe(
                map((summary): IEnvironmentFull => ({
                  ...environment,
                  dbServers: (summary.dbServers ?? []).map((server) => ({
                    id: server.id,
                    driver: server.driver,
                    host: server.host,
                    ...(server.port !== undefined ? { port: server.port } : {}),
                    ...(server.path !== undefined ? { path: server.path } : {}),
                    catalogs: server.catalogs,
                  })),
                })),
                // A missing or unreadable file only loses that environment's
                // catalog rows, never the environment list itself.
                catchError(() => of(environment)),
              ),
      ),
    );
  }

  private readGithubConnections(
    target: IProjectRef,
  ): Observable<ProjectConnectionCatalog> {
    const reader = this.githubReader;
    return reader.listDirectory(target.projectId, 'connections').pipe(
      map((entries) =>
        entries
          .filter(
            (entry) => entry.type === 'file' && /\.json$/i.test(entry.name),
          )
          .map((entry) => entry.name)
          .sort(),
      ),
      switchMap((names) =>
        names.length
          ? forkJoin(
              names.map((name) =>
                reader.getRawText(target.projectId, `connections/${name}`),
              ),
            )
          : of([] as (string | undefined)[]),
      ),
      map((texts) => {
        // Files are read in sorted-name order; the first declaration of an
        // id wins. A file that is not valid JSON is skipped, not fatal.
        const byId = new Map<string, ProjectConnectionSource>();
        const anonymous: ProjectConnectionSource[] = [];
        for (const text of texts) {
          if (!text) continue;
          let parsed: ProjectConnectionCatalog;
          try {
            parsed = JSON.parse(text) as ProjectConnectionCatalog;
          } catch {
            continue;
          }
          for (const connection of parsed?.connections ?? []) {
            if (connection.id === undefined) anonymous.push(connection);
            else if (!byId.has(connection.id))
              byId.set(connection.id, connection);
          }
        }
        return { connections: [...byId.values(), ...anonymous] };
      }),
    );
  }

  private clearLoadedState(): void {
    this.declaredServerHeaders.set([]);
    this.dbServers.set(undefined);
    this.dbServersError.set(undefined);
    this.environments.set(undefined);
    this.environmentsError.set(undefined);
    this.selectedEnvironmentIds.set(new Set());
    this.catalogSources.set(undefined);
    this.projectDatabases.set([]);
    this.catalogError.set(undefined);
  }
}

const serverId = projectServerKey;
const serverKey = projectServerKey;

const serverLocation = (server: IDbServer): string =>
  server.path?.trim() ||
  (server.host?.trim()
    ? `${server.host.trim()}${server.port ? `:${server.port}` : ''}`
    : 'Project configuration');

// JSON preserves case and whitespace while length-safe array encoding avoids
// collisions between scopes such as ["a:b", "c"] and ["a", "b:c"].
const scopedKey = (kind: string, scope: readonly string[]): string =>
  `${kind}:${JSON.stringify(scope)}`;
