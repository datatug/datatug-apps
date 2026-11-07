import { ProjectLifecycleService } from '../../../project/lifecycle/project-lifecycle.service';
import { ProjectQueryApiService } from '../../../services/project/project-query-api.service';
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
  type ContextScope,
} from '@sneat/datatug-semantic';
import {
  BehaviorSubject,
  defer,
  Observable,
  of,
  Subject,
  throwError,
} from 'rxjs';
import type { Mock } from 'vitest';
import { IncidentDetailPageComponent } from './incident-detail-page.component';
import { IncidentClientService } from '../../../incidents/incident-client.service';
import {
  IncidentApiResult,
  IncidentCanonicalProjectScope,
  IncidentDetail,
  IncidentFactView,
  IncidentRequestContext,
  IncidentStreamItem,
} from '../../../incidents/models';
import { DatatugNavContextService } from '../../../services/nav/datatug-nav-context.service';

const incident = (title: string, incidentId = 'INC-1'): IncidentDetail => ({
  ref: { storeId: 'ops', incidentId },
  uid: `uid-${incidentId}`,
  title,
  status: 'investigating',
  description: '5xx rate above baseline',
  canonicalContext: { facts: [] },
  lastSeq: 2,
});

const streamItem = (
  cursor: string,
  body: string,
  incidentId = 'INC-1',
): IncidentStreamItem => ({
  cursor,
  event: {
    id: `event-${cursor}`,
    seq: 1,
    at: '2026-09-13T08:00:00Z',
    visibleAt: '2026-09-13T08:00:00Z',
    incident: { storeId: 'ops', incidentId },
    actor: { kind: 'human', id: 'alex', via: 'web' },
    type: 'note.added',
    assertion: { kind: 'observation' },
    payload: { body },
  },
});

const requestContext = (
  incidentStoreId = 'ops',
  incidentIdContext = 'ctx-current',
): IncidentRequestContext => ({
  agentStoreId: 'url-agent:8989',
  scope: {
    storeId: incidentStoreId,
    project: 'billing',
    environment: 'prod',
    securityContextId: incidentIdContext,
  },
});

