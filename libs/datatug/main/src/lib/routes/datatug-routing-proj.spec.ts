import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  ActivatedRoute,
  provideRouter,
  type Route,
  type Routes,
} from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { GITHUB_PROJECT_PAGE_NAMES } from '@datatug/project-address';
import { vi } from 'vitest';
import {
  datatugProjectRoutes,
  sessionWorkspacePages,
} from './datatug-routing-proj';
import { ChallengePageCoordinator } from '../challenges/challenge-page-coordinator';
import { GithubProjectBinaryReaderService } from '../services/repo/github/github-project-binary-reader.service';
import { GithubProjectReaderService } from '../services/repo/github/github-project-reader.service';

@Component({
  selector: 'sneat-challenge-route-probe',
  template: '',
  standalone: true,
})
class ChallengeRouteProbe {
  public readonly coordinator = inject(ChallengePageCoordinator);
  public constructor() {
    this.coordinator.bindRoute(inject(ActivatedRoute));
    this.coordinator.establish();
  }
}

@Component({
  selector: 'sneat-unbound-challenge-route-probe',
  template: '',
  standalone: true,
})
class UnboundChallengeRouteProbe {
  private readonly coordinator = inject(ChallengePageCoordinator);
  public readonly active = this.coordinator.establish();
}

describe('Detective Scenario routes', () => {
  it('loads public Scenario details before treating the URL as a Case ID', async () => {
    const scenarioIndex = datatugProjectRoutes.findIndex(
      (route) => route.path === 'detective/scenarios/:scenarioId',
    );
    const caseIndex = datatugProjectRoutes.findIndex(
      (route) => route.path === 'detective/:caseId',
    );
    expect(scenarioIndex).toBeGreaterThanOrEqual(0);
    expect(caseIndex).toBeGreaterThan(scenarioIndex);
    const component =
      await datatugProjectRoutes[scenarioIndex].loadComponent?.();
    expect((component as { name?: string })?.name).toBe(
      'PublicScenariosPageComponent',
    );
  });

  it('loads a Scenario detail before treating the URL as a Case ID', async () => {
    const scenarioIndex = datatugProjectRoutes.findIndex(
      (route) => route.path === 'detective/scenario/:scenarioId',
    );
    const caseIndex = datatugProjectRoutes.findIndex(
      (route) => route.path === 'detective/:caseId',
    );
    expect(scenarioIndex).toBeGreaterThanOrEqual(0);
    expect(caseIndex).toBeGreaterThan(scenarioIndex);
    const component =
      await datatugProjectRoutes[scenarioIndex].loadComponent?.();
    expect((component as { name?: string })?.name).toBe(
      'ScenarioDetailPageComponent',
    );
  });
});

