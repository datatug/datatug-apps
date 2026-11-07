import { HttpErrorResponse } from '@angular/common/http';
import {
  classifyAgentError,
  LinkProblem,
} from '../../../agent-links/agent-link-api.service';
import { LinkProblemComponent } from '../../../agent-links/link-problem/link-problem.component';
import { GraphActionsComponent } from '../../../codegrapher/graph-actions.component';
import { StorageGraphInput } from '../../../codegrapher/graph-projection';
import { projectPageHref, withQuery } from '../../../nav/project-page-href';
import {
  ChangeDetectorRef,
  Injector,
  afterNextRender,
  Component,
  ElementRef,
  OnDestroy,
  OnInit,
  ViewChild,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { IProjectRef } from '../../../core/project-context';
import {
  IonBackButton,
  IonBadge,
  IonButtons,
  IonButton,
  IonCard,
  IonCardContent,
  IonContent,
  IonHeader,
  IonInput,
  IonItem,
  IonLabel,
  IonMenuButton,
  IonSegment,
  IonSegmentButton,
  IonToolbar,
} from '@ionic/angular';
import {
  CellComponent,
  GlobalTooltipOption,
  InteractionModule,
  Options,
  Tabulator,
  TooltipModule,
} from 'tabulator-tables';
import {
  ErrorLogger,
  IErrorLogger,
  STORE_ID_GITHUB_COM,
  STORE_TYPE_GITHUB,
} from '@sneat/core';

const isGithubStoreId = (storeId: string): boolean =>
  storeId === STORE_ID_GITHUB_COM || storeId === STORE_TYPE_GITHUB;

// Task 17 item B.1 (S121): `Tabulator.registerModule(...)` is a one-time,
// PROCESS-GLOBAL registration (Tabulator's own static API — see
// `@sneat/datagrid`'s `DataGridComponent`, which registers `InteractionModule`/
// `SelectRowModule`/`MenuModule` the same way, as a module-load side effect).
// This page constructs its own `new Tabulator(...)` directly (not through
// `DataGridComponent`) and had never registered anything, so `tab.modules`
// only ever carried Tabulator's own always-on core (`comms`/`layout`/
// `localize`) — confirmed live (S121): `rowClick` (wired in createTabulator()
// below) never fired on a real, fully-trusted click (mousedown/mouseup/click
// all landing squarely on the row element, verified via getBoundingClientRect
// + elementFromPoint), because Tabulator's own click-delegation listener is
// itself lazily bound only once a "row-click"-shaped subscription exists,
// and nothing here ever created one. `env-db-table.page.ts` (the next page
// down, using `DataGridComponent`) was never affected: its own `@sneat/
// datagrid` import carries the registration as a side effect, and route-level
// code-splitting meant that chunk had usually already loaded by the time a
// real user journey reached this page (journeys always went TABLE-first);
// this page was unreachable via any real navigation before this same task,
// so nothing had ever exercised its row click cold, without that lucky
// ordering, until now. `InteractionModule` alone (not Select/Menu, which
// this page's own `rowClick` option doesn't need) is registered here so this
// page's own row-click keeps working table by itself, not by accident of
// import order.
// Count explanations use Tabulator's optional tooltip module, including on cold links.
Tabulator.registerModule([InteractionModule, TooltipModule]);
import { getTabulatorCols, IGridColumn } from '@sneat/grid';
import {
  Subject,
  Subscription,
  combineLatest,
  distinctUntilChanged,
  map,
  takeUntil,
} from 'rxjs';
import {
  routingParamDbCatalogId,
  routingParamEnvironmentId,
} from '../../../core/datatug-routing-params';
import {
  ICatalogTables,
  ITableFull,
} from '../../../models/definition/apis/database';
import {
  isAgentStoreId,
  IProjectContext,
  newProjectContextFromRef,
} from '../../../nav/nav-models';
import { ProjectTracker } from '../../../services/nav/contexts/project.tracker';
import { DatatugNavService } from '../../../services/nav/datatug-nav.service';
import { DatatugServicesProjectModule } from '../../../services/project/datatug-services-project.module';
import { DatatugServicesStoreModule } from '../../../services/repo/datatug-services-store.module';
import { DatatugServicesUnsortedModule } from '../../../services/unsorted/datatug-services-unsorted.module';
import { EnvironmentService } from '../../../services/unsorted/environment.service';
import { ProjectService } from '../../../services/project/project.service';
import { SneatDatatugPageTitleComponent } from '../../../components/page-title/sneat-datatug-page-title.component';

interface IRecordsetInfo {
  schema: string;
  name: string;
  cols?: number;
  rows?: number;
  fks?: number;
  refsBy?: number;
  t: ITableFull;
}

@Component({
  selector: 'sneat-datatug-env-db',
  templateUrl: './env-db-page.component.html',
  imports: [
    GraphActionsComponent,
    LinkProblemComponent,
    // `ProjectService` (injected below) is now `providedIn: 'root'` too
    // (nav-context-root-singletons), same as `EnvironmentService` (Task 17
    // item A.2/B.1, S121 — getCatalogTables()) and `StoreApiService`.
    // Nothing this page injects still needs `DatatugServicesProjectModule`/
    // `DatatugServicesStoreModule`/`DatatugServicesUnsortedModule` below;
    // the imports are now redundant and left in for a follow-up cleanup
    // rather than folded into this fix. Historically (before that fix)
    // `ProjectService` was a plain `@Injectable()`, provided by
    // `DatatugServicesProjectModule` — `env/:envId/db/:catalogId` (this
    // page's own bare route, one level above `env-db-table.page.ts`'s
    // `/table/<type>` route) had no ancestor route or module supplying it,
    // so a direct URL load threw `NG0201: No provider found for
    // ProjectService. Source: Standalone[EnvDbPageComponent]` and the page
    // never rendered — J1-J4/epilogues only ever navigate straight to the
    // `/table/<type>` route one level deeper, so this class of bug went
    // uncaught here even after `EnvDbTablePageComponent`
    // (`env-db-table.page.ts:113`), `DatatugStorePageComponent` (PR #63) and
    // `ProjectPageComponent` were already fixed for the identical reason.
    DatatugServicesProjectModule,
    DatatugServicesStoreModule,
    DatatugServicesUnsortedModule,
    FormsModule,
    SneatDatatugPageTitleComponent,
    IonHeader,
    IonToolbar,
    IonButtons,
    IonButton,
    IonMenuButton,
    IonBackButton,
    IonContent,
    IonCard,
    IonItem,
    IonInput,
    IonSegment,
    IonSegmentButton,
    IonLabel,
    IonBadge,
    IonCardContent,
  ],
})
export class EnvDbPageComponent implements OnDestroy, OnInit {
  private readonly injector = inject(Injector);
  private readonly errorLogger = inject<IErrorLogger>(ErrorLogger);
  private readonly projService = inject(ProjectService);
  private readonly environmentService = inject(EnvironmentService);
  private datatugNavService = inject(DatatugNavService);
  private readonly route = inject(ActivatedRoute);
  // Zoneless (AGENTS.md): `project`/`envDb` are plain fields, mutated from RxJS `.subscribe()`
  // callbacks.
  private readonly changeDetectorRef = inject(ChangeDetectorRef);

  @ViewChild('grid', { static: false }) gridElRef?: ElementRef;

  readonly graphStorage = signal<StorageGraphInput | undefined>(undefined);
  readonly loading = signal(true);
  readonly loadError = signal<string | undefined>(undefined);
  private reads = new Subscription();
  private disposed = false;

  filter = '';
  tab: 'tables' | 'views' = 'tables';

  project?: IProjectContext;
  readonly selectedEnvironmentId = signal<string | undefined>(undefined);
  readonly catalogProblem = signal<LinkProblem | undefined>(undefined);
  dbId?: string;
  // `id`/`tables`/`views` — Task 17 item A.2/B.1 (S121): fetched from
  // GET /datatug/catalog-tables (loadCatalogTables() below), replacing the
  // old `history.state.db` read, which nothing in this app ever pushed
  // (S120's report) — this page was unreachable via any real navigation,
  // and would show 0 rows even once its NG0201 DI bug (fixed separately,
  // PR #89) was gone. `id` is filled in client-side from the route's own
  // catalog id (the endpoint's response carries only tables/views — see
  // ICatalogTables's own doc comment).
  envDb?: ICatalogTables & { id: string };

  defaultColDef = {
    resizable: true,
  };

  allRows: Record<string, IRecordsetInfo[]> = {};
  filteredRows: Record<string, IRecordsetInfo[]> = {};

  private tabulator?: Tabulator;
  private tabulatorBuilt = false;

  private readonly destroyed = new Subject<void>();

  ngOnDestroy(): void {
    this.disposed = true;
    this.reads.unsubscribe();
    if (this.tabulatorBuilt) {
      this.tabulator?.destroy();
      this.tabulator = undefined;
      this.tabulatorBuilt = false;
    }
    // A pending constructor owns its tableBuilt callback, which safely tears it down.
    this.destroyed.next();
    this.destroyed.complete();
  }

  ngOnInit(): void {
    const projectTracker = new ProjectTracker(this.destroyed, this.route);
    combineLatest([projectTracker.projectRef, this.route.paramMap])
      .pipe(
        map(([projectRef, params]) => ({
          projectRef,
          envId:
            params.get(routingParamEnvironmentId) ??
            this.route.snapshot.params[routingParamEnvironmentId],
          dbId:
            params.get(routingParamDbCatalogId) ??
            this.route.snapshot.params[routingParamDbCatalogId],
        })),
        distinctUntilChanged((a, b) => JSON.stringify(a) === JSON.stringify(b)),
        takeUntil(this.destroyed),
      )
      .subscribe(({ projectRef, envId, dbId }) => {
        this.project = newProjectContextFromRef(projectRef);
        this.dbId = dbId;
        this.loadProjectCatalog(projectRef, envId, dbId);
      });
  }

  public retry(): void {
    if (this.project && !this.disposed && !this.loading())
      this.loadProjectCatalog(
        this.project.ref,
        this.route.snapshot.params[routingParamEnvironmentId],
        this.dbId,
      );
  }

  private loadProjectCatalog(
    projectRef: IProjectRef,
    envId?: string,
    dbId?: string,
  ): void {
    this.reads.unsubscribe();
    this.reads = new Subscription();
    this.envDb = undefined;
    this.graphStorage.set(undefined);
    this.selectedEnvironmentId.set(envId);
    this.catalogProblem.set(undefined);
    this.allRows = {};
    this.filteredRows = {};
    this.setCurrentGridRows([]);
    this.loading.set(true);
    this.loadError.set(undefined);
    if (!envId || !dbId) {
      this.catalogFailed(new Error('Missing environment or catalog id'));
      return;
    }
    if (isAgentStoreId(projectRef.storeId)) {
      // Match getFull's closed admission. This endpoint carries only legacy
      // project/env/catalog IDs and must never silently discard qualifiers.
      if (
        projectRef.spaceID !== undefined ||
        projectRef.projectApi !== undefined ||
        projectRef.branch !== undefined
      ) {
        this.catalogFailed(
          new Error('Qualified agent catalog reads are unsupported'),
        );
        this.loadError.set(
          'Database catalog reads are unavailable for this connection or branch.',
        );
        return;
      }
      // Catalog discovery has its own authorized endpoint. It does not need
      // the owning environment-management state used by ProjectService.getFull.
      this.loadCatalogTables(projectRef, envId, dbId);
    } else if (isGithubStoreId(projectRef.storeId)) {
      this.reads.add(
        this.environmentService.getEnvSummary(projectRef, envId).subscribe({
          next: () => {
            this.loadCatalogTables(projectRef, envId, dbId);
          },
          error: (error: unknown) => this.catalogFailed(error),
        }),
      );
    } else {
      this.reads.add(
        this.projService.getFull(projectRef).subscribe({
          next: () => {
            this.loadCatalogTables(projectRef, envId, dbId);
          },
          error: (error: unknown) => this.catalogFailed(error),
        }),
      );
    }
  }

  private catalogFailed(error: unknown): void {
    this.envDb = undefined;
    this.graphStorage.set(undefined);
    this.allRows = {};
    this.filteredRows = {};
    this.setCurrentGridRows([]);
    this.loading.set(false);
    if (isAgentStoreId(this.project?.ref.storeId)) {
      const problem = classifyAgentError(error);
      if (
        problem === 'access-denied' ||
        problem === 'link-expired' ||
        problem === 'agent-unreachable'
      ) {
        this.loadError.set(undefined);
        this.catalogProblem.set(problem);
        if (!(error instanceof HttpErrorResponse))
          this.errorLogger.logError(
            new Error(`Catalog read failed (${problem})`),
            'Failed to load catalog tables',
          );
        return;
      }
    }
    this.loadError.set(
      'Database catalog unavailable. A registered database needs a scan before its tables can be browsed. If it was already scanned, check your connection and try again.',
    );
    if (
      !isAgentStoreId(this.project?.ref.storeId) ||
      !(error instanceof HttpErrorResponse)
    )
      this.errorLogger.logError(
        new Error('Catalog read failed (read-failed)'),
        'Failed to load catalog tables',
      );
  }

  private loadCatalogTables(
    projectRef: IProjectRef,
    envId?: string,
    dbId?: string,
  ): void {
    if (!envId || !dbId) {
      this.catalogFailed(new Error('Missing environment or catalog id'));
      return;
    }
    this.reads.add(
      this.environmentService
        .getCatalogTables(projectRef, envId, dbId)
        .subscribe({
          next: (catalogTables) => {
            const loaded = { id: dbId, ...catalogTables };
            this.envDb = loaded;
            this.graphStorage.set({
              metadataToken: loaded,
              storedCatalog: true,
              source: dbId,
              environment: envId,
              catalog: dbId,
              name: dbId,
              tables: [...catalogTables.tables, ...catalogTables.views],
              observedAt: new Date().toISOString(),
              tableHref: (schema, name, kind) =>
                new URL(
                  withQuery(
                    projectPageHref(projectRef, [
                      'env',
                      envId,
                      'db',
                      dbId,
                      kind,
                      name,
                    ]),
                    new URLSearchParams({ schema }).toString(),
                  ),
                  'https://datatug.app',
                ).href,
            });
            this.loading.set(false);
            this.changeDetectorRef.markForCheck();
            // Measure only after Angular unhides the retained grid element.
            afterNextRender(
              () => {
                if (this.disposed || this.envDb !== loaded) return;
                const existing = this.tabulator;
                this.onDataChanged();
                if (this.tabulatorBuilt) existing?.redraw(true);
              },
              { injector: this.injector },
            );
          },
          error: (error: unknown) => this.catalogFailed(error),
        }),
    );
  }

  public tabChanged(): void {
    const map2row = (t: ITableFull) => {
      const row: IRecordsetInfo = {
        schema: t.schema,
        name: t.name,
        cols: t.columns?.length,
        fks: t.foreignKeys?.length,
        refsBy: t.referencedBy?.length,
        t,
      };
      return row;
    };
    if (this.filteredRows[this.tab]) {
      this.setCurrentGridRows(this.filteredRows[this.tab]);
    } else if (!this.allRows[this.tab]) {
      switch (this.tab) {
        case 'tables':
          this.allRows[this.tab] = this.envDb?.tables?.map(map2row) || [];
          break;
        case 'views':
          this.allRows[this.tab] = this.envDb?.views?.map(map2row) || [];
          break;
      }
      this.filterRows();
    }
  }

  public filterRows(): void {
    let rows = this.allRows[this.tab] ?? [];
    if (this.filter) {
      const v = this.filter.toLowerCase();
      rows = rows.filter((r) => r.name.toLowerCase().includes(v));
    }
    this.filteredRows[this.tab] = rows;
    if (this.tabulator) {
      this.setCurrentGridRows(rows);
    } else {
      this.createTabulator();
    }
  }

  private setCurrentGridRows(rows: IRecordsetInfo[]): void {
    if (this.tabulatorBuilt && !this.disposed)
      this.tabulator?.setData(rows).catch(console.error);
  }

  private createTabulator(): void {
    const columns: IGridColumn[] = [
      // {field: 'schema', dbType: 'str', title: 'Schema', widthGrow: 2},
      {
        field: 'name',
        dbType: 'str',
        title: 'Name',
        widthGrow: 4, // resizable: true,
        // cellRendererFramework: RouterLinkRendererComponent,
        // cellRendererParams: {
        // 	routerLinkRendererComponentOptions: (param): IRouterLinkRendererComponentOptions => {
        // 		if (param.data.name) {
        // 			const linkParams = ['./' + this.tab, `${param.data.schema}.${param.data.name}`];
        // 			return {
        // 				routerLinkParams: linkParams,
        // 				linkDescription: param.data.name,
        // 			};
        // 		} else {
        // 			return {
        // 				textOnly: JSON.stringify(param.data),
        // 			};
        // 		}
        // 	}
        // },
      },
      {
        title: 'Cols',
        dbType: 'integer',
        field: 'cols',
        widthGrow: 1,
        hozAlign: 'right',
        tooltip: this.colsTooltip,
      },
      {
        title: 'FKs',
        dbType: 'integer',
        field: 'fks',
        widthGrow: 1,
        hozAlign: 'right',
        tooltip: this.fksTooltip,
      },
      {
        title: 'Refs By',
        dbType: 'integer',
        field: 'refsBy',
        widthGrow: 1,
        hozAlign: 'right',
        tooltip: this.refsByTooltip,
      },
      {
        title: 'Rows',
        dbType: 'integer',
        field: 'rows',
        widthGrow: 1,
        hozAlign: 'right',
      },
    ];

    const options = {
      // Tabulator loads constructor data before tableBuilt. Start empty so that
      // an earlier admitted scope can never render after a newer denial.
      data: [],
      layout: 'fitColumns',
      groupBy: 'schema',
      columns: getTabulatorCols(columns),
    };
    if (this.gridElRef) {
      const table = new Tabulator(
        this.gridElRef.nativeElement,
        options as unknown as Options,
      );
      this.tabulator = table;
      this.tabulatorBuilt = false;
      const built = (): void => {
        // Remove our one-shot listener after this dispatch, so other listeners still run.
        queueMicrotask(() => table.off('tableBuilt', built));
        if (this.disposed) {
          table.destroy();
          if (this.tabulator === table) this.tabulator = undefined;
          return;
        }
        if (this.tabulator !== table) return;
        this.tabulatorBuilt = true;
        this.setCurrentGridRows(this.filteredRows[this.tab] ?? []);
        table.redraw(true);
      };
      table.on('tableBuilt', built);
      // `rowClick` as a raw CONSTRUCTOR OPTION (the form this used before,
      // matching every other Tabulator callback option here) never actually
      // wires up a click listener in tabulator-tables 6.3.1 — Task 17 item
      // B.1 (S121): confirmed live that a real, fully-trusted click
      // (mousedown/mouseup/click all landing squarely on the row element,
      // per getBoundingClientRect+elementFromPoint) never invoked it, even
      // after registering InteractionModule (see this file's own
      // `Tabulator.registerModule` doc comment above) — because
      // `Interaction.initializeExternalEvents()` only watches for the
      // EXTERNAL-EVENT SUBSCRIPTION going from 0 to 1 (`tab.on('rowClick',
      // ...)`) to lazily bind its delegated DOM listener; nothing in
      // Tabulator's own option-processing ever converts a same-named
      // `options.rowClick` callback into that subscription for THIS event
      // (unlike, e.g., per-column `cellClick`, which IS a registered column
      // option). `@sneat/datagrid`'s own `DataGridComponent` (this app's
      // other, working Tabulator wrapper, `env-db-table.page.ts`'s grid)
      // already uses exactly this `.on('rowClick', ...)` form, never the
      // options-object one — this page just never matched that pattern.
      this.tabulator.on('rowClick', (e, row) => {
        const data = row.getData() as unknown as IRecordsetInfo;
        const project = this.project;
        const envId = this.selectedEnvironmentId();
        const envDb = this.envDb;
        if (!project || !envId || !envDb) {
          return;
        }
        this.datatugNavService.goTable({
          project,
          env: envId,
          db: envDb.id,
          schema: data.t.schema,
          name: data.t.name,
        });
      });
    }
  }

  private onDataChanged(): void {
    this.allRows = {};
    this.tabChanged();
  }

  private countTooltip(
    title: string,
    entries: string[] | undefined,
  ): HTMLElement {
    const content = document.createElement('div');
    content.style.whiteSpace = 'pre-wrap';
    content.textContent = `${title}:\n${entries?.join('\n') || 'None'}`;
    return content;
  }

  private colsTooltip: GlobalTooltipOption = (
    _event: MouseEvent,
    cell: CellComponent,
  ) => {
    const data = cell.getData() as IRecordsetInfo;
    return this.countTooltip(
      'COLUMNS',
      data.t.columns?.map((c) => `${c.name}: ${c.dbType}`),
    );
  };

  private fksTooltip: GlobalTooltipOption = (
    _event: MouseEvent,
    cell: CellComponent,
  ) => {
    const data = cell.getData() as IRecordsetInfo;
    return this.countTooltip(
      'FOREIGN KEYS',
      data.t.foreignKeys?.map((fk) => `${fk.name} (${fk.columns.join(', ')})`),
    );
  };

  private refsByTooltip: GlobalTooltipOption = (
    _event: MouseEvent,
    cell: CellComponent,
  ) => {
    const data = cell.getData() as IRecordsetInfo;
    return this.countTooltip(
      'REFERENCED BY',
      data.t.referencedBy?.map(
        (ref) =>
          `${ref.schema}.${ref.name} (${ref.foreignKeys.map((fk) => fk.name).join(', ')})`,
      ),
    );
  };
}
