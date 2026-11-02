import { CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { ErrorLogger } from '@sneat/core';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';
import { SneatAuthStateService } from '@sneat/auth-core';
import { AgentContextService } from '@sneat/datatug-semantic';
import { ProjectLifecycleService } from '../../../project/lifecycle/project-lifecycle.service';
import {
  projectServerKey,
  PROJECT_SERVER_LIFECYCLE_UNAVAILABLE,
} from '../../../project/lifecycle/project-server-identity';
import { IProjectRef } from '../../../core/project-context';

import { DbserverPageComponent } from './dbserver-page.component';
import {
  DbServerService,
  GITHUB_DBSERVER_DETAIL_MESSAGE,
} from '../../../services/unsorted/db-server.service';
import { ProjectContextService } from '../../../services/project/project-context.service';
import {
  IDbCatalogSummary,
  IDbServerSummary,
} from '../../../models/definition/apis/database';
import { provideMockErrorLogger } from '../../../testing/error-logger.spec-helper';

describe('saved DB server management admission', () => {
  async function setup(path?: string, renderChoices = false) {
    const project = new BehaviorSubject<IProjectRef>({
      storeId: 'http-localhost:8989',
      projectId: 'one',
    });
    const params = new BehaviorSubject(
      convertToParamMap({ dbDriver: 'sqlserver', dbServerId: 'db1' }),
    );
    const query = new BehaviorSubject(
      convertToParamMap(path ? { serverPath: path } : {}),
    );
    const account = new BehaviorSubject({
      status: 'authenticated',
      user: { uid: 'alice' },
    });
    const security = signal('agent-a');
    const summary = {
      driver: 'sqlserver',
      host: 'db1',
      databases: [],
      ...(path ? { path } : {}),
    };
    const manage = vi
      .fn<ProjectLifecycleService['manage']>()
      .mockResolvedValue(undefined);
    const declarations = new Subject<
      {
        dbServer: typeof summary;
        databasesCount: number;
        lifecycleId?: string;
      }[]
    >();
    const readDeclarations = vi.fn(() => declarations);
    const navigate = vi.fn((_commands, options) => {
      query.next(convertToParamMap({ ...options.queryParams }));
      return Promise.resolve(true);
    });
    TestBed.configureTestingModule({
      providers: [
        provideMockErrorLogger(),
        { provide: ProjectContextService, useValue: { current$: project } },
        {
          provide: ActivatedRoute,
          useValue: { paramMap: params, queryParamMap: query },
        },
        { provide: Router, useValue: { navigate } },
        { provide: SneatAuthStateService, useValue: { authState: account } },
        {
          provide: AgentContextService,
          useValue: { contextFor: () => ({ securityContextId: security }) },
        },
        { provide: ProjectLifecycleService, useValue: { manage } },
        {
          provide: DbServerService,
          useValue: {
            getDbServers: readDeclarations,
            getDbServerSummary: () => of(summary),
            getServerDatabases: () => of([]),
          },
        },
      ],
    });
    TestBed.overrideComponent(DbserverPageComponent, {
      set: renderChoices
        ? { imports: [], schemas: [CUSTOM_ELEMENTS_SCHEMA] }
        : { imports: [], template: '' },
    });
    const fixture = TestBed.createComponent(DbserverPageComponent);
    if (renderChoices) fixture.detectChanges();
    await fixture.whenStable();
    declarations.next([{ dbServer: summary, databasesCount: 0 }]);
    return {
      fixture,
      component: fixture.componentInstance,
      project,
      params,
      query,
      account,
      security,
      manage,
      declarations,
      summary,
      readDeclarations,
      navigate,
    };
  }
  it('renders delayed owner choices and clears them while a selected definition is freshly verified without another detectChanges', async () => {
    const h = await setup(undefined, true);
    const choices = () =>
      Array.from(
        h.fixture.nativeElement.querySelectorAll(
          'ion-button',
        ) as NodeListOf<HTMLElement>,
      ).filter((button) => button.textContent?.trim() === 'Choose definition');
    expect(choices()).toHaveLength(0);
    const rows = ['alpha', 'beta'].map((id) => ({
      dbServer: { ...h.summary },
      databasesCount: 0,
      lifecycleId: `sqlserver/${id}`,
    }));
    h.declarations.next(rows);
    await h.fixture.whenStable();
    expect(choices()).toHaveLength(2);
    expect(h.fixture.nativeElement.textContent).toContain('sqlserver/alpha');
    expect(h.fixture.nativeElement.textContent).toContain('sqlserver/beta');
    const fresh = new Subject<
      {
        dbServer: typeof h.summary;
        databasesCount: number;
        lifecycleId?: string;
      }[]
    >();
    h.readDeclarations.mockReturnValueOnce(fresh);
    choices()[0].click();
    await h.fixture.whenStable();
    expect(choices()).toHaveLength(0);
    expect(h.component.canManage()).toBe(false);
    await h.component.manageServer();
    expect(h.manage).not.toHaveBeenCalled();
    fresh.next([...rows].reverse());
    await h.fixture.whenStable();
    expect(h.component.canManage()).toBe(true);
    expect(
      h.fixture.nativeElement.querySelector(
        '[data-testid="verified-declaration-id"]',
      ).textContent,
    ).toContain('sqlserver/alpha');
    expect(
      h.fixture.nativeElement.querySelector(
        '[data-testid="verified-declaration-id"]',
      ).textContent,
    ).not.toContain('sqlserver/beta');
    await h.component.manageServer();
    expect(h.manage.mock.lastCall?.[1]).toEqual({
      kind: 'server',
      id: 'sqlserver/alpha',
    });
    h.query.next(convertToParamMap({ declaredServerId: 'sqlserver/beta' }));
    await h.fixture.whenStable();
    expect(
      h.fixture.nativeElement.querySelector(
        '[data-testid="verified-declaration-id"]',
      ),
    ).toBeNull();
    expect(h.component.canManage()).toBe(false);
  });
  it('requires an explicit owner for a shared endpoint and re-reads each authorized choice before exact-ID management', async () => {
    const h = await setup();
    const rows = ['alpha', 'beta'].map((id) => ({
      dbServer: { ...h.summary },
      lifecycleId: `sqlserver/${id}`,
      databasesCount: 0,
    }));
    h.declarations.next(rows);
    expect(h.component.canManage()).toBe(false);
    expect(h.component.ownerChoices()).toEqual([
      'sqlserver/alpha',
      'sqlserver/beta',
    ]);
    await h.component.manageServer();
    expect(h.manage).not.toHaveBeenCalled();
    for (const id of ['sqlserver/beta', 'sqlserver/alpha']) {
      h.query.next(convertToParamMap({}));
      h.declarations.next(rows);
      const pending = new Subject<
        {
          dbServer: typeof h.summary;
          databasesCount: number;
          lifecycleId?: string;
        }[]
      >();
      h.readDeclarations.mockReturnValueOnce(pending);
      h.component.selectDeclaredOwner(id);
      expect(h.component.canManage()).toBe(false);
      await h.component.manageServer();
      expect(h.manage).toHaveBeenCalledTimes(id.endsWith('beta') ? 0 : 1);
      pending.next([...rows].reverse());
      await h.component.manageServer();
      expect(h.manage.mock.lastCall?.[1]).toEqual({ kind: 'server', id });
    }
  });
  it.each([
    ['sqlserver/unknown'],
    ['sqlserver/alpha', 'sqlserver/beta'],
    [''],
    ['../alpha'],
    ['sqlserver/alpha/extra'],
  ])(
    'rejects invalid or unknown owner selectors without endpoint fallback: %s',
    async (...selectors: string[]) => {
      const h = await setup();
      h.query.next(convertToParamMap({ declaredServerId: selectors }));
      h.declarations.next([
        {
          dbServer: h.summary,
          databasesCount: 0,
          lifecycleId: 'sqlserver/alpha',
        },
      ]);
      await h.component.manageServer();
      expect(h.manage).not.toHaveBeenCalled();
      expect(h.component.canManage()).toBe(false);
    },
  );
  it('uses structural endpoint proof instead of colliding legacy slash keys', async () => {
    const h = await setup('/x/y');
    h.query.next(
      convertToParamMap({
        serverPath: '/x/y',
        declaredServerId: 'sqlserver/alpha',
      }),
    );
    // The public legacy key collides, so it cannot prove the selected endpoint.
    expect(
      projectServerKey({ driver: 'sqlserver', host: 'db1', path: '/x/y' }),
    ).toBe(
      projectServerKey({ driver: 'sqlserver', host: 'db1/', path: 'x/y' }),
    );
    h.declarations.next([
      {
        dbServer: { ...h.summary, host: 'db1/', path: 'x/y' },
        databasesCount: 0,
        lifecycleId: 'sqlserver/alpha',
      },
    ]);
    expect(h.component.canManage()).toBe(false);
    await h.component.manageServer();
    expect(h.manage).not.toHaveBeenCalled();
  });
  it('fences selector-only changes and rejects late old-owner/project/actor reads', async () => {
    const h = await setup();
    const old = new Subject<
      {
        dbServer: typeof h.summary;
        databasesCount: number;
        lifecycleId?: string;
      }[]
    >();
    h.readDeclarations.mockReturnValueOnce(old);
    h.query.next(convertToParamMap({ declaredServerId: 'sqlserver/alpha' }));
    const fresh = new Subject<
      {
        dbServer: typeof h.summary;
        databasesCount: number;
        lifecycleId?: string;
      }[]
    >();
    h.readDeclarations.mockReturnValueOnce(fresh);
    h.query.next(convertToParamMap({ declaredServerId: 'sqlserver/beta' }));
    old.next([
      {
        dbServer: h.summary,
        databasesCount: 0,
        lifecycleId: 'sqlserver/alpha',
      },
    ]);
    expect(h.component.canManage()).toBe(false);
    fresh.next([
      {
        dbServer: h.summary,
        databasesCount: 0,
        lifecycleId: 'sqlserver/alpha',
      },
      { dbServer: h.summary, databasesCount: 0, lifecycleId: 'sqlserver/beta' },
    ]);
    await h.component.manageServer();
    expect(h.manage.mock.lastCall?.[1]).toEqual({
      kind: 'server',
      id: 'sqlserver/beta',
    });
    const current = h.manage.mock.lastCall?.[3]?.scopeCurrent;
    h.query.next(convertToParamMap({ declaredServerId: 'sqlserver/alpha' }));
    expect(current?.()).toBe(false);
    h.account.next({ status: 'authenticated', user: { uid: 'other' } });
    await h.component.manageServer();
    expect(h.manage).toHaveBeenCalledOnce();
    h.project.next({ ...h.project.value, projectId: 'foreign' });
    fresh.next([
      { dbServer: h.summary, databasesCount: 0, lifecycleId: 'sqlserver/beta' },
    ]);
    expect(h.component.canManage()).toBe(false);
  });
  it('retains the declared file path in its UI key while presenting lifecycle unavailable and fencing a changed selector', async () => {
    const h = await setup('/data/native.db');
    expect(h.component.dbServer()).toEqual({
      driver: 'sqlserver',
      host: 'db1',
      path: '/data/native.db',
    });
    expect({
      enabled: h.component.canManage(),
      error: h.component.declarationError(),
    }).toEqual({ enabled: true, error: '' });
    await h.component.manageServer();
    expect(h.manage.mock.calls[0][1]).toEqual({
      kind: 'server',
      id: 'sqlserver/db1///data/native.db',
    });
    expect(h.manage.mock.calls[0][3]?.unavailableReason).toBe(
      PROJECT_SERVER_LIFECYCLE_UNAVAILABLE,
    );
    h.query.next(convertToParamMap({ serverPath: '/data/other.db' }));
    await h.component.manageServer();
    expect(h.manage).toHaveBeenCalledOnce();
  });
  it('uses an owning native definition ID for direct archive review and fences a changed owning identity', async () => {
    const h = await setup();
    h.declarations.next([
      {
        dbServer: h.summary,
        databasesCount: 0,
        lifecycleId: 'sqlserver/sqlserver:db1',
      },
    ]);
    await h.component.manageServer();
    expect(h.manage).toHaveBeenCalledWith(
      h.project.value,
      { kind: 'server', id: 'sqlserver/sqlserver:db1' },
      'db1',
      expect.objectContaining({ unavailableReason: undefined }),
    );
    const current = h.manage.mock.calls[0][3]?.scopeCurrent;
    expect(current?.()).toBe(true);
    h.declarations.next([
      {
        dbServer: h.summary,
        databasesCount: 0,
        lifecycleId: 'sqlserver/another-definition',
      },
    ]);
    expect(current?.()).toBe(false);
  });
  it('requires a successful declaration read before managing the exact project-wide server', async () => {
    const h = await setup();
    await h.component.manageServer();
    expect(h.manage).toHaveBeenCalledWith(
      h.project.value,
      { kind: 'server', id: 'sqlserver/db1//' },
      'db1',
      expect.objectContaining({
        scopeCurrent: expect.any(Function),
        unavailableReason: PROJECT_SERVER_LIFECYCLE_UNAVAILABLE,
      }),
    );
    const current = h.manage.mock.calls[0][3]?.scopeCurrent;
    expect(current?.()).toBe(true);
    h.params.next(
      convertToParamMap({ dbDriver: 'sqlserver', dbServerId: 'db2' }),
    );
    expect(current?.()).toBe(false);
    await h.component.manageServer();
    expect(h.manage).toHaveBeenCalledOnce();
    h.declarations.next([{ dbServer: h.summary, databasesCount: 0 }]);
    expect(h.component.canManage()).toBe(false);
  });
  it.each(['account', 'status', 'agent', 'project'] as const)(
    'rejects the old declaration immediately when %s changes',
    async (kind) => {
      const h = await setup();
      if (kind === 'agent') h.security.set('agent-b');
      else if (kind === 'project')
        h.project.next({ ...h.project.value, branch: 'other' });
      else
        h.account.next({
          status: kind === 'status' ? 'pending' : 'authenticated',
          user: { uid: kind === 'account' ? 'bob' : 'alice' },
        });
      await h.component.manageServer();
      expect(h.manage).not.toHaveBeenCalled();
    },
  );
});

describe('DbserverPage', () => {
  let component: DbserverPageComponent;
  let fixture: ComponentFixture<DbserverPageComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DbserverPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        provideMockErrorLogger(),
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: of({ get: () => null }),
            paramMap: of({ get: () => null }),
            snapshot: { paramMap: { get: () => null } },
          },
        },
        {
          provide: DbServerService,
          useValue: {
            getDbServers: vi.fn(() => of([])),
            getDbServerSummary: vi.fn(),
            getServerDatabases: vi.fn(),
          },
        },
        {
          provide: ProjectContextService,
          useValue: {
            current$: of(undefined),
            current: undefined,
            setCurrent: vi.fn(),
          },
        },
      ],
    })
      .overrideComponent(DbserverPageComponent, {
        set: {
          imports: [],
          template: '',
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          providers: [],
        },
      })
      .compileComponents();

    fixture = TestBed.createComponent(DbserverPageComponent);
    component = fixture.componentInstance;
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});

