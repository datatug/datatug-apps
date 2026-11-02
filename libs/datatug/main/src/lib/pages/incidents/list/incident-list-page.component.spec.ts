import { ProjectLifecycleService } from '../../../project/lifecycle/project-lifecycle.service';
import { ProjectQueryApiService } from '../../../services/project/project-query-api.service';
import { CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
  Router,
  RouterLink,
} from '@angular/router';
import {
  AgentContextService,
  InvestigationContextService,
  type ContextScope,
} from '@sneat/datatug-semantic';
import { BehaviorSubject, defer, of, Subject, throwError } from 'rxjs';
import { SneatAuthStateService } from '@sneat/auth-core';
import type { Mock } from 'vitest';
import { IncidentListPageComponent } from './incident-list-page.component';
import { DatatugNavContextService } from '../../../services/nav/datatug-nav-context.service';
import { IncidentClientService } from '../../../incidents/incident-client.service';
import {
  IncidentApiResult,
  IncidentRequestContext,
  IncidentSummary,
} from '../../../incidents/models';

const incident = (
  storeId: string,
  incidentId: string,
  title: string,
): IncidentSummary => ({
  ref: { storeId, incidentId },
  uid: `uid-${incidentId}`,
  title,
  status: 'open',
  canonicalContext: { facts: [] },
  lastSeq: 1,
});

const context = (
  agentStoreId = 'localhost:8989',
  storeId = 'billing',
): IncidentRequestContext => ({
  agentStoreId,
  scope: {
    storeId,
    project: 'billing',
    environment: 'prod',
    securityContextId: 'ctx-1',
  },
});

