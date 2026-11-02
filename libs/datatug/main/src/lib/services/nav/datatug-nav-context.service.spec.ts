import { TestBed } from '@angular/core/testing';
import { Component } from '@angular/core';
import { NavigationEnd, Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { githubProjectMatcher } from '../../routes/github-project-routes';
import { datatugProjectRoutes } from '../../routes/datatug-routing-proj';
import { incidentProjectRouteScope } from '../../incidents/incident-navigation';
import { resolveIncidentRouteScope } from '../../incidents/incident-route-context';
import { ErrorLogger } from '@sneat/core';
import { NEVER, Observable, Subject, map, of, throwError } from 'rxjs';
import {
  emitAuthRestore,
  emitAuthTokenRefresh,
} from '../../testing/firebase-auth-sequences.spec-helper';
import { SUMMARY_READ_TIMEOUT_MS } from '../project/shared-project-summary.service';
import { parseDatatugStoreRef } from '../../nav/nav-models';

import { DatatugNavContextService } from './datatug-nav-context.service';
import { AppContextService } from '../../core/services/app-context.service';
import { ProjectContextService } from '../project/project-context.service';
import { ProjectService } from '../project/project.service';
import { EnvironmentService } from '../unsorted/environment.service';
import { provideMockErrorLogger } from '../../testing/error-logger.spec-helper';

describe('configured project database tables keep their owning route context', () => {
  const projectUrl = '/store/http-127.0.0.1:55023/project/datatug-demo-project';
  const ref = {
    storeId: 'http-127.0.0.1:55023',
    projectId: 'datatug-demo-project',
  };

  function boot(page: string, projectAddress = projectUrl) {
    sessionStorage.clear();
    window.history.replaceState({}, '', projectAddress + page);
    const events = new Subject<NavigationEnd>();
    const full = new Subject<{ environments: { id: string }[] }>();
    const getFull = vi.fn(() => full);
    const getEnvSummary = vi.fn(() => NEVER);
    const logError = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        DatatugNavContextService,
        {
          provide: AppContextService,
          useValue: { currentApp: of({ appCode: 'datatug' }) },
        },
        {
          provide: ProjectContextService,
          useValue: {
            current: undefined,
            current$: of(undefined),
            setCurrent: vi.fn(),
          },
        },
        { provide: Router, useValue: { events, navigate: vi.fn() } },
        {
          provide: ProjectService,
          useValue: {
            watchProjectSummary: vi.fn(() => NEVER),
            watchProjectSummaryStatus: vi.fn(() => NEVER),
            getFull,
          },
        },
        { provide: EnvironmentService, useValue: { getEnvSummary } },
        {
          provide: ErrorLogger,
          useValue: { logError, logErrorHandler: vi.fn(() => vi.fn()) },
        },
      ],
    });
    const service = TestBed.inject(DatatugNavContextService);
    const seen: Record<string, unknown> = {};
    service.currentProject.subscribe((p) => (seen['project'] = p));
    service.currentEnv.subscribe((e) => (seen['env'] = e));
    service.currentEnvDb.subscribe((db) => (seen['db'] = db));
    service.currentEnvDbTable.subscribe((table) => (seen['table'] = table));
    return {
      seen,
      getFull,
      getEnvSummary,
      logError,
      full,
      go(page: string) {
        const url = projectAddress + page;
        window.history.replaceState({}, '', url);
        events.next(new NavigationEnd(1, url, url));
      },
    };
  }

  it.each(['artists%2Fartists_with_albums', 'artists/artists_with_albums'])(
    'cold Cloud query %s retains its Space/project context',
    (id) => {
      const cloud = '/space/space1/store/firestore/project/copied-project';
      const state = boot(
        `/query/${id}?id=artists%2Fartists_with_albums&editor=text`,
        cloud,
      );
      expect(state.seen['project']).toMatchObject({
        ref: {
          storeId: 'firestore',
          projectId: 'copied-project',
          spaceID: 'space1',
        },
      });
      expect(state.seen['env']).toBeUndefined();
      expect(state.getFull).not.toHaveBeenCalled();
      expect(state.getEnvSummary).not.toHaveBeenCalled();
      state.go(
        '/query/artists/artists_with_albums?id=artists%2Fartists_with_albums&editor=text',
      );
      expect(state.seen['project']).toMatchObject({
        ref: {
          storeId: 'firestore',
          projectId: 'copied-project',
          spaceID: 'space1',
        },
      });
      expect(state.logError).not.toHaveBeenCalled();
    },
  );

  it.each([
    '/database/chinook-postgresql/table/Album',
    '/database/chinook-postgresql/table/My%20Orders?schema=sales&projectApi=local&branch=main',
    '/browser-db/chinook-connection/table/Album',
  ])('cold-loads %s without an environment-table lookup', (page) => {
    const state = boot(page);
    expect(state.seen['project']).toMatchObject({ ref });
    expect(state.seen['env']).toBeUndefined();
    expect(state.seen['db']).toEqual({ id: '' });
    expect(state.seen['table']).toBeUndefined();
    expect(state.getFull).not.toHaveBeenCalled();
    expect(state.getEnvSummary).not.toHaveBeenCalled();
    expect(state.logError).not.toHaveBeenCalled();
    if (page.includes('projectApi='))
      expect(state.seen['project']).toMatchObject({
        ref: { ...ref, projectApi: 'local', branch: 'main' },
      });
  });

  it('retains explicit environment/table validation and the exact project/database identity', () => {
    const state = boot('/env/local/db/chinook/table/Album?schema=public');
    expect(state.getFull).toHaveBeenCalledExactlyOnceWith(ref);
    expect(state.getEnvSummary).toHaveBeenCalledExactlyOnceWith(ref, 'local');
    expect(state.seen['env']).toMatchObject({ id: 'local' });
    expect(state.seen['db']).toEqual({ id: 'chinook' });
    expect(state.seen['table']).toEqual({ name: 'Album', schema: 'public' });
    state.full.next({ environments: [{ id: 'local' }] });
    expect(state.logError).not.toHaveBeenCalled();
  });

  it('still reports a genuinely unknown explicit environment', () => {
    const state = boot('/env/missing/db/chinook/table/Album');
    expect(state.getFull).toHaveBeenCalledExactlyOnceWith(ref);
    state.full.next({ environments: [] });
    expect(state.logError).toHaveBeenCalledExactlyOnceWith(
      'unknown environment: missing',
    );
  });

  it('clears legacy table context and ignores its late metadata on configured-table navigation', () => {
    const state = boot('/env/local/db/old-database/table/Album');
    expect(state.seen['table']).toMatchObject({ name: 'Album' });
    state.go('/database/chinook-postgresql/table/Album');
    expect(state.seen['project']).toMatchObject({ ref });
    expect(state.seen['db']).toEqual({ id: '' });
    expect(state.seen['table']).toBeUndefined();
    expect(state.getFull).toHaveBeenCalledExactlyOnceWith(ref);
    state.full.next({ environments: [] });
    expect(state.logError).not.toHaveBeenCalled();
  });
});
/**
 * A ProjectService stand-in for the summary watch: `watchProjectSummary` as given, and the status stream the
 * navigation context reads, derived from it (a summary is `ready`, an empty emission `pending`).
 */