describe('datatugProjectRoutes', () => {
  let queryPageComponent: typeof import('../queries/query/page/query-page.component').QueryPageComponent;

  beforeAll(async () => {
    // Compile the real query page as fixture setup. Its cold dependency graph
    // must not consume the route-contract test's five-second assertion budget.
    ({ QueryPageComponent: queryPageComponent } =
      await import('../queries/query/page/query-page.component'));
  });

  it.each([
    ['data-models', 'DataModelsPageComponent'],
    ['data-models/:modelId/versions/:commit', 'DataModelsPageComponent'],
  ])('loads logical model route %s as %s', async (path, expectedName) => {
    const route = datatugProjectRoutes.find(
      (candidate) => candidate.path === path,
    );
    expect(route?.loadComponent).toBeTruthy();
    const loaded = await route?.loadComponent?.();
    expect((loaded as { name?: string })?.name).toBe(expectedName);
  });

  it('loads the guided challenge route as the existing query page with explicit training data and a scoped coordinator', async () => {
    const route = datatugProjectRoutes.find(
      (candidate) => candidate.path === 'challenge/:challengeId/v/:revision',
    );
    expect(route).toBeTruthy();
    expect(route?.data).toEqual({ challenge: true });
    expect(route?.providers).toContain(ChallengePageCoordinator);
    const loaded = await route?.loadComponent?.();
    expect(loaded).toBe(queryPageComponent);
    expect((loaded as { name?: string })?.name).toBe('QueryPageComponent');
  });

  it('activates training from the routed child ActivatedRoute, not the router root route', async () => {
    const route = datatugProjectRoutes.find(
      (candidate) => candidate.path === 'challenge/:challengeId/v/:revision',
    );
    if (route === undefined) throw new Error('challenge route is missing');
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            ...route,
            loadComponent: () => Promise.resolve(ChallengeRouteProbe),
          },
        ]),
        {
          provide: GithubProjectBinaryReaderService,
          useValue: { read: vi.fn() },
        },
        {
          provide: GithubProjectReaderService,
          useValue: { getQuery: vi.fn() },
        },
      ],
    });
    const harness = await RouterTestingHarness.create();
    const probe = await harness.navigateByUrl(
      `challenge/delete-duplicates/v/1?commit=${'a'.repeat(40)}`,
      ChallengeRouteProbe,
    );
    expect(probe.coordinator.active()).toBe(true);
    expect(probe.coordinator.pin()).toEqual({
      challengeId: 'delete-duplicates',
      revision: 1,
      commit: 'a'.repeat(40),
    });
  });

  it('would be inactive if the coordinator kept the router root route (the reviewed blocker)', async () => {
    const route = datatugProjectRoutes.find(
      (candidate) => candidate.path === 'challenge/:challengeId/v/:revision',
    );
    if (route === undefined) throw new Error('challenge route is missing');
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          {
            ...route,
            loadComponent: () => Promise.resolve(UnboundChallengeRouteProbe),
          },
        ]),
        {
          provide: GithubProjectBinaryReaderService,
          useValue: { read: vi.fn() },
        },
        {
          provide: GithubProjectReaderService,
          useValue: { getQuery: vi.fn() },
        },
      ],
    });
    const harness = await RouterTestingHarness.create();
    const probe = await harness.navigateByUrl(
      `challenge/delete-duplicates/v/1?commit=${'a'.repeat(40)}`,
      UnboundChallengeRouteProbe,
    );
    expect(probe.active).toBe(false);
  });

  it('resolves the "variables" route to InvestigationContextPageComponent, unconditionally (not gated behind ENABLE_EMPTY_SHELL_PAGES)', async () => {
    const route = datatugProjectRoutes.find((r) => r.path === 'variables');
    expect(route).toBeTruthy();
    expect(route?.loadComponent).toBeTruthy();
    if (!route?.loadComponent) {
      throw new Error('"variables" route or its loadComponent not found');
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const loaded: any = await route.loadComponent();
    expect(loaded?.name).toBe('InvestigationContextPageComponent');
  });

  it('never resolves "variables" to the retired VariablesPageComponent', () => {
    const route = datatugProjectRoutes.find((r) => r.path === 'variables');
    expect(route?.loadComponent?.toString()).not.toContain(
      'variables-page.component',
    );
    expect(route?.loadComponent?.toString()).toContain(
      'investigation-context-page.component',
    );
  });
});

/**
 * S158 — NG04002 on the founder's own reported URL, production build
 * ed66c71: `.../query/artists%2Fartists_with_albums?id=...`. A query id can
 * be folder-qualified (`artists/artists_with_albums`, datatug-cli#219); the
 * in-app "open query" path (`DatatugNavService.goQuery()`) already
 * `encodeURIComponent()`s it into one path segment before an ARRAY-based
 * `router.navigate([...])` call, which never re-parses a URL string, so
 * `%2F` always survives there. A cold top-level navigation straight to the
 * URL string is not safe the same way: this app's own Cloudflare Workers
 * Assets config (`wrangler.jsonc`, `not_found_handling:
 * "single-page-application"`, unchanged since 2026-06-08 — confirmed live
 * via `wrangler dev` + `curl -v` against this repo's own build, and via a
 * real request to https://datatug.app) 307-redirects such a request to a
 * canonicalized path that has already decoded `%2F` back into a literal
 * `/`, splitting the id into TWO real path segments before Angular's
 * router ever sees the URL. `query/:queryId` (exactly one param segment)
 * can never match that shape — confirmed unchanged all the way back past
 * `a7eaf10`, so no single commit introduced this; a folder-qualified query
 * id in a directly-loaded (not clicked-through) URL was always this
 * fragile.
 *
 * `QueryPageComponent` never reads this path segment's value at all —
 * `trackQueryParams()` resolves the real id exclusively from the `?id=`
 * query-string param, where a literal `/` is unambiguous RFC 3986
 * query-component syntax and survives every hop (browser, CDN redirect,
 * `HttpClient`) intact. So the route only needs to MATCH, regardless of how
 * many real segments the id ends up split across.
 */
