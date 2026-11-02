import { HttpErrorResponse } from '@angular/common/http';
import {
  ProjectLifecycleService,
  ProjectLifecycleResult,
} from '../../../project/lifecycle/project-lifecycle.service';
import { OvdbConfirmService } from '../../../ovdb/ovdb-confirm.service';
import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ModalController, NavController } from '@ionic/angular';
import { SneatApiNotAuthenticatedError } from '@sneat/api';
import { ErrorLogger, STORE_ID_GITHUB_COM } from '@sneat/core';
import { map, of, Subject, throwError } from 'rxjs';
import { GithubProjectReaderService } from '../../../services/repo/github/github-project-reader.service';

import { provideRouter } from '@angular/router';
import { ListCardComponent } from '../../../components/list-card/list-card.component';
import { SelectableChipsComponent } from '../../../components/selectable-chips/selectable-chips.component';
import { ServersPageComponent } from './servers-page.component';
import { ProjectDatabaseSourcesComponent } from './project-database-sources.component';
import { ProjectContextService } from '../../../services/project/project-context.service';
import { ProjectService } from '../../../services/project/project.service';
import { ProjectQueryApiService } from '../../../services/project/project-query-api.service';
import { DbServerService } from '../../../services/unsorted/db-server.service';
import { EnvironmentService } from '../../../services/unsorted/environment.service';
import { IProjectRef } from '../../../core/project-context';
import { IEnvironmentFull } from '../../../models/definition/environments';
import { IProjDbServerSummary } from '../../../models/definition/apis/database';
import { provideMockErrorLogger } from '../../../testing/error-logger.spec-helper';

// Every describe block below provides these two — `EnvironmentService` and
// `ProjectService` — because the constructor unconditionally calls
// `inject()` for both (loadEnvironments() alongside loadDbServers(), S153),
// regardless of whether an individual test cares about the environment
// list. Their return values are irrelevant to blocks that don't; only the
// dedicated "numbers add up" describe block below overrides them.
const noopEnvironmentServiceProvider = {
  provide: EnvironmentService,
  useValue: { listEnvironments: vi.fn(() => of([])) },
};
const noopProjectServiceProvider = {
  provide: ProjectService,
  useValue: {
    getFull: vi.fn(() => of({})),
    watchProjectSummary: vi.fn(() => of({ databases: [] })),
  },
};
const noopProjectQueryApiProvider = {
  provide: ProjectQueryApiService,
  useValue: { connectionCatalog: vi.fn(() => of({ connections: [] })) },
};

describe('ServersPage', () => {
  let component: ServersPageComponent;
  let fixture: ComponentFixture<ServersPageComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ServersPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        {
          provide: ProjectContextService,
          useValue: {
            current$: of(undefined),
            current: undefined,
            setCurrent: vi.fn(),
          },
        },
        provideMockErrorLogger(),
        {
          provide: OvdbConfirmService,
          useValue: { confirm: vi.fn(async () => true) },
        },
        { provide: ModalController, useValue: { create: vi.fn() } },
        {
          provide: NavController,
          useValue: { navigateForward: vi.fn(() => Promise.resolve(true)) },
        },
        {
          provide: DbServerService,
          useValue: { listActiveDbServers: vi.fn(), deleteDbServer: vi.fn() },
        },
        noopEnvironmentServiceProvider,
        noopProjectServiceProvider,
        noopProjectQueryApiProvider,
      ],
    })
      .overrideComponent(ServersPageComponent, {
        set: {
          imports: [],
          template: '',
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          providers: [],
        },
      })
      .compileComponents();

    fixture = TestBed.createComponent(ServersPageComponent);
    component = fixture.componentInstance;
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});