function summaries(
  watch: (ref: never) => Observable<unknown>,
): Record<string, unknown> {
  return {
    watchProjectSummary: watch,
    watchProjectSummaryStatus: (ref: never) =>
      (watch(ref) ?? NEVER).pipe(
        map((summary) =>
          summary ? { status: 'ready', summary } : { status: 'pending' },
        ),
      ),
  };
}

describe('project Incident routes with the real router and navigation context', () => {
  @Component({ selector: 'sneat-incident-route-test', template: '' })
  class RoutePage {}

  async function boot(initialUrl?: string) {
    window.history.replaceState({}, '', '/');
    const incidents = datatugProjectRoutes.find((r) => r.path === 'incidents');
    if (!incidents?.children)
      throw new Error('Missing project Incident routes');
    // Keep the production matcher and Incident route tree; replace only page
    // rendering so network-backed page providers cannot mask context behavior.
    const children = [
      {
        ...incidents,
        children: incidents.children.map((route) => {
          const page = { ...route, component: RoutePage };
          delete page.loadComponent;
          return page;
        }),
      },
    ];
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { matcher: githubProjectMatcher, children },
          { path: 'store/:storeId/project/:projectId', children },
          { path: '**', component: RoutePage },
        ]),
        DatatugNavContextService,
        {
          provide: AppContextService,
          useValue: { currentApp: of({ appCode: 'datatug' }) },
        },
        {
          provide: ProjectContextService,
          useValue: {
            current: undefined,
            current$: of(undefined),
            setCurrent: vi.fn(),
          },
        },
        {
          provide: ProjectService,
          useValue: {
            ...summaries(vi.fn(() => NEVER)),
            getFull: vi.fn(() => NEVER),
          },
        },
        {
          provide: EnvironmentService,
          useValue: { getEnvSummary: vi.fn(() => NEVER) },
        },
        provideMockErrorLogger(),
      ],
    });
    const service = TestBed.inject(DatatugNavContextService);
    let project: unknown;
    let store: string | undefined;
    let environment: string | undefined;
    service.currentProject.subscribe((value) => (project = value));
    service.currentStoreId.subscribe((value) => (store = value));
    service.currentEnv.subscribe((value) => (environment = value?.id));
    const harness = await RouterTestingHarness.create(initialUrl);
    return {
      harness,
      router: TestBed.inject(Router),
      project: () => project,
      store: () => store,
      environment: () => environment,
    };
  }

  beforeEach(() => sessionStorage.clear());

  it.each([
    ['agent', 'http-localhost:8989', 'http-other:8989', 'agentStoreId'],
    ['project', 'demo', 'other', 'project'],
    ['environment', 'local', 'other', 'environment'],
    ['storeId', 'ops', 'other', 'storeId'],
  ])(
    'rejects repeated %s instead of disagreeing with Angular request scope or restoring saved environment',
    async (key, own, foreign, field) => {
      const base = '/store/http-localhost:8989/project/demo/incidents';
      const valid = {
        agent: 'http-localhost:8989',
        storeId: 'ops',
        project: 'demo',
        environment: 'local',
      };
      const app = await boot(`${base}?${new URLSearchParams(valid)}`);
      expect(app.environment()).toBe('local');
      for (const values of [
        [foreign, own],
        [own, foreign],
        [own, own],
      ]) {
        const query = new URLSearchParams(valid);
        query.delete(key);
        values.forEach((value) => query.append(key, value));
        const url = `${base}?${query}`;
        await app.harness.navigateByUrl(url);
        let leaf = app.router.routerState.snapshot.root;
        while (leaf.firstChild) leaf = leaf.firstChild;
        // This is the actual ActivatedRoute query map read by Incident pages:
        // Angular preserves both values and resolves the first one.
        expect(leaf.queryParamMap.getAll(key)).toEqual(values);
        expect(leaf.queryParamMap.get(key)).toBe(values[0]);
        expect(resolveIncidentRouteScope(leaf.queryParamMap, {})).toMatchObject(
          { [field]: values[0] },
        );
        expect(incidentProjectRouteScope(url)).toBeUndefined();
        expect(app.environment()).toBeUndefined();
      }
    },
  );

  it.each(['', '/new', '/ops/INC-1', '/ops/INC-1/record'])(
    'restores the complete Incident environment on a fresh-tab cold load of %s',
    async (page) => {
      const app = await boot(
        `/store/http-localhost:8989/project/demo/incidents${page}?agent=http-localhost:8989&storeId=ops&project=demo&environment=local`,
      );
      expect(app.environment()).toBe('local');
      expect(app.project()).toMatchObject({
        ref: { storeId: 'http-localhost:8989', projectId: 'demo' },
      });
    },
  );

  it.each([
    '',
    'agent=http-localhost:8989&storeId=ops&project=demo',
    'agent=http-other:8989&storeId=ops&project=demo&environment=local',
    'agent=http-localhost:8989&storeId=ops&project=other&environment=local',
    'agent=http-localhost:8989&storeId=other&project=demo&environment=local',
  ])(
    'does not revive a saved environment for missing or mismatched Incident scope %s',
    async (query) => {
      const app = await boot(
        '/store/http-localhost:8989/project/demo/incidents/ops/INC-1?agent=http-localhost:8989&storeId=ops&project=demo&environment=previous',
      );
      expect(app.environment()).toBe('previous');
      await app.harness.navigateByUrl(
        `/store/http-localhost:8989/project/demo/incidents/ops/INC-1?${query}`,
      );
      expect(app.environment()).toBeUndefined();
    },
  );

  it.each([
    ['/project/github.com/owner/repo', 'github.com', 'repo@owner@'],
    [
      '/project/github.com/owner/repo/tree/feature/folder/-',
      'github.com',
      'repo@owner@folder@feature',
    ],
    ['/store/http-localhost:8989/project/demo', 'http-localhost:8989', 'demo'],
  ])(
    'keeps the owning project through the Incident journey at %s',
    async (base, storeId, projectId) => {
      const app = await boot();
      for (const page of ['', '/new', '/ops/INC-1', '/ops/INC-1/record']) {
        await app.harness.navigateByUrl(
          `${base}/incidents${page}?projectApi=cloud&branch=develop`,
        );
        expect(app.project()).toMatchObject({
          ref: { storeId, projectId, projectApi: 'cloud', branch: 'develop' },
        });
        expect(app.store()).toBe(storeId);
      }
      let leaf = app.router.routerState.snapshot.root;
      while (leaf.firstChild) leaf = leaf.firstChild;
      expect(leaf.paramMap.get('storeId')).toBe('ops');
    },
  );

  it('selects the project on a cold detail load after routing has resolved', async () => {
    const app = await boot(
      '/project/github.com/owner/repo/incidents/ops/INC-1',
    );
    expect(app.project()).toMatchObject({
      ref: { storeId: 'github.com', projectId: 'repo@owner@' },
    });
  });

  it('clears the project for an unresolved handoff rather than borrowing an earlier project', async () => {
    const app = await boot();
    await app.harness.navigateByUrl('/project/github.com/owner/repo/incidents');
    expect(app.project()).toBeDefined();
    await app.harness.navigateByUrl(
      '/project/github.com/owner/repo/chat?agent=github.com&storeId=ops&project=repo%40owner%40&environment=local',
    );
    expect(app.project()).toBeUndefined();
    expect(app.store()).toBeUndefined();
    expect(app.environment()).toBeUndefined();
  });
});

