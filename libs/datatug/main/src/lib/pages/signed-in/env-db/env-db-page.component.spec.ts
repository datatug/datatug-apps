import {
  CUSTOM_ELEMENTS_SCHEMA,
  ChangeDetectorRef,
  ElementRef,
  provideZonelessChangeDetection,
} from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { LinkProblemComponent } from '../../../agent-links/link-problem/link-problem.component';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { FormsModule } from '@angular/forms';
import {
  IonInput,
  IonSegment,
  IonSegmentButton,
  IonButton,
  NavController,
} from '@ionic/angular';
import { Firestore } from 'firebase/firestore';
import { ErrorLogger } from '@sneat/core';
import { of, Subject } from 'rxjs';
import { IProjectFull } from '../../../models/definition/project';
import { IProjectRef } from '../../../core/project-context';
import { ICatalogTables } from '../../../models/definition/apis/database';

import { EnvDbPageComponent } from './env-db-page.component';
import { ProjectService } from '../../../services/project/project.service';
import { DatatugNavService } from '../../../services/nav/datatug-nav.service';
import { EnvironmentService } from '../../../services/unsorted/environment.service';
import { provideMockErrorLogger } from '../../../testing/error-logger.spec-helper';

describe('EnvDbPage', () => {
  let component: EnvDbPageComponent;
  let fixture: ComponentFixture<EnvDbPageComponent>;

  beforeEach(async () => {
    Object.defineProperty(window, 'history', {
      value: { ...window.history, state: { db: undefined } },
      writable: true,
      configurable: true,
    });
    await TestBed.configureTestingModule({
      imports: [EnvDbPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        provideMockErrorLogger(),
        {
          provide: ProjectService,
          useValue: { watchProjectSummary: vi.fn(), getFull: vi.fn() },
        },
        { provide: DatatugNavService, useValue: { goTable: vi.fn() } },
        {
          provide: EnvironmentService,
          useValue: {
            getCatalogTables: vi.fn(() => of({ tables: [], views: [] })),
          },
        },
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: of(convertToParamMap({})),
            paramMap: of(convertToParamMap({})),
            snapshot: { paramMap: convertToParamMap({}), params: {} },
          },
        },
      ],
    })
      .overrideComponent(EnvDbPageComponent, {
        set: {
          imports: [],
          template: '',
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          providers: [],
        },
      })
      .compileComponents();

    fixture = TestBed.createComponent(EnvDbPageComponent);
    component = fixture.componentInstance;
  });

  it('registers count tooltips on the real grid and explains metadata using the event/cell contract', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const grid = document.createElement('div');
    document.body.appendChild(grid);
    const page = component as unknown as {
      createTabulator(): void;
      tabulator: import('tabulator-tables').Tabulator & {
        modules: Record<string, unknown>;
      };
    };
    component.gridElRef = new ElementRef(grid);
    page.createTabulator();
    try {
      await new Promise<void>((resolve) =>
        page.tabulator.on('tableBuilt', resolve),
      );
      expect(page.tabulator.modules['tooltip']).toBeTruthy();
      expect(warn.mock.calls.flat().join(' ')).not.toContain(
        'Invalid column definition option: tooltip',
      );
      const data = {
        t: {
          columns: [{ name: '<b>Title</b>', dbType: 'text' }],
          foreignKeys: [{ name: 'author_fk', columns: ['AuthorId'] }],
          referencedBy: [
            {
              schema: 'public',
              name: 'Book',
              foreignKeys: [{ name: 'book_fk' }],
            },
          ],
        },
      };
      const cell = {
        getData: () => data,
      } as unknown as import('tabulator-tables').CellComponent;
      const expected = {
        cols: 'COLUMNS:\n<b>Title</b>: text',
        fks: 'FOREIGN KEYS:\nauthor_fk (AuthorId)',
        refsBy: 'REFERENCED BY:\npublic.Book (book_fk)',
      };
      for (const [field, text] of Object.entries(expected)) {
        const tooltip = page.tabulator.getColumn(field).getDefinition().tooltip;
        expect(typeof tooltip).toBe('function');
        if (typeof tooltip !== 'function')
          throw new Error('Missing count tooltip');
        const content = tooltip(
          new MouseEvent('mousemove'),
          cell,
          () => undefined,
        ) as HTMLElement;
        expect(content.textContent).toBe(text);
        expect(content.querySelector('b')).toBeNull();
        expect(content.style.whiteSpace).toBe('pre-wrap');
        const empty = tooltip(
          new MouseEvent('mousemove'),
          {
            getData: () => ({ t: {} }),
          } as unknown as import('tabulator-tables').CellComponent,
          () => undefined,
        ) as HTMLElement;
        expect(empty.textContent).toMatch(/:\nNone$/);
      }
    } finally {
      page.tabulator.destroy();
      grid.remove();
      warn.mockRestore();
    }
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});

