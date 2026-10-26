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

interface IncidentHarness {
  readonly fixture: ComponentFixture<IncidentDetailPageComponent>;
  readonly page: IncidentDetailPageComponent;
  readonly seen: WalkthroughActivity[];
  readonly result: {
    next(value: IncidentApiResult<IncidentDetail>): void;
  };
  /** Every detail read the native seam dispatched, in order. */
  readonly reads: Subject<IncidentApiResult<IncidentDetail>>[];
  readonly securityContextId: ReturnType<typeof signal<string | undefined>>;
  setUrl(url: string): void;
  setQuery(query: Record<string, string>): void;
}

describe('IncidentDetailPage product activity publications', () => {
  async function mount(options: {
    readonly currentUrl?: string;
    readonly query?: Record<string, string>;
  } = {}): Promise<IncidentHarness> {
    const getReturns: Subject<IncidentApiResult<IncidentDetail>>[] = [];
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
    const securityContextId = signal<string | undefined>('ctx-current');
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
              securityContextId,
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
            get: vi.fn(() => {
              const read = new Subject<IncidentApiResult<IncidentDetail>>();
              getReturns.push(read);
              return read;
            }),
            events: vi.fn(() => of({ kind: 'ok', data: [] })),
            append: vi.fn(() =>
              of({
                kind: 'error',
                message: 'Append is unavailable in this test.',
              }),
            ),
          },
        },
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
      reads: getReturns,
      result: {
        next(value: IncidentApiResult<IncidentDetail>) {
          getReturns[getReturns.length - 1]?.next(value);
        },
      },
      securityContextId,
      setUrl(url: string) {
        currentUrl = url;
      },
      setQuery(query: Record<string, string>) {
        queryParamMap$.next(convertToParamMap(query));
      },
    };
  }

  function expectDetailShown(
    harness: IncidentHarness,
    incident: IncidentDetail = loadedIncident,
  ): void {
    expect(
      (
        harness.page as unknown as {
          incident(): IncidentDetail | undefined;
        }
      ).incident(),
    ).toEqual(incident);
    expect(harness.fixture.nativeElement.textContent).toContain(incident.title);
  }

  it('reads and shows the ordinary detail while publishing no Incident fact', async () => {
    const harness = await mount();
    await harness.fixture.whenStable();
    expect(harness.reads).toHaveLength(1);
    expect(harness.seen).toEqual([]);

    harness.result.next({ kind: 'ok', data: loadedIncident });
    await harness.fixture.whenStable();

    expectDetailShown(harness);
    // Both unsafe facts remain withheld to B2: the native read context cannot
    // corroborate the full project source; a URL copy is not authority.
    expect(harness.seen).toEqual([]);
  });

  it('shows the native unavailable message while publishing nothing', async () => {
    const harness = await mount();
    harness.result.next({
      kind: 'unavailable',
      message: 'The incident store is unavailable.',
    });
    await harness.fixture.whenStable();

    expect(harness.fixture.nativeElement.textContent).toContain(
      'The incident store is unavailable.',
    );
    expect(harness.seen).toEqual([]);
  });

  it('shows a native read error while publishing nothing', async () => {
    const harness = await mount();
    harness.result.next({
      kind: 'error',
      message: 'The incident could not be read.',
    });
    await harness.fixture.whenStable();

    expect(harness.fixture.nativeElement.textContent).toContain(
      'The incident could not be read.',
    );
    expect(harness.seen).toEqual([]);
  });

  it('still reads a global incident URL without a project address, withholding both facts', async () => {
    const harness = await mount({ currentUrl: '/incidents/ops/INC-1' });
    harness.result.next({ kind: 'ok', data: loadedIncident });
    await harness.fixture.whenStable();

    expectDetailShown(harness);
    expect(harness.seen).toEqual([]);
  });

  it('still reads a history (at) detail, withholding both facts', async () => {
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

    expectDetailShown(harness);
    expect(harness.seen).toEqual([]);
  });

  it('withholds both facts when the initial unchanged URL names another project', async () => {
    const harness = await mount({
      currentUrl: '/store/local/project/other/incidents/ops/INC-1',
    });
    // The address never changes during the read: a URL-only authority would
    // accept it, which is exactly why the publisher is withheld.
    harness.result.next({ kind: 'ok', data: loadedIncident });
    await harness.fixture.whenStable();

    expectDetailShown(harness);
    expect(harness.seen).toEqual([]);
  });

  it('withholds both facts for a pending read whose transport qualifier changed', async () => {
    const harness = await mount();
    harness.setUrl(`${projectUrl}?projectApi=local&branch=other-branch`);
    harness.result.next({ kind: 'ok', data: loadedIncident });
    await harness.fixture.whenStable();

    expectDetailShown(harness);
    expect(harness.seen).toEqual([]);
  });

  it('withholds both facts for a pending read whose transport qualifier disappeared', async () => {
    const harness = await mount({
      currentUrl: `${projectUrl}?projectApi=local&branch=main`,
    });
    harness.setUrl(projectUrl);
    harness.result.next({ kind: 'ok', data: loadedIncident });
    await harness.fixture.whenStable();

    expectDetailShown(harness);
    expect(harness.seen).toEqual([]);
  });

  it('withholds both facts for a pending read whose project store changed', async () => {
    const harness = await mount();
    harness.setUrl('/store/other/project/billing/incidents/ops/INC-1');
    harness.result.next({ kind: 'ok', data: loadedIncident });
    await harness.fixture.whenStable();

    expectDetailShown(harness);
    expect(harness.seen).toEqual([]);
  });

  it('withholds both facts for a pending read whose project became Space-owned', async () => {
    const harness = await mount();
    harness.setUrl(
      '/space/space-1/store/firestore/project/billing/incidents/ops/INC-1',
    );
    harness.result.next({ kind: 'ok', data: loadedIncident });
    await harness.fixture.whenStable();

    expectDetailShown(harness);
    expect(harness.seen).toEqual([]);
  });

  it('never adopts an old pending result under a changed environment', async () => {
    const harness = await mount();
    const firstRead = harness.reads[0];
    harness.setQuery({
      agent: 'url-agent:8989',
      project: 'billing',
      environment: 'staging',
    });
    await harness.fixture.whenStable();
    const nextRead = harness.reads[harness.reads.length - 1];
    expect(nextRead).not.toBe(firstRead);

    firstRead.next({ kind: 'ok', data: loadedIncident });
    await harness.fixture.whenStable();
    expect(harness.seen).toEqual([]);

    nextRead.next({ kind: 'ok', data: loadedIncident });
    await harness.fixture.whenStable();
    expectDetailShown(harness);
    expect(harness.seen).toEqual([]);
  });

  it('never adopts an old pending result under a changed security context', async () => {
    const harness = await mount();
    const firstRead = harness.reads[0];
    harness.securityContextId.set('ctx-other');
    await harness.fixture.whenStable();
    const nextRead = harness.reads[harness.reads.length - 1];
    expect(nextRead).not.toBe(firstRead);

    firstRead.next({ kind: 'ok', data: loadedIncident });
    await harness.fixture.whenStable();
    expect(harness.seen).toEqual([]);

    nextRead.next({ kind: 'ok', data: loadedIncident });
    await harness.fixture.whenStable();
    expectDetailShown(harness);
    expect(harness.seen).toEqual([]);
  });

  it('keeps a cache/timeline/projection refresh ordinary and publishes nothing', async () => {
    const harness = await mount();
    harness.result.next({ kind: 'ok', data: loadedIncident });
    await harness.fixture.whenStable();
    expectDetailShown(harness);

    const component = harness.page as unknown as {
      incident: { set(value: IncidentDetail): void };
      events: { set(value: IncidentStreamItem[]): void };
    };
    component.incident.set({ ...loadedIncident, title: 'Updated title' });
    component.events.set([]);
    await harness.fixture.whenStable();

    expectDetailShown(harness, { ...loadedIncident, title: 'Updated title' });
    expect(harness.seen).toEqual([]);
  });

  it('publishes nothing when a pending read settles after destroy', async () => {
    const harness = await mount();
    harness.fixture.destroy();
    harness.result.next({ kind: 'ok', data: loadedIncident });
    await harness.fixture.whenStable();

    expect(harness.seen).toEqual([]);
  });

  it('publishes nothing for a genuine read after a cached leave and re-enter', async () => {
    // The page keeps its native read behavior; only the publication lifecycle
    // was removed, so a second mount/read is still silent.
    const harness = await mount();
    harness.result.next({ kind: 'ok', data: loadedIncident });
    await harness.fixture.whenStable();
    expectDetailShown(harness);

    harness.fixture.destroy();
    await harness.fixture.whenStable();
    TestBed.resetTestingModule();
    const second = await mount();
    second.result.next({ kind: 'ok', data: loadedIncident });
    await second.fixture.whenStable();

    expectDetailShown(second);
    expect(harness.seen).toEqual([]);
    expect(second.seen).toEqual([]);
  });
});
