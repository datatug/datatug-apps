import { OpenInTerminalComponent } from '../../components/open-in-terminal/open-in-terminal.component';
import { GraphNavigationService } from '../../codegrapher/graph-navigation.service';
import { GraphActionsComponent } from '../../codegrapher/graph-actions.component';
import { descriptorTables, StorageGraphInput } from '../../codegrapher/graph-projection';
import { ChangeDetectionStrategy, Component, DestroyRef, Injector, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { SneatUserService } from '@sneat/auth-core';
import { IonButton, IonButtons, IonContent, IonHeader, IonIcon, IonTitle, IonToolbar } from '@ionic/angular';
import { addIcons } from 'ionicons';
import { arrowBackOutline, ellipsisVertical } from 'ionicons/icons';
import { firstValueFrom } from 'rxjs';
import type { StructuredQuery } from '@dalgo/core';
import { LocalDemoDbService, type LocalDemoDbSession } from '../../demo-sqlite/local-demodb.service';
import { OvdbDatabaseBrowserComponent } from '../../ovdb/ovdb-database-browser.component';
import { ovdbCollections, ovdbCollectionSchema, type OvdbConnection, type OvdbDescriptor } from '../../ovdb/ovdb-connection';
import { typedOvdbFilterValue, type OvdbRowFilter } from '../../ovdb/ovdb-records';
import { DemoProjectContinuationService, matchingDemoConnection } from '../../project/new-project/demo-project-continuation.service';
import { ProjectQueryApiService } from '../../services/project/project-query-api.service';
import { DatatugNavContextService } from '../../services/nav/datatug-nav-context.service';
import { projectPageHref, projectRouterCommands } from '../../nav/project-page-href';
import { equalProjectRef, isSharedProjectRef, type IProjectRef } from '../../core/project-context';
import type { QueryConnectionDescriptor } from '../../queries/query-dispatch';
import { QueryRuntimeRegistry } from '../../queries/query-runtime-registry.service';
import { DemoTableDraftService } from '../../queries/demo-table-draft.service';
import { ProjectLifecycleService } from '../../project/lifecycle/project-lifecycle.service';
import { projectItemScope } from '../../project/lifecycle/project-item-scope';
import { findDemoSqliteDataset } from '../../queries/demo-sqlite-catalog';
import { chatJoinCandidateLabel, discoverChatJoinCandidates, type ChatForeignKeyManifest } from '../../chat/chat-joins';
import type { RelatedLogEvidenceLink } from '../demo-logs/log-source-declarations';

addIcons({ arrowBackOutline });

/** A DataTug Cloud project's own catalog entry is browsed without a demo continuation (journey REQ browse-catalog-connection). */
function isCatalogProject(ref: IProjectRef | undefined): ref is IProjectRef {
  return !!ref && isSharedProjectRef(ref) && !ref.projectApi && !ref.branch;
}

/** The project's catalog browse is read-only: no edit, delete or reset of the browser copy from here. */
function readOnly(connection: OvdbConnection): OvdbConnection {
  const descriptor: OvdbDescriptor = {
    ...connection.descriptor,
    capabilities: { ...connection.descriptor.capabilities, write: false, delete: false, reset: false },
  };
  return { ...connection, descriptor };
}

/** The descriptor's single-column foreign keys, in the manifest shape the chat's "Related tables" reads. */
export function descriptorForeignKeyManifest(descriptor: OvdbDescriptor, version: string): ChatForeignKeyManifest {
  const collections = descriptor.schemas?.collections ?? {};
  const foreignKeys = Object.entries(collections).flatMap(([table, schema]) =>
    (schema.foreignKeys ?? []).flatMap((fk, index) => {
      const referenced = ovdbCollectionSchema(descriptor, fk.referencedTable);
      const targetFields = fk.referencedColumns.map((column, i) => column ?? referenced?.primaryKey?.[i]);
      if (fk.columns.length !== 1 || targetFields.some((field) => !field)) return [];
      return [{
        id: `${table}.fk${index}`,
        source: { schema: 'main', table, fields: fk.columns },
        target: { schema: 'main', table: fk.referencedTable, fields: targetFields as string[] },
      }];
    }),
  );
  return { version, source: { repository: 'descriptor', revision: version, sha256: version }, foreignKeys };
}

@Component({
  selector: 'sneat-datatug-project-browser-db',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [OpenInTerminalComponent, GraphActionsComponent, IonButton, IonButtons, IonContent, IonHeader, IonIcon, IonTitle, IonToolbar, RouterLink, OvdbDatabaseBrowserComponent],
  styles: ['ion-button { min-width: 44px; min-height: 44px; } .connection-notice { padding: 0 16px; }'],
  template: `
    <ion-header>
      <ion-toolbar color="light">
        @if (table()) {
          <ion-buttons slot="start">
            <ion-button class="page-back-link" data-testid="back-to-tables" aria-label="All tables" [routerLink]="basePath()" [queryParams]="navigationQuery()" routerDirection="back">
              <ion-icon slot="start" name="arrow-back-outline" />
              All tables
            </ion-button>
          </ion-buttons>
        } @else if (catalogMode()) {
          <ion-buttons slot="start">
            <ion-button class="page-back-link" data-testid="back-to-overview" aria-label="Project overview" [routerLink]="overviewPath()" [fragment]="'tab=databases'" routerDirection="back">
              <ion-icon slot="start" name="arrow-back-outline" />
              Overview
            </ion-button>
          </ion-buttons>
        }
        <ion-title>{{ catalogMode() ? databaseTitle() : 'My browser database' }}</ion-title>
        <ion-buttons slot="end">
          @if (table()) { <ion-button data-testid="project-browser-query" [disabled]="!canManage() || managing()" (click)="queryTable()">New query</ion-button> }
          <ion-button fill="clear" color="medium" aria-label="Manage connection" title="Manage connection" [disabled]="!canManage() || managing()" (click)="manageConnection()"><ion-icon slot="icon-only" [icon]="manageIcon" aria-hidden="true" /></ion-button>
        </ion-buttons>
      </ion-toolbar>
    </ion-header>
    <ion-content color="light">
      <div class="connection-notice">
      @if (catalogMode()) { <p data-testid="project-browser-ownership">DemoDB.dev sample in this project, read in this browser</p> } @else { <p data-testid="project-browser-ownership">Project files in GitHub; database and edits in this browser</p> }
      @if (managementError()) { <p role="alert">{{ managementError() }}</p> }
      @if (loading()) { <p role="status">Checking this project's database connection…</p> }
      @if (error() || (!loading() && !connection())) {
        <p role="alert" data-testid="project-browser-recovery">{{ error() || (catalogMode() ? 'This database could not be opened in this browser. Retry, or return to the project Overview.' : 'The edited browser database is no longer active. Return to the demo and explicitly reopen your local copy; a new memory-only copy cannot recover lost edits.') }}</p>
        <ion-button (click)="load()" fill="outline">Retry connection check</ion-button>
        @if (catalogMode()) {
          <ion-button [routerLink]="overviewPath()" [fragment]="'tab=databases'">Back to Overview</ion-button>
        } @else {
          <ion-button [routerLink]="['/demo', 'sqlite', dataset()]">Return to demo</ion-button>
        }
      }
      </div>
      @if (graphStorage(); as storage) { <sneat-datatug-graph-actions [projectRef]="projectRef()" [storage]="storage" /> }
      @if (connection(); as connection) {
        @if (rowFilter(); as filter) {
          <p data-testid="project-browser-filter">
            Showing {{ table() }} rows where {{ filter.field }} = {{ filter.value }} ·
            <a [routerLink]="currentTablePath()" data-testid="project-browser-clear-filter">Show all rows</a>
          </p>
        }
        <sneat-datatug-ovdb-database-browser
          [connection]="connection"
          [basePath]="basePath()"
          [table]="table()"
          [filter]="rowFilter()"
          [navigationQuery]="navigationQuery()"
          [relatedEvidence]="relatedLinks()"
          [statusText]="statusText()"
        />
      }
      <sneat-datatug-open-in-terminal />
    </ion-content>
  `,
})
export class ProjectBrowserDbComponent {
  private readonly graphNavigation = inject(GraphNavigationService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly db = inject(LocalDemoDbService);
  private readonly continuation = inject(DemoProjectContinuationService);
  private readonly api = inject(ProjectQueryApiService);
  private readonly runtimes = inject(QueryRuntimeRegistry);
  private readonly drafts = inject(DemoTableDraftService);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  private readonly project = toSignal(inject(DatatugNavContextService).currentProject);
  private readonly user = toSignal(inject(SneatUserService).userState);
  private readonly params = toSignal(this.route.paramMap, { initialValue: this.route.snapshot.paramMap });
  private readonly query = toSignal(this.route.queryParamMap, { initialValue: this.route.snapshot.queryParamMap });
  private readonly session = signal<LocalDemoDbSession | undefined>(undefined);
  private readonly declaration = signal<QueryConnectionDescriptor | undefined>(undefined);
  private readonly scope = projectItemScope(() => this.project()?.ref, () => [this.params().get('connectionId'), this.table(), this.query().get('demoContinuation'), this.user()?.status, this.user()?.user?.uid]);
  private readonly loadedScope = signal<string | undefined>(undefined);
  private readonly catalogReadScope = projectItemScope(() => this.project()?.ref, () => [this.params().get('connectionId'), this.user()?.status, this.user()?.user?.uid]);
  private readonly loadedCatalogScope = signal<string | undefined>(undefined);
  readonly manageIcon = ellipsisVertical;
  readonly managing = signal(false);
  readonly managementError = signal('');
  readonly canManage = computed(() => !!this.declaration()?.id && !!this.connection() && this.loadedScope() === this.scope());
  private generation = 0;
  readonly loading = signal(false);
  readonly projectRef = computed(() => this.project()?.ref);
  readonly graphStorage = computed<StorageGraphInput | undefined>(() => {
    const ref = this.projectRef(),
      connection = this.connection(),
      declaration = this.declaration();
    if (!ref || !connection || !declaration?.id) return undefined;
    return {
      metadataToken: connection.descriptor,
      source: declaration.id,
      environment:
        declaration.environment ?? declaration.environments?.[0] ?? '',
      catalog: connection.databaseId,
      name: connection.title,
      tables: descriptorTables(connection.descriptor),
      tableHref: (_schema, name) => {
        const href = new URL(
          projectPageHref(ref, [
            'browser-db',
            declaration.id as string,
            'table',
            name,
          ]),
          'https://datatug.app',
        );
        const token = this.query().get('demoContinuation');
        if (token) href.searchParams.set('demoContinuation', token);
        return this.graphNavigation.returnHref(href.href);
      },
    };
  });

  readonly error = signal<string | undefined>(undefined);
  readonly dataset = signal('');
  readonly table = computed(() => this.params().get('table') ?? undefined);
  /** No demo continuation on a DataTug Cloud project: browse its own catalog entry. */
  readonly catalogMode = computed(() => !this.query().get('demoContinuation') && isCatalogProject(this.project()?.ref));
  readonly connection = computed(() => {
    const session = this.session();
    if (this.loading() || this.error() || session?.state().kind !== 'ready') return undefined;
    const connection = session.connection();
    if (!connection || connection.descriptor.canonical?.sha256 !== this.declaration()?.fixtureSha256) return undefined;
    return this.catalogMode() ? readOnly(connection) : connection;
  });
  readonly databaseTitle = computed(() => findDemoSqliteDataset(this.declaration()?.dataset ?? '')?.title ?? this.declaration()?.id ?? 'Database');
  readonly statusText = computed(() =>
    !this.catalogMode() ? 'Edited browser copy' : this.connection()?.descriptor.localState?.modified ? 'Browser copy, with local edits from the demo' : 'Browser copy');
  readonly basePath = computed(() => {
    const ref = this.project()?.ref;
    if (!ref) return [];
    // RouterLink receives the helper's exact project path as its first command.
    return projectRouterCommands(projectPageHref(ref, ['browser-db', this.declaration()?.id ?? (this.catalogMode() ? this.params().get('connectionId') ?? 'demo' : 'demo')]));
  });
  readonly overviewPath = computed(() => projectPageHref(this.project()?.ref, 'overview'));
  readonly currentTablePath = computed(() => {
    const ref = this.project()?.ref, id = this.declaration()?.id, table = this.table();
    return ref && id && table ? projectPageHref(ref, ['browser-db', id, 'table', table]) : '/';
  });
  readonly navigationQuery = computed(() => this.catalogMode() ? {} : ({ projectApi: this.project()?.ref.projectApi, branch: this.project()?.ref.branch, demoContinuation: this.query().get('demoContinuation') }));
  /** Related opened this table at a row's key: `?field=<column>&value=<key>`. */
  readonly rowFilter = computed((): OvdbRowFilter | undefined => {
    const field = this.query().get('field'), value = this.query().get('value'), table = this.table();
    const descriptor = this.connection()?.descriptor;
    if (!this.catalogMode() || !table || !field || value === null || !descriptor) return undefined;
    if (!Object.hasOwn(ovdbCollectionSchema(descriptor, table)?.fields ?? {}, field)) return undefined;
    return { field, value: typedOvdbFilterValue(descriptor, table, field, value) };
  });
  /**
   * Related, on a selected row: the tables linked to this one by a foreign key of the entry's descriptor, from the
   * same join candidates as the chat's "Related tables". Each opens that table filtered to the row's key value.
   */
  readonly relatedLinks = computed((): readonly RelatedLogEvidenceLink[] => {
    const ref = this.project()?.ref, connection = this.connection(), table = this.table(), id = this.declaration()?.id;
    if (!this.catalogMode() || !ref || !connection || !table || !id) return [];
    const manifest = descriptorForeignKeyManifest(connection.descriptor, this.declaration()?.fixtureSha256 ?? id);
    const query: StructuredQuery<Record<string, unknown>> = { source: { kind: 'collection', name: table }, filters: [], orders: [] };
    const candidates = discoverChatJoinCandidates(query, manifest).filter((candidate) => candidate.sourceFields.length === 1);
    return candidates.map((candidate) => ({
      collection: table,
      field: candidate.sourceFields[0],
      path: projectPageHref(ref, ['browser-db', id, 'table', candidate.targetTable]),
      queryParam: 'value',
      queryParams: { field: candidate.targetFields[0] },
      label: `Related: ${chatJoinCandidateLabel(candidate, candidates)}`,
    }));
  });
  constructor() {
    effect(() => { this.scope(); this.project(); this.user(); this.query(); this.params(); untracked(() => void this.load()); });
    this.destroyRef.onDestroy(() => { this.generation++; });
  }
  async load(): Promise<void> {
    const generation = ++this.generation;
    const identity = this.scope();
    const current = () => !this.destroyRef.destroyed && generation === this.generation && identity === this.scope();
    const ref = this.project()?.ref;
    const actor = this.user()?.user?.uid;
    const token = this.query().get('demoContinuation') ?? undefined;
    if (!token && isCatalogProject(ref)) return this.loadCatalog(generation, ref, actor);
    this.loadedCatalogScope.set(undefined);
    const intent = this.continuation.read(token);
    this.session.set(undefined); this.declaration.set(undefined); this.loadedScope.set(undefined); this.managementError.set(''); this.error.set(undefined);
    if (!ref || !actor) { this.loading.set(false); return; }
    this.dataset.set(intent?.dataset ?? '');
    this.loading.set(true);
    try {
      if (!intent || intent.actorID !== actor || !equalProjectRef(intent.destination, ref)) throw new Error('This browser continuation is missing or belongs to another account or project. Return to the demo to keep exploring.');
      const catalog = await firstValueFrom(this.api.connectionCatalog<{ connections: readonly QueryConnectionDescriptor[] }>(ref));
      const declaration = matchingDemoConnection(intent, catalog.connections ?? []);
      const requested = this.params().get('connectionId');
      if (requested !== 'demo' && requested !== declaration.id) throw new Error('The database link and copied project connection disagree. Return to the demo.');
      const session = this.db.peek(intent.dataset);
      if (!session || session.state().kind !== 'ready') throw new Error('The edited browser database is no longer active. Return to the demo to reopen your local copy explicitly. Memory-only edits cannot survive a browser reload.');
      const connection = session.connection();
      if (connection?.descriptor.canonical?.sha256 !== intent.canonicalSha256) throw new Error('The browser database version changed. Your copied project cannot use a different version silently. Return to the demo to inspect it.');
      const table = this.table() ?? intent.table;
      if (table && !ovdbCollections(connection.descriptor).includes(table)) throw new Error('The selected table is absent from this edited database. Return to the demo to select another table.');
      if (!current()) return;
      this.session.set(session); this.declaration.set(declaration); this.loadedScope.set(identity);
      if (requested === 'demo') {
        const path = projectPageHref(ref, ['browser-db', declaration.id as string, ...(table ? ['table', table] : [])]);
        const tree = this.router.parseUrl(path); tree.queryParams = { projectApi: ref.projectApi, branch: ref.branch, demoContinuation: token };
        void this.router.navigateByUrl(tree, { replaceUrl: true });
      }
    } catch (error) {
      if (current()) this.error.set(error instanceof Error ? error.message : 'The copied project connection could not be checked. Retry when access is available.');
    } finally { if (current()) this.loading.set(false); }
  }
  async manageConnection(): Promise<void> {
    const project = this.project(), declaration = this.declaration(), identity = this.loadedScope();
    if (!project || !declaration?.id || !identity || !this.canManage() || this.managing()) return;
    const current = () => !this.destroyRef.destroyed && identity === this.scope() && declaration === this.declaration() && !!this.connection();
    this.managing.set(true); this.managementError.set('');
    try {
      const result = await this.injector.get(ProjectLifecycleService).manage(project.ref, {kind: 'connection', id: declaration.id}, declaration.id, {scopeCurrent: current});
      if (!current() || !result?.refresh) return;
      if (result.action === 'archive' || result.action === 'delete') {
        const tree = this.router.parseUrl(projectPageHref(project.ref, 'servers'));
        tree.queryParams = {projectApi: project.ref.projectApi, branch: project.ref.branch};
        await this.router.navigateByUrl(tree, {replaceUrl: true});
      } else await this.load();
    } catch { if (current()) this.managementError.set('Project usage could not be opened. Try again.'); }
    finally { this.managing.set(false); }
  }
  /**
   * Opens the project's own catalog entry through the same OVDB reader the demo uses (the local DemoDB SQLite
   * session), keyed by the entry's pinned `fixtureSha256`. No continuation token and no earlier demo session needed.
   */
  private async loadCatalog(generation: number, ref: IProjectRef, actor: string | undefined): Promise<void> {
    const requested = this.params().get('connectionId');
    const identity = this.scope(), catalogIdentity = this.catalogReadScope();
    const admitted = () => !this.destroyRef.destroyed && generation === this.generation && identity === this.scope() && catalogIdentity === this.catalogReadScope();
    const current = this.declaration();
    // Moving between tables of the same entry keeps the open session: no re-read, no flash.
    if (actor && this.loadedCatalogScope() === catalogIdentity && current?.id === requested && this.session()?.state().kind === 'ready' && !this.error()) {
      this.checkCatalogTable();
      this.loadedScope.set(identity);
      return;
    }
    this.session.set(undefined); this.declaration.set(undefined); this.loadedScope.set(undefined); this.loadedCatalogScope.set(undefined); this.managementError.set(''); this.error.set(undefined);
    if (!actor) { this.loading.set(false); return; }
    this.loading.set(true);
    try {
      const catalog = await firstValueFrom(this.api.connectionCatalog<{ connections?: readonly QueryConnectionDescriptor[] }>(ref));
      const declaration = (catalog.connections ?? []).find((connection) => connection.id === requested);
      if (!declaration) throw new Error('This database is not in the project. Return to the Overview to choose one.');
      const entry = findDemoSqliteDataset(declaration.dataset ?? '');
      if (declaration.storage !== 'sqlite' || !declaration.browserFixture || !declaration.fixtureSha256)
        throw new Error('This database cannot be opened in the browser. Use the DataTug CLI for local and private databases.');
      if (!entry || entry.sha256 !== declaration.fixtureSha256)
        throw new Error('This version of the database is not available in this browser.');
      this.dataset.set(entry.dataset);
      const session = this.db.open(entry.dataset);
      if (!session) throw new Error('This version of the database is not available in this browser.');
      await session.start();
      if (!admitted()) return;
      const state = session.state();
      if (state.kind !== 'ready') throw new Error('message' in state ? state.message : 'The database could not be opened in this browser.');
      if (session.connection()?.descriptor.canonical?.sha256 !== declaration.fixtureSha256)
        throw new Error('The browser database version differs from this project\'s pinned version.');
      this.session.set(session); this.declaration.set(declaration); this.loadedScope.set(identity); this.loadedCatalogScope.set(catalogIdentity);
      this.checkCatalogTable();
    } catch (error) {
      if (admitted()) this.error.set(error instanceof Error ? error.message : 'The project database could not be opened. Retry when access is available.');
    } finally { if (admitted()) this.loading.set(false); }
  }
  private checkCatalogTable(): void {
    const table = this.table(), descriptor = this.session()?.connection()?.descriptor;
    if (table && descriptor && !ovdbCollections(descriptor).includes(table)) this.error.set(`There is no table “${table}” in this database.`);
  }
  queryTable(): void {
    const ref = this.project()?.ref, declaration = this.declaration(), connection = this.connection(), table = this.table();
    if (!ref || !declaration || !connection || !table || !this.canManage() || this.managing()) return;
    const environments = declaration.environment ? [declaration.environment] : declaration.environments ?? [];
    if (this.catalogMode()) {
      // A TugQL draft bound to the catalog entry's connection id, with no working copy (journey REQ first-query-save).
      if (environments.length !== 1) { this.error.set('This database needs one declared environment before Query can open.'); return; }
      const token = this.drafts.create({ actorID: this.user()?.user?.uid ?? '', projectRef: ref, connection: declaration, table, environment: environments[0], tables: ovdbCollections(connection.descriptor) });
      const tree = this.router.parseUrl(projectPageHref(ref, 'query'));
      tree.queryParams = { demoDraft: token, env: environments[0] };
      void this.router.navigateByUrl(tree);
      return;
    }
    const runtime = this.runtimes.candidates(declaration).find(r => r.connection.fetch === connection.fetch);
    if (!runtime || environments.length !== 1) { this.error.set('This database needs one declared environment and an active browser runtime before Query can open.'); return; }
    const token = this.drafts.create({ actorID: this.user()?.user?.uid ?? '', projectRef: ref, connection: declaration, table, runtimeSelectionId: runtime.selectionId, environment: environments[0] });
    const tree = this.router.parseUrl(projectPageHref(ref, 'query'));
    tree.queryParams = { projectApi: ref.projectApi, branch: ref.branch, demoDraft: token, runtime: runtime.selectionId, env: environments[0] };
    void this.router.navigateByUrl(tree);
  }
}