describe('DatatugNavContextService', () => {
  let service: DatatugNavContextService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        DatatugNavContextService,
        { provide: AppContextService, useValue: { currentApp: of(undefined) } },
        {
          provide: ProjectContextService,
          useValue: {
            current: undefined,
            setCurrent: vi.fn(),
            current$: of(undefined),
          },
        },
        { provide: Router, useValue: { events: of(), navigate: vi.fn() } },
        {
          provide: ProjectService,
          useValue: { ...summaries(vi.fn()), getFull: vi.fn() },
        },
        { provide: EnvironmentService, useValue: { getEnvSummary: vi.fn() } },
        provideMockErrorLogger(),
      ],
    });
    service = TestBed.inject(DatatugNavContextService);
  });

  it('should be created', () => {
    expect(service).toBeTruthy();
  });
});

/**
 * Regression (lane S92, journey J3): a query page reached without an
 * `/env/:id` path segment or `?env=` query param (the context panel's "open
 * a query" hand-off, or a direct/reloaded navigation to `/query/:id` — this
 * app never puts environment info in either place for that route) used to
 * unconditionally clear `currentEnv` to `undefined`. `InvestigationContextService`
 * scopes its basket by `{agentUrl, project, environment, securityContextId}`,
 * so an `undefined` environment opens an always-empty scope — a value added
 * to context on an `/env/local/...` page could never be found again from the
 * query page, even though the real basket was still sitting in
 * `sessionStorage` under `environment: 'local'`. Confirmed live: the query
 * page's Parameters card said "required — no value supplied" instead of
 * "Customer.ID · from context", for exactly this reason (traced with a
 * temporary debug log on `QueryPageComponent.syncScopeAndBindings()`:
 * `environment` was `undefined` on every call).
 */