describe('ServersPage signed-out public GitHub declarations', () => {
  const conn = (id: string, dataset: string, storage: string) => ({
    id,
    dataset,
    storage,
    readiness: 'public-api',
    environments: ['dev'],
  });

  async function render(options: {
    storeId?: string;
    apiError: unknown;
    files: Record<string, string>;
    summaries?: Record<string, unknown>;
  }) {
    const connectionCatalog = vi.fn(() => throwError(() => options.apiError));
    const listDirectory = vi.fn(() =>
      of(
        [...Object.keys(options.files), 'connections/notes.md'].map((path) => ({
          name: path.split('/').pop() as string,
          path: `x/${path}`,
          type: 'file' as const,
        })),
      ),
    );
    await TestBed.configureTestingModule({
      imports: [ServersPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        {
          provide: ProjectContextService,
          useValue: {
            current$: of({
              storeId: options.storeId ?? STORE_ID_GITHUB_COM,
              projectId: 'datatug-demo-project@datatug@demo-project-1',
            }),
          },
        },
        provideMockErrorLogger(),
        {
          provide: OvdbConfirmService,
          useValue: { confirm: vi.fn(async () => true) },
        },
        { provide: ModalController, useValue: { create: vi.fn() } },
        { provide: NavController, useValue: { navigateForward: vi.fn() } },
        {
          provide: DbServerService,
          useValue: {
            listActiveDbServers: vi.fn(() => of([])),
            listActiveServerInventory: vi.fn(() =>
              of({ rows: [], headers: [] }),
            ),
            deleteDbServer: vi.fn(),
          },
        },
        {
          provide: EnvironmentService,
          useValue: {
            listEnvironments: vi.fn(() => of([{ id: 'dev' }, { id: 'QA' }])),
          },
        },
        noopProjectServiceProvider,
        { provide: ProjectQueryApiService, useValue: { connectionCatalog } },
        {
          provide: GithubProjectReaderService,
          useValue: {
            listDirectory,
            getRawText: vi.fn((_project: string, path: string) =>
              of(options.files[path]),
            ),
            getEnvironmentSummary: vi.fn((_project: string, id: string) =>
              options.summaries?.[id]
                ? of(options.summaries[id])
                : throwError(() => new Error(`no ${id}.env.json`)),
            ),
          },
        },
      ],
    })
      .overrideComponent(ServersPageComponent, {
        set: {
          imports: [ProjectDatabaseSourcesComponent],
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          providers: [],
        },
      })
      .compileComponents();
    const fixture = TestBed.createComponent(ServersPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const html = fixture.nativeElement.innerHTML as string;
    return {
      html,
      listDirectory,
      row: (dataset: string) =>
        fixture.nativeElement.querySelector(
          `[data-testid="database-database:${dataset}"]`,
        )?.innerHTML as string | undefined,
    };
  }

  it.each([
    ['answers 401', { status: 401 }],
    ['answers 403', { status: 403 }],
    ['answers 404', { status: 404 }],
    ['refuses a signed-out visitor', SneatApiNotAuthenticatedError],
  ])(
    'lists Northwind from connections/*.json when the catalogue API %s',
    async (_, apiError) => {
      const view = await render({
        apiError,
        files: {
          'connections/demo-db.json': JSON.stringify({
            connections: [
              conn('northwind-sqlite', 'northwind', 'sqlite'),
              conn('northwind-postgresql', 'northwind', 'postgresql'),
            ],
          }),
          'connections/shipping.json': JSON.stringify({ connections: [] }),
        },
      });
      expect(view.row('northwind')).toContain('northwind-sqlite');
      expect(view.row('northwind')).toContain('northwind-postgresql');
      expect(view.html).not.toContain('could not be loaded');
    },
  );

  it("lists a public GitHub project's registered catalogs from its environment files", async () => {
    const view = await render({
      apiError: SneatApiNotAuthenticatedError,
      files: {},
      summaries: {
        dev: {
          id: 'dev',
          title: 'dev',
          editionConnections: ['private'],
          dbServers: [
            {
              id: 'sqlite3:chinook',
              driver: 'sqlite3',
              host: '',
              path: 'chinook.sqlite',
              catalogs: ['chinook'],
            },
          ],
        },
      },
    });
    expect(view.row('chinook')).toContain('Registered catalog');
    expect(view.row('chinook')).toContain('chinook (dev)');
    expect(view.row('chinook')).toContain('sqlite3');
    expect(view.html).not.toContain('private');
    expect(view.html).not.toContain('Environments could not be loaded');
  });

  it.each([
    [
      '409 github_not_connected',
      { status: 409, error: { error: { code: 'github_not_connected' } } },
    ],
    [
      '409 reauthorization_required',
      { status: 409, error: { error: { code: 'reauthorization_required' } } },
    ],
    ['503 unavailable', { status: 503 }],
    ['500', { status: 500 }],
    ['a network failure', new Error('boom')],
  ])(
    'still lists Northwind from the repository for a signed-in visitor when the catalogue API fails with %s',
    async (_, apiError) => {
      const view = await render({
        apiError,
        files: {
          'connections/demo-db.json': JSON.stringify({
            connections: [conn('northwind-sqlite', 'northwind', 'sqlite')],
          }),
        },
      });
      expect(view.row('northwind')).toContain('northwind-sqlite');
      expect(view.html).not.toContain('could not be loaded');
    },
  );

  it.each([{ status: 500 }, { status: 0 }, new Error('boom')])(
    'keeps the error banner when the API fails with %o and the repository has no connections',
    async (apiError) => {
      const view = await render({ apiError, files: {} });
      expect(view.row('northwind')).toBeUndefined();
      expect(view.html).toContain(
        'Database connection declarations could not be loaded.',
      );
    },
  );

  it('never falls back for a non-GitHub store', async () => {
    const view = await render({
      storeId: 'http://agent',
      apiError: { status: 401 },
      files: {},
    });
    expect(view.listDirectory).not.toHaveBeenCalled();
    expect(view.html).toContain(
      'Database connection declarations could not be loaded.',
    );
  });

  it('dedupes connections by id (first sorted file wins) and skips a malformed file', async () => {
    const view = await render({
      apiError: { status: 401 },
      files: {
        'connections/a.json': JSON.stringify({
          connections: [conn('northwind-sqlite', 'northwind', 'sqlite')],
        }),
        'connections/b.json': '{ not json',
        'connections/c.json': JSON.stringify({
          connections: [
            conn('northwind-sqlite', 'pubs', 'sqlite'),
            conn('pubs-sqlite', 'pubs', 'sqlite'),
          ],
        }),
      },
    });
    const northwind = view.row('northwind') ?? '';
    expect(northwind.match(/data-instance-key/g)).toHaveLength(1);
    expect(view.row('pubs')).toContain('pubs-sqlite');
    expect(view.row('pubs')?.match(/data-instance-key/g)).toHaveLength(1);
    expect(view.html).not.toContain('could not be loaded');
  });

  it('shows an empty project, not an error, when the connections folder has no files', async () => {
    const view = await render({ apiError: { status: 401 }, files: {} });
    expect(view.html).not.toContain('could not be loaded');
    expect(view.row('northwind')).toBeUndefined();
  });
});

describe('ServersPage source discovery lifecycle', () => {
  let fixture: ComponentFixture<ServersPageComponent>;
  let current$: Subject<IProjectRef | undefined>;
  let serversByRequest: Subject<IProjDbServerSummary[]>[];
  let environmentsByRequest: Subject<IEnvironmentFull[]>[];
  let catalogsByRequest: Subject<{ connections: readonly unknown[] }>[];
  let connectionCatalog: ReturnType<typeof vi.fn>;
  let logError: ReturnType<typeof vi.fn>;
  let navigateForward: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    current$ = new Subject<IProjectRef | undefined>();
    serversByRequest = [];
    environmentsByRequest = [];
    catalogsByRequest = [];
    logError = vi.fn();
    navigateForward = vi.fn(() => Promise.resolve(true));
    connectionCatalog = vi.fn(() => {
      const result = new Subject<{ connections: readonly unknown[] }>();
      catalogsByRequest.push(result);
      return result;
    });

    await TestBed.configureTestingModule({
      imports: [ServersPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        {
          provide: ProjectContextService,
          useValue: { current$: current$, current: undefined },
        },
        {
          provide: ErrorLogger,
          useValue: { logError, logErrorHandler: vi.fn() },
        },
        { provide: ModalController, useValue: { create: vi.fn() } },
        { provide: NavController, useValue: { navigateForward } },
        {
          provide: DbServerService,
          useValue: {
            listActiveDeclaredServerHeaders: vi.fn(() => of([])),
            listActiveDbServers: vi.fn(() => {
              const result = new Subject<IProjDbServerSummary[]>();
              serversByRequest.push(result);
              return result;
            }),
            deleteDbServer: vi.fn(),
          },
        },
        {
          provide: ProjectService,
          useValue: {
            watchProjectSummary: vi.fn(() => of({ databases: [] })),
            getFull: vi.fn(() => {
              const result = new Subject<IEnvironmentFull[]>();
              environmentsByRequest.push(result);
              return result.pipe(map((environments) => ({ environments })));
            }),
          },
        },
        noopEnvironmentServiceProvider,
        {
          provide: ProjectQueryApiService,
          useValue: { connectionCatalog },
        },
      ],
    })
      .overrideComponent(ServersPageComponent, {
        set: {
          imports: [ProjectDatabaseSourcesComponent],
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          providers: [],
        },
      })
      .compileComponents();
    fixture = TestBed.createComponent(ServersPageComponent);
    fixture.detectChanges();
  });

  it('renders connection declarations when optional project metadata is unavailable', async () => {
    vi.mocked(
      TestBed.inject(ProjectService).watchProjectSummary,
    ).mockReturnValue(of(undefined));
    current$.next({ storeId: 'http://agent', projectId: 'p' });
    serversByRequest[0].next([]);
    environmentsByRequest[0].next([]);
    catalogsByRequest[0].next({
      connections: [{ id: 'music', dataset: 'music', storage: 'postgresql' }],
    });
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('music');
    expect(fixture.nativeElement.textContent).not.toContain(
      'Loading database sources',
    );
  });

  it.each([true, false])(
    'links an actual OVDB database entry to its project browser with matching catalog: %s',
    async (hasCatalog) => {
      const service = TestBed.inject(ProjectService);
      vi.mocked(service.watchProjectSummary).mockReturnValue(
        of({
          id: 'p',
          title: 'Project',
          access: 'public',
          databases: [
            {
              id: 'music',
              connectionId: 'music-postgresql',
              ovdb: {
                baseUrl: 'https://public.example',
                databaseId: 'music-postgresql',
              },
            },
          ],
        }),
      );
      current$.next({ storeId: 'http://agent', projectId: 'p' });
      serversByRequest[0].next([]);
      environmentsByRequest[0].next([]);
      catalogsByRequest[0].next({
        connections: hasCatalog
          ? [
              {
                id: 'music-postgresql',
                dataset: 'music',
                storage: 'postgresql',
                environments: [],
              },
            ]
          : [],
      });
      await fixture.whenStable();
      fixture.nativeElement
        .querySelector(
          '[data-testid="database-database:music"] .instance-action',
        )
        .click();
      expect(navigateForward).toHaveBeenCalledWith(
        '/store/http-agent/project/p/database/music',
      );
    },
  );

  it('shows six datasets while keeping their 18 declared formats and access requirements distinct', async () => {
    current$.next({
      storeId: 'http://agent',
      projectId: 'demo',
      projectApi: 'local',
      branch: 'main',
    });
    serversByRequest[0].next([]);
    environmentsByRequest[0].next([
      { id: 'dev', title: 'DEV' },
      { id: 'QA', title: 'QA' },
      { id: 'UAT', title: 'UAT' },
    ]);
    const datasets = [
      'chinook',
      'northwind',
      'pubs',
      'sakila',
      'adventureworks',
      'employees',
    ];
    catalogsByRequest[0].next({
      connections: datasets.flatMap((dataset) => [
        {
          id: `${dataset}-sqlite`,
          dataset,
          storage: 'sqlite',
          readiness: 'public-api',
          query: 'ovdb-read',
          environments: ['dev'],
          source: `https://demodb.dev/${dataset}`,
        },
        {
          id: `${dataset}-postgresql`,
          dataset,
          storage: 'postgresql',
          readiness: 'public-api',
          query: 'ovdb-read',
          environments: ['QA', 'UAT'],
          source: `https://cloud.openvaultdb.com/${dataset}`,
        },
        {
          id: `${dataset}-ingitdb`,
          dataset,
          storage: 'ingitdb',
          readiness: 'hosted-repository',
          query: 'local-checkout-required',
          environments: ['dev'],
          source: `https://github.com/demo-db/${dataset}`,
        },
      ]),
    });
    await fixture.whenStable();

    expect(
      fixture.nativeElement.querySelectorAll(
        '[data-testid^="database-database:"]',
      ),
    ).toHaveLength(6);
    expect(
      fixture.nativeElement.querySelectorAll(
        '[data-testid^="database-database:"] .database-instance-separated',
      ),
    ).toHaveLength(12);
    expect(
      [
        ...fixture.nativeElement.querySelectorAll(
          '[data-testid^="database-database:"]',
        ),
      ].every(
        (item) =>
          item.getAttribute('lines') === 'full' ||
          (item as unknown as { lines: string }).lines === 'full',
      ),
    ).toBe(true);
    const text = fixture.nativeElement.textContent;
    expect(text).toContain('SQLite');
    expect(text).toContain('PostgreSQL');
    expect(text).toContain('Public API declared');
    expect(text).toContain('inGitDB');
    expect(text).toContain(
      'Hosted repository declared · local checkout required',
    );
    expect(text).not.toContain('connected');
  });

  it('normalizes ordinary registered catalogs, declared connections, and network inventory without granting declarations a browse action', async () => {
    current$.next({ storeId: 'http://agent', projectId: 'ordinary' });
    serversByRequest[0].next([
      {
        dbServer: { driver: 'postgres', host: 'db.internal', port: 5432 },
        databasesCount: 1,
      },
    ]);
    environmentsByRequest[0].next([
      {
        id: 'production',
        title: 'Production',
        dbServers: [
          {
            id: 'postgres',
            driver: 'postgres',
            host: 'db.internal',
            port: 5432,
            catalogs: ['accounting'],
          },
        ],
      },
    ]);
    catalogsByRequest[0].next({
      connections: [
        {
          id: 'warehouse-mysql',
          dataset: 'warehouse',
          storage: 'mysql',
          environments: ['production'],
          source: 'https://data.example/warehouse',
        },
      ],
    });
    await fixture.whenStable();

    const text = fixture.nativeElement.textContent;
    expect(text).toContain('accounting');
    expect(text).toContain('warehouse-mysql');
    expect(text).toContain('db.internal:5432');
    expect(text).toContain('Total: 2 databases · 3 source instances');
    expect(
      [...fixture.nativeElement.querySelectorAll('ion-badge')].map((badge) =>
        badge.textContent?.trim(),
      ),
    ).toEqual(['2']);
    expect(
      fixture.nativeElement.querySelectorAll('.instance-action:not([target])'),
    ).toHaveLength(2);

    fixture.nativeElement
      .querySelector(
        '[data-testid="database-database:accounting"] .instance-action',
      )
      .click();
    expect(navigateForward).toHaveBeenCalledWith(
      '/store/http-agent/project/ordinary/env/production/db/accounting',
    );

    // The text filter matches a server by driver and by host:port (the removed server-only filter did).
    const page = fixture.componentInstance as unknown as {
      filterText: { set(value: string): void };
    };
    const rows = () =>
      fixture.nativeElement.querySelectorAll('[data-testid^="database-"]')
        .length;
    for (const [text, expected] of [
      ['postgres', 2],
      ['db.internal:5432', 2],
      ['db.internal', 2],
      ['mysql', 1],
      ['nomatch', 0],
    ] as const) {
      page.filterText.set(text);
      fixture.detectChanges();
      expect(rows(), text).toBe(expected);
    }
    // The footer counts do not follow the filter (one basis with the card count).
    expect(fixture.nativeElement.textContent).toContain(
      'Total: 2 databases · 3 source instances',
    );
  });

  it('shows a configured-project empty state after all independent reads succeed empty', async () => {
    current$.next({ storeId: 'http://agent', projectId: 'empty' });
    serversByRequest[0].next([]);
    environmentsByRequest[0].next([]);
    catalogsByRequest[0].next({ connections: [] });
    await fixture.whenStable();

    expect(fixture.nativeElement.textContent).toContain(
      'No databases are configured in this project.',
    );
  });

  it.each(['servers', 'environments', 'declarations'] as const)(
    'does not claim the project is empty when only %s has resolved empty',
    async (resolvedSource) => {
      current$.next({ storeId: 'http://agent', projectId: 'pending' });
      if (resolvedSource === 'servers') serversByRequest[0].next([]);
      if (resolvedSource === 'environments') environmentsByRequest[0].next([]);
      if (resolvedSource === 'declarations')
        catalogsByRequest[0].next({ connections: [] });
      await fixture.whenStable();

      const text = fixture.nativeElement.textContent;
      expect(text).toContain('Loading database sources...');
      expect(text).not.toContain('No databases are configured');
    },
  );

  it('merges exact catalog and dataset identifiers, deduplicates full-scope instances, and preserves case and whitespace distinctions', async () => {
    current$.next({ storeId: 'http://agent', projectId: 'identities' });
    serversByRequest[0].next([]);
    environmentsByRequest[0].next([
      {
        id: 'prod',
        title: 'Production',
        dbServers: [
          {
            id: 'postgres',
            driver: 'postgres',
            host: 'db.internal',
            catalogs: ['Reporting', 'Reporting', 'reporting', ' Reporting '],
          },
        ],
      },
    ]);
    const declarations = [
      {
        id: 'reporting-api',
        dataset: 'Reporting',
        storage: 'postgresql',
        source: 'https://one.example/reporting',
        environments: ['prod'],
      },
      {
        id: 'reporting-api',
        dataset: 'Reporting',
        storage: 'postgresql',
        source: 'https://two.example/reporting',
        environments: ['prod'],
      },
      {
        id: 'reporting-api',
        dataset: 'reporting',
        storage: 'postgresql',
        source: 'https://one.example/reporting',
        environments: ['prod'],
      },
      {
        id: 'reporting-api',
        dataset: ' Reporting ',
        storage: 'postgresql',
        source: 'https://one.example/reporting',
        environments: ['prod'],
      },
    ];
    catalogsByRequest[0].next({
      connections: [declarations[0], ...declarations, declarations[0]],
    });
    await fixture.whenStable();

    expect(fixture.nativeElement.textContent).toContain(
      'Total: 3 databases · 7 source instances',
    );
    expect(
      fixture.nativeElement.querySelectorAll(
        '[data-testid="database-database:Reporting"] .database-instance',
      ),
    ).toHaveLength(3);
    const firstKeys = [
      ...fixture.nativeElement.querySelectorAll('[data-instance-key]'),
    ].map((item) => item.getAttribute('data-instance-key'));

    fixture.componentInstance['retryCatalogSources']();
    catalogsByRequest[1].next({ connections: [...declarations].reverse() });
    await fixture.whenStable();
    expect(
      [...fixture.nativeElement.querySelectorAll('[data-instance-key]')].map(
        (item) => item.getAttribute('data-instance-key'),
      ),
    ).toEqual(firstKeys);

    fixture.nativeElement
      .querySelector(
        '[data-testid="database-database:Reporting"] .instance-action',
      )
      .click();
    expect(navigateForward).toHaveBeenCalledWith(
      '/store/http-agent/project/identities/env/prod/db/Reporting',
    );
  });

  it('keys loads by the exact project ref, clears on no target, and ignores late responses', async () => {
    const first = {
      storeId: 'http://agent',
      projectId: 'demo',
      projectApi: 'local' as const,
      branch: 'one',
    };
    current$.next(first);
    environmentsByRequest[0].error(new Error('stale environment failure'));
    current$.next({ ...first, branch: 'two' });
    current$.next(undefined);

    catalogsByRequest[1].next({
      connections: [{ id: 'late', dataset: 'late', storage: 'sqlite' }],
    });
    serversByRequest[1].next([
      {
        dbServer: { driver: 'postgres', host: 'late' },
        databasesCount: 1,
      },
    ]);
    await fixture.whenStable();

    expect(connectionCatalog).toHaveBeenCalledTimes(2);
    expect(connectionCatalog.mock.calls[1][0]).toEqual({
      ...first,
      branch: 'two',
    });
    expect(fixture.nativeElement.textContent).not.toContain('late');
    expect(fixture.nativeElement.textContent).not.toContain(
      'Environments could not be loaded.',
    );
  });

  it('keeps catalog sources visible when configured-server discovery fails', async () => {
    current$.next({ storeId: 'http://agent', projectId: 'demo' });
    serversByRequest[0].error(new Error('server inventory unavailable'));
    environmentsByRequest[0].next([{ id: 'dev', title: 'DEV' }]);
    catalogsByRequest[0].next({
      connections: [
        {
          id: 'chinook-sqlite',
          dataset: 'chinook',
          storage: 'sqlite',
          readiness: 'public-api',
          environments: ['dev'],
        },
      ],
    });
    await fixture.whenStable();

    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Database servers could not be loaded.');
    expect(text).toContain('chinook');
    expect(text).toContain('SQLite');
    expect(text).toContain('Public API declared');
  });

  it('distinguishes a selected-environment mismatch from an empty catalog', async () => {
    current$.next({ storeId: 'http://agent', projectId: 'demo' });
    serversByRequest[0].next([]);
    environmentsByRequest[0].next([{ id: 'local', title: 'LOCAL' }]);
    catalogsByRequest[0].next({
      connections: [
        {
          id: 'chinook-postgresql',
          dataset: 'chinook',
          storage: 'postgresql',
          environments: ['QA', 'UAT'],
        },
      ],
    });
    await fixture.whenStable();

    const text = fixture.nativeElement.textContent;
    expect(text).toContain('No database sources match the current filters.');
    expect(text).not.toContain('No databases are configured in this project.');
  });

  it('shows only the inline catalog error and does not emit a global error', async () => {
    current$.next({ storeId: 'http://agent', projectId: 'demo' });
    serversByRequest[0].next([]);
    environmentsByRequest[0].next([{ id: 'local', title: 'LOCAL' }]);
    catalogsByRequest[0].error(new Error('catalog unavailable'));
    await fixture.whenStable();

    const text = fixture.nativeElement.textContent;
    expect(text).toContain(
      'Database connection declarations could not be loaded.',
    );
    expect(text).not.toContain('No databases are configured in this project.');
    expect(text).not.toContain('No database sources match');
    expect(logError).not.toHaveBeenCalled();
    const retry = [
      ...fixture.nativeElement.querySelectorAll('ion-button'),
    ].find((button) => button.textContent?.includes('Retry declarations'));
    expect(retry?.getAttribute('color')).toBe('light');
    expect(retry?.textContent?.trim()).toBe('Retry declarations');
  });

  it('keeps registered catalogs visible when declared connections fail', async () => {
    current$.next({ storeId: 'http://agent', projectId: 'ordinary' });
    serversByRequest[0].next([]);
    environmentsByRequest[0].next([
      {
        id: 'local',
        title: 'Local',
        dbServers: [
          {
            id: 'sqlite',
            driver: 'sqlite3',
            host: '',
            catalogs: ['inventory'],
          },
        ],
      },
    ]);
    catalogsByRequest[0].error(new Error('declarations unavailable'));
    await fixture.whenStable();

    const text = fixture.nativeElement.textContent;
    expect(text).toContain('inventory');
    expect(text).toContain('Registered catalog');
    expect(text).toContain(
      'Database connection declarations could not be loaded.',
    );
  });

  it('shows an environment-specific retry state without hiding scoped servers or catalog sources', async () => {
    current$.next({ storeId: 'http://agent', projectId: 'demo' });
    serversByRequest[0].next([
      {
        dbServer: {
          driver: 'sqlite3',
          host: '',
          path: 'data/chinook.sqlite',
        },
        databasesCount: 1,
        environments: [{ envId: 'dev', databasesCount: 1 }],
      },
    ]);
    environmentsByRequest[0].error(new Error('environment read unavailable'));
    catalogsByRequest[0].next({
      connections: [
        {
          id: 'chinook-sqlite',
          dataset: 'chinook',
          storage: 'sqlite',
          readiness: 'public-api',
          environments: ['dev'],
        },
      ],
    });
    await fixture.whenStable();

    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Environments could not be loaded.');
    expect(text).not.toContain('No environments found');
    expect(text).toContain('data/chinook.sqlite');
    expect(text).toContain('File source');
    expect(text).toContain('chinook');
  });

  it('keeps independent evidence visible while environments are initially pending and retrying, then applies the successful selection', async () => {
    current$.next({ storeId: 'http://agent', projectId: 'demo' });
    serversByRequest[0].next([
      {
        dbServer: {
          driver: 'sqlite3',
          host: '',
          path: 'data/dev.sqlite',
        },
        databasesCount: 1,
        environments: [{ envId: 'dev', databasesCount: 1 }],
      },
    ]);
    catalogsByRequest[0].next({
      connections: [
        {
          id: 'chinook-sqlite',
          dataset: 'chinook',
          storage: 'sqlite',
          readiness: 'public-api',
          environments: ['dev'],
        },
      ],
    });
    await fixture.whenStable();

    expect(fixture.nativeElement.textContent).toContain('data/dev.sqlite');
    expect(fixture.nativeElement.textContent).toContain('chinook');
    expect(fixture.nativeElement.textContent).toContain(
      'Loading remaining database sources...',
    );
    expect(fixture.nativeElement.textContent).not.toContain(
      'No databases are configured',
    );

    environmentsByRequest[0].error(new Error('environment read unavailable'));
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('data/dev.sqlite');
    expect(fixture.nativeElement.textContent).toContain('chinook');

    fixture.componentInstance['retryEnvironments']();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('data/dev.sqlite');
    expect(fixture.nativeElement.textContent).toContain('chinook');
    expect(fixture.nativeElement.textContent).toContain(
      'Loading remaining database sources...',
    );

    environmentsByRequest[1].next([{ id: 'prod', title: 'PROD' }]);
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).not.toContain('data/dev.sqlite');
    expect(fixture.nativeElement.textContent).not.toContain('chinook');
  });

  it('does not call the unsupported catalog transport for a shared project', async () => {
    current$.next({
      storeId: 'firestore',
      projectId: 'demo',
      spaceID: 'space',
    });
    await fixture.whenStable();

    expect(connectionCatalog).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain(
      'Database connection declarations are unavailable for shared projects.',
    );
  });
});