describe('IncidentListPageComponent', () => {
  const manage = vi.fn().mockResolvedValue(undefined);
  let fixture: ComponentFixture<IncidentListPageComponent>;
  let storeId$: BehaviorSubject<string | undefined>;
  let project$: BehaviorSubject<
    { ref: { storeId: string; projectId: string } } | undefined
  >;
  let environment$: BehaviorSubject<{ id: string } | undefined>;
  let queryParamMap$: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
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
  let listResult$: Subject<IncidentApiResult<IncidentSummary[]>>;
  let listSpy: ReturnType<typeof vi.fn>;

  const render = async (
    query: Record<string, string> = {},
    currentUrl = '/incidents',
  ) => {
    storeId$ = new BehaviorSubject<string | undefined>(undefined);
    project$ = new BehaviorSubject<
      { ref: { storeId: string; projectId: string } } | undefined
    >(undefined);
    environment$ = new BehaviorSubject<{ id: string } | undefined>(undefined);
    queryParamMap$ = new BehaviorSubject(convertToParamMap(query));
    securityContextId = signal<string | undefined>('ctx-1');
    refreshAgentContextSpy = vi.fn(() => of({ securityContextId: 'ctx-1' }));
    setInvestigationScopeSpy = vi.fn();
    clearInvestigationContextSpy = vi.fn();
    isCurrentInvestigationScopeSpy = vi.fn(() => true);
    listResult$ = new Subject<IncidentApiResult<IncidentSummary[]>>();
    listSpy = vi.fn().mockReturnValue(listResult$);

    await TestBed.configureTestingModule({
      imports: [IncidentListPageComponent],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: queryParamMap$,
            snapshot: { queryParamMap: queryParamMap$.value },
          },
        },
        {
          provide: DatatugNavContextService,
          useValue: {
            currentStoreId: storeId$,
            currentProject: project$,
            currentEnv: environment$,
          },
        },
        {
          provide: AgentContextService,
          useValue: {
            securityContextId: signal('default-agent-context'),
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
        { provide: IncidentClientService, useValue: { list: listSpy } },
        {
          provide: SneatAuthStateService,
          useValue: { authState: of({ status: 'notAuthenticated' }) },
        },
      ],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
    }).compileComponents();

    vi.spyOn(TestBed.inject(Router), 'url', 'get').mockReturnValue(currentUrl);
    fixture = TestBed.createComponent(IncidentListPageComponent);
    fixture.detectChanges();
  };

  const selectScope = (
    agentStoreId = 'localhost:8989',
    projectId = 'billing',
    environment = 'prod',
  ): void => {
    storeId$.next(agentStoreId);
    project$.next({ ref: { storeId: agentStoreId, projectId } });
    environment$.next({ id: environment });
    fixture.detectChanges();
  };

  beforeEach(async () => {
    await render();
  });

  it('opens only the exact URL-qualified saved row without row navigation or ownership inference', async () => {
    fixture.destroy();
    TestBed.resetTestingModule();
    manage.mockClear();
    const query = {
      agent: 'localhost:8989',
      storeId: 'ops',
      project: 'billing',
      environment: 'prod',
    };
    await render(
      query,
      '/store/localhost:8989/project/billing/incidents?agent=localhost:8989&storeId=ops&project=billing&environment=prod',
    );
    const saved = incident('ops', 'INC-1', 'Separate repository Incident');
    // The Subject emits after first render; zoneless state must repaint itself.
    listResult$.next({ kind: 'ok', data: [saved] });
    await fixture.whenStable();
    const button = fixture.nativeElement.querySelector(
      'ion-button[title="Manage Incident"]',
    ) as HTMLElement;
    expect(button).toBeTruthy();
    expect(
      button.shadowRoot?.querySelector('button')?.getAttribute('aria-label'),
    ).toBe('Manage Incident');
    expect(button.closest('a')).toBeNull();
    const navigation = vi.spyOn(TestBed.inject(Router), 'navigateByUrl');
    button.click();
    await fixture.whenStable();
    expect(navigation).not.toHaveBeenCalled();
    expect(manage).toHaveBeenCalledWith(
      { storeId: 'localhost:8989', projectId: 'billing' },
      { kind: 'incident', id: 'ops/INC-1' },
      saved.title,
      expect.objectContaining({
        environment: 'prod',
        unavailableReason: expect.stringContaining(
          'DataTug cannot verify ownership in the selected project',
        ),
        scopeCurrent: expect.any(Function),
      }),
    );
    const options = manage.mock.calls.at(-1)?.[3];
    expect(options?.unavailableReason).toContain(
      'Archive, Delete and Restore are unavailable',
    );
    const current = options?.scopeCurrent;
    expect(current()).toBe(true);
    securityContextId.set('ctx-new');
    expect(current()).toBe(false);
  });
  it('keeps a pending native Manage admission across an equivalent navigation summary', async () => {
    fixture.destroy();
    TestBed.resetTestingModule();
    manage.mockClear();
    const query = {
      agent: 'localhost:8989',
      storeId: 'ops',
      project: 'billing',
      environment: 'prod',
    };
    await render(
      query,
      '/store/localhost:8989/project/billing/incidents?agent=localhost:8989&storeId=ops&project=billing&environment=prod',
    );
    const saved = incident('ops', 'INC-1', 'Stable owned Incident');
    listResult$.next({ kind: 'ok', data: [saved] });
    await fixture.whenStable();
    const catalog = {
      revision: 'r1',
      complete: false,
      archiveSupported: true,
      items: [
        {
          ref: { kind: 'incident' as const, id: 'ops/INC-1' },
          archived: false,
        },
      ],
    };
    const active = new Subject<typeof catalog>(),
      archived = new Subject<typeof catalog>();
    const api = TestBed.inject(ProjectQueryApiService);
    const readCatalog = vi
      .spyOn(api, 'lifecycleCatalog')
      .mockImplementation((_ref, includeArchived) =>
        includeArchived ? archived : active,
      );
    const button = fixture.nativeElement.querySelector(
      'ion-button[title="Manage Incident"]',
    ) as HTMLElement;
    expect(button).toBeTruthy();
    button.click();
    await vi.waitFor(() => expect(readCatalog).toHaveBeenCalledTimes(2));
    // Registry/menu refresh changes the navigation container, not the complete URL-owned request scope.
    project$.next({ ref: { storeId: 'localhost:8989', projectId: 'billing' } });
    await fixture.whenStable();
    active.next(catalog);
    active.complete();
    archived.next({ ...catalog, items: [] });
    archived.complete();
    await fixture.whenStable();
    expect(listSpy).toHaveBeenCalledTimes(1);
    expect(
      fixture.nativeElement.querySelector(
        'ion-button[title="Manage Incident"]',
      ),
    ).toBe(button);
    await vi.waitFor(() =>
      expect(manage).toHaveBeenCalledWith(
        { storeId: 'localhost:8989', projectId: 'billing' },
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

  it.each(['agent', 'storeId', 'project', 'environment', 'security'] as const)(
    'still rejects pending native Manage after a real %s scope change',
    async (changed) => {
      fixture.destroy();
      TestBed.resetTestingModule();
      manage.mockClear();
      const query = {
        agent: 'localhost:8989',
        storeId: 'ops',
        project: 'billing',
        environment: 'prod',
      };
      await render(
        query,
        '/store/localhost:8989/project/billing/incidents?agent=localhost:8989&storeId=ops&project=billing&environment=prod',
      );
      const saved = incident('ops', 'INC-1', 'Held original Incident');
      listResult$.next({ kind: 'ok', data: [saved] });
      await fixture.whenStable();
      const catalog = {
        revision: 'r1',
        complete: false,
        archiveSupported: true,
        items: [
          {
            ref: { kind: 'incident' as const, id: 'ops/INC-1' },
            archived: false,
          },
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
      if (changed === 'security') securityContextId.set('ctx-next');
      else
        queryParamMap$.next(
          convertToParamMap({ ...query, [changed]: 'different' }),
        );
      await fixture.whenStable();
      active.next(catalog);
      active.complete();
      archived.next({ ...catalog, items: [] });
      archived.complete();
      await fixture.whenStable();
      expect(listSpy).toHaveBeenCalledTimes(2);
      expect(manage).not.toHaveBeenCalled();
    },
  );

  it('never inherits project management on the global Incident list from ambient scope', async () => {
    manage.mockClear();
    selectScope();
    listResult$.next({
      kind: 'ok',
      data: [incident('billing', 'INC-1', 'Ambient record')],
    });
    await fixture.whenStable();
    expect(
      fixture.nativeElement.querySelector(
        'ion-button[title="Manage Incident"]',
      ),
    ).toBeNull();
    await (
      fixture.componentInstance as unknown as {
        manageIncident(item: IncidentSummary): Promise<void>;
      }
    ).manageIncident(incident('billing', 'INC-1', 'Ambient record'));
    expect(manage).not.toHaveBeenCalled();
  });
  it('shows the investigation welcome with setup guidance', () => {
    expect(fixture.nativeElement.innerHTML).toContain('Follow the evidence.');
  });

  it('only offers test creation after a successful empty response', () => {
    selectScope();
    expect(
      fixture.nativeElement.querySelector('sneat-datatug-incident-empty-state'),
    ).toBeNull();
    listResult$.next({
      kind: 'error',
      code: 'NOT_AVAILABLE',
      message: 'Agent unavailable',
    });
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector('sneat-datatug-incident-empty-state'),
    ).toBeNull();
  });

  it('shows the hero for an empty response and keeps a populated list compact', async () => {
    selectScope();
    listResult$.next({ kind: 'ok', data: [] });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Try a test incident');
    listResult$.next({
      kind: 'ok',
      data: [incident('billing', 'INC-1', 'An existing report')],
    });
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector('sneat-datatug-incident-empty-state'),
    ).toBeNull();
    await fixture.whenStable();
    expect(fixture.nativeElement.innerHTML).toContain('Report an incident');
  });

  it('keeps both empty-list actions and the populated action in the explicit API branch and Incident scope', async () => {
    TestBed.resetTestingModule();
    const scope = {
      agent: 'agent-b:8989',
      storeId: 'team-incident-store',
      project: 'fulfilment',
      environment: 'staging',
    };
    const qualifiers = {
      projectApi: 'local',
      branch: 'feature/incident-scope',
    };
    const path = '/store/agent-b:8989/project/fulfilment/incidents';
    await render(
      { ...scope, ...qualifiers },
      path + '?' + new URLSearchParams(qualifiers),
    );
    listResult$.next({ kind: 'ok', data: [] });
    await fixture.whenStable();
    expect(listSpy).toHaveBeenCalledWith({
      agentStoreId: scope.agent,
      scope: {
        storeId: scope.storeId,
        project: scope.project,
        environment: scope.environment,
        securityContextId: 'ctx-1',
      },
    });
    const emptyLinks = fixture.debugElement
      .queryAll(By.directive(RouterLink))
      .map((element) => element.injector.get(RouterLink).urlTree)
      .filter((tree) => tree?.toString().startsWith(path + '/new'));
    expect(emptyLinks).toHaveLength(2);
    expect(emptyLinks.map((tree) => tree?.queryParams)).toEqual([
      { ...qualifiers, ...scope, draft: 'test' },
      { ...qualifiers, ...scope },
    ]);
    listResult$.next({
      kind: 'ok',
      data: [incident(scope.storeId, 'INC-returned', 'Existing')],
    });
    await fixture.whenStable();
    const create = fixture.debugElement
      .queryAll(By.directive(RouterLink))
      .map((element) => element.injector.get(RouterLink).urlTree)
      .find((tree) => tree?.toString().startsWith(path + '/new'));
    expect(create?.queryParams).toEqual({ ...qualifiers, ...scope });
  });

  it('shows an "open a project" guidance state without a complete scope', () => {
    fixture.detectChanges();

    expect(fixture.nativeElement.innerHTML).toContain(
      'Create a private project',
    );
    expect(listSpy).not.toHaveBeenCalled();
  });

  it.each<[Record<string, string>, string]>([
    [{ agent: 'agent-b:8989' }, 'agent B'],
    [{ project: 'other-project' }, 'an explicit project'],
  ])(
    'fails closed without a request when the URL has only %s',
    async (query) => {
      TestBed.resetTestingModule();
      await render(query);
      selectScope('agent-a:8989');

      expect(listSpy).not.toHaveBeenCalled();
      expect(fixture.nativeElement.innerHTML).toContain('Open a project');
    },
  );

  it('uses a complete explicit URL scope without ambient mixing', async () => {
    TestBed.resetTestingModule();
    await render({
      agent: 'agent-b:8989',
      storeId: 'ops',
      project: 'operations',
      environment: 'staging',
    });
    selectScope('agent-a:8989');

    expect(listSpy).toHaveBeenCalledWith({
      agentStoreId: 'agent-b:8989',
      scope: {
        storeId: 'ops',
        project: 'operations',
        environment: 'staging',
        securityContextId: 'ctx-1',
      },
    });
  });

  it('calls the client and renders incidents once the full scope is available', () => {
    selectScope();

    expect(listSpy).toHaveBeenCalledWith(context());

    listResult$.next({
      kind: 'ok',
      data: [incident('billing', 'INC-1', 'Checkout errors spike')],
    });
    fixture.detectChanges();

    expect(fixture.nativeElement.innerHTML).toContain('Checkout errors spike');
  });

  it('reactivates its complete scope when Ionic presents the cached list again', () => {
    selectScope('agent-a:8989');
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
        securityContextId: 'ctx-1',
      },
      '//agent-a:8989/datatug',
    );
  });

  it('recovers once from STALE_CONTEXT using the same explicit agent', () => {
    listSpy
      .mockReturnValueOnce(
        of({
          kind: 'error',
          code: 'STALE_CONTEXT',
          message: 'Refresh agent info and retry.',
        } as const),
      )
      .mockReturnValueOnce(
        of({
          kind: 'ok',
          data: [incident('billing', 'INC-1', 'Recovered incident')],
        } as const),
      );
    refreshAgentContextSpy.mockImplementation(() =>
      defer(() => {
        securityContextId.set('ctx-2');
        return of({ securityContextId: 'ctx-2' });
      }),
    );

    selectScope('agent-b:8989');
    fixture.detectChanges();

    expect(clearInvestigationContextSpy).toHaveBeenCalledTimes(1);
    expect(refreshAgentContextSpy).toHaveBeenCalledTimes(1);
    expect(listSpy).toHaveBeenNthCalledWith(
      1,
      context('agent-b:8989', 'billing'),
    );
    expect(listSpy).toHaveBeenNthCalledWith(2, {
      ...context('agent-b:8989', 'billing'),
      scope: {
        ...context('agent-b:8989', 'billing').scope,
        securityContextId: 'ctx-2',
      },
    });
    expect(fixture.nativeElement.innerHTML).toContain('Recovered incident');
  });

  it('ignores a stale response after the active scope changes', () => {
    const nextScopeResult$ = new Subject<
      IncidentApiResult<IncidentSummary[]>
    >();
    listSpy
      .mockReturnValueOnce(listResult$)
      .mockReturnValueOnce(nextScopeResult$);

    selectScope('first-agent');
    selectScope('second-agent');

    nextScopeResult$.next({
      kind: 'ok',
      data: [incident('billing', 'INC-2', 'Current scope incident')],
    });
    fixture.detectChanges();
    expect(fixture.nativeElement.innerHTML).toContain('Current scope incident');

    listResult$.next({
      kind: 'ok',
      data: [incident('billing', 'INC-1', 'Stale scope incident')],
    });
    fixture.detectChanges();

    expect(fixture.nativeElement.innerHTML).toContain('Current scope incident');
    expect(fixture.nativeElement.innerHTML).not.toContain(
      'Stale scope incident',
    );
  });

  it('does not clear, reactivate, refresh, or retry page A after page B owns the investigation scope', () => {
    selectScope('agent-a:8989');
    setInvestigationScopeSpy(
      {
        project: 'other-project',
        environment: 'staging',
        securityContextId: 'ctx-b',
      },
      '//agent-b:8989/datatug',
    );
    isCurrentInvestigationScopeSpy.mockReturnValue(false);

    listResult$.next({
      kind: 'error',
      code: 'STALE_CONTEXT',
      message: 'Old page scope is stale.',
    });

    expect(clearInvestigationContextSpy).not.toHaveBeenCalled();
    expect(refreshAgentContextSpy).not.toHaveBeenCalled();
    expect(listSpy).toHaveBeenCalledTimes(1);
    expect(setInvestigationScopeSpy).toHaveBeenCalledTimes(2);
    expect(setInvestigationScopeSpy).toHaveBeenLastCalledWith(
      {
        project: 'other-project',
        environment: 'staging',
        securityContextId: 'ctx-b',
      },
      '//agent-b:8989/datatug',
    );
  });

  it('does not reactivate or retry page A when page B becomes current during refresh', () => {
    const refreshResult$ = new Subject<{ securityContextId: string }>();
    refreshAgentContextSpy.mockReturnValue(refreshResult$);
    selectScope('agent-a:8989');

    listResult$.next({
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
    securityContextId.set('ctx-2');
    refreshResult$.next({ securityContextId: 'ctx-2' });
    fixture.detectChanges();

    expect(listSpy).toHaveBeenCalledTimes(1);
    expect(setInvestigationScopeSpy).toHaveBeenCalledTimes(2);
  });

  it('shows the explicit unavailable state when an old server lacks the route', () => {
    selectScope();

    listResult$.next({
      kind: 'unavailable',
      message: 'The incident store is not available on this server yet.',
    });
    fixture.detectChanges();

    expect(fixture.nativeElement.innerHTML).toContain(
      'The incident store is not available on this server yet.',
    );
    expect(
      fixture.nativeElement.querySelector('ion-note')?.getAttribute('role'),
    ).toBe('alert');
  });

  it('shows an empty state when the store has no incidents', () => {
    selectScope();

    listResult$.next({ kind: 'ok', data: [] });
    fixture.detectChanges();

    expect(fixture.nativeElement.innerHTML).toContain('Try a test incident');
  });

  it('builds a route-store-authoritative detail link', () => {
    selectScope();

    interface Internals {
      incidentLink(incident: IncidentSummary): readonly string[];
      scopeQueryParams(): Readonly<Record<string, string>> | undefined;
    }
    const peek = fixture.componentInstance as unknown as Internals;
    expect(peek.incidentLink(incident('ops', 'INC-1', 't'))).toEqual([
      '/incidents',
      'ops',
      'INC-1',
    ]);
    expect(peek.scopeQueryParams()).toEqual({
      agent: 'localhost:8989',
      storeId: 'billing',
      project: 'billing',
      environment: 'prod',
    });
  });

  it('keeps create and detail links inside the actual agent project route', async () => {
    TestBed.resetTestingModule();
    await render({}, '/store/localhost:8989/project/billing/incidents');
    selectScope();

    interface Internals {
      newIncidentLink(): readonly string[];
      incidentLink(incident: IncidentSummary): readonly string[];
    }
    const peek = fixture.componentInstance as unknown as Internals;
    expect(peek.newIncidentLink()).toEqual([
      '/store/localhost:8989/project/billing/incidents/new',
    ]);
    expect(peek.incidentLink(incident('ops', 'INC-1', 't'))).toEqual([
      '/store/localhost:8989/project/billing/incidents/ops/INC-1',
    ]);
  });
});
