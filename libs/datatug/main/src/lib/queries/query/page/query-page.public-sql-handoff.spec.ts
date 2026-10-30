import 'fake-indexeddb/auto';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { ErrorLogger } from '@sneat/core';
import { RandomIdService } from '@sneat/random';
import { AgentContextService, SemanticApiService } from '@sneat/datatug-semantic';
import { BehaviorSubject, Subject, of, take } from 'rxjs';
import { QueryPageComponent } from './query-page.component';
import type { IProjectContext } from '../../../nav/nav-models';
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
import { ProjectMeaningsService } from '../../../meanings/project-meanings.service';
import { QueryType, type ITextQueryRequest } from '../../../models/definition/query-def';
import { ChallengePageCoordinator, type ChallengeQueryHost } from '../../../challenges/challenge-page-coordinator';
import { publicHandoffConnection } from '../../public-sql-handoff.spec-helper';
import { agentContextStub, createDispatchFixtures, detectiveClientStub, githubProjectActivityStub, queryDispatchTestStub } from './query-page.spec-helper';

const sql = 'SELECT CustomerId, FirstName FROM Customer ORDER BY CustomerId;';
const ref = { storeId: 'github.com', projectId: 'repository@owner@project' };
const hash = new URLSearchParams({ sql, connection: 'public-fixture', run: '1' }).toString();