/**
 * Regression for the same "Loading..." bug class the founder reported
 * (2026-09-10) — same fix already established in
 * pages/signed-in/project/project-page.component.ts (PR #95), now guarded
 * fleet-wide by tools/check-zoneless-fields.mjs. `loadingSummary`,
 * `dbServerSummary`, and `envs` used to be plain fields, written from
 * inside `.subscribe()` callbacks. This app runs
 * `provideZonelessChangeDetection()` (apps/datatug-app/src/main.ts), so a
 * plain-field write from an async callback never schedules a repaint on
 * its own — the page's own template has TWO literal "Loading..."
 * placeholders (Environments card and Databases > Known tab) that, before
 * this fix, would never be replaced once the real DB server summary
 * arrived.
 *
 * Uses `Subject`s, not `of(...)`, so the values arrive strictly after the
 * initial render — matching real HTTP/nav-context timing — and never calls
 * `fixture.detectChanges()` again afterwards, relying only on
 * `fixture.whenStable()` to prove the signal writes alone re-render the
 * page with no manual intervention.
 */
describe('DbserverPage replaces "Loading..." once the summary arrives (zoneless)', () => {
  let fixture: ComponentFixture<DbserverPageComponent>;
  let current$: Subject<unknown>;
  let getDbServerSummary$: Subject<IDbServerSummary>;
  let getServerDatabases$: Subject<IDbCatalogSummary[]>;

  beforeEach(async () => {
    current$ = new Subject<unknown>();
    getDbServerSummary$ = new Subject<IDbServerSummary>();
    getServerDatabases$ = new Subject<IDbCatalogSummary[]>();

    await TestBed.configureTestingModule({
      imports: [DbserverPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        provideMockErrorLogger(),
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: of({ get: () => null }),
            paramMap: of({
              get: (key: string) =>
                key === 'dbServerId'
                  ? 'db1'
                  : key === 'dbDriver'
                    ? 'sqlserver'
                    : null,
            }),
            snapshot: { paramMap: { get: () => null } },
          },
        },
        {
          provide: DbServerService,
          useValue: {
            getDbServers: vi.fn(() => of([])),
            getDbServerSummary: vi.fn(() => getDbServerSummary$.asObservable()),
            getServerDatabases: vi.fn(() => getServerDatabases$.asObservable()),
          },
        },
        {
          provide: ProjectContextService,
          useValue: {
            current$: current$.asObservable(),
            current: undefined,
            setCurrent: vi.fn(),
          },
        },
      ],
    })
      // Without this, `DbServerService` resolves through the component's
      // own `DatatugServicesUnsortedModule` import (nearer in the injector
      // chain than this TestBed-level mock) instead of the mock above,
      // constructing the REAL service and its full dependency chain
      // (`ProjectService` -> `DatatugStoreServiceFactory` ->
      // `DatatugStoreFirestoreService` -> `Firestore`, none of which are
      // provided here) — `NG0201: No provider found for Firestore`. Blanking
      // the component's own `imports` forces every dependency to resolve
      // from this TestBed's own providers instead, matching the file's
      // other `describe` block.
      .overrideComponent(DbserverPageComponent, {
        set: {
          imports: [],
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
        },
      })
      .compileComponents();

    fixture = TestBed.createComponent(DbserverPageComponent);
  });

  it('replaces the Loading... placeholder with the DB server summary once it arrives, with no explicit detectChanges()', async () => {
    fixture.detectChanges(); // initial render — nothing has arrived yet
    expect(fixture.nativeElement.innerHTML).toContain('Loading...');

    const summary: IDbServerSummary = {
      host: 'db1',
      driver: 'sqlserver',
      databases: [{ id: 'AdventureWorks', environments: ['prod'] }],
    };

    // Both arrive strictly after the initial render — no detectChanges()
    // call between this and the assertions below; only whenStable().
    current$.next({ id: 'target-1' });
    getDbServerSummary$.next(summary);
    await fixture.whenStable();

    expect(fixture.nativeElement.innerHTML).not.toContain('Loading...');
    expect(fixture.nativeElement.innerHTML).toContain('AdventureWorks');
    expect(fixture.nativeElement.innerHTML).toContain('prod');
  });

  it('shows the unique environment names and count from the loaded summary', async () => {
    fixture.detectChanges();
    current$.next({ id: 'target-1' });
    getDbServerSummary$.next({
      host: 'db1',
      driver: 'sqlserver',
      databases: [
        { id: 'Orders', environments: ['prod', 'staging'] },
        { id: 'Invoices', environments: ['prod'] },
      ],
    });
    await fixture.whenStable();

    const environments = [
      ...fixture.nativeElement.querySelectorAll('ion-card'),
    ].find((card: HTMLElement) =>
      card
        .querySelector('ion-item-divider')
        ?.textContent?.includes('Environments'),
    ) as HTMLElement;
    expect(
      environments
        .querySelector('ion-item-divider ion-badge')
        ?.textContent?.trim(),
    ).toBe('2');
    expect(
      [...environments.querySelectorAll('ion-item ion-label')].map(
        (label: Element) => label.textContent?.trim(),
      ),
    ).toEqual(['prod', 'staging']);
    expect(environments.textContent).not.toContain('Local');
  });

  it('explains empty environments and shows other catalogs without an inert Add action', async () => {
    const component = fixture.componentInstance;
    fixture.detectChanges();
    current$.next({ id: 'target-1' });
    getDbServerSummary$.next({
      host: 'db1',
      driver: 'sqlserver',
      databases: [],
    });
    getServerDatabases$.next([{ name: 'Warehouse' }]);
    await fixture.whenStable();

    expect(fixture.nativeElement.textContent).toContain(
      'This server is not assigned to an environment in this project.',
    );
    component.tab = 'unknown';
    fixture.changeDetectorRef.markForCheck();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Warehouse');
    expect(
      fixture.nativeElement.querySelector('ion-button[title="Add to project"]'),
    ).toBeNull();
  });

  it('explains when the server has no other databases', async () => {
    const component = fixture.componentInstance;
    fixture.detectChanges();
    current$.next({ id: 'target-1' });
    getDbServerSummary$.next({
      host: 'db1',
      driver: 'sqlserver',
      databases: [],
    });
    getServerDatabases$.next([]);
    await fixture.whenStable();

    component.tab = 'unknown';
    fixture.changeDetectorRef.markForCheck();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain(
      'No other databases found on this server.',
    );
  });
});