// Regression coverage for the fix in env-db-page.component.ts: `this.project` was
// never assigned from the route's project ref, so the tabulator rowClick handler's
// `if (!project || ...)` guard always bailed and a row click silently did nothing —
// found by S10's journey e2e (see e2e/journey/README.md "Known gap").
describe('EnvDbPage — project ref wiring', () => {
  let component: EnvDbPageComponent;
  let getFullMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    Object.defineProperty(window, 'history', {
      value: { ...window.history, state: { db: undefined } },
      writable: true,
      configurable: true,
    });
    getFullMock = vi.fn(() => of({}));
    await TestBed.configureTestingModule({
      imports: [EnvDbPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        provideMockErrorLogger(),
        {
          provide: ProjectService,
          useValue: { watchProjectSummary: vi.fn(), getFull: getFullMock },
        },
        { provide: DatatugNavService, useValue: { goTable: vi.fn() } },
        {
          provide: EnvironmentService,
          useValue: {
            getCatalogTables: vi.fn(() => of({ tables: [], views: [] })),
          },
        },
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: of(convertToParamMap({})),
            paramMap: of(
              convertToParamMap({
                storeId: 'localhost:8989',
                projectId: 'demo-project',
              }),
            ),
            snapshot: {
              paramMap: convertToParamMap({}),
              params: { environmentId: 'local', dbCatalogId: 'db' },
            },
          },
        },
      ],
    })
      .overrideComponent(EnvDbPageComponent, {
        set: {
          imports: [],
          template: '',
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          providers: [],
        },
      })
      .compileComponents();

    component = TestBed.createComponent(EnvDbPageComponent).componentInstance;
  });

  it('sets project from the route project ref on ngOnInit', () => {
    component.ngOnInit();
    expect(component.project).toEqual({
      ref: { storeId: 'localhost:8989', projectId: 'demo-project' },
      store: { ref: { type: 'agent', url: 'localhost:8989' } },
    });
    expect(getFullMock).not.toHaveBeenCalled();
  });
});

/**
 * Regression for `NG0201: No provider found for ProjectService. Source:
 * Standalone[EnvDbPageComponent]`, thrown for real on a direct URL load of
 * this page's own bare route (`env/:envId/db/:catalogId`, one level above
 * `env-db-table.page.ts`'s `/table/<type>` route). The two describes above
 * cannot see it: they stub every injected service AND blank the component's
 * own `imports`, so they prove the class constructs under hand-fed doubles,
 * not that the app can build it.
 *
 * Here the component is left exactly as production declares it, so the only
 * thing that can satisfy `ProjectService` is its own `imports` list, and only
 * leaf I/O (HTTP, Firestore, router, navigation) is stubbed.
 */
