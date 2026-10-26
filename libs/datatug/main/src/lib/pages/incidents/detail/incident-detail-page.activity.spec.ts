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

describe('IncidentDetailPage product activity publications', () => {
  let fixture: ComponentFixture<IncidentDetailPageComponent>;
  let seen: WalkthroughActivity[];

  async function mount(options: {
    readonly currentUrl?: string;
    readonly query?: Record<string, string>;
    readonly getReturn?: Subject<IncidentApiResult<IncidentDetail>>;
  } = {}): Promise<Subject<IncidentApiResult<IncidentDetail>>> {
    const getReturn =
      options.getReturn ?? new Subject<IncidentApiResult<IncidentDetail>>();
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
      ],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
    }).compileComponents();
    vi.spyOn(TestBed.inject(Router), 'url', 'get').mockReturnValue(
      options.currentUrl ?? projectUrl,
    );
    fixture = TestBed.createComponent(IncidentDetailPageComponent);
    seen = [];
    TestBed.inject(ProductActivityService).subscribe((activity) =>
      seen.push(activity),
    );
    fixture.detectChanges();
    return getReturn;
  }

  it('publishes incident.opened and route.loaded only after the current detail read succeeds', async () => {
    const result = await mount();
    await fixture.whenStable();
    expect(seen).toEqual([]);

    result.next({ kind: 'ok', data: loadedIncident });
    await fixture.whenStable();

    expect(seen).toEqual([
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
    ]);
  });

  it('does not repeat the same visit for a timeline or projection refresh', async () => {
    const result = await mount();
    result.next({ kind: 'ok', data: loadedIncident });
    await fixture.whenStable();
    expect(seen).toHaveLength(2);

    // A context mutation can republish the projection; a timeline refresh is
    // separate. Neither is a new visit.
    const component = fixture.componentInstance as unknown as {
      incident: { set(value: IncidentDetail): void };
      events: { set(value: IncidentStreamItem[]): void };
    };
    component.incident.set({ ...loadedIncident, title: 'Updated title' });
    component.events.set([]);
    await fixture.whenStable();

    expect(seen).toHaveLength(2);
  });

  it('publishes nothing for an unavailable response', async () => {
    const result = await mount();
    result.next({
      kind: 'unavailable',
      message: 'The incident store is unavailable.',
    });
    await fixture.whenStable();
    expect(seen).toEqual([]);
  });

  it('publishes nothing for a global incident URL without a project address', async () => {
    const result = await mount({ currentUrl: '/incidents/ops/INC-1' });
    result.next({ kind: 'ok', data: loadedIncident });
    await fixture.whenStable();
    expect(seen).toEqual([]);
  });

  it('publishes nothing for a history (at) read', async () => {
    const history = await mount({
      currentUrl: `${projectUrl}?at=2026-10-01T00:00:00Z`,
      query: {
        agent: 'url-agent:8989',
        project: 'billing',
        environment: 'prod',
        at: '2026-10-01T00:00:00Z',
      },
    });
    history.next({ kind: 'ok', data: loadedIncident });
    await fixture.whenStable();
    expect(seen).toEqual([]);
  });

  it('publishes nothing when the address names another project', async () => {
    const mismatch = await mount({
      currentUrl: '/store/local/project/other/incidents/ops/INC-1',
    });
    mismatch.next({ kind: 'ok', data: loadedIncident });
    await fixture.whenStable();
    expect(seen).toEqual([]);
  });
});