describe('public SQL handoff in the existing editor', () => {
  async function setup(options: { delayedProject?: boolean; catalog?: Promise<ReturnType<typeof publicHandoffConnection>[]>; params?: Record<string, string>; savedId?: string; fragment?: string; priorDraft?: boolean; delayedRoute?: boolean; queryString?: boolean; challenge?: boolean; challengeCoordinator?: Record<string, unknown> } = {}) {
    Object.defineProperty(window, 'history', { value: { ...window.history, state: {} }, writable: true, configurable: true });
    const project = new BehaviorSubject<IProjectContext | undefined>(options.delayedProject ? undefined : { ref } as IProjectContext);
    const params = new BehaviorSubject(convertToParamMap(options.params ?? (options.queryString ? { q: sql, queryType: 'sql', connection: 'public-fixture', run: '1' } : {})));
    const fragment = new BehaviorSubject<string | null>(options.fragment ?? (options.queryString ? null : hash));
    const routeIds = convertToParamMap({ ...ref, ...(options.savedId ? { queryId: options.savedId } : {}), ...(options.challenge ? { challengeId: 'delete-duplicates', revision: '1' } : {}) });
    const routeParams = new Subject<ReturnType<typeof convertToParamMap>>();
    const route = { queryParamMap: params, fragment, paramMap: options.delayedRoute ? routeParams : of(routeIds), snapshot: { ...(options.challenge ? { data: { challenge: true } } : {}), paramMap: routeIds, queryParamMap: params.value, fragment: fragment.value, params: {} }, children: [] };
    const fx = createDispatchFixtures();
    fx.dispatchBrowserResponse.mockResolvedValue({ recordset: { columns: [{ name: 'CustomerId', type: 'integer' }], rows: [[{ type: 'integer', value: 1 }]] }, totalRows: 1 });
    const dispatch = { ...queryDispatchTestStub(fx), connectionCatalog: vi.fn(() => options.catalog ?? Promise.resolve([publicHandoffConnection()])) };
    let ids = 0;
    await TestBed.configureTestingModule({ providers: [
      { provide: ProjectMeaningsService, useValue: {} },
      { provide: ErrorLogger, useValue: { logError: vi.fn(), logErrorHandler: vi.fn(() => vi.fn()) } },
      { provide: RandomIdService, useValue: { newRandomId: () => `public-draft-${++ids}` } },
      { provide: ActivatedRoute, useValue: route },
      { provide: Router, useValue: { navigate: vi.fn(async () => true), events: of(), currentNavigation: vi.fn(() => null), lastSuccessfulNavigation: vi.fn(() => null), routerState: { root: route } } },
      { provide: DatatugNavContextService, useValue: { currentProject: project, currentEnv: of(undefined), setCurrentEnvironment: vi.fn() } },
      { provide: QueriesService, useValue: { authentication: () => of({ status: 'unauthenticated' }), getQuery: vi.fn(() => of(undefined)), devicePersonal: { list: vi.fn(async () => []) } } },
      { provide: ProjectService, useValue: { getFull: vi.fn() } },
      { provide: QueryEditorStateService, useClass: QueryEditorStateService },
      { provide: QueryContextSqlService, useValue: { setSql: vi.fn(), setTarget: vi.fn() } },
      { provide: GitHubProjectActivityService, useValue: githubProjectActivityStub() },
      { provide: EnvironmentService, useValue: { getEnvSummary: vi.fn(() => of({ id: 'dev' })) } },
      { provide: Coordinator, useValue: { execute: vi.fn() } },
      { provide: SemanticApiService, useValue: { runQuery: vi.fn() } },
      { provide: DetectiveClientService, useValue: detectiveClientStub() },
      { provide: QueryDispatchService, useValue: dispatch },
      { provide: AgentContextService, useValue: agentContextStub() },
      ...(options.challengeCoordinator ? [{ provide: ChallengePageCoordinator, useValue: options.challengeCoordinator }] : []),
    ] }).overrideComponent(QueryPageComponent, { set: { imports: [], providers: [],
      template: '<output>{{ queryBodyText() }}|{{ publicSqlHandoffLoading() }}|{{ publicSqlHandoffError() }}|{{ runError() }}</output>',
    } }).compileComponents();
    const editor = TestBed.inject(QueryEditorStateService);
    // The service shares its editor store across instances. A cold fixture with
    // no project must not inherit the preceding fixture’s selection or drafts.
    editor.setCurrentQuery('');
    editor.queryEditorState.pipe(take(1)).subscribe(state => {
      for (const query of state.activeQueries) editor.closeQuery(query);
    });
    if (options.priorDraft) editor.newQuery({ id: 'existing-draft', isNew: true, queryType: QueryType.SQL,
      request: { queryType: QueryType.SQL, text: 'SELECT 7;' } as ITextQueryRequest,
      def: { id: 'existing-draft', request: { queryType: QueryType.SQL, text: 'SELECT 7;' } as ITextQueryRequest },
    });
    const fixture = TestBed.createComponent(QueryPageComponent);
    fixture.detectChanges();
    fixture.componentInstance.ionViewDidEnter();
    await fixture.whenStable();
    return { fixture, component: fixture.componentInstance, routeParams, routeIds, project, params, fragment, route, fx, dispatch, editor: TestBed.inject(QueryEditorStateService) };
  }

  it('waits for project readiness, opens exact SQL, and auto-runs once without a sign-in', async () => {
    let finish!: (value: ReturnType<typeof publicHandoffConnection>[]) => void;
    const h = await setup({ delayedProject: true, catalog: new Promise(resolve => { finish = resolve; }) });
    expect(h.fx.dispatchStart).not.toHaveBeenCalled();
    expect(h.component.publicSqlHandoffLoading()).toBe(true);
    h.project.next({ ref } as IProjectContext);
    finish([publicHandoffConnection()]);
    await h.fixture.whenStable();
    expect(h.component.queryBodyText()).toBe(sql);
    expect(h.component.queryState.isNew).toBe(true);
    expect(h.component.queryState.saveSupported).not.toBe(false);
    expect(h.fx.dispatchStart).toHaveBeenCalledOnce();
    expect(h.fx.dispatchStart).toHaveBeenCalledWith(expect.objectContaining({ target: { kind: 'browser-sqlite' }, definition: expect.objectContaining({ request: { queryType: QueryType.SQL, text: sql } }) }));
    expect(TestBed.inject(SemanticApiService).runQuery).not.toHaveBeenCalled();
    h.component.updateUrl();
    expect(TestBed.inject(Router).navigate).toHaveBeenLastCalledWith([], expect.objectContaining({ fragment: undefined, queryParams: expect.objectContaining({ id: undefined, q: sql, queryType: 'sql' }) }));
    const id = h.component.queryId;
    if (!id) throw new Error('Expected imported draft');
    h.editor.updateQueryState({ ...h.component.queryState, request: { queryType: QueryType.SQL, text: 'SELECT 2;' } as ITextQueryRequest });
    h.route.snapshot.queryParamMap = convertToParamMap({ id, editor: 'text', env: 'dev' });
    h.params.next(h.route.snapshot.queryParamMap);
    h.fragment.next(hash);
    await h.fixture.whenStable();
    expect(h.component.queryBodyText()).toBe('SELECT 2;');
    expect(h.fx.dispatchStart).toHaveBeenCalledOnce();
  });

  it('starts a delayed-project fixture without another fixture’s module-scoped editor', async () => {
    const previous = await setup();
    expect(previous.component.queryBodyText()).toBe(sql);
    previous.fixture.destroy();
    TestBed.resetTestingModule();
    let finish!: (value: ReturnType<typeof publicHandoffConnection>[]) => void;
    const h = await setup({ delayedProject: true, catalog: new Promise(resolve => { finish = resolve; }) });
    expect(h.component.queryBodyText()).toBeUndefined();
    expect(h.fx.dispatchStart).not.toHaveBeenCalled();
    h.project.next({ ref } as IProjectContext);
    finish([publicHandoffConnection()]);
    await h.fixture.whenStable();
    expect(h.component.publicSqlHandoffError()).toBeUndefined();
    expect(h.component.queryBodyText()).toBe(sql);
    expect(h.fx.dispatchStart).toHaveBeenCalledOnce();
  });

  it('does not replay a source load that finishes after leaving the handoff', async () => {
    let finish!: (value: ReturnType<typeof publicHandoffConnection>[]) => void;
    const h = await setup({ catalog: new Promise(resolve => { finish = resolve; }) });
    h.fragment.next('another-section');
    finish([publicHandoffConnection()]);
    await h.fixture.whenStable();
    expect(h.fx.dispatchStart).not.toHaveBeenCalled();
    expect(h.component.queryBodyText()).not.toBe(sql);
  });

  it('cancels source admission after an environment change and never starts the stale run', async () => {
    let finish!: (value: ReturnType<typeof publicHandoffConnection>[]) => void;
    const h = await setup({ catalog: new Promise(resolve => { finish = resolve; }) });
    h.route.snapshot.queryParamMap = convertToParamMap({ env: 'private' });
    h.params.next(h.route.snapshot.queryParamMap);
    finish([publicHandoffConnection()]);
    await h.fixture.whenStable();
    expect(h.fx.dispatchStart).not.toHaveBeenCalled();
    expect(h.component.publicSqlHandoffError()).toContain('environment changed');
  });

  it.each(['edit', 'select', 'edit-undo'] as const)('preserves user work during deferred source admission: %s', async change => {
    let finish!: (value: ReturnType<typeof publicHandoffConnection>[]) => void;
    const h = await setup({ priorDraft: true, catalog: new Promise(resolve => { finish = resolve; }) });
    const original = h.component.queryState;
    if (change === 'select') h.editor.newQuery({ ...original, id: 'another-user-draft' });
    else {
      h.editor.updateQueryState({ ...original, request: { queryType: QueryType.SQL, text: 'SELECT user_work;' } as ITextQueryRequest });
      if (change === 'edit-undo') h.editor.updateQueryState(original);
    }
    const selected = h.component.queryState;
    finish([publicHandoffConnection()]);
    await h.fixture.whenStable();
    expect(h.component.queryState).toEqual(selected);
    expect(h.component.publicSqlHandoffError()).toContain('active editor changed');
    expect(h.fx.dispatchStart).not.toHaveBeenCalled();
  });

  it.each(['saved', 'result'] as const)('malformed fragments preserve normal %s navigation', async scope => {
    const params: Record<string, string> = scope === 'saved' ? { id: 'saved' } : { result: 'retained' };
    const h = await setup({ params, fragment: 'sql=%ZZ&connection=public-fixture&run=1' });
    expect(h.component.publicSqlHandoffError()).toContain('new public read-only');
    expect(h.dispatch.connectionCatalog).not.toHaveBeenCalled();
    expect(h.fx.dispatchStart).not.toHaveBeenCalled();
    if (scope === 'saved') expect(TestBed.inject(QueriesService).getQuery).toHaveBeenCalled();
    else expect(h.component['entryRouteKey']).toContain('retained');
  });

  it('preserves edits made before the project is ready, not only during catalog admission', async () => {
    const h = await setup({ priorDraft: true, delayedProject: true, delayedRoute: true });
    expect(h.dispatch.connectionCatalog).not.toHaveBeenCalled();
    h.editor.updateQueryState({ ...h.component.queryState, request: { queryType: QueryType.SQL, text: 'SELECT before_project_ready;' } as ITextQueryRequest });
    const selected = h.component.queryState;
    h.routeParams.next(h.routeIds);
    await h.fixture.whenStable();
    expect(h.component.queryState).toEqual(selected);
    expect(h.component.publicSqlHandoffError()).toContain('active editor changed');
    expect(h.fx.dispatchStart).not.toHaveBeenCalled();
  });

  it('opens q/queryType once and keeps edits through URL normalization and cold recreation', async () => {
    const h = await setup({ queryString: true });
    expect(h.component.queryBodyText()).toBe(sql);
    expect(h.fx.dispatchStart).toHaveBeenCalledOnce();
    h.component.updateUrl();
    expect(TestBed.inject(Router).navigate).toHaveBeenLastCalledWith([], expect.objectContaining({ fragment: undefined, queryParams: expect.objectContaining({ q: sql, queryType: 'sql', id: undefined }) }));
    h.editor.updateQueryState({ ...h.component.queryState, request: { queryType: QueryType.SQL, text: 'SELECT edited;' } as ITextQueryRequest });
    h.route.snapshot.queryParamMap = convertToParamMap({ q: sql, queryType: 'sql', connection: 'public-fixture', run: '1', editor: 'text', env: 'dev' });
    h.params.next(h.route.snapshot.queryParamMap); h.fragment.next(null);
    await h.fixture.whenStable();
    expect(h.component.queryBodyText()).toBe('SELECT edited;');
    expect(h.fx.dispatchStart).toHaveBeenCalledOnce();
  });

  it.each(['id', 'result', 'runtime', 'projectApi'])('isolates new q links from protected %s scope', async key => {
    const params = { q: sql, queryType: 'sql', connection: 'public-fixture', run: '1', [key]: key === 'projectApi' ? 'cloud' : 'existing' };
    const h = await setup({ params, fragment: '' });
    expect(h.component.publicSqlHandoffError()).toContain('new public read-only');
    expect(h.dispatch.connectionCatalog).not.toHaveBeenCalled();
    expect(h.fx.dispatchStart).not.toHaveBeenCalled();
  });

  it('shows source failure without executing or manufacturing results', async () => {
    const h = await setup({ catalog: Promise.resolve([]) });
    expect(h.component.publicSqlHandoffError()).toContain('app-pinned public read-only');
    expect(h.component.publicSqlHandoffLoading()).toBe(false);
    expect(h.fx.dispatchStart).not.toHaveBeenCalled();
  });

  const protectedScopes: Record<string, string>[] = [{ id: 'saved' }, { result: 'retained' }, { runtime: 'private' }, { projectApi: 'cloud', branch: 'main' }];
  it.each(protectedScopes)('never imports or auto-runs into an existing or private scope: %o', async params => {
    const h = await setup({ params });
    expect(h.component.publicSqlHandoffError()).toContain('new public read-only');
    expect(h.dispatch.connectionCatalog).not.toHaveBeenCalled();
    expect(h.fx.dispatchStart).not.toHaveBeenCalled();
  });

  it('uses the normal execution error state and never auto-retries', async () => {
    const h = await setup();
    h.fx.dispatchBrowserResponse.mockRejectedValueOnce(new Error('Fixture unavailable'));
    // Explicit second navigation creates a new draft and one new attempt.
    h.fragment.next(new URLSearchParams({ sql: 'SELECT 3;', connection: 'public-fixture', run: '1' }).toString());
    await h.fixture.whenStable();
    expect(h.component.runError()).toBe('Fixture unavailable');
    const count = h.fx.dispatchStart.mock.calls.length;
    h.params.next(h.route.snapshot.queryParamMap);
    await h.fixture.whenStable();
    expect(h.fx.dispatchStart).toHaveBeenCalledTimes(count);
  });

  function challengeCoordinatorStub(phase: 'loading' | 'error' | 'ready') {
    let attachedHost: ChallengeQueryHost | undefined;
    return {
      active: () => true,
      phase: () => phase,
      establish: () => true,
      bindRoute: vi.fn(),
      attachHost: vi.fn((host: ChallengeQueryHost) => {
        attachedHost = host;
      }),
      ownsHost: vi.fn((host: ChallengeQueryHost) => attachedHost === host),
      setIdentity: vi.fn(),
      setProject: vi.fn(),
      syncFromRoute: vi.fn(),
      updateEditorSql: vi.fn(),
      manifest: () => undefined,
      editorId: () => '',
      editorLocked: () => false,
      completed: () => false,
      running: () => false,
      submitting: () => false,
      lockReason: () => undefined,
      leave: vi.fn(),
      reenter: vi.fn(),
      destroy: vi.fn(),
    };
  }

  it('blocks a public link on a challenge route before its coordinator is active', async () => {
    const h = await setup({ challenge: true, queryString: true });
    expect(h.component.challengeActive()).toBe(false);
    expect(h.dispatch.connectionCatalog).not.toHaveBeenCalled();
    expect(h.fx.dispatchStart).not.toHaveBeenCalled();
    expect(h.component.queryBodyText()).toBeUndefined();
    expect(h.component.queryId).toBe('');
    expect(h.component.queryState).toMatchObject({ id: '' });
  });

  it.each(['loading', 'error', 'ready'] as const)(
    'ignores q, queryType, connection and run while the routed challenge is %s',
    async (phase) => {
      const h = await setup({
        challenge: true,
        queryString: true,
        challengeCoordinator: challengeCoordinatorStub(phase),
      });
      expect(h.component.challengeActive()).toBe(true);
      expect(h.dispatch.connectionCatalog).not.toHaveBeenCalled();
      expect(h.fx.dispatchStart).not.toHaveBeenCalled();
      expect(h.component.queryBodyText()).toBeUndefined();
      expect(h.component.queryId).toBe('');
      expect(h.component.queryState).toMatchObject({ id: '' });
    },
  );

  it.each(['loading', 'error'] as const)(
    'ignores a legacy sql/run fragment while the routed challenge is %s',
    async (phase) => {
      const h = await setup({
        challenge: true,
        fragment: hash,
        challengeCoordinator: challengeCoordinatorStub(phase),
      });
      expect(h.dispatch.connectionCatalog).not.toHaveBeenCalled();
      expect(h.fx.dispatchStart).not.toHaveBeenCalled();
      expect(h.component.queryBodyText()).toBeUndefined();
      expect(h.component.queryState).toMatchObject({ id: '' });
    },
  );

  it('never lets an ordinary source response create or run an editor after challenge entry', async () => {
    let finish!: (value: ReturnType<typeof publicHandoffConnection>[]) => void;
    const h = await setup({
      catalog: new Promise((resolve) => {
        finish = resolve;
      }),
    });
    expect(h.dispatch.connectionCatalog).toHaveBeenCalledOnce();
    const ordinaryState = h.component.queryState;
    // The same live page is reused by the challenge route (cached context).
    h.route.snapshot.data = { challenge: true };
    h.route.snapshot.paramMap = convertToParamMap({
      ...ref,
      challengeId: 'delete-duplicates',
      revision: '1',
    });
    h.params.next(convertToParamMap({}));
    await h.fixture.whenStable();
    h.component.ionViewWillLeave();
    h.component.ionViewWillEnter();
    finish([publicHandoffConnection()]);
    await h.fixture.whenStable();
    expect(h.fx.dispatchStart).not.toHaveBeenCalled();
    expect(h.component.queryBodyText()).not.toBe(sql);
    expect(h.component.queryState).toBe(ordinaryState);
  });
});