/**
 * Regression for the same "Loading..." bug class the founder reported
 * (2026-09-10) on the boards page, and already fixed in this repo's
 * pages/signed-in/project/project-page.component.ts (PR #95) — now guarded
 * fleet-wide by tools/check-zoneless-fields.mjs: `dbServers` used to be a
 * plain field, written from inside `.subscribe()` callbacks. This app runs
 * `provideZonelessChangeDetection()` (apps/datatug-app/src/main.ts), so a
 * plain-field write from an async callback never schedules a repaint on its
 * own — the page's own template has a literal "Loading..." placeholder
 * (`@else` of `@if (dbServers())`) that, before this fix, would never be
 * replaced once the real DB server list arrived.
 *
 * Uses `Subject`s, not `of(...)`, so the values arrive strictly after the
 * initial render — matching real HTTP/nav-context timing — and never calls
 * `fixture.detectChanges()` again afterwards, relying only on
 * `fixture.whenStable()` to prove the signal writes alone re-render the
 * list with no manual intervention.
 */
describe('ServersPage replaces "Loading..." once DB servers arrive (zoneless)', () => {
  let fixture: ComponentFixture<ServersPageComponent>;
  let current$: Subject<IProjectRef | undefined>;
  let getDbServers$: Subject<IProjDbServerSummary[]>;

  beforeEach(async () => {
    current$ = new Subject<IProjectRef | undefined>();
    getDbServers$ = new Subject<IProjDbServerSummary[]>();

    const projectContextServiceMock = {
      current$: current$.asObservable(),
      current: undefined,
      setCurrent: vi.fn(),
    };
    const dbServerServiceMock = {
      listActiveDbServers: vi.fn(() => getDbServers$.asObservable()),
      deleteDbServer: vi.fn(),
    };

    await TestBed.configureTestingModule({
      imports: [ServersPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        { provide: ProjectContextService, useValue: projectContextServiceMock },
        provideMockErrorLogger(),
        {
          provide: OvdbConfirmService,
          useValue: { confirm: vi.fn(async () => true) },
        },
        { provide: ModalController, useValue: { create: vi.fn() } },
        {
          provide: NavController,
          useValue: { navigateForward: vi.fn(() => Promise.resolve(true)) },
        },
        { provide: DbServerService, useValue: dbServerServiceMock },
        noopEnvironmentServiceProvider,
        noopProjectServiceProvider,
        noopProjectQueryApiProvider,
      ],
    })
      // Keep the real template so the Loading -> list transition is
      // genuinely exercised, but strip the component's own `imports:`
      // (FormsModule — this page's tab `[(ngModel)]`, the Ionic
      // components) so those real Angular directives never get
      // instantiated against a template that only provides test-double
      // services — CUSTOM_ELEMENTS_SCHEMA then renders every `<ion-*>` tag
      // as an inert custom element. Same idiom already used successfully
      // by board/ui/pages/boards/boards-page.component.spec.ts and
      // board/ui/pages/board/board-page.component.spec.ts.
      .overrideComponent(ServersPageComponent, {
        set: {
          imports: [ProjectDatabaseSourcesComponent],
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          providers: [],
        },
      })
      .compileComponents();

    fixture = TestBed.createComponent(ServersPageComponent);
  });

  it('replaces the Loading... placeholder with the DB server list once it arrives, with no explicit detectChanges()', async () => {
    fixture.detectChanges(); // initial render — nothing has arrived yet
    expect(fixture.nativeElement.innerHTML).toContain('Loading...');

    const target: IProjectRef = { storeId: 'http://agent', projectId: 'p1' };
    const dbServers: IProjDbServerSummary[] = [
      {
        dbServer: { driver: 'sqlserver', host: 'db1' },
        databasesCount: 3,
      },
    ];

    // Both arrive strictly after the initial render — no detectChanges()
    // call between this and the assertions below; only whenStable().
    current$.next(target);
    getDbServers$.next(dbServers);
    await fixture.whenStable();

    expect(fixture.nativeElement.innerHTML).not.toContain('Loading...');
    expect(fixture.nativeElement.innerHTML).toContain('db1');
  });
});

