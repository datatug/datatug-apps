import { TestBed } from '@angular/core/testing';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
  Router,
} from '@angular/router';
import { SneatAuthStateService } from '@sneat/auth-core';
import { BehaviorSubject, Subject } from 'rxjs';
import { ProjectQueryApiService } from '../services/project/project-query-api.service';
import { DataAccessApiService } from './data-access-api.service';
import { DataAccessPageComponent } from './data-access-page.component';
import {
  accessGrantFixture,
  accessProtectionFixture,
} from './data-access.spec-helper';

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
