import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { QueryPageComponent } from './query-page.component';
import { QueryEditorStateService } from '../../query-editor-state-service';
import type { IQueryEditorState, IQueryState } from '../../../editor/models';
import { QueryContextSqlService } from '../../query-context-sql.service';
import { QueryDispatchService } from '../../query-dispatch.service';
import { QueriesService } from '../../queries.service';
import { DatatugNavContextService } from '../../../services/nav/datatug-nav-context.service';
import { ProjectMeaningsService } from '../../../meanings/project-meanings.service';
import { DemoTableDraftService } from '../../demo-table-draft.service';
import { Coordinator } from '../../../executor/coordinator';
import { EnvironmentService } from '../../../services/unsorted/environment.service';
import {
  AgentContextService,
  SemanticApiService,
} from '@sneat/datatug-semantic';
import { DetectiveClientService } from '../../../detective/detective-client.service';
import { GitHubProjectActivityService } from '../../../services/project/github-project-activity.service';
import { RandomIdService } from '@sneat/random';
import {
  mockErrorLogger,
  provideMockErrorLogger,
} from '../../../testing/error-logger.spec-helper';
import {
  agentContextStub,
  createDispatchFixtures,
  detectiveClientStub,
  githubProjectActivityStub,
  queryDispatchTestStub,
} from './query-page.spec-helper';
import {
  CHALLENGE_RUNTIME,
  ChallengePageCoordinator,
  type ChallengeQueryHost,
} from '../../../challenges/challenge-page-coordinator';
import { GithubProjectBinaryReaderService } from '../../../services/repo/github/github-project-binary-reader.service';
import { GithubProjectReaderService } from '../../../services/repo/github/github-project-reader.service';
import { ChallengeRuntime } from '../../../challenges/challenge-runtime';
import { InProcessChallengeWorker } from '../../../challenges/challenge-runtime.spec-helper';
import {
  readPublicFixtures,
  readPublicManifestBytes,
} from '../../../challenges/challenge-parity.spec-helper';
import { WalkthroughRouteCoordinator } from '../../../walkthroughs/walkthrough-route-coordinator';
import type { WalkthroughActivity } from '@datatug/product-profiles/tab-runtime';
import { ProductActivityService } from '../../../services/product-activity.service';
import { QueryType } from '../../../models/definition/query-def';

const fx = createDispatchFixtures();
const COMMIT = 'a'.repeat(40);
const PROJECT_REF = {
  storeId: 'github.com',
  projectId: 'datatug-demo-project@datatug@demo-project-1',
  branch: 'main',
};

function challengeRoute() {
  return {
    data: { challenge: true },
    queryParamMap: of(convertToParamMap({ commit: COMMIT })),
    paramMap: of(
      convertToParamMap({ challengeId: 'delete-duplicates', revision: '1' }),
    ),
    fragment: of(null),
    snapshot: {
      data: { challenge: true },
      paramMap: convertToParamMap({
        challengeId: 'delete-duplicates',
        revision: '1',
      }),
      queryParamMap: convertToParamMap({ commit: COMMIT }),
      params: {},
    },
  };
}

/**
 * A routed challenge address whose path parameters really change while the
 * query string (the exact commit) stays the same — the chapter-transition shape
 * an Ionic-cached query page sees.
 */
function mutableChallengeRoute() {
  const paramMap = new BehaviorSubject(
    convertToParamMap({ challengeId: 'delete-duplicates', revision: '1' }),
  );
  const queryParamMap = new BehaviorSubject(
    convertToParamMap({ commit: COMMIT }),
  );
  const snapshot = {
    data: { challenge: true },
    paramMap: paramMap.value,
    queryParamMap: queryParamMap.value,
    params: {},
  };
  return {
    route: {
      data: { challenge: true },
      paramMap: paramMap.asObservable(),
      queryParamMap: queryParamMap.asObservable(),
      fragment: of(null),
      snapshot,
    },
    goRevision(revision: number): void {
      const next = convertToParamMap({
        challengeId: 'delete-duplicates',
        revision: String(revision),
      });
      snapshot.paramMap = next;
      paramMap.next(next);
    },
  };
}

