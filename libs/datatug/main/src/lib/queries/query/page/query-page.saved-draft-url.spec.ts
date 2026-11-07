import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { BehaviorSubject, Subject, of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SneatAuthStateService } from '@sneat/auth-core';
import { RandomIdService } from '@sneat/random';
import {
  AgentContextService,
  SemanticApiService,
} from '@sneat/datatug-semantic';
import { QueryPageComponent } from './query-page.component';
import { QueryEditorStateService } from '../../query-editor-state-service';
import { QueriesService } from '../../queries.service';
import { QueryDispatchService } from '../../query-dispatch.service';
import { QueryContextSqlService } from '../../query-context-sql.service';
import { DemoTableDraftService } from '../../demo-table-draft.service';
import { DatatugNavContextService } from '../../../services/nav/datatug-nav-context.service';
import { ProjectMeaningsService } from '../../../meanings/project-meanings.service';
import { ProjectMutationService } from '../../../services/project/project-mutation.service';
import { ProjectLifecycleService } from '../../../project/lifecycle/project-lifecycle.service';
import { GitHubProjectActivityService } from '../../../services/project/github-project-activity.service';
import { EnvironmentService } from '../../../services/unsorted/environment.service';
import { Coordinator } from '../../../executor/coordinator';
import { DetectiveClientService } from '../../../detective/detective-client.service';
import type { IProjectContext } from '../../../nav/nav-models';
import type { IQueryState } from '../../../editor/models';
import {
  QueryType,
  type IQueryDef,
  type ITextQueryRequest,
} from '../../../models/definition/query-def';
import { provideMockErrorLogger } from '../../../testing/error-logger.spec-helper';
import {
  agentContextStub,
  createDispatchFixtures,
  detectiveClientStub,
  githubProjectActivityStub,
  queryDispatchTestStub,
} from './query-page.spec-helper';

const ref = { storeId: 'firestore', spaceID: 'space', projectId: 'project' };
const definition: IQueryDef = {
  id: 'saved-query',
  title: 'Copy reference query',
  connectionId: 'chinook-sqlite',
  request: {
    queryType: QueryType.TugQL,
    text: 'from:\n  name: Customer\nlimit: 100\n',
  } as ITextQueryRequest,
};
const initialUrl =
  'https://datatug.app/space/space/store/firestore/project/project/query?demoDraft=consumed-token&draft=1&env=dev&runtime=project&editor=text';

