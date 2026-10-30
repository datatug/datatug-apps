import { TestBed } from '@angular/core/testing';
import type { ComponentFixture } from '@angular/core/testing';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
} from '@angular/router';
import { SneatAuthStateService } from '@sneat/auth-core';
import { AgentContextService } from '@sneat/datatug-semantic';
import type { WalkthroughActivity } from '@datatug/product-profiles/tab-runtime';
import { BehaviorSubject, Subject, of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ChecksPageComponent } from './checks-page.component';
import { DetectiveClientService } from './detective-client.service';
import { DatatugNavContextService } from '../services/nav/datatug-nav-context.service';
import { ProjectService } from '../services/project/project.service';
import { QueriesService } from '../queries/queries.service';
import { SessionContextApiService } from '../session-context/session-context-api.service';
import { RetainedEvidenceApiService } from '../evidence/retained-evidence-api.service';
import { type CheckDefinition, type CheckRun, type DetectiveState } from './models';
import { ProductActivityService } from '../services/product-activity.service';
import { GITHUB_AUTHORITY_CHANGED_EVENT } from '../services/repo/github/github-user-token';

const ref = {
  storeId: 'firestore',
  spaceID: 'fixture-space',
  projectId: 'fixture-project',
};

const check: CheckDefinition = {
  id: 'request-received',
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
};

const run = (overrides: Partial<CheckRun> = {}): CheckRun => ({
  id: 'run-1',
  kind: 'check',
  definition: check,
  dependencies: [],
  publishedValidators: [],
  queryValidators: [],
  inputNames: ['order_id'],
  steps: [],
  actor: 'sarah',
  checkId: check.id,
  environment: 'demo',
  executionStatus: 'completed',
  outcome: 'pass',
  startedAt: '2026-10-20T00:00:00Z',
  durationMs: 4,
  checkInvocations: 1,
  queryExecutions: 0,
  ...overrides,
});