describe('datatugProjectRoutes — "query" route (S158, NG04002 regression)', () => {
  function findQueryRoute(): Route {
    const route = datatugProjectRoutes.find(
      (r) => r.path === 'query' && !r.canMatch,
    );
    if (!route) {
      throw new Error('"query" route not found in datatugProjectRoutes');
    }
    return route;
  }

  it('is a literal "query" segment with a single wildcard child — NOT "query/:queryId" (exactly one segment)', () => {
    const route = findQueryRoute();
    expect(route.path).toBe('query');
    expect(route.children).toHaveLength(1);
    expect(route.children?.[0].path).toBe('**');
  });

  it("resolves its wildcard child's lazy import to QueryPageComponent", async () => {
    const route = findQueryRoute();
    const loadComponent = route.children?.[0].loadComponent;
    expect(loadComponent).toBeTruthy();
    if (!loadComponent) {
      throw new Error('"query" wildcard child loadComponent not found');
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const loaded: any = await loadComponent();
    expect(loaded?.name).toBe('QueryPageComponent');
  });

  // A trivial standalone component stands in for the real, DI-heavy
  // `QueryPageComponent` (already covered above: the real route entry's
  // `loadComponent` really does resolve to it) — these two tests are about
  // proving the SHAPE of the real route config (literal 'query' + a
  // wildcard child) actually matches, via Angular's own router, not about
  // re-testing `QueryPageComponent` itself.
  @Component({ selector: 'sneat-stub-query-page', template: '' })
  class StubQueryPageComponent {}

  function routeUnderTest(): Route {
    const real = findQueryRoute();
    return {
      path: real.path,
      children: [{ path: '**', component: StubQueryPageComponent }],
    };
  }

  it('matches a folder-qualified query id already split across multiple real path segments — the exact shape the Cloudflare 307 redirect produces by decoding "%2F"; "query/:queryId" never matched this', async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([routeUnderTest()])],
    });
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl('/query/artists/artists_with_albums');

    expect(harness.routeNativeElement).toBeTruthy();
  });

  it('still matches the normal single-segment, %2F-encoded form used by in-app navigation', async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([routeUnderTest()])],
    });
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl('/query/artists%2Fartists_with_albums');

    expect(harness.routeNativeElement).toBeTruthy();
  });
});

/**
 * S160 — NG04002 on every store/project, 100% reproducible (founder report,
 * 2026-09-10): `'servers'` used to be a bare `loadComponent` LEAF route, so
 * there was no route at all for `ServersPageComponent.goDbServer()`'s own
 * child navigation to `servers/db/:dbDriver/:dbServerId`
 * (`servers-routing.module.ts`'s `db/...` route, which loads
 * `DbserverPageComponent` — previously dead code, nothing imported that
 * module). Fixed by switching `'servers'` to `loadChildren` into
 * `ServersPageRoutingModule`, which already declares both routes.
 */
describe('datatugProjectRoutes — "servers" route (S160, NG04002 regression)', () => {
  function findServersRoute(): Route {
    const route = datatugProjectRoutes.find((r) => r.path === 'servers');
    if (!route) {
      throw new Error('"servers" route not found in datatugProjectRoutes');
    }
    return route;
  }

  it('is a "servers" segment with loadChildren — NOT a bare loadComponent leaf', () => {
    const route = findServersRoute();
    expect(route.path).toBe('servers');
    expect(route.loadChildren).toBeTruthy();
    expect(route.loadComponent).toBeFalsy();
  });

  it("loadChildren resolves to ServersPageRoutingModule, whose own routes cover both '' (the list) and 'db/:dbDriver/:dbServerId' (the detail page)", async () => {
    const route = findServersRoute();
    if (!route.loadChildren) {
      throw new Error('"servers" route has no loadChildren');
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const loaded: any = await route.loadChildren();
    expect(loaded).toBeTruthy();
    expect(loaded?.name).toBe('ServersPageRoutingModule');
  });

  // Trivial standalone stand-ins for the real, DI-heavy
  // `ServersPageComponent`/`DbserverPageComponent` — already covered above
  // (the real route entry's `loadChildren` really does resolve to
  // `ServersPageRoutingModule`). These two tests are about proving the
  // registered child routes actually MATCH real URLs through Angular's own
  // router, the same idiom the "query" route block above already uses.
  @Component({ selector: 'sneat-stub-servers-page', template: '' })
  class StubServersPageComponent {}

  @Component({ selector: 'sneat-stub-dbserver-page', template: '' })
  class StubDbServerPageComponent {}

  function routesUnderTest(): Routes {
    return [
      {
        path: 'servers',
        children: [
          { path: '', component: StubServersPageComponent },
          {
            path: 'db/:dbDriver/:dbServerId',
            component: StubDbServerPageComponent,
          },
        ],
      },
    ];
  }

  it("matches '/servers' (the list page)", async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter(routesUnderTest())],
    });
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl('/servers');

    expect(harness.routeNativeElement).toBeTruthy();
  });

  it("matches '/servers/db/sqlite3/<dbServerId>' (the detail page `goDbServer()` navigates to) — including the host-less placeholder id", async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter(routesUnderTest())],
    });
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl('/servers/db/sqlite3/-');

    expect(harness.routeNativeElement).toBeTruthy();
  });

  it("matches '/servers/db/sqlserver/<host:port>' too", async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter(routesUnderTest())],
    });
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl('/servers/db/sqlserver/localhost:1433');

    expect(harness.routeNativeElement).toBeTruthy();
  });
});

