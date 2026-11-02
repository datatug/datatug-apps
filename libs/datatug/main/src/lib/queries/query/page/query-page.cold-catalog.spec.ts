import { HttpTestingController } from '@angular/common/http/testing';
import { SneatAuthStateService } from '@sneat/auth-core';
import { QUERY_PROJ_ITEM_SERVICE } from '../../queries.service.token';
import { DevicePersonalQueries } from '../../device-personal-queries';
import { datatugApiRealProviders } from '../../../services/base/datatug-api.test-helpers';
import { toProjectQueryWire } from '../../project-query-contract';
import { ProjectMeaningsService } from '../../../meanings/project-meanings.service';
import { readFileSync } from 'node:fs';
import 'fake-indexeddb/auto';
import { NgTemplateOutlet } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ErrorStateComponent } from '../../../components/error-state/error-state.component';
import { ProjectLifecycleService } from '../../../project/lifecycle/project-lifecycle.service';
import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  ActivatedRoute,
  Router,
  NavigationEnd,
  convertToParamMap,
} from '@angular/router';
import { RandomIdService } from '@sneat/random';
import {
  AgentContextService,
  SemanticApiService,
} from '@sneat/datatug-semantic';
import { BehaviorSubject, Subject, of, throwError } from 'rxjs';
import { QueryPageComponent } from './query-page.component';
import { IProjectContext } from '../../../nav/nav-models';
import type { IProjectRef } from '../../../core/project-context';
import {
  IQueryDef,
  ITextQueryRequest,
  QueryType,
} from '../../../models/definition/query-def';
import { DatatugNavContextService } from '../../../services/nav/datatug-nav-context.service';
import { QueryContextSqlService } from '../../query-context-sql.service';
import { QueriesService } from '../../queries.service';
import { Coordinator } from '../../../executor/coordinator';
import { ProjectService } from '../../../services/project/project.service';
import { QueryEditorStateService } from '../../query-editor-state-service';
import { EnvironmentService } from '../../../services/unsorted/environment.service';
import { GitHubProjectActivityService } from '../../../services/project/github-project-activity.service';
import { DetectiveClientService } from '../../../detective/detective-client.service';
import { QueryDispatchService } from '../../query-dispatch.service';
import { ProjectQueryApiService } from '../../../services/project/project-query-api.service';
import { GithubProjectReaderService } from '../../../services/repo/github/github-project-reader.service';
import { BrowserSqliteQueryService } from '../../browser-sqlite-query.service';
import { provideMockErrorLogger } from '../../../testing/error-logger.spec-helper';
import {
  agentContextStub,
  detectiveClientStub,
  githubProjectActivityStub,
  resolve,
} from './query-page.spec-helper';