/**
 * Regression for the in-place-mutation zoneless bug flagged in the S138
 * report and fixed here (S147): `isDeletingServer` used to be a plain
 * `Record<string, boolean>` mutated in place (`this.isDeletingServer[id] =
 * true` synchronously, `delete this.isDeletingServer[id]` from inside
 * `deleteDbServer()`'s `.subscribe()` callback) instead of being a signal —
 * tools/check-zoneless-fields.mjs's original AST walk only looked for
 * `this.<field> = ...` reassignment, so it didn't catch this shape, and it
 * was left unconverted in fix/zoneless-batch-a. The delete button's
 * `[disabled]="isDeleting(dbServer.dbServer)"` binding read that mutated
 * Record, so under `provideZonelessChangeDetection()` the disabled state
 * set from the `.subscribe()` callback (both on success and on error) never
 * scheduled a repaint on its own.
 *
 * Never calls `fixture.detectChanges()` between resolving `deleteDbServer$`
 * and the final assertion — only `whenStable()` — so this only passes if
 * `isDeletingServer`'s `.update()` call alone (from inside the async
 * callback) is what causes Angular to re-render.
 */
describe("ServersPage clears the delete button's disabled state once deletion completes (zoneless)", () => {
  let component: ServersPageComponent;
  let fixture: ComponentFixture<ServersPageComponent>;
  let management: Promise<ProjectLifecycleResult | undefined>;
  let resolveManagement: (value: ProjectLifecycleResult | undefined) => void;
  let rejectManagement: (reason: unknown) => void;
  const manage = vi.fn();
  const getDbServers = vi.fn();
  const deleteDbServer = vi.fn();
  const target: IProjectRef = { storeId: 'http://agent', projectId: 'p1' };
  const dbServer: IProjDbServerSummary = {
    dbServer: { driver: 'sqlserver', host: 'db1' },
    databasesCount: 1,
  };

  beforeEach(async () => {
    management = new Promise((resolve, reject) => {
      resolveManagement = resolve;
      rejectManagement = reject;
    });
    manage.mockReset().mockReturnValue(management);
    getDbServers.mockReset().mockReturnValue(of([dbServer]));
    deleteDbServer.mockReset();

    await TestBed.configureTestingModule({
      imports: [ServersPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        { provide: ProjectLifecycleService, useValue: { manage } },
        {
          provide: ProjectContextService,
          useValue: {
            current$: of(target),
            current: target,
            setCurrent: vi.fn(),
          },
        },
        provideMockErrorLogger(),
        {
          provide: OvdbConfirmService,
          useValue: { confirm: vi.fn(async () => true) },
        },
        { provide: ModalController, useValue: { create: vi.fn() } },
        {
          provide: NavController,
          useValue: { navigateForward: vi.fn(() => Promise.resolve(true)) },
        },
        {
          provide: DbServerService,
          useValue: {
            listActiveDbServers: getDbServers,
            deleteDbServer,
          },
        },
        noopEnvironmentServiceProvider,
        noopProjectServiceProvider,
        noopProjectQueryApiProvider,
      ],
    })
      // See the identical override + comment in the "Loading..." describe
      // block above: strips the component's own `imports:` so its real
      // FormsModule/Ionic directives never get instantiated against a
      // module that only provides test-double services (which would
      // otherwise shadow the mocks above — see fix/zoneless-batch-a's
      // "stabilize entities/servers regression specs" commit).
      .overrideComponent(ServersPageComponent, {
        set: {
          imports: [ProjectDatabaseSourcesComponent],
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          providers: [],
        },
      })
      .compileComponents();

    fixture = TestBed.createComponent(ServersPageComponent);
    component = fixture.componentInstance;
  });

  function deleteButton(): (HTMLElement & { disabled?: boolean }) | null {
    return fixture.nativeElement.querySelector(
      'ion-button[aria-label="Manage database server"]',
    );
  }
  it('rejects an old row with the same server key and invalidates the write guard on reload', async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    await component.deleteDbServer(new Event('click'), { ...dbServer });
    expect(manage).not.toHaveBeenCalled();
    (
      component as unknown as {
        removeDatabaseServer(event: Event, target: unknown): void;
      }
    ).removeDatabaseServer(new Event('click'), {
      kind: 'server',
      server: { ...dbServer.dbServer },
    });
    expect(manage).not.toHaveBeenCalled();
    const pending = component.deleteDbServer(new Event('click'), dbServer);
    await Promise.resolve();
    expect(manage.mock.calls[0][3].unavailableReason).toContain(
      'no verified project-wide server identity',
    );
    const guard = manage.mock.calls[0][3].scopeCurrent;
    expect(guard()).toBe(true);
    getDbServers.mockReturnValue(of([]));
    (component as unknown as { retryDbServers(): void }).retryDbServers();
    expect(guard()).toBe(false);
    resolveManagement(undefined);
    await pending;
  });

  it('disables the row while deleting, then clears it on success with no explicit detectChanges()', async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    expect(deleteButton()?.disabled).toBeFalsy();

    // A direct method call, not a dispatched DOM click event, so this
    // detectChanges() only renders the synchronous part of deleteDbServer()
    // (the `setDeleting(id, true)` call) — the same way Angular's own event
    // binding would after a real click.
    const managing = component.deleteDbServer(new Event('click'), dbServer);
    await Promise.resolve();
    fixture.detectChanges();
    expect(deleteButton()?.disabled).toBe(true);

    // Resolves strictly after the click above — no detectChanges() call
    // between this and the assertions below; only whenStable(). Removing
    // the server from `dbServers()` also removes its row/button entirely,
    // which is itself proof the success handler's signal writes propagated.
    getDbServers.mockReturnValue(of([]));
    resolveManagement({ refresh: true, action: 'archive' });
    await managing;
    await fixture.whenStable();

    expect(deleteDbServer).not.toHaveBeenCalled();
    expect(getDbServers).toHaveBeenCalledTimes(2);
    expect(deleteButton()).toBeNull();
    expect(fixture.nativeElement.innerHTML).not.toContain('db1');
  });

  it('clears the disabled state on error, with no explicit detectChanges()', async () => {
    fixture.detectChanges();
    await fixture.whenStable();

    const managing = component.deleteDbServer(new Event('click'), dbServer);
    await Promise.resolve();
    fixture.detectChanges();
    expect(deleteButton()?.disabled).toBe(true);

    rejectManagement(new Error('boom'));
    await managing;
    await fixture.whenStable();

    expect(deleteDbServer).not.toHaveBeenCalled();
    expect(deleteButton()?.disabled).toBeFalsy();
  });
});