/** A stateful stand-in for the shared singleton editor service: emits like the real one. */
function challengeEditorService() {
  let current: IQueryEditorState | undefined;
  const states = new BehaviorSubject<IQueryEditorState | undefined>(undefined);
  const emit = (next: IQueryEditorState | undefined): void => {
    current = next;
    states.next(next);
  };
  return {
    queryEditorState: states.asObservable(),
    newQuery: vi.fn((state: IQueryState) => {
      emit({
        currentQueryId: state.id,
        activeQueries: [...(current?.activeQueries ?? []), state],
      });
      return state;
    }),
    updateQueryState: vi.fn((state: IQueryState) => {
      emit({
        currentQueryId: current?.currentQueryId,
        activeQueries: (current?.activeQueries ?? []).map((item) =>
          item.id === state.id ? state : item,
        ),
      });
    }),
    setCurrentQuery: vi.fn((id: string) => {
      emit({
        currentQueryId: id,
        activeQueries: current?.activeQueries ?? [],
      });
    }),
    getQueryState: vi.fn((id: string) =>
      current?.activeQueries.find((item) => item.id === id),
    ),
    closeQuery: vi.fn((state: IQueryState) => {
      emit({
        currentQueryId:
          current?.currentQueryId === state.id
            ? undefined
            : current?.currentQueryId,
        activeQueries: (current?.activeQueries ?? []).filter(
          (item) => item.id !== state.id,
        ),
      });
    }),
    openQuery: vi.fn(),
    saveQuery: vi.fn(),
  };
}

function challengeReader(options: { readonly twoSqlParts?: boolean } = {}) {
  const fixtures = readPublicFixtures();
  const parsedManifest = JSON.parse(
    new TextDecoder().decode(readPublicManifestBytes()),
  ) as { challengeId: string; revision: number; timing: string; parts: unknown[] };
  parsedManifest.timing = 'off';
  if (options.twoSqlParts) {
    const first = parsedManifest.parts[0] as Record<string, unknown>;
    parsedManifest.parts = [
      first,
      { ...first, id: 'delete-duplicates-again', title: 'Second SQL part' },
    ];
  }
  const manifestFor = (challengeId: string, revision: number): Uint8Array =>
    new TextEncoder().encode(
      JSON.stringify({ ...parsedManifest, challengeId, revision }),
    );
  return {
    read: vi.fn(async (request: { readonly path: string }) => {
      const manifestPath =
        /^challenges\/([^/]+)\/(\d+)\.json$/u.exec(request.path);
      if (manifestPath !== null)
        return {
          bytes: manifestFor(
            manifestPath[1] as string,
            Number(manifestPath[2]),
          ).slice(),
        };
      const match =
        /^challenges\/[^/]+\/fixtures\/([^/]+)\.db$/u.exec(request.path);
      const fixture = match ? fixtures[match[1]] : undefined;
      if (fixture === undefined) throw new Error('fixture unavailable');
      return { bytes: fixture.slice() };
    }),
  };
}

