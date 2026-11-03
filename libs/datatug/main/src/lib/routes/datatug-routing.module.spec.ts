import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RouterTestingHarness } from '@angular/router/testing';
import { PRODUCT_PROFILES } from '@datatug/product-profiles';
import {
  ActivatedRoute,
  DefaultUrlSerializer,
  provideRouter,
  Route,
  UrlSegment,
} from '@angular/router';
import { datatugRoutes } from './datatug-routing.module';
import { hostedCloudLogsAccessGuard } from '../pages/my/cloud-logs/hosted-cloud-logs-access.service';
import {
  profileHomeRedirectGuard,
  profileStartPageGuard,
} from './profile-home-redirect.guard';
import {
  routingParamIncidentId,
  routingParamStoreId,
} from '../core/datatug-routing-params';

describe('datatugRoutes', () => {
  it('registers cold team links and admits cloud project Teams pages', async () => {
    expect(
      datatugRoutes.find((route) => route.path === 'teams')?.loadComponent,
    ).toBeTruthy();
    expect(
      datatugRoutes.find((route) => route.path === 'team/:teamId')
        ?.loadComponent,
    ).toBeTruthy();
    const route = datatugRoutes.find(
      (candidate) =>
        candidate.path === 'space/:spaceId/store/:storeId/project/:projectId',
    );
    const guard = route?.canMatch?.[0] as (
      route: Route | undefined,
      segments: UrlSegment[],
    ) => boolean;
    expect(
      guard(
        route,
        [
          'space',
          'owning_space',
          'store',
          'firestore',
          'project',
          'p',
          'teams',
        ].map((part) => new UrlSegment(part, {})),
      ),
    ).toBe(true);
    expect(
      guard(
        route,
        [
          'space',
          'owning_space',
          'store',
          'firestore',
          'project',
          'p',
          'menu',
        ].map((part) => new UrlSegment(part, {})),
      ),
    ).toBe(true);
    expect(
      guard(
        route,
        [
          'space',
          'owning_space',
          'store',
          'firestore',
          'project',
          'p',
          'menu',
          'teams',
          'access',
        ].map((part) => new UrlSegment(part, {})),
      ),
    ).toBe(true);
    expect(
      guard(
        route,
        [
          'space',
          'owning_space',
          'store',
          'firestore',
          'project',
          'p',
          'settings',
        ].map((part) => new UrlSegment(part, {})),
      ),
    ).toBe(true);
    expect(
      route?.children?.find((child) => child.path === 'teams')?.redirectTo,
    ).toBe('settings');
    // The former project menu page's address keeps working.
    expect(
      route?.children?.find((child) => child.path === 'menu')?.redirectTo,
    ).toBe('settings');
    expect(
      route?.children?.find((child) => child.path === 'settings')
        ?.loadComponent,
    ).toBeTruthy();
  });
  it('uses one composed auth-then-access guard for hosted Cloud Logging', async () => {
    const route = datatugRoutes.find(
      (candidate) => candidate.path === 'my/cloud-logs',
    );
    expect(route?.canMatch).toBeUndefined();
    expect(route?.canActivate).toEqual([hostedCloudLogsAccessGuard]);
    const component = await route?.loadComponent?.();
    expect((component as { name?: string })?.name).toBe(
      'CloudLogsPageComponent',
    );
  });

  it('keeps auth recovery unguarded and returns to the Cloud Logs gate', async () => {
    const route = datatugRoutes.find(
      (candidate) => candidate.path === 'my/cloud-logs/recovery',
    );
    expect(route?.canActivate).toBeUndefined();
    expect(route?.canMatch).toBeUndefined();
    const component = await route?.loadComponent?.();
    expect((component as { name?: string })?.name).toBe(
      'CloudLogsAuthRecoveryPageComponent',
    );
  });

  it("admits a DataTug Cloud project's own database browser and chat (first-cloud-project-journey)", async () => {
    const route = datatugRoutes.find(
      (candidate) =>
        candidate.path === 'space/:spaceId/store/:storeId/project/:projectId',
    );
    const guard = route?.canMatch?.[0] as (
      route: Route | undefined,
      segments: UrlSegment[],
    ) => boolean;
    const matches = (parts: string[]) =>
      guard(
        route,
        parts.map((part) => new UrlSegment(part, {})),
      );
    const base = ['space', 'S1', 'store', 'firestore', 'project', 'P1'];
    expect(matches([...base, 'chat'])).toBe(true);
    // "Query this table" opens an unsaved editor at query?demoDraft=…
    expect(matches([...base, 'query'])).toBe(true);
    const query = route?.children?.find((child) => child.path === 'query');
    expect(query?.children?.[0].path).toBe('');
    expect(query?.children?.[1].matcher).toBeTypeOf('function');
    expect(matches([...base, 'browser-db', 'chinook-sqlite'])).toBe(true);
    expect(
      matches([...base, 'browser-db', 'chinook-sqlite', 'table', 'Customer']),
    ).toBe(true);
    expect(
      matches([
        ...base,
        'browser-db',
        'northwind-sqlite',
        'table',
        'Order Details',
      ]),
    ).toBe(true);
    expect(matches([...base, 'browser-db', 'bad.id'])).toBe(false);
    expect(
      matches([...base, 'browser-db', 'chinook-sqlite', 'rows', 'Customer']),
    ).toBe(false);
    expect(
      matches([...base, 'browser-db', 'chinook-sqlite', 'table', '../x']),
    ).toBe(false);
    expect(matches([...base, 'browser-db', 'chinook-sqlite', 'table'])).toBe(
      false,
    );
    const browser = route?.children?.find(
      (child) => child.path === 'browser-db/:connectionId/table/:table',
    );
    expect(
      ((await browser?.loadComponent?.()) as { name?: string })?.name,
    ).toBe('ProjectBrowserDbComponent');
    const chat = route?.children?.find((child) => child.path === 'chat');
    expect(((await chat?.loadComponent?.()) as { name?: string })?.name).toBe(
      'ChatPageComponent',
    );
  });

  it('admits Space overview, Meanings, queries, Checks, Detective and session routes', () => {
    const route = datatugRoutes.find(
      (candidate) =>
        candidate.path === 'space/:spaceId/store/:storeId/project/:projectId',
    );
    expect(route?.children?.map((child) => child.path)).toEqual([
      'access/new',
      'access/:accessGrantId',
      'access',
      'watch/new',
      'watch/:watchId',
      'watch',
      'quick-search',
      'tags',
      'search-schema/:dbModelId',
      'meanings',
      'meanings/new-entity',
      'meanings/entity',
      'meanings/new-field',
      'meanings/field',
      'items',
      'archived',
      '',
      'overview',
      'environments',
      'teams/access',
      'teams',
      'settings/teams/access',
      'menu/teams/access',
      'menu',
      'settings',
      'share',
      'sources/:sourceId',
      'shipping',
      'boards/new',
      'board/:board',
      'board',
      'cards/new',
      'card/:cardId',
      'card',
      'cards',
      'boards',
      'browser-db/:connectionId/table/:table',
      'browser-db/:connectionId',
      'chat',
      'walkthrough/:walkthroughId',
      'walkthrough/:walkthroughId/:chapterId',
      'sessions',
      'work/new',
      'work/:workItemId',
      'work',
      'incidents',
      'queries',
      'checks',
      'detective',
      'query',
    ]);
    const guard = route?.canMatch?.[0] as (
      route: Route | undefined,
      segments: UrlSegment[],
    ) => boolean;
    const matches = (parts: string[]) =>
      guard(
        route,
        parts.map((part) => new UrlSegment(part, {})),
      );
    const base = ['space', 'S1', 'store', 'firestore', 'project', 'P1'];
    expect(matches(base)).toBe(true);
    expect(matches([...base, 'watch'])).toBe(true);
    expect(matches([...base, 'watch', 'new'])).toBe(true);
    expect(matches([...base, 'watch', 'order-11045-shared'])).toBe(true);
    expect(matches([...base, 'watch', 'bad.id'])).toBe(false);
    expect(matches([...base, 'watch', 'x'.repeat(129)])).toBe(false);
    expect(matches([...base, 'watch', 'id', 'extra'])).toBe(false);
    expect(matches([...base, 'work'])).toBe(true);
    expect(matches([...base, 'work', 'new'])).toBe(true);
    expect(matches([...base, 'work', 'item-1'])).toBe(true);
    expect(matches([...base, 'work', 'bad.id'])).toBe(false);
    expect(matches([...base, 'work', 'x'.repeat(129)])).toBe(false);
    expect(matches([...base, 'work', 'item-1', 'extra'])).toBe(false);
    for (const path of ['', 'new-entity', 'entity', 'new-field', 'field']) {
      expect(matches([...base, 'meanings', ...(path ? [path] : [])])).toBe(
        true,
      );
    }
    expect(matches([...base, 'meanings', 'unknown'])).toBe(false);
    expect(matches([...base, 'meanings', 'field', 'extra'])).toBe(false);
    expect(matches([...base, 'walkthrough'])).toBe(false);
    expect(matches([...base, 'walkthrough', 'tour'])).toBe(true);
    expect(matches([...base, 'walkthrough', 'tour', 'find'])).toBe(true);
    expect(matches([...base, 'walkthrough', 'Tour'])).toBe(false);
    expect(matches([...base, 'walkthrough', 'tour', 'Find'])).toBe(false);
    expect(matches([...base, 'walkthrough', 'tour', 'find', 'extra'])).toBe(
      false,
    );
    expect(matches([...base, 'queries'])).toBe(true);
    expect(matches([...base, 'quick-search'])).toBe(true);
    expect(matches([...base, 'tags'])).toBe(true);
    expect(matches([...base, 'search-schema', 'chinook'])).toBe(true);
    expect(matches([...base, 'search-schema', 'bad.id'])).toBe(false);
    expect(matches([...base, 'search-schema', 'chinook', 'extra'])).toBe(false);
    expect(matches([...base, 'incidents'])).toBe(true);
    expect(matches([...base, 'incidents', 'new'])).toBe(true);
    expect(
      matches([...base, 'incidents', 'detective-incidents-9c561d36', 'INC-1']),
    ).toBe(true);
    expect(matches([...base, 'checks'])).toBe(true);
    expect(matches([...base, 'watch'])).toBe(true);
    expect(matches([...base, 'watch', 'new'])).toBe(true);
    expect(matches([...base, 'watch', 'watch-one'])).toBe(true);
    expect(matches([...base, 'watch', 'bad.id'])).toBe(false);
    expect(matches([...base, 'watch', 'watch-one', 'extra'])).toBe(false);
    expect(matches([...base, 'checks', 'invoice-check'])).toBe(true);
    expect(matches([...base, 'detective'])).toBe(true);
    expect(matches([...base, 'detective', 'invoice-case'])).toBe(true);
    expect(matches([...base, 'detective', 'scenario', 'invoice-review'])).toBe(
      true,
    );
    expect(matches([...base, 'detective', 'scenario', 'bad.id'])).toBe(false);
    expect(matches([...base, 'query', 'genre-mix'])).toBe(true);
    expect(matches([...base, 'sessions'])).toBe(true);
    expect(matches([...base, 'sessions', 's1', 'composer'])).toBe(true);
    expect(
      matches([...base, 'sessions', 's1', 'checks', 'invoice-check']),
    ).toBe(true);
    expect(
      matches([...base, 'sessions', 's1', 'detective', 'invoice-case']),
    ).toBe(true);
    expect(matches([...base, 'sessions', 's1', 'query', 'genre-mix'])).toBe(
      true,
    );
    const encoded = new DefaultUrlSerializer().parse(
      '/space/S1/store/firestore/project/P1/query/folder%2Fgenre-mix',
    );
    const encodedSegments = encoded.root.children['primary'].segments;
    expect(encodedSegments[7].path).toBe('folder/genre-mix');
    expect(guard(route, encodedSegments)).toBe(true);
    expect(matches([...base, 'query', 'folder', 'genre-mix'])).toBe(true);
    expect(matches([...base, 'query', '..'])).toBe(false);
    // Chat is admitted for Space projects since first-cloud-project-journey (asserted above).
    expect(matches([...base, 'chat', 'extra'])).toBe(false);
    expect(matches([...base, 'sessions', 's1', 'env', 'local'])).toBe(false);
    expect(matches([...base, 'env', 'local'])).toBe(false);
  });
  it('places metadata recovery routes before content-guarded project routes', () => {
    expect(datatugRoutes.slice(0, 3).map((route) => route.path)).toEqual([
      // The public shared Postmortem page leaves the SPA so the server renders it.
      'postmortems/shared',
      'native-check-status/:recoveryId',
      'store/:storeId/native-check-status/:recoveryId',
    ]);
    for (const route of datatugRoutes.slice(1, 3)) {
      expect(route.canActivate).toBeUndefined();
      expect(route.canMatch).toBeUndefined();
    }
  });
  it('resolves a cold scenario URL before the Case detail route', async () => {
    const project = datatugRoutes.find(
      (candidate) =>
        candidate.path === 'space/:spaceId/store/:storeId/project/:projectId',
    );
    const detective = project?.children?.find(
      (candidate) => candidate.path === 'detective',
    );
    expect(detective?.children?.map((child) => child.path)).toEqual([
      'scenarios/:scenarioId',
      'scenario/:scenarioId',
      '',
      ':caseId',
    ]);
    const publicDetail = detective?.children?.[0];
    const publicComponent = await publicDetail?.loadComponent?.();
    expect((publicComponent as { name?: string })?.name).toBe(
      'PublicScenariosPageComponent',
    );
    const detail = detective?.children?.[1];
    const component = await detail?.loadComponent?.();
    expect((component as { name?: string })?.name).toBe(
      'ScenarioDetailPageComponent',
    );
  });
  it('redirects signed-out to the home page', () => {
    expect(datatugRoutes).toContainEqual({
      path: 'signed-out',
      pathMatch: 'full',
      redirectTo: '/',
    });
  });

  it('keeps Incidentius pages in one incident route family', () => {
    const paths = datatugRoutes.map((route) => route.path);
    expect(paths).toContain('incidents');
    expect(paths).toContain('incidents/new');
    expect(paths).toContain(
      'incidents/:' + routingParamStoreId + '/:' + routingParamIncidentId,
    );
    expect(paths).toContain(
      'incidents/:' +
        routingParamStoreId +
        '/:' +
        routingParamIncidentId +
        '/record',
    );
    expect(paths.filter((path) => path?.startsWith('incidents'))).toHaveLength(
      4,
    );
  });

  describe('the start page', () => {
    let expectedHome: unknown;
    beforeAll(async () => {
      // Prepare the real Angular module before asserting the route-wiring contract.
      // Cold transformation is compiler setup, not the latency of these callbacks.
      const module = await import('../pages/home/datatug-home-page.component');
      expectedHome = module.DatatugHomePageComponent;
    });

    const route = (path: string) =>
      datatugRoutes.find((candidate) => candidate.path === path);

    it('has an address of its own, /home, behind the guard that keeps other profiles off it', () => {
      const home = route('home');
      expect(home?.canActivate).toEqual([profileStartPageGuard]);
      expect(home?.loadComponent).toBeTypeOf('function');
    });

    it('is also the root route, behind the guard that sends / to the profile home', () => {
      const root = route('');
      expect(root?.canActivate).toEqual([profileHomeRedirectGuard]);
      expect(root?.loadComponent).toBeTypeOf('function');
    });

    it('loads the same component at / and at /home', async () => {
      const [root, home] = await Promise.all([
        route('')?.loadComponent?.(),
        route('home')?.loadComponent?.(),
      ]);
      expect(home).toBeDefined();
      expect(home).toBe(root);
      expect(home).toBe(expectedHome);
    });

    it('is where the datatug profile sends /, and every non-empty homePath is a route of this table', () => {
      expect(PRODUCT_PROFILES.datatug.homePath).toBe('home');
      const paths = datatugRoutes.map((candidate) => candidate.path);
      for (const profile of Object.values(PRODUCT_PROFILES)) {
        if (profile.homePath) {
          expect(paths, profile.id).toContain(profile.homePath);
        }
      }
    });
  });
});