async function setup() {
  TestBed.resetTestingModule();
  const auth = new BehaviorSubject({
    status: 'authenticated',
    user: { uid: 'actor' },
  });
  const context = agentContextStub();
  const completion = new Subject<void>();
  const queryParameters = new BehaviorSubject(convertToParamMap({}));
  const activePage: { component?: QueryPageComponent } = {};
  let navigation: { id: number; extras: { info?: unknown } } | null = null;
  let navigationInfo: (info: unknown) => unknown = (info) => info;
  const route = {
    queryParamMap: queryParameters.asObservable(),
    paramMap: of(convertToParamMap({})),
    snapshot: {
      queryParamMap: convertToParamMap({}),
      paramMap: convertToParamMap({}),
      params: {},
    },
    children: [],
  };
  let url = new URL(initialUrl);
  const router = {
    events: of(),
    currentNavigation: vi.fn(() => navigation),
    lastSuccessfulNavigation: vi.fn(() => null),
    routerState: { root: { children: [route] } },
    navigate: vi.fn(
      (
        _commands: unknown[],
        options: { queryParams: Record<string, unknown>; info?: unknown },
      ) => {
        // Apply Angular's merged query-param contract so assertions inspect the
        // resulting navigable address, not a manually forged saved-query URL.
        const next = new URL(url);
        for (const [key, value] of Object.entries(options.queryParams)) {
          if (value === undefined || value === null)
            next.searchParams.delete(key);
          else next.searchParams.set(key, String(value));
        }
        url = next;
        route.snapshot.queryParamMap = convertToParamMap(
          Object.fromEntries(url.searchParams),
        );
        navigation = { id: 2, extras: { info: navigationInfo(options.info) } };
        // Exercise the owning route consumer, including its reload decision.
        queryParameters.next(route.snapshot.queryParamMap);
        navigation = null;
        return Promise.resolve(true);
      },
    ),
  };
  const editor = {
    queryEditorState: of(undefined),
    updateQueryState: vi.fn(),
    openQuery: vi.fn(),
    newQuery: vi.fn(),
    getQueryState: vi.fn(() => activePage.component?.queryState),
    reloadQuery: vi.fn(),
    saveQuery: vi.fn(() => completion.asObservable()),
  };
  const drafts = { read: vi.fn(), consume: vi.fn() };
  await TestBed.configureTestingModule({
    imports: [QueryPageComponent],
    providers: [
      { provide: ProjectMeaningsService, useValue: {} },
      { provide: ProjectMutationService, useValue: { isDemo: () => false } },
      { provide: ProjectLifecycleService, useValue: { manage: vi.fn() } },
      {
        provide: GitHubProjectActivityService,
        useValue: githubProjectActivityStub(),
      },
      provideMockErrorLogger(),
      {
        provide: RandomIdService,
        useValue: { newRandomId: () => 'random-id' },
      },
      {
        provide: DatatugNavContextService,
        useValue: {
          currentProject: of({ ref }),
          currentEnv: of(undefined),
          setCurrentEnvironment: vi.fn(),
        },
      },
      { provide: ActivatedRoute, useValue: route },
      { provide: Router, useValue: router },
      {
        provide: QueryContextSqlService,
        useValue: { setSql: vi.fn(), setTarget: vi.fn() },
      },
      { provide: DemoTableDraftService, useValue: drafts },
      {
        provide: QueriesService,
        useValue: {
          devicePersonal: { list: async () => [] },
          authentication: () => auth,
          capabilities: vi.fn(() => of({ querySave: true })),
        },
      },
      { provide: Coordinator, useValue: { execute: vi.fn() } },
      { provide: QueryEditorStateService, useValue: editor },
      { provide: EnvironmentService, useValue: { getEnvSummary: vi.fn() } },
      { provide: SemanticApiService, useValue: { runQuery: vi.fn() } },
      { provide: DetectiveClientService, useValue: detectiveClientStub() },
      {
        provide: QueryDispatchService,
        useValue: queryDispatchTestStub(createDispatchFixtures()),
      },
      { provide: AgentContextService, useValue: context },
      { provide: SneatAuthStateService, useValue: { authState: auth } },
    ],
  })
    .overrideComponent(QueryPageComponent, {
      set: {
        imports: [],
        template: '',
        providers: [],
        schemas: [CUSTOM_ELEMENTS_SCHEMA],
      },
    })
    .compileComponents();
  const fixture = TestBed.createComponent(QueryPageComponent);
  const page = fixture.componentInstance;
  activePage.component = page;
  const component = page;
  vi.spyOn(
    component as unknown as { setActiveEnv(id: string): void },
    'setActiveEnv',
  ).mockImplementation(() => undefined);
  page.project = { ref: { ...ref } } as IProjectContext;
  page.queryState = {
    id: definition.id,
    title: definition.title,
    def: definition,
    request: definition.request,
    isNew: true,
    isSaving: false,
    activeEnv: { id: 'dev' },
  } as IQueryState;
  page.editorTab = 'text';
  page['demoDraftEntry'] = {
    token: 'consumed-token',
    identityKey: 'original-entry',
    queryId: definition.id,
  };
  // Successful restore consumes the port's token and retains this attempt;
  // failed restore clears it and publishes demoDraftRecovery instead.
  page['demoDraftAttempt'] = 'consumed-token';
  route.snapshot.queryParamMap = convertToParamMap(
    Object.fromEntries(url.searchParams),
  );
  page['entryRouteKey'] = JSON.stringify({
    demoDraft: 'consumed-token',
    resultId: null,
    runtime: 'project',
    requestedEnv: 'dev',
  });
  const confirm = () => {
    // The editor's save observable emits only after publishing the persisted
    // definition and clearing isSaving, matching the owning service contract.
    component.queryState = {
      ...component.queryState,
      def: { ...definition },
      isNew: false,
      isSaving: false,
      revision: 'confirmed-revision',
      saveError: undefined,
    };
    completion.next();
  };
  return {
    page: component,
    fixture,
    editor,
    router,
    route,
    auth,
    context,
    drafts,
    completion,
    confirm,
    url: () => url,
    navigationInfo: (transform: (info: unknown) => unknown) => {
      navigationInfo = transform;
    },
  };
}

