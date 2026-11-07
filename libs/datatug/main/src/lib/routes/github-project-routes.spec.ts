import { Location } from '@angular/common';
import { provideLocationMocks, SpyLocation } from '@angular/common/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  ActivatedRouteSnapshot,
  NavigationEnd,
  NavigationError,
  provideRouter,
  RedirectCommand,
  Router,
  Routes,
  UrlSegment,
  UrlSegmentGroup,
} from '@angular/router';
import { PRODUCT_PROFILE, PRODUCT_PROFILES } from '@datatug/product-profiles';
import { filter, firstValueFrom, of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DatatugStoreGithubService } from '../services/repo/datatug-store.service.github';
import { GithubProjectNotFoundError } from '../services/repo/github/github-project-reader.service';
import {
  GithubAddressCheck,
  GithubAddressNotices,
  GithubAddressProblemState,
  GithubDefaultBranchLookup,
} from './github-project-address-check';
import { GithubAddressProblemPageComponent } from './github-address-problem-page.component';
import { DatatugProjectRoutingModule } from './datatug-routing-proj';
import { datatugRoutes } from './datatug-routing.module';
import {
  githubAddressCanMatch,
  githubAddressMatcher,
  githubProjectMatcher,
  githubProjectRoutes,
  urlHasOutletGroup,
} from './github-project-routes';

// The short project route (design `demo-as-github-project.md` 3.4): a matcher route with the project pages as
// children that supplies `storeId` and `projectId`, the redirects of 3.4a, and the problem page.

@Component({ selector: 'sneat-stub-problem', template: '' })
class ProblemStub {}
@Component({ selector: 'sneat-stub-page', template: '' })
class PageStub {}
@Component({ selector: 'sneat-stub-legacy', template: '' })
class LegacyStub {}
@Component({ selector: 'sneat-stub-other', template: '' })
class OtherStub {}

const segments = (path: string): UrlSegment[] =>
  path
    .split('/')
    .filter(Boolean)
    .map((p) => {
      // `name;ref=value`: the matrix parameter the app's URL serializer makes of a GitHub project's `?ref=`.
      const [name, ...params] = p.split(';');
      return new UrlSegment(
        decodeURIComponent(name),
        Object.fromEntries(
          params.map(
            (kv) => kv.split('=').map(decodeURIComponent) as [string, string],
          ),
        ),
      );
    });

describe('githubProjectMatcher', () => {
  const run = (path: string) =>
    githubProjectMatcher(segments(path), {} as never, {} as never);

  it.each([
    // [path, consumed, storeId, projectId]
    [
      '/project/github.com/datatug/chinook-demo',
      4,
      'github.com',
      'chinook-demo@datatug@',
    ],
    [
      '/project/github.com/datatug/chinook-demo/chat',
      4,
      'github.com',
      'chinook-demo@datatug@',
    ],
    [
      '/project/github.com/Datatug/Chinook-Demo/queries',
      4,
      'github.com',
      'chinook-demo@datatug@',
    ],
    [
      '/project/github.com/o/r/tree/HEAD/demo-project-1/-/chat',
      8,
      'github.com',
      'r@o@demo-project-1',
    ],
    ['/project/github.com/o/r/tree/HEAD/datatug', 7, 'github.com', 'r@o'],
    [
      '/project/github.com/o/r/tree/v1.0.0/-/queries',
      7,
      'github.com',
      'r@o@@v1.0.0',
    ],
  ])(
    '%s consumes %i segments and supplies the canonical ids',
    (path, consumed, storeId, projectId) => {
      const result = run(path);
      expect(result?.consumed).toHaveLength(consumed);
      expect(result?.posParams?.['storeId'].path).toBe(storeId);
      expect(result?.posParams?.['projectId'].path).toBe(projectId);
    },
  );

  it.each([
    '/store/github.com/project/r@o@/chat',
    '/project/github.com/o',
    '/project/github.com/o/r/blob/main/x.txt',
    '/project/github.com/o/r/tree',
    '/project/gitlab.com/o/r',
    '/',
  ])('does not match %s', (path) => {
    expect(run(path)).toBeNull();
  });
});

describe('githubAddressMatcher', () => {
  const run = (path: string) =>
    githubAddressMatcher(segments(path), {} as never, {} as never);

  it('consumes the whole of every /project/github.com address, a project or not', () => {
    for (const path of [
      '/project/github.com',
      '/project/github.com/o',
      '/project/github.com/o/r/chat',
      '/project/github.com/o/r/tree',
    ]) {
      expect(run(path)?.consumed, path).toHaveLength(segments(path).length);
    }
  });

  it('matches nothing else', () => {
    for (const path of [
      '/',
      '/store/github.com/project/r@o@',
      '/project/gitlab.com/o/r',
      '/projects/github.com/o',
    ]) {
      expect(run(path), path).toBeNull();
    }
  });
});

