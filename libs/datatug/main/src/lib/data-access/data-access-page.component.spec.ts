import { TestBed } from '@angular/core/testing';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
  Router,
} from '@angular/router';
import { SneatAuthStateService } from '@sneat/auth-core';
import {
  BehaviorSubject,
  firstValueFrom,
  of,
  ReplaySubject,
  Subject,
} from 'rxjs';
import { DatatugApiService } from '../services/base/datatug-api.service';
import { ProjectQueryApiService } from '../services/project/project-query-api.service';
import { DataAccessApiService } from './data-access-api.service';
import { DataAccessPageComponent } from './data-access-page.component';
import {
  accessGrantFixture,
  accessObjectScopeFixture,
  accessProtectionFixture,
} from './data-access.spec-helper';
import { accessScopeKey } from './data-access-scope';
import { AccessRequest } from './data-access.models';

describe('Data access page', () => {
  const params = new BehaviorSubject(
    convertToParamMap({
      spaceId: 'space1',
      storeId: 'firestore',
      projectId: 'project1',
    }),
  );
  const query = new BehaviorSubject(
    convertToParamMap({ connectionId: 'source1' }),
  );
  const auth = new BehaviorSubject({
    status: 'authenticated',
    user: { uid: 'sam' },
  });
  let catalog: Subject<{ connections: { id: string; name: string }[] }>;
  let api: {
    protection: ReturnType<typeof vi.fn>;
    requests: ReturnType<typeof vi.fn>;
    request: ReturnType<typeof vi.fn>;
    decide: ReturnType<typeof vi.fn>;
    configure: ReturnType<typeof vi.fn>;
  };
  let route: {
    pathFromRoot: unknown[];
    paramMap: typeof params;
    queryParamMap: typeof query;
    snapshot: {
      queryParamMap: ReturnType<typeof convertToParamMap>;
      data: Record<string, boolean>;
    };
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  beforeEach(() => {
    params.next(
      convertToParamMap({
        spaceId: 'space1',
        storeId: 'firestore',
        projectId: 'project1',
      }),
    );
    query.next(convertToParamMap({ connectionId: 'source1' }));
    auth.next({ status: 'authenticated', user: { uid: 'sam' } });
    catalog = new Subject();
    api = {
      protection: vi.fn(async () => accessProtectionFixture()),
      requests: vi.fn(async () => ({
        grants: [accessGrantFixture()],
        serverTime: '2026-10-30T14:00:00Z',
      })),
      request: vi.fn(async () => accessGrantFixture()),
      decide: vi.fn(async () => accessGrantFixture()),
      configure: vi.fn(async () => accessProtectionFixture()),
    };
    route = {
      pathFromRoot: [{ paramMap: params }],
      paramMap: params,
      queryParamMap: query,
      snapshot: { queryParamMap: query.value, data: {} },
    };
    TestBed.configureTestingModule({
      imports: [DataAccessPageComponent],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: route },
        { provide: SneatAuthStateService, useValue: { authState: auth } },
        { provide: DataAccessApiService, useValue: api },
        {
          provide: ProjectQueryApiService,
          useValue: { connectionCatalog: () => catalog },
        },
      ],
    });
  });

  it('loads the current injected route when its outlet proxy is absent from the parent chain', async () => {
    route.pathFromRoot = [
      { paramMap: new BehaviorSubject(convertToParamMap({})) },
    ];
    const fixture = TestBed.createComponent(DataAccessPageComponent);
    fixture.detectChanges();
    catalog.next({ connections: [{ id: 'source1', name: 'Sample source' }] });
    catalog.complete();
    await fixture.whenStable();
    expect(api.protection).toHaveBeenCalledWith(
      { spaceID: 'space1', projectId: 'project1' },
      'source1',
      expect.any(AbortSignal),
    );
    expect(fixture.nativeElement.textContent).not.toContain(
      'Open data access from a Space project.',
    );
  });

  it('renders a delayed exact policy without enabling the legacy settings form', async () => {
    const response = new Subject<ReturnType<typeof accessProtectionFixture>>();
    api.protection.mockImplementation(() => firstValueFrom(response));
    const fixture = TestBed.createComponent(DataAccessPageComponent);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Loading…');
    catalog.next({ connections: [{ id: 'source1', name: 'Sample source' }] });
    catalog.complete();
    await Promise.resolve();
    expect(api.protection).toHaveBeenCalledOnce();
    const settings = accessProtectionFixture();
    response.next({
      ...settings,
      canConfigure: true,
      protection: { ...settings.protection, readPosture: 'exact-v1' },
    });
    response.complete();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain(
      'Read access is limited to specific tables.',
    );
    expect(fixture.nativeElement.textContent).not.toContain('Loading…');
    expect(fixture.nativeElement.textContent).not.toContain(
      'Save access settings',
    );
    expect(
      fixture.nativeElement.querySelector('ion-select[label="Reading policy"]'),
    ).toBeNull();
    expect(fixture.componentInstance['configuration'].disabled).toBe(true);
    expect(
      fixture.componentInstance['protection']()?.protection.readPosture,
    ).toBe('exact-v1');
    expect(api.requests).toHaveBeenCalledOnce();
    expect(api.configure).not.toHaveBeenCalled();
  });

  it('refuses a programmatic legacy save for an exact policy before HTTP', async () => {
    const settings = accessProtectionFixture();
    const transport = {
      get: vi.fn((endpoint: string) =>
        of(
          endpoint === 'datatug/access/protection'
            ? {
                ...settings,
                canConfigure: true,
                protection: { ...settings.protection, readPosture: 'exact-v1' },
              }
            : { grants: [], serverTime: settings.serverTime },
        ),
      ),
      post: vi.fn(),
    };
    TestBed.overrideProvider(DatatugApiService, { useValue: transport });
    TestBed.overrideProvider(DataAccessApiService, {
      useFactory: () => new DataAccessApiService(),
    });
    const fixture = TestBed.createComponent(DataAccessPageComponent);
    fixture.detectChanges();
    catalog.next({ connections: [{ id: 'source1', name: 'Sample source' }] });
    catalog.complete();
    await fixture.whenStable();
    const page = fixture.componentInstance;
    expect(page['protection']()?.protection.readPosture).toBe('exact-v1');
    expect(page['configuration'].disabled).toBe(true);
    // Neither re-enabling controls nor a legacy value may bypass current policy.
    page['configuration'].enable();
    for (const readPosture of ['all', 'none'] as const) {
      page['configuration'].setValue({
        readPosture,
        maxReadSeconds: 300,
        roles: [],
      });
      await page['configure']();
    }
    expect(transport.post).not.toHaveBeenCalled();
  });

  it.each(['all', 'none'] as const)(
    'keeps the legacy %s settings controls available to an owner',
    async (readPosture) => {
      const settings = accessProtectionFixture();
      api.protection.mockResolvedValue({
        ...settings,
        canConfigure: true,
        protection: { ...settings.protection, readPosture },
      });
      const fixture = TestBed.createComponent(DataAccessPageComponent);
      fixture.detectChanges();
      catalog.next({ connections: [{ id: 'source1', name: 'Sample source' }] });
      catalog.complete();
      await fixture.whenStable();
      expect(fixture.nativeElement.textContent).toContain(
        'Save access settings',
      );
      expect(
        fixture.nativeElement.querySelector(
          'ion-select[label="Reading policy"]',
        ),
      ).not.toBeNull();
      expect(fixture.componentInstance['configuration'].enabled).toBe(true);
      expect(
        fixture.componentInstance['configuration'].controls.readPosture.value,
      ).toBe(readPosture);
    },
  );

  it('re-fetches a cold detail address and repaints an asynchronous response without manual detection', async () => {
    params.next(
      convertToParamMap({
        spaceId: 'space1',
        storeId: 'firestore',
        projectId: 'project1',
        accessGrantId: 'request1',
      }),
    );
    const fixture = TestBed.createComponent(DataAccessPageComponent);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Loading…');
    catalog.next({ connections: [{ id: 'source1', name: 'Sample source' }] });
    catalog.complete();
    await fixture.whenStable();
    expect(
      fixture.nativeElement.querySelector(
        '[data-testid="access-request-state"]',
      ).textContent,
    ).toContain('requested');
    expect(fixture.nativeElement.textContent).toContain(
      'Investigate a sample record',
    );
    expect(api.requests.mock.calls[0].slice(0, 3)).toEqual([
      { spaceID: 'space1', projectId: 'project1' },
      'source1',
      'protection1',
    ]);
  });

  it('does not paint another identity’s late response', async () => {
    let complete: (
      value: ReturnType<typeof accessProtectionFixture>,
    ) => void = () => undefined;
    api.protection.mockImplementation(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    const fixture = TestBed.createComponent(DataAccessPageComponent);
    fixture.detectChanges();
    catalog.next({ connections: [{ id: 'source1', name: 'Sample source' }] });
    catalog.complete();
    await Promise.resolve();
    auth.next({ status: 'unauthenticated', user: { uid: '' } });
    complete(accessProtectionFixture());
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain(
      'Sign in to request or review',
    );
    expect(fixture.nativeElement.textContent).not.toContain(
      'Investigate a sample record',
    );
    expect(api.requests).not.toHaveBeenCalled();
  });

  async function automaticDetail() {
    const polls: { run: () => void; delay: number }[] = [];
    const schedule = globalThis.setTimeout.bind(globalThis);
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(
      (handler, timeout, ...args) => {
        if (timeout === 5000 || timeout === 1000) {
          polls.push({
            run: () => {
              if (typeof handler === 'function') handler(...args);
            },
            delay: timeout,
          });
          return 0 as unknown as ReturnType<typeof setTimeout>;
        }
        return schedule(handler, timeout, ...args);
      },
    );
    params.next(
      convertToParamMap({
        spaceId: 'space1',
        storeId: 'firestore',
        projectId: 'project1',
        accessGrantId: 'request1',
      }),
    );
    const fixture = TestBed.createComponent(DataAccessPageComponent);
    fixture.detectChanges();
    catalog.next({ connections: [{ id: 'source1', name: 'Sample source' }] });
    catalog.complete();
    await fixture.whenStable();
    return { fixture, polls };
  }

  it.each(['approved', 'refused'] as const)(
    'automatically paints a server %s decision without resetting the note',
    async (effectiveState) => {
      const { fixture, polls } = await automaticDetail();
      fixture.componentInstance['note'].setValue('Keep this draft');
      api.requests.mockResolvedValue({
        grants: [{ ...accessGrantFixture(), effectiveState }],
        serverTime: '2026-10-30T14:00:05Z',
      });
      expect(polls).toHaveLength(1);
      polls[0].run();
      await fixture.whenStable();
      expect(
        fixture.nativeElement.querySelector(
          '[data-testid="access-request-state"]',
        ).textContent,
      ).toContain(effectiveState);
      expect(fixture.componentInstance['note'].value).toBe('Keep this draft');
      expect(api.protection).toHaveBeenCalledTimes(1);
      expect(polls).toHaveLength(effectiveState === 'approved' ? 2 : 1);
    },
  );

  it('checks the original deadline with the server instead of locally declaring expiry', async () => {
    vi.spyOn(performance, 'now').mockReturnValue(0);
    const grant = accessGrantFixture();
    const approved = {
      ...grant,
      grant: {
        ...grant.grant,
        state: 'approved' as const,
        expiresAt: '2026-10-30T14:00:01Z',
      },
      effectiveState: 'approved' as const,
      canRevoke: true,
    };
    api.requests.mockResolvedValueOnce({
      grants: [approved],
      serverTime: '2026-10-30T14:00:00Z',
    });
    const { fixture, polls } = await automaticDetail();
    expect(polls[0].delay).toBe(1000);
    let finish: (value: unknown) => void = () => undefined;
    api.requests.mockImplementation(
      () => new Promise((resolve) => (finish = resolve)),
    );
    polls[0].run();
    expect(api.requests).toHaveBeenCalledTimes(2);
    expect(fixture.componentInstance['selected']()?.effectiveState).toBe(
      'approved',
    );
    expect(polls).toHaveLength(1);
    finish({
      grants: [{ ...approved, effectiveState: 'expired', canRevoke: false }],
      serverTime: '2026-10-30T14:00:01Z',
    });
    await fixture.whenStable();
    expect(
      fixture.nativeElement.querySelector(
        '[data-testid="access-request-state"]',
      ).textContent,
    ).toContain('expired');
    expect(fixture.componentInstance['selected']()?.grant.expiresAt).toBe(
      approved.grant.expiresAt,
    );
    expect(polls).toHaveLength(1);
  });

  it.each(['identity', 'route', 'reload', 'destroy'] as const)(
    'cancels a background read immediately on %s change and ignores its late response',
    async (change) => {
      const { fixture, polls } = await automaticDetail();
      let finish: (value: unknown) => void = () => undefined;
      api.requests.mockImplementation(
        () => new Promise((resolve) => (finish = resolve)),
      );
      polls[0].run();
      const signal = api.requests.mock.calls[1][3] as AbortSignal;
      if (change === 'identity')
        auth.next({ status: 'unauthenticated', user: { uid: '' } });
      else if (change === 'route')
        query.next(convertToParamMap({ connectionId: 'source2' }));
      else if (change === 'reload') fixture.componentInstance['reload']();
      else fixture.destroy();
      expect(signal.aborted).toBe(true);
      finish({
        grants: [{ ...accessGrantFixture(), effectiveState: 'approved' }],
        serverTime: '2026-10-30T14:00:05Z',
      });
      await fixture.whenStable();
      expect(fixture.componentInstance['selected']()?.effectiveState).not.toBe(
        'approved',
      );
      const calls = api.requests.mock.calls.length;
      polls[0].run();
      expect(api.requests).toHaveBeenCalledTimes(calls);
    },
  );

  it('does not replace the selected grant with a background response during a decision', async () => {
    api.requests.mockResolvedValue({
      grants: [{ ...accessGrantFixture(), canApprove: true }],
      serverTime: '2026-10-30T14:00:00Z',
    });
    const { fixture, polls } = await automaticDetail();
    let finishRead: (value: unknown) => void = () => undefined;
    let finishDecision: (value: unknown) => void = () => undefined;
    api.requests.mockImplementation(
      () => new Promise((resolve) => (finishRead = resolve)),
    );
    api.decide.mockImplementation(
      () => new Promise((resolve) => (finishDecision = resolve)),
    );
    polls[0].run();
    const decision = fixture.componentInstance['decide']('approve');
    expect(fixture.componentInstance['busy']()).toBe(true);
    finishRead({
      grants: [{ ...accessGrantFixture(), effectiveState: 'refused' }],
      serverTime: '2026-10-30T14:00:05Z',
    });
    await Promise.resolve();
    expect(fixture.componentInstance['selected']()?.effectiveState).toBe(
      'requested',
    );
    finishDecision(accessGrantFixture());
    await decision;
    await fixture.whenStable();
    expect(api.decide).toHaveBeenCalledTimes(1);
  });

  it('removes stale decision capabilities after a failed background check', async () => {
    const { fixture, polls } = await automaticDetail();
    api.requests.mockRejectedValue({ status: 503 });
    polls[0].run();
    await fixture.whenStable();
    expect(fixture.componentInstance['selected']()).toBeUndefined();
    expect(
      fixture.nativeElement.querySelector('[role="alert"]').textContent,
    ).toContain('Access requests are unavailable');
    expect(polls).toHaveLength(1);
    await fixture.componentInstance['decide']('approve');
    expect(api.decide).not.toHaveBeenCalled();
  });

  it('submits a source-bound read request and replaces the form with its real returned detail address', async () => {
    route.snapshot.data = { newAccessRequest: true };
    const router = TestBed.inject(Router);
    const navigation = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(DataAccessPageComponent);
    fixture.detectChanges();
    catalog.next({ connections: [{ id: 'source1', name: 'Sample source' }] });
    catalog.complete();
    await fixture.whenStable();
    fixture.componentInstance['form'].controls.reason.setValue(
      'Review the sample',
    );
    await fixture.componentInstance['submit']();
    expect(api.request.mock.calls[0][1]).toMatchObject({
      permissions: ['data.read'],
      scope: { connection: 'protection1', requires: [] },
      reason: 'Review the sample',
    });
    expect(navigation).toHaveBeenCalledWith(
      ['/space/space1/store/firestore/project/project1/access/request1'],
      {
        queryParams: { connectionId: 'source1' },
        replaceUrl: true,
      },
    );
  });

  async function ownedRequestPage(
    settings: () => ReturnType<typeof accessProtectionFixture>,
    grants: ReturnType<typeof accessGrantFixture>[] = [],
  ) {
    route.snapshot.data = { newAccessRequest: true };
    const transport = {
      get: vi.fn((endpoint: string) =>
        of(
          endpoint === 'datatug/access/protection'
            ? settings()
            : { grants, serverTime: '2026-10-30T14:00:00Z' },
        ),
      ),
      post: vi.fn((_endpoint: string, body: { request: AccessRequest }) => {
        const view = accessGrantFixture();
        return of({
          ...view,
          grant: { ...view.grant, scope: body.request.scope },
        });
      }),
    };
    TestBed.overrideProvider(DatatugApiService, { useValue: transport });
    TestBed.overrideProvider(DataAccessApiService, {
      useFactory: () => new DataAccessApiService(),
    });
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(DataAccessPageComponent);
    fixture.detectChanges();
    catalog.next({ connections: [{ id: 'source1', name: 'Sample source' }] });
    catalog.complete();
    await fixture.whenStable();
    return { fixture, transport };
  }

  function exactSettings() {
    const settings = accessProtectionFixture();
    return {
      ...settings,
      canConfigure: true,
      protection: { ...settings.protection, readPosture: 'exact-v1' as const },
    };
  }

  it('requests the selected qualified table through the real API without a connection fallback', async () => {
    const tableA = accessObjectScopeFixture();
    const tableB = {
      ...tableA,
      objects: [{ namespace: 'sales', name: 'Orders' }],
    };
    const { fixture, transport } = await ownedRequestPage(() => ({
      ...exactSettings(),
      objectScopes: [tableA, tableB],
    }));
    const page = fixture.componentInstance;
    expect(page['form'].controls.scope.value).toBe('');
    expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();
    expect(fixture.nativeElement.textContent).not.toContain(
      'Entire connection',
    );
    expect(
      fixture.nativeElement.querySelector('ion-select[label="Access scope"]'),
    ).not.toBeNull();
    page['form'].controls.scope.setValue(accessScopeKey(tableB));
    page['form'].controls.reason.setValue('Inspect the selected table');
    await page['submit']();
    expect(transport.post).toHaveBeenCalledOnce();
    expect(transport.post).toHaveBeenCalledWith(
      'datatug/access/requests',
      expect.objectContaining({
        spaceID: 'space1',
        projectId: 'project1',
        request: expect.objectContaining({
          scope: tableB,
          permissions: ['data.read'],
        }),
      }),
      { retryUnauthorizedOnce: false },
    );
    expect(transport.post.mock.calls[0][1].request.scope).not.toBe(tableB);
  });

  it.each(['connection', 'unknown', 'stale'])(
    'refuses the ineligible exact selection %s before HTTP',
    async (selection) => {
      const table = accessObjectScopeFixture();
      const stale = {
        ...table,
        objects: [{ namespace: 'old', name: 'Removed' }],
      };
      const { fixture, transport } = await ownedRequestPage(() => ({
        ...exactSettings(),
        objectScopes: [table],
      }));
      const page = fixture.componentInstance;
      page['form'].enable();
      page['form'].controls.reason.setValue('Inspect the selected table');
      page['form'].controls.scope.setValue(
        selection === 'stale' ? accessScopeKey(stale) : selection,
      );
      await page['submit']();
      expect(transport.post).not.toHaveBeenCalled();
    },
  );

  it('shows no additional tables and refuses forged selections when the exact catalog is absent', async () => {
    const { fixture, transport } = await ownedRequestPage(exactSettings);
    const page = fixture.componentInstance;
    expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();
    expect(fixture.nativeElement.textContent).toContain(
      'No additional tables are available to request.',
    );
    expect(fixture.nativeElement.textContent).not.toContain(
      'Entire connection',
    );
    expect(page['form'].controls.scope.disabled).toBe(true);
    expect(
      fixture.nativeElement.querySelector('ion-button[type="submit"]').disabled,
    ).toBe(true);
    page['form'].enable();
    page['form'].controls.reason.setValue('Inspect the selected table');
    for (const selection of [
      'connection',
      'unknown',
      accessScopeKey(accessObjectScopeFixture()),
    ]) {
      page['form'].controls.scope.setValue(selection);
      await page['submit']();
    }
    expect(transport.post).not.toHaveBeenCalled();
  });

  it('preserves the chosen table across all, exact and none Refresh responses', async () => {
    const table = accessObjectScopeFixture();
    let settings: ReturnType<typeof accessProtectionFixture> = {
      ...accessProtectionFixture(),
      canConfigure: true,
      objectScopes: [table],
      protection: {
        ...accessProtectionFixture().protection,
        readPosture: 'all',
      },
    };
    const { fixture, transport } = await ownedRequestPage(() => settings);
    const page = fixture.componentInstance;
    expect(page['configuration'].enabled).toBe(true);
    expect(page['form'].controls.scope.value).toBe('connection');
    expect(fixture.nativeElement.textContent).toContain('Entire connection');
    page['form'].controls.scope.setValue(accessScopeKey(table));
    page['form'].controls.reason.setValue('Inspect this table');
    settings = { ...exactSettings(), objectScopes: [table] };
    catalog = new ReplaySubject(1);
    page['reload']();
    await Promise.resolve();
    catalog.next({ connections: [{ id: 'source1', name: 'Sample source' }] });
    catalog.complete();
    await fixture.whenStable();
    expect(page['configuration'].disabled).toBe(true);
    expect(page['form'].controls.scope.value).toBe(accessScopeKey(table));
    expect(fixture.nativeElement.textContent).not.toContain(
      'Entire connection',
    );
    expect(fixture.nativeElement.textContent).toContain(
      'Read access is limited to specific tables.',
    );
    settings = {
      ...accessProtectionFixture(),
      canConfigure: true,
      objectScopes: [table],
    };
    catalog = new ReplaySubject(1);
    page['reload']();
    await Promise.resolve();
    catalog.next({ connections: [{ id: 'source1', name: 'Sample source' }] });
    catalog.complete();
    await fixture.whenStable();
    expect(page['configuration'].enabled).toBe(true);
    expect(page['configuration'].controls.readPosture.value).toBe('none');
    expect(page['form'].controls.scope.value).toBe(accessScopeKey(table));
    expect(fixture.nativeElement.textContent).toContain('Entire connection');
    expect(page['form'].controls.reason.value).toBe('Inspect this table');
    await page['submit']();
    expect(transport.post).toHaveBeenCalledOnce();
    expect(transport.post.mock.calls[0][1].request.scope).toEqual(table);
  });

  it.each(['none', 'exact-v1'] as const)(
    'preserves table B across Refresh and same-user token renewal under %s',
    async (readPosture) => {
      const tableA = accessObjectScopeFixture();
      const tableB = {
        ...tableA,
        objects: [{ namespace: 'sales', name: 'Orders' }],
      };
      const { fixture, transport } = await ownedRequestPage(() => ({
        ...accessProtectionFixture(),
        protection: { ...accessProtectionFixture().protection, readPosture },
        objectScopes: [tableA, tableB],
      }));
      const page = fixture.componentInstance;
      page['form'].setValue({
        scope: accessScopeKey(tableB),
        reason: 'Inspect table B',
        duration: 300,
      });
      catalog = new ReplaySubject(1);
      page['reload']();
      catalog.next({ connections: [{ id: 'source1', name: 'Sample source' }] });
      catalog.complete();
      await fixture.whenStable();
      expect(page['form'].controls.scope.value).toBe(accessScopeKey(tableB));
      expect(page['form'].valid).toBe(true);
      await page['submit']();
      expect(transport.post).toHaveBeenCalledOnce();
      expect(transport.post.mock.calls[0][1].request.scope).toEqual(tableB);

      auth.next({ status: 'authenticating', user: { uid: 'sam' } });
      await fixture.whenStable();
      expect(page['form'].controls.scope.disabled).toBe(true);
      expect(page['form'].controls.scope.value).toBe(accessScopeKey(tableB));
      catalog = new ReplaySubject(1);
      auth.next({ status: 'authenticated', user: { uid: 'sam' } });
      catalog.next({ connections: [{ id: 'source1', name: 'Sample source' }] });
      catalog.complete();
      await fixture.whenStable();
      expect(page['form'].controls.scope.value).toBe(accessScopeKey(tableB));
      expect(page['form'].controls.reason.value).toBe('Inspect table B');
      expect(page['form'].controls.duration.value).toBe(300);
      expect(page['form'].valid).toBe(true);
      await page['submit']();
      expect(transport.post).toHaveBeenCalledTimes(2);
      expect(transport.post.mock.calls[1][1].request.scope).toEqual(tableB);
    },
  );

  it.each(['none', 'exact-v1'] as const)(
    'refuses a disappeared table after a %s reload without retargeting the draft',
    async (readPosture) => {
      const tableA = accessObjectScopeFixture();
      const tableB = {
        ...tableA,
        objects: [{ namespace: 'sales', name: 'Orders' }],
      };
      let settings = {
        ...accessProtectionFixture(),
        protection: { ...accessProtectionFixture().protection, readPosture },
        objectScopes: [tableA, tableB],
      };
      const { fixture, transport } = await ownedRequestPage(() => settings);
      const page = fixture.componentInstance;
      page['form'].setValue({
        scope: accessScopeKey(tableB),
        reason: 'Inspect table B',
        duration: 300,
      });
      settings = { ...settings, objectScopes: [tableA] };
      catalog = new ReplaySubject(1);
      page['reload']();
      catalog.next({ connections: [{ id: 'source1', name: 'Sample source' }] });
      catalog.complete();
      await fixture.whenStable();
      expect(page['form'].controls.scope.value).toBe(
        readPosture === 'exact-v1' ? '' : accessScopeKey(tableB),
      );
      expect(page['form'].controls.reason.value).toBe('Inspect table B');
      expect(page['form'].controls.reason.valid).toBe(true);
      expect(page['form'].controls.duration.value).toBe(300);
      expect(page['protection']()?.canRequest).toBe(true);
      expect(page['loading']()).toBe(false);
      expect(page['busy']()).toBe(false);
      expect(fixture.nativeElement.textContent).toContain(
        'Choose an available access scope before submitting.',
      );
      page['form'].enable();
      await page['submit']();
      expect(transport.post).not.toHaveBeenCalled();
      page['form'].controls.scope.setValue(accessScopeKey(tableA));
      await fixture.whenStable();
      expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();
      expect(page['requestScope']()).toEqual(tableA);
    },
  );

  it('clears corrected scope feedback without clearing a server error', async () => {
    const table = accessObjectScopeFixture();
    const { fixture, transport } = await ownedRequestPage(() => ({
      ...exactSettings(),
      objectScopes: [table],
    }));
    const page = fixture.componentInstance;
    page['form'].setValue({
      scope: accessScopeKey(table),
      reason: 'Inspect this table',
      duration: 300,
    });
    transport.post.mockImplementationOnce(() => {
      throw Object.assign(new Error('Unavailable'), { status: 503 });
    });
    await page['submit']();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain(
      'Access requests are unavailable here. Try again later.',
    );
    page['form'].controls.scope.setValue('unknown');
    await page['submit']();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain(
      'Choose an available access scope before submitting.',
    );
    page['form'].controls.scope.setValue(accessScopeKey(table));
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).not.toContain(
      'Choose an available access scope before submitting.',
    );
    expect(
      fixture.nativeElement.querySelector('[role="alert"]').textContent,
    ).toBe('Access requests are unavailable here. Try again later.');
    expect(transport.post).toHaveBeenCalledOnce();
  });

  it('requires an explicit table when re-requesting an earlier whole-connection grant under exact mode', async () => {
    query.next(
      convertToParamMap({ connectionId: 'source1', priorGrant: 'request1' }),
    );
    const table = accessObjectScopeFixture();
    const prior = {
      ...accessGrantFixture(),
      effectiveState: 'refused' as const,
      canRequestAgain: true,
    };
    const { fixture, transport } = await ownedRequestPage(
      () => ({ ...exactSettings(), objectScopes: [table] }),
      [prior],
    );
    const page = fixture.componentInstance;
    expect(page['form'].controls.scope.value).toBe('');
    expect(fixture.nativeElement.textContent).toContain(
      'Choose an available access scope before submitting.',
    );
    page['form'].controls.reason.setValue('Follow up on the earlier request');
    expect(page['form'].controls.reason.valid).toBe(true);
    expect(page['form'].controls.duration.value).toBe(300);
    await page['submit']();
    expect(transport.post).not.toHaveBeenCalled();
    page['form'].controls.scope.setValue(accessScopeKey(table));
    await page['submit']();
    expect(transport.post).toHaveBeenCalledOnce();
    expect(transport.post.mock.calls[0][1].request).toMatchObject({
      scope: table,
      priorGrant: 'request1',
    });
  });

  it('clears a disabled exact scope and draft on actor change before loading the new actor catalog', async () => {
    let settings: ReturnType<typeof accessProtectionFixture> = exactSettings();
    const { fixture, transport } = await ownedRequestPage(() => settings);
    const page = fixture.componentInstance;
    const oldTable = accessObjectScopeFixture();
    page['form'].controls.scope.setValue(accessScopeKey(oldTable));
    page['form'].controls.reason.setValue('Old actor reason');
    const newTable = {
      ...oldTable,
      objects: [{ namespace: 'sales', name: 'Orders' }],
    };
    settings = { ...exactSettings(), objectScopes: [newTable] };
    catalog = new ReplaySubject(1);
    auth.next({ status: 'authenticated', user: { uid: 'alex' } });
    await page['submit']();
    expect(transport.post).not.toHaveBeenCalled();
    await Promise.resolve();
    catalog.next({ connections: [{ id: 'source1', name: 'Sample source' }] });
    catalog.complete();
    await fixture.whenStable();
    expect(page['configuration'].disabled).toBe(true);
    expect(page['form'].controls.scope.enabled).toBe(true);
    expect(page['form'].controls.scope.value).toBe('');
    expect(page['form'].controls.reason.value).toBe('');
    expect(fixture.nativeElement.textContent).not.toContain(
      'Entire connection',
    );
    expect(transport.post).not.toHaveBeenCalled();
  });

  it('submits a detached copy of the exact server-provided object scope', async () => {
    route.snapshot.data = { newAccessRequest: true };
    const scope = accessObjectScopeFixture();
    api.protection.mockResolvedValue({
      ...accessProtectionFixture(),
      objectScopes: [scope],
    });
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(DataAccessPageComponent);
    fixture.detectChanges();
    catalog.next({ connections: [{ id: 'source1', name: 'Sample source' }] });
    catalog.complete();
    await fixture.whenStable();
    fixture.componentInstance['form'].controls.reason.setValue(
      'Inspect this table',
    );
    fixture.componentInstance['form'].controls.scope.setValue(
      accessScopeKey(scope),
    );
    await fixture.componentInstance['submit']();
    expect(api.request.mock.calls[0][1].scope).toEqual(scope);
    expect(api.request.mock.calls[0][1].scope).not.toBe(scope);
  });

  it('refuses a selected table that disappeared instead of submitting the whole connection', async () => {
    route.snapshot.data = { newAccessRequest: true };
    const scope = accessObjectScopeFixture();
    api.protection.mockResolvedValue({
      ...accessProtectionFixture(),
      objectScopes: [scope],
    });
    const fixture = TestBed.createComponent(DataAccessPageComponent);
    fixture.detectChanges();
    catalog.next({ connections: [{ id: 'source1', name: 'Sample source' }] });
    catalog.complete();
    await fixture.whenStable();
    fixture.componentInstance['form'].controls.reason.setValue(
      'Inspect this table',
    );
    fixture.componentInstance['form'].controls.scope.setValue(
      accessScopeKey(scope),
    );
    fixture.componentInstance['protection'].set(accessProtectionFixture());
    await fixture.componentInstance['submit']();
    await fixture.whenStable();
    expect(api.request).not.toHaveBeenCalled();
    expect(
      fixture.nativeElement.querySelector('[role="alert"]').textContent,
    ).toContain('Choose an available access scope');
  });

  it.each([
    { available: true, readPosture: 'none' as const },
    { available: false, readPosture: 'none' as const },
    { available: true, readPosture: 'exact-v1' as const },
    { available: false, readPosture: 'exact-v1' as const },
  ])(
    'restores only the earlier table on re-request ($readPosture, available: $available)',
    async ({ available, readPosture }) => {
      route.snapshot.data = { newAccessRequest: true };
      query.next(
        convertToParamMap({ connectionId: 'source1', priorGrant: 'request1' }),
      );
      const scope = accessObjectScopeFixture();
      const grant = accessGrantFixture();
      api.protection.mockResolvedValue({
        ...accessProtectionFixture(),
        protection: { ...accessProtectionFixture().protection, readPosture },
        ...(available ? { objectScopes: [scope] } : {}),
      });
      api.requests.mockResolvedValue({
        grants: [
          {
            ...grant,
            grant: { ...grant.grant, scope },
            effectiveState: 'refused',
            canRequestAgain: true,
          },
        ],
        serverTime: '2026-10-30T14:00:00Z',
      });
      vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      const fixture = TestBed.createComponent(DataAccessPageComponent);
      fixture.detectChanges();
      catalog.next({ connections: [{ id: 'source1', name: 'Sample source' }] });
      catalog.complete();
      await fixture.whenStable();
      expect(fixture.componentInstance['form'].controls.scope.value).toBe(
        !available && readPosture === 'exact-v1' ? '' : accessScopeKey(scope),
      );
      fixture.componentInstance['form'].controls.reason.setValue(
        'Narrower follow-up',
      );
      await fixture.componentInstance['submit']();
      if (available)
        expect(api.request.mock.calls[0][1]).toMatchObject({
          scope,
          priorGrant: 'request1',
        });
      else {
        expect(api.request).not.toHaveBeenCalled();
        expect(
          fixture.nativeElement.querySelector(
            'ion-select[label="Access scope"]',
          ),
        ).not.toBeNull();
      }
    },
  );

  it('shows the same canonical table scope before an owner decides', async () => {
    params.next(
      convertToParamMap({
        spaceId: 'space1',
        storeId: 'firestore',
        projectId: 'project1',
        accessGrantId: 'request1',
      }),
    );
    const grant = accessGrantFixture();
    api.requests.mockResolvedValue({
      grants: [
        {
          ...grant,
          grant: { ...grant.grant, scope: accessObjectScopeFixture() },
          canApprove: true,
        },
      ],
      serverTime: '2026-10-30T14:00:00Z',
    });
    const fixture = TestBed.createComponent(DataAccessPageComponent);
    fixture.detectChanges();
    catalog.next({ connections: [{ id: 'source1', name: 'Sample source' }] });
    catalog.complete();
    await fixture.whenStable();
    expect(
      fixture.nativeElement
        .querySelector('[data-testid="access-request-scope"]')
        .textContent.trim(),
    ).toBe('Only "main"."Customers"');
    expect(fixture.nativeElement.textContent).toContain('Approve read access');
  });

  it('shows a revision conflict without navigating or pretending a decision succeeded', async () => {
    params.next(
      convertToParamMap({
        spaceId: 'space1',
        storeId: 'firestore',
        projectId: 'project1',
        accessGrantId: 'request1',
      }),
    );
    api.requests.mockResolvedValue({
      grants: [{ ...accessGrantFixture(), canApprove: true }],
      serverTime: '2026-10-30T14:00:00Z',
    });
    api.decide.mockRejectedValue({ status: 409 });
    const fixture = TestBed.createComponent(DataAccessPageComponent);
    fixture.detectChanges();
    catalog.next({ connections: [{ id: 'source1', name: 'Sample source' }] });
    catalog.complete();
    await fixture.whenStable();
    await fixture.componentInstance['decide']('approve');
    await fixture.whenStable();
    expect(
      fixture.nativeElement.querySelector('[role="alert"]').textContent,
    ).toContain('This request changed');
    expect(
      fixture.nativeElement.querySelector(
        '[data-testid="access-request-state"]',
      ).textContent,
    ).toContain('requested');
  });

  it('carries server-admitted re-request lineage without restoring a refused grant', async () => {
    route.snapshot.data = { newAccessRequest: true };
    query.next(
      convertToParamMap({ connectionId: 'source1', priorGrant: 'request1' }),
    );
    api.requests.mockResolvedValue({
      grants: [
        {
          ...accessGrantFixture(),
          effectiveState: 'refused',
          canRequestAgain: true,
        },
      ],
      serverTime: '2026-10-30T14:00:00Z',
    });
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(DataAccessPageComponent);
    fixture.detectChanges();
    catalog.next({ connections: [{ id: 'source1', name: 'Sample source' }] });
    catalog.complete();
    await fixture.whenStable();
    fixture.componentInstance['form'].controls.reason.setValue(
      'A narrower follow-up',
    );
    await fixture.componentInstance['submit']();
    expect(api.request.mock.calls[0][1].priorGrant).toBe('request1');
    expect(api.decide).not.toHaveBeenCalled();
  });

  it('preserves a delegated role’s narrower time limit when saving owner settings', async () => {
    const settings = accessProtectionFixture();
    api.protection.mockResolvedValue({
      ...settings,
      canConfigure: true,
      delegations: [
        {
          roleId: 'reviewer',
          permissions: ['data.read'],
          maxReadSeconds: 60,
          allowSelfApproval: false,
        },
      ],
    });
    const fixture = TestBed.createComponent(DataAccessPageComponent);
    fixture.detectChanges();
    catalog.next({ connections: [{ id: 'source1', name: 'Sample source' }] });
    catalog.complete();
    await fixture.whenStable();
    fixture.componentInstance['configuration'].controls.readPosture.setValue(
      'none',
    );
    await fixture.componentInstance['configure']();
    expect(api.configure.mock.calls[0].slice(0, 3)).toEqual([
      { spaceID: 'space1', projectId: 'project1' },
      'source1',
      {
        expectedRevision: 1,
        readPosture: 'none',
        maxReadSeconds: 300,
        allowSelfApproval: false,
        delegations: [
          {
            roleId: 'reviewer',
            permissions: ['data.read'],
            maxReadSeconds: 60,
            allowSelfApproval: false,
          },
        ],
      },
    ]);
  });

  it('opens owner setup before any protection is saved without attempting a denied request-list read', async () => {
    const settings = accessProtectionFixture();
    api.protection.mockResolvedValue({
      ...settings,
      canConfigure: true,
      canRequest: false,
      protection: { ...settings.protection, revision: 0 },
    });
    const fixture = TestBed.createComponent(DataAccessPageComponent);
    fixture.detectChanges();
    catalog.next({ connections: [{ id: 'source1', name: 'Sample source' }] });
    catalog.complete();
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Save access settings');
    expect(fixture.nativeElement.textContent).toContain(
      'Access settings have not been saved',
    );
    expect(api.requests).not.toHaveBeenCalled();
  });

  it('validates the owning UTF-8 byte and control-character limits', () => {
    const page = TestBed.createComponent(
      DataAccessPageComponent,
    ).componentInstance;
    for (const text of ['a'.repeat(256), 'é'.repeat(128), '😀'.repeat(64)]) {
      page['form'].controls.reason.setValue(text);
      page['note'].setValue(text);
      expect(page['form'].controls.reason.valid).toBe(true);
      expect(page['note'].valid).toBe(true);
    }
    for (const text of [
      'a'.repeat(257),
      'é'.repeat(129),
      '😀'.repeat(65),
      'line\nbreak',
      'control\u0085text',
    ]) {
      page['form'].controls.reason.setValue(text);
      page['note'].setValue(text);
      expect(page['form'].controls.reason.valid).toBe(false);
      expect(page['note'].valid).toBe(false);
    }
    page['form'].controls.reason.setValue('');
    page['note'].setValue('');
    expect(page['form'].controls.reason.valid).toBe(false);
    expect(page['note'].valid).toBe(true);
  });
});