describe('shared project Environments deep links', () => {
  @Component({ template: 'Environment route reached' })
  class EnvironmentRouteProbe {}

  const base =
    '/space/3p39p/store/firestore/project/detective-demo-3226069691b6b181451c6a1c';
  const projectRoute = () => {
    const route = datatugRoutes.find(
      (candidate) =>
        candidate.path === 'space/:spaceId/store/:storeId/project/:projectId',
    );
    if (!route) throw new Error('Shared project route missing');
    return route;
  };

  it('registers the existing Environments page as a leaf in the shared project', async () => {
    const environment = projectRoute().children?.find(
      (child) => child.path === 'environments',
    );
    expect(environment).toBeDefined();
    expect(environment?.children).toBeUndefined();
    expect(environment?.loadChildren).toBeUndefined();
    const component = await environment?.loadComponent?.();
    expect((component as { name?: string })?.name).toBe(
      'EnvironmentsPageComponent',
    );
  });

  beforeEach(() => {
    const route = projectRoute();
    // Keep the production parent matcher and actual child route shape. Only
    // replace the DI-heavy leaf view; its real lazy loader is checked above.
    const children = route.children
      ?.filter((child) => child.path === 'environments')
      .map((child) => ({
        ...child,
        loadComponent: undefined,
        component: EnvironmentRouteProbe,
      }));
    TestBed.configureTestingModule({
      providers: [provideRouter([{ ...route, children }])],
    });
  });

  it('navigates the reported cold deep link through the production matcher', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(base + '/environments', EnvironmentRouteProbe);
    expect(harness.routeNativeElement?.textContent).toBe(
      'Environment route reached',
    );
  });

  it.each([
    base + '/environments/unknown',
    base + '/environments/new',
    base + '/environments;unexpected=value',
    base.replace('3p39p', 'bad.space') + '/environments',
    base.replace('firestore', 'github.com') + '/environments',
    base.replace('detective-demo-3226069691b6b181451c6a1c', 'bad.project') +
      '/environments',
    base.replace('3p39p', '3p39p;unexpected=value') + '/environments',
    base + '/unknown',
  ])('rejects unsupported or malformed deep link %s', async (url) => {
    const harness = await RouterTestingHarness.create();
    await expect(harness.navigateByUrl(url)).rejects.toThrow(
      /Cannot match any routes/,
    );
    expect(harness.routeNativeElement).toBeNull();
  });
});