describe('the routes as registered', () => {
  it('are two matcher routes, ahead of the store routes in the datatug-main route table', () => {
    expect(githubProjectRoutes).toHaveLength(2);
    expect(githubProjectRoutes.map((r) => r.matcher)).toEqual([
      githubAddressMatcher,
      githubProjectMatcher,
    ]);
    const at = datatugRoutes.indexOf(githubProjectRoutes[0]);
    expect(at).toBeGreaterThan(-1);
    expect(datatugRoutes.slice(at, at + 2)).toEqual(githubProjectRoutes);
    expect(at).toBeLessThan(
      datatugRoutes.findIndex((r) => r.path === 'store/:storeId'),
    );
  });

  it('the project route is lazy, has the project pages as children, and has no component of its own', () => {
    const route = githubProjectRoutes[1];
    expect(route.loadChildren).toBeTypeOf('function');
    expect(route.component).toBeUndefined();
    expect(route.loadComponent).toBeUndefined();
    expect(route.path).toBeUndefined();
  });

  it('load the problem page and the project pages lazily, and nothing else', async () => {
    const [problem, project] = githubProjectRoutes;
    expect(await (problem.loadComponent as () => Promise<unknown>)()).toBe(
      GithubAddressProblemPageComponent,
    );
    expect(await (project.loadChildren as () => Promise<unknown>)()).toBe(
      DatatugProjectRoutingModule,
    );
  });

  it('the old form is untouched: its route is still there, with no redirect', () => {
    const old = datatugRoutes.find((r) => r.path === 'store/:storeId');
    expect(old).toBeDefined();
    expect(old?.redirectTo).toBeUndefined();
  });

  it('guards the shared project route and exposes Access, Meanings, Shipping, Boards, Watch, Incident, query, Check, Detective and session children', () => {
    const shared = datatugRoutes.find(
      (r) => r.path === 'space/:spaceId/store/:storeId/project/:projectId',
    );
    expect(shared?.canMatch).toHaveLength(1);
    expect(shared?.children?.map((r) => r.path)).toEqual([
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
    const childPaths = shared?.children?.map((route) => route.path) ?? [];
    const watchPaths = childPaths.filter(
      (path) => path === 'watch' || path?.startsWith('watch/'),
    );
    expect(watchPaths).toEqual(['watch/new', 'watch/:watchId', 'watch']);
    expect(new Set(watchPaths).size).toBe(watchPaths.length);
    expect(
      ['', 'overview', 'sources/:sourceId'].every(
        (path) =>
          typeof shared?.children?.find((route) => route.path === path)
            ?.loadComponent === 'function',
      ),
    ).toBe(true);
    expect(
      shared?.children?.find((route) => route.path === 'shipping'),
    ).toMatchObject({
      pathMatch: 'full',
      redirectTo: 'sources/shipping-working-copy',
    });
    const queryChildren = shared?.children?.find(
      (route) => route.path === 'query',
    )?.children;
    expect(queryChildren).toHaveLength(2);
    expect(queryChildren?.[0].path).toBe('');
    const savedQueryRoute = queryChildren?.[1];
    if (!savedQueryRoute?.matcher)
      throw new Error('The saved-query UrlMatcher is required.');
    expect(savedQueryRoute.path).toBeUndefined();
    const nested = [
      new UrlSegment('artists', {}),
      new UrlSegment('artists_with_albums', {}),
    ];
    const matched = savedQueryRoute.matcher(
      nested,
      new UrlSegmentGroup(nested, {}),
      savedQueryRoute,
    );
    expect(matched?.consumed).toEqual(nested);
    expect(matched?.posParams?.['queryId'].path).toBe(
      'artists/artists_with_albums',
    );
    const invalid = [new UrlSegment('..', {})];
    expect(
      savedQueryRoute.matcher(
        invalid,
        new UrlSegmentGroup(invalid, {}),
        savedQueryRoute,
      ),
    ).toBeNull();
    expect(shared?.loadChildren).toBeUndefined();
    expect(shared?.redirectTo).toBeUndefined();
  });

  it('retains the ordered route table with the shared metadata route before private stores', () => {
    expect(
      datatugRoutes
        .filter((r) => !githubProjectRoutes.includes(r))
        .map((r) => r.path),
    ).toEqual([
      'postmortems/shared',
      'native-check-status/:recoveryId',
      'store/:storeId/native-check-status/:recoveryId',
      'graph-return/:returnId',
      'team/:teamId',
      'teams',
      'settings',
      'stories/:storyId/v/:revision/cases/:chapter',
      'my/work',
      'new-project',
      'github/callback',
      '',
      'home',
      'incidents',
      'incidents/new',
      'incidents/:storeId/:incidentId/record',
      'incidents/:storeId/:incidentId',
      'my',
      'my/cloud-logs/recovery',
      'my/cloud-logs',
      'explore-vault',
      'signed-out',
      'space/:spaceId/store/:storeId/project/:projectId',
      'store/:storeId',
      'agent',
    ]);
  });
});

describe('navigating to a short address', () => {
  let summary: ReturnType<typeof vi.fn>;
  let branch: ReturnType<typeof vi.fn>;
  let notice: ReturnType<typeof vi.fn>;

  /** The real matchers and guard; the lazy parts replaced by stubs that report what the router gave them. */
  async function visit(
    url: string,
    options: {
      profile?: keyof typeof PRODUCT_PROFILES;
      lookup?: unknown;
      summaryResult?: () => unknown;
      children?: Routes;
    } = {},
  ) {
    branch = vi.fn(
      async () => options.lookup ?? { kind: 'found', branch: 'main' },
    );
    notice = vi.fn();
    summary = vi.fn(options.summaryResult ?? (() => of({ id: 'x' })));
    const routes: Routes = [
      {
        ...githubProjectRoutes[0],
        loadComponent: () => ProblemStub,
      },
      {
        ...githubProjectRoutes[1],
        loadChildren: () =>
          options.children ??
          ([
            { path: 'chat', component: PageStub },
            { path: 'queries', component: PageStub },
            { path: 'quick-search', component: PageStub },
            { path: 'query', component: PageStub },
            { path: '', component: PageStub },
          ] as Routes),
      },
      { path: 'store/:storeId/project/:projectId/chat', component: LegacyStub },
      { path: 'store/:storeId/project/:projectId', component: LegacyStub },
      { path: '**', component: OtherStub },
    ];
    TestBed.configureTestingModule({
      providers: [
        {
          provide: PRODUCT_PROFILE,
          useValue: PRODUCT_PROFILES[options.profile ?? 'datatug'],
        },
        { provide: GithubDefaultBranchLookup, useValue: { lookup: branch } },
        {
          provide: GithubAddressNotices,
          useValue: { defaultBranchUnknown: notice },
        },
        {
          provide: DatatugStoreGithubService,
          useValue: { getProjectSummary: summary },
        },
        provideRouter(routes),
      ],
    });
    const router = TestBed.inject(Router);
    const ok = await router.navigateByUrl(url);
    let leaf: ActivatedRouteSnapshot = router.routerState.snapshot.root;
    while (leaf.firstChild) leaf = leaf.firstChild;
    return {
      ok,
      url: router.url,
      component: leaf.component,
      storeId: leaf.paramMap.get('storeId'),
      projectId: leaf.paramMap.get('projectId'),
      routePath: leaf.routeConfig?.path,
      problem: TestBed.inject(GithubAddressProblemState).problem(),
    };
  }

  beforeEach(() => TestBed.resetTestingModule());

  it.each([
    ['/project/github.com/o/r;ref=feature%2Fx/d', 'r@o@d@feature/x'],
    ['/project/github.com/o/r;ref=feature%2Fx/d/-/queries', 'r@o@d@feature/x'],
    ['/project/github.com/o/r;ref=v1/d', 'r@o@d@v1'],
  ])(
    '%s opens at its own address, with no redirect (founder 2026-10-23)',
    async (url, projectId) => {
      const result = await visit(url);
      expect(result.url).toBe(url);
      expect(result.projectId).toBe(projectId);
    },
  );

  it.each([
    [
      '/project/github.com/datatug/datatug-demo-project;ref=project-cards/demo-project-1/-/card/customer',
      'card/:cardId',
    ],
    [
      '/project/github.com/datatug/datatug-demo-project;ref=project-cards/demo-project-1/-/cards/new',
      'cards/new',
    ],
    [
      '/project/github.com/datatug/datatug-demo-project;ref=project-cards/demo-project-1/-/cards',
      'cards',
    ],
    [
      '/project/github.com/datatug/datatug-demo-project;ref=project-cards/demo-project-1/-/board/shipping',
      'board/:board',
    ],
    ['/project/github.com/datatug/chinook-demo/card/customer', 'card/:cardId'],
  ])(
    '%s reaches the %s page of the real project routes',
    async (url, routePath) => {
      const { datatugProjectRoutes } = await import('./datatug-routing-proj');
      const stub = (routes: Routes): Routes =>
        routes.map((r) =>
          r.redirectTo !== undefined
            ? r
            : { path: r.path, data: r.data, component: PageStub },
        );
      const result = await visit(url, { children: stub(datatugProjectRoutes) });
      expect(result.ok).toBe(true);
      expect(result.routePath).toBe(routePath);
    },
  );

  it.each([
    ['/project/github.com/datatug/chinook-demo', 'chinook-demo@datatug@'],
    ['/project/github.com/datatug/chinook-demo/chat', 'chinook-demo@datatug@'],
    [
      '/project/github.com/datatug/chinook-demo/queries',
      'chinook-demo@datatug@',
    ],
    ['/project/github.com/o/r/demo-project-1/-/chat', 'r@o@demo-project-1'],
    ['/project/github.com/o/r/datatug', 'r@o'],
    ['/project/github.com/o/r;ref=v1.0.0/queries', 'r@o@@v1.0.0'],
  ])(
    '%s opens the project pages as children, with storeId and projectId %s',
    async (url, projectId) => {
      const result = await visit(url);
      expect(result.ok).toBe(true);
      expect(result.url).toBe(url);
      expect(result.component).toBe(PageStub);
      expect(result.storeId).toBe('github.com');
      expect(result.projectId).toBe(projectId);
    },
  );

  it('cold-opens a private Cloud address without anonymous manifest or branch reads', async () => {
    const result = await visit(
      '/project/github.com/o/r/folder/-/queries?projectApi=cloud&branch=work',
      {
        summaryResult: () => throwError(() => new Error('private repository')),
      },
    );
    expect(result.component).toBe(PageStub);
    expect(result.projectId).toBe('r@o@folder');
    expect(summary).not.toHaveBeenCalled();
    expect(branch).not.toHaveBeenCalled();
  });
  it.each([
    'projectApi=other&branch=work',
    'projectApi=cloud',
    'projectApi=cloud&projectApi=local&branch=work',
  ])(
    'refuses malformed Cloud transport %s without anonymous fallback',
    async (query) => {
      const result = await visit(`/project/github.com/o/r/queries?${query}`);
      expect(result.component).toBe(ProblemStub);
      expect(summary).not.toHaveBeenCalled();
      expect(branch).not.toHaveBeenCalled();
    },
  );

  it('the old form opens as before, with no redirect and no question asked of GitHub', async () => {
    const result = await visit(
      '/store/github.com/project/chinook-demo@datatug@/chat',
    );
    expect(result.url).toBe(
      '/store/github.com/project/chinook-demo@datatug@/chat',
    );
    expect(result.component).toBe(LegacyStub);
    expect(summary).not.toHaveBeenCalled();
    expect(branch).not.toHaveBeenCalled();
  });

  describe('every spelling redirects to the canonical address, keeping the page, the query and the fragment', () => {
    it.each([
      [
        '/project/github.com/Datatug/Chinook-Demo',
        '/project/github.com/datatug/chinook-demo',
      ],
      [
        '/project/github.com/Datatug/Chinook-Demo/chat?lang=ru&x=1#top',
        '/project/github.com/datatug/chinook-demo/chat?lang=ru&x=1#top',
      ],
      [
        '/project/github.com/o/r.git/queries?order-tags-by=count',
        '/project/github.com/o/r/queries?order-tags-by=count',
      ],
      ['/project/github.com/o/r/chat?x=1', '/project/github.com/o/r/chat?x=1'],
      ['/project/github.com/o/r', '/project/github.com/o/r'],
      [
        '/project/github.com/o/r/blob/v1/dir/datatug-project.json',
        '/project/github.com/o/r;ref=v1/dir',
      ],
      [
        '/project/github.com/o/r;ref=main/dir/-/chat?a=1&a=2#f',
        '/project/github.com/o/r/dir/-/chat?a=1&a=2#f',
      ],
    ])('%s -> %s', async (typed, canonical) => {
      const result = await visit(typed);
      expect(result.url).toBe(canonical);
      expect(result.component).toBe(PageStub);
    });
  });

  describe('letter case: the fixed segments match in any case and redirect to the lower-case address (review B1)', () => {
    it.each([
      [
        '/Project/GitHub.com/datatug/chinook-demo/Chat',
        '/project/github.com/datatug/chinook-demo/chat',
      ],
      [
        '/PROJECT/github.com/datatug/chinook-demo/chat?lang=ru',
        '/project/github.com/datatug/chinook-demo/chat?lang=ru',
      ],
      [
        '/project/github.com/datatug/chinook-demo/Chat?x=1#top',
        '/project/github.com/datatug/chinook-demo/chat?x=1#top',
      ],
      [
        '/project/github.com/datatug/chinook-demo/Tree/HEAD/-/chat',
        '/project/github.com/datatug/chinook-demo/chat',
      ],
      [
        '/project/github.com/datatug/chinook-demo/Tree/HEAD/-/Chat?a=1&a=2',
        '/project/github.com/datatug/chinook-demo/chat?a=1&a=2',
      ],
      [
        '/project/github.com/datatug/chinook-demo/Queries',
        '/project/github.com/datatug/chinook-demo/queries',
      ],
    ])(
      '%s -> %s, through one redirect, never to a route that matches nothing',
      async (typed, canonical) => {
        const result = await visit(typed);
        expect(result.ok).toBe(true);
        expect(result.url).toBe(canonical);
        expect(result.component).toBe(PageStub);
        expect(result.projectId).toBe('chinook-demo@datatug@');
      },
    );
  });

  describe('a folder with parentheses stays that folder through a redirect (review minor 3)', () => {
    it('a letter-case redirect', async () => {
      const result = await visit(
        '/project/github.com/Acme/demo/tree/HEAD/a%28b%29/-/queries',
      );
      expect(result.url).toBe(
        '/project/github.com/acme/demo/a%28b%29/-/queries',
      );
      expect(result.component).toBe(PageStub);
      expect(result.projectId).toBe('demo@acme@a(b)');
    });

    it('a default-branch redirect, query and fragment kept', async () => {
      const result = await visit(
        '/project/github.com/o/r;ref=main/a%28b%29/-/queries?x=1#f',
      );
      expect(result.url).toBe(
        '/project/github.com/o/r/a%28b%29/-/queries?x=1#f',
      );
      expect(result.component).toBe(PageStub);
      expect(result.projectId).toBe('r@o@a(b)');
    });

    it('an unmatched closing parenthesis, and a folder that is only parentheses', async () => {
      for (const folder of ['a%29b', '%28%29']) {
        const result = await visit(
          `/project/github.com/O/r/tree/HEAD/${folder}/-/queries`,
        );
        expect(result.projectId, folder).toBe(
          `r@o@${decodeURIComponent(folder)}`,
        );
        TestBed.resetTestingModule();
      }
    });
  });

  it.each([
    ['/project/github.com/o/r/', '/project/github.com/o/r'],
    ['/project/github.com/o/r/chat/', '/project/github.com/o/r/chat'],
  ])(
    'a trailing slash (%s) is dropped by the router: the canonical address %s opens, with no second navigation',
    async (typed, canonical) => {
      const result = await visit(typed);
      expect(result.url).toBe(canonical);
      expect(result.component).toBe(PageStub);
      expect(result.projectId).toBe('r@o@');
    },
  );

  describe('what is not supported shows a page that says so, at the address as typed', () => {
    it.each([
      ['/project/github.com/o/r/blob/main/dir/file.txt', 'file-link'],
      ['/project/github.com/o/r/tree/HEAD/a@b', 'at-sign-not-supported'],
      [
        '/project/github.com/o/r/blob/main/a/-/datatug-project.json',
        'dash-directory-not-supported',
      ],
      ['/project/github.com/o', 'not-a-project-address'],
    ])('%s (%s)', async (url, reason) => {
      const result = await visit(url);
      expect(result.url).toBe(url);
      expect(result.component).toBe(ProblemStub);
      expect(result.problem).toEqual({ kind: 'unsupported', reason });
      expect(summary).not.toHaveBeenCalled();
    });

    it('no project file: "No DataTug project here"', async () => {
      const result = await visit('/project/github.com/o/r;ref=feature/x', {
        summaryResult: () =>
          throwError(() => new GithubProjectNotFoundError('x', 'missing')),
      });
      expect(result.component).toBe(ProblemStub);
      expect(result.url).toBe('/project/github.com/o/r;ref=feature/x');
      expect(result.problem).toEqual({
        kind: 'not-found',
        owner: 'o',
        repo: 'r',
        ref: 'feature',
        folder: 'x',
        moved: false,
      });
    });
  });

  it('a refused default-branch lookup leaves the address as typed, tells the visit, and opens the project', async () => {
    const result = await visit('/project/github.com/o/r;ref=main/dir/-/chat', {
      lookup: { kind: 'refused' },
    });
    expect(result.url).toBe('/project/github.com/o/r;ref=main/dir/-/chat');
    expect(result.component).toBe(PageStub);
    expect(result.projectId).toBe('r@o@dir@main');
    expect(notice).toHaveBeenCalledWith('o', 'r', 'main');
  });

  describe('Quick Search owns q while chat questions remain private', () => {
    it.each([
      [
        '/project/github.com/acme/demo/quick-search?q=customer&msg=private',
        '/project/github.com/acme/demo/quick-search?q=customer',
      ],
      [
        '/project/github.com/acme/demo;ref=main/dir/-/quick-search?q=customer',
        '/project/github.com/acme/demo/dir/-/quick-search?q=customer',
      ],
      [
        '/PROJECT/GITHUB.COM/acme/demo/QUICK-SEARCH?q=customer',
        '/project/github.com/acme/demo/quick-search?q=customer',
      ],
    ])(
      'preserves actual query through the real guard: %s',
      async (from, to) => {
        const result = await visit(from);
        expect(result.url).toBe(to);
        expect(result.component).toBe(PageStub);
        const router = TestBed.inject(Router);
        await router.navigateByUrl(
          '/project/github.com/acme/demo/quick-search?q=order',
        );
        expect(router.url).toBe(
          '/project/github.com/acme/demo/quick-search?q=order',
        );
      },
    );
    it('preserves q on a registered cloud project without probing anonymous GitHub', async () => {
      const url =
        '/project/github.com/o/r/folder/-/quick-search?projectApi=cloud&branch=work&q=customer&msg=private';
      const result = await visit(url);
      expect(result.url).toBe(url.replace('&msg=private', ''));
      expect(summary).not.toHaveBeenCalled();
      expect(branch).not.toHaveBeenCalled();
    });
    it('retains q and required queryType at the exact unsaved editor through real route normalization', async () => {
      const address =
        '/project/github.com/acme/demo/sql-lessons/-/query?' +
        new URLSearchParams({
          q: "SELECT '+ & # %';",
          queryType: 'sql',
          connection: 'teaching',
          run: '1',
        });
      const result = await visit(address);
      const router = TestBed.inject(Router);
      const parsed = router.parseUrl(result.url);
      expect(parsed.queryParams['q']).toBe("SELECT '+ & # %';");
      expect(parsed.queryParams['queryType']).toBe('sql');
      expect(result.component).toBe(PageStub);
    });
    it.each([
      'quick-searching',
      'quick-search/extra',
      'quick-seаrch',
      'chat',
      'queries',
    ])('does not preserve q for lookalike or other page %s', async (page) => {
      const result = await visit(
        '/project/github.com/acme/demo/' + page + '?q=private&msg=private',
      );
      expect(result.url).not.toMatch(/[?&](q|msg)=/);
    });
  });

  // review r2, B1: whatever the inline script of the app concluded about an address, the question must not survive
  // in an address the short route matches. The route is the safety net: one redirect to the same address without
  // `msg` and `q`, everything else kept.
  describe('a question never stays in a short address (review r2, B1)', () => {
    const FRAGMENT_AND_X = 'x=1&y=2#frag';
    it.each([
      // [typed, what the address becomes]
      [
        '/project/github.com/acme/demo/queries?msg=Q&' + FRAGMENT_AND_X,
        '/project/github.com/acme/demo/queries?x=1&y=2#frag',
      ],
      [
        '/project/github.com/acme/demo/queries?q=Q',
        '/project/github.com/acme/demo/queries',
      ],
      [
        '/project/github.com/acme/demo/queries?msg=Q&q=R',
        '/project/github.com/acme/demo/queries',
      ],
      [
        '/project/github.com/acme/demo/queries?msg=',
        '/project/github.com/acme/demo/queries',
      ],
      [
        '/project/github.com/acme/demo/queries?msg=A&msg=B&x=1',
        '/project/github.com/acme/demo/queries?x=1',
      ],
      ['/project/github.com/acme/demo?msg=Q', '/project/github.com/acme/demo'],
      [
        '/project/github.com/acme/demo/chat?msg=Q&lang=ru',
        '/project/github.com/acme/demo/chat?lang=ru',
      ],
      [
        '/project/github.com/acme/demo/dir/-/chat?msg=Q',
        '/project/github.com/acme/demo/dir/-/chat',
      ],
      // other spellings of the same path, which the router's parser reads as the address
      [
        '//project/github.com/acme/demo/queries?msg=Q',
        '/project/github.com/acme/demo/queries',
      ],
      [
        '///project/github.com/acme/demo/queries?msg=Q&x=1',
        '/project/github.com/acme/demo/queries?x=1',
      ],
      [
        '/(project/github.com/acme/demo/queries)?msg=Q',
        '/project/github.com/acme/demo/queries',
      ],
      [
        '//project/github.com/acme/demo/chat?msg=Q',
        '/project/github.com/acme/demo/chat',
      ],
      [
        '/(project/github.com/acme/demo/chat)?msg=Q',
        '/project/github.com/acme/demo/chat',
      ],
      // not the canonical spelling, a redirect of its own: the question goes in the first step
      [
        '/Project/GitHub.com/Acme/Demo/Queries?msg=Q#f',
        '/project/github.com/acme/demo/queries#f',
      ],
      [
        '/project/github.com/acme/demo;ref=main/dir/-/queries?msg=Q',
        '/project/github.com/acme/demo/dir/-/queries',
      ],
      // an address that says there is a problem
      [
        '/project/github.com/acme/demo/blob/main/x.txt?msg=Q',
        '/project/github.com/acme/demo/blob/main/x.txt',
      ],
      ['/project/github.com/acme?msg=Q&x=1', '/project/github.com/acme?x=1'],
      // a name that only looks like the parameter is not it
      [
        '/project/github.com/acme/demo/queries?MSG=Q&msgx=1&xq=2',
        '/project/github.com/acme/demo/queries?MSG=Q&msgx=1&xq=2',
      ],
    ])('%s -> %s', async (typed, becomes) => {
      const result = await visit(typed);
      expect(result.ok).toBe(true);
      expect(result.url).toBe(becomes);
      expect(result.url).not.toMatch(/[?&](msg|q)(=|&|#|$)/);
    });

    it('asks GitHub nothing before the question is out of the address', async () => {
      const result = await visit(
        '//project/github.com/acme/demo;ref=main/dir/-/queries?msg=Q',
      );
      expect(result.url).toBe('/project/github.com/acme/demo/dir/-/queries');
      // once, for the address that is left: the default branch, and the project file
      expect(branch).toHaveBeenCalledTimes(1);
      expect(summary).toHaveBeenCalledTimes(1);
    });

    it('also for a navigation inside the app, which never puts the question in the address bar or the history', async () => {
      const first = await visit('/project/github.com/acme/demo/chat');
      expect(first.url).toBe('/project/github.com/acme/demo/chat');
      const router = TestBed.inject(Router);
      const urls: string[] = [];
      router.events.subscribe(() => urls.push(router.url));
      await router.navigateByUrl(
        '/project/github.com/acme/demo/queries?msg=Q#f',
      );
      expect(router.url).toBe('/project/github.com/acme/demo/queries#f');
      // and nothing the router did in between had the question: the URL it had was always the one from before
      expect(urls.filter((u) => /msg|Q/.test(u))).toEqual([]);
      await router.navigate(
        ['/project', 'github.com', 'acme', 'demo', 'queries'],
        {
          queryParams: { q: 'Q', x: '1' },
        },
      );
      expect(router.url).toBe('/project/github.com/acme/demo/queries?x=1');
    });

    it('the Incidentius profile, which has no short route, is as before: this route does not touch its query', async () => {
      const result = await visit(
        '/project/github.com/acme/demo/queries?msg=Q',
        {
          profile: 'incidentius',
        },
      );
      expect(result.component).toBe(OtherStub);
      expect(result.url).toBe('/project/github.com/acme/demo/queries?msg=Q');
    });
  });

  // Back, Forward and the first navigation of the page: the browser, not the router, put the address there, question
  // and all. The router writes the address only when the navigation it redirects to commits (after the project
  // check, the lazy pages and their guards), so the question must be taken out of the address bar and the history
  // entry when the guard sees it, not then. On a slow machine the commit came after the e2e spec's 1.5 s window.
  describe('a question the browser put in the address leaves it at once, not when the redirect commits', () => {
    /** The page's guard waits for `open`; `asked` resolves when the router has reached it. */
    let gate: { asked: Promise<void>; open: (ok: boolean) => void };

    function newGate() {
      let open!: (ok: boolean) => void;
      let asked!: () => void;
      const opened = new Promise<boolean>((resolve) => (open = resolve));
      gate = { asked: new Promise<void>((resolve) => (asked = resolve)), open };
      return () => {
        asked();
        return opened;
      };
    }

    async function openAt(typed: string) {
      summary = vi.fn(() => of({ id: 'x' }));
      branch = vi.fn(async () => ({ kind: 'found', branch: 'main' }));
      const slowPage = newGate();
      TestBed.configureTestingModule({
        providers: [
          { provide: PRODUCT_PROFILE, useValue: PRODUCT_PROFILES.datatug },
          { provide: GithubDefaultBranchLookup, useValue: { lookup: branch } },
          {
            provide: GithubAddressNotices,
            useValue: { defaultBranchUnknown: vi.fn() },
          },
          {
            provide: DatatugStoreGithubService,
            useValue: { getProjectSummary: summary },
          },
          provideLocationMocks(),
          provideRouter([
            ...githubProjectRoutes.map((r, i) =>
              i === 0
                ? { ...r, loadComponent: () => ProblemStub }
                : {
                    ...r,
                    loadChildren: () =>
                      [
                        { path: 'chat', component: PageStub },
                        // the time the real page takes to load and to be allowed: until the test opens the gate
                        {
                          path: 'queries',
                          component: PageStub,
                          canActivate: [slowPage],
                        },
                      ] as Routes,
                  },
            ),
            { path: '**', component: OtherStub },
          ]),
        ],
      });
      const location = TestBed.inject(Location) as unknown as SpyLocation;
      location.setInitialPath(typed);
      const router = TestBed.inject(Router);
      router.initialNavigation();
      await firstValueFrom(
        router.events.pipe(filter((e) => e instanceof NavigationEnd)),
      );
      return { location, router };
    }

    const ended = (router: Router) =>
      firstValueFrom(
        router.events.pipe(
          filter(
            (e) => e instanceof NavigationEnd || e instanceof NavigationError,
          ),
        ),
      );

    beforeEach(() => TestBed.resetTestingModule());

    it('Back or Forward to a short address with a question', async () => {
      const { location, router } = await openAt(
        '/project/github.com/acme/demo/chat',
      );
      // what the e2e spec does: the browser goes to an entry with a question, and tells the router so
      location.go('/project/github.com/acme/demo/queries?msg=Q&x=1');
      const done = ended(router);
      location.simulateUrlPop(location.path());
      await gate.asked;
      // the navigation the guard redirected to is still under way, and the question is already out
      expect(location.path()).toBe('/project/github.com/acme/demo/queries?x=1');
      gate.open(true);
      await done;
      expect(router.url).toBe('/project/github.com/acme/demo/queries?x=1');
      expect(location.path()).toBe('/project/github.com/acme/demo/queries?x=1');
      // the entry was replaced, not followed by another one: Back leads to the page before
      location.back();
      expect(location.path()).toBe('/project/github.com/acme/demo/chat');
    });

    it('the first navigation of the page, fragment and other parameters kept', async () => {
      const typed = '/project/github.com/acme/demo/queries?x=1&msg=Q&q=R#f';
      const opened = openAt(typed);
      await gate.asked;
      const location = TestBed.inject(Location) as unknown as SpyLocation;
      expect(location.path()).toBe(
        '/project/github.com/acme/demo/queries?x=1#f',
      );
      gate.open(true);
      const { router } = await opened;
      expect(router.url).toBe('/project/github.com/acme/demo/queries?x=1#f');
      expect(location.path()).toBe(
        '/project/github.com/acme/demo/queries?x=1#f',
      );
    });

    it('an in-app navigation leaves the entry of the page it starts from alone', async () => {
      const { location, router } = await openAt(
        '/project/github.com/acme/demo/chat',
      );
      const changes = location.urlChanges.length;
      const done = ended(router);
      void router.navigateByUrl(
        '/project/github.com/acme/demo/queries?msg=Q&x=1',
      );
      await gate.asked;
      expect(location.path()).toBe('/project/github.com/acme/demo/chat');
      gate.open(true);
      await done;
      expect(location.urlChanges.slice(changes)).toEqual([
        '/project/github.com/acme/demo/queries?x=1',
      ]);
      location.back();
      expect(location.path()).toBe('/project/github.com/acme/demo/chat');
    });
  });

  // review r2, minor 3: the router reads `(b)` in `a(b)` as an outlet group and drops it, and what follows, so the
  // address would open folder `a`, silently. It is not an address of a project; say so.
  describe('an address with an outlet group shows the unsupported-address page (review r2, minor 3)', () => {
    /** The page's first navigation, as the browser's address bar has it (the router reads it from Location). */
    async function openAt(
      typed: string,
      profile: 'datatug' | 'incidentius' = 'datatug',
    ) {
      summary = vi.fn(() => of({ id: 'x' }));
      branch = vi.fn(async () => ({ kind: 'found', branch: 'main' }));
      TestBed.configureTestingModule({
        providers: [
          { provide: PRODUCT_PROFILE, useValue: PRODUCT_PROFILES[profile] },
          { provide: GithubDefaultBranchLookup, useValue: { lookup: branch } },
          {
            provide: GithubAddressNotices,
            useValue: { defaultBranchUnknown: vi.fn() },
          },
          {
            provide: DatatugStoreGithubService,
            useValue: { getProjectSummary: summary },
          },
          provideLocationMocks(),
          provideRouter([
            ...githubProjectRoutes.map((r, i) =>
              i === 0
                ? { ...r, loadComponent: () => ProblemStub }
                : {
                    ...r,
                    loadChildren: () =>
                      [
                        { path: 'queries', component: PageStub },
                        { path: '', component: PageStub },
                      ] as Routes,
                  },
            ),
            { path: '**', component: OtherStub },
          ]),
        ],
      });
      (TestBed.inject(Location) as unknown as SpyLocation).setInitialPath(
        typed,
      );
      const router = TestBed.inject(Router);
      router.initialNavigation();
      await firstValueFrom(
        router.events.pipe(
          filter(
            (e) => e instanceof NavigationEnd || e instanceof NavigationError,
          ),
        ),
      );
      let leaf: ActivatedRouteSnapshot = router.routerState.snapshot.root;
      while (leaf.firstChild) leaf = leaf.firstChild;
      return {
        url: router.url,
        component: leaf.component,
        projectId: leaf.paramMap.get('projectId'),
        problem: TestBed.inject(GithubAddressProblemState).problem(),
        location: TestBed.inject(Location).path(),
      };
    }

    it.each([
      '/project/github.com/acme/demo/a(b)/-/queries',
      '/project/github.com/acme/demo/a(b)',
      '/project/github.com/acme/demo/a(b)/-/chat',
      '/project/github.com/acme/demo/queries(b)',
      '/project/github.com/acme/demo(b)',
    ])('%s, opened as the browser has it', async (typed) => {
      const result = await openAt(typed);
      expect(result.component).toBe(ProblemStub);
      expect(result.problem?.kind).toBe('unsupported');
      expect(summary).not.toHaveBeenCalled();
      expect(branch).not.toHaveBeenCalled();
    });

    it('with a question in the query, the address the router ends with has none (the parser drops the query with the rest)', async () => {
      const result = await openAt(
        '/project/github.com/acme/demo/a(b)/-/queries?msg=Q&x=1',
      );
      expect(result.url).not.toMatch(/msg|Q/);
      expect(result.location).not.toMatch(/msg|Q/);
      expect(result.component).toBe(ProblemStub);
    });

    it.each([
      '/(project/github.com/acme/demo/queries)',
      '//project/github.com/acme/demo/queries',
      '/project/github.com/acme/demo/queries',
      '/project/github.com/acme/demo/a%28b%29/-/queries',
    ])(
      '%s has none: a path written as one group at the root is the path, and an encoded parenthesis is a character',
      async (typed) => {
        const result = await openAt(typed);
        expect(result.component).toBe(PageStub);
      },
    );

    it('a folder with encoded parentheses is still that folder', async () => {
      const result = await visit(
        '/project/github.com/acme/demo/a%28b%29/-/queries',
      );
      expect(result.component).toBe(PageStub);
      expect(result.projectId).toBe('demo@acme@a(b)');
    });

    describe('the address as typed counts only when it is the address of this navigation', () => {
      const router = () => TestBed.inject(Router);
      const stand = (current: string, typed: string) => {
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({ providers: [provideRouter([])] });
        const r = router();
        vi.spyOn(r, 'getCurrentNavigation').mockReturnValue({
          extractedUrl: r.parseUrl(typed),
        } as never);
        return urlHasOutletGroup(r, { path: () => current });
      };
      beforeEach(() => TestBed.resetTestingModule());

      it('the browser shows a group the router dropped', () => {
        expect(
          stand(
            '/project/github.com/o/r/a(b)/-/queries',
            '/project/github.com/o/r/a(b)/-/queries',
          ),
        ).toBe(true);
      });
      it('the browser shows another address (an in-app navigation is on its way): its URL has no group', () => {
        expect(
          stand(
            '/project/github.com/o/r/a(b)/-/queries',
            '/project/github.com/o/r/queries',
          ),
        ).toBe(false);
      });
      it('a named group is in the URL tree, whatever the browser shows (the router cannot match it, and fails, as before)', () => {
        for (const typed of [
          '/project/github.com/o/r/chat(menu:x)',
          '/project/github.com/o/r(menu:x)',
        ]) {
          expect(stand('/', typed), typed).toBe(true);
        }
      });
      it('the address in the browser has none', () => {
        expect(
          stand(
            '/project/github.com/o/r/queries',
            '/project/github.com/o/r/queries',
          ),
        ).toBe(false);
      });
      it('a navigation that is not under way has none', () => {
        TestBed.configureTestingModule({ providers: [provideRouter([])] });
        expect(urlHasOutletGroup(router(), { path: () => '/a(b)' })).toBe(
          false,
        );
      });
    });

    it('the Incidentius profile does not have it either', async () => {
      const result = await openAt(
        '/project/github.com/acme/demo/a(b)/-/queries',
        'incidentius',
      );
      expect(result.component).toBe(OtherStub);
    });
  });

  // review r2, minor 4: matrix parameters are another spelling of an address; the canonical one has none.
  describe('matrix parameters on a short address are dropped by the canonical redirect (review r2, minor 4)', () => {
    it.each([
      [
        '/project;a=1/github.com/acme/demo/queries',
        '/project/github.com/acme/demo/queries',
      ],
      [
        '/project/github.com;b=2/acme/demo/queries?x=1#f',
        '/project/github.com/acme/demo/queries?x=1#f',
      ],
      [
        '/project/github.com/acme/demo;msg=Q/queries',
        '/project/github.com/acme/demo/queries',
      ],
      [
        '/project/github.com/acme/demo/queries;msg=Q',
        '/project/github.com/acme/demo/queries',
      ],
      [
        '/project/github.com/acme/demo/tree;a=1/HEAD/dir/-/queries;b=2',
        '/project/github.com/acme/demo/dir/-/queries',
      ],
      ['/project/github.com/acme/demo;x=1', '/project/github.com/acme/demo'],
    ])('%s -> %s', async (typed, canonical) => {
      const result = await visit(typed);
      expect(result.url).toBe(canonical);
      expect(result.component).toBe(PageStub);
      expect(result.projectId).toBe(
        'demo@acme@' + (typed.includes('/dir/') ? 'dir' : ''),
      );
    });

    it('an address that is not a project keeps showing why, matrix parameters or not', async () => {
      const result = await visit('/project/github.com;a=1/acme');
      expect(result.component).toBe(ProblemStub);
      expect(result.problem?.kind).toBe('unsupported');
    });
  });

  describe('the Incidentius profile does not have the short route', () => {
    it.each([
      '/project/github.com/datatug/chinook-demo',
      '/project/github.com/datatug/chinook-demo/chat',
      '/project/github.com/Datatug/Chinook-Demo',
      '/project/github.com/o/r/blob/main/x.txt',
    ])(
      '%s is as before the route existed: it matches none of these routes',
      async (url) => {
        const result = await visit(url, { profile: 'incidentius' });
        expect(result.component).toBe(OtherStub);
        expect(result.url).toBe(url);
        expect(summary).not.toHaveBeenCalled();
        expect(branch).not.toHaveBeenCalled();
      },
    );

    it('a redirect asked for outside a navigation still keeps nothing but the path', async () => {
      TestBed.configureTestingModule({
        providers: [
          { provide: PRODUCT_PROFILE, useValue: PRODUCT_PROFILES.datatug },
          {
            provide: GithubAddressCheck,
            useValue: {
              decide: async () => ({
                kind: 'redirect',
                path: '/project/github.com/o/r',
              }),
            },
          },
        ],
      });
      const result = await TestBed.runInInjectionContext(() =>
        githubAddressCanMatch(
          {} as never,
          segments('/project/github.com/O/r'),
          {} as never,
        ),
      );
      expect(result).toBeInstanceOf(RedirectCommand);
      const command = result as RedirectCommand;
      expect(command.navigationBehaviorOptions?.replaceUrl).toBe(true);
      expect(
        TestBed.inject(Router).serializeUrl(command.redirectTo as never),
      ).toBe('/project/github.com/o/r');
    });

    it('the guard itself says no', async () => {
      TestBed.configureTestingModule({
        providers: [
          { provide: PRODUCT_PROFILE, useValue: PRODUCT_PROFILES.incidentius },
        ],
      });
      const result = await TestBed.runInInjectionContext(() =>
        githubAddressCanMatch(
          {} as never,
          segments('/project/github.com/o/r'),
          {} as never,
        ),
      );
      expect(result).toBe(false);
    });
  });
});

@Component({ selector: 'sneat-stub-not-found', template: '' })
class NotFoundStub {}

@Component({ selector: 'sneat-stub-any-page', template: '' })
class AnyPageStub {}

describe('the retired raw space explorer', () => {
  beforeEach(() => TestBed.resetTestingModule());

  // my-data-project#ac:raw-explorer-gone
  it('/explore/abc reaches the not-found route, not a page', async () => {
    // The registered table with its lazy pages stubbed and its guards dropped (a dropped guard can only make more
    // addresses match), then the app's last-of-all `**` route (apps/datatug-app notFoundRoute).
    const strip = (table: Routes): Routes =>
      table.map((route) => {
        const stripped: Record<string, unknown> = { ...route };
        for (const key of [
          'canActivate',
          'canActivateChild',
          'canMatch',
          'resolve',
          'loadComponent',
          'loadChildren',
        ])
          delete stripped[key];
        return {
          ...stripped,
          ...(route.loadComponent ? { component: AnyPageStub } : {}),
          ...(route.loadChildren ? { children: [] } : {}),
          ...(route.children ? { children: strip(route.children) } : {}),
        } as Routes[number];
      });
    TestBed.configureTestingModule({
      providers: [
        { provide: PRODUCT_PROFILE, useValue: PRODUCT_PROFILES['datatug'] },
        provideRouter([
          ...strip(datatugRoutes),
          { path: '**', component: NotFoundStub },
        ]),
      ],
    });
    const router = TestBed.inject(Router);
    expect(await router.navigateByUrl('/explore/abc')).toBe(true);
    let leaf: ActivatedRouteSnapshot = router.routerState.snapshot.root;
    while (leaf.firstChild) leaf = leaf.firstChild;
    expect(leaf.component).toBe(NotFoundStub);
    expect(router.url).toBe('/explore/abc');
  });
});
