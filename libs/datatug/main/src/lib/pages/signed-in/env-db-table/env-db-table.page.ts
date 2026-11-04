import {
  ManagedTableComponent,
  ManagedTableSource,
} from '../../../data-access/managed-table/managed-table.component';
import { localProjectStoreId } from '../../../services/project/local-project-api.service';
import { parseProjectUrl } from '../../../nav/nav-models';
import { HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  Injector,
  OnDestroy,
  computed,
  inject,
  signal,
} from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { SessionWorkspaceService } from '../../../session-context/session-workspace.service';
import { ActivatedRoute, Router } from '@angular/router';
import { filter, first, takeUntil } from 'rxjs/operators';
import {
  IonBackButton,
  IonBadge,
  IonButton,
  IonButtons,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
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
  IonSelect,
  IonSelectOption,
  IonSplitPane,
  IonText,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';
import { ErrorLogger, IErrorLogger } from '@sneat/core';
import { IGridColumn, IGridDef } from '@sneat/grid';
import { Subject, Subscription } from 'rxjs';
import { DataGridComponent } from '@sneat/datagrid';
import {
  AgentContextService,
  ContextPanelComponent,
  ExecutionProfile,
  InvestigationContextService,
  Limitation,
  LimitationHeaderComponent,
  OpenQueryRequest,
  SemanticApiService,
  SemanticColumnMapping,
  SemanticSelection,
} from '@sneat/datatug-semantic';
import type { IProjectRef } from '../../../core/project-context';
import { buildCellIdentity } from '../../../cards/card-model';
import { CardLookupService } from '../../../cards/card-lookup.service';
import { cardRunContext } from '../../../cards/cards-context';
import { CellCardPanelComponent } from '../../../cards/cell-card-panel.component';
import { CellCardPopoverComponent } from '../../../cards/cell-card-popover.component';
import { addIcons } from 'ionicons';
import { helpCircleOutline, pricetag } from 'ionicons/icons';
import {
  routingParamDbCatalogId,
  routingParamEnvironmentId,
  routingParamTableType,
} from '../../../core/datatug-routing-params';
import { ISelectResponse } from '../../../dto/execute';
import { IForeignKey, IIndex } from '../../../models/definition/apis/database';
import {
  IEnvDbTableContext,
  IProjectContext,
  tryProjectUrl,
} from '../../../nav/nav-models';
import { DatatugNavContextService } from '../../../services/nav/datatug-nav-context.service';
import {
  DatatugNavService,
  IDbObjectNavParams,
} from '../../../services/nav/datatug-nav.service';
import { ProjectService } from '../../../services/project/project.service';
import { AgentService } from '../../../services/repo/agent.service';
import { DatatugCoreModule } from '../../../core/datatug-core.module';
import { DatatugServicesNavModule } from '../../../services/nav/datatug-services-nav.module';
import { DatatugServicesProjectModule } from '../../../services/project/datatug-services-project.module';
import { DatatugServicesStoreModule } from '../../../services/repo/datatug-services-store.module';
import { DatatugServicesUnsortedModule } from '../../../services/unsorted/datatug-services-unsorted.module';
import { ForeignKeyCardComponent } from './foreign-key-card/foreign-key-card.component';
import { SneatDatatugPageTitleComponent } from '../../../components/page-title/sneat-datatug-page-title.component';
import { SqlEditorComponent } from '../../../components/sqleditor/sql-editor.component';
import {
  AgentTableRef,
  LinkProblem,
  classifyAgentError,
} from '../../../agent-links/agent-link-api.service';
import { LinkProblemComponent } from '../../../agent-links/link-problem/link-problem.component';
import { linkTableRef } from '../../../agent-links/link-route';
import {
  SCHEMA_QUERY_PARAM,
  qualifiedTableName,
  tableIdentity,
} from '../../../agent-links/table-identity';
import { TableMetadataComponent } from '../../../agent-links/table-metadata/table-metadata.component';

// Registers the same two icon names SemanticMarkerComponent uses
// (libs/datatug/semantic/.../semantic-marker.component.ts) so they resolve when this
// page renders them into a raw Tabulator column-header HTML string (see
// columnTitleWithMarker() below) — the installed @sneat/datagrid@0.27.6 doesn't
// forward IGridColumn.titleFormatter to Tabulator (only field/title/tooltip/
// formatter/hozAlign/headerHozAlign/width(Grow|Shrink) are copied through, see
// setTabulatorOptions() in its fesm2022 bundle), and Tabulator itself renders a
// column's `title` as raw innerHTML, so embedding the marker's markup directly in
// `title` is the mechanism this package version actually supports. `addIcons` merges
// into the global icon map, so calling it here too (in case this module loads before
// SemanticMarkerComponent's) is safe — see libs/datatug/semantic/INTEGRATION.md.
addIcons({ pricetag, helpCircleOutline });

@Component({
  selector: 'sneat-datatug-env-db-table',
  templateUrl: './env-db-table.page.html',
  styleUrls: ['./env-db-table.page.scss'],
  providers: [CardLookupService],
  imports: [
    ManagedTableComponent,
    CellCardPanelComponent,
    CellCardPopoverComponent,
    // `DatatugNavContextService` (injected directly below), and
    // `ProjectContextService`/`AppContextService`/`EnvironmentService`/
    // `ProjectService` (reached transitively through it, and `ProjectService`
    // also injected directly below), are all now `providedIn: 'root'`
    // (nav-context-root-singletons). `AgentService` (also injected directly
    // below) is still a plain `@Injectable()`, provided only by
    // `DatatugServicesStoreModule` — that's the one remaining reason this
    // page still needs a module import; `DatatugCoreModule`/
    // `DatatugServicesNavModule`/`DatatugServicesProjectModule`/
    // `DatatugServicesUnsortedModule` are redundant alongside it now and
    // left in for a follow-up cleanup rather than folded into this fix.
    // Historically (before that fix) none of the modules below were
    // declared here at all, so opening a table by URL threw `NG0201: No
    // provider found for DatatugNavContextService. Source:
    // Standalone[EnvDbTablePageComponent]` and the grid never rendered
    // (journey J1's Album step). No ancestor route provides them either —
    // `env-db-table-routing.module.ts` and every parent in
    // `routes/datatug-routing*.ts` have no `providers:` entry. Same fix, and
    // same cause, as `DatatugStorePageComponent` (PR #63) and
    // `ProjectPageComponent`, whose module set this mirrors.
    DatatugCoreModule,
    DatatugServicesNavModule,
    DatatugServicesProjectModule,
    DatatugServicesStoreModule,
    DatatugServicesUnsortedModule,
    ForeignKeyCardComponent,
    TableMetadataComponent,
    LinkProblemComponent,
    ContextPanelComponent,
    LimitationHeaderComponent,
    SqlEditorComponent,
    DataGridComponent,
    SneatDatatugPageTitleComponent,
    IonHeader,
    IonToolbar,
    IonButtons,
    IonMenuButton,
    IonBackButton,
    IonTitle,
    IonContent,
    IonItem,
    IonSplitPane,
    FormsModule,
    IonButton,
    IonSegmentButton,
    IonLabel,
    IonCard,
    IonCardHeader,
    IonCardTitle,
    IonSelectOption,
    IonSelect,
    IonIcon,
    IonInput,
    IonSegment,
    IonItemDivider,
    IonBadge,
    IonList,
    IonCardContent,
    IonText,
  ],
})
export class EnvDbTablePageComponent implements OnDestroy {
  readonly managedSource = signal<ManagedTableSource | undefined>(undefined);
  readonly managedActive = signal(true);
  readonly managedRouteProblem = signal<string | undefined>(undefined);
  readonly legacyTableAllowed = signal(false);
  readonly managedSessionRunning = computed(
    () =>
      !this.contextSessionId ||
      !!this.sessionWorkspace?.canExecuteFor(this.contextSessionId),
  );
  readonly managedSessionAllowed = computed(
    () =>
      this.managedSessionRunning() &&
      (!this.contextSessionId || this.sessionViewAll()),
  );
  private nativeDiscoveryRequired(): boolean {
    const parsed = parseProjectUrl(this.router.url);
    return (
      parsed.ok && !!localProjectStoreId(parsed.storeId) && !parsed.spaceID
    );
  }
  private syncManagedSource(): void {
    this.managedRouteProblem.set(undefined);
    if (!this.nativeDiscoveryRequired()) {
      this.managedSource.set(undefined);
      this.legacyTableAllowed.set(true);
      return;
    }
    const parsed = parseProjectUrl(this.router.url),
      ref = this.project?.ref;
    const query = new URL(this.router.url, 'https://datatug.app').searchParams;
    if (query.has('projectApi') || query.has('branch') || query.has('ref')) {
      this.refuseQualifiedNativeRoute();
      return;
    }
    if (
      !parsed.ok ||
      !ref ||
      ref.storeId !== parsed.storeId ||
      ref.projectId !== parsed.projectId ||
      ref.spaceID ||
      !this.envId ||
      !this.dbId ||
      !this.table
    ) {
      this.managedSource.set(undefined);
      this.legacyTableAllowed.set(false);
      return;
    }
    if (ref.branch !== undefined || ref.projectApi !== undefined) {
      this.refuseQualifiedNativeRoute();
      return;
    }
    const current = linkTableRef(this.route.snapshot);
    if (
      !current ||
      current.storeId !== ref.storeId ||
      current.project !== ref.projectId ||
      current.table.schema !== this.table.schema ||
      current.table.name !== this.table.name
    ) {
      this.managedSource.set(undefined);
      this.legacyTableAllowed.set(false);
      return;
    }
    this.envId = current.env;
    this.dbId = current.source;
    const source: ManagedTableSource = {
      ref: { ...ref },
      environment: this.envId,
      catalog: this.dbId,
      namespace: this.table.schema || '',
      name: this.table.name,
      href: this.router.url,
    };
    if (JSON.stringify(source) !== JSON.stringify(this.managedSource())) {
      this.legacyTableAllowed.set(false);
      this.managedSource.set(source);
    }
  }
  private refuseQualifiedNativeRoute(): void {
    this.managedSource.set(undefined);
    this.legacyTableAllowed.set(false);
    this.managedRouteProblem.set(
      'This local table link has unsupported project options. Open a fresh table link from the DataTug CLI.',
    );
  }
  managedLegacy(allowed: boolean): void {
    this.legacyTableAllowed.set(allowed);
    this.resetTableRead();
    this.resetSemanticRead();
    if (allowed && this.managedActive() && this.table) {
      this.loadData();
      this.loadSemanticColumns(this.table.name);
    }
  }
  ionViewWillLeave(): void {
    this.managedActive.set(false);
    this.resetTableRead();
    this.resetSemanticRead();
  }
  ionViewWillEnter(): void {
    this.managedActive.set(true);
    this.syncManagedSource();
  }
  private readonly sessionWorkspace = inject(SessionWorkspaceService, {
    optional: true,
  });
  readonly contextSessionId =
    inject(ActivatedRoute).snapshot.paramMap.get('sessionId') ?? '';
  readonly sessionContextNotice = signal('');
  readonly sessionViewAll = signal(false);
  private readonly datatugNavContextService = inject(DatatugNavContextService);
  private readonly route = inject(ActivatedRoute);
  private readonly projService = inject(ProjectService);
  private readonly agentService = inject(AgentService);
  private readonly errorLogger = inject<IErrorLogger>(ErrorLogger);
  private readonly datatugNavService = inject(DatatugNavService);
  private readonly semanticApi = inject(SemanticApiService);
  private readonly agentContext = inject(AgentContextService);
  private readonly investigationContext = inject(InvestigationContextService);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  /** Project cards that fit the selected cell (spec REQ: cell-to-card). */
  protected readonly cardLookup = inject(CardLookupService);

  project?: IProjectContext;
  envId?: string;
  dbId?: string;

  // REQ:semantic-markers-in-grid / REQ:context-basket (libs/datatug/semantic
  // INTEGRATION.md §2-3) — the per-column semantic mapping for the open table
  // (fetched once per table load) and the currently selected cell, which drives the
  // context panel in the split pane. Signals, not plain fields, per this repo's
  // zoneless-ready convention (AGENTS.md).
  public readonly semanticColumns = signal<readonly SemanticColumnMapping[]>(
    [],
  );
  public readonly selection = signal<SemanticSelection | undefined>(undefined);
  public readonly hasSelection = computed(() => !!this.selection());
  // Signal mirrors of `project` / `envId` (plain fields written from subscriptions) for the card lookup.
  private readonly cardRef = signal<IProjectRef | undefined>(undefined);
  private readonly cardEnv = signal<string | undefined>(undefined);
  /** The side pane shows for a semantic selection, a matching project card, or both. */
  public readonly paneOpen = computed(
    () => this.hasSelection() || this.cardLookup.panelOpen(),
  );

  public tab: 'grid' | 'record' | 'columns' | 'keys' | 'references' = 'grid';

  /** The table as the agent's read-only routes name it, for its live metadata (Feature claude-mod-web-links,
   * Task 7); undefined when the address does not name a whole table. */
  public readonly tableRef = signal<AgentTableRef | undefined>(undefined);
  public cardTab: 'fks' | 'refs' = 'fks';

  public table?: IEnvDbTableContext;
  public tableNavParams?: IDbObjectNavParams;

  public groupByFk?: string;
  public groupByFks?: IForeignKey[];
  // A signal, not a plain field: this app is zoneless
  // (provideZonelessChangeDetection(), main.ts), so a plain field mutated
  // from an RxJS `.subscribe()` callback (loadData()'s response, the
  // currentEnvDbTable subscription below) never triggers change detection —
  // the grid's own inputs never re-evaluate, `DataGridComponent` (OnPush)
  // never gets a new `[data]`/`[columns]` reference, and Tabulator never
  // (re-)renders, even though `this.recordset`/the underlying HTTP response
  // were already correct. Confirmed empirically (lane S89): with a plain
  // field here, `setupGrid()` verifiably ran to completion with real
  // `{columns: 3, rows: 100}` data, yet zero `.tabulator-row` elements ever
  // appeared. A signal write notifies change detection directly, per this
  // repo's own zoneless convention (AGENTS.md).
  public readonly grid = signal<IGridDef | undefined>(undefined);
  public currentRow?: {
    index: number;
    data?: Record<string, unknown>;
  };
  readonly sql = signal('select * from');

  public step = 'initial';
  public recordset?: ISelectResponse;

  // REQ:limitation-visible (feature J4) — `ISelectResponse.limitations`/`.provenance`
  // are set asynchronously from `processResponse()` (the `AgentService.select()`
  // subscribe callback), so — same zoneless reasoning as `grid` above — these are
  // signals, not plain fields: `sneat-datatug-limitation-header`'s OnPush inputs would
  // never see a plain-field write. Empty/`undefined` (today's servers, which don't
  // send these fields yet) makes the shared component render nothing, per its own
  // spec.
  public readonly limitations = signal<readonly Limitation[]>([]);
  public readonly executionProfile = signal<ExecutionProfile | undefined>(
    undefined,
  );

  readonly tableReadProblem = signal<LinkProblem | undefined>(undefined);
  readonly tableReadLoading = signal(false);
  private tableRead?: Subscription;
  private tableReadGeneration = 0;
  private semanticRead?: Subscription;
  private semanticReadGeneration = 0;
  private readonly destroyed = new Subject<void>();

  constructor() {
    this.syncManagedSource();
    this.cardLookup.use({
      ref: this.cardRef,
      environment: this.cardEnv,
      runContext: computed(() =>
        cardRunContext(this.cardRef(), this.cardEnv(), this.agentContext),
      ),
    });
    const route = this.route;
    // const projectTracker = new ProjectTracker(this.destroyed, route);
    try {
      const { paramMap } = route.snapshot;
      // These read the wrong route-param keys ('tableId', 'dbId') — the routes
      // registered in datatug-routing-proj-env-db.ts / datatug-routing-proj-env.ts
      // use routingParamTableType ('tableType') and routingParamDbCatalogId
      // ('dbCatalogId'). 'tableId' happened to be masked by the reactive
      // currentEnvDbTable subscription below (which re-parses schema/name from the
      // URL directly), but nothing ever re-sets `this.dbId` — so it stayed
      // `undefined` forever and loadData()'s `!this.dbId` guard always bailed before
      // ever calling the agent, i.e. the grid never rendered any rows. Found while
      // diagnosing why journey e2e J1 doesn't see `.tabulator-row` after this
      // stream's table-page changes.
      // REQ:table-identity (claude-mod-web-links): the `schema` query parameter, when present, is authoritative
      // and the path segment is the whole table name (a schemaless `Album`, a SQLite table `a.b`).
      const schemaParam =
        route.snapshot.queryParamMap?.get(SCHEMA_QUERY_PARAM) ?? null;
      const { schema, name } = tableIdentity(
        paramMap.get(routingParamTableType) || '',
        schemaParam,
      );
      this.table = { schema, name };
      this.tableRef.set(linkTableRef(route.snapshot));
      if (schemaParam !== null) {
        // A card's metadata link (`…/table/<name>?schema=<s>`) opens on the table's metadata.
        this.tab = 'columns';
      }
      this.envId = paramMap.get(routingParamEnvironmentId) || undefined;
      this.cardEnv.set(this.envId);
      this.dbId = paramMap.get(routingParamDbCatalogId) || undefined;
      if (this.envId && this.dbId && this.project) {
        this.tableNavParams = {
          project: this.project,
          env: this.envId,
          db: this.dbId,
          schema,
          name,
        };
      }

      this.datatugNavContextService.currentProject
        .pipe(takeUntil(this.destroyed))
        .subscribe({
          next: (currentProject) => {
            console.log(
              'EnvDbTablePage.constructor() => currentProject',
              currentProject,
            );
            try {
              this.project = currentProject;
              this.cardRef.set(currentProject?.ref);
              this.syncManagedSource();
            } catch (e) {
              this.errorLogger.logError(e, 'Failed to process current project');
            }
          },
          error: (err) =>
            this.errorLogger.logError(
              err,
              'EnvDbTablePage: failed to get current project',
            ),
        });
      this.datatugNavContextService.currentEnvDbTable
        .pipe(takeUntil(this.destroyed))
        .subscribe({
          next: (currentTable) => {
            try {
              this.resetTableRead();
              this.resetSemanticRead();
              this.table = currentTable;
              this.syncManagedSource();
              if (!currentTable) {
                return;
              }
              this.groupByFks = currentTable.meta?.foreignKeys?.filter(
                (fk) => fk.columns.length === 1,
              );
              this.sql.set(`select *
from ${this.tableFromClause(currentTable)}`);
              // this.codemirrorComponent?.codeMirror?.refresh();
              // Row fetch and the initial grid scaffold only ever need the
              // table's schema+name, never gated on `currentTable.meta`.
              // `DatatugNavContextService.processEnvDbTable()` never actually
              // resolves `meta` (columns/FKs/indexes) — the code that would is
              // commented out ("TODO(help-wanted)") — so every navigation only
              // ever gets `{schema, name}`. Gating here on `currentTable.meta`
              // meant `loadData()` (`AgentService.select` -> `GET
              // /exec/select`) never fired at all: no request, no error,
              // "drawTable() columns: undefined data: undefined" printed once
              // and nothing else (journey J1/J2/J3's `.tabulator-row` never
              // visible, lane S89). `buildGridColumns()` already tolerates a
              // missing `meta` (empty scaffold), and `setupGrid()` replaces it
              // from the real recordset's own columns once `loadData()`
              // resolves — `meta` was never actually load-bearing for the row
              // fetch itself, only for the FK group-by feature above and the
              // pre-recordset column scaffold.
              this.grid.set({
                columns: this.buildGridColumns(),
              });
              if (this.legacyTableAllowed()) {
                this.loadData();
                this.loadSemanticColumns(currentTable.name);
              }
            } catch (e) {
              this.errorLogger.logError(e, 'Failed to process current table');
            }
          },
          error: (err) =>
            this.errorLogger.logError(
              err,
              'Failed to get current table context',
            ),
        });
    } catch (e) {
      this.errorLogger.logError(e, 'Failed to create EnvDbTablePage');
    }
  }

  ngOnDestroy(): void {
    this.resetTableRead();
    this.resetSemanticRead();
    this.destroyed.next();
    this.destroyed.complete();
  }

  public tabChanged(): void {
    // Tab change handler - no action needed
  }

  // public selectRow(event: RowDoubleClickedEvent): void {
  // 	console.log('selectRow', event);
  // 	this.setCurrentRow(event.rowIndex, event.data);
  // 	this.tab = 'record';
  // }

  public setCurrentRow(index: number, data?: Record<string, unknown>): void {
    try {
      if (!data) {
        const rows = this.grid()?.rows;
        data = rows && rows[index];
      }
      this.currentRow = { index, data };
    } catch (e) {
      this.errorLogger.logError(e, 'Failed to set current row');
    }
  }

  public onGroupByFkChanged(): void {
    this.setupGrid();
  }

  goTable(schema: string, name: string, event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    if (!this.project || !this.envId || !this.dbId) {
      return;
    }
    this.datatugNavService.goTable({
      project: this.project,
      env: this.envId,
      db: this.dbId,
      schema,
      name,
    });
  }

  protected colValue(colName: string): string {
    return this.currentRow?.data ? '' + this.currentRow.data[colName] : '';
  }

  protected indexColumns(index: IIndex): string {
    return (index.columns || []).map((c) => c.name).join(', ');
  }

  /** Initial column scaffold from table metadata, before the recordset (and any row
   * data) has loaded — replaced by setupGrid()'s columns once loadData() resolves. */
  private buildGridColumns(): IGridColumn[] {
    return (this.table?.meta?.columns || []).map((col) => ({
      field: col.name,
      colName: col.name,
      dbType: col.dbType,
      title: this.columnTitleWithMarker(col.name, col.name),
    }));
  }

  private resetSemanticRead(): number {
    this.semanticRead?.unsubscribe();
    this.semanticRead = undefined;
    this.semanticColumns.set([]);
    return ++this.semanticReadGeneration;
  }

  private semanticScopeKey(): string {
    return JSON.stringify([
      this.project?.ref.storeId,
      this.project?.ref.projectId,
      this.envId,
      this.dbId,
      this.table?.schema,
      this.table?.name,
    ]);
  }

  private semanticReadCurrent(
    generation: number,
    scope: string,
    context?: string,
  ): boolean {
    return (
      generation === this.semanticReadGeneration &&
      scope === this.semanticScopeKey() &&
      (!context || context === this.agentContext.securityContextId())
    );
  }

  // Semantic metadata has its own lifetime: a row refusal/retry must not cancel a fresh schema read.
  private loadSemanticColumns(collection: string): void {
    if (!this.legacyTableAllowed() || !this.managedActive()) return;
    const generation = this.resetSemanticRead();
    const projectId = this.project?.ref.projectId;
    const environment = this.envId;
    if (!projectId || !environment) return;
    const scope = this.semanticScopeKey();
    this.semanticRead = new Subscription();
    const securityContextId = this.agentContext.securityContextId();
    if (securityContextId) {
      this.fetchSemanticColumns(
        projectId,
        environment,
        securityContextId,
        collection,
        generation,
        scope,
      );
      return;
    }
    // A cold agent context may resolve later. Cancel this wait when its table changes.
    this.semanticRead.add(
      toObservable(this.agentContext.securityContextId, {
        injector: this.injector,
      })
        .pipe(
          filter((id): id is string => !!id),
          first(),
        )
        .subscribe((id) => {
          if (this.semanticReadCurrent(generation, scope))
            this.fetchSemanticColumns(
              projectId,
              environment,
              id,
              collection,
              generation,
              scope,
            );
        }),
    );
  }

  private fetchSemanticColumns(
    projectId: string,
    environment: string,
    securityContextId: string,
    collection: string,
    generation: number,
    scope: string,
  ): void {
    if (!this.semanticReadCurrent(generation, scope, securityContextId)) return;
    this.semanticRead?.add(
      this.semanticApi
        .getSemanticColumns({
          project: projectId,
          environment,
          securityContextId,
          source: this.dbId || '',
          collection,
        })
        .pipe(first())
        .subscribe({
          next: (response) => {
            if (!this.semanticReadCurrent(generation, scope, securityContextId))
              return;
            this.semanticColumns.set(response.columns);
            this.refreshColumnMarkers();
          },
          error: () => {
            if (this.semanticReadCurrent(generation, scope, securityContextId))
              this.errorLogger.logError(
                new Error('Semantic metadata read failed'),
                'Failed to load semantic columns',
              );
          },
        }),
    );
  }

  /** Re-derives every column's `title` from its clean `colName` base plus the
   * now-loaded semantic mapping (if any) — safe to call repeatedly, never
   * double-embeds the marker's HTML. */
  private refreshColumnMarkers(): void {
    const grid = this.grid();
    if (!grid) {
      return;
    }
    this.grid.set({
      ...grid,
      columns: grid.columns.map((col) => ({
        ...col,
        title: this.columnTitleWithMarker(
          col.colName || col.field || '',
          col.field || '',
        ),
      })),
    });
  }

  /**
   * Builds a Tabulator column `title` as an HTML string with the semantic marker's
   * markup appended when `columnName` has a mapping — mirrors
   * SemanticMarkerComponent's own rendering (icon by provenance, `entity.field ·
   * provenance` tooltip) since that Angular component can't be instantiated inside a
   * raw Tabulator header (see the addIcons() comment above). Tabulator sets a
   * column's `title` as the header cell's innerHTML directly (no titleFormatter
   * needed) — see _formatColumnHeaderTitle in tabulator-tables' source. The marker's
   * provenance MUST come from `semanticColumns` (i.e. the server), never computed
   * here (REQ:semantic-markers-in-grid).
   */
  private columnTitleWithMarker(
    displayTitle: string,
    columnName: string,
  ): string {
    const mapping = this.semanticColumns().find((m) => m.column === columnName);
    const escapedTitle = this.escapeHtml(displayTitle);
    if (!mapping) {
      return escapedTitle;
    }
    const icon =
      mapping.provenance === 'declared' ? 'pricetag' : 'helpCircleOutline';
    const cssClass =
      mapping.provenance === 'inferred'
        ? 'semantic-marker semantic-marker--inferred'
        : 'semantic-marker';
    const tooltip = this.escapeHtml(
      `${mapping.entity}.${mapping.field} · ${mapping.provenance}`,
    );
    return `${escapedTitle} <ion-icon class="${cssClass}" name="${icon}" title="${tooltip}" aria-label="${tooltip}"></ion-icon>`;
  }

  private escapeHtml(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /**
   * Cell click -> context panel (INTEGRATION.md §3). @sneat/datagrid@0.27.6 has no
   * `cellSelected` output (only `rowSelected`/`rowDeselected`, whole-row, and this
   * `rowClick` callback prop — see sneat-datagrid.d.ts), so this falls back to the
   * existing `rowClick` and recovers the clicked *column* from the native event's
   * target: Tabulator stamps every cell element with a `tabulator-field` attribute
   * (see tabulator.js, `element.setAttribute("tabulator-field", field)`).
   */
  public onGridRowClick = (event: Event, row: unknown): void => {
    try {
      const target = event.target as HTMLElement | null;
      const field = target
        ?.closest('[tabulator-field]')
        ?.getAttribute('tabulator-field');
      if (!field) {
        return;
      }

      const mapping = this.semanticColumns().find((m) => m.column === field);
      if (!mapping) {
        this.selection.set(undefined);
        return;
      }
      const data = (
        row as { getData?: () => Record<string, unknown> } | undefined
      )?.getData?.();
      const value = data?.[field];
      if (value === undefined || value === null) {
        this.selection.set(undefined);
        return;
      }
      this.selection.set({
        entity: mapping.entity,
        field: mapping.field,
        value: value as SemanticSelection['value'],
        label: `${mapping.entity}.${mapping.field} = ${value}`,
        source: this.dbId || 'grid',
        // `Fact.physical` — the server rejects `semantic/related` without it
        // ("is required to compute related lookups"). Every part of this is
        // already on hand from the same GET /semantic/columns call that
        // resolved `mapping` (loadSemanticColumns sends the same
        // `source`/`collection` pair; `mapping.column` is this clicked
        // field's own key in that response) — see SemanticSelection.physical's
        // own doc comment (lane S90).
        physical: this.table
          ? {
              source: this.dbId || '',
              collection: this.table.name,
              column: mapping.column,
            }
          : undefined,
      });
    } catch (e) {
      this.errorLogger.logError(e, 'Failed to process grid cell click');
    }
  };

  public closeContextPanel(): void {
    this.selection.set(undefined);
    this.cardLookup.dismiss();
  }

  /** Looks up project cards for the clicked cell: physical table and column, plus the meaning
   * from the semantic mapping, else from the foreign key the column belongs to. */
  private selectCardCell(
    field: string,
    data: Record<string, unknown> | undefined,
    cellElement: Element | null,
  ): void {
    const mapping = this.semanticColumns().find((m) => m.column === field);
    const rect = cellElement?.getBoundingClientRect();
    this.cardLookup.select({
      identity: buildCellIdentity({
        schema: this.table?.schema || undefined,
        table: this.table?.name,
        column: field,
        semantic: mapping
          ? { entity: mapping.entity, field: mapping.field }
          : undefined,
        foreignKeys: this.table?.meta?.foreignKeys,
      }),
      value: data?.[field],
      row: data,
      anchor: rect ? { x: rect.left, y: rect.bottom } : undefined,
    });
  }

  /**
   * A cell became the active selection by mouse, touch or keyboard arrow keys (the grid's range selection
   * navigates cell to cell): looks up its project cards. Cards are looked up from here only (a click
   * reaches {@link onGridRowClick} too, which owns the semantic selection).
   */
  public onGridCellSelected(event: {
    row: unknown;
    column: { field: string };
    rowData: unknown;
  }): void {
    try {
      const cell = (
        event.row as {
          getCell?: (
            field: string,
          ) => { getElement?: () => Element } | undefined;
        }
      )?.getCell?.(event.column.field);
      this.selectCardCell(
        event.column.field,
        event.rowData as Record<string, unknown> | undefined,
        cell?.getElement?.() ?? null,
      );
    } catch (e) {
      this.errorLogger.logError(e, 'Failed to process grid cell selection');
    }
  }

  /** Context panel's (openQuery) — this library deliberately doesn't depend on
   * @angular/router, so navigating to the query page with the resolved bindings is
   * this host page's job (INTEGRATION.md §3). */
  public onOpenQuery = (request: OpenQueryRequest): void => {
    const project = this.project;
    if (!project) {
      return;
    }
    // The query id is its own page segment, written by `projectUrl()` percent-encoded: `request.queryId` may be
    // folder-qualified (e.g. `customers/customer-invoices`, the shape `queries/applicable`'s `Candidate.queryId`
    // returns as of datatug-cli#219), and an un-encoded one would land as `.../query/customers/customer-invoices` —
    // two extra segments the `query/:queryId` route (single param) does not match.
    const url = tryProjectUrl(project.ref, ['query', request.queryId]);
    if (typeof url !== 'string') {
      this.errorLogger.logError(
        new Error(`no exact address for the project (${url.reason})`),
        'Failed to open query',
      );
      return;
    }
    this.router
      .navigateByUrl(
        // QueryPageComponent.trackQueryParams() resolves the query it opens from
        // the `id` *query-string* param (`route.queryParamMap`), not the
        // `:queryId` *path* segment above — the same contract
        // DatatugNavService.goQuery() (the queries-list page's own "open a
        // query" path) already follows. Without this, the path segment is
        // cosmetic only and the page opens a blank/new query instead of
        // `request.queryId`. Found while writing this stream's J2/J3 journey
        // e2e (plan task 10) against the real app.
        `${url}?id=${encodeURIComponent(request.queryId)}`,
        {
          // `targets`/`selectedSource` carry a needs-target Candidate's authorized
          // options through to the query page's target selector (plan Task 12 item 3;
          // api-contract.md "needs-target").
          state: {
            bindings: request.bindings,
            targets: request.targets,
            selectedSource: request.selectedSource,
          },
        },
      )
      .catch((err) => this.errorLogger.logError(err, 'Failed to open query'));
  };

  /** Schema-qualified `from` clause for both the SQL preview text and the
   * actual row-fetch (`AgentService.select({ from })`) call. `dbo` (MSSQL's
   * common default schema) is omitted for readability; everything else is
   * `schema.name` — matches the server's own `exec/select` contract (e.g.
   * `main.Album` for SQLite, verified against a live agent in lane S87's
   * report). Only ever needs the table's identity, never its `meta`. */
  private tableFromClause(table: IEnvDbTableContext): string {
    return qualifiedTableName(table);
  }

  /** Retry the same table through the normal protected select path. */
  retryTableRead(): void {
    this.loadData();
  }

  private resetTableRead(): number {
    const generation = ++this.tableReadGeneration;
    this.tableRead?.unsubscribe();
    this.tableRead = undefined;
    this.recordset = undefined;
    this.currentRow = undefined;
    this.grid.set(undefined);
    this.limitations.set([]);
    this.executionProfile.set(undefined);
    this.groupByFk = undefined;
    this.selection.set(undefined);
    this.cardLookup.clear();
    this.tableReadProblem.set(undefined);
    this.tableReadLoading.set(false);
    return generation;
  }

  private loadData(): void {
    if (!this.legacyTableAllowed() || !this.managedActive()) return;
    const generation = this.resetTableRead();
    // Fresh schema columns support metadata-only views; no prior rows are retained.
    if (this.table) this.grid.set({ columns: this.buildGridColumns() });
    if (!this.project || !this.envId || !this.dbId || !this.table?.name) {
      return;
    }
    if (this.sessionWorkspace && this.contextSessionId) {
      if (!this.sessionWorkspace.canExecuteFor(this.contextSessionId)) {
        this.sessionContextNotice.set(
          'Resume this session before reading source rows.',
        );
        return;
      }
      if (!this.sessionViewAll()) {
        this.sessionContextNotice.set(
          'No verified Context Bag relationship is available for this table. Use the session Invoice Explorer, or explicitly choose View all for an unconstrained read.',
        );
        return;
      }
      this.sessionContextNotice.set(
        'View all · explicitly unconstrained. Context Bag entries are not used by this table.',
      );
    }
    this.tableReadLoading.set(true);
    const refuse = (err: unknown): void => {
      if (generation !== this.tableReadGeneration) return;
      // Reset again on refusal so no old row, selection or card panel survives the failed read.
      this.resetTableRead();
      const problem = classifyAgentError(err);
      this.tableReadProblem.set(problem);
      if (!(err instanceof HttpErrorResponse))
        this.errorLogger.logError(
          new Error(`Table read failed (${problem})`),
          'Failed to read table',
        );
    };
    try {
      this.step = 'loadData';
      this.tableRead = this.agentService
        .select(this.project.ref.storeId, {
          proj: this.project.ref.projectId,
          env: this.envId,
          db: this.dbId,
          from: this.tableFromClause(this.table),
          limit: 100,
        })
        .pipe(first())
        .subscribe({
          next: (response) => {
            if (generation !== this.tableReadGeneration) return;
            this.tableReadLoading.set(false);
            this.step = 'got response';
            this.processResponse(response);
          },
          error: refuse,
        });
    } catch (err) {
      refuse(err);
    }
  }
  viewAllSessionRows(): void {
    this.sessionViewAll.set(true);
    this.loadData();
  }

  private processResponse = (response: ISelectResponse): void => {
    try {
      this.step = 'processResponse';
      this.recordset = response;
      this.limitations.set(response.limitations || []);
      this.executionProfile.set(response.provenance?.executionProfile);
      this.setupGrid();
    } catch (ex) {
      this.errorLogger.logError(ex, 'Failed to process response');
    }
  };

  private setupGrid(): void {
    this.step = 'setupGrid';
    const cols = this.recordset?.columns;
    if (!cols) {
      throw new Error('!cols');
    }
    try {
      const groupBy =
        this.groupByFk &&
        this.table?.meta?.foreignKeys?.find((fk) => fk.name === this.groupByFk)
          ?.columns[0];
      const newGrid: IGridDef = {
        groupBy,
        // `/exec/select`'s response only ever carries column NAMES
        // (ISelectResponse — see its own doc comment), never dbType/title;
        // there is no server-side metadata here to derive `hozAlign` from
        // the way the old (never-actually-reachable) code assumed.
        columns: cols
          .filter((name) => name !== groupBy)
          .map((name) => {
            const col: IGridColumn = {
              field: name,
              colName: name,
              title: this.columnTitleWithMarker(name, name),
              // IGridColumn.dbType is required by @sneat/grid, but
              // /exec/select's response carries no type info to fill it
              // with (see the comment above) — 'unknown' is an honest
              // placeholder, not a guess; only affects hozAlign (unset here).
              dbType: 'unknown',
              // Per-cell click affordance (FK "blue text" + popover) used to live here as
              // a Tabulator `formatter`; removed with CellPopoverComponent (REQ:context-basket,
              // libs/datatug/semantic INTEGRATION.md §3) — cell selection now flows through
              // onGridRowClick() below into the semantic-mapping-driven context panel, which
              // covers FK-backed columns via the server's `related` lookups once mapped.
            };
            return col;
          }),
        // Rows already arrive column-name-keyed (ISelectResponse), so no
        // positional zip is needed — the old code assumed `IRecordsetResult`'s
        // positional `RecordsetValue[]` rows, a shape `/exec/select` never
        // actually returns (lane S89's report).
        rows: this.recordset?.rows,
      };
      this.grid.set(newGrid);
      const gridRows = newGrid.rows;
      const l = newGrid.rows?.length;
      if (gridRows && l) {
        const index = Math.min(this.currentRow?.index || 0, l - 1);
        const data = gridRows[index];
        this.setCurrentRow(index, data);
      }
    } catch (e) {
      this.errorLogger.logError(e, 'Failed to setup grid');
    }
  }
}