/**
 * S153 — the founder's ruling against the GitHub-store demo project
 * (`store/github.com/project/datatug-demo-projects@datatug@demo-project-1/servers`):
 * "Total 1 database servers, tab DB Servers has [2] badge, and there is [5]
 * badge next to sqlite3 - all this does not add up".
 *
 * The fixture below mirrors what `DbServerService`'s own
 * `DbServerService` actually aggregates from that demo project's real
 * `environments/*.env.json` files: one `sqlite3` source declared with no
 * `host` (sqlite3 is file-based, not network-addressed). Local contributes
 * five catalog placements, dev one, and prod one; QA and UAT declare none.
 * Built by hand here
 * (rather than driven through the real `GithubProjectReaderService`) so this
 * spec exercises `ServersPageComponent` in isolation, the same idiom every
 * other describe block in this file already uses.
 *
 * These tests interact only through the component's public surface — the
 * DOM the real template renders, plus `ProjectContextService.current$`/the
 * injected service mocks — never a protected field, so they also prove the
 * template is actually wired up (not just the underlying signals).
 */
describe('ServersPage numbers add up (S153 — GitHub-store demo project)', () => {
  let fixture: ComponentFixture<ServersPageComponent>;

  const target: IProjectRef = {
    storeId: STORE_ID_GITHUB_COM,
    projectId: 'datatug-demo-projects@datatug@demo-project-1',
  };
  const environments: IEnvironmentFull[] = [
    {
      id: 'local',
      title: 'local',
      dbServers: [
        {
          id: 'sqlite-local',
          driver: 'sqlite3',
          host: '',
          catalogs: ['chinook-local', 'orders', 'countries', 'chinook', 'geo'],
        },
      ],
    },
    {
      id: 'dev',
      title: 'dev',
      dbServers: [
        {
          id: 'sqlite-dev',
          driver: 'sqlite3',
          host: '',
          catalogs: ['chinook-local'],
        },
      ],
    },
    {
      id: 'prod',
      title: 'prod',
      dbServers: [
        {
          id: 'sqlite-prod',
          driver: 'sqlite3',
          host: '',
          catalogs: ['chinook-prod'],
        },
      ],
    },
    { id: 'QA', title: 'QA', dbServers: [] },
    { id: 'UAT', title: 'UAT', dbServers: [] },
  ];
  const dbServers: IProjDbServerSummary[] = [
    {
      dbServer: { driver: 'sqlite3', host: '' },
      databasesCount: 7,
      environments: [
        { envId: 'local', databasesCount: 5 },
        { envId: 'dev', databasesCount: 1 },
        { envId: 'prod', databasesCount: 1 },
      ],
    },
  ];

  /** Clicks one environment's chip, exactly as a user does. */
  function toggleEnvironmentChip(envId: string): void {
    (
      fixture.nativeElement.querySelector(
        `[data-chip-id="${envId}"]`,
      ) as HTMLElement
    ).click();
  }

  // `innerHTML` substring checks, not `.textContent` — this test environment
  // loads Ionic's REAL web components (unlike this file's other describe
  // blocks, which strip the component's own `imports:` so those never
  // upgrade). A just-rendered `<ion-label>`/`<ion-item>` that hasn't
  // finished its own async custom-element upgrade yet reports an EMPTY
  // `.textContent` here (a happy-dom/Stencil timing quirk — verified live
  // against this exact fixture: `innerHTML` reliably shows the real
  // `>Total: 1 database servers<` text at the same instant `.textContent`
  // reports none of it), while `innerHTML` always serializes the true light
  // DOM regardless of upgrade timing.
  function html(): string {
    return fixture.nativeElement.innerHTML as string;
  }

  /** Strips Angular's `<!---->` structural-directive anchor comments so an
   * element's own text can be compared exactly (`rowLabelText()` below). */
  function stripComments(value: string): string {
    const template = document.createElement('template');
    template.innerHTML = value;
    const walker = document.createTreeWalker(
      template.content,
      NodeFilter.SHOW_COMMENT,
    );
    const comments: Node[] = [];
    while (walker.nextNode()) comments.push(walker.currentNode);
    for (const comment of comments) comment.parentNode?.removeChild(comment);
    return template.innerHTML.trim();
  }

  function dbTabBadgeText(): string | undefined {
    return fixture.nativeElement
      .querySelector('ion-segment-button[value="db"] ion-badge')
      ?.textContent?.trim();
  }

  // Scoped to the source row so these never accidentally match the list's
  // trailing "Total: ..." row once every server row has been filtered out.
  function instanceCount(): number {
    return fixture.nativeElement.querySelectorAll('.database-instance').length;
  }

  function databaseLabelText(): string | undefined {
    const innerHtml = fixture.nativeElement.querySelector(
      '[data-testid="database-database:chinook-local"] .database-name',
    )?.innerHTML;
    return innerHtml === undefined ? undefined : stripComments(innerHtml);
  }

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ServersPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        provideRouter([]),
        {
          provide: ProjectContextService,
          useValue: {
            current$: of(target),
            current: target,
            setCurrent: vi.fn(),
          },
        },
        provideMockErrorLogger(),
        {
          provide: OvdbConfirmService,
          useValue: { confirm: vi.fn(async () => true) },
        },
        { provide: ModalController, useValue: { create: vi.fn() } },
        {
          provide: NavController,
          useValue: { navigateForward: vi.fn(() => Promise.resolve(true)) },
        },
        {
          provide: DbServerService,
          useValue: {
            listActiveDbServers: vi.fn(() => of(dbServers)),
            listActiveServerInventory: vi.fn(() =>
              of({ rows: dbServers, headers: [] }),
            ),
            deleteDbServer: vi.fn(),
          },
        },
        {
          provide: EnvironmentService,
          useValue: { listEnvironments: vi.fn(() => of(environments)) },
        },
        noopProjectServiceProvider,
        noopProjectQueryApiProvider,
      ],
    })
      // Same idiom as every other describe block in this file: keep the
      // real template, strip the component's own `imports:` so its real
      // FormsModule/Ionic directives never shadow the test-double services.
      .overrideComponent(ServersPageComponent, {
        set: {
          imports: [
            ProjectDatabaseSourcesComponent,
            ListCardComponent,
            SelectableChipsComponent,
          ],
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          providers: [],
        },
      })
      .compileComponents();

    fixture = TestBed.createComponent(ServersPageComponent);
  });

  it('counts six logical catalogs separately from their seven environment placements', async () => {
    fixture.detectChanges();
    await fixture.whenStable();

    expect(dbTabBadgeText()).toBe('6');
    expect(instanceCount()).toBe(7);
    expect(html()).toContain('Total: 6 databases');
  });

  it('shows registered catalog names and their standard browse actions without a pseudo server row', async () => {
    fixture.detectChanges();
    await fixture.whenStable();

    expect(databaseLabelText()).toBe('chinook-local');
    expect(html()).toContain('Registered catalog');
    expect(html()).not.toContain('Local SQLite databases');
    expect(
      fixture.nativeElement.querySelectorAll('.instance-action'),
    ).toHaveLength(7);
  });

  it("narrows the row's database count once the environment filter excludes some — but not all — of its contributing environments, keeping the badge/total in sync", async () => {
    fixture.detectChanges();
    await fixture.whenStable();

    toggleEnvironmentChip('prod');
    fixture.detectChanges();
    await fixture.whenStable();

    expect(instanceCount()).toBe(6);
    expect(dbTabBadgeText()).toBe('5');
    expect(html()).toContain('Total: 5 databases');
  });

  it('drops the row — and both the badge and the total fall to 0 — once every environment contributing to it is unchecked', async () => {
    fixture.detectChanges();
    await fixture.whenStable();

    fixture.nativeElement
      .querySelector('[data-testid="clear-environments"]')
      .click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(dbTabBadgeText()).toBe('0');
    expect(html()).toContain('Total: 0 databases');
    expect(
      fixture.nativeElement.querySelector(
        '[data-testid^="database-database:"]',
      ),
    ).toBeNull();
  });

  it('filters the server list by driver, updates its count, and restores the row when cleared', async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    const input = fixture.nativeElement.querySelector('ion-input');
    const type = async (value: string) => {
      input.dispatchEvent(new CustomEvent('ionInput', { detail: { value } }));
      await fixture.whenStable();
    };

    await type('  SQLITE3 ');
    expect(databaseLabelText()).toBe('chinook-local');
    expect(dbTabBadgeText()).toBe('6');

    await type('postgres');
    fixture.detectChanges();
    expect(databaseLabelText()).toBeUndefined();
    expect(dbTabBadgeText()).toBe('6');
    expect(instanceCount()).toBe(0);

    await type('');
    fixture.detectChanges();
    expect(databaseLabelText()).toBe('chinook-local');
    expect(dbTabBadgeText()).toBe('6');
  });

  it('clears and restores all environment selections from the header actions', async () => {
    fixture.detectChanges();
    await fixture.whenStable();

    fixture.nativeElement
      .querySelector('[data-testid="clear-environments"]')
      .click();
    fixture.detectChanges();
    expect(dbTabBadgeText()).toBe('0');

    fixture.nativeElement
      .querySelector('[data-testid="select-all-environments"]')
      .click();
    fixture.detectChanges();
    expect(dbTabBadgeText()).toBe('6');
    expect(instanceCount()).toBe(7);
  });
});