describe('DatatugNavContextService — environment persists across a reload with no /env/ in the URL', () => {
  function configureAndCreate() {
    TestBed.configureTestingModule({
      providers: [
        DatatugNavContextService,
        {
          provide: AppContextService,
          useValue: { currentApp: of({ appCode: 'datatug' }) },
        },
        {
          provide: ProjectContextService,
          useValue: {
            current: undefined,
            setCurrent: vi.fn(),
            current$: of(undefined),
          },
        },
        { provide: Router, useValue: { events: of(), navigate: vi.fn() } },
        {
          provide: ProjectService,
          useValue: {
            ...summaries(vi.fn(() => of(undefined))),
            getFull: vi.fn(),
          },
        },
        {
          provide: EnvironmentService,
          useValue: { getEnvSummary: vi.fn(() => of(undefined)) },
        },
        provideMockErrorLogger(),
      ],
    });
    return TestBed.inject(DatatugNavContextService);
  }

  const storeId = 'localhost:8989';
  const projectId = 'datatug-demo-project';

  beforeEach(() => {
    sessionStorage.clear();
  });

  it('persists and then falls back to the last environment resolved for this store+project', () => {
    // "the user is on the Customer table, in env=local" — a URL that names
    // the environment explicitly.
    window.history.replaceState(
      {},
      '',
      `/store/${storeId}/project/${projectId}/env/local/db/chinook-local/table/main.Customer`,
    );
    const first = configureAndCreate();
    let firstEnvId: string | undefined;
    first.currentEnv.subscribe((env) => (firstEnvId = env?.id));
    expect(firstEnvId).toBe('local');

    // "a full reload straight onto the query page" — a *different* service
    // instance (a fresh app boot, matching a real reload), with a URL that
    // names neither an `/env/:id` segment nor a `?env=` query param.
    TestBed.resetTestingModule();
    window.history.replaceState(
      {},
      '',
      `/store/${storeId}/project/${projectId}/query/customer-purchases-by-genre?id=customer-purchases-by-genre`,
    );
    const second = configureAndCreate();
    let secondEnvId: string | undefined;
    second.currentEnv.subscribe((env) => (secondEnvId = env?.id));

    expect(secondEnvId).toBe('local');
  });

  it('still clears to undefined when nothing was ever persisted for this store+project', () => {
    window.history.replaceState(
      {},
      '',
      `/store/${storeId}/project/${projectId}/query/customer-purchases-by-genre?id=customer-purchases-by-genre`,
    );
    const service = configureAndCreate();
    let envId: string | undefined = 'not-yet-read';
    service.currentEnv.subscribe((env) => (envId = env?.id));

    expect(envId).toBeUndefined();
  });

  it('selects a default environment without remembering it for the tab (demo walk item 2)', () => {
    window.history.replaceState(
      {},
      '',
      `/store/${storeId}/project/${projectId}/query/albums_by_title?id=albums/albums_by_title`,
    );
    const service = configureAndCreate();
    const key = `datatug:lastEnv:${storeId}:${projectId}`;
    let envId: string | undefined;
    service.currentEnv.subscribe((env) => (envId = env?.id));

    // A query page's own default: selected for this page only.
    service.setCurrentEnvironment('local', { persist: false });
    expect(envId).toBe('local');
    expect(sessionStorage.getItem(key)).toBeNull();

    // The next query page opens with no environment, not the one the last page defaulted to.
    TestBed.resetTestingModule();
    window.history.replaceState(
      {},
      '',
      `/store/${storeId}/project/${projectId}/query/orders-by-customer?id=northwind/orders-by-customer`,
    );
    const next = configureAndCreate();
    let nextEnvId: string | undefined = 'local';
    next.currentEnv.subscribe((env) => (nextEnvId = env?.id));
    expect(nextEnvId).toBeUndefined();

    // A visitor's own choice is still remembered.
    next.setCurrentEnvironment('dev');
    expect(sessionStorage.getItem(key)).toBe('dev');
  });

  it('forgets the persisted environment when the user clears it', () => {
    window.history.replaceState(
      {},
      '',
      `/store/${storeId}/project/${projectId}/env/local`,
    );
    const service = configureAndCreate();
    const key = `datatug:lastEnv:${storeId}:${projectId}`;
    expect(sessionStorage.getItem(key)).toBe('local');

    service.clearCurrentEnvironment();

    expect(sessionStorage.getItem(key)).toBeNull();
    let clearedEnvId: string | undefined = 'local';
    service.currentEnv.subscribe((env) => (clearedEnvId = env?.id));
    expect(clearedEnvId).toBeUndefined();

    TestBed.resetTestingModule();
    window.history.replaceState(
      {},
      '',
      `/store/${storeId}/project/${projectId}/query/customer-purchases-by-genre?id=customer-purchases-by-genre`,
    );
    const reloaded = configureAndCreate();
    let reloadedEnvId: string | undefined = 'local';
    reloaded.currentEnv.subscribe((env) => (reloadedEnvId = env?.id));
    expect(reloadedEnvId).toBeUndefined();
  });
});

/**
 * G-0: the hand-off address `/project/github.com/<owner>/<repo>/chat` has a `/project/` segment and no
 * `/store/` one. The nav context used to read `github.com` as a project id, fail to resolve any store for it
 * (`storeId is a required parameter`) and log that as an error, which the app showed as a red "Something went
 * wrong" toast (and reported to Sentry) on the holding page. An address with no store has no project.
 */
describe('DatatugNavContextService — a /project/ address with no /store/ segment', () => {
  /** The nav context of a page load at `url`, with every collaborator stubbed. */
  function at(url: string) {
    const logError = vi.fn();
    const getFull = vi.fn(() => of({ environments: [] }));
    window.history.replaceState({}, '', url);
    TestBed.configureTestingModule({
      providers: [
        DatatugNavContextService,
        {
          provide: AppContextService,
          useValue: { currentApp: of({ appCode: 'datatug' }) },
        },
        {
          provide: ProjectContextService,
          useValue: {
            current: undefined,
            setCurrent: vi.fn(),
            current$: of(undefined),
          },
        },
        { provide: Router, useValue: { events: of(), navigate: vi.fn() } },
        {
          provide: ProjectService,
          useValue: {
            ...summaries(vi.fn(() => of(undefined))),
            getFull,
          },
        },
        {
          provide: EnvironmentService,
          useValue: { getEnvSummary: vi.fn(() => of(undefined)) },
        },
        {
          provide: ErrorLogger,
          useValue: { logError, logErrorHandler: vi.fn(() => vi.fn()) },
        },
      ],
    });
    const service = TestBed.inject(DatatugNavContextService);
    const seen: Record<string, unknown> = {};
    service.currentProject.subscribe((p) => (seen['project'] = p));
    service.currentEnv.subscribe((e) => (seen['env'] = e));
    service.currentStoreId.subscribe((id) => (seen['store'] = id));
    service.currentEnvDbTable.subscribe((t) => (seen['table'] = t));
    return { logError, getFull, seen };
  }

  it('has no current project and logs no error', () => {
    const { logError, seen } = at(
      '/project/github.com/datatug/chinook-demo/chat',
    );
    expect(logError).not.toHaveBeenCalled();
    expect(seen['project']).toBeUndefined();
  });

  // A repository (or owner) whose name is the same as a path word the nav context looks for must not be read
  // as a store, an environment or a table: that raised the red "Something went wrong" toast on the holding page.
  it.each([
    '/project/github.com/store/x/chat',
    '/project/github.com/datatug/store/chat',
    '/project/github.com/o/r/tree/store/-/chat',
    '/project/github.com/env/x/chat',
    '/project/github.com/table/x/chat',
    '/project/github.com/o/r/tree/table/-/chat',
    '/Project/GitHub.com/Store/X/Chat',
    '/project/github.com/store/x/chat;a=1',
    '/%70roject/github.com/store/x/chat',
    'http://localhost:3000/project/github.com/store/x/chat',
  ])(
    '%s names no store, project, environment or table, and logs no error',
    (url) => {
      const { logError, getFull, seen } = at(url);
      expect(logError).not.toHaveBeenCalled();
      expect(getFull).not.toHaveBeenCalled();
      expect(seen['store']).toBeUndefined();
      expect(seen['project']).toBeUndefined();
      expect(seen['env']).toBeUndefined();
      expect(seen['table']).toBeUndefined();
    },
  );

  it('still reads a real store and project address as before', () => {
    const { seen } = at('/store/localhost:8989/project/p1/env/local');
    expect(seen['store']).toBe('localhost:8989');
    expect(seen['project']).toMatchObject({
      ref: { projectId: 'p1', storeId: 'localhost:8989' },
    });
    expect(seen['env']).toMatchObject({ id: 'local' });
  });
});