describe('shared Cloud saved-query cold deep links', () => {
  @Component({ template: 'Query route reached' })
  class QueryRouteProbe {
    readonly route = inject(ActivatedRoute);
  }
  const base = '/space/space-1/store/firestore/project/copied-demo';
  const projectRoute = () => {
    const route = datatugRoutes.find(
      (candidate) =>
        candidate.path === 'space/:spaceId/store/:storeId/project/:projectId',
    );
    if (!route) throw new Error('Shared project route missing');
    return route;
  };
  beforeEach(() => {
    const parent = projectRoute();
    const query = parent.children?.find((child) => child.path === 'query');
    if (!query) throw new Error('Shared query route missing');
    // Exercise the real parent predicate and child recognition. Replace only
    // the DI-heavy editor view; its existing disagreement tests remain owning.
    const children = query.children?.map((child) => ({
      ...child,
      loadComponent: undefined,
      component: QueryRouteProbe,
    }));
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ ...parent, children: [{ ...query, children }] }]),
      ],
    });
  });

  it.each([
    ['artists%2Fartists_with_albums', 'artists/artists_with_albums'],
    ['artists/artists_with_albums', 'artists/artists_with_albums'],
    ['sales/annual/by_country', 'sales/annual/by_country'],
    ['customers', 'customers'],
  ])(
    'recognizes %s and retains the complete path identity',
    async (tail, id) => {
      const harness = await RouterTestingHarness.create();
      const probe = await harness.navigateByUrl(
        `${base}/query/${tail}?id=${encodeURIComponent(id)}`,
        QueryRouteProbe,
      );
      expect(harness.routeNativeElement?.textContent).toBe(
        'Query route reached',
      );
      expect(probe.route.snapshot.paramMap.get('queryId')).toBe(id);
      expect(probe.route.snapshot.queryParamMap.get('id')).toBe(id);
    },
  );

  it('keeps an unsaved new-query entry without manufacturing a saved ID', async () => {
    const harness = await RouterTestingHarness.create();
    const probe = await harness.navigateByUrl(
      `${base}/query?demoDraft=retained-token`,
      QueryRouteProbe,
    );
    expect(probe.route.snapshot.paramMap.get('queryId')).toBeNull();
    expect(probe.route.snapshot.queryParamMap.get('demoDraft')).toBe(
      'retained-token',
    );
  });

  it('retains a disagreeing path ID for the editor to refuse instead of replacing it from the query string', async () => {
    const harness = await RouterTestingHarness.create();
    const probe = await harness.navigateByUrl(
      `${base}/query/artists/artists_with_albums?id=other/query`,
      QueryRouteProbe,
    );
    expect(probe.route.snapshot.paramMap.get('queryId')).toBe(
      'artists/artists_with_albums',
    );
    expect(probe.route.snapshot.queryParamMap.get('id')).toBe('other/query');
  });

  it('admits both actual Angular segment representations at the production parent guard', () => {
    const route = projectRoute(),
      guard = route.canMatch?.[0] as (
        route: Route,
        segments: UrlSegment[],
      ) => boolean;
    const serializer = new DefaultUrlSerializer();
    for (const tail of [
      'artists%2Fartists_with_albums',
      'artists/artists_with_albums',
    ]) {
      const tree = serializer.parse(`${base}/query/${tail}`);
      expect(guard(route, tree.root.children['primary'].segments)).toBe(true);
    }
  });

  it.each([
    `${base}/query/artists%2F%2Fbad`,
    `${base}/query/artists/%2E%2E`,
    `${base}/query/artists/bad.name`,
    `${base}/query/artists/bad%20name`,
    `${base}/query/artists/bad%00name`,
    `${base}/query/artists;unexpected=value/albums`,
    `${base}/query/artists/albums;unexpected=value`,
    `${base}/board/alpha/beta`,
    `${base}/unknown/artists/albums`,
    `${base.replace('space-1', 'bad.space')}/query/artists/albums`,
    `${base.replace('firestore', 'github.com')}/query/artists/albums`,
    `${base.replace('copied-demo', 'bad.project')}/query/artists/albums`,
    `${base.replace('space-1', 'space-1;unexpected=value')}/query/artists/albums`,
  ])('still rejects malformed or foreign route %s', async (url) => {
    const harness = await RouterTestingHarness.create();
    await expect(harness.navigateByUrl(url)).rejects.toThrow(
      /Cannot match any routes/,
    );
    expect(harness.routeNativeElement).toBeNull();
  });
});