/**
 * S161 — root cause: `route.paramMap` (-> `dbServer` signal) and
 * `projectContextService.current$` (-> `loadData()`) used to be two
 * independent `constructor()` subscriptions. `loadData()` ran off
 * `current$` alone and read `this.dbServer()`'s value at that instant —
 * whichever stream happened to deliver first decided the outcome. This test
 * reproduces the losing order directly: `paramMap` as a `Subject` that has
 * not emitted yet (asserted via a first check straight after construction),
 * and `current$` as an already-resolved, synchronously-replaying
 * `BehaviorSubject`-like source — the realistic "already in this
 * GitHub-store project" case for both an in-app nav from the Servers list
 * and a cold top-level load where a resolver upstream set the project
 * context before this route activated. On unfixed code, `current$`'s
 * synchronous replay ran `loadData()` while `dbServer` was still
 * `undefined`, so `loadSummary()`/`loadCatalogs()`'s own
 * `if (!dbServer) return;` guard exited silently — no HTTP call, no
 * `.subscribe()` error callback, and nothing ever reran `loadData()` once
 * `paramMap` did emit — `loadingSummary`/`loadingCatalogs` stuck at their
 * initial `true` forever, matching the founder's live-introspection
 * findings (S161 brief): neither `next` nor `error` fired, no
 * `dbserver-summary`/`dbserver-databases` request, no
 * `ErrorLoggerService.logError` entry, both cards permanently "Loading...".
 *
 * `DbServerService` here mirrors its own GitHub-store guard
 * (`db-server.service.ts`): `getDbServerSummary()`/`getServerDatabases()`
 * reject with exactly `new Error(GITHUB_DBSERVER_DETAIL_MESSAGE)`, never
 * issuing an HTTP call.
 */