describe('cold saved Cloud query catalog readiness in the shipped template', () => {
  const template = readFileSync(
    resolve(
      'libs/datatug/main/src/lib/queries/query/page/query-page.component.html',
    ),
    'utf8',
  );
  const ref: IProjectRef = {
    storeId: 'firestore',
    projectId: 'project1',
    spaceID: 'space1',
  };
  const definition: IQueryDef = {
    id: 'saved-query',
    title: 'Saved query',
    connectionId: 'chinook-sqlite',
    request: {
      queryType: QueryType.TugQL,
      text: 'from:\n  name: "Customer"\nlimit: 100\n',
    } as ITextQueryRequest,
  };
  const declaration = {
    id: 'chinook-sqlite',
    storage: 'sqlite',
    fixtureSha256: 'a'.repeat(64),
    browserFixture: { url: '/assets/showcase/chinook.sqlite', bytes: 1007616 },
    environments: ['dev'],
  };
  beforeEach(() =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<svg/>')),
    ),
  );
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
  async function setup(wildcard = false, pendingProject = false) {
    Object.defineProperty(window, 'history', {
      value: { ...window.history, state: {} },
      configurable: true,
      writable: true,
    });
    const project = new BehaviorSubject<IProjectContext | undefined>(
      pendingProject ? undefined : { ref },
    );
    const auth = new BehaviorSubject({
      status: 'authenticated',
      user: { uid: 'actor' },
    });
    const params = convertToParamMap({
      id: definition.id,
      env: 'dev',
      runtime: 'project',
    });
    const routeIds = convertToParamMap({
      storeId: ref.storeId,
      projectId: ref.projectId,
      spaceId: ref.spaceID,
      ...(wildcard ? {} : { queryId: definition.id }),
    });
    const queryParameters = new BehaviorSubject(params);
    const route = {
      children: [],
      queryParamMap: queryParameters.asObservable(),
      paramMap: of(routeIds),
      snapshot: { paramMap: routeIds, queryParamMap: params, params: {} },
    };
    const router = {
      navigate: vi.fn<
        (
          commands: unknown[],
          options?: { queryParams?: Record<string, unknown> },
        ) => Promise<boolean>
      >(async () => true),
      events: new Subject(),
      currentNavigation: vi.fn<() => { id: number; extras: object } | null>(
        () => null,
      ),
      lastSuccessfulNavigation: vi.fn(() => null),
      routerState: { root: route },
    };
    const agent = agentContextStub();
    const pending = new Subject<{ connections: (typeof declaration)[] }>();
    const catalog = vi.fn(() => pending);
    const browser = {
      execute: vi.fn(async () => ({
        recordset: {
          columns: [{ name: 'CustomerId', type: 'integer' }],
          rows: [[{ type: 'integer', value: '1' }]],
        },
        limitations: [],
        bindingsApplied: [],
        truncated: false,
        hasMore: false,
        provenance: {
          source: 'chinook',
          mode: 'snapshot',
          observedAt: '2026-11-02T00:00:00Z',
        },
      })),
      compileTugQL: vi.fn(async () => ({
        sql: 'SELECT CustomerId FROM Customer',
        bindings: [],
      })),
    };
    await TestBed.configureTestingModule({
      providers: [
        { provide: ProjectMeaningsService, useValue: {} },
        {
          provide: ProjectLifecycleService,
          useValue: {
            manage: vi.fn(async () => ({ refresh: true, action: 'archive' })),
          },
        },
        provideMockErrorLogger(),
        {
          provide: RandomIdService,
          useValue: { newRandomId: () => 'fixture-id' },
        },
        { provide: ActivatedRoute, useValue: route },
        {
          provide: Router,
          useValue: router,
        },
        {
          provide: DatatugNavContextService,
          useValue: {
            currentProject: project,
            currentEnv: of({ id: 'dev' }),
            setCurrentEnvironment: vi.fn(),
          },
        },
        {
          provide: QueriesService,
          useValue: {
            authentication: () => auth,
            authorityDenied: () => of(),
            getQuery: vi.fn(() => of(definition)),
            getRevision: vi.fn(() =>
              of({
                query: toProjectQueryWire(definition),
                revision: 'fixture-revision',
              }),
            ),
            capabilities: vi.fn(() => of({ querySave: true })),
            devicePersonal: { list: vi.fn(async () => []) },
          },
        },
        {
          provide: ProjectService,
          useValue: {
            getFull: vi.fn(() => of({ environments: [{ id: 'dev' }] })),
          },
        },
        { provide: QueryEditorStateService, useClass: QueryEditorStateService },
        {
          provide: QueryContextSqlService,
          useValue: { setSql: vi.fn(), setTarget: vi.fn() },
        },
        {
          provide: GitHubProjectActivityService,
          useValue: githubProjectActivityStub(),
        },
        {
          provide: EnvironmentService,
          useValue: { getEnvSummary: vi.fn(() => of({ id: 'dev' })) },
        },
        { provide: Coordinator, useValue: { execute: vi.fn() } },
        { provide: SemanticApiService, useValue: { runQuery: vi.fn() } },
        { provide: DetectiveClientService, useValue: detectiveClientStub() },
        { provide: AgentContextService, useValue: agent },
        { provide: HttpClient, useValue: { post: vi.fn() } },
        {
          provide: ProjectQueryApiService,
          useValue: { connectionCatalog: catalog },
        },
        {
          provide: GithubProjectReaderService,
          useValue: { getRawJson: vi.fn() },
        },
        { provide: BrowserSqliteQueryService, useValue: browser },
        { provide: QueryDispatchService, useClass: QueryDispatchService },
        ...(pendingProject
          ? [
              { provide: QueriesService, useClass: QueriesService },
              {
                provide: ProjectQueryApiService,
                useClass: ProjectQueryApiService,
              },
              { provide: SneatAuthStateService, useValue: { authState: auth } },
              {
                provide: DevicePersonalQueries,
                useValue: { list: vi.fn(async () => []) },
              },
              { provide: QUERY_PROJ_ITEM_SERVICE, useValue: {} },
              ...datatugApiRealProviders(),
            ]
          : []),
      ],
    })
      .overrideComponent(QueryPageComponent, {
        set: {
          imports: [NgTemplateOutlet, ErrorStateComponent],
          providers: [],
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          template,
        },
      })
      .compileComponents();
    const fixture = TestBed.createComponent(QueryPageComponent);
    fixture.detectChanges();
    fixture.componentInstance.ionViewDidEnter();
    await fixture.whenStable();

    if (!pendingProject)
      await vi.waitFor(() => expect(pending.observed).toBe(true));
    const run = () =>
      Array.from(
        fixture.nativeElement.querySelectorAll(
          'ion-button',
        ) as NodeListOf<HTMLElement>,
      ).find(
        (button) =>
          button.getAttribute('aria-label') === 'Run query' ||
          ['Run query', 'Run'].includes(button.textContent?.trim() ?? ''),
      ) as HTMLElement & { disabled: boolean };
    return {
      fixture,
      auth,
      agent,
      page: fixture.componentInstance,
      project,
      pending,
      router,
      route,
      queryParameters,
      catalog,
      browser,
      run,
    };
  }
  it('reproduces a cold saved query waiting for its matching project before the real revision read', async () => {
    const h = await setup(false, true);
    const http = TestBed.inject(HttpTestingController);
    const revision = (url: string) =>
      url.includes('/datatug/queries/query_revision');
    http.expectNone((request) => revision(request.url));
    expect(h.page.queryDef()).toBeUndefined();
    expect(h.browser.execute).not.toHaveBeenCalled();
    h.project.next({ ref });
    await h.fixture.whenStable();
    // This is the actual Page -> Editor -> Queries -> ProjectQueryApi -> HTTP boundary.
    // A matching late project must replace the placeholder with an authorized saved definition.
    const read = http.expectOne((request) => revision(request.url));
    expect(read.request.params.get('spaceID')).toBe(ref.spaceID);
    expect(read.request.params.get('project')).toBe(ref.projectId);
    expect(read.request.params.get('id')).toBe(definition.id);
    read.flush({
      query: toProjectQueryWire(definition),
      revision: 'late-project-revision',
    });
    await h.fixture.whenStable();
    expect(h.page.queryDef()?.title).toBe(definition.title);
    expect(h.page.queryState.request).toEqual(definition.request);
    expect(h.browser.execute).not.toHaveBeenCalled();
    h.project.next({ ref });
    await h.fixture.whenStable();
    http.expectNone((request) => revision(request.url));
  });

  it('does not bootstrap a saved route against a different pending project or duplicate context', async () => {
    const h = await setup(false, true);
    const http = TestBed.inject(HttpTestingController);
    expect(h.page.queryState.id).toBe(definition.id);
    const different = { ref: { ...ref, projectId: 'other-project' } };
    h.project.next(different);
    await h.fixture.whenStable();
    h.project.next(different);
    await h.fixture.whenStable();
    http.expectNone((request) =>
      request.url.includes('/datatug/queries/query_revision'),
    );
    expect(h.page.queryDef()).toBeUndefined();
    expect(h.browser.execute).not.toHaveBeenCalled();
    h.project.next({ ref });
    await h.fixture.whenStable();
    http.expectNone((request) =>
      request.url.includes('/datatug/queries/query_revision'),
    );
  });

  it.each([
    'actor',
    'credential',
    'security',
    'leave',
    'route',
    'space',
    'transport',
  ] as const)(
    'cancels the cold saved-query intent after %s replacement',
    async (change) => {
      const h = await setup(false, true);
      const http = TestBed.inject(HttpTestingController);
      if (change === 'actor')
        h.auth.next({ status: 'authenticated', user: { uid: 'other-actor' } });
      if (change === 'credential')
        h.auth.next({ status: 'authenticated', user: { uid: 'actor' } });
      if (change === 'security')
        h.agent.securityContextId.set('other-security');
      if (change === 'leave') h.page.ionViewWillLeave();
      if (change === 'space')
        h.route.snapshot.paramMap = convertToParamMap({
          storeId: ref.storeId,
          projectId: ref.projectId,
          spaceId: 'other-space',
          queryId: definition.id,
        });
      if (change === 'transport')
        h.route.snapshot.queryParamMap = convertToParamMap({
          id: definition.id,
          projectApi: 'cloud',
          branch: 'other-branch',
        });
      if (change === 'route') {
        h.route.snapshot.paramMap = convertToParamMap({
          storeId: ref.storeId,
          projectId: ref.projectId,
          spaceId: ref.spaceID,
          queryId: 'other-query',
        });
        h.route.snapshot.queryParamMap = convertToParamMap({
          id: 'other-query',
        });
        h.queryParameters.next(h.route.snapshot.queryParamMap);
      }
      h.project.next({ ref });
      await h.fixture.whenStable();
      http.expectNone(
        (request) =>
          request.url.includes('/datatug/queries/query_revision') &&
          request.params.get('id') === definition.id,
      );
      expect(h.browser.execute).not.toHaveBeenCalled();
    },
  );

  it.each(['draft', 'result', 'demoDraft', 'q', 'queryType'])(
    'does not consume a cold saved-query intent as a %s handoff',
    async (key) => {
      const h = await setup(false, true);
      const http = TestBed.inject(HttpTestingController);
      h.route.snapshot.queryParamMap = convertToParamMap({
        id: definition.id,
        [key]: 'fixture-value',
      });
      h.project.next({ ref });
      await h.fixture.whenStable();
      http.expectNone((request) =>
        request.url.includes('/datatug/queries/query_revision'),
      );
      expect(h.browser.execute).not.toHaveBeenCalled();
    },
  );

  it('defers the saved read across NavigationEnd until the router in-flight marker clears', async () => {
    const h = await setup(false, true);
    const http = TestBed.inject(HttpTestingController);
    h.router.currentNavigation.mockReturnValue({ id: 7, extras: {} });
    h.project.next({ ref });
    http.expectNone((request) =>
      request.url.includes('/datatug/queries/query_revision'),
    );
    h.router.events.next(new NavigationEnd(7, '/saved-query', '/saved-query'));
    // Angular emits NavigationEnd before finalizing currentNavigation; it clears synchronously before this microtask.
    h.router.currentNavigation.mockReturnValue(null);
    await h.fixture.whenStable();
    const read = http.expectOne((request) =>
      request.url.includes('/datatug/queries/query_revision'),
    );
    expect(read.request.params.get('spaceID')).toBe(ref.spaceID);
    expect(read.request.params.get('project')).toBe(ref.projectId);
    expect(read.request.params.get('id')).toBe(definition.id);
    read.flush({
      query: toProjectQueryWire(definition),
      revision: 'settled-navigation-revision',
    });
    await h.fixture.whenStable();
    expect(h.page.queryDef()?.title).toBe(definition.title);
    expect(h.page.queryState.request).toEqual(definition.request);
    h.router.events.next(new NavigationEnd(7, '/saved-query', '/saved-query'));
    await h.fixture.whenStable();
    http.expectNone((request) =>
      request.url.includes('/datatug/queries/query_revision'),
    );
    expect(h.browser.execute).not.toHaveBeenCalled();
  });

  it.each(['actor', 'leave', 'navigation'] as const)(
    'cancels the deferred NavigationEnd read when %s changes before its microtask',
    async (change) => {
      const h = await setup(false, true);
      const http = TestBed.inject(HttpTestingController);
      h.router.currentNavigation.mockReturnValue({ id: 7, extras: {} });
      h.project.next({ ref });
      h.router.events.next(
        new NavigationEnd(7, '/saved-query', '/saved-query'),
      );
      if (change === 'actor')
        h.auth.next({ status: 'authenticated', user: { uid: 'other-actor' } });
      if (change === 'leave') h.page.ionViewWillLeave();
      h.router.currentNavigation.mockReturnValue(
        change === 'navigation' ? { id: 8, extras: {} } : null,
      );
      await h.fixture.whenStable();
      http.expectNone((request) =>
        request.url.includes('/datatug/queries/query_revision'),
      );
      expect(h.browser.execute).not.toHaveBeenCalled();
    },
  );

  it('waits while a cold saved query catalog is pending and executes only after an explicit ready click', async () => {
    const h = await setup();
    expect(h.run()).toBeDefined();
    expect(h.run().disabled).toBe(true);
    expect(h.browser.execute).not.toHaveBeenCalled();
    h.pending.next({ connections: [declaration] });
    h.pending.complete();
    await vi.waitFor(() =>
      expect(h.page.browserFixtureLookupPending()).toBe(false),
    );
    await h.fixture.whenStable();
    expect(h.page.nativeRunBlock()).toBeUndefined();
    expect(h.browser.execute).not.toHaveBeenCalled();
    expect(h.run().disabled).toBe(false);
    h.run().click();
    await vi.waitFor(() => {
      expect(h.browser.execute).toHaveBeenCalledTimes(1);
      expect(h.page.runResult()?.recordset.rows).toHaveLength(1);
    });
  });
  it.each(['before enter', 'after enter'] as const)(
    'reopens a cached wildcard saved query when its cleared project returns %s without a new query-param emission',
    async (timing) => {
      const h = await setup(true);
      h.pending.next({ connections: [declaration] });
      h.pending.complete();
      await h.fixture.whenStable();
      expect(h.page.queryState.id).toBe(definition.id);
      const expectedParams = h.route.snapshot.queryParamMap;
      h.page.ionViewWillLeave();
      h.router.routerState.root = {
        ...h.route,
        snapshot: { ...h.route.snapshot },
      };
      h.project.next(undefined);
      await h.fixture.whenStable();
      expect(h.page.queryState.id).toBe('');
      h.router.navigate.mockClear();
      h.router.navigate.mockImplementation(async (_commands, options) => {
        const merged = Object.fromEntries(
          expectedParams.keys.map((key) => [key, expectedParams.get(key)]),
        );
        for (const [key, value] of Object.entries(options?.queryParams ?? {})) {
          if (value === undefined || value === null) delete merged[key];
          else merged[key] = String(value);
        }
        h.route.snapshot.queryParamMap = convertToParamMap(merged);
        h.queryParameters.next(h.route.snapshot.queryParamMap);
        return true;
      });
      if (timing === 'before enter') h.project.next({ ref });
      h.router.routerState.root = h.route;
      h.page.ionViewWillEnter();
      h.page.ionViewDidEnter();
      if (timing === 'after enter') {
        expect(
          h.router.navigate.mock.calls.some(
            ([, options]) => options?.queryParams?.['id'] === '',
          ),
        ).toBe(false);
        h.project.next({ ref });
      }
      await h.fixture.whenStable();
      expect(h.route.snapshot.queryParamMap.get('id')).toBe(definition.id);
      expect(h.page.queryState.id).toBe(definition.id);
      expect(h.page.queryDef()?.request).toEqual(definition.request);
      expect(h.fixture.nativeElement.textContent).toContain(definition.title);
      expect(h.browser.execute).not.toHaveBeenCalled();
      h.fixture.destroy();
    },
  );

  it('keeps a reentered saved address intact without reading from a different current project', async () => {
    const h = await setup(true);
    h.pending.next({ connections: [declaration] });
    h.pending.complete();
    await h.fixture.whenStable();
    h.page.ionViewWillLeave();
    h.router.routerState.root = {
      ...h.route,
      snapshot: { ...h.route.snapshot },
    };
    h.project.next(undefined);
    const reads = vi.spyOn(TestBed.inject(QueriesService), 'getRevision');
    reads.mockClear();
    h.project.next({ ref: { ...ref, projectId: 'different-project' } });
    h.router.routerState.root = h.route;
    h.router.navigate.mockClear();
    h.page.ionViewWillEnter();
    h.page.ionViewDidEnter();
    await h.fixture.whenStable();
    expect(h.router.navigate).not.toHaveBeenCalled();
    expect(reads).not.toHaveBeenCalled();
    expect(h.route.snapshot.queryParamMap.get('id')).toBe(definition.id);
    expect(h.page.queryState.id).toBe('');
    expect(h.browser.execute).not.toHaveBeenCalled();
    h.fixture.destroy();
  });

  it('shows a failed active archive refresh in the real read-error view and retries the retained definition without running it', async () => {
    const h = await setup(true);
    h.pending.next({ connections: [declaration] });
    h.pending.complete();
    await h.fixture.whenStable();
    const failure = new HttpErrorResponse({
      status: 500,
      statusText: 'Unavailable',
    });
    vi.spyOn(TestBed.inject(QueriesService), 'getRevision').mockReturnValueOnce(
      throwError(() => failure),
    );
    await h.page.manageQuery();
    await h.fixture.whenStable();
    expect(h.page.queryState.id).toBe(definition.id);
    expect(h.page.queryState.isLoading).toBe(false);
    expect(h.page.queryLoadError()).toBe(failure);
    const error = h.fixture.nativeElement.querySelector(
      '[data-testid="query-load-error"]',
    ) as HTMLElement | null;
    expect(error).not.toBeNull();
    if (!error) throw new Error('Expected the real query read-error view.');
    expect(error.querySelector('[role="alert"]')).not.toBeNull();
    const retry = Array.from(error.querySelectorAll('ion-button')).find(
      (button) => button.textContent?.trim() === 'Retry',
    ) as HTMLElement | undefined;
    expect(retry).toBeDefined();
    if (!retry) throw new Error('Expected the real query read Retry action.');
    retry.click();
    await h.fixture.whenStable();
    expect(h.page.queryLoadError()).toBeUndefined();
    expect(h.page.queryDef()?.request).toEqual(definition.request);
    expect(h.fixture.nativeElement.textContent).toContain(definition.title);
    expect(
      h.fixture.nativeElement.querySelector('[data-testid="query-load-error"]'),
    ).toBeNull();
    expect(h.browser.execute).not.toHaveBeenCalled();
    h.fixture.destroy();
  });
  it('retains the hosted authorization-denial scope clear during an active archive refresh', async () => {
    const h = await setup(true);
    h.pending.next({ connections: [declaration] });
    h.pending.complete();
    await h.fixture.whenStable();
    vi.spyOn(TestBed.inject(QueriesService), 'getRevision').mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ status: 403 })),
    );
    await h.page.manageQuery();
    await h.fixture.whenStable();
    expect(
      TestBed.inject(QueryEditorStateService).getQueryState(definition.id),
    ).toBeUndefined();
    expect(h.page.queryState.id).toBe('');
    expect(h.page.queryDef()).toBeUndefined();
    expect(h.browser.execute).not.toHaveBeenCalled();
    h.fixture.destroy();
  });

  it('does not reopen discovery for an equivalent late summary', async () => {
    const h = await setup();
    h.pending.next({ connections: [declaration] });
    h.pending.complete();
    await vi.waitFor(() =>
      expect(h.page.browserFixtureLookupPending()).toBe(false),
    );
    await h.fixture.whenStable();
    const dispatch = TestBed.inject(QueryDispatchService);
    const reads = vi.spyOn(dispatch, 'connectionCatalog');
    h.project.next({
      ref: {
        spaceID: ref.spaceID,
        projectId: ref.projectId,
        storeId: ref.storeId,
      },
      summary: {
        id: ref.projectId,
        title: 'Late summary',
        access: 'private',
        environments: [{ id: 'dev' }],
      },
    });
    await h.fixture.whenStable();
    // The independent Firestore-source check may read the shared catalog without a signal.
    // The fixture lookup owns an AbortSignal and must retain the settled admission.
    expect(
      reads.mock.calls.filter(([request]) => !!request.signal),
    ).toHaveLength(0);
    expect(h.run().disabled).toBe(false);
    h.fixture.destroy();
  });
  it('blocks a changed project before its catalog lookup effect runs', async () => {
    const h = await setup();
    h.pending.next({ connections: [declaration] });
    h.pending.complete();
    await vi.waitFor(() =>
      expect(h.page.browserFixtureLookupPending()).toBe(false),
    );
    await h.fixture.whenStable();
    const start = vi.spyOn(TestBed.inject(QueryDispatchService), 'start');
    // The route ref changes synchronously; the lookup effect has not run yet.
    h.page['onProjRefChanged']({ ...ref, projectId: 'different-project' });
    expect(h.page.nativeRunDisabled()).toBe(true);
    h.page.runQuery();
    expect(h.page.runError()).toBe(
      'The query’s database is still loading. Run again in a moment.',
    );
    expect(start).not.toHaveBeenCalled();
    expect(h.browser.execute).not.toHaveBeenCalled();
    h.fixture.destroy();
  });
});