describe('EnvDbPage dependency injection', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'history', {
      value: { ...window.history, state: { db: undefined } },
      writable: true,
      configurable: true,
    });
    TestBed.configureTestingModule({
      // Importing the standalone component brings its own `imports` into the
      // testing injector — nothing else here provides the datatug services.
      imports: [EnvDbPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        provideMockErrorLogger(),
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: of(convertToParamMap({})),
            paramMap: of(convertToParamMap({})),
            snapshot: { paramMap: convertToParamMap({}), params: {} },
          },
        },
        {
          provide: Router,
          useValue: {
            navigate: vi.fn(() => Promise.resolve(true)),
            events: of(),
            url: '/',
          },
        },
        {
          provide: NavController,
          useValue: {
            navigateForward: vi.fn(() => Promise.resolve(true)),
            navigateRoot: vi.fn(),
          },
        },
        { provide: HttpClient, useValue: { get: vi.fn(() => of({})) } },
        { provide: Firestore, useValue: {} },
        // `runInInjectionContext(() => new EnvDbPageComponent())` below
        // constructs the component without an actual host view (no
        // `TestBed.createComponent`), so the real `ChangeDetectorRef` —
        // only ever resolvable from a component's own view injector — isn't
        // available. Provide a stub so this test keeps proving what it's
        // meant to prove (every *service* dependency resolves via the
        // component's own declared `imports`), rather than failing on an
        // unrelated view-layer token.
        { provide: ChangeDetectorRef, useValue: { markForCheck: vi.fn() } },
      ],
    });
  });

  it('constructs from its own declared imports, the site that threw NG0201', () => {
    expect(() =>
      TestBed.runInInjectionContext(() => new EnvDbPageComponent()),
    ).not.toThrow();
  });

  it('resolves ProjectService, which is provided by a module and never `providedIn: root`', () => {
    expect(TestBed.inject(ProjectService, null)).toBeTruthy();
  });
});