describe('DbserverPage on a GitHub-store project (S161)', () => {
  let component: DbserverPageComponent;
  let fixture: ComponentFixture<DbserverPageComponent>;
  let paramMap$: Subject<{ get: (key: string) => string | null }>;
  let logError: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    paramMap$ = new Subject();
    logError = vi.fn();

    await TestBed.configureTestingModule({
      imports: [DbserverPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        {
          provide: ErrorLogger,
          useValue: { logError, logErrorHandler: vi.fn(() => vi.fn()) },
        },
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: of({ get: () => null }),
            // Deliberately NOT yet emitted at `TestBed.createComponent()`
            // time — the losing side of the race (see doc comment above).
            paramMap: paramMap$.asObservable(),
            snapshot: { paramMap: { get: () => null } },
          },
        },
        {
          provide: DbServerService,
          useValue: {
            getDbServers: vi.fn(() => of([])),
            getDbServerSummary: vi.fn(() =>
              throwError(() => new Error(GITHUB_DBSERVER_DETAIL_MESSAGE)),
            ),
            getServerDatabases: vi.fn(() =>
              throwError(() => new Error(GITHUB_DBSERVER_DETAIL_MESSAGE)),
            ),
          },
        },
        {
          provide: ProjectContextService,
          useValue: {
            // Already resolved and replays synchronously on subscribe —
            // the winning side of the race.
            current$: of({ storeId: 'github.com', projectId: 'demo' }),
            current: { storeId: 'github.com', projectId: 'demo' },
            setCurrent: vi.fn(),
          },
        },
      ],
    })
      .overrideComponent(DbserverPageComponent, {
        set: { imports: [], schemas: [CUSTOM_ELEMENTS_SCHEMA] },
      })
      .compileComponents();

    fixture = TestBed.createComponent(DbserverPageComponent);
    component = fixture.componentInstance;
  });

  it('stops loading and shows the read-only notice once dbServerId/dbDriver arrive, instead of loading forever', async () => {
    fixture.detectChanges(); // current$ replays synchronously here

    // dbServerId/dbDriver route params — sqlite3's host-less placeholder id
    // (S160, DB_SERVER_ID_NO_HOST) — arrive strictly after the initial
    // render, matching real Router/nav timing.
    paramMap$.next({
      get: (key: string) =>
        key === 'dbServerId' ? '-' : key === 'dbDriver' ? 'sqlite3' : null,
    });
    await fixture.whenStable();

    expect(component.loadingSummary()).toBe(false);
    expect(component.loadingCatalogs()).toBe(false);
    expect(component.readOnlyNotice()).toBe(GITHUB_DBSERVER_DETAIL_MESSAGE);

    // `.textContent`, not `.innerHTML` — the message's own literal
    // `<path>` (backtick-quoted in `GITHUB_DBSERVER_DETAIL_MESSAGE`) comes
    // back HTML-entity-escaped (`&lt;path&gt;`) in serialized markup even
    // though it renders correctly as text in a real browser.
    const text = fixture.nativeElement.textContent as string;
    expect(text).not.toContain('Loading...');
    // Rendered twice — once in the Environments card, once in the
    // Databases > Known tab (both loaders hit the identical GitHub guard).
    expect(
      text.split(GITHUB_DBSERVER_DETAIL_MESSAGE).length - 1,
    ).toBeGreaterThanOrEqual(2);

    // Expected, not-a-bug outcome — no error toast for this case; real
    // errors still go through ErrorLogger (untouched by this fix).
    expect(logError).not.toHaveBeenCalled();
  });

  it('passes "(no host)" as the page title for the host-less sqlite3 placeholder', async () => {
    // `<sneat-datatug-page-title>` itself isn't instantiated under this
    // TestBed's `overrideComponent({ imports: [] })` (needed so
    // `DbServerService` et al. resolve from this file's own mocks rather
    // than the component's real `DatatugServicesUnsortedModule` import,
    // see the "replaces Loading..." describe block's own comment above) —
    // Angular still sets the `[pageTitle]` property binding directly on the
    // plain DOM element under `CUSTOM_ELEMENTS_SCHEMA`, so it's readable
    // straight off the element without the child component ever rendering.
    fixture.detectChanges();
    paramMap$.next({
      get: (key: string) =>
        key === 'dbServerId' ? '-' : key === 'dbDriver' ? 'sqlite3' : null,
    });
    await fixture.whenStable();

    const titleEl = fixture.nativeElement.querySelector(
      'sneat-datatug-page-title',
    ) as { pageTitle?: string };
    expect(titleEl.pageTitle).toBe('DB server: (no host)');
  });
});