/**
 * The short address of a GitHub project (`/project/github.com/<owner>/<repo>…`, design `demo-as-github-project.md`
 * 3.4), once the short project route has opened it: the side menu and the pages that read the nav context see the
 * same store, project, environment and table as at the old address of the same project. An address that no project
 * route has opened (the hand-off holding page answers the same shape) still names nothing.
 */
describe('DatatugNavContextService — a short GitHub project address opened by the short project route', () => {
  /** The router state of a page whose deepest route has these parameters. */
  const stateWith = (params: Record<string, string>) => ({
    snapshot: {
      root: {
        firstChild: {
          firstChild: {
            paramMap: { get: (name: string) => params[name] ?? null },
          },
        },
      },
    },
  });

  function at(url: string, params?: Record<string, string>) {
    const logError = vi.fn();
    const watchProjectSummary = vi.fn(() => of(undefined));
    window.history.replaceState({}, '', url);
    TestBed.configureTestingModule({
      providers: [
        DatatugNavContextService,
        {
          provide: AppContextService,
          useValue: { currentApp: of({ appCode: 'datatug' }) },
        },
        {
          provide: ProjectContextService,
          useValue: {
            current: undefined,
            setCurrent: vi.fn(),
            current$: of(undefined),
          },
        },
        {
          provide: Router,
          useValue: {
            events: of(),
            navigate: vi.fn(),
            ...(params ? { routerState: stateWith(params) } : {}),
          },
        },
        {
          provide: ProjectService,
          useValue: { ...summaries(watchProjectSummary), getFull: vi.fn() },
        },
        {
          provide: EnvironmentService,
          useValue: { getEnvSummary: vi.fn(() => of(undefined)) },
        },
        {
          provide: ErrorLogger,
          useValue: { logError, logErrorHandler: vi.fn(() => vi.fn()) },
        },
      ],
    });
    const service = TestBed.inject(DatatugNavContextService);
    const seen: Record<string, unknown> = {};
    service.currentProject.subscribe((p) => (seen['project'] = p));
    service.currentEnv.subscribe((e) => (seen['env'] = e));
    service.currentStoreId.subscribe((id) => (seen['store'] = id));
    return { logError, watchProjectSummary, seen };
  }

  beforeEach(() => sessionStorage.clear());

  it.each([
    ['/project/github.com/datatug/chinook-demo', 'chinook-demo@datatug@'],
    ['/project/github.com/datatug/chinook-demo/chat', 'chinook-demo@datatug@'],
    [
      '/project/github.com/o/r/tree/HEAD/demo-project-1/-/queries?tab=shared',
      'r@o@demo-project-1',
    ],
    ['/project/github.com/o/r/tree/v1.0.0/-/chat', 'r@o@@v1.0.0'],
    ['http://localhost:3000/project/github.com/o/r/tree/HEAD/datatug', 'r@o'],
  ])('%s is the project %s of the GitHub store', (url, projectId) => {
    const { logError, watchProjectSummary, seen } = at(url, {
      storeId: 'github.com',
      projectId,
    });
    expect(logError).not.toHaveBeenCalled();
    expect(seen['store']).toBe('github.com');
    expect(seen['project']).toMatchObject({
      ref: { storeId: 'github.com', projectId },
    });
    expect(watchProjectSummary).toHaveBeenCalledWith({
      storeId: 'github.com',
      projectId,
    });
  });

  it('reads an environment of the project from the page, as at the old address', () => {
    const { seen } = at('/project/github.com/o/r/env/local', {
      storeId: 'github.com',
      projectId: 'r@o@',
    });
    expect(seen['store']).toBe('github.com');
    expect(seen['env']).toMatchObject({ id: 'local' });
  });

  it('reads the same project as the old address of it', () => {
    const projectId = 'chinook-demo@datatug@';
    const short = at('/project/github.com/datatug/chinook-demo/chat', {
      storeId: 'github.com',
      projectId,
    });
    const shortProject = short.seen['project'];
    TestBed.resetTestingModule();
    const old = at('/store/github.com/project/chinook-demo@datatug@/chat');
    expect(shortProject).toEqual(old.seen['project']);
    expect(short.seen['store']).toEqual(old.seen['store']);
  });

  it.each([
    [
      'no route has opened it (the holding page answers this address)',
      undefined,
    ],
    [
      'the route that opened it is for another project',
      { storeId: 'github.com', projectId: 'other@o@' },
    ],
    [
      'the route that opened it is for another store',
      { storeId: 'localhost:8989', projectId: 'r@o@' },
    ],
    ['the route that opened it has no project', {}],
  ])('names nothing when %s', (_name, params) => {
    const { logError, watchProjectSummary, seen } = at(
      '/project/github.com/o/r/chat',
      params,
    );
    expect(logError).not.toHaveBeenCalled();
    expect(watchProjectSummary).not.toHaveBeenCalled();
    expect(seen['store']).toBeUndefined();
    expect(seen['project']).toBeUndefined();
  });

  it('names nothing for a /project/ address that is not a project at all', () => {
    const { logError, seen } = at('/project/github.com/o', {
      storeId: 'github.com',
      projectId: 'o@',
    });
    expect(logError).not.toHaveBeenCalled();
    expect(seen['project']).toBeUndefined();
  });
});

/**
 * G-A1c (design `demo-as-github-project.md` 3.4): the nav context reads the store, project and the page after it
 * from an address with `parseProjectUrl`, the one reader of both shapes, not with regular expressions over the whole
 * URL: a query string is no part of an environment or a table, and a name that is a path word is not that word.
 */
