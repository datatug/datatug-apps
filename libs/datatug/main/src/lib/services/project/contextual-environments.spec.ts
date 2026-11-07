import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { AgentContextService } from '@sneat/datatug-semantic';
import { PrivateTokenStoreService } from '@sneat/auth-core';
import { ProjectService } from './project.service';
import { DatatugStoreServiceFactory } from '../repo/datatug-store-service-factory.service';
import { SneatAuthStateService } from '@sneat/auth-core';
import { BehaviorSubject, firstValueFrom, throwError, filter } from 'rxjs';
import { ProjectQueryApiService } from './project-query-api.service';
import { ProjectEnvironmentStateService } from './project-environment-state.service';
import { ProjectItemVisibilityService } from '../../project/lifecycle/project-item-visibility.service';
import { DatatugApiService } from '../base/datatug-api.service';
import { StoreApiService } from '../repo/store-api.service';
import { IProjectRef } from '../../core/project-context';
import { EnvironmentsPageComponent } from '../../pages/signed-in/environments/environments-page.component';
import { DatatugNavContextService } from '../nav/datatug-nav-context.service';
import { DatatugNavService } from '../nav/datatug-nav.service';
import { ProjectAssetsReadService } from './project-assets-read.service';
import { EnvironmentState } from '../../models/definition/environment-state';
import {
  EnvironmentOperationRecoveryService,
  PendingEnvironmentOperation,
} from './environment-operation-recovery.service';
import { ProjectLifecycleService } from '../../project/lifecycle/project-lifecycle.service';
import { provideMockErrorLogger } from '../../testing/error-logger.spec-helper';

@Component({ template: '' })
class EnvironmentDestination {}

function projection(archived = false, childActive = true) {
  return {
    id: 'demo',
    environments: [{ id: 'local', dbServers: [{ catalogs: ['owned'] }] }],
    contextualEnvironments: {
      version: 1,
      status: 'available',
      scope: { projectId: 'demo', environmentId: 'local', catalogId: 'owned' },
      parent: { archived, readOnly: true },
      items: childActive
        ? [
            {
              id: 'local',
              title: 'Local',
              presentation: {
                label: 'Bound local',
                icon: 'desktop-outline',
                tone: 'neutral',
              },
            },
          ]
        : [],
    },
  };
}

