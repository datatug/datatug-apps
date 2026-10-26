import { CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
  Router,
} from '@angular/router';
import {
  AgentContextService,
  InvestigationContextService,
} from '@sneat/datatug-semantic';
import { SneatAuthStateService } from '@sneat/auth-core';
import { BehaviorSubject, of, Subject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { IncidentDetailPageComponent } from './incident-detail-page.component';
import { IncidentClientService } from '../../../incidents/incident-client.service';
import {
  type IncidentApiResult,
  type IncidentDetail,
  type IncidentStreamItem,
} from '../../../incidents/models';
import { DatatugNavContextService } from '../../../services/nav/datatug-nav-context.service';
import { ProductActivityService } from '../../../services/product-activity.service';
import type { WalkthroughActivity } from '@datatug/product-profiles/tab-runtime';

const loadedIncident: IncidentDetail = {
  ref: { storeId: 'ops', incidentId: 'INC-1' },
  uid: 'uid-INC-1',
  title: 'Checkout errors spike',
  status: 'investigating',
  description: '5xx rate above baseline',
  canonicalContext: { facts: [] },
  lastSeq: 2,
};

const projectUrl = '/store/local/project/billing/incidents/ops/INC-1';

interface IncidentHarness {
  readonly fixture: ComponentFixture<IncidentDetailPageComponent>;
  readonly page: IncidentDetailPageComponent;
  readonly seen: WalkthroughActivity[];
  readonly result: Subject<IncidentApiResult<IncidentDetail>>;
  readonly authState: BehaviorSubject<TestAuthState>;
  setUrl(url: string): void;
}

interface TestAuthState {
  readonly status: string;
  readonly user?: { readonly uid?: string };
  readonly token?: string;
}

describe('IncidentDetailPage product activity publications', () => {
  async function mount(options: {
    readonly currentUrl?: string;
    readonly query?: Record<string, string>;
    readonly authState?: BehaviorSubject<TestAuthState>;
  } = {}): Promise<IncidentHarness> {
    const getReturn = new Subject<IncidentApiResult<IncidentDetail>>();
    let currentUrl = options.currentUrl ?? projectUrl;
    const paramMap$ = new BehaviorSubject(
      convertToParamMap({ storeId: 'ops', incidentId: 'INC-1' }),
    );
    const queryParamMap$ = new BehaviorSubject(
      convertToParamMap(
        options.query ?? {
          agent: 'url-agent:8989',
          project: 'billing',
          environment: 'prod',
        },
      ),
    );
    const authState =
      options.authState ??
      new BehaviorSubject<TestAuthState>({
        status: 'authenticated',
        user: { uid: 'sarah' },
      });
    await TestBed.configureTestingModule({
      imports: [IncidentDetailPageComponent],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: paramMap$,
            queryParamMap: queryParamMap$,
            snapshot: {
              paramMap: paramMap$.value,
              queryParamMap: queryParamMap$.value,
            },
          },
        },
        {
          provide: DatatugNavContextService,
          useValue: {
            currentStoreId: of(undefined),
            currentProject: of(undefined),
            currentEnv: of(undefined),
          },
        },
        {
          provide: AgentContextService,
          useValue: {
            contextFor: vi.fn(() => ({
              securityContextId: signal<string | undefined>('ctx-current'),
              refresh: vi.fn(() => of({ securityContextId: 'ctx-current' })),
            })),
          },
        },
        {
          provide: InvestigationContextService,
          useValue: {
            setScope: vi.fn(),
            clear: vi.fn(),
            isCurrentScope: vi.fn(() => true),
            applyPromotion: vi.fn(),
          },
        },
        {
          provide: IncidentClientService,
          useValue: {
            get: vi.fn(() => getReturn),
            events: vi.fn(() => of({ kind: 'ok', data: [] })),
            append: vi.fn(() =>
              of({ kind: 'error', message: 'Append is unavailable in this test.' }),
            ),
          },
        },
        { provide: SneatAuthStateService, useValue: { authState } },
      ],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
    }).compileComponents();
    vi.spyOn(TestBed.inject(Router), 'url', 'get').mockImplementation(
      () => currentUrl,
    );
    const fixture = TestBed.createComponent(IncidentDetailPageComponent);
    const seen: WalkthroughActivity[] = [];
    TestBed.inject(ProductActivityService).subscribe((activity) =>
      seen.push(activity),
    );
    fixture.detectChanges();
    return {
      fixture,
      page: fixture.componentInstance,
      seen,
      result: getReturn,
      authState,
      setUrl(url: string) {
        currentUrl = url;
      },
    };
  }

  const expectedPair = [
    {
      signal: 'incident.opened',
      project: { storeId: 'local', projectId: 'billing' },
      incident: { storeId: 'ops', incidentId: 'INC-1' },
    },
    {
      signal: 'route.loaded',
      project: { storeId: 'local', projectId: 'billing' },
      routeKind: 'incident',
      assetIds: ['INC-1'],
    },
  ] as const;

  it('publishes incident.opened and route.loaded only after the current detail read succeeds', async () => {
    const harness = await mount();
    await harness.fixture.whenStable();
    expect(harness.seen).toEqual([]);

    harness.result.next({ kind: 'ok', data: loadedIncident });
    await harness.fixture.whenStable();

    expect(harness.seen).toEqual(expectedPair);
  });

  it('does not repeat the same visit for a timeline or projection refresh', async () => {
    const harness = await mount();
    harness.result.next({ kind: 'ok', data: loadedIncident });
    await harness.fixture.whenStable();
    expect(harness.seen).toHaveLength(2);

    // A context mutation can republish the projection; a timeline refresh is
    // separate. Neither is a new visit.
    const component = harness.page as unknown as {
      incident: { set(value: IncidentDetail): void };
      events: { set(value: IncidentStreamItem[]): void };
    };
    component.incident.set({ ...loadedIncident, title: 'Updated title' });
    component.events.set([]);
    await harness.fixture.whenStable();

    expect(harness.seen).toHaveLength(2);
  });

  it('publishes nothing for an unavailable response', async () => {
    const harness = await mount();
    harness.result.next({
      kind: 'unavailable',
      message: 'The incident store is unavailable.',
    });
    await harness.fixture.whenStable();
    expect(harness.seen).toEqual([]);
  });

  it('publishes nothing for a global incident URL without a project address', async () => {
    const harness = await mount({ currentUrl: '/incidents/ops/INC-1' });
    harness.result.next({ kind: 'ok', data: loadedIncident });
    await harness.fixture.whenStable();
    expect(harness.seen).toEqual([]);
  });

  it('publishes nothing for a history (at) read', async () => {
    const harness = await mount({
      currentUrl: `${projectUrl}?at=2026-10-01T00:00:00Z`,
      query: {
        agent: 'url-agent:8989',
        project: 'billing',
        environment: 'prod',
        at: '2026-10-01T00:00:00Z',
      },
    });
    harness.result.next({ kind: 'ok', data: loadedIncident });
    await harness.fixture.whenStable();
    expect(harness.seen).toEqual([]);
  });

  it('publishes nothing when the address names another project', async () => {
    const harness = await mount({
      currentUrl: '/store/local/project/other/incidents/ops/INC-1',
    });
    harness.result.next({ kind: 'ok', data: loadedIncident });
    await harness.fixture.whenStable();
    expect(harness.seen).toEqual([]);
  });

  it('never publishes a pending read after the principal or credential changes', async () => {
    const harness = await mount();
    harness.authState.next({
      status: 'authenticated',
      user: { uid: 'someone-else' },
    });
    harness.result.next({ kind: 'ok', data: loadedIncident });
    await harness.fixture.whenStable();
    expect(harness.seen).toEqual([]);
  });

  it('never publishes a pending read after a same-UID credential replacement', async () => {
    const harness = await mount();
    harness.authState.next({
      status: 'authenticated',
      user: { uid: 'sarah' },
      token: 'replaced',
    });
    harness.result.next({ kind: 'ok', data: loadedIncident });
    await harness.fixture.whenStable();
    expect(harness.seen).toEqual([]);
  });

  it('stays silent while hidden and publishes once after a genuine re-entry', async () => {
    const harness = await mount();
    harness.page.ionViewWillEnter();
    harness.page.ionViewWillLeave();
    harness.result.next({ kind: 'ok', data: loadedIncident });
    await harness.fixture.whenStable();
    expect(harness.seen).toEqual([]);

    harness.page.ionViewWillEnter();
    await harness.fixture.whenStable();
    expect(harness.seen).toEqual(expectedPair);
  });

  it('publishes the pair again for a genuine cached revisit of the same asset', async () => {
    const harness = await mount();
    harness.page.ionViewWillEnter();
    harness.result.next({ kind: 'ok', data: loadedIncident });
    await harness.fixture.whenStable();
    expect(harness.seen).toHaveLength(2);

    harness.page.ionViewWillLeave();
    harness.page.ionViewWillEnter();
    await harness.fixture.whenStable();

    expect(harness.seen).toHaveLength(4);
    expect(harness.seen.slice(2)).toEqual(expectedPair);
  });

  it('never relabels an admitted read under a silently changed URL qualifier', async () => {
    const harness = await mount();
    harness.result.next({ kind: 'ok', data: loadedIncident });
    await harness.fixture.whenStable();
    expect(harness.seen).toHaveLength(2);

    harness.setUrl(`${projectUrl}?projectApi=local&branch=other-branch`);
    (harness.page as unknown as {
      incident: { set(value: IncidentDetail): void };
    }).incident.set({ ...loadedIncident, title: 'Projected again' });
    await harness.fixture.whenStable();

    expect(harness.seen).toHaveLength(2);
  });
});