describe('confirmed table-query save produces a persistent owning URL', () => {
  let previousHistoryState: unknown;
  beforeEach(() => {
    previousHistoryState = window.history.state;
    // Angular Router creates a history-state object before activating this page.
    window.history.replaceState({ query: undefined }, '');
  });
  afterEach(() => window.history.replaceState(previousHistoryState, ''));
  it('leaves the consumed-token draft address alone while pending, then replaces it with the confirmed query identity', async () => {
    const h = await setup();
    h.page.saveChanges();
    expect(h.editor.saveQuery).toHaveBeenCalledWith(
      expect.objectContaining({ id: definition.id, isNew: true }),
      ref,
    );
    expect(h.router.navigate).not.toHaveBeenCalled();
    expect(h.url().searchParams.get('demoDraft')).toBe('consumed-token');
    h.confirm();
    expect(h.router.navigate).toHaveBeenCalledOnce();
    expect(h.router.navigate.mock.calls[0][1]).toMatchObject({
      replaceUrl: true,
      relativeTo: h.route,
      queryParamsHandling: 'merge',
    });
    expect(h.url().pathname).toBe(
      '/space/space/store/firestore/project/project/query',
    );
    expect(Object.fromEntries(h.url().searchParams)).toEqual({
      id: definition.id,
      env: 'dev',
      runtime: 'project',
      editor: 'text',
    });
    // The resulting permalink cannot attempt one-shot restoration again.
    // Actual cold owning reads/execution are covered by the provider journey.
    expect(h.url().searchParams.get('draft')).toBeNull();
    await h.page['restoreDemoTableDraft']();
    expect(h.drafts.read).not.toHaveBeenCalled();
    expect(h.page.demoDraftRecovery()).toBeUndefined();
  });

  it('preserves edits made while saving when its own permanent URL reaches trackQueryParams', async () => {
    const h = await setup();
    h.page.saveChanges();
    const editedRequest = {
      queryType: QueryType.TugQL,
      text: 'from:\n  name: Customer\nlimit: 7\n',
    } as ITextQueryRequest;
    h.page.queryState = {
      ...h.page.queryState,
      title: 'New unsaved edits',
      request: editedRequest,
    };
    h.confirm();
    expect(h.url().searchParams.get('id')).toBe(definition.id);
    expect(h.url().searchParams.has('demoDraft')).toBe(false);
    expect(h.editor.reloadQuery).not.toHaveBeenCalled();
    expect(h.page.queryState.request).toBe(editedRequest);
    expect(h.page.queryState.title).toBe('New unsaved edits');
    expect(h.page.isChanged).toBe(true);
  });

  it.each(['external', 'lookalike'])(
    'keeps normal owning reload admission for %s navigation metadata',
    async (mode) => {
      const h = await setup();
      h.navigationInfo((info) =>
        mode === 'external' ? undefined : { ...(info as object) },
      );
      h.page.saveChanges();
      h.confirm();
      expect(h.editor.reloadQuery).toHaveBeenCalledWith(definition.id);
    },
  );

  it('keeps a failed save on the original retriable draft URL', async () => {
    const h = await setup();
    h.page.saveChanges();
    h.completion.error({ status: 503 });
    expect(h.router.navigate).not.toHaveBeenCalled();
    expect(h.url().href).toBe(initialUrl);
  });

  it('requires a persisted same-query state before normalizing an acknowledgement', async () => {
    const h = await setup();
    h.page.saveChanges();
    h.completion.next();
    expect(h.router.navigate).not.toHaveBeenCalled();
    expect(h.url().href).toBe(initialUrl);
  });

  it.each([
    'query',
    'project',
    'actor',
    'credential context',
    'hidden page',
    'in-flight navigation',
    'destroyed page',
    'left and reentered',
  ])('does not redirect a late save after changing %s', async (change) => {
    const h = await setup();
    h.page.saveChanges();
    h.page.queryState = {
      ...h.page.queryState,
      def: definition,
      isNew: false,
      isSaving: false,
    };
    switch (change) {
      case 'query':
        h.page.queryState = { ...h.page.queryState, id: 'other-query' };
        break;
      case 'project':
        h.page.project = {
          ref: { ...ref, projectId: 'other-project' },
        } as IProjectContext;
        break;
      case 'actor':
        h.auth.next({ status: 'authenticated', user: { uid: 'other-actor' } });
        break;
      case 'credential context':
        h.context.securityContextId.set('other-context');
        break;
      case 'hidden page':
        h.router.routerState.root.children = [];
        break;
      case 'in-flight navigation':
        h.router.currentNavigation.mockReturnValue({ id: 2 } as never);
        break;
      case 'destroyed page':
        h.fixture.destroy();
        break;
      case 'left and reentered':
        // Use the actual lifecycle hook: its visit fence survives re-entry.
        // Rendering is unrelated to this navigation-lifetime assertion.
        vi.spyOn(h.page['changeDetector'], 'detectChanges').mockImplementation(
          () => undefined,
        );
        h.page.ionViewWillLeave();
        h.page.ionViewWillEnter();
        break;
    }
    h.completion.next();
    expect(h.router.navigate).not.toHaveBeenCalled();
    expect(h.url().href).toBe(initialUrl);
  });

  it.each(['failed', 'pending'])(
    'does not hide a %s table restore behind a later save acknowledgement',
    async (state) => {
      const h = await setup();
      h.page['demoDraftAttempt'] = undefined;
      if (state === 'failed')
        h.page.demoDraftRecovery.set(
          'The original browser draft could not be restored.',
        );
      else h.page.demoDraftLoading.set(true);
      h.page.saveChanges();
      h.confirm();
      expect(h.router.navigate).not.toHaveBeenCalled();
      expect(h.url().href).toBe(initialUrl);
      h.page.updateUrl();
      expect(h.url().searchParams.get('demoDraft')).toBe('consumed-token');
      if (state === 'failed')
        expect(h.page.demoDraftRecovery()).toMatch(
          /could not be restored|cannot replace/,
        );
    },
  );

  it('does not erase a foreign table token from a saved-query address', async () => {
    const h = await setup();
    h.page.queryState = { ...h.page.queryState, isNew: false };
    h.page['demoDraftEntry'] = {
      token: 'other-token',
      identityKey: 'other-entry',
      queryId: definition.id,
    };
    h.page.updateUrl();
    expect(h.url().searchParams.get('demoDraft')).toBe('consumed-token');
  });
});