describe('native contextual Environments through actual state/API HTTP consumers', () => {
  let ref: IProjectRef;
  let auth: BehaviorSubject<{ status: string; user: { uid: string } }>;
  let project: BehaviorSubject<{ ref: IProjectRef } | undefined>;
  const info = signal({ securityContextId: 'session-a' });
  const legacy = vi.fn(() =>
    throwError(() => new Error('legacy must not run')),
  );
  const archiveInventory = vi.fn(() =>
    throwError(() => new Error('owner inventory must not run')),
  );
  const manage = vi.fn();
  const readRecovery = vi.fn<
    () => Promise<PendingEnvironmentOperation | undefined>
  >(async () => undefined);
  let http: HttpTestingController;

  beforeEach(() => {
    vi.clearAllMocks();
    readRecovery.mockResolvedValue(undefined);
    ref = { storeId: 'http-localhost:18989', projectId: 'demo' };
    auth = new BehaviorSubject({
      status: 'authenticated',
      user: { uid: 'actor-a' },
    });
    project = new BehaviorSubject<{ ref: IProjectRef } | undefined>({ ref });
    info.set({ securityContextId: 'session-a' });
    TestBed.configureTestingModule({
      imports: [EnvironmentsPageComponent],
      providers: [
        provideHttpClient(),
        { provide: PrivateTokenStoreService, useValue: {} },
        { provide: DatatugStoreServiceFactory, useValue: {} },
        provideHttpClientTesting(),
        provideRouter([
          {
            path: 'store/:storeId/project/:projectId/env/:envId',
            component: EnvironmentDestination,
          },
        ]),
        provideMockErrorLogger(),
        { provide: SneatAuthStateService, useValue: { authState: auth } },
        {
          provide: AgentContextService,
          useValue: { contextFor: () => ({ info }) },
        },
        {
          provide: DatatugApiService,
          useValue: {
            get: () => throwError(() => new Error('hosted API must not run')),
          },
        },
        {
          provide: StoreApiService,
          useValue: {
            get: () =>
              throwError(() => new Error('agent version probe must not run')),
          },
        },
        {
          provide: ProjectItemVisibilityService,
          useValue: { archived: archiveInventory },
        },
        {
          provide: ProjectAssetsReadService,
          useValue: { legacyEnvironments: legacy },
        },
        {
          provide: DatatugNavContextService,
          useValue: { currentProject: project },
        },
        { provide: DatatugNavService, useValue: { goEnvironment: vi.fn() } },
        {
          provide: EnvironmentOperationRecoveryService,
          useValue: { read: readRecovery },
        },
        { provide: ProjectLifecycleService, useValue: { manage } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  function deniedState() {
    const request = http.expectOne(
      (r) => r.url === 'http://localhost:18989/datatug/environments/state',
    );
    expect(request.request.method).toBe('GET');
    request.flush({}, { status: 403, statusText: 'Forbidden' });
    const full = http.expectOne(
      'http://localhost:18989/datatug/projects/project_full?id=demo',
    );
    expect(full.request.method).toBe('GET');
    return full;
  }
  function view(current = () => true) {
    return firstValueFrom(
      TestBed.inject(ProjectEnvironmentStateService).view(ref, legacy, current),
    );
  }

  it.each([false, true])(
    'reads one independently authorized bound child with parent archived=%s, never management state',
    async (archived) => {
      const result = view();
      deniedState().flush(projection(archived));
      const received = await result;
      expect(received.items).toEqual([
        {
          id: 'local',
          title: 'Local',
          presentation: {
            label: 'Bound local',
            icon: 'desktop-outline',
            tone: 'neutral',
          },
        },
      ]);
      expect(received.state).toBeUndefined();
      expect(received.contextualReadOnly).toBe(true);
      expect(received.reason).toContain(
        archived ? 'project is archived' : 'read-only project context',
      );
      expect(legacy).not.toHaveBeenCalled();
      expect(archiveInventory).not.toHaveBeenCalled();
      http.expectNone((r) => /registry|lifecycle|all_environments/.test(r.url));
    },
  );

  it('accepts a supported empty child list and restores the same child on a fresh read without caching', async () => {
    const hidden = view();
    deniedState().flush(projection(true, false));
    expect((await hidden).items).toEqual([]);
    const restored = view();
    deniedState().flush(projection(false));
    expect((await restored).items.map((row) => row.id)).toEqual(['local']);
  });

  const refused: [string, (wire: ReturnType<typeof projection>) => object][] = [
    [
      'old missing marker',
      (wire) => ({ ...wire, contextualEnvironments: undefined }),
    ],
    [
      'unknown version',
      (wire) => ({
        ...wire,
        contextualEnvironments: {
          ...wire.contextualEnvironments,
          version: 2,
        },
      }),
    ],
    [
      'unknown status',
      (wire) => ({
        ...wire,
        contextualEnvironments: {
          ...wire.contextualEnvironments,
          status: 'ready',
        },
      }),
    ],
    [
      'foreign project',
      (wire) => ({
        ...wire,
        contextualEnvironments: {
          ...wire.contextualEnvironments,
          scope: { ...wire.contextualEnvironments.scope, projectId: 'other' },
        },
      }),
    ],
    [
      'foreign environment',
      (wire) => ({
        ...wire,
        contextualEnvironments: {
          ...wire.contextualEnvironments,
          scope: {
            ...wire.contextualEnvironments.scope,
            environmentId: 'other',
          },
        },
      }),
    ],
    [
      'foreign catalog',
      (wire) => ({
        ...wire,
        contextualEnvironments: {
          ...wire.contextualEnvironments,
          scope: { ...wire.contextualEnvironments.scope, catalogId: 'other' },
        },
      }),
    ],
    ['raw project mismatch', (wire) => ({ ...wire, id: 'other' })],
    [
      'duplicate child',
      (wire) => ({
        ...wire,
        contextualEnvironments: {
          ...wire.contextualEnvironments,
          items: [
            ...wire.contextualEnvironments.items,
            ...wire.contextualEnvironments.items,
          ],
        },
      }),
    ],
    [
      'foreign child',
      (wire) => ({
        ...wire,
        contextualEnvironments: {
          ...wire.contextualEnvironments,
          items: [{ id: 'other' }],
        },
      }),
    ],
    [
      'path child',
      (wire) => ({
        ...wire,
        contextualEnvironments: {
          ...wire.contextualEnvironments,
          items: [{ id: '../local' }],
        },
      }),
    ],
    [
      'missing parent',
      (wire) => ({
        ...wire,
        contextualEnvironments: {
          ...wire.contextualEnvironments,
          parent: undefined,
        },
      }),
    ],
    [
      'writable parent',
      (wire) => ({
        ...wire,
        contextualEnvironments: {
          ...wire.contextualEnvironments,
          parent: { archived: false, readOnly: false },
        },
      }),
    ],
    [
      'unknown marker authority',
      (wire) => ({
        ...wire,
        contextualEnvironments: {
          ...wire.contextualEnvironments,
          canManage: true,
        },
      }),
    ],
    [
      'descriptor in child',
      (wire) => ({
        ...wire,
        contextualEnvironments: {
          ...wire.contextualEnvironments,
          items: [{ id: 'local', dbServers: [] }],
        },
      }),
    ],
    ...['icon', 'tone'].flatMap((field) => [
      [
        `${field} array`,
        (wire: ReturnType<typeof projection>) => ({
          ...wire,
          contextualEnvironments: {
            ...wire.contextualEnvironments,
            items: [
              {
                id: 'local',
                presentation: {
                  [field]: [field === 'icon' ? 'cloud-outline' : 'primary'],
                },
              },
            ],
          },
        }),
      ] as [string, (wire: ReturnType<typeof projection>) => object],
      [
        `${field} object`,
        (wire: ReturnType<typeof projection>) => ({
          ...wire,
          contextualEnvironments: {
            ...wire.contextualEnvironments,
            items: [{ id: 'local', presentation: { [field]: {} } }],
          },
        }),
      ] as [string, (wire: ReturnType<typeof projection>) => object],
      [
        `${field} number`,
        (wire: ReturnType<typeof projection>) => ({
          ...wire,
          contextualEnvironments: {
            ...wire.contextualEnvironments,
            items: [{ id: 'local', presentation: { [field]: 1 } }],
          },
        }),
      ] as [string, (wire: ReturnType<typeof projection>) => object],
    ]),
    [
      'invalid display',
      (wire) => ({
        ...wire,
        contextualEnvironments: {
          ...wire.contextualEnvironments,
          items: [
            {
              id: 'local',
              presentation: { icon: 'https://foreign.test/icon.svg' },
            },
          ],
        },
      }),
    ],
    [
      'unavailable metadata',
      (wire) => ({
        ...wire,
        contextualEnvironments: {
          version: 1,
          status: 'unavailable',
          scope: wire.contextualEnvironments.scope,
          reasonCode: 'TEMPORARILY_UNAVAILABLE',
        },
      }),
    ],
    [
      'unavailable with items',
      (wire) => ({
        ...wire,
        contextualEnvironments: {
          ...wire.contextualEnvironments,
          status: 'unavailable',
          reasonCode: 'INVALID_REQUEST',
        },
      }),
    ],
    [
      'extra raw environment',
      (wire) => ({
        ...wire,
        environments: [...wire.environments, { id: 'other', dbServers: [] }],
      }),
    ],
  ];
  it.each(refused)(
    'refuses %s rather than reporting verified empty environments',
    async (_name, change) => {
      const result = view();
      const rejected = expect(result).rejects.toThrow('unavailable');
      deniedState().flush(change(projection()));
      await rejected;
      expect(legacy).not.toHaveBeenCalled();
      expect(archiveInventory).not.toHaveBeenCalled();
    },
  );

  it.each([401, 403])(
    'keeps raw full %s terminal with no fallback or retry',
    async (status) => {
      const result = view();
      const rejected = expect(result).rejects.toMatchObject({ status });
      deniedState().flush({}, { status, statusText: 'Denied' });
      await rejected;
      expect(legacy).not.toHaveBeenCalled();
      http.expectNone((r) => r.url.endsWith('/projects/project_full'));
    },
  );
  it('does not probe contextual full after owning-state401', async () => {
    const result = view();
    const rejected = expect(result).rejects.toMatchObject({ status: 401 });
    http
      .expectOne((r) => r.url.endsWith('/environments/state'))
      .flush({}, { status: 401, statusText: 'Denied' });
    await rejected;
    http.expectNone((r) => r.url.endsWith('/projects/project_full'));
  });
  it.each([
    { branch: 'main' },
    { projectApi: 'local' as const, branch: 'main' },
  ])('does not downgrade a qualified native state403', async (qualifier) => {
    ref = { ...ref, ...qualifier };
    const result = view();
    const rejected = expect(result).rejects.toMatchObject({ status: 403 });
    http
      .expectOne((r) => r.url.endsWith('/environments/state'))
      .flush({}, { status: 403, statusText: 'Denied' });
    await rejected;
    http.expectNone((r) => r.url.endsWith('/projects/project_full'));
  });
  it.each([
    { storeId: 'firestore', projectId: 'demo', spaceID: 'foreign' },
    { storeId: 'github.com', projectId: 'repo@owner@folder' },
    {
      storeId: 'http-localhost:18989',
      projectId: 'demo',
      projectApi: 'cloud' as const,
    },
    { storeId: '/tmp/projects', projectId: 'demo' },
  ])(
    'refuses a non-native/qualified contextual transport before HTTP ($storeId)',
    async (selected) => {
      await expect(
        firstValueFrom(
          TestBed.inject(ProjectQueryApiService).contextualEnvironments(
            selected,
          ),
        ),
      ).rejects.toThrow('unqualified native');
      http.expectNone(() => true);
    },
  );

  it('does not transfer a pending owning-state refusal to a replacement actor', async () => {
    const result = view();
    const rejected = expect(result).rejects.toThrow('changed');
    const owning = http.expectOne((r) => r.url.endsWith('/environments/state'));
    auth.next({ status: 'authenticated', user: { uid: 'actor-b' } });
    owning.flush({}, { status: 403, statusText: 'Denied' });
    await rejected;
    http.expectNone((r) => r.url.endsWith('/projects/project_full'));
  });

  it.each([
    'actor ABA',
    'same actor auth emission',
    'agent replacement',
    'ref',
    'store',
    'visit',
  ])('refuses a delayed full result after %s', async (boundary) => {
    let current = true;
    const result =
      boundary === 'agent replacement'
        ? firstValueFrom(
            TestBed.inject(ProjectQueryApiService).contextualEnvironments(
              ref,
              () => current,
            ),
          )
        : view(() => current);
    const rejected = expect(result).rejects.toThrow('changed');
    const full =
      boundary === 'agent replacement'
        ? http.expectOne(
            'http://localhost:18989/datatug/projects/project_full?id=demo',
          )
        : deniedState();
    if (boundary === 'actor ABA') {
      auth.next({ status: 'authenticated', user: { uid: 'actor-b' } });
      auth.next({ status: 'authenticated', user: { uid: 'actor-a' } });
    }
    if (boundary === 'same actor auth emission')
      auth.next({ status: 'authenticated', user: { uid: 'actor-a' } });
    if (boundary === 'agent replacement')
      info.set({ securityContextId: 'session-b' });
    if (boundary === 'ref') Object.assign(ref, { projectId: 'other' });
    if (boundary === 'store')
      Object.assign(ref, { storeId: 'http-localhost:18990' });
    if (boundary === 'visit') current = false;
    if (!full.cancelled) full.flush(projection());
    await rejected;
  });

  it('renders/navigates the real read-only page for an archived parent, with no lifecycle management affordance', async () => {
    const fixture = TestBed.createComponent(EnvironmentsPageComponent);
    fixture.detectChanges();
    deniedState().flush(projection(true));
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.textContent).toContain('This project is archived');
    expect(
      root.querySelector('[data-testid="list-card-count"]')?.textContent,
    ).toContain('1');
    const link = root.querySelector<HTMLAnchorElement>('a.environment-link');
    expect(link?.textContent).toContain('Bound local');
    expect(link?.getAttribute('href')).toBe(
      '/store/http-localhost:18989/project/demo/env/local',
    );
    expect(root.querySelector('[title="Manage environment"]')).toBeNull();
    expect(root.textContent).not.toContain('Manage order');
    expect(root.textContent).not.toContain('New environment');
    const page = fixture.componentInstance as unknown as {
      manageEnvironment(row: { id: string; title: string }): Promise<void>;
    };
    await page.manageEnvironment({ id: 'local', title: 'Local' });
    expect(manage).not.toHaveBeenCalled();
    link?.click();
    await fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe(
      '/store/http-localhost:18989/project/demo/env/local',
    );
    fixture.destroy();
  });

  it('cancels held metadata on actual native info emission and admits only a fresh owned read', async () => {
    const fixture = TestBed.createComponent(EnvironmentsPageComponent);
    fixture.detectChanges();
    const old = deniedState();
    info.set({ securityContextId: 'session-b' });
    TestBed.tick();
    expect(old.cancelled).toBe(true);
    expect(
      fixture.nativeElement.querySelector('a.environment-link'),
    ).toBeNull();
    const fresh = http.expectOne(
      'http://localhost:18989/datatug/projects/project_full?id=demo',
    );
    expect(fresh.request.params.keys()).toEqual(['id']);
    fresh.flush(projection());
    await fixture.whenStable();
    expect(
      fixture.nativeElement.querySelector('a.environment-link')?.textContent,
    ).toContain('Bound local');
    expect(fixture.nativeElement.textContent).not.toContain('Manage order');
    expect(fixture.nativeElement.textContent).not.toContain('New environment');
    expect(legacy).not.toHaveBeenCalled();
    expect(archiveInventory).not.toHaveBeenCalled();
    http.expectNone((r) => /records|exec|grant|create|save/.test(r.url));
    fixture.destroy();
  });

  it('clears accepted A on raw context replacement and renders accepted B without the stale error', async () => {
    const fixture = TestBed.createComponent(EnvironmentsPageComponent);
    fixture.detectChanges();
    deniedState().flush(projection());
    await fixture.whenStable();
    expect(
      fixture.nativeElement.querySelector('a.environment-link')?.textContent,
    ).toContain('Bound local');
    info.set({ securityContextId: 'session-b' });
    TestBed.tick();
    expect(
      fixture.nativeElement.querySelector('a.environment-link'),
    ).toBeNull();
    const fresh = http.expectOne(
      'http://localhost:18989/datatug/projects/project_full?id=demo',
    );
    const next = projection();
    next.contextualEnvironments.items[0].presentation.label = 'Fresh B';
    fresh.flush(next);
    await fixture.whenStable();
    expect(
      fixture.nativeElement.querySelector('a.environment-link')?.textContent,
    ).toContain('Fresh B');
    expect(fixture.nativeElement.textContent).not.toContain(
      'Could not load environments',
    );
    expect(fixture.nativeElement.textContent).not.toContain('Bound local');
    expect(fixture.nativeElement.textContent).not.toContain('Manage order');
    expect(fixture.nativeElement.textContent).not.toContain('New environment');
    expect(legacy).not.toHaveBeenCalled();
    http.expectNone((r) => /records|exec|grant|create|save/.test(r.url));
    fixture.destroy();
  });

  it('keeps observation alive when old HTTP responds after signal replacement but before its Angular effect', async () => {
    const fixture = TestBed.createComponent(EnvironmentsPageComponent);
    fixture.detectChanges();
    const old = deniedState();
    info.set({ securityContextId: 'session-b' });
    // Deliberately deliver A BEFORE flushing Angular effects for B.
    old.flush(projection());
    TestBed.tick();
    expect(
      fixture.nativeElement.querySelector('a.environment-link'),
    ).toBeNull();
    const fresh = http.expectOne(
      'http://localhost:18989/datatug/projects/project_full?id=demo',
    );
    const next = projection();
    next.contextualEnvironments.items[0].presentation.label = 'Fresh B';
    fresh.flush(next);
    await fixture.whenStable();
    expect(
      fixture.nativeElement.querySelector('a.environment-link')?.textContent,
    ).toContain('Fresh B');
    expect(fixture.nativeElement.textContent).not.toContain(
      'Could not load environments',
    );
    expect(fixture.nativeElement.textContent).not.toContain('Bound local');
    expect(fixture.nativeElement.textContent).not.toContain('Manage order');
    expect(fixture.nativeElement.textContent).not.toContain('New environment');
    expect(legacy).not.toHaveBeenCalled();
    http.expectNone((r) => /records|exec|grant|create|save/.test(r.url));
    fixture.destroy();
  });

  it('recovers summary403 only as validated contextual metadata without invented summary authority', async () => {
    const values: unknown[] = [];
    const subscription = TestBed.inject(ProjectService)
      .watchProjectSummaryStatus(ref)
      .subscribe((value) => values.push(value));
    http
      .expectOne(
        'http://localhost:18989/datatug/projects/project_summary?id=demo',
      )
      .flush({}, { status: 403, statusText: 'Forbidden' });
    http
      .expectOne('http://localhost:18989/datatug/projects/project_full?id=demo')
      .flush(projection());
    const contextual = values.filter(
      (value) =>
        typeof value === 'object' &&
        value !== null &&
        'status' in value &&
        value.status === 'contextual',
    );
    expect(contextual).toHaveLength(1);
    expect(contextual[0]).toMatchObject({
      status: 'contextual',
      projectId: 'demo',
      view: { contextualReadOnly: true },
    });
    expect(contextual[0]).not.toHaveProperty('summary');
    expect(contextual[0]).not.toHaveProperty('access');
    expect(contextual[0]).not.toHaveProperty('title');
    http.expectNone((r) =>
      /records|exec|grant|create|save|environments\/state/.test(r.url),
    );
    subscription.unsubscribe();
  });

  it.each([401, 403])(
    'does not promote contextual full denial %s into project metadata',
    async (status) => {
      const result = firstValueFrom(
        TestBed.inject(ProjectService)
          .watchProjectSummaryStatus(ref)
          .pipe(filter((status) => status.status !== 'pending')),
      );
      const rejected = expect(result).rejects.toMatchObject({ status });
      http
        .expectOne(
          'http://localhost:18989/datatug/projects/project_summary?id=demo',
        )
        .flush({}, { status: 403, statusText: 'Forbidden' });
      http
        .expectOne(
          'http://localhost:18989/datatug/projects/project_full?id=demo',
        )
        .flush({}, { status, statusText: 'Denied' });
      await rejected;
    },
  );

  it('refuses a malformed contextual summary recovery rather than fabricating display authority', async () => {
    const result = firstValueFrom(
      TestBed.inject(ProjectService)
        .watchProjectSummaryStatus(ref)
        .pipe(filter((status) => status.status !== 'pending')),
    );
    const rejected = expect(result).rejects.toThrow('unavailable');
    http
      .expectOne(
        'http://localhost:18989/datatug/projects/project_summary?id=demo',
      )
      .flush({}, { status: 403, statusText: 'Forbidden' });
    http
      .expectOne('http://localhost:18989/datatug/projects/project_full?id=demo')
      .flush({ ...projection(), id: 'foreign' });
    await rejected;
  });

  function ownerState(): EnvironmentState {
    return {
      contract: 'environment-state/1',
      scope: {
        storeId: 'local',
        projectId: 'demo',
        authorityId: 'owner-agent',
      },
      scopeBinding: 'a'.repeat(64),
      revision: 'owner-revision',
      environments: [{ id: 'local', title: 'Local' }],
      savedOrder: ['local'],
      order: ['local'],
      needsRepair: false,
      capabilities: {
        canReadOrder: true,
        canWriteOrder: true,
        canCreateEnvironment: true,
      },
    };
  }
  function loadOwner() {
    http
      .expectOne((r) => r.url.endsWith('/environments/state'))
      .flush(ownerState());
    http
      .expectOne((r) => r.url.endsWith('/environments/all_environments'))
      .flush([{ id: 'local' }]);
  }

  it('preserves an owner edit and its visible Save order across duplicate authenticated emissions', async () => {
    const fixture = TestBed.createComponent(EnvironmentsPageComponent);
    fixture.detectChanges();
    loadOwner();
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    const order = Array.from(
      root.querySelectorAll<HTMLElement>('ion-button'),
    ).find((button) => button.textContent?.trim() === 'Manage order');
    expect(order).toBeTruthy();
    if (!order) throw new Error('Missing owner Manage order action.');
    order.click();
    await fixture.whenStable();
    const page = fixture.componentInstance as unknown as {
      editing(): boolean;
      draft(): readonly unknown[];
      state(): EnvironmentState;
      recoveryReady(): boolean;
    };
    expect(page.editing()).toBe(true);
    const draft = page.draft(),
      admitted = page.state();
    const reads = readRecovery.mock.calls.length;
    auth.next({ status: 'authenticated', user: { uid: 'actor-a' } });
    await fixture.whenStable();
    expect(page.editing()).toBe(true);
    expect(page.draft()).toBe(draft);
    expect(page.state()).toBe(admitted);
    expect(page.recoveryReady()).toBe(true);
    expect(root.textContent).toContain('Save order');
    expect(readRecovery).toHaveBeenCalledTimes(reads);
    http.expectNone(() => true);
    fixture.destroy();
  });

  it('retains the original durable pending reconciliation across duplicate authenticated emissions', async () => {
    const before = ownerState();
    const operation: PendingEnvironmentOperation = {
      version: 1,
      actor: before.scopeBinding,
      project: { ...ref },
      before,
      attempts: 1,
      request: {
        scope: before.scope,
        ifRevision: before.revision,
        operationId: `${before.scopeBinding}.11111111-1111-4111-8111-111111111111`,
        environmentOrder: ['local'],
      },
    };
    readRecovery.mockResolvedValue(operation);
    const service = TestBed.inject(ProjectEnvironmentStateService);
    const originalStatus = service.status.bind(service);
    let notifyStatusRequest: () => void = () => undefined;
    const statusStarted = new Promise<void>((resolve) => {
      notifyStatusRequest = resolve;
    });
    vi.spyOn(service, 'status').mockImplementation((...args) => {
      const response = originalStatus(...args);
      notifyStatusRequest();
      return response;
    });
    const fixture = TestBed.createComponent(EnvironmentsPageComponent);
    try {
      fixture.detectChanges();
      loadOwner();
      await Promise.resolve();
      const checking = http.expectOne((r) =>
        r.url.endsWith('/environments/state'),
      );
      const page = fixture.componentInstance as unknown as {
        pending?: PendingEnvironmentOperation;
        editing(): boolean;
        busy(): boolean;
        recoveryReady(): boolean;
        unresolved: boolean;
      };
      expect(page.pending).toBe(operation);
      expect(page.unresolved).toBe(true);
      expect(page.editing()).toBe(true);
      expect(page.busy()).toBe(true);
      auth.next({ status: 'authenticated', user: { uid: 'actor-a' } });
      await Promise.resolve();
      expect(page.pending).toBe(operation);
      expect(page.unresolved).toBe(true);
      expect(page.editing()).toBe(true);
      expect(page.busy()).toBe(true);
      expect(page.recoveryReady()).toBe(true);
      expect(readRecovery).toHaveBeenCalledTimes(1);
      http.expectNone(() => true);
      checking.flush(before);
      await statusStarted;
      expect(service.status).toHaveBeenCalledTimes(1);
      const status = http.expectOne((r) =>
        r.url.endsWith('/environments/operation_status'),
      );
      expect(status.request.body.operationId).toBe(
        operation.request.operationId,
      );
      status.flush({}, { status: 503, statusText: 'Unavailable' });
      await fixture.whenStable();
      expect(page.pending).toBe(operation);
      expect(page.unresolved).toBe(true);
      expect(fixture.nativeElement.textContent).toContain('Reconcile');
    } finally {
      fixture.destroy();
    }
  });

  it.each([false, true])(
    'invalidates contextual rows on same-identity raw auth renewal even with queued native replacement=%s',
    async (replaceNative) => {
      const fixture = TestBed.createComponent(EnvironmentsPageComponent);
      fixture.detectChanges();
      deniedState().flush(projection());
      await fixture.whenStable();
      expect(
        fixture.nativeElement.querySelector('a.environment-link'),
      ).toBeTruthy();
      if (replaceNative) info.set({ securityContextId: 'session-b' });
      auth.next({ status: 'authenticated', user: { uid: 'actor-a' } });
      await fixture.whenStable();
      expect(
        fixture.nativeElement.querySelector('a.environment-link'),
      ).toBeNull();
      expect(fixture.nativeElement.textContent).toContain(
        'Could not load environments',
      );
      http.expectNone(() => true);
      fixture.destroy();
    },
  );

  it('clears accepted contextual rows on observed security replacement and cancels a pending read on leave', async () => {
    const fixture = TestBed.createComponent(EnvironmentsPageComponent);
    try {
      fixture.detectChanges();
      deniedState().flush(projection());
      await fixture.whenStable();
      expect(
        fixture.nativeElement.querySelector('a.environment-link'),
      ).toBeTruthy();
      info.set({ securityContextId: 'session-b' });
      TestBed.tick();
      const replacement = http.expectOne(
        'http://localhost:18989/datatug/projects/project_full?id=demo',
      );
      expect(
        fixture.nativeElement.querySelector('a.environment-link'),
      ).toBeNull();
      // A fresh context owns a pending metadata read, not a settled denial.
      expect(
        fixture.nativeElement.querySelector(
          '[aria-label="Loading environments"]',
        ),
      ).toBeTruthy();
      expect(fixture.nativeElement.textContent).not.toContain('Bound local');
      expect(fixture.nativeElement.textContent).not.toContain(
        'Could not load environments',
      );
      expect(fixture.nativeElement.textContent).not.toContain('Manage order');
      expect(fixture.nativeElement.textContent).not.toContain(
        'New environment',
      );
      expect(replacement.request.method).toBe('GET');
      expect(replacement.request.params.keys()).toEqual(['id']);
      expect(replacement.request.params.get('id')).toBe('demo');
      expect(replacement.cancelled).toBe(false);
      fixture.componentInstance.ionViewWillLeave();
      expect(replacement.cancelled).toBe(true);
      fixture.componentInstance.ionViewWillEnter();
      const pending = deniedState();
      fixture.componentInstance.ionViewWillLeave();
      expect(pending.cancelled).toBe(true);
      expect(
        fixture.nativeElement.querySelector('a.environment-link'),
      ).toBeNull();
      expect(legacy).not.toHaveBeenCalled();
      expect(archiveInventory).not.toHaveBeenCalled();
      expect(manage).not.toHaveBeenCalled();
      http.expectNone((r) => /records|exec|grant|create|save/.test(r.url));
    } finally {
      fixture.destroy();
    }
  });
});