describe('EnvDbPage catalog read lifecycle', () => {
  let fixture: ComponentFixture<EnvDbPageComponent>;
  let full: Subject<IProjectFull>;
  let catalog: Subject<ICatalogTables>;
  let params: Subject<ReturnType<typeof convertToParamMap>>;
  let getCatalogTables: ReturnType<typeof vi.fn>;
  const routeParams = {
    storeId: 'localhost:8989',
    projectId: 'demo',
    environmentId: 'local',
    dbCatalogId: 'registered',
  };

  beforeEach(async () => {
    full = new Subject();
    catalog = new Subject();
    params = new Subject();
    getCatalogTables = vi.fn(() => catalog);
    await TestBed.configureTestingModule({
      imports: [EnvDbPageComponent],
      providers: [
        provideZonelessChangeDetection(),
        { provide: ErrorLogger, useValue: { logError: vi.fn() } },
        { provide: ProjectService, useValue: { getFull: vi.fn(() => full) } },
        { provide: EnvironmentService, useValue: { getCatalogTables } },
        { provide: DatatugNavService, useValue: { goTable: vi.fn() } },
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: params,
            queryParamMap: of(convertToParamMap({})),
            snapshot: {
              params: routeParams,
              paramMap: convertToParamMap(routeParams),
            },
          },
        },
      ],
    })
      .overrideComponent(EnvDbPageComponent, {
        set: {
          imports: [
            LinkProblemComponent,
            FormsModule,
            IonInput,
            IonSegment,
            IonSegmentButton,
            IonButton,
          ],
          providers: [],
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
        },
      })
      .compileComponents();
    fixture = TestBed.createComponent(EnvDbPageComponent);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    params.next(convertToParamMap(routeParams));
    await fixture.whenStable();
  });

  it('renders deferred unscanned/error feedback without a fake empty catalog and retries deliberately', async () => {
    const component = fixture.componentInstance;
    catalog.error(new Error('dbModel is empty'));
    await fixture.whenStable();
    expect(
      fixture.nativeElement.querySelector('[role="alert"]').textContent,
    ).toContain('needs a scan');
    expect(component.loading()).toBe(false);
    expect(component.envDb).toBeUndefined();
    const hiddenCard = fixture.nativeElement.querySelector('ion-card[hidden]');
    expect(hiddenCard).not.toBeNull();
    // Ionic's author display:block rule overrides the user-agent [hidden] rule.
    // Consume the real component's scoped style against that vendor rule.
    const ionicDisplay = document.createElement('style');
    ionicDisplay.textContent = 'ion-card { display: block; }';
    document.head.appendChild(ionicDisplay);
    try {
      expect(hiddenCard.isConnected).toBe(true);
      expect(getComputedStyle(hiddenCard).display).toBe('none');
    } finally {
      ionicDisplay.remove();
    }
    catalog = new Subject();
    fixture.nativeElement.querySelector('ion-button').click();
    await fixture.whenStable();
    expect(component.loading()).toBe(true);
    expect(getCatalogTables).toHaveBeenCalledTimes(2);
    // The production grid must measure after Angular has removed hidden, including on Retry.
    const page = component as unknown as { onDataChanged(): void };
    const applyData = page.onDataChanged.bind(page);
    const applied = vi.spyOn(page, 'onDataChanged').mockImplementation(() => {
      expect(
        fixture.nativeElement.querySelector('ion-card[hidden]'),
      ).toBeNull();
      applyData();
    });
    // An admitted empty catalog is a successful result, distinct from a failed read.
    catalog.next({ tables: [], views: [] });
    await fixture.whenStable();
    expect(component.envDb?.tables).toEqual([]);
    expect(applied).toHaveBeenCalledOnce();
    expect(component.loading()).toBe(false);
    expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();
  });

  it('renders catalog failures and cancels pending catalog reads on scope change and destroy', async () => {
    const component = fixture.componentInstance;
    expect(catalog.observed).toBe(true);
    const previous = catalog;
    catalog = new Subject();
    params.next(convertToParamMap({ ...routeParams, dbCatalogId: 'other' }));
    expect(previous.observed).toBe(false);
    previous.next({ tables: [], views: [] });
    expect(component.envDb).toBeUndefined();
    catalog.error(new Error('catalog unavailable'));
    await fixture.whenStable();
    expect(component.loading()).toBe(false);
    expect(
      fixture.nativeElement.querySelector('[role="alert"]').textContent,
    ).toContain('check your connection');
    catalog = new Subject();
    component.retry();
    expect(catalog.observed).toBe(true);
    fixture.destroy();
    expect(catalog.observed).toBe(false);
    expect(params.observed).toBe(false);
  });
  it('preserves the GitHub environment-summary prerequisite and reader', async () => {
    const envService = TestBed.inject(EnvironmentService);
    const getEnvSummary = vi.fn(() => of({ id: 'local' }));
    Object.assign(envService, { getEnvSummary });
    params.next(
      convertToParamMap({
        ...routeParams,
        storeId: 'github.com',
        projectId: 'owner/repo',
      }),
    );
    expect(getEnvSummary).toHaveBeenCalledWith(
      { storeId: 'github.com', projectId: 'owner/repo' },
      'local',
    );
    expect(getCatalogTables).toHaveBeenLastCalledWith(
      { storeId: 'github.com', projectId: 'owner/repo' },
      'local',
      'registered',
    );
    expect(TestBed.inject(ProjectService).getFull).not.toHaveBeenCalled();
  });

  it('preserves the existing full-project prerequisite for non-agent stores', () => {
    const before = getCatalogTables.mock.calls.length;
    params.next(convertToParamMap({ ...routeParams, storeId: 'firestore' }));
    expect(TestBed.inject(ProjectService).getFull).toHaveBeenCalledWith({
      storeId: 'firestore',
      projectId: 'demo',
    });
    expect(getCatalogTables).toHaveBeenCalledTimes(before);
    full.next({ id: 'demo', title: 'Demo', access: 'private', dbServers: [] });
    expect(getCatalogTables).toHaveBeenCalledTimes(before + 1);
  });

  it('refuses every qualified agent scope before any default catalog request', () => {
    const page = fixture.componentInstance as unknown as {
      loadProjectCatalog(ref: IProjectRef, env: string, catalog: string): void;
    };
    const unqualified = { storeId: 'localhost:8989', projectId: 'demo' };
    const qualifiers: Partial<IProjectRef>[] = [
      { branch: 'feature' },
      { projectApi: 'local' },
      { spaceID: 'space' },
      { projectApi: 'local', branch: 'feature' },
      { branch: '' },
    ];
    // Admission itself must reject even malformed refs that route validation
    // normally filters, without dropping them to the default source.
    getCatalogTables.mockClear();
    for (const qualifier of qualifiers) {
      page.loadProjectCatalog(
        { ...unqualified, ...qualifier },
        'local',
        'registered',
      );
      expect(getCatalogTables).not.toHaveBeenCalled();
      expect(TestBed.inject(ProjectService).getFull).not.toHaveBeenCalled();
      expect(fixture.componentInstance.envDb).toBeUndefined();
      expect(fixture.componentInstance.loading()).toBe(false);
      expect(fixture.componentInstance.loadError()).toContain(
        'connection or branch',
      );
    }
    page.loadProjectCatalog(unqualified, 'local', 'registered');
    expect(getCatalogTables).toHaveBeenCalledTimes(1);
    expect(getCatalogTables).toHaveBeenCalledWith(
      unqualified,
      'local',
      'registered',
    );
  });

  it('preserves a common local project branch from route tracking as a refusal', async () => {
    const route = TestBed.inject(ActivatedRoute);
    const query = new Subject<ReturnType<typeof convertToParamMap>>();
    // Recreate the page against route query qualifiers so this is not only
    // a direct private-method admission test.
    fixture.destroy();
    Object.assign(route, { queryParamMap: query });
    getCatalogTables.mockClear();
    fixture = TestBed.createComponent(EnvDbPageComponent);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    query.next(convertToParamMap({ projectApi: 'local', branch: 'feature' }));
    params.next(convertToParamMap(routeParams));
    await fixture.whenStable();
    expect(fixture.componentInstance.project?.ref).toEqual({
      storeId: 'localhost:8989',
      projectId: 'demo',
      projectApi: 'local',
      branch: 'feature',
    });
    expect(getCatalogTables).not.toHaveBeenCalled();
    expect(TestBed.inject(ProjectService).getFull).not.toHaveBeenCalled();
    expect(fixture.componentInstance.envDb).toBeUndefined();
    expect(fixture.nativeElement.textContent).toContain('connection or branch');
  });

  it('loads only the selected agent catalog while owning project state never resolves', async () => {
    expect(TestBed.inject(ProjectService).getFull).not.toHaveBeenCalled();
    expect(getCatalogTables).toHaveBeenCalledWith(
      { storeId: 'localhost:8989', projectId: 'demo' },
      'local',
      'registered',
    );
    catalog.next({
      tables: [{ schema: 'main', name: 'A', dbType: 'BASE TABLE' }],
      views: [],
    });
    await fixture.whenStable();
    expect(
      fixture.componentInstance.envDb?.tables.map((table) => table.name),
    ).toEqual(['A']);
    expect(fixture.componentInstance.selectedEnvironmentId()).toBe('local');
    expect(
      fixture.componentInstance
        .graphStorage()
        ?.tableHref?.('main', 'A', 'table'),
    ).toContain('/env/local/db/registered/table/A');
    expect(TestBed.inject(ProjectService).getFull).not.toHaveBeenCalled();
  });

  it('keeps the selected catalog 403 denied and clears previously admitted rows', async () => {
    catalog.next({
      tables: [{ schema: 'main', name: 'A', dbType: 'BASE TABLE' }],
      views: [],
    });
    await fixture.whenStable();
    catalog.error(
      new HttpErrorResponse({
        status: 403,
        error: { error: { message: 'PRIVATE-UPSTREAM' } },
      }),
    );
    await fixture.whenStable();
    const component = fixture.componentInstance;
    expect(component.catalogProblem()).toBe('access-denied');
    expect(component.envDb).toBeUndefined();
    expect(component.graphStorage()).toBeUndefined();
    expect(component.allRows).toEqual({});
    expect(component.filteredRows).toEqual({});
    expect(fixture.nativeElement.textContent).toContain(
      'You do not have permission to read this view.',
    );
    expect(fixture.nativeElement.textContent).not.toContain('PRIVATE-UPSTREAM');
    expect(fixture.nativeElement.textContent).not.toContain('needs a scan');
    expect(TestBed.inject(ErrorLogger).logError).not.toHaveBeenCalled();
    expect(getCatalogTables).toHaveBeenCalledTimes(1);
    expect(TestBed.inject(ProjectService).getFull).not.toHaveBeenCalled();
  });

  it('keeps catalog scan guidance for a not-found response without inventing a table ref', async () => {
    catalog.error(
      new HttpErrorResponse({
        status: 404,
        error: { error: { field: 'source', message: 'PRIVATE-UPSTREAM' } },
      }),
    );
    await fixture.whenStable();
    expect(fixture.componentInstance.catalogProblem()).toBeUndefined();
    expect(fixture.nativeElement.textContent).toContain('needs a scan');
    expect(fixture.nativeElement.textContent).not.toContain('PRIVATE-UPSTREAM');
    expect(TestBed.inject(ErrorLogger).logError).not.toHaveBeenCalled();
  });

  it('keeps the route environment when opening an allowed table row', async () => {
    // Happy DOM has no layout engine. Supply only layout dimensions while retaining
    // the real Tabulator, tableBuilt event, rendered row and native click path.
    const dimensions = (
      ['offsetWidth', 'clientWidth', 'offsetHeight', 'clientHeight'] as const
    ).map((name) =>
      vi
        .spyOn(HTMLElement.prototype, name, 'get')
        .mockReturnValue(name.endsWith('Width') ? 800 : 400),
    );
    try {
      catalog.next({
        tables: [{ schema: 'main', name: 'A', dbType: 'BASE TABLE' }],
        views: [],
      });
      await fixture.whenStable();
      const state = fixture.componentInstance as unknown as {
        tabulator: import('tabulator-tables').Tabulator;
        tabulatorBuilt: boolean;
      };
      if (!state.tabulatorBuilt)
        await new Promise<void>((resolve) =>
          state.tabulator.on('tableBuilt', resolve),
        );
      await vi.waitFor(() =>
        expect(
          fixture.nativeElement.querySelector(
            '.tabulator-row:not(.tabulator-group)',
          ),
        ).not.toBeNull(),
      );
      fixture.nativeElement
        .querySelector('.tabulator-row:not(.tabulator-group)')
        .dispatchEvent(new MouseEvent('click', { bubbles: true }));
      expect(TestBed.inject(DatatugNavService).goTable).toHaveBeenCalledWith(
        expect.objectContaining({
          project: expect.objectContaining({
            ref: { storeId: 'localhost:8989', projectId: 'demo' },
          }),
          env: 'local',
          db: 'registered',
          schema: 'main',
          name: 'A',
        }),
      );
    } finally {
      dimensions.forEach((spy) => spy.mockRestore());
    }
  });

  it('keeps a rapid admitted-then-denied catalog empty through actual grid initialization', async () => {
    catalog.next({
      tables: [{ schema: 'main', name: 'A', dbType: 'BASE TABLE' }],
      views: [],
    });
    await fixture.whenStable();
    const state = fixture.componentInstance as unknown as {
      tabulator: import('tabulator-tables').Tabulator;
      tabulatorBuilt: boolean;
    };
    expect(state.tabulatorBuilt).toBe(false);
    const table = state.tabulator;
    const built = new Promise<void>((resolve) =>
      table.on('tableBuilt', resolve),
    );
    const setData = vi.spyOn(table, 'setData');
    catalog.error(new HttpErrorResponse({ status: 403 }));
    expect(setData).not.toHaveBeenCalled();
    await built;
    await fixture.whenStable();
    expect(table.getData()).toEqual([]);
    expect(setData).toHaveBeenLastCalledWith([]);
    expect(fixture.componentInstance.envDb).toBeUndefined();
    expect(fixture.componentInstance.catalogProblem()).toBe('access-denied');
    expect(
      fixture.nativeElement.querySelector(
        '.tabulator-row:not(.tabulator-group)',
      ),
    ).toBeNull();
  });

  it('safely destroys its owned grid after an early component teardown', async () => {
    catalog.next({
      tables: [{ schema: 'main', name: 'A', dbType: 'BASE TABLE' }],
      views: [],
    });
    await fixture.whenStable();
    const state = fixture.componentInstance as unknown as {
      tabulator: import('tabulator-tables').Tabulator | undefined;
      tabulatorBuilt: boolean;
    };
    expect(state.tabulatorBuilt).toBe(false);
    const table = state.tabulator;
    if (!table) throw new Error('Expected pending owned grid');
    const destroyed = new Promise<void>((resolve) =>
      table.on('tableDestroyed', resolve),
    );
    const destroy = vi.spyOn(table, 'destroy');
    fixture.destroy();
    expect(destroy).not.toHaveBeenCalled();
    await destroyed;
    expect(destroy).toHaveBeenCalledOnce();
    expect(state.tabulator).toBeUndefined();
    expect(params.observed).toBe(false);
  });

  it('keeps sanitized non-agent HTTP catalog failure logging', async () => {
    params.next(convertToParamMap({ ...routeParams, storeId: 'firestore' }));
    expect(full.observed).toBe(true);
    full.next({ id: 'demo', title: 'Demo', access: 'private', dbServers: [] });
    catalog.error(
      new HttpErrorResponse({ status: 500, error: 'PRIVATE-NON-AGENT' }),
    );
    await fixture.whenStable();
    expect(TestBed.inject(ErrorLogger).logError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Catalog read failed (read-failed)' }),
      'Failed to load catalog tables',
    );
    expect(fixture.nativeElement.textContent).toContain('needs a scan');
    expect(fixture.nativeElement.textContent).not.toContain(
      'PRIVATE-NON-AGENT',
    );
  });

  it('renders a non-agent getFull prerequisite failure without dispatching catalog fallback', async () => {
    const previousCalls = getCatalogTables.mock.calls.length;
    params.next(convertToParamMap({ ...routeParams, storeId: 'firestore' }));
    expect(full.observed).toBe(true);
    full.error(
      new HttpErrorResponse({ status: 500, error: 'PRIVATE-PREREQUISITE' }),
    );
    await fixture.whenStable();
    expect(getCatalogTables).toHaveBeenCalledTimes(previousCalls);
    expect(fixture.componentInstance.envDb).toBeUndefined();
    expect(fixture.nativeElement.textContent).toContain('needs a scan');
    expect(fixture.nativeElement.textContent).not.toContain(
      'PRIVATE-PREREQUISITE',
    );
    expect(TestBed.inject(ErrorLogger).logError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Catalog read failed (read-failed)' }),
      'Failed to load catalog tables',
    );
  });

  it('cancels a genuinely pending non-agent prerequisite on destroy', () => {
    const previousCalls = getCatalogTables.mock.calls.length;
    params.next(convertToParamMap({ ...routeParams, storeId: 'firestore' }));
    expect(full.observed).toBe(true);
    expect(getCatalogTables).toHaveBeenCalledTimes(previousCalls);
    fixture.destroy();
    expect(full.observed).toBe(false);
    expect(params.observed).toBe(false);
    full.next({ id: 'demo', title: 'Demo', access: 'private', dbServers: [] });
    expect(getCatalogTables).toHaveBeenCalledTimes(previousCalls);
  });

  it.each([
    [401, 'link-expired'],
    [0, 'agent-unreachable'],
  ] as const)(
    'renders agent catalog status %s as %s without fallback or raw logging',
    async (status, problem) => {
      catalog.error(
        new HttpErrorResponse({ status, error: 'PRIVATE-AGENT-ERROR' }),
      );
      await fixture.whenStable();
      expect(fixture.componentInstance.catalogProblem()).toBe(problem);
      expect(
        fixture.nativeElement
          .querySelector('[data-testid="link-problem"]')
          ?.getAttribute('data-problem'),
      ).toBe(problem);
      expect(fixture.componentInstance.envDb).toBeUndefined();
      expect(fixture.nativeElement.textContent).not.toContain(
        'PRIVATE-AGENT-ERROR',
      );
      expect(TestBed.inject(ErrorLogger).logError).not.toHaveBeenCalled();
      expect(TestBed.inject(ProjectService).getFull).not.toHaveBeenCalled();
      expect(getCatalogTables).toHaveBeenCalledTimes(1);
    },
  );
});
