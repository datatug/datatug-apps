import {
  HttpParams,
  HttpClient,
  HttpResponse,
  HttpErrorResponse,
} from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { NavController } from '@ionic/angular';
import {
  PrivateTokenStoreService,
  SneatAuthStateService,
} from '@sneat/auth-core';
import { DatatugApiService } from '../../../services/base/datatug-api.service';
import { Firestore } from 'firebase/firestore';
import { BehaviorSubject, Subject, of } from 'rxjs';
import { datatugRoutes } from '../../../routes/datatug-routing.module';
import { ProjectPageComponent } from './project-page.component';
import { DatatugNavContextService } from '../../../services/nav/datatug-nav-context.service';
import { DatatugNavService } from '../../../services/nav/datatug-nav.service';
import { DatatugStoreServiceFactory } from '../../../services/repo/datatug-store-service-factory.service';
import { EnvironmentService } from '../../../services/unsorted/environment.service';
import { EntityService } from '../../../services/unsorted/entity.service';
import { EnvironmentState } from '../../../models/definition/environment-state';
import { SchemaService } from '../../../services/unsorted/schema.service';
import { provideMockErrorLogger } from '../../../testing/error-logger.spec-helper';
import { DatatugUserService } from '../../../services/base/datatug-user-service';
import { ProjectLifecycleCatalog } from '../../../project/lifecycle/project-lifecycle-contract';

const { docMock, summaryReads } = vi.hoisted(() => ({
  docMock: vi.fn((...args: unknown[]) => ({ path: args[1] })),
  summaryReads: new Map<string, Subject<unknown>>(),
}));
vi.mock('firebase/firestore', async (original) => ({
  ...(await original<typeof import('firebase/firestore')>()),
  doc: (...args: unknown[]) => docMock(...args),
}));
vi.mock('../../../services/repo/firestore-observables', async (original) => ({
  ...(await original<
    typeof import('../../../services/repo/firestore-observables')
  >()),
  docData: () => {
    throw new Error('Shared metadata must use the authorized backend summary');
  },
}));

function requiredRead(spaceID: string): Subject<unknown> {
  const read = summaryReads.get(spaceID);
  if (!read) throw new Error(`Missing backend summary fixture: ${spaceID}`);
  return read;
}

