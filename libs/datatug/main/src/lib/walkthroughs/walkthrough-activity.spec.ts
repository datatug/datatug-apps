/**
 * End-to-end activity -> evaluator -> atomic progress integration.
 *
 * Every case here runs the actual `WalkthroughRouteCoordinator` load (source
 * admission, chapter access, readiness, progress open) against controlled real
 * reader/readiness ports and the real tab state store, publishes through the
 * singleton `ProductActivityService`, and reads the coordinator's own rows and
 * the store's retained progress. The only stand-in is the transport of the
 * declaration and of the readiness answer, which are ports by design.
 *
 * The coordinator itself owns the one bus subscription, exactly as the root
 * lifetime provides it; there is no separate driver service and no second
 * production coordinator.
 */
import { TestBed } from '@angular/core/testing';
import {
  ActivatedRoute,
  Router,
  convertToParamMap,
  provideRouter,
} from '@angular/router';
import { SneatAuthStateService } from '@sneat/auth-core';
import { AgentContextService } from '@sneat/datatug-semantic';
import type {
  BoardTutorialProgressActivity,
  CheckCompletedActivity,
  ParameterSetActivity,
  QueryCompletedActivity,
  RecordSelectedActivity,
  RouteLoadedActivity,
  WalkthroughActivity,
  WalkthroughActivityScalar,
} from '@datatug/product-profiles/tab-runtime';
import { BehaviorSubject, of } from 'rxjs';
import type { IProjectRef } from '../core/project-context';
import { ChecksPageComponent } from '../detective/checks-page.component';
import { DetectiveClientService } from '../detective/detective-client.service';
import { RetainedEvidenceApiService } from '../evidence/retained-evidence-api.service';
import { QueriesService } from '../queries/queries.service';
import { ProductActivityService } from '../services/product-activity.service';
import { DatatugNavContextService } from '../services/nav/datatug-nav-context.service';
import { ProjectService } from '../services/project/project.service';
import { SessionContextApiService } from '../session-context/session-context-api.service';
import { parseWalkthroughDeclaration } from './walkthrough-declaration';
import type { WalkthroughDeclaration } from './walkthrough-contract';
import { WalkthroughReadinessService } from './walkthrough-readiness.service';
import {
  WALKTHROUGH_TAB_STORE,
  WalkthroughRouteCoordinator,
} from './walkthrough-route-coordinator';
import { WalkthroughSourceReaderService } from './walkthrough-source-reader.service';
import {
  WalkthroughStateStore,
  type WalkthroughCapture,
  type WalkthroughProgress,
} from './walkthrough-state';
import { WALKTHROUGH_TRAINING_COPY } from './walkthrough-training-copy';

/** The project the real Checks page publishes, so its facts are genuine. */
const PROJECT: IProjectRef = {
  storeId: 'firestore',
  spaceID: 'fixture-space',
  projectId: 'fixture-project',
};

const OTHER_PROJECT: IProjectRef = {
  storeId: 'firestore',
  spaceID: 'other-space',
  projectId: 'fixture-project',
};

const COMMIT = 'a'.repeat(40);
const CHECK_ID = 'request-received';

function scalar(value: unknown): WalkthroughActivityScalar {
  if (value === null) return { kind: 'null' };
  if (typeof value === 'boolean') return { kind: 'boolean', value };
  if (typeof value === 'number') {
    return { kind: 'number', lexeme: String(value) };
  }
  if (typeof value === 'string') return { kind: 'string', value };
  throw new Error(`unsupported test scalar: ${String(value)}`);
}