describe('DatatugNavContextService — reads the address with parseProjectUrl (G-A1c)', () => {
  function at(url: string, params?: Record<string, string>) {
    const logError = vi.fn();
    window.history.replaceState({}, '', url);
    TestBed.configureTestingModule({
      providers: [
        DatatugNavContextService,
        {
          provide: AppContextService,
          useValue: { currentApp: of({ appCode: 'datatug' }) },
        },
        {
          provide: ProjectContextService,
          useValue: {
            current: undefined,
            setCurrent: vi.fn(),
            current$: of(undefined),
          },
        },
        {
          provide: Router,
          useValue: {
            events: of(),
            navigate: vi.fn(),
            ...(params
              ? {
                  routerState: {
                    snapshot: {
                      root: {
                        firstChild: {
                          paramMap: {
                            get: (name: string) => params[name] ?? null,
                          },
                        },
                      },
                    },
                  },
                }
              : {}),
          },
        },
        {
          provide: ProjectService,
          // A table's project is never answered: the lookup of its metadata is no part of reading the address.
          useValue: {
            ...summaries(vi.fn(() => of(undefined))),
            getFull: vi.fn(() => NEVER),
          },
        },
        // An environment's summary is never answered: reading it is no part of reading the address.
        {
          provide: EnvironmentService,
          useValue: { getEnvSummary: vi.fn(() => NEVER) },
        },
        {
          provide: ErrorLogger,
          useValue: { logError, logErrorHandler: vi.fn(() => vi.fn()) },
        },
      ],
    });
    const service = TestBed.inject(DatatugNavContextService);
    const seen: Record<string, unknown> = {};
    service.currentProject.subscribe((p) => (seen['project'] = p));
    service.currentEnv.subscribe((e) => (seen['env'] = e));
    service.currentStoreId.subscribe((id) => (seen['store'] = id));
    service.currentEnvDb.subscribe((db) => (seen['db'] = db));
    service.currentEnvDbTable.subscribe((t) => (seen['table'] = t));
    return { logError, seen };
  }

  beforeEach(() => sessionStorage.clear());

  it.each([
    // [address, store, project, environment, database, table]
    [
      '/store/localhost:8989/project/p1/env/local/db/chinook-local/table/main.Customer',
      'localhost:8989',
      'p1',
      'local',
      'chinook-local',
      { schema: 'main', name: 'Customer' },
    ],
    [
      // The query string and the fragment are no part of the table.
      '/store/localhost:8989/project/p1/env/local/db/chinook-local/table/main.Customer?tab=1#x',
      'localhost:8989',
      'p1',
      'local',
      'chinook-local',
      { schema: 'main', name: 'Customer' },
    ],
    [
      // The whole URL, as `location.href` has it.
      'http://localhost:3000/store/http-localhost:8989/project/p1/env/local?x=1',
      'http-localhost:8989',
      'p1',
      'local',
      '',
      undefined,
    ],
    [
      // The project, when its id needs percent-encoding, is the project the route carries.
      '/store/localhost:8989/project/my%20project/env/local',
      'localhost:8989',
      'my project',
      'local',
      '',
      undefined,
    ],
    [
      // An old-form GitHub address is the project at its one id.
      '/store/github.com/project/datatug-demo-projects@datatug@demo-project-1/env/local/db/chinook/table/main.Album',
      'github.com',
      'datatug-demo-projects@datatug@demo-project-1',
      'local',
      'chinook',
      { schema: 'main', name: 'Album' },
    ],
    [
      // REQ:table-identity (claude-mod-web-links): a card's link always carries `schema`, which is authoritative,
      // and its segment is the whole table name — a schemaless `Album`, and a SQLite table named `a.b`.
      '/store/http-127.0.0.1:8989/project/demo/env/local/db/chinook/table/Album?schema=#pk=%7B%7D',
      'http-127.0.0.1:8989',
      'demo',
      'local',
      'chinook',
      { schema: '', name: 'Album' },
    ],
    [
      '/store/http-127.0.0.1:8989/project/demo/env/local/db/chinook/table/a.b/records?limit=5&schema=',
      'http-127.0.0.1:8989',
      'demo',
      'local',
      'chinook',
      { schema: '', name: 'a.b' },
    ],
    [
      '/store/http-127.0.0.1:8989/project/demo/env/local/db/pg/table/My%20Orders?schema=sales',
      'http-127.0.0.1:8989',
      'demo',
      'local',
      'pg',
      { schema: 'sales', name: 'My Orders' },
    ],
    [
      '/store/github.com/project/Repo@Org@datatug/env/local',
      'github.com',
      'repo@org',
      'local',
      '',
      undefined,
    ],
  ])('%s', (url, storeId, projectId, envId, dbId, table) => {
    const { logError, seen } = at(url);
    expect(logError).not.toHaveBeenCalled();
    expect(seen['store']).toBe(storeId);
    expect(seen['project']).toMatchObject({ ref: { storeId, projectId } });
    expect(seen['env']).toMatchObject({ id: envId });
    expect(seen['db']).toEqual({ id: dbId });
    expect(seen['table']).toEqual(
      table ? expect.objectContaining(table) : undefined,
    );
  });

  it('reads the page of a short GitHub address, as at the old address of the project', () => {
    const { seen } = at(
      '/project/github.com/o/r/tree/HEAD/d/-/env/local/db/chinook/table/main.Album?x=1',
      { storeId: 'github.com', projectId: 'r@o@d' },
    );
    expect(seen['store']).toBe('github.com');
    expect(seen['project']).toMatchObject({
      ref: { storeId: 'github.com', projectId: 'r@o@d' },
    });
    expect(seen['env']).toMatchObject({ id: 'local' });
    expect(seen['db']).toEqual({ id: 'chinook' });
    expect(seen['table']).toMatchObject({ schema: 'main', name: 'Album' });
  });

  it.each([
    // A store page names its store and no project.
    ['/store/localhost:8989', 'localhost:8989'],
    ['/store/http-localhost:8989', 'http-localhost:8989'],
    ['/store/github.com?x=1', 'github.com'],
    ['/store/a%20b', 'a b'],
    // A project address that cannot be read still names its store.
    ['/store/localhost:8989/project/p1/%E0%A4%A', 'localhost:8989'],
    ['/store/%E0%A4%A/project/p', '%E0%A4%A'],
  ])('%s is the store %s and no project', (url, storeId) => {
    const { logError, seen } = at(url);
    expect(logError).not.toHaveBeenCalled();
    expect(seen['store']).toBe(storeId);
    expect(seen['project']).toBeUndefined();
  });

  it.each([
    '/',
    '/my',
    '/incidents',
    '/store',
    '/store/',
    '/storefront/x',
    '/chat',
  ])('%s names no store, project, environment or table', (url) => {
    const { logError, seen } = at(url);
    expect(logError).not.toHaveBeenCalled();
    expect(seen['store']).toBeUndefined();
    expect(seen['project']).toBeUndefined();
    expect(seen['table']).toBeUndefined();
  });
});