describe('real cold shared overview route and metadata read', () => {
  let auth: BehaviorSubject<{ status: string; user: { uid: string } | null }>;
  const http = { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() };
  const api = {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    getResponse: vi.fn(),
  };
  /** Environment-state answers by Space; the Overview tabs' own reads (boards, queries, catalog) answer empty. */
  let environmentStates: Record<string, Subject<EnvironmentState>> = {};
  let archiveCatalogs: Record<string, Subject<ProjectLifecycleCatalog>> = {};
  const emptyArchive = (revision: string): ProjectLifecycleCatalog => ({
    revision,
    complete: false,
    archiveSupported: true,
    items: [],
  });
  const storeFactory = { getDatatugStoreService: vi.fn() };
  beforeEach(() => {
    docMock.mockClear();
    summaryReads.clear();
    Object.values(http).forEach((v) => v.mockClear());
    Object.values(api).forEach((v) => v.mockClear());
    storeFactory.getDatatugStoreService.mockClear();
    environmentStates = {};
    archiveCatalogs = {};
    api.getResponse.mockImplementation(() =>
      of(new HttpResponse({ body: { connections: [] } })),
    );
    api.get.mockImplementation((endpoint: string, params: HttpParams) => {
      if (endpoint === 'datatug/boards/all_boards') return of([]);
      if (endpoint === 'datatug/projects/project_summary') {
        expect(params.get('storage')).toBe('firestore');
        expect(params.get('project')).toBe('same');
        const spaceID = params.get('spaceID');
        expect(['S1', 'S2']).toContain(spaceID);
        const pending = new Subject<unknown>();
        summaryReads.set(spaceID as string, pending);
        return pending;
      }
      if (endpoint === 'datatug/queries/all_queries')
        return of({ id: '~', items: [], folders: [] });
      if (endpoint === 'datatug/projects/lifecycle/catalog') {
        expect(params.get('archived')).toBe('true');
        const space = params.get('spaceID') ?? '';
        return archiveCatalogs[space] ?? of(emptyArchive(`archive-${space}`));
      }
      expect(endpoint).toBe('datatug/environments/state');
      const pending = environmentStates[params.get('spaceID') ?? ''];
      if (pending) return pending;
      return of({
        contract: 'environment-state/1',
        scope: {
          storeId: 'firestore',
          projectId: params.get('project'),
          spaceID: params.get('spaceID'),
          authorityId: 'shared',
        },
        scopeBinding: 'a'.repeat(64),
        revision: 'r1',
        environments: [],
        savedOrder: [],
        order: [],
        needsRepair: false,
        capabilities: {
          canReadOrder: true,
          canWriteOrder: false,
          canCreateEnvironment: false,
        },
      });
    });
    // Ionic loads SVG icons through fetch. Supply only those static assets; every other network request fails this offline fixture.
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const address =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        if (!address.endsWith('.svg'))
          throw new Error(
            'Unexpected network request in shared metadata fixture',
          );
        return new Response('<svg xmlns="http://www.w3.org/2000/svg"></svg>', {
          headers: { 'content-type': 'image/svg+xml' },
        });
      }),
    );
    auth = new BehaviorSubject<{
      status: string;
      user: { uid: string } | null;
    }>({ status: 'authenticated', user: { uid: 'alice' } });
    TestBed.configureTestingModule({
      providers: [
        provideRouter(
          datatugRoutes.filter((r) => r.path?.startsWith('space/')),
        ),
        { provide: HttpClient, useValue: http },
        { provide: DatatugApiService, useValue: api },
        { provide: PrivateTokenStoreService, useValue: {} },
        { provide: SneatAuthStateService, useValue: { authState: auth } },
        { provide: Firestore, useValue: {} },
        { provide: DatatugStoreServiceFactory, useValue: storeFactory },
        provideMockErrorLogger(),
        {
          provide: NavController,
          useValue: { navigateForward: vi.fn(), navigateRoot: vi.fn() },
        },
        { provide: DatatugNavService, useValue: {} },
        {
          provide: DatatugNavContextService,
          useValue: {
            currentProject: of(undefined),
            currentEnv: of(undefined),
            setCurrentEnvironment: vi.fn(),
          },
        },
        { provide: EnvironmentService, useValue: {} },
        { provide: EntityService, useValue: {} },
        { provide: SchemaService, useValue: {} },
        // The ⋯ menu reads the user's brief of a Space project (owner role, archived flag).
        {
          provide: DatatugUserService,
          useValue: { datatugUserState: of(undefined) },
        },
      ],
    });
  });
  const url = (spaceID: string) =>
    `/space/${spaceID}/store/firestore/project/same/overview`;
  const metadata = (title: string) => ({
    title,
    access: 'protected',
    created: { at: '2026-10-06T00:00:00Z' },
  });
  const settle = async (h: RouterTestingHarness) => {
    await h.fixture.whenStable();
  };
  const title = (h: RouterTestingHarness) =>
    h.routeNativeElement
      ?.querySelector('h1.project-title')
      ?.textContent?.trim();
  it('cold-loads actual metadata, clears A on B navigation, and ignores late A without unsupported calls', async () => {
    const firstEnvironments = new Subject<EnvironmentState>();
    const secondEnvironments = new Subject<EnvironmentState>();
    const firstArchive = new Subject<ProjectLifecycleCatalog>();
    const secondArchive = new Subject<ProjectLifecycleCatalog>();
    environmentStates = { S1: firstEnvironments, S2: secondEnvironments };
    archiveCatalogs = { S1: firstArchive, S2: secondArchive };
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl(url('S1'), ProjectPageComponent);
    const first = requiredRead('S1');
    first.next(metadata('First title'));
    await settle(h);
    expect(title(h)).toBe('First title');
    expect(
      (
        h.routeDebugElement?.componentInstance as {
          project: () => { ref: { spaceID: string } };
        }
      ).project().ref.spaceID,
    ).toBe('S1');
    expect(
      h.routeNativeElement?.querySelector(
        'a[href="/space/S1/store/firestore/project/same/shipping"], ion-item[href="/space/S1/store/firestore/project/same/shipping"]',
      ),
    ).toBeNull();
    expect(
      h.routeNativeElement?.querySelector('sneat-datatug-folder'),
    ).toBeNull();
    expect(h.routeNativeElement?.querySelector('ion-select')).toBeNull();
    const firstState: EnvironmentState = {
      contract: 'environment-state/1',
      scope: {
        storeId: 'firestore',
        projectId: 'same',
        spaceID: 'S1',
        authorityId: 'shared',
      },
      scopeBinding: 'a'.repeat(64),
      revision: 'a',
      environments: [{ id: 'a-only', title: 'A environment' }],
      savedOrder: ['a-only'],
      order: ['a-only'],
      needsRepair: false,
      capabilities: {
        canReadOrder: true,
        canWriteOrder: false,
        canCreateEnvironment: false,
      },
    };
    firstEnvironments.next(firstState);
    await settle(h);
    const currentEnvironments = () =>
      (
        h.routeDebugElement?.componentInstance as {
          project: () => { summary?: { environments?: { id: string }[] } };
        }
      ).project().summary?.environments;
    // An admitted environment inventory is still pending discovery until the
    // same Space's archive metadata has answered. Metadata/title remain usable.
    expect(currentEnvironments()).toBeUndefined();
    expect(title(h)).toBe('First title');
    firstArchive.next(emptyArchive('archive-a'));
    await settle(h);
    expect(currentEnvironments()?.map((item) => item.id)).toEqual(['a-only']);
    await h.navigateByUrl(url('S2'), ProjectPageComponent);
    expect(title(h)).not.toBe('First title');
    requiredRead('S2').next(metadata('Second title'));
    await settle(h);
    expect(currentEnvironments()).toBeUndefined();
    first.next(metadata('Late first title'));
    firstEnvironments.next({ ...firstState, revision: 'late-a' });
    firstArchive.next(emptyArchive('late-archive-a'));
    await settle(h);
    expect(currentEnvironments()).toBeUndefined();
    secondEnvironments.next({
      ...firstState,
      scope: { ...firstState.scope, spaceID: 'S2' },
      revision: 'b',
      environments: [],
      savedOrder: [],
      order: [],
    });
    await settle(h);
    expect(currentEnvironments()).toBeUndefined();
    secondArchive.next(emptyArchive('archive-b'));
    await settle(h);
    expect(currentEnvironments()).toEqual([]);
    expect(title(h)).toBe('Second title');
    expect(
      (
        h.routeDebugElement?.componentInstance as {
          project: () => { ref: { spaceID: string } };
        }
      ).project().ref.spaceID,
    ).toBe('S2');

    expect(docMock).not.toHaveBeenCalled();
    expect(
      api.get.mock.calls
        .filter((call) => call[0] === 'datatug/projects/project_summary')
        .map((call) => (call[1] as HttpParams).get('spaceID')),
    ).toEqual(['S1', 'S2']);
    Object.values(http).forEach((v) => expect(v).not.toHaveBeenCalled());
    expect(api.post).not.toHaveBeenCalled();
    expect(api.put).not.toHaveBeenCalled();
    expect(
      api.get.mock.calls
        .filter((call) => call[0] === 'datatug/environments/state')
        .map((call) => (call[1] as HttpParams).get('spaceID')),
    ).toEqual(['S1', 'S2']);
    expect(
      api.get.mock.calls
        .filter((call) => call[0] === 'datatug/projects/lifecycle/catalog')
        .map((call) => (call[1] as HttpParams).get('spaceID')),
    ).toEqual(['S1', 'S2']);
    // A legacy Space project (no dedicatedSpace mark) reads no connection catalog or dev boards.
    expect(
      [...new Set(api.get.mock.calls.map((call) => call[0]))].sort(),
    ).toEqual([
      'datatug/environments/state',
      'datatug/projects/lifecycle/catalog',
      'datatug/projects/project_summary',
    ]);
    expect(api.getResponse).not.toHaveBeenCalled();
    expect(storeFactory.getDatatugStoreService).not.toHaveBeenCalled();
  });
  it('permission error and sign-out clear rendered metadata; next identity rereads', async () => {
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl(url('S1'), ProjectPageComponent);
    requiredRead('S1').next(metadata('Visible title'));
    await settle(h);
    expect(title(h)).toBe('Visible title');
    requiredRead('S1').error(new HttpErrorResponse({ status: 403 }));
    await settle(h);
    expect(title(h)).toBe('same');
    expect(h.routeNativeElement?.textContent).toContain(
      'Project details are unavailable',
    );
    auth.next({ status: 'notAuthenticated', user: null });
    await settle(h);
    expect(title(h)).toBe('same');
    auth.next({ status: 'authenticated', user: { uid: 'bob' } });
    requiredRead('S1').next(metadata('Bob title'));
    await settle(h);
    expect(title(h)).toBe('Bob title');
  });
  it('keeps authorized metadata visible through a pending and failed environment read', async () => {
    const environments = new Subject<EnvironmentState>();
    environmentStates = { S1: environments };
    const h = await RouterTestingHarness.create();
    await h.navigateByUrl(url('S1'), ProjectPageComponent);
    requiredRead('S1').next(metadata('Independent title'));
    await settle(h);
    expect(title(h)).toBe('Independent title');
    environments.error({ status: 403 });
    await settle(h);
    expect(title(h)).toBe('Independent title');
    auth.next({ status: 'notAuthenticated', user: null });
    await settle(h);
    expect(title(h)).toBe('same');
  });
  it.each(['chat/extra', 'env/local', 'boards/other'])(
    'cold unsupported %s refuses before storage',
    async (operation) => {
      const h = await RouterTestingHarness.create();
      await expect(
        h.navigateByUrl(`/space/S1/store/firestore/project/same/${operation}`),
      ).rejects.toThrow();
      expect(docMock).not.toHaveBeenCalled();
      Object.values(http).forEach((v) => expect(v).not.toHaveBeenCalled());
      Object.values(api).forEach((v) => expect(v).not.toHaveBeenCalled());
    },
  );
  it.each([
    '/space/%2F/store/firestore/project/same',
    '/space/S1/store/github.com/project/same',
    '/space/S1/store/firestore/project/%2F',
    '/space/S1;x=1/store/firestore/project/same',
  ])('malformed cold URL %s never reads storage', async (address) => {
    const h = await RouterTestingHarness.create();
    await expect(h.navigateByUrl(address)).rejects.toThrow();
    expect(docMock).not.toHaveBeenCalled();
  });
});