function chapters(): unknown[] {
  const queryStep = (id: string, queryId: string): Record<string, unknown> => ({
    id,
    title: id,
    why: `${id} why`,
    target: { kind: 'query', queryId },
    done: { kind: 'query-run' },
  });
  return [
    {
      id: 'all',
      title: 'All facts',
      why: 'Every ordinary fact.',
      requires: 'anonymous',
      steps: [
        {
          id: 'pick',
          title: 'Pick',
          why: 'Pick why',
          target: { kind: 'query', queryId: 'q1' },
          done: {
            kind: 'parameter-value',
            name: 'CustomerID',
            equals: 'BOTTM',
          },
          capture: 'customer',
        },
        {
          id: 'zero',
          title: 'Zero',
          why: 'Zero why',
          target: { kind: 'query', queryId: 'q1' },
          done: { kind: 'parameter-value', name: 'Limit', equals: 0 },
          capture: 'limit',
        },
        queryStep('run', 'q1'),
        {
          id: 'filter',
          title: 'Filter',
          why: 'Filter why',
          target: {
            kind: 'log-source',
            source: 'northwind',
            stream: 'requests',
            filter: { 'Correlation ID': 'abc-123' },
          },
          done: {
            kind: 'filter-applied',
            field: 'Correlation ID',
            equals: 'abc-123',
          },
        },
        {
          id: 'muted',
          title: 'Muted',
          why: 'Muted why',
          target: {
            kind: 'table-record',
            source: 'northwind',
            table: 'Orders',
            key: { OrderID: 11045 },
          },
          done: { kind: 'filter-applied', field: 'Muted', equals: false },
        },
        {
          id: 'record',
          title: 'Record',
          why: 'Record why',
          target: {
            kind: 'table-record',
            source: 'northwind',
            table: 'Orders',
            key: { OrderID: 11045 },
          },
          done: { kind: 'record-selected' },
          capture: 'order',
        },
        {
          id: 'check',
          title: 'Check',
          why: 'Check why',
          target: { kind: 'check', checkId: CHECK_ID },
          done: { kind: 'check-run', outcome: 'pass' },
        },
        {
          id: 'board',
          title: 'Board',
          why: 'Board why',
          target: { kind: 'board', boardId: 'b1', tutorial: true },
          done: { kind: 'board-tutorial', untilCard: 'risk' },
        },
        {
          id: 'ack',
          title: 'Ack',
          why: 'Ack why',
          target: { kind: 'none' },
          done: { kind: 'acknowledged' },
        },
        queryStep('future', 'q2'),
      ],
    },
    {
      id: 'twins',
      title: 'Twins',
      why: 'Twins why',
      steps: [
        {
          id: 'twin-a',
          title: 'Twin A',
          why: 'Twin A why',
          target: { kind: 'query', queryId: 'q1' },
          done: {
            kind: 'parameter-value',
            name: 'CustomerID',
            equals: 'BOTTM',
          },
          capture: 'customer-a',
        },
        {
          id: 'twin-b',
          title: 'Twin B',
          why: 'Twin B why',
          target: { kind: 'query', queryId: 'q1' },
          done: {
            kind: 'parameter-value',
            name: 'CustomerID',
            equals: 'BOTTM',
          },
          capture: 'customer-b',
        },
      ],
    },
    {
      id: 'later',
      title: 'Later',
      why: 'Later why',
      steps: [queryStep('other', 'q9')],
    },
    {
      id: 'intent',
      title: 'Intent',
      why: 'Intent why',
      steps: [
        {
          id: 'confirm',
          title: 'Confirm',
          why: 'Confirm why',
          target: { kind: 'check', checkId: 'confirm-check' },
          done: { kind: 'acknowledged' },
        },
      ],
    },
    {
      id: 'routes',
      title: 'Routes',
      why: 'Route facts.',
      requires: 'anonymous',
      steps: [
        {
          id: 'open-query',
          title: 'Open query',
          why: 'Open query why',
          target: { kind: 'query', queryId: 'q1' },
          done: { kind: 'route-reached' },
        },
        {
          id: 'open-query-with-parameters',
          title: 'Open parameterized query',
          why: 'Open query with parameters why',
          target: {
            kind: 'query',
            queryId: 'q1',
            parameters: { CustomerID: 'BOTTM' },
          },
          done: { kind: 'route-reached' },
        },
        {
          id: 'open-board',
          title: 'Open board',
          why: 'Open board why',
          target: { kind: 'board', boardId: 'b1' },
          done: { kind: 'route-reached' },
        },
      ],
    },
    {
      id: 'heavy',
      title: 'Heavy',
      why: 'Heavy why',
      steps: [
        {
          id: 'bulk',
          title: 'Bulk',
          why: 'Bulk why',
          target: {
            kind: 'table-record',
            source: 'northwind',
            table: 'Orders',
            key: { OrderID: 11045 },
          },
          done: { kind: 'record-selected' },
          capture: 'bulk',
        },
      ],
    },
    {
      id: 'prereq',
      title: 'Prereq',
      why: 'Prereq why',
      continuesFrom: 'all',
      readiness: { kind: 'asset-exists', asset: 'board', id: 'b1' },
      steps: [
        {
          id: 'ready',
          title: 'Ready',
          why: 'Ready why',
          needs: 'readiness',
          target: { kind: 'check', checkId: 'prereq-check' },
          done: { kind: 'check-run' },
        },
      ],
    },
  ];
}

function declarationBytes(): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({
      schema: 'datatug-walkthrough/1',
      id: 'tour',
      version: 1,
      title: 'Activity driver tour',
      chapters: chapters(),
      finish: { index: true },
    }),
  );
}

function readResult(): unknown {
  const bytes = declarationBytes();
  return {
    kind: 'read',
    declaringProject: PROJECT,
    path: 'walkthroughs/tour/walkthrough.json',
    bytes,
    commit: COMMIT,
    host: 'raw.githubusercontent.com',
    byteLength: bytes.byteLength,
  };
}

function parsedDefinition(): WalkthroughDeclaration {
  const parsed = parseWalkthroughDeclaration('tour', declarationBytes());
  if (!parsed.accepted) {
    throw new Error(
      `the test declaration must be accepted: ${JSON.stringify(parsed.issues)}`,
    );
  }
  if (parsed.definition === undefined) {
    throw new Error('an accepted test declaration must carry a definition');
  }
  return parsed.definition;
}

function revisionOf(): string {
  return parsedDefinition().revision;
}

function stepIdsOf(): readonly string[] {
  return parsedDefinition().chapters.flatMap((chapter) =>
    chapter.steps.map((step) => step.id),
  );
}

/** Per-test tab storage; counts the commits a progress record really receives. */
class CountingStorage {
  readonly #values = new Map<string, string>();
  public progressWrites = 0;
  public refuseProgressWrites = false;