const state: DetectiveState = {
  checks: [check],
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

interface CheckHarness {
  readonly fixture: ComponentFixture<ChecksPageComponent>;
  readonly page: ChecksPageComponent;
  readonly seen: WalkthroughActivity[];
  readonly authState: BehaviorSubject<TestAuthState>;
  readonly client: {
    state: ReturnType<typeof vi.fn>;
    action: ReturnType<typeof vi.fn>;
  };
  clickRun(): Promise<void>;
  /** Click Run without waiting for the deferred action to be dispatched. */
  clickRunPending(): Promise<void>;
}

interface CheckProbe {
  readonly selectedRun: () => CheckRun | undefined;
  readonly retainedPending: () => boolean;
  readonly retainedReviewed: () => boolean;
  readonly runLinkNotice: () => { readonly runId: string } | undefined;
  readonly retainedIntent: {
    prepare(identity: string, payload: unknown): Promise<{
      operationId: string;
      payload: unknown;
    }>;
  };
}

interface TestAuthState {
  readonly status: string;
  readonly user?: { readonly uid?: string };
}

/** The actual accepted no-detail event a replaced/forgotten/refused GitHub credential announces. */
function replaceGithubAuthority(): void {
  globalThis.dispatchEvent(new Event(GITHUB_AUTHORITY_CHANGED_EVENT));
}

describe('ChecksPage product activity publications', () => {
  async function mount(options: {
    readonly state?: () => unknown;
    readonly action?: () => unknown;
    readonly authState?: BehaviorSubject<TestAuthState>;
  } = {}): Promise<CheckHarness> {
    const authState =
      options.authState ??
      new BehaviorSubject<TestAuthState>({
        status: 'authenticated',
        user: { uid: 'sarah' },
      });
    const client = {
      state: vi.fn(options.state ?? (() => of(state))),
      action: vi.fn(
        options.action ?? (() => of({ receipt: 'op-1', run: run() })),
      ),
      projectIncidents: vi.fn(() => of({ incidents: [] })),
    };
    await TestBed.configureTestingModule({
      imports: [ChecksPageComponent],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: {
              paramMap: convertToParamMap({ checkId: check.id }),
              queryParamMap: convertToParamMap({}),
            },
            paramMap: new BehaviorSubject(
              convertToParamMap({ checkId: check.id }),
            ),
            queryParamMap: of(convertToParamMap({})),
          },
        },
        { provide: DetectiveClientService, useValue: client },
        { provide: ProjectService, useValue: {} },
        { provide: QueriesService, useValue: { getQuery: vi.fn() } },
        { provide: SessionContextApiService, useValue: {} },
        {
          provide: RetainedEvidenceApiService,
          useValue: { read: vi.fn() },
        },
        {
          provide: DatatugNavContextService,
          useValue: {
            currentProject: of({ ref }),
            currentEnv: of({ id: 'demo' }),
          },
        },
        { provide: SneatAuthStateService, useValue: { authState } },
        { provide: AgentContextService, useValue: {} },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(ChecksPageComponent);
    const seen: WalkthroughActivity[] = [];
    TestBed.inject(ProductActivityService).subscribe((activity) =>
      seen.push(activity),
    );
    fixture.detectChanges();
    await fixture.whenStable();
    return {
      fixture,
      page: fixture.componentInstance,
      seen,
      authState,
      client,
      async clickRun() {
        clickRunButton();
        await vi.waitFor(() => expect(client.action).toHaveBeenCalledOnce());
        await fixture.whenStable();
      },
      async clickRunPending() {
        clickRunButton();
        await Promise.resolve();
      },
    };

    function clickRunButton(): void {
      const input = fixture.nativeElement.querySelector(
        'ion-textarea[aria-label="Order ID"]',
      );
      input.dispatchEvent(
        new CustomEvent('ionInput', { detail: { value: '11045' } }),
      );
      const action = Array.from(
        fixture.nativeElement.querySelectorAll(
          'ion-button',
        ) as NodeListOf<HTMLElement>,
      ).find((button) => button.textContent?.trim() === 'Run Check');
      action?.click();
    }
  }

  it('publishes the admitted Check ID and outcome after a completed run', async () => {
    const harness = await mount({
      action: () =>
        of({ receipt: 'op-1', run: run({ checkId: 'actual-admitted-check' }) }),
    });
    await harness.clickRun();
    harness.fixture.destroy();
    expect(harness.seen).toEqual([
      {
        signal: 'route.loaded',
        project: ref,
        routeKind: 'check',
        assetIds: [check.id],
      },
      {
        signal: 'check.completed',
        project: ref,
        checkId: 'actual-admitted-check',
        outcome: 'pass',
      },
    ]);
  });

  it('publishes a fail outcome too', async () => {
    const harness = await mount({
      action: () =>
        of({
          receipt: 'op-1',
          run: run({ checkId: 'actual-admitted-check', outcome: 'fail' }),
        }),
    });
    await harness.clickRun();
    expect(harness.seen[harness.seen.length - 1]).toEqual({
      signal: 'check.completed',
      project: ref,
      checkId: 'actual-admitted-check',
      outcome: 'fail',
    });
    harness.fixture.destroy();
  });

  it('never turns an unknown outcome or a non-completed run into pass/fail', async () => {
    const unknown = await mount({
      action: () => of({ receipt: 'op-1', run: run({ outcome: 'unknown' }) }),
    });
    await unknown.clickRun();
    expect(
      unknown.seen.filter((activity) => activity.signal === 'check.completed'),
    ).toEqual([]);
    unknown.fixture.destroy();
    TestBed.resetTestingModule();
    const failed = await mount({
      action: () =>
        of({ receipt: 'op-1', run: run({ executionStatus: 'error', outcome: 'fail' }) }),
    });
    await failed.clickRun();
    expect(
      failed.seen.filter((activity) => activity.signal === 'check.completed'),
    ).toEqual([]);
    failed.fixture.destroy();
  });

  it('emits one new route visit after a cached leave and re-enter', async () => {
    const harness = await mount();
    expect(harness.seen).toHaveLength(1);
    harness.page.ionViewWillEnter();
    expect(harness.seen).toHaveLength(1);

    harness.page.ionViewWillLeave();
    harness.page.ionViewWillEnter();
    await harness.fixture.whenStable();

    expect(harness.seen).toHaveLength(2);
    expect(harness.seen[1]).toEqual(harness.seen[0]);
    harness.fixture.destroy();
  });

  it('never publishes a pending run after the principal or credential changes', async () => {
    const pendingAction = new Subject<{
      receipt: string;
      run: CheckRun;
    }>();
    const harness = await mount({ action: () => pendingAction.asObservable() });
    await harness.clickRun();
    harness.authState.next({
      status: 'authenticated',
      user: { uid: 'someone-else' },
    });
    pendingAction.next({
      receipt: 'op-1',
      run: run({ checkId: 'actual-admitted-check' }),
    });
    await Promise.resolve();
    expect(
      harness.seen.filter((activity) => activity.signal === 'check.completed'),
    ).toEqual([]);
    harness.fixture.destroy();
  });

  it('never publishes a pending run after the actual same-UID GitHub authority changes', async () => {
    const pendingAction = new Subject<{
      receipt: string;
      run: CheckRun;
    }>();
    const harness = await mount({ action: () => pendingAction.asObservable() });
    await harness.clickRun();
    replaceGithubAuthority();
    pendingAction.next({
      receipt: 'op-1',
      run: run({ checkId: 'actual-admitted-check' }),
    });
    await harness.fixture.whenStable();
    expect(
      harness.seen.filter((activity) => activity.signal === 'check.completed'),
    ).toEqual([]);
    harness.fixture.destroy();
  });

  it('never stamps a deferred initial state read as admitted after the principal changes', async () => {
    const pendingState = new Subject<DetectiveState>();
    const harness = await mount({ state: () => pendingState.asObservable() });
    expect(harness.seen).toEqual([]);

    harness.authState.next({
      status: 'authenticated',
      user: { uid: 'someone-else' },
    });
    pendingState.next(state);
    await harness.fixture.whenStable();

    expect(harness.seen).toEqual([]);
    harness.fixture.destroy();
  });

  it('never stamps a deferred initial state read as admitted under replaced authority', async () => {
    const pendingState = new Subject<DetectiveState>();
    const harness = await mount({ state: () => pendingState.asObservable() });
    expect(harness.seen).toEqual([]);

    replaceGithubAuthority();
    pendingState.next(state);
    await harness.fixture.whenStable();

    expect(harness.seen).toEqual([]);
    harness.fixture.destroy();
  });

  it('never publishes an old state after the actual GitHub authority changes', async () => {
    const harness = await mount();
    expect(harness.seen).toHaveLength(1);

    replaceGithubAuthority();
    harness.page.ionViewWillLeave();
    harness.page.ionViewWillEnter();
    await harness.fixture.whenStable();

    expect(harness.seen).toHaveLength(1);
    harness.fixture.destroy();
  });

  it('never publishes a run that was pending when the page was left and re-entered', async () => {
    const pendingAction = new Subject<{
      receipt: string;
      run: CheckRun;
    }>();
    const harness = await mount({ action: () => pendingAction.asObservable() });
    await harness.clickRun();

    harness.page.ionViewWillLeave();
    harness.page.ionViewWillEnter();
    pendingAction.next({
      receipt: 'op-1',
      run: run({ checkId: 'actual-admitted-check' }),
    });
    await harness.fixture.whenStable();

    expect(
      harness.seen.filter((activity) => activity.signal === 'check.completed'),
    ).toEqual([]);
    harness.fixture.destroy();
  });

  it('never publishes a completed run after the page is destroyed while its refresh is pending', async () => {
    const refresh = new Subject<DetectiveState>();
    let stateCalls = 0;
    const harness = await mount({
      state: () => {
        stateCalls += 1;
        return stateCalls === 1 ? of(state) : refresh.asObservable();
      },
      action: () =>
        of({ receipt: 'op-1', run: run({ checkId: 'actual-admitted-check' }) }),
    });
    await harness.clickRun();
    expect(stateCalls).toBeGreaterThan(1);
    harness.fixture.destroy();
    refresh.next(state);
    await Promise.resolve();
    expect(
      harness.seen.filter((activity) => activity.signal === 'check.completed'),
    ).toEqual([]);
  });

  it('dispatches a prepare-pending run exactly once under its original operationId after leave and re-enter', async () => {
    let resolvePrepare:
      | ((value: { operationId: string; payload: unknown }) => void)
      | undefined;
    const prepare = vi.fn(
      () =>
        new Promise<{ operationId: string; payload: unknown }>((resolve) => {
          resolvePrepare = resolve;
        }),
    );
    const harness = await mount();
    const probe = harness.page as unknown as CheckProbe;
    probe.retainedIntent.prepare = prepare;

    await harness.clickRunPending();
    await vi.waitFor(() => expect(prepare).toHaveBeenCalledOnce());
    // A cached page is left and re-entered while prepare is still pending.
    harness.page.ionViewWillLeave();
    harness.page.ionViewWillEnter();
    resolvePrepare?.({ operationId: 'operation-original', payload: {} });

    await vi.waitFor(() => expect(harness.client.action).toHaveBeenCalledOnce());
    // Ordinary native behavior: the original intent, not the later visit,
    // owns the actual dispatch.
    expect(harness.client.action.mock.calls[0][3]).toMatchObject({
      operationId: 'operation-original',
    });
    await harness.fixture.whenStable();

    expect(probe.selectedRun()).toEqual(run());
    expect(probe.retainedPending()).toBe(false);
    expect(
      harness.seen.filter((activity) => activity.signal === 'check.completed'),
    ).toEqual([]);
    harness.fixture.destroy();
  });

  it('keeps ordinary retained receipt work when a run response settles after leave and re-enter', async () => {
    const pendingAction = new Subject<{
      receipt: string;
      run: CheckRun;
    }>();
    const harness = await mount({ action: () => pendingAction.asObservable() });
    await harness.clickRun();

    harness.page.ionViewWillLeave();
    harness.page.ionViewWillEnter();
    pendingAction.next({
      receipt: 'op-1',
      run: run({ checkId: 'actual-admitted-check' }),
    });
    await harness.fixture.whenStable();

    const probe = harness.page as unknown as CheckProbe;
    // The native confirmed receipt and admitted selected run still complete.
    expect(probe.selectedRun()).toEqual(
      run({ checkId: 'actual-admitted-check' }),
    );
    expect(probe.retainedPending()).toBe(false);
    expect(probe.retainedReviewed()).toBe(false);
    expect(
      harness.seen.filter((activity) => activity.signal === 'check.completed'),
    ).toEqual([]);
    harness.fixture.destroy();
  });

  it('keeps the ordinary selected run when the post-run refresh settles after leave and re-enter', async () => {
    const refresh = new Subject<DetectiveState>();
    let stateCalls = 0;
    const harness = await mount({
      state: () => {
        stateCalls += 1;
        return stateCalls === 1 ? of(state) : refresh.asObservable();
      },
      action: () =>
        of({ receipt: 'op-1', run: run({ checkId: 'actual-admitted-check' }) }),
    });
    await harness.clickRun();
    expect(stateCalls).toBeGreaterThan(1);

    harness.page.ionViewWillLeave();
    harness.page.ionViewWillEnter();
    refresh.next(state);
    await harness.fixture.whenStable();

    const probe = harness.page as unknown as CheckProbe;
    expect(probe.selectedRun()).toEqual(
      run({ checkId: 'actual-admitted-check' }),
    );
    expect(
      harness.seen.filter((activity) => activity.signal === 'check.completed'),
    ).toEqual([]);
    harness.fixture.destroy();
  });

  it('does not let a publication listener navigating during the fact suppress ordinary receipt work', async () => {
    const harness = await mount();
    TestBed.inject(ProductActivityService).subscribe((activity) => {
      if (activity.signal === 'check.completed') harness.page.ionViewWillLeave();
    });

    await harness.clickRun();
    await harness.fixture.whenStable();

    const probe = harness.page as unknown as CheckProbe;
    expect(probe.selectedRun()).toEqual(run());
    expect(
      harness.seen.filter((activity) => activity.signal === 'check.completed'),
    ).toHaveLength(1);
    harness.fixture.destroy();
  });
});