describe('IncidentDetailPageComponent', () => {
  const manage = vi.fn().mockResolvedValue(undefined);
  let fixture: ComponentFixture<IncidentDetailPageComponent>;
  let paramMap$: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  let queryParamMap$: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  let navStore$: BehaviorSubject<string | undefined>;
  let navProject$: BehaviorSubject<
    { ref: { storeId: string; projectId: string } } | undefined
  >;
  let navEnvironment$: BehaviorSubject<{ id: string } | undefined>;
  let securityContextId: ReturnType<typeof signal<string | undefined>>;
  let refreshAgentContextSpy: ReturnType<typeof vi.fn>;
  let setInvestigationScopeSpy: Mock<
    (
      scope: Omit<ContextScope, 'agentUrl'> | ContextScope,
      agentUrl?: string,
    ) => void
  >;
  let clearInvestigationContextSpy: ReturnType<typeof vi.fn>;
  let isCurrentInvestigationScopeSpy: ReturnType<typeof vi.fn>;
  let getSpy: ReturnType<typeof vi.fn>;
  let eventsSpy: ReturnType<typeof vi.fn>;
  let appendSpy: ReturnType<typeof vi.fn>;
  let applyPromotionSpy: ReturnType<typeof vi.fn>;

  const render = async (
    initialParams: Record<string, string> = {
      storeId: 'ops',
      incidentId: 'INC-1',
    },
    initialQuery: Record<string, string> = {
      agent: 'url-agent:8989',
      project: 'billing',
      environment: 'prod',
    },
    getReturn: Observable<IncidentApiResult<IncidentDetail>> = new Subject(),
    eventsReturn: Observable<IncidentApiResult<IncidentStreamItem[]>> = of({
      kind: 'ok',
      data: [],
    }),
    currentUrl = '/incidents/ops/INC-1',
  ): Promise<void> => {
    paramMap$ = new BehaviorSubject(convertToParamMap(initialParams));
    queryParamMap$ = new BehaviorSubject(convertToParamMap(initialQuery));
    navStore$ = new BehaviorSubject<string | undefined>(undefined);
    navProject$ = new BehaviorSubject<
      { ref: { storeId: string; projectId: string } } | undefined
    >(undefined);
    navEnvironment$ = new BehaviorSubject<{ id: string } | undefined>(
      undefined,
    );
    securityContextId = signal<string | undefined>('ctx-current');
    refreshAgentContextSpy = vi.fn(() =>
      of({ securityContextId: 'ctx-current' }),
    );
    setInvestigationScopeSpy = vi.fn();
    clearInvestigationContextSpy = vi.fn();
    isCurrentInvestigationScopeSpy = vi.fn(() => true);
    getSpy = vi.fn().mockReturnValue(getReturn);
    eventsSpy = vi.fn().mockReturnValue(eventsReturn);
    appendSpy = vi
      .fn()
      .mockReturnValue(
        of({ kind: 'error', message: 'Append is unavailable in this test.' }),
      );
    applyPromotionSpy = vi.fn();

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
            currentStoreId: navStore$,
            currentProject: navProject$,
            currentEnv: navEnvironment$,
          },
        },
        {
          provide: AgentContextService,
          useValue: {
            securityContextId: signal('ctx-default-agent'),
            contextFor: vi.fn(() => ({
              securityContextId,
              refresh: refreshAgentContextSpy,
            })),
          },
        },
        {
          provide: InvestigationContextService,
          useValue: {
            setScope: setInvestigationScopeSpy,
            clear: clearInvestigationContextSpy,
            isCurrentScope: isCurrentInvestigationScopeSpy,
            applyPromotion: applyPromotionSpy,
          },
        },
        { provide: ProjectLifecycleService, useValue: { manage } },
        {
          provide: ProjectQueryApiService,
          useValue: {
            agentInfo: () =>
              of({
                version: '0.133.0',
                principal: { id: 'reader', roles: [], groups: [] },
                securityContextId: securityContextId(),
                projects: [{ id: 'billing' }],
                capabilities: { protectedQueries: true, opaqueReadOnly: false },
              }),
            lifecycleCatalog: () => throwError(() => ({ status: 403 })),
          },
        },
        {
          provide: IncidentClientService,
          useValue: {
            get: getSpy,
            events: eventsSpy,
            append: appendSpy,
            compare: vi.fn(),
            compareRows: vi.fn(),
          },
        },
      ],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
    }).compileComponents();

    vi.spyOn(TestBed.inject(Router), 'url', 'get').mockReturnValue(currentUrl);
    fixture = TestBed.createComponent(IncidentDetailPageComponent);
    fixture.detectChanges();
  };

  it('offers saved project detail Manage only after its exact record load', async () => {
    manage.mockClear();
    const result = new Subject<IncidentApiResult<IncidentDetail>>();
    await render(
      undefined,
      undefined,
      result,
      undefined,
      '/store/url-agent:8989/project/billing/incidents/ops/INC-1?agent=url-agent:8989&project=billing&environment=prod',
    );
    expect(
      fixture.nativeElement.querySelector(
        'ion-button[title="Manage Incident"]',
      ),
    ).toBeNull();
    const saved = incident('Dedicated Incident');
    result.next({ kind: 'ok', data: saved });
    await fixture.whenStable();
    const button = fixture.nativeElement.querySelector(
      'ion-button[title="Manage Incident"]',
    ) as HTMLElement;
    expect(button).toBeTruthy();
    expect(
      button.shadowRoot?.querySelector('button')?.getAttribute('aria-label'),
    ).toBe('Manage Incident');
    button.click();
    await fixture.whenStable();
    expect(manage).toHaveBeenCalledWith(
      { storeId: 'url-agent:8989', projectId: 'billing' },
      { kind: 'incident', id: 'ops/INC-1' },
      saved.title,
      expect.objectContaining({
        unavailableReason: expect.stringContaining('ownership'),
        scopeCurrent: expect.any(Function),
      }),
    );
    const current = manage.mock.calls.at(-1)?.[3].scopeCurrent;
    paramMap$.next(convertToParamMap({ storeId: 'ops', incidentId: 'INC-2' }));
    expect(current()).toBe(false);
  });
  it('keeps a pending cold detail Manage admission across an equivalent navigation summary', async () => {
    fixture.destroy();
    TestBed.resetTestingModule();
    manage.mockClear();
    const projection = new Subject<IncidentApiResult<IncidentDetail>>();
    await render(
      { storeId: 'ops', incidentId: 'INC-1' },
      { agent: 'url-agent:8989', project: 'billing', environment: 'prod' },
      projection,
      of({ kind: 'ok', data: [] }),
      '/store/url-agent:8989/project/billing/incidents/ops/INC-1?agent=url-agent:8989&project=billing&environment=prod',
    );
    const saved = incident('Stable cold Incident');
    projection.next({ kind: 'ok', data: saved });
    await fixture.whenStable();
    const catalog = {
      revision: 'r1',
      complete: false,
      archiveSupported: true,
      items: [
        { ref: { kind: 'incident' as const, id: 'ops/INC-1' }, archived: true },
      ],
    };
    const active = new Subject<typeof catalog>(),
      archived = new Subject<typeof catalog>();
    const reads = vi
      .spyOn(TestBed.inject(ProjectQueryApiService), 'lifecycleCatalog')
      .mockImplementation((_ref, includeArchived) =>
        includeArchived ? archived : active,
      );
    const button = fixture.nativeElement.querySelector(
      'ion-button[title="Manage Incident"]',
    ) as HTMLElement;
    expect(button).toBeTruthy();
    button.click();
    await vi.waitFor(() => expect(reads).toHaveBeenCalledTimes(2));
    navProject$.next({
      ref: { storeId: 'url-agent:8989', projectId: 'billing' },
    });
    await fixture.whenStable();
    active.next({ ...catalog, items: [] });
    active.complete();
    archived.next(catalog);
    archived.complete();
    await fixture.whenStable();
    expect(getSpy).toHaveBeenCalledTimes(1);
    expect(eventsSpy).toHaveBeenCalledTimes(1);
    expect(
      fixture.nativeElement.querySelector(
        'ion-button[title="Manage Incident"]',
      ),
    ).toBe(button);
    await vi.waitFor(() =>
      expect(manage).toHaveBeenCalledWith(
        { storeId: 'url-agent:8989', projectId: 'billing' },
        { kind: 'incident', id: 'ops/INC-1' },
        saved.title,
        expect.objectContaining({
          environment: 'prod',
          unavailableReason: undefined,
          scopeCurrent: expect.any(Function),
        }),
      ),
    );
    expect(manage.mock.calls.at(-1)?.[3].scopeCurrent()).toBe(true);
  });

  it('does not turn a global loaded Incident or a mismatched returned ref into a project lifecycle target', async () => {
    manage.mockClear();
    await render(
      undefined,
      undefined,
      of({ kind: 'ok', data: incident('Global Incident') }),
    );
    expect(
      fixture.nativeElement.querySelector(
        'ion-button[title="Manage Incident"]',
      ),
    ).toBeNull();
    await (
      fixture.componentInstance as unknown as {
        manageIncident(): Promise<void>;
      }
    ).manageIncident();
    expect(manage).not.toHaveBeenCalled();
    fixture.destroy();
    TestBed.resetTestingModule();
    await render(
      undefined,
      undefined,
      of({ kind: 'ok', data: incident('Wrong returned ID', 'INC-2') }),
      undefined,
      '/store/url-agent:8989/project/billing/incidents/ops/INC-1?agent=url-agent:8989&project=billing&environment=prod',
    );
    await fixture.whenStable();
    await (
      fixture.componentInstance as unknown as {
        manageIncident(): Promise<void>;
      }
    ).manageIncident();
    expect(manage).not.toHaveBeenCalled();
  });
  it('cold-loads from URL-only non-secret scope and current security context', async () => {
    await render();

    expect(getSpy).toHaveBeenCalledWith(requestContext(), 'INC-1', undefined);
    expect(eventsSpy).toHaveBeenCalledWith(requestContext(), 'INC-1');
  });

  it('keeps cold-loaded back and record links inside the actual agent project', async () => {
    await render(
      undefined,
      undefined,
      of({ kind: 'ok', data: incident('Checkout errors spike') }),
      undefined,
      '/store/url-agent:8989/project/billing/incidents/ops/INC-1',
    );

    const links = fixture.componentInstance as unknown as {
      incidentListUrl(): string;
      recordCommands(): readonly string[];
    };
    expect(links.incidentListUrl()).toContain(
      '/store/url-agent:8989/project/billing/incidents?',
    );
    expect(links.recordCommands()).toEqual([
      '/store/url-agent:8989/project/billing/incidents/ops/INC-1/record',
    ]);
  });

  it('keeps the route store authoritative over a conflicting query store', async () => {
    await render(undefined, {
      agent: 'url-agent:8989',
      storeId: 'wrong-store',
      project: 'billing',
      environment: 'prod',
    });

    expect(getSpy).toHaveBeenCalledWith(
      requestContext('ops'),
      'INC-1',
      undefined,
    );
  });

  it.each<[Record<string, string>, string]>([
    [{ agent: 'agent-b:8989' }, 'agent B'],
    [{ project: 'operations' }, 'an explicit project'],
  ])(
    'fails closed without projection or events requests for partial explicit scope: %s',
    async (query) => {
      await render(undefined, query);
      navStore$.next('agent-a:8989');
      navProject$.next({
        ref: { storeId: 'agent-a:8989', projectId: 'billing' },
      });
      navEnvironment$.next({ id: 'prod' });
      fixture.detectChanges();

      expect(getSpy).not.toHaveBeenCalled();
      expect(eventsSpy).not.toHaveBeenCalled();
      expect(fixture.nativeElement.innerHTML).toContain(
        'missing its DataTug agent, project, or environment scope',
      );
    },
  );

  it('renders the incident and finite timeline once loaded', async () => {
    await render(
      undefined,
      undefined,
      of({ kind: 'ok', data: incident('Checkout errors spike') }),
      of({ kind: 'ok', data: [streamItem('cursor-1', 'Payment API is slow')] }),
    );
    fixture.detectChanges();

    expect(fixture.nativeElement.innerHTML).toContain('Checkout errors spike');
    expect(fixture.nativeElement.innerHTML).toContain('investigating');
    expect(fixture.nativeElement.innerHTML).toContain(
      '5xx rate above baseline',
    );
    expect(fixture.nativeElement.innerHTML).toContain('Payment API is slow');
  });

  it('reactivates its complete scope when Ionic presents the cached detail again', async () => {
    await render();
    setInvestigationScopeSpy(
      {
        project: 'other-project',
        environment: 'staging',
        securityContextId: 'ctx-b',
      },
      '//agent-b:8989/datatug',
    );

    (
      fixture.componentInstance as unknown as { ionViewDidEnter(): void }
    ).ionViewDidEnter();

    expect(setInvestigationScopeSpy).toHaveBeenLastCalledWith(
      {
        project: 'billing',
        environment: 'prod',
        securityContextId: 'ctx-current',
      },
      '//url-agent:8989/datatug',
    );
  });

  it('refreshes once and retries projection and events after STALE_CONTEXT', async () => {
    await render();
    getSpy
      .mockReturnValueOnce(
        of({
          kind: 'error',
          code: 'STALE_CONTEXT',
          message: 'Refresh agent info and retry.',
        }),
      )
      .mockReturnValueOnce(of({ kind: 'ok', data: incident('Recovered') }));
    eventsSpy
      .mockReturnValueOnce(
        of({
          kind: 'error',
          code: 'STALE_CONTEXT',
          message: 'Refresh agent info and retry.',
        }),
      )
      .mockReturnValueOnce(
        of({
          kind: 'ok',
          data: [streamItem('cursor-2', 'Recovered timeline')],
        }),
      );
    refreshAgentContextSpy.mockImplementation(() =>
      defer(() => {
        securityContextId.set('ctx-refreshed');
        return of({ securityContextId: 'ctx-refreshed' });
      }),
    );

    paramMap$.next(
      convertToParamMap({ storeId: 'ops', incidentId: 'INC-retry' }),
    );
    fixture.detectChanges();
    fixture.detectChanges();

    expect(clearInvestigationContextSpy).toHaveBeenCalledTimes(1);
    expect(refreshAgentContextSpy).toHaveBeenCalledTimes(1);
    expect(getSpy.mock.calls.at(-1)?.[0].scope.securityContextId).toBe(
      'ctx-refreshed',
    );
    expect(eventsSpy.mock.calls.at(-1)?.[0].scope.securityContextId).toBe(
      'ctx-refreshed',
    );
    expect(fixture.nativeElement.innerHTML).toContain('Recovered timeline');
  });

  it('recovers when only the text-mode events request reports STALE_CONTEXT', async () => {
    const firstTimeline$ = new Subject<
      IncidentApiResult<IncidentStreamItem[]>
    >();
    await render(
      undefined,
      undefined,
      of({ kind: 'ok', data: incident('Projection remains visible') }),
      firstTimeline$,
    );
    eventsSpy.mockReturnValue(
      of({
        kind: 'ok',
        data: [streamItem('cursor-retry', 'Recovered events-only timeline')],
      }),
    );
    refreshAgentContextSpy.mockImplementation(() =>
      defer(() => {
        securityContextId.set('ctx-events-refreshed');
        return of({ securityContextId: 'ctx-events-refreshed' });
      }),
    );

    firstTimeline$.next({
      kind: 'error',
      code: 'STALE_CONTEXT',
      message: 'Refresh agent info and retry.',
    });
    fixture.detectChanges();
    fixture.detectChanges();

    expect(clearInvestigationContextSpy).toHaveBeenCalledTimes(1);
    expect(refreshAgentContextSpy).toHaveBeenCalledTimes(1);
    expect(eventsSpy.mock.calls.at(-1)?.[0].scope.securityContextId).toBe(
      'ctx-events-refreshed',
    );
    expect(fixture.nativeElement.innerHTML).toContain(
      'Recovered events-only timeline',
    );
  });

  it('does not clear or refresh another active investigation scope after a late stale detail response', async () => {
    const projection$ = new Subject<IncidentApiResult<IncidentDetail>>();
    const timeline$ = new Subject<IncidentApiResult<IncidentStreamItem[]>>();
    await render(undefined, undefined, projection$, timeline$);
    isCurrentInvestigationScopeSpy.mockReturnValue(false);

    projection$.next({
      kind: 'error',
      code: 'STALE_CONTEXT',
      message: 'Old page scope is stale.',
    });
    timeline$.next({
      kind: 'error',
      code: 'STALE_CONTEXT',
      message: 'Old page scope is stale.',
    });

    expect(clearInvestigationContextSpy).not.toHaveBeenCalled();
    expect(refreshAgentContextSpy).not.toHaveBeenCalled();
    expect(getSpy).toHaveBeenCalledTimes(1);
    expect(eventsSpy).toHaveBeenCalledTimes(1);
  });

  it('does not reactivate or retry page A when page B becomes current during refresh', async () => {
    const projection$ = new Subject<IncidentApiResult<IncidentDetail>>();
    const timeline$ = new Subject<IncidentApiResult<IncidentStreamItem[]>>();
    const refreshResult$ = new Subject<{ securityContextId: string }>();
    await render(undefined, undefined, projection$, timeline$);
    refreshAgentContextSpy.mockReturnValue(refreshResult$);

    projection$.next({
      kind: 'error',
      code: 'STALE_CONTEXT',
      message: 'Refresh agent info and retry.',
    });
    expect(refreshAgentContextSpy).toHaveBeenCalledTimes(1);

    setInvestigationScopeSpy(
      {
        project: 'other-project',
        environment: 'staging',
        securityContextId: 'ctx-b',
      },
      '//agent-b:8989/datatug',
    );
    isCurrentInvestigationScopeSpy.mockReturnValue(false);
    securityContextId.set('ctx-refreshed');
    refreshResult$.next({ securityContextId: 'ctx-refreshed' });
    fixture.detectChanges();

    expect(getSpy).toHaveBeenCalledTimes(1);
    expect(eventsSpy).toHaveBeenCalledTimes(1);
    expect(setInvestigationScopeSpy).toHaveBeenCalledTimes(2);
  });

  it('shows explicit unavailable states for projection and timeline', async () => {
    await render(
      undefined,
      undefined,
      of({
        kind: 'unavailable',
        message: 'The incident store is not available on this server yet.',
      }),
      of({
        kind: 'error',
        message: 'Could not load the incident timeline.',
      }),
    );
    fixture.detectChanges();

    expect(fixture.nativeElement.innerHTML).toContain(
      'The incident store is not available on this server yet.',
    );
    expect(
      fixture.nativeElement.querySelector('ion-note')?.getAttribute('role'),
    ).toBe('alert');
  });

  it('announces a dynamic timeline error', async () => {
    await render(
      undefined,
      undefined,
      of({ kind: 'ok', data: incident('Loaded incident') }),
      of({ kind: 'error', message: 'Timeline cannot be loaded.' }),
    );
    fixture.detectChanges();

    const notes = fixture.nativeElement.querySelectorAll(
      'ion-note',
    ) as NodeListOf<HTMLElement>;
    const note = Array.from(notes).find((item) =>
      item.textContent?.includes('Timeline cannot be loaded.'),
    );
    expect(note?.getAttribute('role')).toBe('alert');
  });

  it('does nothing when the route does not contain an incident id', async () => {
    await render({ storeId: 'ops', incidentId: '' });
    expect(getSpy).not.toHaveBeenCalled();
    expect(eventsSpy).not.toHaveBeenCalled();
  });

  it('ignores late projection and timeline results after the URL scope changes', async () => {
    const oldIncident$ = new Subject<IncidentApiResult<IncidentDetail>>();
    const oldEvents$ = new Subject<IncidentApiResult<IncidentStreamItem[]>>();
    await render(undefined, undefined, oldIncident$, oldEvents$);
    const currentIncident$ = new Subject<IncidentApiResult<IncidentDetail>>();
    const currentEvents$ = new Subject<
      IncidentApiResult<IncidentStreamItem[]>
    >();
    getSpy.mockReturnValue(currentIncident$);
    eventsSpy.mockReturnValue(currentEvents$);

    paramMap$.next(convertToParamMap({ storeId: 'ops', incidentId: 'INC-2' }));
    fixture.detectChanges();
    currentIncident$.next({
      kind: 'ok',
      data: incident('Current incident', 'INC-2'),
    });
    currentEvents$.next({
      kind: 'ok',
      data: [streamItem('cursor-2', 'Current timeline', 'INC-2')],
    });
    fixture.detectChanges();

    oldIncident$.next({ kind: 'ok', data: incident('Stale incident') });
    oldEvents$.next({
      kind: 'ok',
      data: [streamItem('cursor-1', 'Stale timeline')],
    });
    fixture.detectChanges();

    expect(fixture.nativeElement.innerHTML).toContain('Current incident');
    expect(fixture.nativeElement.innerHTML).toContain('Current timeline');
    expect(fixture.nativeElement.innerHTML).not.toContain('Stale incident');
    expect(fixture.nativeElement.innerHTML).not.toContain('Stale timeline');
  });

  it('renders a body only for note.added events', async () => {
    await render();
    interface Internals {
      eventSummary(event: IncidentStreamItem['event']): string;
    }
    const component = fixture.componentInstance as unknown as Internals;

    expect(
      component.eventSummary({
        ...streamItem('cursor-note', 'Visible note').event,
        type: 'note.added',
      }),
    ).toBe('Visible note');
    expect(
      component.eventSummary({
        ...streamItem('cursor-status', 'must not render').event,
        type: 'incident.status',
        payload: { status: 'investigating', body: 'must not render' },
      }),
    ).toBe('incident.status');
  });

  it('retries a failed promotion with the same mutation id and refreshes the authoritative timeline after success', async () => {
    const overlay: IncidentFactView = {
      id: 'fact-1',
      entity: 'Customer',
      field: 'ID',
      value: { type: 'integer', value: '11' },
      origin: 'context',
      enabled: true,
      role: 'suspected',
      layer: 'hypothesis:H17',
      scope: {
        storeId: 'ops',
        projectId: 'billing',
        environment: 'prod',
      },
    };
    const withOverlay: IncidentDetail = {
      ...incident('Checkout errors spike'),
      canonicalContext: { facts: [overlay] },
    };
    await render(undefined, undefined, of({ kind: 'ok', data: withOverlay }));
    fixture.detectChanges();
    appendSpy
      .mockReturnValueOnce(of({ kind: 'error', message: 'Connection lost.' }))
      .mockReturnValueOnce(
        of({
          kind: 'ok',
          data: {
            event: {
              ...streamItem('server-event', '').event,
              seq: 3,
              type: 'context.fact.promoted',
              payload: {
                fact: {
                  scope: {
                    storeId: 'ops',
                    projectId: 'billing',
                    environment: 'prod',
                  },
                  id: 'fact-1',
                  layer: 'hypothesis:H17',
                },
                role: 'affected',
              },
            },
            projection: {
              ...withOverlay,
              lastSeq: 3,
              contextPromotions: [
                {
                  eventId: 'event-server-event',
                  fact: {
                    scope: {
                      storeId: 'ops',
                      projectId: 'billing',
                      environment: 'prod',
                    },
                    id: 'fact-1',
                    layer: 'hypothesis:H17',
                  },
                  role: 'affected',
                },
              ],
            },
            replayed: false,
          },
        }),
      );
    interface Mutations {
      promote(fact: IncidentFactView): void;
    }
    const component = fixture.componentInstance as unknown as Mutations;

    component.promote(overlay);
    const firstRequest = appendSpy.mock.calls[0][2];
    expect(firstRequest.event.payload.fact).toEqual({
      scope: {
        storeId: 'ops',
        projectId: 'billing',
        environment: 'prod',
      },
      id: 'fact-1',
      layer: 'hypothesis:H17',
    });
    expect(applyPromotionSpy).not.toHaveBeenCalled();

    component.promote(overlay);

    expect(appendSpy).toHaveBeenCalledTimes(2);
    expect(appendSpy.mock.calls[1][2].mutationId).toBe(firstRequest.mutationId);
    expect(applyPromotionSpy).toHaveBeenCalledWith(
      'fact-1',
      'hypothesis:H17',
      'affected',
    );
    expect(eventsSpy).toHaveBeenCalledTimes(2);
  });

  it('ignores a completed append and its timeline refresh after navigating to another incident in the same scope', async () => {
    const overlay: IncidentFactView = {
      id: 'fact-1',
      entity: 'Customer',
      field: 'ID',
      value: { type: 'integer', value: '11' },
      origin: 'context',
      enabled: true,
      layer: 'hypothesis:H17',
      scope: {
        storeId: 'ops',
        projectId: 'billing',
        environment: 'prod',
      },
    };
    const appendResult$ = new Subject<
      IncidentApiResult<{
        event: IncidentStreamItem['event'];
        projection: IncidentDetail;
        replayed: boolean;
      }>
    >();
    await render(
      undefined,
      undefined,
      of({
        kind: 'ok',
        data: {
          ...incident('First incident'),
          canonicalContext: { facts: [overlay] },
        },
      }),
    );
    appendSpy.mockReturnValue(appendResult$);
    interface Mutations {
      promote(fact: IncidentFactView): void;
    }
    (fixture.componentInstance as unknown as Mutations).promote(overlay);

    getSpy.mockReturnValue(
      of({ kind: 'ok', data: incident('Second incident', 'INC-2') }),
    );
    eventsSpy.mockReturnValue(
      of({
        kind: 'ok',
        data: [streamItem('cursor-2', 'Second timeline', 'INC-2')],
      }),
    );
    paramMap$.next(convertToParamMap({ storeId: 'ops', incidentId: 'INC-2' }));
    fixture.detectChanges();
    if (!overlay.scope?.environment) {
      throw new Error(
        'Expected the incident overlay to retain canonical project scope',
      );
    }
    const promotedScope: IncidentCanonicalProjectScope = {
      ...overlay.scope,
      environment: overlay.scope.environment,
    };

    appendResult$.next({
      kind: 'ok',
      data: {
        event: {
          ...streamItem('promote-1', '', 'INC-1').event,
          seq: 3,
          type: 'context.fact.promoted',
          payload: {
            fact: {
              scope: promotedScope,
              id: overlay.id,
              layer: 'hypothesis:H17',
            },
            role: 'affected',
          },
        },
        projection: incident('Stale first incident', 'INC-1'),
        replayed: false,
      },
    });
    fixture.detectChanges();

    expect(fixture.nativeElement.innerHTML).toContain('Second incident');
    expect(fixture.nativeElement.innerHTML).toContain('Second timeline');
    expect(fixture.nativeElement.innerHTML).not.toContain(
      'Stale first incident',
    );
    expect(applyPromotionSpy).not.toHaveBeenCalled();
    expect(eventsSpy).toHaveBeenCalledTimes(2);
  });

  it('retries a failed layer rejection with the same mutation id and refreshes only after success', async () => {
    const overlay: IncidentFactView = {
      id: 'fact-reject',
      entity: 'Customer',
      field: 'ID',
      value: { redacted: true },
      origin: 'context',
      enabled: true,
      role: 'healthy_control',
      layer: 'question:compare side',
      scope: {
        storeId: 'ops',
        projectId: 'billing',
        environment: 'prod',
      },
    };
    const withOverlay: IncidentDetail = {
      ...incident('Checkout errors spike'),
      canonicalContext: { facts: [overlay] },
    };
    await render(undefined, undefined, of({ kind: 'ok', data: withOverlay }));
    appendSpy
      .mockReturnValueOnce(of({ kind: 'error', message: 'Connection lost.' }))
      .mockReturnValueOnce(
        of({
          kind: 'ok',
          data: {
            event: {
              ...streamItem('reject-server', '').event,
              seq: 3,
              type: 'context.fact.rejected',
              payload: { layer: 'question:compare side' },
            },
            projection: {
              ...withOverlay,
              lastSeq: 3,
              contextRejections: [
                {
                  eventId: 'event-reject-server',
                  layer: 'question:compare side',
                },
              ],
            },
            replayed: false,
          },
        }),
      );
    interface Mutations {
      reject(fact: IncidentFactView): void;
    }
    const component = fixture.componentInstance as unknown as Mutations;

    component.reject(overlay);
    const firstRequest = appendSpy.mock.calls[0][2];
    expect(firstRequest.event).toMatchObject({
      type: 'context.fact.rejected',
      payload: { layer: 'question:compare side' },
    });
    expect(eventsSpy).toHaveBeenCalledTimes(1);

    component.reject(overlay);

    expect(appendSpy).toHaveBeenCalledTimes(2);
    expect(appendSpy.mock.calls[1][2].mutationId).toBe(firstRequest.mutationId);
    expect(applyPromotionSpy).not.toHaveBeenCalled();
    expect(eventsSpy).toHaveBeenCalledTimes(2);
  });

  it('finalizes only the promoted fact identity while a layer rejection finalizes the whole layer', async () => {
    const first: IncidentFactView = {
      id: 'fact-1',
      entity: 'Customer',
      value: { redacted: true },
      origin: 'context',
      enabled: true,
      layer: 'hypothesis:H17',
      scope: {
        storeId: 'ops',
        projectId: 'billing',
        environment: 'prod',
      },
    };
    const second = { ...first, id: 'fact-2' };
    await render(
      undefined,
      undefined,
      of({
        kind: 'ok',
        data: {
          ...incident('Checkout errors spike'),
          canonicalContext: { facts: [first, second] },
          contextPromotions: [
            {
              eventId: 'event-3',
              fact: {
                scope: {
                  storeId: 'ops',
                  projectId: 'billing',
                  environment: 'prod',
                },
                id: 'fact-1',
                layer: 'hypothesis:H17',
              },
              role: 'affected',
            },
          ],
        },
      }),
    );
    fixture.detectChanges();
    interface Finality {
      isFactFinal(fact: IncidentFactView): boolean;
      incident: { set(value: IncidentDetail): void };
    }
    const component = fixture.componentInstance as unknown as Finality;

    expect(component.isFactFinal(first)).toBe(true);
    expect(component.isFactFinal(second)).toBe(false);

    component.incident.set({
      ...incident('Checkout errors spike'),
      canonicalContext: { facts: [first, second] },
      contextRejections: [{ eventId: 'event-4', layer: 'hypothesis:H17' }],
    });
    expect(component.isFactFinal(first)).toBe(true);
    expect(component.isFactFinal(second)).toBe(true);
  });

  it('renders status provenance and a Resolution Record link from URL ids', async () => {
    await render(
      undefined,
      undefined,
      of({
        kind: 'ok',
        data: {
          ...incident('Checkout errors spike'),
          participants: [
            {
              actor: { kind: 'human', id: 'support', via: 'web' },
              role: 'coordinator',
            },
          ],
        },
      }),
      of({
        kind: 'ok',
        data: [
          {
            cursor: 'cursor-status',
            event: {
              id: 'evt-status',
              seq: 2,
              at: '2026-09-13T08:00:00Z',
              visibleAt: '2026-09-13T08:00:00Z',
              incident: { storeId: 'ops', incidentId: 'INC-1' },
              actor: { kind: 'human', id: 'alex', via: 'web' },
              type: 'incident.status',
              assertion: { kind: 'claim' },
              payload: { status: 'investigating' },
            },
          },
        ],
      }),
    );
    fixture.detectChanges();

    expect(getSpy).toHaveBeenCalledWith(requestContext(), 'INC-1', undefined);
    expect(getSpy.mock.calls[0]?.[0]).not.toHaveProperty('role');
    expect(fixture.nativeElement.innerHTML).toContain(
      'Status is investigating.',
    );
    expect(fixture.nativeElement.innerHTML).toContain('evt-status');
    expect(fixture.nativeElement.innerHTML).toContain('coordinator');
    expect(fixture.nativeElement.innerHTML).toContain('do not grant access');
    expect(fixture.nativeElement.innerHTML).toContain('Resolution Record');
    const recordUrl = (
      fixture.componentInstance as unknown as { recordUrl(): string }
    ).recordUrl();
    expect(recordUrl).toContain('/incidents/ops/INC-1/record');
    expect(recordUrl).toContain('agent=url-agent:8989');
    expect(recordUrl).toContain('project=billing');
    const recordCommands = (
      fixture.componentInstance as unknown as {
        recordCommands(): readonly string[];
      }
    ).recordCommands();
    expect(recordCommands).toEqual(['/incidents', 'ops', 'INC-1', 'record']);
    expect(recordCommands.join('/')).not.toContain('?');
  });
});