  public getItem(key: string): string | null {
    return this.#values.get(key) ?? null;
  }

  public setItem(key: string, value: string): void {
    if (key.includes('"progress"')) {
      if (this.refuseProgressWrites) throw new Error('storage refused');
      this.progressWrites += 1;
    }
    this.#values.set(key, value);
  }

  public removeItem(key: string): void {
    this.#values.delete(key);
  }
}

/** The route shape the coordinator reads: address params plus the chapter. */
function walkthroughRoute(
  chapterId: string,
  mode?: 'guided' | 'explore',
): ActivatedRoute {
  return {
    snapshot: {
      params: {},
      paramMap: convertToParamMap({ walkthroughId: 'tour', chapterId }),
      queryParamMap: convertToParamMap(mode === undefined ? {} : { mode }),
      pathFromRoot: [
        {
          params: {
            storeId: PROJECT.storeId,
            spaceId: PROJECT.spaceID,
            projectId: PROJECT.projectId,
          },
        },
      ],
    },
  } as unknown as ActivatedRoute;
}

/** The route shape the retained Checks harness feeds its page. */
function checksRoute(): unknown {
  return {
    snapshot: {
      paramMap: convertToParamMap({ checkId: CHECK_ID }),
      queryParamMap: convertToParamMap({}),
    },
    paramMap: new BehaviorSubject(convertToParamMap({ checkId: CHECK_ID })),
    queryParamMap: of(convertToParamMap({})),
  };
}

const NOT_AUTHENTICATED = { status: 'notAuthenticated' };