describe('Space-scoped navigation metadata lifecycle', () => {
  it('cancels previous scope and clears missing/error metadata without reading environments', async () => {
    const { Subject } = await import('rxjs');
    const reads = [
      new Subject<{ id: string; title: string; access: string } | undefined>(),
      new Subject<{ id: string; title: string; access: string } | undefined>(),
      new Subject<{ id: string; title: string; access: string } | undefined>(),
    ];
    const watch = vi
      .fn()
      .mockReturnValueOnce(reads[0])
      .mockReturnValueOnce(reads[1])
      .mockReturnValueOnce(reads[2]);
    const env = { getEnvSummary: vi.fn() };
    TestBed.configureTestingModule({
      providers: [
        DatatugNavContextService,
        { provide: AppContextService, useValue: { currentApp: of(undefined) } },
        {
          provide: ProjectContextService,
          useValue: {
            current: undefined,
            setCurrent: vi.fn(),
            current$: of(undefined),
          },
        },
        { provide: Router, useValue: { events: NEVER } },
        { provide: ProjectService, useValue: summaries(watch) },
        { provide: EnvironmentService, useValue: env },
        provideMockErrorLogger(),
      ],
    });
    const service = TestBed.inject(DatatugNavContextService);
    const values: unknown[] = [];
    service.currentProject.subscribe((v) => values.push(v));
    const p = { storeId: 'firestore', projectId: 'same' };
    service.setCurrentProject({ ref: p });
    reads[0].next({ id: 'same', title: 'Private', access: 'private' });
    service.setCurrentProject({ ref: { ...p, spaceID: 'S1' } });
    expect(reads[0].observed).toBe(false);
    reads[1].next({ id: 'same', title: 'S1', access: 'protected' });
    service.setCurrentProject({ ref: { ...p, spaceID: 'S2' } });
    reads[2].next({ id: 'same', title: 'S2', access: 'protected' });
    reads[1].next({ id: 'same', title: 'Late S1', access: 'protected' });
    expect(values.at(-1)).toMatchObject({
      ref: { spaceID: 'S2' },
      summary: { title: 'S2' },
    });
    reads[2].next(undefined);
    expect(values.at(-1)).toEqual({
      ref: { ...p, spaceID: 'S2' },
      store: undefined,
    });
    reads[2].next({ id: 'same', title: 'Restored S2', access: 'protected' });
    reads[2].error(new Error('permission-denied'));
    // A watch that errored has no summary to wait for: the context says so.
    expect(values.at(-1)).toEqual({
      ref: { ...p, spaceID: 'S2' },
      store: undefined,
      summaryFailed: true,
    });
    expect(env.getEnvSummary).not.toHaveBeenCalled();
  });
});

describe('Project summary status from the real SharedProjectSummaryService', () => {
  const ref = { storeId: 'firestore', spaceID: 'S1', projectId: 'p' };

  async function setUp(backend: () => Observable<unknown>) {
    const { BehaviorSubject } = await import('rxjs');
    const { SneatAuthStateService } = await import('@sneat/auth-core');
    const { SharedProjectSummaryService } =
      await import('../project/shared-project-summary.service');
    const { DatatugStoreFirestoreService } =
      await import('../repo/datatug-store.service.firestore');
    const { ProjectQueryApiService } =
      await import('../project/project-query-api.service');
    const auth = new BehaviorSubject<unknown>({
      status: 'authenticating',
      user: null,
    });
    const firestore = new Subject<unknown>();
    TestBed.configureTestingModule({
      providers: [
        DatatugNavContextService,
        SharedProjectSummaryService,
        { provide: SneatAuthStateService, useValue: { authState: auth } },
        {
          provide: DatatugStoreFirestoreService,
          useValue: { getSharedProjectSummary: vi.fn(() => firestore) },
        },
        { provide: ProjectQueryApiService, useValue: { summary: backend } },
        { provide: AppContextService, useValue: { currentApp: of(undefined) } },
        {
          provide: ProjectContextService,
          useValue: {
            current: undefined,
            setCurrent: vi.fn(),
            current$: of(undefined),
          },
        },
        { provide: Router, useValue: { events: NEVER } },
        {
          provide: ProjectService,
          useValue: {
            watchProjectSummaryStatus: (r: never) =>
              TestBed.inject(SharedProjectSummaryService).watchStatus(r),
          },
        },
        { provide: EnvironmentService, useValue: { getEnvSummary: vi.fn() } },
        provideMockErrorLogger(),
      ],
    });
    const service = TestBed.inject(DatatugNavContextService);
    const values: { summaryFailed?: boolean; summary?: unknown }[] = [];
    service.currentProject.subscribe((v) => values.push(v as never));
    service.setCurrentProject({ ref });
    return { auth, firestore, values };
  }

  afterEach(() => vi.useRealTimers());

  it('never reports a failure while Firebase restores auth, and keeps the summary through real token refreshes', async () => {
    const t = await setUp(() => throwError(() => ({ status: 403 })));
    const u = { uid: 'u' };
    emitAuthRestore(t.auth, u);
    expect(t.values.some((v) => v?.summaryFailed)).toBe(false);
    t.firestore.next({ title: 'P', access: 'protected' });
    expect(t.values.at(-1)?.summary).toMatchObject({ title: 'P' });
    const afterSummary = t.values.length;
    emitAuthTokenRefresh(t.auth, u, 't2', 't1');
    emitAuthTokenRefresh(t.auth, u, 't3', 't2');
    // The project never loses the summary, and nothing fails, across the refreshes.
    expect(t.values.slice(afterSummary).every((v) => !!v?.summary)).toBe(true);
    expect(t.values.some((v) => v?.summaryFailed)).toBe(false);
  });

  it('drops the summary at once for another user or a sign-out', async () => {
    const t = await setUp(() => throwError(() => ({ status: 403 })));
    emitAuthRestore(t.auth, { uid: 'u' });
    t.firestore.next({ title: 'P', access: 'protected' });
    expect(t.values.at(-1)?.summary).toMatchObject({ title: 'P' });
    emitAuthTokenRefresh(t.auth, { uid: 'other' }, 't1');
    expect(t.values.at(-1)?.summary).toBeUndefined();
    expect(t.values.at(-1)?.summaryFailed).toBeUndefined();
    t.firestore.next({ title: 'Q', access: 'protected' });
    t.auth.next({ status: 'notAuthenticated', user: null });
    expect(t.values.at(-1)?.summary).toBeUndefined();
  });

  it('surfaces a failure for the same user after a refresh', async () => {
    const t = await setUp(() => throwError(() => ({ status: 500 })));
    const u = { uid: 'u' };
    emitAuthRestore(t.auth, u);
    t.firestore.next({ title: 'P', access: 'protected' });
    emitAuthTokenRefresh(t.auth, u, 't2', 't1');
    t.firestore.error({ code: 'permission-denied' });
    expect(t.values.at(-1)?.summaryFailed).toBe(true);
  });

  it('sets summaryFailed when the summary read really fails (Firestore refused and the backend failed)', async () => {
    const t = await setUp(() => throwError(() => ({ status: 500 })));
    emitAuthRestore(t.auth, { uid: 'u' });
    expect(t.values.some((v) => v?.summaryFailed)).toBe(false);
    t.firestore.error({ code: 'permission-denied' });
    expect(t.values.at(-1)?.summaryFailed).toBe(true);
    expect(t.values.at(-1)?.summary).toBeUndefined();
  });

  it('falls back to the backend summary for a private Cloud project and never marks it failed', async () => {
    const t = await setUp(() =>
      of({ title: 'Mine', access: 'private', dedicatedSpace: true }),
    );
    emitAuthRestore(t.auth, { uid: 'u' });
    t.firestore.error({ code: 'permission-denied' });
    expect(t.values.some((v) => v?.summaryFailed)).toBe(false);
    expect(t.values.at(-1)?.summary).toMatchObject({ dedicatedSpace: true });
  });

  it('sets summaryFailed when no answer comes within the read timeout', async () => {
    vi.useFakeTimers();
    const t = await setUp(() => NEVER);
    emitAuthRestore(t.auth, { uid: 'u' });
    vi.advanceTimersByTime(SUMMARY_READ_TIMEOUT_MS - 1);
    expect(t.values.at(-1)?.summaryFailed).toBeUndefined();
    vi.advanceTimersByTime(2);
    expect(t.values.at(-1)?.summaryFailed).toBe(true);
  });
});

