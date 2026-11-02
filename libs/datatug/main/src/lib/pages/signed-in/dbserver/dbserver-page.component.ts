import {
  Component,
  DestroyRef,
  Injector,
  OnDestroy,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import {
  IonBackButton,
  IonBadge,
  IonButtons,
  IonButton,
  IonCard,
  IonContent,
  IonHeader,
  IonIcon,
  IonInput,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonList,
  IonMenuButton,
  IonSegment,
  IonSegmentButton,
  IonText,
  IonToolbar,
} from '@ionic/angular';
import { map, takeUntil } from 'rxjs/operators';
import { combineLatest, of, Subject, Subscription } from 'rxjs';
import { ErrorLogger, IErrorLogger } from '@sneat/core';
import {
  DbServerService,
  GITHUB_DBSERVER_DETAIL_MESSAGE,
} from '../../../services/unsorted/db-server.service';
import { ProjectContextService } from '../../../services/project/project-context.service';
import { DatatugServicesUnsortedModule } from '../../../services/unsorted/datatug-services-unsorted.module';
import {
  IDbServer,
  IDbServerSummary,
  IDbCatalogSummary,
  getDbServerFromId,
} from '../../../models/definition/apis/database';
import { SneatDatatugPageTitleComponent } from '../../../components/page-title/sneat-datatug-page-title.component';
import { IProjectRef } from '../../../core/project-context';
import { ProjectLifecycleService } from '../../../project/lifecycle/project-lifecycle.service';
import { projectItemScope } from '../../../project/lifecycle/project-item-scope';
import {
  projectServerKey,
  projectServerEndpointKey,
  PROJECT_SERVER_LIFECYCLE_UNAVAILABLE,
} from '../../../project/lifecycle/project-server-identity';
import { DatatugNavService } from '../../../services/nav/datatug-nav.service';
import { ellipsisVertical } from 'ionicons/icons';
import { PageContentComponent } from '../../../components/page-content/page-content.component';

@Component({
  selector: 'sneat-datatug-dbserver',
  templateUrl: './dbserver-page.component.html',
  imports: [
    // `DbServerService` (injected below) is a plain `@Injectable()`,
    // provided by `DatatugServicesUnsortedModule` — its own dependencies
    // (`HttpClient`, `ProjectContextService`, `ProjectService`,
    // `GithubProjectReaderService`) are all `providedIn: 'root'`
    // (nav-context-root-singletons) and need no module here.
    // `servers/db/:dbDriver/:dbServerId` (this page's own bare route,
    // `datatug-routing-proj.ts`) had no ancestor route or module supplying
    // `DbServerService`, so clicking a server from the Servers list threw
    // `NG0201` (confirmed live, S136) — same fix, same cause, as
    // the sibling pages' identical provider comments.
    DatatugServicesUnsortedModule,
    SneatDatatugPageTitleComponent,
    IonHeader,
    IonToolbar,
    IonButtons,
    IonButton,
    PageContentComponent,
    IonBackButton,
    IonMenuButton,
    IonContent,
    IonCard,
    IonItemDivider,
    IonIcon,
    IonLabel,
    IonItem,
    IonInput,
    IonSegment,
    IonSegmentButton,
    IonBadge,
    IonList,
    FormsModule,
    IonText,
  ],
  styles: [
    'ion-button { min-width: 44px; min-height: 44px; } ion-label { white-space: normal; overflow-wrap: anywhere; }',
  ],
})
export class DbserverPageComponent implements OnDestroy {
  private readonly errorLogger = inject<IErrorLogger>(ErrorLogger);
  private readonly route = inject(ActivatedRoute);
  private readonly dbServerService = inject(DbServerService);
  private readonly projectContextService = inject(ProjectContextService);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  private readonly project = signal<IProjectRef | undefined>(undefined);
  private readonly ownerSelector = signal<readonly string[]>([]);
  private readonly scope = projectItemScope(
    () => this.project(),
    () => [this.dbServer(), this.ownerSelector()],
  );
  readonly ownerChoices = signal<readonly string[]>([]);
  private readonly choicesScope = signal<string | undefined>(undefined);
  private declarationRead = 0;
  private readonly loadedScope = signal<string | undefined>(undefined);
  private readonly declaredServer = signal<IDbServer | undefined>(undefined);
  private readonly declaredLifecycleId = signal<string | undefined>(undefined);
  private reads = new Subscription();
  private requestedIdentity?: string;
  readonly managing = signal(false);
  readonly managementError = signal('');
  readonly declarationError = signal('');
  readonly summaryError = signal(false);
  readonly catalogsError = signal(false);
  readonly manageIcon = ellipsisVertical;
  readonly canManage = computed(
    () => !!this.declaredServer() && this.loadedScope() === this.scope(),
  );

  readonly verifiedDeclarationId = computed(() =>
    this.canManage() ? this.declaredLifecycleId() : undefined,
  );

  tab: 'known' | 'unknown' = 'known';
  // Signals, not plain fields: this app is zoneless
  // (provideZonelessChangeDetection(), main.ts) — every one of these is
  // written from inside `.subscribe()` callbacks below, which never
  // trigger change detection on their own for a plain field. See
  // AGENTS.md's "Change detection & state" section and
  // pages/signed-in/project/project-page.component.ts (PR #95) for the
  // established pattern.
  public readonly dbServer = signal<IDbServer | undefined>(undefined);
  public readonly dbServerSummary = signal<IDbServerSummary | undefined>(
    undefined,
  );
  public readonly dbServerCatalogs = signal<IDbCatalogSummary[] | undefined>(
    undefined,
  );
  public readonly loadingSummary = signal(true);
  public readonly loadingCatalogs = signal(true);
  public readonly envs = signal<string[] | undefined>(undefined);
  // Set instead of calling `errorLogger.logError()` when a GitHub-store
  // project's read-only limitation (`GITHUB_DBSERVER_DETAIL_MESSAGE`) is
  // the reason a card has no data — an expected, not-a-bug outcome that
  // gets its own friendly notice in both cards rather than an error toast.
  public readonly readOnlyNotice = signal<string | undefined>(undefined);

  private readonly destroyed = new Subject<void>();

  constructor() {
    const dbServer$ = combineLatest([
      this.route.paramMap,
      this.route.queryParamMap ?? of(undefined),
    ]).pipe(
      map(([q, query]) => {
        const id = q.get('dbServerId');
        const driver = q.get('dbDriver');
        const server = driver && id ? getDbServerFromId(driver, id) : undefined;
        const path = query?.get('serverPath');
        return {
          server: server && path ? { ...server, path } : server,
          owners: query?.getAll?.('declaredServerId') ?? [],
        };
      }),
    );
    // `route.paramMap` and `projectContextService.current$` used to be two
    // independent subscriptions (S161): `loadData()` ran off `current$`
    // alone and read `this.dbServer()`'s value at that moment. Whichever of
    // the two streams happened to deliver first decided the outcome — when
    // `current$` (a `BehaviorSubject`, replaying synchronously on
    // subscribe) already held the project and fired before `paramMap` had
    // produced a value, `loadData()` ran with `dbServer` still `undefined`,
    // so `loadSummary()`/`loadCatalogs()`'s own `if (!dbServer) return;`
    // guard exited silently — no HTTP call, no `.subscribe()` error
    // callback, `loadingSummary`/`loadingCatalogs` left at their initial
    // `true` forever, and nothing ever re-ran `loadData()` once `dbServer`
    // did arrive. Reproduced with a red test (paramMap as an unfed
    // `Subject`, `current$` pre-resolved) in this component's own spec.
    // `combineLatest` removes the ordering dependency entirely: `loadData()`
    // now runs only once BOTH values are known, and reruns whenever either
    // changes afterwards.
    combineLatest([dbServer$, this.projectContextService.current$])
      .pipe(takeUntil(this.destroyed))
      .subscribe(([selection, target]) => {
        this.project.set(target);
        this.dbServer.set(selection.server);
        this.ownerSelector.set(selection.owners);
        this.loadData();
      });
    effect(() => {
      const identity = this.scope();
      untracked(() => {
        if (identity !== this.requestedIdentity) this.loadData();
      });
    });
  }

  ngOnDestroy() {
    // console.log('DbserverPage.ngOnDestroy()');
    this.destroyed.next();
    this.destroyed.complete();
    this.reads.unsubscribe();
  }

  private loadData(): void {
    this.reads.unsubscribe();
    this.reads = new Subscription();
    const identity = this.scope(),
      project = this.project(),
      server = this.dbServer();
    this.requestedIdentity = identity;
    const read = ++this.declarationRead;
    this.ownerChoices.set([]);
    this.choicesScope.set(undefined);
    this.loadedScope.set(undefined);
    this.declaredServer.set(undefined);
    this.declaredLifecycleId.set(undefined);
    this.dbServerSummary.set(undefined);
    this.dbServerCatalogs.set(undefined);
    this.envs.set(undefined);
    this.readOnlyNotice.set(undefined);
    this.summaryError.set(false);
    this.catalogsError.set(false);
    this.declarationError.set('');
    if (!project || !server) return;
    this.loadingSummary.set(false);
    this.loadingCatalogs.set(false);
    const current = () =>
      !this.destroyRef.destroyed &&
      read === this.declarationRead &&
      identity === this.scope();
    const selectors = this.ownerSelector();
    const selected = selectors[0];
    if (
      selectors.length > 1 ||
      (selected !== undefined && !validDeclaredServerId(selected))
    ) {
      this.declarationError.set(
        'The saved server selection is invalid. Return to Servers to choose one.',
      );
      return;
    }
    this.reads.add(
      this.dbServerService.getDbServers(project).subscribe({
        next: (rows) => {
          if (!current()) return;
          this.loadedScope.set(undefined);
          this.declaredServer.set(undefined);
          this.declaredLifecycleId.set(undefined);
          this.ownerChoices.set([]);
          this.choicesScope.set(undefined);
          this.declarationError.set('');
          if (
            selected !== undefined &&
            rows.filter((row) => row.lifecycleId === selected).length !== 1
          ) {
            this.declarationError.set(
              'The selected saved server could not be verified. Return to Servers to choose one.',
            );
            return;
          }
          const matching = rows.filter(
            (row) =>
              projectServerEndpointKey(row.dbServer) ===
              projectServerEndpointKey(server),
          );
          const owned = matching.filter((row) => row.lifecycleId);
          const ids = owned.flatMap((row) =>
            row.lifecycleId ? [row.lifecycleId] : [],
          );
          if (
            ids.some((id) => !validDeclaredServerId(id)) ||
            new Set(ids).size !== ids.length
          ) {
            this.declarationError.set(
              'The saved server ownership is ambiguous. Return to Servers to reload.',
            );
            return;
          }
          if (selected === undefined && owned.length > 1) {
            this.ownerChoices.set(ids.sort());
            this.choicesScope.set(identity);
            this.declarationError.set(
              'Several saved server definitions use this endpoint. Choose the definition to manage.',
            );
            return;
          }
          const declared =
            selected === undefined
              ? (owned[0] ?? (matching.length === 1 ? matching[0] : undefined))
              : owned.find((row) => row.lifecycleId === selected);
          if (!declared) {
            this.declarationError.set(
              'This server is not declared in this project. Return to Servers to choose one.',
            );
            return;
          }
          this.declaredServer.set(declared.dbServer);
          this.loadedScope.set(identity);
          this.declaredLifecycleId.set(declared.lifecycleId);
        },
        error: () => {
          if (current()) {
            this.loadedScope.set(undefined);
            this.declaredServer.set(undefined);
            this.ownerChoices.set([]);
            this.choicesScope.set(undefined);
            this.declarationError.set(
              'The saved server could not be verified. Retry before managing it.',
            );
          }
        },
      }),
    );
    this.loadSummary();
    this.loadCatalogs();
  }

  selectDeclaredOwner(id: string): void {
    if (
      this.managing() ||
      this.choicesScope() !== this.scope() ||
      !this.ownerChoices().includes(id)
    )
      return;
    const router = this.injector.get(Router, null);
    if (!router) return;
    // A choice is a selector only: its route emission must perform a fresh read.
    const identity = this.scope();
    this.ownerChoices.set([]);
    this.choicesScope.set(undefined);
    this.loadedScope.set(undefined);
    this.declaredServer.set(undefined);
    void router
      .navigate([], {
        relativeTo: this.route,
        queryParams: { declaredServerId: id },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      })
      .catch(() => {
        if (this.scope() === identity)
          this.declarationError.set(
            'The saved server selection could not be opened. Retry to choose again.',
          );
      });
  }

  retry(): void {
    if (!this.managing()) this.loadData();
  }

  async manageServer(): Promise<void> {
    const project = this.project(),
      server = this.declaredServer(),
      identity = this.loadedScope();
    if (
      !project ||
      !server ||
      !identity ||
      !this.canManage() ||
      this.managing()
    )
      return;
    const current = () =>
      !this.destroyRef.destroyed &&
      identity === this.scope() &&
      server === this.declaredServer();
    this.managing.set(true);
    this.managementError.set('');
    try {
      const owningId = this.declaredLifecycleId();
      const id = owningId || projectServerKey(server);
      const result = await this.injector
        .get(ProjectLifecycleService)
        .manage(
          project,
          { kind: 'server', id },
          server.host || server.path || id,
          {
            scopeCurrent: () =>
              current() && this.declaredLifecycleId() === owningId,
            unavailableReason: owningId
              ? undefined
              : PROJECT_SERVER_LIFECYCLE_UNAVAILABLE,
          },
        );
      if (!current() || !result?.refresh) return;
      if (result.action === 'archive' || result.action === 'delete')
        this.injector
          .get(DatatugNavService)
          .goProject({ ref: project }, 'servers', { replaceUrl: true });
      else this.loadData();
    } catch {
      if (current())
        this.managementError.set(
          'Project usage could not be opened. Try again.',
        );
    } finally {
      this.managing.set(false);
    }
  }

  private loadSummary(): void {
    this.loadingSummary.set(true);
    const dbServer = this.dbServer();
    const identity = this.scope();
    if (!dbServer) {
      return;
    }
    this.reads.add(
      this.dbServerService
        .getDbServerSummary(dbServer)
        .pipe(
          takeUntil(this.destroyed),
          // delay(1000),
        )
        .subscribe({
          next: (dbServerSummary) => {
            if (identity !== this.scope() || this.destroyRef.destroyed) return;
            this.loadingSummary.set(false);
            this.readOnlyNotice.set(undefined);
            this.dbServerSummary.set(dbServerSummary);
            const envs: string[] = [];
            dbServerSummary.databases?.forEach((db) => {
              db.environments?.forEach((env) => {
                if (!envs.includes(env)) {
                  envs.push(env);
                }
              });
            });
            this.envs.set(envs);
            this.removeAddedCatalogs();
          },
          error: (err) => {
            if (identity !== this.scope() || this.destroyRef.destroyed) return;
            this.loadingSummary.set(false);
            if (isGithubReadOnlyError(err)) {
              this.readOnlyNotice.set(GITHUB_DBSERVER_DETAIL_MESSAGE);
              return;
            }
            this.summaryError.set(true);
            this.errorLogger.logError(err, 'Failed to load DB server summary');
          },
        }),
    );
  }

  private loadCatalogs(): void {
    this.loadingCatalogs.set(true);
    const dbServer = this.dbServer();
    const identity = this.scope();
    if (!dbServer) {
      return;
    }
    this.reads.add(
      this.dbServerService
        .getServerDatabases({ dbServer })
        .pipe(
          takeUntil(this.destroyed),
          // delay(1000),
        )
        .subscribe({
          next: (catalogs) => {
            if (identity !== this.scope() || this.destroyRef.destroyed) return;
            this.loadingCatalogs.set(false);
            this.readOnlyNotice.set(undefined);
            this.dbServerCatalogs.set(catalogs);
            this.removeAddedCatalogs();
          },
          error: (err) => {
            if (identity !== this.scope() || this.destroyRef.destroyed) return;
            this.loadingCatalogs.set(false);
            if (isGithubReadOnlyError(err)) {
              this.readOnlyNotice.set(GITHUB_DBSERVER_DETAIL_MESSAGE);
              return;
            }
            this.catalogsError.set(true);
            this.errorLogger.logError(err, 'Failed to load DB catalogs');
          },
        }),
    );
  }

  private removeAddedCatalogs(): void {
    const dbServerSummary = this.dbServerSummary();
    const dbServerCatalogs = this.dbServerCatalogs();
    if (dbServerSummary && dbServerCatalogs) {
      const { databases } = dbServerSummary;
      this.dbServerCatalogs.set(
        dbServerCatalogs.filter(
          (c) => !databases || !databases.some((db) => db.id === c.name),
        ),
      );
    }
  }
}

/**
 * `DbServerService.getDbServerSummary()`/`getServerDatabases()` reject with
 * exactly `new Error(GITHUB_DBSERVER_DETAIL_MESSAGE)` for a GitHub-store
 * project (own doc comment, `db-server.service.ts`) — an expected, not-a-bug
 * outcome that gets its own friendly card notice instead of an
 * `ErrorLogger.logError()` toast.
 */
function isGithubReadOnlyError(err: unknown): boolean {
  return err instanceof Error && err.message === GITHUB_DBSERVER_DETAIL_MESSAGE;
}

function validDeclaredServerId(id: string): boolean {
  const parts = id.split('/');
  return (
    id.length <= 512 &&
    parts.length === 2 &&
    parts.every(
      (part) =>
        !!part &&
        part.length <= 256 &&
        part.trim() === part &&
        part !== '.' &&
        part !== '..' &&
        !part.includes('\\') &&
        !Array.from(part).some(
          (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
        ),
    )
  );
}