describe('walkthrough activity bridge', () => {
  const read = vi.fn();
  const readinessCheck = vi.fn();
  const resolveCopy = vi.fn();
  const requestCopy = vi.fn();
  const authState$ = new BehaviorSubject<unknown>(NOT_AUTHENTICATED);
  let checksClient: {
    readonly state: ReturnType<typeof vi.fn>;
    readonly action: ReturnType<typeof vi.fn>;
    readonly projectIncidents: ReturnType<typeof vi.fn>;
  };
  let storage: CountingStorage;
  let store: WalkthroughStateStore;
  let revision: string;
  let stepIds: readonly string[];

  function configureTestBed(): void {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: checksRoute() },
        { provide: WalkthroughSourceReaderService, useValue: { read } },
        {
          provide: WalkthroughReadinessService,
          useValue: { check: readinessCheck },
        },
        {
          provide: WALKTHROUGH_TRAINING_COPY,
          useValue: { resolve: resolveCopy, requestCopy },
        },
        { provide: WALKTHROUGH_TAB_STORE, useValue: store },
        { provide: SneatAuthStateService, useValue: { authState: authState$ } },
        // The retained Checks page harness dependencies, so one native owner
        // can publish its own real facts into the bridge below.
        {
          provide: DetectiveClientService,
          useValue: checksClient,
        },
        { provide: ProjectService, useValue: {} },
        { provide: QueriesService, useValue: { getQuery: vi.fn() } },
        { provide: SessionContextApiService, useValue: {} },
        { provide: RetainedEvidenceApiService, useValue: { read: vi.fn() } },
        {
          provide: DatatugNavContextService,
          useValue: {
            currentProject: of({ ref: PROJECT }),
            currentEnv: of({ id: 'demo' }),
          },
        },
        { provide: AgentContextService, useValue: {} },
        // The actual coordinator the accepted root lifetime will provide.
        WalkthroughRouteCoordinator,
      ],
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    authState$.next(NOT_AUTHENTICATED);
    storage = new CountingStorage();
    store = new WalkthroughStateStore(storage);
    checksClient = {
      state: vi.fn(() => of(checksState())),
      action: vi.fn(() => of({ receipt: 'op-1', run: checksRun() })),
      projectIncidents: vi.fn(() => of({ incidents: [] })),
    };
    revision = revisionOf();
    stepIds = stepIdsOf();
    read.mockImplementation(async () => readResult());
    readinessCheck.mockResolvedValue({ kind: 'exists' });
    resolveCopy.mockResolvedValue({ kind: 'none' });
    requestCopy.mockResolvedValue({ kind: 'none' });
    configureTestBed();
  });

  function bus(): ProductActivityService {
    return TestBed.inject(ProductActivityService);
  }

  /** One publication through the real bus, asserting the bridge contained it. */
  function publish(activity: WalkthroughActivity): void {
    expect(bus().publish(activity)).toEqual({ delivered: 1, failed: 0 });
  }

  /** Loads one real chapter exactly as the page does, with no navigation. */
  async function openChapter(
    chapterId: string,
    mode?: 'guided' | 'explore',
  ): Promise<WalkthroughRouteCoordinator> {
    const coordinator = TestBed.inject(WalkthroughRouteCoordinator);
    coordinator.bindRoute(walkthroughRoute(chapterId, mode));
    await coordinator.load();
    expect(coordinator.phase()).toBe('ready');
    expect(coordinator.access()?.kind).toBe('allowed');
    return coordinator;
  }

  function statuses(
    coordinator: WalkthroughRouteCoordinator,
  ): Record<string, string> {
    return Object.fromEntries(
      coordinator.steps().map((row) => [row.step.id, row.status]),
    );
  }

  function statusOf(
    coordinator: WalkthroughRouteCoordinator,
    stepId: string,
  ): string | undefined {
    return statuses(coordinator)[stepId];
  }

  /** Reads the retained progress through the store's own owner path. */
  function progressNow(): WalkthroughProgress {
    return store.openProgress({
      declaringProject: PROJECT,
      walkthroughId: 'tour',
      revision,
      stepIds: [...stepIds],
    }).progress;
  }

  function capturesNow(): readonly WalkthroughCapture[] {
    return progressNow().captures;
  }

  function parameterSet(
    overrides: Partial<ParameterSetActivity> = {},
  ): ParameterSetActivity {
    return {
      signal: 'parameter.set',
      project: PROJECT,
      owner: 'query',
      ownerId: 'q1',
      name: 'CustomerID',
      value: scalar('BOTTM'),
      ...overrides,
    };
  }

  function queryCompleted(
    overrides: Partial<QueryCompletedActivity> = {},
  ): QueryCompletedActivity {
    return {
      signal: 'query.completed',
      project: PROJECT,
      queryId: 'q1',
      ok: true,
      rowCount: 0,
      ...overrides,
    };
  }

  function checkCompleted(
    overrides: Partial<CheckCompletedActivity> = {},
  ): CheckCompletedActivity {
    return {
      signal: 'check.completed',
      project: PROJECT,
      checkId: CHECK_ID,
      outcome: 'pass',
      ...overrides,
    };
  }

  function boardTutorial(
    overrides: Partial<BoardTutorialProgressActivity> = {},
  ): BoardTutorialProgressActivity {
    return {
      signal: 'board-tutorial.progress',
      project: PROJECT,
      boardId: 'b1',
      complete: false,
      cards: ['risk'],
      ...overrides,
    };
  }

  function recordSelected(
    overrides: Partial<RecordSelectedActivity> & {
      readonly table?: string;
    } = {},
  ): RecordSelectedActivity {
    return {
      signal: 'record.selected',
      project: PROJECT,
      asset: {
        kind: 'table',
        source: 'northwind',
        table: overrides.table ?? 'Orders',
      },
      key: overrides.key ?? { OrderID: scalar(11045) },
      row: overrides.row ?? { CustomerID: scalar('BOTTM') },
    };
  }

  it('completes only the exact no-parameter query route from a genuine query route.loaded fact', async () => {
    const coordinator = await openChapter('routes', 'explore');
    const router = TestBed.inject(Router);
    const navigate = vi.spyOn(router, 'navigate');
    const navigateByUrl = vi.spyOn(router, 'navigateByUrl');
    const cursor = progressNow().cursor;

    publish({
      signal: 'route.loaded',
      project: PROJECT,
      routeKind: 'query',
      assetIds: ['q1'],
    });

    expect(statusOf(coordinator, 'open-query')).toBe('complete');
    // The authored parameter cannot be witnessed by a signal that carries none,
    // so the parameterized target stays pending rather than borrowing step data.
    expect(statusOf(coordinator, 'open-query-with-parameters')).toBe('pending');
    // Only the saved-query adapter exists; a board target stays unsupported.
    expect(statusOf(coordinator, 'open-board')).toBe('pending');
    expect(progressNow().completed).toEqual(['open-query']);
    // A fact completes the eligible step but never moves the visitor onward.
    expect(progressNow().cursor).toBe(cursor);
    expect(coordinator.cursorStepId()).toBe('open-query');
    expect(coordinator.chapter()?.id).toBe('routes');
    expect(navigate).not.toHaveBeenCalled();
    expect(navigateByUrl).not.toHaveBeenCalled();
  });

  it('refuses route.loaded facts that cannot witness the exact target', async () => {
    const coordinator = await openChapter('routes', 'explore');
    const routeLoaded = (
      overrides: Partial<RouteLoadedActivity> = {},
    ): RouteLoadedActivity => ({
      signal: 'route.loaded',
      project: PROJECT,
      routeKind: 'query',
      assetIds: ['q1'],
      ...overrides,
    });

    for (const activity of [
      // Every full-ref field must match the resolved project.
      routeLoaded({ project: OTHER_PROJECT }),
      routeLoaded({
        project: { storeId: 'firestore', projectId: 'fixture-project' },
      }),
      // Exactly one real query id, not none or a duplicated list.
      routeLoaded({ assetIds: [] }),
      routeLoaded({ assetIds: ['q1', 'q1'] }),
      // A different query is a different target.
      routeLoaded({ assetIds: ['q2'] }),
      // Only routeKind=query is adapted; another kind is never guessed.
      routeLoaded({ routeKind: 'board' }),
      routeLoaded({ routeKind: 'table-record' }),
    ] as readonly RouteLoadedActivity[]) {
      publish(activity);
    }
    // A run/parameter signal is not route evidence for a route-reached step.
    publish(queryCompleted({ queryId: 'q1' }));
    publish(parameterSet());
    expect(statuses(coordinator)).toEqual({
      'open-query': 'pending',
      'open-query-with-parameters': 'pending',
      'open-board': 'pending',
    });
    expect(progressNow().completed).toEqual([]);

    // Positive control: the exact fact still completes, so the negatives above
    // were not vacuous.
    publish(routeLoaded());
    expect(statusOf(coordinator, 'open-query')).toBe('complete');
    expect(progressNow().completed).toEqual(['open-query']);
  });

  it('completes and captures from genuine parameter, query, check and board facts', async () => {
    const coordinator = await openChapter('all');

    publish(parameterSet());
    expect(statusOf(coordinator, 'pick')).toBe('complete');
    expect(capturesNow()).toEqual([
      { kind: 'scalar', name: 'customer', value: scalar('BOTTM') },
    ]);

    // Numeric zero is a real value, not an absent one.
    publish(parameterSet({ name: 'Limit', value: scalar(0) }));
    expect(statusOf(coordinator, 'zero')).toBe('complete');
    expect(capturesNow()).toEqual([
      { kind: 'scalar', name: 'customer', value: scalar('BOTTM') },
      { kind: 'scalar', name: 'limit', value: scalar(0) },
    ]);

    // A genuine zero-row completion still completes; `ok: false` does not.
    publish(queryCompleted({ rowCount: 0 }));
    expect(statusOf(coordinator, 'run')).toBe('complete');
    publish(checkCompleted());
    expect(statusOf(coordinator, 'check')).toBe('complete');
    publish(boardTutorial({ complete: true }));
    expect(statusOf(coordinator, 'board')).toBe('complete');
    expect(coordinator.terminal()).toBeUndefined();
  });

  it('completes filter and record steps from their own admitted facts and captures', async () => {
    const coordinator = await openChapter('all');

    publish({
      signal: 'filter.applied',
      project: PROJECT,
      source: 'northwind',
      stream: 'requests',
      field: 'Correlation ID',
      value: scalar('abc-123'),
    });
    expect(statusOf(coordinator, 'filter')).toBe('complete');

    // A boolean false filter value is a value; the declared `equals: false`
    // matches it exactly.
    publish({
      signal: 'filter.applied',
      project: PROJECT,
      source: 'northwind',
      field: 'Muted',
      value: scalar(false),
    });
    expect(statusOf(coordinator, 'muted')).toBe('complete');

    publish(recordSelected());
    expect(statusOf(coordinator, 'record')).toBe('complete');
    expect(capturesNow()).toEqual([
      {
        kind: 'record',
        name: 'order',
        value: {
          identity: { kind: 'table', source: 'northwind', table: 'Orders' },
          key: { OrderID: scalar(11045) },
          row: { CustomerID: scalar('BOTTM') },
        },
      },
    ]);
  });

  it('refuses same-kind facts for a different identity, parameter or project', async () => {
    const coordinator = await openChapter('all');
    const pending = statuses(coordinator);
    expect(Object.values(pending).every((status) => status === 'pending')).toBe(
      true,
    );
    const writes = storage.progressWrites;

    const negatives: readonly [string, WalkthroughActivity][] = [
      ['another query parameter owner', parameterSet({ ownerId: 'q2' })],
      ['another parameter name', parameterSet({ name: 'Region' })],
      ['another parameter value', parameterSet({ value: scalar('WRONG') })],
      ['another query id', queryCompleted({ queryId: 'q3' })],
      ['a failed query', queryCompleted({ ok: false, rowCount: 1 })],
      ['another check id', checkCompleted({ checkId: 'other-check' })],
      ['a failing check', checkCompleted({ outcome: 'fail' })],
      ['another board id', boardTutorial({ boardId: 'b2' })],
      ['another record table', recordSelected({ table: 'Customers' })],
      ['another record key', recordSelected({ key: { OrderID: scalar(999) } })],
      ['another space', parameterSet({ project: OTHER_PROJECT })],
      [
        'another store',
        parameterSet({
          project: { storeId: 'github.com', projectId: PROJECT.projectId },
        }),
      ],
      [
        'an extra optional branch',
        parameterSet({ project: { ...PROJECT, branch: 'main' } }),
      ],
      [
        'a missing optional space',
        parameterSet({
          project: { storeId: PROJECT.storeId, projectId: PROJECT.projectId },
        }),
      ],
    ];
    for (const [label, activity] of negatives) {
      publish(activity);
      expect(statuses(coordinator), label).toEqual(pending);
      expect(capturesNow(), label).toEqual([]);
    }
    expect(storage.progressWrites).toBe(writes);

    // Positive control: the genuine fact still completes, so the negatives
    // above were not vacuous.
    publish(parameterSet());
    expect(statusOf(coordinator, 'pick')).toBe('complete');
    expect(capturesNow()).toHaveLength(1);
  });

  it('fences Guided to the current and earlier steps and never leaves the active chapter', async () => {
    const guided = await openChapter('all', 'guided');
    expect(guided.mode()).toBe('guided');
    expect(guided.cursorStepId()).toBe('pick');

    // `future` is a later declared step, eligible in this mode.
    publish(queryCompleted({ queryId: 'q2' }));
    expect(statusOf(guided, 'future')).toBe('pending');
    // `run` is earlier than `future` but still after the cursor.
    publish(queryCompleted({ queryId: 'q1' }));
    expect(statusOf(guided, 'run')).toBe('pending');

    publish(parameterSet());
    expect(statusOf(guided, 'pick')).toBe('complete');
    // The stored cursor is the owner's explicit position and is never advanced
    // by a fact; the guide therefore still refuses the later `run`.
    expect(guided.cursorStepId()).toBe('pick');
    publish(queryCompleted({ queryId: 'q1' }));
    expect(statusOf(guided, 'run')).toBe('pending');
    expect(progressNow().completed).toEqual(['pick']);

    TestBed.resetTestingModule();
    configureTestBed();
    const explore = await openChapter('all', 'explore');
    // Explore examines every eligible step of the active chapter, so the very
    // signal Guided refused now completes `future`.
    publish(queryCompleted({ queryId: 'q2' }));
    expect(statusOf(explore, 'future')).toBe('complete');
    // Chapter isolation: `other` lives in another chapter and stays untouched.
    publish(queryCompleted({ queryId: 'q9' }));
    expect(progressNow().completed).toContain('future');
    expect(progressNow().completed).not.toContain('other');
    expect(explore.chapter()?.id).toBe('all');
  });

  it('never completes an acknowledged step from a signal; only current-step intent does', async () => {
    const coordinator = await openChapter('intent');

    for (const activity of [
      {
        signal: 'route.loaded',
        project: PROJECT,
        routeKind: 'query',
        assetIds: ['q1'],
      },
      parameterSet(),
      recordSelected(),
      queryCompleted(),
      {
        signal: 'panel.opened',
        project: PROJECT,
        panel: 'related',
        asset: { kind: 'table', source: 'northwind', table: 'Orders' },
      },
      {
        signal: 'filter.applied',
        project: PROJECT,
        source: 'northwind',
        field: 'Muted',
        value: scalar(false),
      },
      checkCompleted(),
      {
        signal: 'incident.opened',
        project: PROJECT,
        incident: { storeId: 'firestore', incidentId: 'i-1' },
      },
      boardTutorial({ complete: true }),
    ] as readonly WalkthroughActivity[]) {
      publish(activity);
    }
    expect(statuses(coordinator)).toEqual({ confirm: 'pending' });
    expect(progressNow().completed).toEqual([]);

    coordinator.acknowledgeCurrentStep();
    expect(statusOf(coordinator, 'confirm')).toBe('complete');
    // The explicit intent is bound to the admitted cursor. The displayed step
    // stays current after it completes, so a second acknowledgement is a
    // no-change for that same step and completes nothing else.
    expect(coordinator.cursorStepId()).toBe('confirm');
    const writes = storage.progressWrites;
    coordinator.acknowledgeCurrentStep();
    expect(storage.progressWrites).toBe(writes);
    expect(progressNow().completed).toEqual(['confirm']);
  });

  it('does not move the cursor, switch chapter, navigate or re-read owners', async () => {
    const coordinator = await openChapter('all');
    const router = TestBed.inject(Router);
    const navigate = vi.spyOn(router, 'navigate');
    const navigateByUrl = vi.spyOn(router, 'navigateByUrl');
    const reads = read.mock.calls.length;
    const checks = readinessCheck.mock.calls.length;
    const cursor = progressNow().cursor;

    publish(parameterSet());
    publish(queryCompleted());
    publish(checkCompleted());
    expect(statusOf(coordinator, 'pick')).toBe('complete');
    expect(statusOf(coordinator, 'run')).toBe('complete');
    expect(statusOf(coordinator, 'check')).toBe('complete');

    expect(navigate).not.toHaveBeenCalled();
    expect(navigateByUrl).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledTimes(reads);
    expect(readinessCheck).toHaveBeenCalledTimes(checks);
    expect(coordinator.chapter()?.id).toBe('all');
    expect(coordinator.mode()).toBe('explore');
    // The stored cursor is untouched: only an explicit owner navigation writes it.
    expect(progressNow().cursor).toBe(cursor);
  });

  it('keeps the displayed cursor when a fact completes a directly entered chapter', async () => {
    // The stored cursor belongs to another chapter and cannot be displayed
    // here, so this chapter opens on its first unconsumed step. Completing that
    // step must refresh its status without advancing the page to the next one.
    store
      .openProgress({
        declaringProject: PROJECT,
        walkthroughId: 'tour',
        revision,
        stepIds: [...stepIds],
      })
      .moveTo('other');
    const coordinator = await openChapter('all');
    expect(coordinator.cursorStepId()).toBe('pick');
    expect(progressNow().cursor).toBe('other');
    const writes = storage.progressWrites;

    publish(parameterSet());

    expect(statusOf(coordinator, 'pick')).toBe('complete');
    expect(statusOf(coordinator, 'zero')).toBe('pending');
    expect(coordinator.cursorStepId()).toBe('pick');
    expect(progressNow().cursor).toBe('other');
    expect(storage.progressWrites).toBe(writes + 1);
  });

  it('keeps the displayed cursor when acknowledged intent completes it', async () => {
    store
      .openProgress({
        declaringProject: PROJECT,
        walkthroughId: 'tour',
        revision,
        stepIds: [...stepIds],
      })
      .moveTo('pick');
    const coordinator = await openChapter('intent');
    expect(coordinator.cursorStepId()).toBe('confirm');
    const writes = storage.progressWrites;

    coordinator.acknowledgeCurrentStep();

    expect(statusOf(coordinator, 'confirm')).toBe('complete');
    expect(coordinator.cursorStepId()).toBe('confirm');
    expect(progressNow().cursor).toBe('pick');
    expect(progressNow().completed).toEqual(['confirm']);
    expect(storage.progressWrites).toBe(writes + 1);
  });

  it('commits one event completions and captures in a single write', async () => {
    const coordinator = await openChapter('twins');
    const writes = storage.progressWrites;

    publish(parameterSet());
    expect(storage.progressWrites).toBe(writes + 1);
    expect(statuses(coordinator)).toEqual({
      'twin-a': 'complete',
      'twin-b': 'complete',
    });
    expect(capturesNow()).toEqual([
      { kind: 'scalar', name: 'customer-a', value: scalar('BOTTM') },
      { kind: 'scalar', name: 'customer-b', value: scalar('BOTTM') },
    ]);

    // Repeating the same fact is a no-change, not a second write.
    publish(parameterSet());
    expect(storage.progressWrites).toBe(writes + 1);
  });

  it('keeps both captures when a publication nests inside the payload snapshot', async () => {
    const coordinator = await openChapter('all');
    let nested = false;
    // Reading the outer fact's project triggers a reentrant publication while
    // the bus is taking its own snapshot, before this coordinator's listener
    // runs. Neither fact may lose the other's capture.
    const project = new Proxy(PROJECT, {
      get(target, key, receiver) {
        if (!nested) {
          nested = true;
          bus().publish(recordSelected());
        }
        return Reflect.get(target, key, receiver);
      },
    });

    publish(parameterSet({ project }));

    expect(nested).toBe(true);
    // The nested record fact committed its own step and capture.
    expect(statusOf(coordinator, 'record')).toBe('complete');
    // The outer fact then applied against the newer live progress.
    expect(statusOf(coordinator, 'pick')).toBe('complete');
    expect(capturesNow()).toEqual([
      { kind: 'scalar', name: 'customer', value: scalar('BOTTM') },
      {
        kind: 'record',
        name: 'order',
        value: {
          identity: { kind: 'table', source: 'northwind', table: 'Orders' },
          key: { OrderID: scalar(11045) },
          row: { CustomerID: scalar('BOTTM') },
        },
      },
    ]);
    expect([...progressNow().completed].sort()).toEqual(['pick', 'record']);
  });

  it('does not credit a fact published while a new principal is loading', async () => {
    const coordinator = await openChapter('all');
    publish(parameterSet());
    expect(progressNow().completed).toEqual(['pick']);

    coordinator.setIdentity('user:someone-else');
    expect(coordinator.phase()).toBe('loading');
    publish(queryCompleted());
    expect(progressNow().completed).toEqual(['pick']);
    coordinator.destroy();
  });

  it('refuses an oversize batch atomically and keeps both fields unchanged', async () => {
    const coordinator = await openChapter('heavy');
    const writes = storage.progressWrites;
    const row: Record<string, WalkthroughActivityScalar> = {};
    for (let index = 0; index < 40; index += 1) {
      row[`field-${index}`] = scalar('x'.repeat(1200));
    }

    publish(recordSelected({ row }));
    expect(statusOf(coordinator, 'bulk')).toBe('pending');
    expect(capturesNow()).toEqual([]);
    expect(storage.progressWrites).toBe(writes);
  });

  it('reopens a generation-stale handle instead of claiming a durable completion', async () => {
    const coordinator = await openChapter('all');
    const sibling = store.openProgress({
      declaringProject: PROJECT,
      walkthroughId: 'tour',
      revision,
      stepIds: [...stepIds],
    });
    expect(sibling.complete('other').applied).toBe(true);
    const writes = storage.progressWrites;

    publish(parameterSet());
    // The refused proposal wrote nothing and did not steal the sibling's work.
    expect(storage.progressWrites).toBe(writes);
    expect(statusOf(coordinator, 'pick')).toBe('pending');
    expect(progressNow().completed).toEqual(['other']);

    // The handle was reopened through the owner path, so later facts write.
    publish(queryCompleted());
    expect(statusOf(coordinator, 'run')).toBe('complete');
    expect(progressNow().completed).toEqual(['run', 'other']);
    expect(storage.progressWrites).toBe(writes + 1);
  });

  it('keeps the displayed cursor when a stale handle is reopened', async () => {
    store
      .openProgress({
        declaringProject: PROJECT,
        walkthroughId: 'tour',
        revision,
        stepIds: [...stepIds],
      })
      .moveTo('other');
    const coordinator = await openChapter('all');
    expect(coordinator.cursorStepId()).toBe('pick');
    const sibling = store.openProgress({
      declaringProject: PROJECT,
      walkthroughId: 'tour',
      revision,
      stepIds: [...stepIds],
    });
    expect(sibling.complete('pick').applied).toBe(true);
    const writes = storage.progressWrites;

    publish(parameterSet());

    // The refused proposal wrote nothing and the reopen refreshed the sibling's
    // progress without moving the page to the next unfinished step.
    expect(storage.progressWrites).toBe(writes);
    expect(statusOf(coordinator, 'pick')).toBe('complete');
    expect(statusOf(coordinator, 'zero')).toBe('pending');
    expect(coordinator.cursorStepId()).toBe('pick');
    expect(progressNow().cursor).toBe('other');
    expect(progressNow().completed).toEqual(['pick']);

    // The reopened handle still accepts later facts.
    publish(queryCompleted());
    expect(statusOf(coordinator, 'run')).toBe('complete');
    expect(storage.progressWrites).toBe(writes + 1);
  });

  it('keeps an applied-but-not-persisted batch coherent with a storage warning', async () => {
    storage.refuseProgressWrites = true;
    const coordinator = await openChapter('all');
    const writes = storage.progressWrites;

    publish(parameterSet());
    expect(statusOf(coordinator, 'pick')).toBe('complete');
    expect(storage.progressWrites).toBe(writes);
    expect(coordinator.storageWarning()).toBeDefined();
    // The value is retained in this tab realm, so the completion is not lost.
    expect(capturesNow()).toEqual([
      { kind: 'scalar', name: 'customer', value: scalar('BOTTM') },
    ]);
  });

  it('drives progress from the retained Checks owner entrypoint', async () => {
    const coordinator = await openChapter('all');
    // The retained Checks page only runs for an authenticated scope identity.
    authState$.next({ status: 'authenticated', user: { uid: 'sarah' } });
    const fixture = TestBed.createComponent(ChecksPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();

    const input = fixture.nativeElement.querySelector(
      'ion-textarea[aria-label="Order ID"]',
    ) as HTMLElement | null;
    expect(input).not.toBeNull();
    input?.dispatchEvent(
      new CustomEvent('ionInput', { detail: { value: '11045' } }),
    );
    const run = Array.from(
      fixture.nativeElement.querySelectorAll(
        'ion-button',
      ) as NodeListOf<HTMLElement>,
    ).find((button) => button.textContent?.trim() === 'Run Check');
    expect(run).toBeDefined();
    run?.click();
    await vi.waitFor(() => expect(checksClient.action).toHaveBeenCalledOnce());
    await fixture.whenStable();

    // The page's own admitted Check run published `check.completed`; the bridge
    // applied it without the test manufacturing the fact.
    expect(statusOf(coordinator, 'check')).toBe('complete');
    expect(
      coordinator.steps().find((row) => row.step.id === 'run')?.status,
    ).toBe('pending');
    fixture.destroy();
  });

  it('stops delivering to the coordinator after destruction', async () => {
    const coordinator = await openChapter('all');
    const rootBus = bus();
    publish(parameterSet());
    expect(progressNow().completed).toEqual(['pick']);

    coordinator.destroy();
    // The one subscription this page owned is gone: the app-root bus keeps
    // publishing, but this destroyed coordinator is no longer a listener.
    expect(rootBus.publish(queryCompleted())).toEqual({
      delivered: 0,
      failed: 0,
    });
    expect(progressNow().completed).toEqual(['pick']);
  });

  it('stops delivering when the owner injector destroys the coordinator', async () => {
    const coordinator = await openChapter('all');
    const rootBus = bus();
    publish(parameterSet());
    expect(progressNow().completed).toEqual(['pick']);

    // The coordinator is wired to DestroyRef, so destroying the owner injector
    // through the framework must remove the subscription even without an
    // explicit destroy() call.
    TestBed.resetTestingModule();

    expect(rootBus.publish(queryCompleted())).toEqual({
      delivered: 0,
      failed: 0,
    });
    expect(coordinator.steps()).toEqual([]);
    expect(coordinator.cursorStepId()).toBe('');
    expect(progressNow().completed).toEqual(['pick']);
  });
});