/**
 * The page of a stored query result (`/store/<store>/result/<id>`) names no project in its address: the page reads
 * it from the result and selects it (`selectResultProject`). The address changes of that page (its view and row are
 * query parameters) keep the selection; another address reads its own project again.
 */
describe('DatatugNavContextService — the stored-result page', () => {
  const store = 'http-127.0.0.1:8989';
  const resultUrl = `/store/${store}/result/r1`;

  function setup() {
    const events = new Subject<unknown>();
    window.history.replaceState({}, '', resultUrl);
    TestBed.configureTestingModule({
      providers: [
        DatatugNavContextService,
        {
          provide: AppContextService,
          useValue: { currentApp: of({ appCode: 'datatug' }) },
        },
        {
          provide: ProjectContextService,
          useValue: {
            current: undefined,
            setCurrent: vi.fn(),
            current$: of(undefined),
          },
        },
        { provide: Router, useValue: { events, navigate: vi.fn() } },
        {
          provide: ProjectService,
          useValue: {
            ...summaries(vi.fn(() => of(undefined))),
            getFull: vi.fn(),
          },
        },
        {
          provide: EnvironmentService,
          useValue: { getEnvSummary: vi.fn(() => of(undefined)) },
        },
        provideMockErrorLogger(),
      ],
    });
    const service = TestBed.inject(DatatugNavContextService);
    const seen: Record<string, unknown> = {};
    service.currentProject.subscribe((p) => (seen['project'] = p));
    service.currentEnv.subscribe((e) => (seen['env'] = e));
    service.currentStoreId.subscribe((id) => (seen['store'] = id));
    const go = (url: string) => events.next(new NavigationEnd(1, url, url));
    const project = {
      ref: { projectId: 'demo', storeId: store },
      store: { ref: parseDatatugStoreRef(store) },
    };
    return { service, seen, go, project };
  }

  beforeEach(() => sessionStorage.clear());

  it('names the store of the address and no project', () => {
    const { seen } = setup();
    expect(seen['store']).toBe(store);
    expect(seen['project']).toBeUndefined();
  });

  it('selects the project of the result and its environment', () => {
    const { service, seen, project } = setup();
    service.selectResultProject(resultUrl, project, 'local');
    expect(seen['project']).toMatchObject({
      ref: { projectId: 'demo', storeId: store },
    });
    expect(seen['store']).toBe(store);
    expect(seen['env']).toMatchObject({ id: 'local' });
  });

  it('keeps the project when only the view or row of the page changes', () => {
    const { service, seen, go, project } = setup();
    service.selectResultProject(`${resultUrl}?view=table`, project, 'local');
    go(`${resultUrl}?view=record&row=2`);
    expect(seen['project']).toMatchObject({ ref: { projectId: 'demo' } });
    expect(seen['env']).toMatchObject({ id: 'local' });
  });

  it('clears the project when another result opens', () => {
    const { service, seen, go, project } = setup();
    service.selectResultProject(resultUrl, project, 'local');
    go(`/store/${store}/result/r2?view=table`);
    expect(seen['project']).toBeUndefined();
    expect(seen['env']).toBeUndefined();
    expect(seen['store']).toBe(store);
  });

  it('reads the project of any other address again', () => {
    const { service, seen, go, project } = setup();
    service.selectResultProject(resultUrl, project);
    go(`/store/${store}/project/p2/env/local`);
    expect(seen['project']).toMatchObject({ ref: { projectId: 'p2' } });
    // Back on the result page: nothing is selected until the page selects again.
    go(resultUrl);
    expect(seen['project']).toBeUndefined();
  });

  it('selecting no project clears it', () => {
    const { service, seen, project } = setup();
    service.selectResultProject(resultUrl, project, 'local');
    service.selectResultProject(resultUrl);
    expect(seen['project']).toBeUndefined();
    expect(seen['env']).toBeUndefined();
  });
});