/**
 * S160 — `goDbServer()` used to `navigateForward(['project', '.@' +
 * storeId, 'servers', 'db', driver, host])`: an ABSOLUTE array starting at
 * a bare `'project'` segment (no `store/:storeId` prefix at all), and a
 * `host` segment left blank/`NaN`-producing for a host-less server — never
 * matched the real route (`/store/:storeId/project/:projectId/servers/
 * db/:dbDriver/:dbServerId`), so clicking any DB server row threw
 * `NG04002` for every store/project (founder report, 2026-09-10, 100%
 * reproducible). These tests call the component method directly (not a
 * dispatched DOM click) and assert the exact address now passed to
 * `NavController.navigateForward()`: the one `projectUrl()` writes (G-A1c:
 * a GitHub project at its short address, every other store as before).
 */
describe('ServersPage.goDbServer() navigation target (S160, NG04002 regression; G-A1c addresses)', () => {
  async function setup(target: IProjectRef) {
    const navigateForward = vi.fn(() => Promise.resolve(true));
    const logError = vi.fn();
    await TestBed.configureTestingModule({
      imports: [ServersPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        {
          provide: ProjectContextService,
          useValue: {
            current$: of(target),
            current: target,
            setCurrent: vi.fn(),
          },
        },
        {
          provide: ErrorLogger,
          useValue: { logError, logErrorHandler: vi.fn(() => vi.fn()) },
        },
        { provide: ModalController, useValue: { create: vi.fn() } },
        { provide: NavController, useValue: { navigateForward } },
        {
          provide: DbServerService,
          useValue: {
            listActiveDbServers: vi.fn(() => of([])),
            listActiveServerInventory: vi.fn(() =>
              of({ rows: [], headers: [] }),
            ),
            deleteDbServer: vi.fn(),
          },
        },
        noopEnvironmentServiceProvider,
        noopProjectServiceProvider,
        noopProjectQueryApiProvider,
      ],
    })
      .overrideComponent(ServersPageComponent, {
        set: {
          imports: [],
          template: '',
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          providers: [],
        },
      })
      .compileComponents();

    const fixture = TestBed.createComponent(ServersPageComponent);
    fixture.detectChanges();
    return { component: fixture.componentInstance, navigateForward, logError };
  }

  const oldDemo: IProjectRef = {
    storeId: STORE_ID_GITHUB_COM,
    projectId: 'datatug-demo-projects@datatug@demo-project-1',
  };
  const withHostAndPort: IProjDbServerSummary = {
    dbServer: { driver: 'sqlserver', host: 'localhost', port: 1433 },
    databasesCount: 1,
  };
  const hostLess: IProjDbServerSummary = {
    dbServer: { driver: 'sqlite3', host: '' },
    databasesCount: 5,
  };

  it.each([
    // [name, project, server, the address navigated to]
    [
      'a GitHub project (in a folder) with a host and a port',
      oldDemo,
      withHostAndPort,
      '/project/github.com/datatug/datatug-demo-projects/demo-project-1/-/servers/db/sqlserver/localhost%3A1433',
    ],
    [
      'an agent project with a host and a port (unchanged)',
      { storeId: 'localhost:8989', projectId: 'datatug-demo-project' },
      withHostAndPort,
      '/store/localhost:8989/project/datatug-demo-project/servers/db/sqlserver/localhost%3A1433',
    ],
  ])('navigates for %s', async (_name, target, server, address) => {
    const { component, navigateForward, logError } = await setup(target);

    component.goDbServer(server);

    expect(navigateForward).toHaveBeenCalledTimes(1);
    expect(navigateForward).toHaveBeenCalledWith(address);
    expect(logError).not.toHaveBeenCalled();
  });

  it('carries the exact selected declaration through existing endpoint navigation', async () => {
    const { component, navigateForward } = await setup(oldDemo);
    for (const owner of ['alpha', 'beta']) {
      component.goDbServer({
        ...withHostAndPort,
        lifecycleId: `sqlserver/${owner}`,
      });
      expect(navigateForward.mock.lastCall).toEqual([
        '/project/github.com/datatug/datatug-demo-projects/demo-project-1/-/servers/db/sqlserver/localhost%3A1433',
        {
          queryParams: {
            serverPath: null,
            declaredServerId: `sqlserver/${owner}`,
          },
          queryParamsHandling: 'merge',
        },
      ]);
    }
  });
  it('navigates nowhere, and says so, for a project that has no exact address', async () => {
    const { component, navigateForward, logError } = await setup({
      storeId: 'localhost:8989',
      projectId: '50%',
    });

    component.goDbServer(withHostAndPort);

    expect(navigateForward).not.toHaveBeenCalled();
    expect(logError).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('no exact address'),
      }),
      'Failed to navigate to DB server page',
    );
  });

  it('does not invent a host-only detail route for a path-backed file source', async () => {
    const { component, navigateForward, logError } = await setup({
      storeId: 'localhost:8989',
      projectId: 'demo',
    });

    component.goDbServer({
      dbServer: { driver: 'sqlite3', host: '', path: 'data/chinook.sqlite' },
      databasesCount: 1,
    });

    expect(navigateForward).not.toHaveBeenCalled();
    expect(logError).not.toHaveBeenCalled();
  });

  it('does not invent a detail route for an environment-declared hostless source', async () => {
    const { component, navigateForward, logError } = await setup(oldDemo);

    component.goDbServer(hostLess);

    expect(navigateForward).not.toHaveBeenCalled();
    expect(logError).not.toHaveBeenCalled();
  });
});