describe('public sample investigation routes', () => {
  it('matches sample Session and Incident details before the generic Sessions shell', () => {
    const sessionExample = datatugProjectRoutes.findIndex(
      (route) => route.path === 'sessions/examples/:exampleId',
    );
    const sessionShell = datatugProjectRoutes.findIndex(
      (route) => route.path === 'sessions',
    );
    const incidentExample = datatugProjectRoutes.findIndex(
      (route) => route.path === 'incidents/examples/:exampleId',
    );
    const incidentList = datatugProjectRoutes.findIndex(
      (route) => route.path === 'incidents',
    );
    expect(sessionExample).toBeGreaterThanOrEqual(0);
    expect(sessionExample).toBeLessThan(sessionShell);
    expect(incidentExample).toBeLessThan(incidentList);
    expect(datatugProjectRoutes[sessionExample].data).toEqual({
      section: 'sessions',
    });
    expect(datatugProjectRoutes[incidentExample].data).toEqual({
      section: 'incidents',
    });
  });

  it('keeps the public Incident example ahead of real nested project Incident pages', () => {
    const incidentExample = datatugProjectRoutes.findIndex(
      (route) => route.path === 'incidents/examples/:exampleId',
    );
    const incidentShell = datatugProjectRoutes.findIndex(
      (route) => route.path === 'incidents',
    );
    const children = datatugProjectRoutes[incidentShell].children ?? [];

    expect(incidentExample).toBeLessThan(incidentShell);
    expect(children.map((route) => route.path)).toEqual([
      'new',
      ':storeId/:incidentId/record',
      ':storeId/:incidentId',
      '',
    ]);
    expect(children.at(-1)?.pathMatch).toBe('full');
  });
});

describe('datatugProjectRoutes: the project-wide 404 does not shadow nested pages', () => {
  @Component({ template: '' })
  class StubComponent {}

  it('reaches env/:environmentId/db/... (not the 404 or the env redirect)', async () => {
    const reached: string[] = [];
    const stub = (path: string | undefined) => () => {
      reached.push(path ?? '');
      return StubComponent;
    };
    const config: Routes = datatugProjectRoutes.flatMap((route) => {
      if (route.path === '**')
        return [{ path: '**', loadComponent: stub('**') }];
      if (route.path === 'env/:environmentId')
        return [
          {
            path: route.path,
            children: [
              { path: '**', loadComponent: stub('env/:environmentId') },
            ],
          },
        ];
      if (route.redirectTo !== undefined) return [route];
      return [];
    });
    TestBed.configureTestingModule({ providers: [provideRouter(config)] });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(
      'env/local/db/chinook-local/table/Album?schema=',
    );
    expect(reached).toEqual(['env/:environmentId']);
  });

  it('keeps the bare env address redirecting to the environments page', () => {
    const redirect = datatugProjectRoutes.find((route) => route.path === 'env');
    expect(redirect).toMatchObject({
      pathMatch: 'full',
      redirectTo: 'environments',
    });
  });
});

describe('datatugProjectRoutes: redirects', () => {
  it('match their exact address only, so the project-wide 404 cannot answer the redirected remainder', () => {
    const redirects = datatugProjectRoutes.filter(
      (route) => route.redirectTo !== undefined,
    );
    expect(redirects.map((route) => route.path)).toEqual(
      expect.arrayContaining(['board', 'card', 'env', 'entity']),
    );
    for (const route of redirects)
      expect(route.pathMatch, String(route.path)).toBe('full');
  });
});

describe('the project page names of the short GitHub address', () => {
  // `…/<repo>/chat` is a page of the root project only because `chat` is in GITHUB_PROJECT_PAGE_NAMES; a page
  // missing from the list would read as a folder there (founder 2026-10-23, short project URLs).
  it('lists the first segment of every project route', () => {
    const firstSegments = datatugProjectRoutes
      .map((route) => route.path?.split('/')[0])
      .filter((segment): segment is string => !!segment && segment !== '**');
    expect(firstSegments.length).toBeGreaterThan(10);
    expect(
      firstSegments.filter(
        (segment) => !GITHUB_PROJECT_PAGE_NAMES.has(segment),
      ),
    ).toEqual([]);
    // The hand-off page, routed ahead of the project routes, is a page name too.
    expect(GITHUB_PROJECT_PAGE_NAMES.has('start-chat')).toBe(true);
  });
});

describe('session workspace Meanings routes', () => {
  it('serves every Meanings page inside a session', () => {
    const paths = sessionWorkspacePages.map((route) => route.path);
    for (const path of [
      'meanings',
      'meanings/new-entity',
      'meanings/entity',
      'meanings/new-field',
      'meanings/field',
    ])
      expect(paths).toContain(path);
  });

  it('redirects the old entities address to meanings inside a session', () => {
    const route = sessionWorkspacePages.find((r) => r.path === 'entities');
    expect(route).toMatchObject({ pathMatch: 'full', redirectTo: 'meanings' });
  });
});