describe('QueryPageComponent guided challenge adapter', () => {
  async function create(
    options: {
      readonly reader?: { read: ReturnType<typeof vi.fn> };
      readonly twoSqlParts?: boolean;
      readonly keepStorage?: boolean;
      readonly logger?: ReturnType<typeof mockErrorLogger>;
      readonly route?: unknown;
      readonly walkthrough?: unknown;
    } = {},
  ): Promise<QueryPageComponent> {
    if (!options.keepStorage) sessionStorage.clear();
    Object.defineProperty(window, 'history', {
      value: { ...window.history, state: { query: undefined } },
      writable: true,
      configurable: true,
    });
    const editor = challengeEditorService();
    await TestBed.configureTestingModule({
      imports: [QueryPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        ChallengePageCoordinator,
        { provide: ProjectMeaningsService, useValue: {} },
        {
          provide: GitHubProjectActivityService,
          useValue: githubProjectActivityStub(),
        },
        provideMockErrorLogger(options.logger),
        {
          provide: RandomIdService,
          useValue: { newRandomId: vi.fn(() => 'test-id') },
        },
        {
          provide: DatatugNavContextService,
          useValue: {
            currentProject: of(undefined),
            currentEnv: of(undefined),
            setCurrentEnvironment: vi.fn(),
          },
        },
        { provide: ActivatedRoute, useValue: options.route ?? challengeRoute() },
        {
          provide: Router,
          useValue: {
            navigate: vi.fn(() => Promise.resolve(true)),
            events: of(),
            currentNavigation: vi.fn(() => null),
            lastSuccessfulNavigation: vi.fn(() => null),
          },
        },
        {
          provide: QueryContextSqlService,
          useValue: { setSql: vi.fn(), setTarget: vi.fn() },
        },
        {
          provide: DemoTableDraftService,
          useValue: { read: vi.fn(), consume: vi.fn() },
        },
        {
          provide: QueriesService,
          useValue: {
            devicePersonal: { list: vi.fn(async () => []) },
            authentication: () => of({ status: 'anonymous' }),
            branches: vi.fn(() => of({ branches: [], currentBranch: 'main' })),
          },
        },
        { provide: Coordinator, useValue: { execute: vi.fn() } },
        {
          provide: QueryEditorStateService,
          useValue: editor,
        },
        { provide: EnvironmentService, useValue: { getEnvSummary: vi.fn() } },
        { provide: SemanticApiService, useValue: { runQuery: vi.fn() } },
        { provide: DetectiveClientService, useValue: detectiveClientStub() },
        { provide: QueryDispatchService, useValue: queryDispatchTestStub(fx) },
        { provide: AgentContextService, useValue: agentContextStub() },
        {
          provide: GithubProjectBinaryReaderService,
          useValue: options.reader ?? challengeReader({ twoSqlParts: options.twoSqlParts }),
        },
        {
          provide: GithubProjectReaderService,
          useValue: { getQuery: vi.fn() },
        },
        {
          provide: CHALLENGE_RUNTIME,
          useValue: new ChallengeRuntime({
            createWorker: () => new InProcessChallengeWorker(),
          }),
        },
        ...(options.walkthrough === undefined
          ? []
          : [
              {
                provide: WalkthroughRouteCoordinator,
                useValue: options.walkthrough,
              },
            ]),
      ],
    })
      .overrideComponent(QueryPageComponent, {
        set: {
          imports: [],
          template: '',
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          providers: [],
        },
      })
      .compileComponents();
    const fixture = TestBed.createComponent(QueryPageComponent);
    fixture.detectChanges();
    return fixture.componentInstance;
  }

  it('establishes training identity before subscriptions and installs an empty starter in the existing editor', async () => {
    const component = await create();
    const editor = TestBed.inject(QueryEditorStateService);
    expect(component.challengeActive()).toBe(true);
    expect(TestBed.inject(ChallengePageCoordinator).pin()).toEqual({
      challengeId: 'delete-duplicates',
      revision: 1,
      commit: COMMIT,
    });
    expect(editor.newQuery).toHaveBeenCalledWith(
      expect.objectContaining({
        id: expect.stringContaining('challenge/delete-duplicates/v/1/'),
        isNew: true,
        queryType: 'SQL',
        request: { queryType: 'SQL', text: '' },
        def: expect.objectContaining({
          id: expect.stringContaining('challenge/delete-duplicates/v/1/'),
          request: { queryType: 'SQL', text: '' },
        }),
        saveSupported: true,
      }),
    );
    expect(editor.setCurrentQuery).toHaveBeenCalled();
    // The normal change handler derives the body from `state.def.request`: a
    // request-only transient state would render `undefined` here.
    expect(component.queryBodyText()).toBe('');
  });

  it('edits the cold real editor state and submits each SQL part draft independently', async () => {
    const component = await create({ twoSqlParts: true });
    const coordinator = TestBed.inject(ChallengePageCoordinator);
    coordinator.setProject(PROJECT_REF);
    await coordinator.ensureOpen();
    await vi.waitFor(() => expect(coordinator.phase()).toBe('ready'));
    expect(component.queryBodyText()).toBe('');
    const reference = coordinator.referenceFor(
      coordinator.manifest()?.parts[0] as never,
    );
    expect(reference).toBeTruthy();

    component.queryTextChanged(
      new CustomEvent('ionChange', { detail: { value: reference ?? '' } }),
    );
    expect(component.queryBodyText()).toBe(reference);
    expect(coordinator.sqlDrafts()['delete-duplicates']).toBe(reference);

    coordinator.selectSqlPart('delete-duplicates-again');
    expect(component.queryBodyText()).toBe('');
    component.queryTextChanged(
      new CustomEvent('ionChange', { detail: { value: 'SELECT 1;' } }),
    );
    expect(coordinator.sqlDrafts()).toMatchObject({
      'delete-duplicates': reference,
      'delete-duplicates-again': 'SELECT 1;',
    });

    await coordinator.submit();
    expect(coordinator.completed()).toBe(false);
    expect(
      coordinator.feedback().find((part) => part.partId === 'delete-duplicates')
        ?.outcome,
    ).toBe('pass');
    expect(
      coordinator.feedback().find(
        (part) => part.partId === 'delete-duplicates-again',
      )?.outcome,
    ).toBe('fail');

    component.queryTextChanged(
      new CustomEvent('ionChange', { detail: { value: reference ?? '' } }),
    );
    await coordinator.submit();
    expect(coordinator.completed()).toBe(true);

    coordinator.selectSqlPart('delete-duplicates');
    expect(component.queryBodyText()).toBe(reference);
  });

  it('edits and resets an environment-less challenge attempt without an editor-state error or an invented environment', async () => {
    const logger = mockErrorLogger();
    const component = await create({ logger });
    const editor = TestBed.inject(QueryEditorStateService);
    const coordinator = TestBed.inject(ChallengePageCoordinator);
    coordinator.setProject(PROJECT_REF);
    await coordinator.ensureOpen();
    await vi.waitFor(() => expect(coordinator.phase()).toBe('ready'));

    component.queryTextChanged(
      new CustomEvent('ionChange', { detail: { value: 'SELECT 1 AS value' } }),
    );
    expect(component.queryBodyText()).toBe('SELECT 1 AS value');
    expect(coordinator.sqlDrafts()['delete-duplicates']).toBe(
      'SELECT 1 AS value',
    );

    // A guided attempt is not a project query: the real editor service can
    // hand this handler an empty environment list (the challenge project has no
    // logical environments). Indexing `[0]` threw inside the handler, and the
    // error logger's visible toast then stole focus mid-typing.
    const attempt = editor.getQueryState(component.queryId ?? '');
    expect(attempt).toBeDefined();
    logger.logError.mockClear();
    editor.updateQueryState({ ...(attempt as IQueryState), environments: [] });
    expect(
      logger.logError,
      'an environment-less challenge state is not an error',
    ).not.toHaveBeenCalled();
    expect(component.queryState.environments).toEqual([]);
    expect(
      component.activeEnv,
      'no project environment may be invented for the challenge attempt',
    ).toBeUndefined();

    // Reset is the same cold transaction the diagnostic browser case repeats:
    // it clears the rendered editor through another environment-less state.
    expect(await coordinator.reset(true)).toBe(true);
    expect(component.queryBodyText()).toBe('');
    expect(logger.logError).not.toHaveBeenCalled();
    expect(component.queryState.environments).toEqual([]);
    expect(component.activeEnv).toBeUndefined();
  });

  it('restores per-part SQL drafts and the active part on a cold reload', async () => {
    const first = await create({ twoSqlParts: true });
    const coordinator = TestBed.inject(ChallengePageCoordinator);
    coordinator.setProject(PROJECT_REF);
    await coordinator.ensureOpen();
    await vi.waitFor(() => expect(coordinator.phase()).toBe('ready'));
    first.queryTextChanged(
      new CustomEvent('ionChange', { detail: { value: 'SELECT 1;' } }),
    );
    coordinator.selectSqlPart('delete-duplicates-again');
    first.queryTextChanged(
      new CustomEvent('ionChange', { detail: { value: 'SELECT 2;' } }),
    );
    expect(coordinator.sqlDrafts()).toMatchObject({
      'delete-duplicates': 'SELECT 1;',
      'delete-duplicates-again': 'SELECT 2;',
    });

    TestBed.resetTestingModule();
    const second = await create({ twoSqlParts: true, keepStorage: true });
    const reloaded = TestBed.inject(ChallengePageCoordinator);
    reloaded.setProject(PROJECT_REF);
    await reloaded.ensureOpen();
    await vi.waitFor(() => expect(reloaded.phase()).toBe('ready'));
    expect(reloaded.selectedSqlPartId()).toBe('delete-duplicates-again');
    expect(reloaded.sqlDrafts()).toMatchObject({
      'delete-duplicates': 'SELECT 1;',
      'delete-duplicates-again': 'SELECT 2;',
    });
    expect(second.queryBodyText()).toBe('SELECT 2;');
  });

  it('masks Run while the attempt is not started and keeps ordinary dispatch out of training mode', async () => {
    const component = await create();
    const coordinator = TestBed.inject(ChallengePageCoordinator);
    expect(component.nativeRunDisabled()).toBe(true);
    expect(component.nativeRunBlock()?.message).toBeTruthy();

    const run = vi.spyOn(coordinator, 'runExploration');
    component.runQuery();
    expect(run).toHaveBeenCalledWith('');
    expect(fx.dispatchStart).not.toHaveBeenCalled();

    // Direct handler calls, not only the hidden UI, must not reach production execution.
    component['runQueryWithPinnedInput']();
    await component['runHostedSavedQuery'](
      { storeId: 'github.com', projectId: 'repo@org' },
      'query',
      undefined,
      0,
    );
    await component['runSessionQuery']();
    expect(fx.dispatchStart).not.toHaveBeenCalled();
  });

  it('dispatches guided Run even while an ordinary public handoff reports loading', async () => {
    const component = await create();
    const coordinator = TestBed.inject(ChallengePageCoordinator);
    const run = vi.spyOn(coordinator, 'runExploration');
    component.publicSqlHandoffLoading.set(true);
    component.runQuery();
    expect(run).toHaveBeenCalledWith('');
    expect(fx.dispatchStart).not.toHaveBeenCalled();
    component.publicSqlHandoffLoading.set(false);
  });

  it('never publishes an ordinary query.completed fact from guided training Run', async () => {
    const component = await create();
    const seen: WalkthroughActivity[] = [];
    TestBed.inject(ProductActivityService).subscribe((activity) =>
      seen.push(activity),
    );
    const run = vi.spyOn(
      TestBed.inject(ChallengePageCoordinator),
      'runExploration',
    );

    component.runQuery();

    expect(run).toHaveBeenCalledWith('');
    expect(fx.dispatchStart).not.toHaveBeenCalled();
    expect(seen).toEqual([]);
  });

  it('never publishes a route.loaded fact from the guided training editor', async () => {
    const component = await create();
    const seen: WalkthroughActivity[] = [];
    TestBed.inject(ProductActivityService).subscribe((activity) =>
      seen.push(activity),
    );
    const editor = TestBed.inject(QueryEditorStateService) as unknown as {
      newQuery(state: IQueryState): void;
    };
    editor.newQuery({
      id: 'training-query',
      queryType: QueryType.SQL,
      request: { queryType: QueryType.SQL, text: 'SELECT 1' },
      def: {
        id: 'training-query',
        title: 'Training',
        request: { queryType: QueryType.SQL, text: 'SELECT 1' },
      },
      isNew: false,
      isLoading: false,
    } as IQueryState);

    component.ionViewWillEnter();
    component.ionViewDidEnter();

    expect(component.challengeActive()).toBe(true);
    expect(seen.filter((activity) => activity.signal === 'route.loaded')).toEqual(
      [],
    );
  });

  it('proves direct Save, branch, runtime and environment handlers cannot write or select production targets', async () => {
    const component = await create();
    const editor = TestBed.inject(QueryEditorStateService);
    const queries = TestBed.inject(QueriesService);
    const router = TestBed.inject(Router);
    const coordinator = TestBed.inject(ChallengePageCoordinator);
    const selectedBefore = component.selectedWorkingCopy();
    const environmentsBefore = component.agentRunEnvironments().length;

    component.saveChanges();
    component.reloadSavedQuery();
    component.loadQueryBranches();
    component.queryBranchChanged(
      new CustomEvent('ionChange', { detail: { value: 'production' } }),
    );
    component.selectWorkingCopy('production');
    component.selectAgentRunEnvironment('production');
    component.changeHostedEnvironment('production');
    await component.loadWorkingCopies();

    expect(editor.saveQuery).not.toHaveBeenCalled();
    expect(queries.branches).not.toHaveBeenCalled();
    expect(component.selectedWorkingCopy()).toBe(selectedBefore);
    expect(component.agentRunEnvironments().length).toBe(environmentsBefore);
    expect(router.navigate).not.toHaveBeenCalled();
    expect(coordinator.notice()).toBeUndefined();
  });

  it('does not normalise the pinned challenge URL or manufacture a saved query id', async () => {
    const component = await create();
    const router = TestBed.inject(Router);
    component.updateUrl();
    component['setQueryId']('manufactured-query');
    expect(router.navigate).not.toHaveBeenCalled();
    expect(component.queryId).not.toBe('manufactured-query');
  });

  it('releases the singleton editor identity on leave and reinstalls it on re-entry', async () => {
    const component = await create();
    const editor = TestBed.inject(QueryEditorStateService);
    component.ionViewWillLeave();
    expect(editor.closeQuery).toHaveBeenCalled();
    component.ionViewWillEnter();
    expect(editor.newQuery).toHaveBeenCalled();
  });

  it('re-reads the matched challenge pin when the path parameters change on the same route', async () => {
    const mutable = mutableChallengeRoute();
    const component = await create({ route: mutable.route });
    const coordinator = TestBed.inject(ChallengePageCoordinator);
    expect(component.challengeActive()).toBe(true);
    coordinator.setProject(PROJECT_REF);
    await coordinator.ensureOpen();
    await vi.waitFor(() => expect(coordinator.phase()).toBe('ready'));
    expect(coordinator.pin()?.revision).toBe(1);

    // A chapter transition changes only `/challenge/:id/v/:revision`; the exact
    // commit in the query string stays identical, so a query-param-only
    // subscription can never see this transition.
    mutable.goRevision(2);

    await vi.waitFor(() => expect(coordinator.pin()?.revision).toBe(2));
    await vi.waitFor(() => expect(coordinator.phase()).toBe('ready'));
    expect(coordinator.manifest()?.revision).toBe(2);
    expect(coordinator.editorId()).toContain('/v/2/');
  });

  it('awaits the one walkthrough admission for this page route before reading canonical bytes', async () => {
    const route = challengeRoute();
    let settle!: () => void;
    const admitted = new Promise<undefined>((resolve) => {
      settle = () => resolve(undefined);
    });
    const owner = {
      declaredChallengeAssetsForRoute: vi.fn(() => admitted),
      acceptChallengeAttemptContext: vi.fn(),
      acceptChallengeValidation: vi.fn(),
    };
    const reader = challengeReader();
    const component = await create({ route, reader, walkthrough: owner });
    expect(component.challengeActive()).toBe(true);
    const coordinator = TestBed.inject(ChallengePageCoordinator);
    coordinator.setProject(PROJECT_REF);
    const opening = coordinator.ensureOpen();
    await Promise.resolve();

    // The page's own matched route is handed to the one existing walkthrough
    // owner; no canonical pinned manifest may be read before that admission
    // settles.
    expect(owner.declaredChallengeAssetsForRoute).toHaveBeenCalledWith(
      route,
      PROJECT_REF,
      {
        challengeId: 'delete-duplicates',
        revision: 1,
        commit: COMMIT,
      },
      expect.any(AbortSignal),
    );
    expect(reader.read).not.toHaveBeenCalled();

    settle();
    await opening;
    await vi.waitFor(() => expect(coordinator.phase()).toBe('ready'));
    expect(reader.read).toHaveBeenCalled();
  });

  it('re-publishes its own project when a cached page becomes the active owner again', async () => {
    const component = await create();
    const coordinator = TestBed.inject(ChallengePageCoordinator);
    const pageProject = { ref: PROJECT_REF };
    (component as unknown as { project?: unknown }).project = pageProject;
    const otherHost: ChallengeQueryHost = {
      setEditorSql: vi.fn(),
      readEditorSql: () => '',
      showResult: vi.fn(),
      clearResult: vi.fn(),
      setRunError: vi.fn(),
      setRunning: vi.fn(),
      confirmReset: () => true,
      relinquishEditor: vi.fn(),
    };
    coordinator.attachHost(otherHost);
    const setProject = vi.spyOn(coordinator, 'setProject');

    component.ionViewWillEnter();

    expect(setProject).toHaveBeenCalledWith(PROJECT_REF);
  });

  it('keeps the active page owned when a previously cached page leaves', async () => {
    const component = await create();
    const coordinator = TestBed.inject(ChallengePageCoordinator);
    coordinator.setProject(PROJECT_REF);
    await coordinator.ensureOpen();
    await vi.waitFor(() => expect(coordinator.phase()).toBe('ready'));

    // Ionic mounts the next page (same route-scoped coordinator) and only then
    // tears down the cached previous page. That late leave must not suspend the
    // context the new page now owns.
    const nextPageHost: ChallengeQueryHost = {
      setEditorSql: vi.fn(),
      readEditorSql: () => '',
      showResult: vi.fn(),
      clearResult: vi.fn(),
      setRunError: vi.fn(),
      setRunning: vi.fn(),
      confirmReset: () => true,
      relinquishEditor: vi.fn(),
    };
    coordinator.attachHost(nextPageHost);
    component.ionViewWillLeave();
    expect(coordinator.phase()).toBe('ready');
    expect(coordinator.active()).toBe(true);

    // A real re-entry makes this page the visible owner again, so its own leave
    // still suspends and disposes the attempt context.
    component.ionViewWillEnter();
    component.ionViewWillLeave();
    expect(coordinator.phase()).toBe('idle');
  });
});