describe('ServersPage ordinary saved identity headers', () => {
  it.each([
    { storeId: 'firestore', regression: 'sort' },
    { storeId: 'github.com', regression: 'sort' },
    { storeId: 'firestore', regression: 'filter' },
    { storeId: 'github.com', regression: 'filter' },
  ])(
    'keeps $storeId saved identities usable through $regression without invented connection authority and provides refusal retry',
    async ({ storeId, regression }) => {
      const target =
        storeId === 'firestore'
          ? { storeId, spaceID: 'space', projectId: 'cloud' }
          : { storeId, projectId: 'repo@owner@project', branch: 'main' };
      const declared = [
        { lifecycleId: 'postgres/warehouse' },
        { lifecycleId: 'mysql/alpha' },
      ];
      const headers = vi.fn(() => of(declared));
      const endpoints = vi.fn();
      const inventory = vi.fn(() =>
        headers().pipe(map((headers) => ({ rows: [], headers }))),
      );
      const nav = vi.fn();
      await TestBed.configureTestingModule({
        imports: [ServersPageComponent],
        providers: [
          provideRouter([]),
          provideMockErrorLogger(),
          {
            provide: ProjectContextService,
            useValue: { current$: of(target), current: target },
          },
          {
            provide: OvdbConfirmService,
            useValue: { confirm: vi.fn(async () => true) },
          },
          { provide: ModalController, useValue: { create: vi.fn() } },
          { provide: NavController, useValue: { navigateForward: nav } },
          {
            provide: DbServerService,
            useValue: {
              listActiveDeclaredServerHeaders: headers,
              listActiveDbServers: endpoints,
              listActiveServerInventory: inventory,
            },
          },
          {
            provide: GithubProjectReaderService,
            useValue: { listDirectory: vi.fn(() => of([])) },
          },
          noopEnvironmentServiceProvider,
          {
            provide: ProjectService,
            useValue: {
              getFull: vi.fn(() =>
                of({
                  environments: [
                    {
                      id: 'dev',
                      dbServers: [
                        {
                          driver: 'sqlite',
                          host: 'public.example',
                          catalogs: ['northwind'],
                        },
                      ],
                    },
                  ],
                }),
              ),
              watchProjectSummary: vi.fn(() => of({ databases: [] })),
            },
          },
          {
            provide: ProjectQueryApiService,
            useValue: {
              connectionCatalog: vi.fn(() =>
                of({
                  connections: [
                    {
                      id: 'northwind-sqlite',
                      dataset: 'northwind',
                      storage: 'sqlite',
                      readiness: 'public-api',
                    },
                  ],
                }),
              ),
            },
          },
        ],
      })
        .overrideComponent(ServersPageComponent, {
          set: {
            imports: [ListCardComponent, ProjectDatabaseSourcesComponent],
            schemas: [CUSTOM_ELEMENTS_SCHEMA],
            providers: [],
          },
        })
        .compileComponents();
      const fixture = TestBed.createComponent(ServersPageComponent);
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      const visibleIds = () =>
        Array.from(
          fixture.nativeElement.querySelectorAll(
            '[data-testid="declared-server-header"] strong',
          ) as NodeListOf<HTMLElement>,
        ).map((item) => item.textContent?.trim());
      const row = Array.from(
        fixture.nativeElement.querySelectorAll(
          '[data-testid="declared-server-header"]',
        ) as NodeListOf<HTMLElement>,
      ).find(
        (item) =>
          item.querySelector('strong')?.textContent?.trim() ===
          'postgres/warehouse',
      );
      if (!row) throw new Error('Expected the declared warehouse identity.');
      const identity = row.querySelector('strong');
      const limitation = row.querySelector('p');
      expect(identity).not.toBeNull();
      expect(limitation).not.toBeNull();
      expect(row.contains(identity)).toBe(true);
      expect(identity?.textContent?.trim()).toBe('postgres/warehouse');
      expect(limitation?.textContent).toContain(
        'connection details are not available',
      );
      expect(row.textContent).not.toMatch(/\b0\b/);
      expect(row.textContent).not.toContain('archived');
      expect(row.querySelector('a, ion-button')).toBeNull();
      row.click();
      expect(nav).not.toHaveBeenCalled();
      expect(endpoints).not.toHaveBeenCalled();
      expect(
        storeId === 'firestore' ? headers : inventory,
      ).toHaveBeenCalledWith(target);
      const page = fixture.componentInstance as unknown as {
        filterText: { set(value: string): void };
        direction: { set(value: 'asc' | 'desc'): void };
        catalogError: () => string | undefined;
        dbServers: () => unknown;
      };
      page.filterText.set('northwind');
      await fixture.whenStable();
      fixture.detectChanges();
      expect(visibleIds()).toEqual([]);
      expect(
        fixture.nativeElement.querySelector(
          '[data-testid="server-filter-empty"]',
        )?.textContent,
      ).toContain('No saved server identities match your filter.');
      expect(
        fixture.nativeElement.querySelector(
          'sneat-datatug-project-database-sources',
        )?.textContent,
      ).toContain('northwind');
      expect(fixture.nativeElement.textContent).not.toContain(
        'No database sources match the current filters.',
      );
      expect(
        fixture.nativeElement.querySelector('ion-item[listFooter]'),
      ).toBeNull();
      page.filterText.set('');
      await fixture.whenStable();
      fixture.detectChanges();
      expect(visibleIds()).toEqual(['mysql/alpha', 'postgres/warehouse']);
      expect(
        fixture.nativeElement.querySelector(
          '[data-testid="server-filter-empty"]',
        ),
      ).toBeNull();
      if (regression === 'sort') {
        expect(visibleIds()).toEqual(['mysql/alpha', 'postgres/warehouse']);
        page.direction.set('desc');
        fixture.detectChanges();
        expect(visibleIds()).toEqual(['postgres/warehouse', 'mysql/alpha']);
        page.direction.set('asc');
        fixture.detectChanges();
        expect(visibleIds()).toEqual(['mysql/alpha', 'postgres/warehouse']);
        expect(declared.map((item) => item.lifecycleId)).toEqual([
          'postgres/warehouse',
          'mysql/alpha',
        ]);
      } else {
        page.filterText.set('warehouse');
        await fixture.whenStable();
        fixture.detectChanges();
        expect(visibleIds()).toEqual(['postgres/warehouse']);
        expect(
          fixture.nativeElement.querySelector(
            '[data-testid="server-filter-empty"]',
          ),
        ).toBeNull();
        expect(fixture.nativeElement.textContent).not.toContain(
          'No database sources match the current filters.',
        );
        page.filterText.set('no-such-identity');
        await fixture.whenStable();
        fixture.detectChanges();
        expect(visibleIds()).toEqual([]);
        const emptyStatus = fixture.nativeElement.querySelector(
          '[data-testid="server-filter-empty"]',
        );
        expect(emptyStatus).not.toBeNull();
        expect(emptyStatus.getAttribute('role')).toBe('status');
        expect(emptyStatus.textContent).toContain(
          'No saved server identities match your filter.',
        );
        expect(fixture.nativeElement.textContent).not.toContain(
          'No database sources match the current filters.',
        );
        if (storeId === 'firestore') {
          expect(page.catalogError()).toBe(
            'Database connection declarations are unavailable for shared projects.',
          );
          expect(fixture.nativeElement.textContent).toContain(
            'Retry declarations',
          );
        } else expect(page.catalogError()).toBeUndefined();
        page.filterText.set('');
        await fixture.whenStable();
        fixture.detectChanges();
        expect(visibleIds()).toEqual(['mysql/alpha', 'postgres/warehouse']);
        expect(
          fixture.nativeElement.querySelector(
            '[data-testid="server-filter-empty"]',
          ),
        ).toBeNull();
        expect(fixture.nativeElement.textContent).not.toContain(
          'No database sources match the current filters.',
        );
      }
      headers.mockReturnValue(throwError(() => ({ status: 404 })));
      fixture.componentInstance['retryDbServers']();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(
        fixture.nativeElement.querySelector(
          '[data-testid="declared-server-header"]',
        ),
      ).toBeNull();
      const errorLabel = fixture.nativeElement.querySelector(
        '[data-testid="server-discovery-error"] ion-label',
      );
      expect(errorLabel?.textContent).toContain(
        storeId === 'firestore'
          ? 'Saved server identities could not be loaded'
          : 'Database servers could not be loaded',
      );
      const retry = fixture.nativeElement.querySelector(
        '[data-testid="server-discovery-error"] ion-button',
      );
      expect(retry).not.toBeNull();
      expect(retry.textContent).toContain('Retry servers');
      const capabilityMessage =
        'Server discovery is not supported for this project with your current access.';
      const unsupported = {
        error: { code: 'server_discovery_scope_unsupported' },
      };
      for (const [status, error, expected] of [
        [501, unsupported, capabilityMessage],
        [403, unsupported, errorLabel.textContent],
        [501, { error: { code: 'other' } }, errorLabel.textContent],
        [
          501,
          { code: 'server_discovery_scope_unsupported' },
          errorLabel.textContent,
        ],
        [501, JSON.stringify(unsupported), errorLabel.textContent],
        [501, null, errorLabel.textContent],
      ] as const) {
        headers.mockReturnValue(
          throwError(() => new HttpErrorResponse({ status, error })),
        );
        retry.click();
        await fixture.whenStable();
        fixture.detectChanges();
        expect(
          fixture.nativeElement.querySelector(
            '[data-testid="server-discovery-error"] ion-label',
          )?.textContent,
        ).toBe(expected);
        expect(visibleIds()).toEqual([]);
        expect(page.dbServers()).toBeUndefined();
        expect(fixture.nativeElement.textContent).not.toContain(
          'No databases are configured',
        );
        expect(
          fixture.nativeElement.querySelector(
            '[data-testid="server-filter-empty"]',
          ),
        ).toBeNull();
      }
      headers.mockReturnValue(of(declared));
      retry.click();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(visibleIds()).toEqual(['mysql/alpha', 'postgres/warehouse']);
      expect(
        fixture.nativeElement.querySelector(
          '[data-testid="server-discovery-error"]',
        ),
      ).toBeNull();
      expect(endpoints).not.toHaveBeenCalled();
      expect(nav).not.toHaveBeenCalled();
    },
  );
});