function checksState(): unknown {
  return {
    checks: [
      {
        id: CHECK_ID,
        title: 'Request received',
        version: 1,
        updatedAt: '0001-01-01T00:00:00Z',
        inputs: [
          {
            name: 'order_id',
            type: 'integer',
            cardinality: 'scalar',
            required: true,
          },
        ],
        steps: [],
      },
    ],
    cases: [],
    runs: [],
    runsHasMore: false,
    validators: [],
    queryValidators: [],
    scenarios: [],
    environments: ['demo'],
    capabilities: {
      localOnly: false,
      canRead: true,
      canRun: true,
      canWrite: true,
      maxRows: 0,
      maxFanout: 0,
    },
  };
}

function checksRun(): unknown {
  const check = (checksState() as { checks: unknown[] }).checks[0];
  return {
    id: 'run-1',
    kind: 'check',
    definition: check,
    dependencies: [],
    publishedValidators: [],
    queryValidators: [],
    inputNames: ['order_id'],
    steps: [],
    actor: 'sarah',
    checkId: CHECK_ID,
    environment: 'demo',
    executionStatus: 'completed',
    outcome: 'pass',
    startedAt: '2026-10-20T00:00:00Z',
    durationMs: 4,
    checkInvocations: 1,
    queryExecutions: 0,
  };
}
