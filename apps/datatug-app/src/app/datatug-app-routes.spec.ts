import { GithubRefUrlSerializer } from './github-ref-url-serializer';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Location } from '@angular/common';
import {
  provideRouter,
  UrlSerializer,
  Router,
  UrlSegment,
  UrlSegmentGroup,
} from '@angular/router';
import {
  PRODUCT_PROFILE,
  PRODUCT_PROFILES,
  ProductProfile,
  resolveProductProfile,
} from '@datatug/product-profiles';
import {
  checkoutOrRoot,
  fiddleDocumentHandoff,
  FIDDLE_DOCUMENT_LOCATION,
  canonicalDemoShortMatcher,
  datatugProfileOnly,
  demoOvdbMatcher,
  demoSqliteMatcher,
  handoffOrRoot,
  legacyChinookDemoMatcher,
  redirectCanonicalDemoShort,
  redirectLegacyChinookDemo,
  routes,
} from './datatug-app-routes';
import {
  DEMO_HANDOFF_KEY,
  DEMO_HANDOFF_STASH,
  resetHandoffAskedForTests,
} from './demo-handoff-asked';
import { handoffUrlMatcher } from './demo-handoff-path';
import {
  captureDemoHandoff,
  demoHandoff,
  resetDemoHandoffForTests,
} from './demo-handoff-capture';

// Task 13 (S108) — see this file's own header comment in datatug-app-routes.ts.
// The read-only worktree `.worktrees/datatug-apps-layered-acl-query` (5ebb264)
// registers `pwa/repo/:repo/agent/:agentId` and `agent/:agentId` as a second,
// competing store-id/agent-URL convention; this guards against either ever
// being silently reintroduced.
describe('DataTug app routes', () => {
  // The first two tests below load the real lazy feature route, so whichever
  // runs first used to pay the cold transform and import of the whole
  // `@sneat/datatug-main` graph inside its own budget: on a 2-vCPU CI runner
  // that import alone took about 36 s (run 41005974782: the first test timed
  // out at 20 s and the second, finishing the same import, took 16.5 s). It
  // is one-time setup, not what either test checks, so it is paid once here,
  // with a budget sized for a loaded runner; the tests keep their own limits
  // for the route work they actually assert.
  beforeAll(async () => {
    await import('@sneat/datatug-main');
  }, 120_000);

  // This integration assertion walks the real lazy Angular feature graph
  // (imported once by the beforeAll above); its own budget stays above
  // Vitest's five-second default for the route resolution on a shared runner.
  it('provides the verified compare WASM pin only in the lazy DataTug feature route', async () => {
    const featureRoute = routes.find(
      (route) => route.path === '' && !route.outlet,
    );
    if (!featureRoute?.loadChildren) {
      throw new Error('The lazy DataTug feature route should be configured');
    }
    const lazyChildren = await featureRoute.loadChildren();
    if (!Array.isArray(lazyChildren)) {
      throw new Error(
        'The lazy DataTug feature route should return scoped routes',
      );
    }
    expect(lazyChildren).toHaveLength(1);
    const wrapper = lazyChildren[0];
    expect(wrapper?.path).toBe('');
    expect(wrapper?.providers).toHaveLength(1);
    const provider = wrapper?.providers?.[0] as {
      provide: unknown;
      useValue: unknown;
    };
    expect(String(provider.provide)).toContain(
      'PUBLIC_SQLITE_COMPARE_WASM_PIN',
    );
    const runtime = await import('@sneat/datatug-main/app-runtime');
    expect(provider.provide).toBe(runtime.PUBLIC_SQLITE_COMPARE_WASM_PIN);
    expect(provider.useValue).toEqual({
      wasmSHA256:
        '1c522f7420ac246e914b1c0a38e6eee5fb6260c389648dbec0a7133bca4a100e',
      wasmBytes: 5920850,
    });
    expect(Object.isFrozen(provider.useValue)).toBe(true);
    if (!wrapper?.loadChildren) {
      throw new Error('The scoped route should preserve lazy DataTug routing');
    }
    const feature = await wrapper.loadChildren();
    expect(feature).toHaveProperty('name', 'DatatugRoutingModule');
    expect(feature).toBe(await runtime.loadDatatugRoutingModule());
  }, 20_000);

  // The route table exactly as the app registers it (no stand-ins): the shared Sneat login page's address for a saved
  // space is answered with DataTug's own home instead of NG04002.
  it("sends the shared login page's /space/family/<id> address to the DataTug home through the real route table", async () => {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: PRODUCT_PROFILE,
          useValue: resolveProductProfile({ hostname: 'datatug.app' }),
        },
        provideRouter(routes),
      ],
    });
    const router = TestBed.inject(Router);
    await expect(router.navigateByUrl('/space/family/x')).resolves.toBe(true);
    expect(router.url).toBe('/home');
  }, 30000);

  it('does not register the layered-ACL branch competing agent-URL routes', () => {
    const paths = routes.map((route) => route.path);
    expect(paths).not.toContain('agent/:agentId');
    expect(paths).not.toContain('pwa/repo/:repo/agent/:agentId');
  });

  it('uses the established DataTug-only guard on Pro and Business checkout routes', () => {
    for (const path of [
      'checkout/sign-in',
      'subscribe',
      'pricing/return',
      'business/checkout',
      'business/checkout/return',
    ]) {
      expect(routes.find((r) => r.path === path)?.canMatch).toEqual([
        checkoutOrRoot,
      ]);
    }
    expect(
      routes.find((r) => r.path === 'business/checkout/return')?.data,
    ).toEqual({ businessCheckoutReturn: true });
    expect(routes.find((r) => r.path === 'business/checkout')?.data).toEqual({
      businessCheckoutReturn: false,
    });
  });

  it('redirects Incidentius checkout links explicitly to its root instead of falling through', () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: PRODUCT_PROFILE, useValue: PRODUCT_PROFILES.incidentius },
      ],
    });
    const result = TestBed.runInInjectionContext(() =>
      checkoutOrRoot(
        { path: 'subscribe' },
        [],
        TestBed.inject(Router).routerState.snapshot.root,
      ),
    );
    expect(
      TestBed.inject(Router).serializeUrl(
        result as import('@angular/router').UrlTree,
      ),
    ).toBe('/');
  });

  // G-0: a hand-off from the sites must never fail to match (Sentry's crash-report dialog, the question lost).
  it('has the hand-off route: a matcher (case-insensitive, matrix parameters ignored), lazy, no flag, DataTug profile or the root', () => {
    // demo-sqlite-route.spec.ts and demo-ovdb-route.spec.ts cover the /demo/sqlite and /demo/ovdb matchers.
    const matching = routes.filter(
      (r) =>
        r.matcher &&
        r.matcher !== demoSqliteMatcher &&
        r.matcher !== demoOvdbMatcher,
    );
    expect(matching.length).toBe(3);
    expect(matching[0].matcher).toBe(legacyChinookDemoMatcher);
    expect(matching[0].canMatch).toEqual([redirectLegacyChinookDemo]);
    expect(matching[1].matcher).toBe(canonicalDemoShortMatcher);
    expect(matching[1].canMatch).toEqual([redirectCanonicalDemoShort]);
    const route = matching[2];
    expect(route.matcher).toBe(handoffUrlMatcher);
    expect(route.path).toBeUndefined();
    expect(route.loadComponent).toBeTypeOf('function');
    expect(route.canMatch).toEqual([handoffOrRoot]);
    expect(route.canActivate).toBeUndefined();
    expect(route.children).toBeUndefined();
  });

  it('keeps the separate product callback and canonical checkout before the project and hand-off routes', () => {
    expect(routes[0].path).toBe('auth/callback');
    expect(routes[0].loadComponent).toBeTypeOf('function');
    expect(routes[0].redirectTo).toBeUndefined();
    expect(routes.map((r) => r.path)).toEqual([
      'auth/callback', // dedicated product callback, separate from the SDK SSO callback
      'fiddle', // obtains a new strict-policy document, never an SPA component
      'subscriptions/:accountId/transfer',
      'subscriptions/:accountId',
      'subscriptions',
      'checkout/sign-in',
      'business/checkout/return',
      'business/checkout',
      'subscribe',
      'pricing/return',
      undefined, // /demo/sqlite: DemoDB local SQLite explorer (matcher)
      undefined, // /demo/ovdb: DemoDB hosted PostgreSQL editions through OpenVaultDB (matcher)
      'try', // tugql.org "Try in DataTug.app": a TugQL text query from #tugql=, run on public demo data
      'demo/logs', // mapped log evidence over an ordinary OVDB collection
      undefined, // exact historical Chinook demo alias
      undefined, // exact shared-project short folder alias
      undefined, // the hand-off route, which has a matcher instead of a path
      'store/:storeId/project/:projectId/chat',
      'chat',
      'hello-world',
      'debug',
      'join/:spaceType', // DataTug's own join page for a project invite (first-cloud-project-journey)
      '',
      '',
      'space/:spaceType/:spaceId', // a Sneat space has no page in DataTug: the post-login target goes to the profile home
    ]);
  });

  it('has /try for TugQL links: lazy, DataTug profile or the root', () => {
    const route = routes.find((r) => r.path === 'try');
    expect(route?.loadComponent).toBeTypeOf('function');
    expect(route?.canMatch).toEqual([checkoutOrRoot]);
  });

  describe('which product profile has the hand-off page', () => {
    const allowed = (profile: ProductProfile): boolean => {
      TestBed.configureTestingModule({
        providers: [{ provide: PRODUCT_PROFILE, useValue: profile }],
      });
      return TestBed.runInInjectionContext(() => datatugProfileOnly());
    };

    it('DataTug has it', () => {
      expect(allowed(PRODUCT_PROFILES.datatug)).toBe(true);
    });

    it('Incidentius (app.incidentius.com, the same bundle) does not: the hand-off page is not its to show', () => {
      expect(allowed(PRODUCT_PROFILES.incidentius)).toBe(false);
    });

    /** Navigates the real routes (the hand-off page stood in for) under the profile of `hostname`. */
    async function visit(hostname: string, url: string) {
      TestBed.configureTestingModule({
        providers: [
          {
            provide: PRODUCT_PROFILE,
            useValue: resolveProductProfile({ hostname }),
          },
          // As main.ts: a GitHub project's `?ref=` is the repository segment's matrix parameter inside the router.
          { provide: UrlSerializer, useClass: GithubRefUrlSerializer },
          provideRouter([
            ...routes
              .filter((r) => r.matcher)
              .map((r) => ({ ...r, loadComponent: () => HandoffStub })),
            { path: '', pathMatch: 'full', component: HomeStub },
            // What the datatug-main routes make of a short project address that the hand-off route does not take.
            { path: 'project/**', component: ProjectStub },
            // The app shell's side menu: a named outlet with an empty path, which the router adds an empty group for.
            { path: '', outlet: 'menu', component: OtherStub },
            { path: '**', component: OtherStub },
          ]),
        ],
      });
      const router = TestBed.inject(Router);
      const ok = await router.navigateByUrl(url);
      return {
        ok,
        component: router.routerState.snapshot.root.firstChild?.component,
        url: router.url,
      };
    }

    it('redirects only exact historical Chinook project links to the shared nested project', async () => {
      const root = await visit(
        'datatug.app',
        '/project/github.com/datatug/chinook-demo',
      );
      expect(root.url).toBe(
        '/project/github.com/datatug/datatug-demo-project/demo-project-1',
      );
      expect(root.component).toBe(ProjectStub);
      for (const url of [
        '/project/github.com/datatug/chinook-demo-other',
        '/project/github.com/datatug-other/chinook-demo',
        '/project/github.com/datatug/chinook-demo/tree/abc/-/chat',
        '/project/github.com/datatug/chinook-demo/tree/head/-/chat',
        '/project/github.com/datatug/chinook-demo/chat?ref=head',
        '/project/github.com/datatug/chinook-demo/chat?ref=abc',
        '/project/github.com/datatug/chinooK-demo/chat',
      ]) {
        TestBed.resetTestingModule();
        const result = await visit('datatug.app', url);
        expect(result.url).toBe(url.replaceAll('K', '%E2%84%AA'));
      }
    });

    it('opens the canonical short folder address, and redirects the historical folder/start-chat alias', async () => {
      const canonical =
        '/project/github.com/datatug/datatug-demo-project/demo-project-1';
      const root = await visit('datatug.app', canonical);
      expect(root.url).toBe(canonical);
      expect(root.component).toBe(ProjectStub);
      TestBed.resetTestingModule();
      const handoff = await visit('datatug.app', canonical + '/start-chat');
      expect(handoff.url).toBe(canonical + '/-/start-chat');
      expect(handoff.component).toBe(HandoffStub);
      // The alias keeps the version it names (review of eb9f5b26, 2): never silently the default branch.
      TestBed.resetTestingModule();
      const other = await visit(
        'datatug.app',
        canonical + '/start-chat?ref=0123abcd',
      );
      expect(other.url).toBe(canonical + '/-/start-chat?ref=0123abcd');
      expect(other.component).toBe(HandoffStub);
      for (const alias of [
        '/project/github.com/datatug/chinook-demo?ref=HEAD',
        '/project/github.com/datatug/chinook-demo/-/chat?ref=HEAD',
      ]) {
        TestBed.resetTestingModule();
        const result = await visit('datatug.app', alias);
        expect(result.url).toBe(
          canonical + (alias.includes('/chat') ? '/-/chat' : ''),
        );
      }
    });

    it('does not promote lookalike folders, owners, refs, or encoded separators to the shared demo', () => {
      const paths = [
        ['datatug', 'datatug-demo-project', 'demo-project-2'],
        ['datatug-other', 'datatug-demo-project', 'demo-project-1'],
        ['datatug', 'datatug-demo-project-evil', 'demo-project-1'],
        ['datatug', 'datatug-demo-project', 'demo/project-1'],
        ['datatug', 'datatug-demo-project', 'demo-project-1', 'chat'],
        [
          'datatug',
          'datatug-demo-project',
          'demo-project-1',
          'start-chat',
          'extra',
        ],
        ['datatug', 'datatug-demo-project', 'tree', 'other', 'demo-project-1'],
        ['datatug', 'datatug-demo-project', 'demo-project-1', 'start-chaK'],
      ];
      for (const parts of paths) {
        const segments = ['project', 'github.com', ...parts].map(
          (part) => new UrlSegment(part, {}),
        );
        expect(
          canonicalDemoShortMatcher(
            segments,
            new UrlSegmentGroup(segments, {}),
          ),
        ).toBeNull();
      }
      const exact = [
        'project',
        'github.com',
        'datatug',
        'datatug-demo-project',
        'demo-project-1',
        'start-chat',
      ];
      // The canonical folder address itself is a project address, not the alias.
      const folder = exact.slice(0, 5).map((part) => new UrlSegment(part, {}));
      expect(
        canonicalDemoShortMatcher(folder, new UrlSegmentGroup(folder, {})),
      ).toBeNull();
      const segments = exact.map((part) => new UrlSegment(part, {}));
      expect(
        canonicalDemoShortMatcher(
          segments,
          new UrlSegmentGroup(segments, {
            aux: new UrlSegmentGroup([new UrlSegment('chat', {})], {}),
          }),
        ),
      ).toBeNull();
    });

    it('does not treat encoded slashes or auxiliary outlets as the first-party alias', () => {
      const segments = [
        'project',
        'github.com',
        'datatug',
        'chinook/demo',
        'chat',
      ].map((part) => new UrlSegment(part, {}));
      expect(
        legacyChinookDemoMatcher(segments, new UrlSegmentGroup(segments, {})),
      ).toBeNull();
      const exact = [
        'project',
        'github.com',
        'datatug',
        'chinook-demo',
        'chat',
      ].map((part) => new UrlSegment(part, {}));
      expect(
        legacyChinookDemoMatcher(
          exact,
          new UrlSegmentGroup(exact, {
            aux: new UrlSegmentGroup([new UrlSegment('chat', {})], {}),
          }),
        ),
      ).toBeNull();
    });

    // Founder 2026-10-23: "make datatug.app/demo open the demo project".
    it.each([
      ['datatug.app', '/demo'],
      ['datatug.app', '/Demo;x=1'],
      ['datatug.app', '/DEMO'],
      // founder 2026-10-24: the short opening address behaves exactly like /demo
      ['datatug.app', '/demo/start'],
      ['datatug.app', '/Demo/Start'],
      ['an-unknown-host.example', '/demo'], // an unrecognized host is the DataTug profile
    ])(
      'at %s, %s without a question opens the demo project',
      async (hostname, url) => {
        resetHandoffAskedForTests();
        const result = await visit(hostname, url);
        expect(result.ok).toBe(true);
        expect(result.component).toBe(ProjectStub);
        expect(result.url).toBe(
          '/project/github.com/datatug/datatug-demo-project/demo-project-1',
        );
      },
    );

    it('/demo replaces itself in the history: Back does not bounce the visitor into the demo again', async () => {
      resetHandoffAskedForTests();
      TestBed.configureTestingModule({
        providers: [
          {
            provide: PRODUCT_PROFILE,
            useValue: resolveProductProfile({ hostname: 'datatug.app' }),
          },
          provideRouter([
            ...routes
              .filter((r) => r.matcher)
              .map((r) => ({ ...r, loadComponent: () => HandoffStub })),
            { path: 'project/**', component: ProjectStub },
            { path: '**', component: OtherStub },
          ]),
        ],
      });
      const router = TestBed.inject(Router);
      const location = TestBed.inject(Location);
      await router.navigateByUrl('/elsewhere');
      const go = vi.spyOn(location, 'go');
      const replaceState = vi.spyOn(location, 'replaceState');
      await router.navigateByUrl('/demo');
      expect(router.url).toBe(
        '/project/github.com/datatug/datatug-demo-project/demo-project-1',
      );
      expect(go).not.toHaveBeenCalled();
      expect(replaceState).toHaveBeenCalledWith(
        '/project/github.com/datatug/datatug-demo-project/demo-project-1',
        '',
        expect.anything(),
      );
    });

    it.each([
      '/demo',
      '/Demo',
      '/DEMO',
      '/demo;x=1',
      '/demo/start',
      '/project/github.com/datatug/chinook-demo/chat',
      '/Project/GitHub.com/o/r/tree/abc/-/Chat',
    ])(
      'at app.incidentius.com, %s goes to the root: no failed navigation, no error',
      async (url) => {
        const result = await visit('app.incidentius.com', url);
        expect(result.ok).toBe(true);
        expect(result.component).toBe(HomeStub);
        expect(result.url).toBe('/');
      },
    );

    it('at app.incidentius.com, an address that is not a hand-off address is not redirected', async () => {
      const result = await visit('app.incidentius.com', '/demo/other');
      expect(result.component).toBe(OtherStub);
      expect(result.url).toBe('/demo/other');
    });

    // The short project route and the holding page share the project chat address. Which one an address gets is
    // decided from the query that index.html took out of the address bar (the router never sees it), and the
    // demo flag is not consulted: until the chat can run a question, the holding page is the only way not to lose it.
    describe('the old project chat address: moved to start-chat only when it arrived with a question (founder ruling 2026-10-03)', () => {
      const stash = (search: string) => {
        (window as unknown as Record<string, unknown>)[DEMO_HANDOFF_STASH] =
          search;
      };
      beforeEach(() => {
        resetHandoffAskedForTests();
        delete (window as unknown as Record<string, unknown>)[
          DEMO_HANDOFF_STASH
        ];
        window.sessionStorage.clear();
      });
      afterEach(() => {
        delete (window as unknown as Record<string, unknown>)[
          DEMO_HANDOFF_STASH
        ];
        window.sessionStorage.clear();
        resetHandoffAskedForTests();
      });

      it.each([
        '/project/github.com/datatug/chinook-demo/chat',
        '/project/github.com/Datatug/Chinook-Demo/chat',
        '/project/github.com/datatug/chinook-demo/tree/HEAD/-/chat',
        '/project/github.com/someone/else/chat',
        '/project/github.com/datatug/chinook-demo/tree/abc123/-/chat',
      ])(
        '%s: a question gets the start-chat page, no question gets the project',
        async (url) => {
          for (const [search, expected] of [
            ['?msg=Hello', HandoffStub],
            ['?q=Hello&lang=ru', HandoffStub],
            ['?lang=ru', ProjectStub],
            ['?msg=', ProjectStub],
            ['?utm_source=x', ProjectStub],
          ] as const) {
            TestBed.resetTestingModule();
            resetHandoffAskedForTests();
            stash(search);
            expect((await visit('datatug.app', url)).component, search).toBe(
              expected,
            );
          }
          TestBed.resetTestingModule();
          resetHandoffAskedForTests();
          delete (window as unknown as Record<string, unknown>)[
            DEMO_HANDOFF_STASH
          ];
          expect((await visit('datatug.app', url)).component, 'no query').toBe(
            ProjectStub,
          );
        },
      );

      it.each([
        [
          '/project/github.com/acme/demo/dir/-/chat?ref=feature/x',
          '/project/github.com/acme/demo/dir/-/start-chat?ref=feature/x',
        ],
        [
          '/project/github.com/acme/demo/chat?ref=v1',
          '/project/github.com/acme/demo/start-chat?ref=v1',
        ],
        // `?ref=HEAD` is the default branch spelled out: dropped (review of 26eb7d1b, 1).
        [
          '/project/github.com/acme/demo/dir/-/chat?ref=HEAD',
          '/project/github.com/acme/demo/dir/-/start-chat',
        ],
      ])(
        '%s with a question moves to %s: the ref names the project and stays (review of eb9f5b26, 1)',
        async (url, expected) => {
          stash('?msg=Hello');
          const result = await visit('datatug.app', url);
          expect(result.component).toBe(HandoffStub);
          expect(result.url).toBe(expected);
        },
      );

      // review r2, B1: the script reads the path its own way, so a spelling of the address that only the router
      // understands arrives with the question still in the navigation's query, and no stash.
      describe('a question in the navigation query that the script did not take out (review r2, B1)', () => {
        it.each([
          '//project/github.com/datatug/chinook-demo/chat',
          '//project/github.com/acme/demo/chat',
          '///project/github.com/acme/demo/chat',
          '/(project/github.com/datatug/chinook-demo/chat)',
          '/(project/github.com/acme/demo/chat)',
          '/(project/github.com/acme/demo/tree/HEAD/-/chat)',
          '//project/github.com/acme/demo/tree/HEAD/-/chat',
          '/project/github.com/acme/demo/Tree/HEAD/-/chat',
          '/demo',
          '//demo',
          '/(demo)',
        ])(
          '%s?msg=… is the holding page, and the question is stashed for it to capture',
          async (url) => {
            const result = await visit('datatug.app', `${url}?msg=Q&lang=ru`);
            expect(result.component).toBe(HandoffStub);
            // Historical first-party Chinook links move to the one shared project; third-party links stay at
            // their original project address with only chat changed to start-chat.
            expect(result.url).toBe(
              url.toLowerCase().includes('/datatug/chinook-demo/')
                ? '/project/github.com/datatug/datatug-demo-project/demo-project-1/-/start-chat'
                : url.includes('chat')
                  ? url
                      .replace(/^\/*\(?\/*/, '/')
                      .replace(/\)$/, '')
                      .replace(/chat$/, 'start-chat')
                  : `${url.replace(/^\/*\(?\/*/, '/').replace(/\)$/, '')}?msg=Q&lang=ru`,
            );
            expect(
              (window as unknown as Record<string, unknown>)[
                DEMO_HANDOFF_STASH
              ],
            ).toBe('?msg=Q&lang=ru');
          },
        );

        it.each([
          ['?q=Q', '?q=Q'],
          ['?msg=A&msg=B', '?msg=A&msg=B'],
          ['?msg=a%20b%26c', '?msg=a+b%26c'],
        ])(
          'the query %s is stashed as it was asked: %s',
          async (typed, stashed) => {
            const result = await visit(
              'datatug.app',
              `//project/github.com/acme/demo/chat${typed}`,
            );
            expect(result.component).toBe(HandoffStub);
            expect(
              (window as unknown as Record<string, unknown>)[
                DEMO_HANDOFF_STASH
              ],
            ).toBe(stashed);
          },
        );

        it.each([
          '//project/github.com/acme/demo/chat',
          '/(project/github.com/acme/demo/chat)',
        ])(
          '%s with no question, or a blank one, is the project: the chat page',
          async (url) => {
            for (const search of ['', '?msg=', '?lang=ru']) {
              TestBed.resetTestingModule();
              resetHandoffAskedForTests();
              expect(
                (await visit('datatug.app', url + search)).component,
                search,
              ).toBe(ProjectStub);
            }
          },
        );

        it('every other address under a project is the project, question or not: the short route drops the question', async () => {
          for (const url of [
            '//project/github.com/acme/demo/queries',
            '/(project/github.com/acme/demo/queries)',
            '/project/github.com/acme/demo/chat/more',
          ]) {
            TestBed.resetTestingModule();
            resetHandoffAskedForTests();
            expect(
              (await visit('datatug.app', url + '?msg=Q')).component,
              url,
            ).toBe(ProjectStub);
            expect(
              (window as unknown as Record<string, unknown>)[
                DEMO_HANDOFF_STASH
              ],
              url,
            ).toBeUndefined();
          }
        });

        it('at app.incidentius.com the same addresses go to the root, with the query dropped', async () => {
          const result = await visit(
            'app.incidentius.com',
            '//project/github.com/acme/demo/chat?msg=Q',
          );
          expect(result.component).toBe(HomeStub);
          expect(result.url).toBe('/');
        });
      });

      it('a reload of a question that was asked moves to start-chat again; a fresh visit shows the project', async () => {
        const url = '/project/github.com/datatug/chinook-demo/chat';
        window.sessionStorage.setItem(DEMO_HANDOFF_KEY, url + '?msg=Hello');
        const result = await visit('datatug.app', url);
        expect(result.component).toBe(HandoffStub);
        expect(result.url).toBe(
          '/project/github.com/datatug/datatug-demo-project/demo-project-1/-/start-chat',
        );
      });

      it.each(['chat', 'start-chat'])(
        'the historical %s question survives redirect and canonical-path reload',
        async (page) => {
          const oldPath = `/project/github.com/datatug/chinook-demo/${page}`;
          const canonical =
            '/project/github.com/datatug/datatug-demo-project/demo-project-1/-/start-chat';
          window.sessionStorage.setItem(
            DEMO_HANDOFF_KEY,
            oldPath + '?msg=Hello&lang=ru',
          );
          const result = await visit('datatug.app', oldPath);
          expect(result.url).toBe(canonical);
          expect(window.sessionStorage.getItem(DEMO_HANDOFF_KEY)).toBe(
            canonical + '?msg=Hello&lang=ru',
          );
          captureDemoHandoff({
            location: {
              pathname: canonical,
              search: '',
              hash: '',
            } as globalThis.Location,
            history: {
              state: null,
              replaceState: () => undefined,
            } as unknown as History,
            stash: window as unknown as Record<string, unknown>,
            storage: () => window.sessionStorage,
            navigationType: () => 'navigate',
          });
          resetDemoHandoffForTests();
          expect(
            demoHandoff(() => window.sessionStorage, canonical)?.question,
          ).toBe('Hello');
        },
      );

      it('with storage blocked, still moves an in-page question to start-chat without touching sessionStorage', async () => {
        const original = Object.getOwnPropertyDescriptor(
          globalThis,
          'sessionStorage',
        );
        Object.defineProperty(globalThis, 'sessionStorage', {
          configurable: true,
          get: () => {
            throw new DOMException(
              'The operation is insecure.',
              'SecurityError',
            );
          },
        });
        try {
          stash('?msg=Hello');
          const result = await visit(
            'datatug.app',
            '/project/github.com/datatug/chinook-demo/chat',
          );
          expect(result.component).toBe(HandoffStub);
          expect(result.url).toBe(
            '/project/github.com/datatug/datatug-demo-project/demo-project-1/-/start-chat',
          );
          expect(
            (window as unknown as Record<string, unknown>)[DEMO_HANDOFF_STASH],
          ).toBe('?msg=Hello');
        } finally {
          if (original)
            Object.defineProperty(globalThis, 'sessionStorage', original);
        }
      });

      it('does not transfer a question saved under a lowercase head branch into literal HEAD', async () => {
        const lower =
          '/project/github.com/datatug/chinook-demo/tree/head/-/start-chat';
        const upper =
          '/project/github.com/datatug/chinook-demo/tree/HEAD/-/start-chat';
        window.sessionStorage.setItem(
          DEMO_HANDOFF_KEY,
          lower + '?msg=NotForHEAD',
        );
        const result = await visit('datatug.app', upper);
        expect(result.url).toBe(
          '/project/github.com/datatug/datatug-demo-project/demo-project-1/-/start-chat',
        );
        expect(window.sessionStorage.getItem(DEMO_HANDOFF_KEY)).toBe(
          lower + '?msg=NotForHEAD',
        );
        expect(
          (window as unknown as Record<string, unknown>)[DEMO_HANDOFF_STASH],
        ).toBeUndefined();
      });

      it('the move replaces the old address in the history and carries no query, fragment or matrix parameter', async () => {
        stash('?msg=Hello&lang=ru');
        const result = await visit(
          'datatug.app',
          '/project/github.com/datatug/chinook-demo/chat;x=1',
        );
        expect(result.url).toBe(
          '/project/github.com/datatug/datatug-demo-project/demo-project-1/-/start-chat',
        );
        expect(TestBed.inject(Location).path()).toBe(
          '/project/github.com/datatug/datatug-demo-project/demo-project-1/-/start-chat',
        );
        // one entry, not two: the chat address is not left behind for Back to return to
        TestBed.inject(Location).back();
        await new Promise((r) => setTimeout(r));
        expect(TestBed.inject(Router).url).not.toContain('/chat');
      });

      it('the move keeps the case of the ref and a repeated hand-off lands on the same page', async () => {
        stash('?msg=Hello');
        const url = '/project/github.com/Acme/Demo/tree/Rel-1/-/chat';
        const result = await visit('datatug.app', url);
        expect(result.component).toBe(HandoffStub);
        expect(result.url).toBe(
          '/project/github.com/Acme/Demo/tree/Rel-1/-/start-chat',
        );
      });

      // The confirmation page itself: an address of its own, with or without a question.
      describe('start-chat', () => {
        it.each([
          '/project/github.com/datatug/chinook-demo/start-chat',
          '/Project/GitHub.com/Datatug/Chinook-Demo/Start-Chat',
          '/project/github.com/datatug/chinook-demo/start-chat;x=1',
          '/project/github.com/datatug/chinook-demo/tree/HEAD/-/start-chat',
          '/project/github.com/someone/else/start-chat',
          '/project/github.com/someone/else/tree/abc/dir/sub/-/start-chat',
          '//project/github.com/datatug/chinook-demo/start-chat',
          '/(project/github.com/datatug/chinook-demo/start-chat)',
        ])(
          '%s is the page, with no question, with one stashed, and after a reload',
          async (url) => {
            for (const prepare of [
              () => undefined,
              () => stash('?msg=Hello'),
              () =>
                window.sessionStorage.setItem(DEMO_HANDOFF_KEY, '/x?msg=Hello'),
            ]) {
              TestBed.resetTestingModule();
              resetHandoffAskedForTests();
              prepare();
              expect((await visit('datatug.app', url)).component, url).toBe(
                HandoffStub,
              );
            }
          },
        );

        it('moves the historical project address to the one shared project', async () => {
          const url = '/project/github.com/datatug/chinook-demo/start-chat';
          expect((await visit('datatug.app', url)).url).toBe(
            '/project/github.com/datatug/datatug-demo-project/demo-project-1/-/start-chat',
          );
        });

        it('at app.incidentius.com it goes to the root like the other hand-off addresses', async () => {
          const result = await visit(
            'app.incidentius.com',
            '/project/github.com/datatug/chinook-demo/start-chat',
          );
          expect(result.component).toBe(HomeStub);
          expect(result.url).toBe('/');
        });

        it.each([
          '/project/github.com/datatug/chinook-demo/start-chat/more',
          '/project/github.com/datatug/chinook-demo/tree/HEAD/start-chat',
          '/start-chat',
        ])('%s is not the page', async (url) => {
          expect((await visit('datatug.app', url)).component, url).not.toBe(
            HandoffStub,
          );
        });
      });

      it('every other address under a project is the project, question or not', async () => {
        stash('?msg=Hello');
        for (const url of [
          '/project/github.com/datatug/chinook-demo',
          '/project/github.com/datatug/chinook-demo/queries',
          '/project/github.com/datatug/chinook-demo/tree/HEAD/dir/-/chat',
          '/project/github.com/datatug/chinook-demo/chat/more',
        ]) {
          TestBed.resetTestingModule();
          expect((await visit('datatug.app', url)).component, url).toBe(
            ProjectStub,
          );
        }
      });

      it('/demo with a question is the holding page, which shows it back and links to the demo project', async () => {
        for (const search of [
          '?q=Hello',
          '?msg=Hello&lang=ru',
          '?scenario=x&q=Hi&lang=en',
        ]) {
          TestBed.resetTestingModule();
          resetHandoffAskedForTests();
          stash(search);
          const result = await visit('datatug.app', '/demo');
          expect(result.component, search).toBe(HandoffStub);
          expect(result.url, search).toBe('/demo');
        }
      });

      it('/demo/start (the short opening address) is the same hand-off: the holding page with a question, the demo project without', async () => {
        for (const search of ['?q=Hello', '?scenario=x&q=Hi&lang=ru']) {
          TestBed.resetTestingModule();
          resetHandoffAskedForTests();
          stash(search);
          const result = await visit('datatug.app', '/demo/start');
          expect(result.component, search).toBe(HandoffStub);
          expect(result.url, search).toBe('/demo/start');
        }
        for (const [search, query] of [
          ['', ''],
          ['?utm_source=x&utm_medium=y', '?utm_source=x&utm_medium=y'],
          ['?ref=evil&utm_source=x', '?utm_source=x'],
        ]) {
          TestBed.resetTestingModule();
          resetHandoffAskedForTests();
          stash(search);
          const result = await visit('datatug.app', '/demo/start');
          expect(result.component, search).toBe(ProjectStub);
          expect(result.url, search).toBe(
            '/project/github.com/datatug/datatug-demo-project/demo-project-1' +
              query,
          );
        }
      });

      it('/demo without a question opens the demo project, keeping the rest of the query (utm_…)', async () => {
        for (const [search, query] of [
          ['', ''],
          ['?lang=ru', '?lang=ru'],
          ['?utm_source=x&utm_medium=y', '?utm_source=x&utm_medium=y'],
          ['?q=&utm_source=x', '?utm_source=x'],
          // `/demo` opens the demo project on its default branch, never a ref a link chose.
          ['?ref=evil&utm_source=x', '?utm_source=x'],
          ['?utm_campaign=a%20b', '?utm_campaign=a%20b'],
        ]) {
          TestBed.resetTestingModule();
          resetHandoffAskedForTests();
          stash(search);
          const result = await visit('datatug.app', '/demo');
          expect(result.component, search).toBe(ProjectStub);
          expect(result.url, search).toBe(
            '/project/github.com/datatug/datatug-demo-project/demo-project-1' +
              query,
          );
          expect(DEMO_HANDOFF_STASH in window, search).toBe(false);
        }
      });

      it('/demo whose query the script did not take out (only the router has it) keeps it too', async () => {
        TestBed.resetTestingModule();
        resetHandoffAskedForTests();
        const result = await visit('datatug.app', '/demo?utm_source=x');
        expect(result.component).toBe(ProjectStub);
        expect(result.url).toBe(
          '/project/github.com/datatug/datatug-demo-project/demo-project-1?utm_source=x',
        );
        TestBed.resetTestingModule();
        resetHandoffAskedForTests();
        const asked = await visit('datatug.app', '/demo?q=Hello');
        expect(asked.component).toBe(HandoffStub);
      });

      it('at app.incidentius.com every project chat address still goes to the root, with or without a question', async () => {
        for (const search of ['?msg=Hello', '?lang=ru']) {
          TestBed.resetTestingModule();
          stash(search);
          const result = await visit(
            'app.incidentius.com',
            '/project/github.com/datatug/chinook-demo/chat',
          );
          expect(result.component, search).toBe(HomeStub);
          expect(result.url).toBe('/');
        }
      });
    });

    it.each(['/demo(menu:x)', '/demo/(menu:x)', '/Demo(menu:x/y)'])(
      "an address with an outlet group (%s) is handled by neither profile's hand-off route",
      async (url) => {
        for (const hostname of ['datatug.app', 'app.incidentius.com']) {
          TestBed.resetTestingModule();
          const result = await visit(hostname, url).catch(() => undefined);
          expect(result?.component, hostname).not.toBe(HandoffStub);
          expect(result?.component, hostname).not.toBe(HomeStub);
        }
      },
    );
  });
});

@Component({ selector: 'sneat-stub-handoff', template: '' })
class HandoffStub {}
@Component({ selector: 'sneat-stub-home', template: '' })
class HomeStub {}
@Component({ selector: 'sneat-stub-project', template: '' })
class ProjectStub {}
@Component({ selector: 'sneat-stub-other', template: '' })
class OtherStub {}

describe('Fiddle fresh-document boundary', () => {
  afterEach(() => TestBed.resetTestingModule());
  const destination =
    '/fiddle/import?mode=local#sql=SELECT+%27a%26b%2Bc%27&keep=%252F';
  function setup(
    profile = PRODUCT_PROFILES.datatug,
    location: unknown = {
      origin: 'https://datatug.app',
      assign: vi.fn(),
      replace: vi.fn(),
    },
  ) {
    const fiddleRoute = routes.find((route) => route.path === 'fiddle');
    if (!fiddleRoute)
      throw new Error('Fiddle document handoff route is required');
    TestBed.configureTestingModule({
      providers: [
        { provide: PRODUCT_PROFILE, useValue: profile },
        { provide: FIDDLE_DOCUMENT_LOCATION, useValue: location },
        { provide: UrlSerializer, useClass: GithubRefUrlSerializer },
        provideRouter([
          fiddleRoute,
          { path: 'home', component: HomeStub },
          { path: '**', component: OtherStub },
        ]),
      ],
    });
    return {
      router: TestBed.inject(Router),
      location: location as {
        assign: ReturnType<typeof vi.fn>;
        replace: ReturnType<typeof vi.fn>;
      },
    };
  }
  it.each([false, true])(
    'cancels actual SPA/friendly404 activation and hard-navigates the extracted opaque URL (replace=%s)',
    async (replaceUrl) => {
      const { router, location } = setup();
      await router.navigateByUrl('/home');
      const ok = await router.navigateByUrl(destination, { replaceUrl });
      expect(ok).toBe(false);
      expect(router.url).toBe('/home');
      expect(router.routerState.snapshot.root.firstChild?.component).toBe(
        HomeStub,
      );
      expect(
        replaceUrl ? location.replace : location.assign,
      ).toHaveBeenCalledExactlyOnceWith('https://datatug.app' + destination);
      expect(
        replaceUrl ? location.assign : location.replace,
      ).not.toHaveBeenCalled();
    },
  );
  it.each([
    '/fiddle/import/',
    '/fiddle/querydock/abcdefghijklmnop/7?sha256=abc#s=opaque_payload',
  ])('preserves supported requested destination %s', async (target) => {
    const { router, location } = setup();
    expect(await router.navigateByUrl(target)).toBe(false);
    expect(location.assign).toHaveBeenCalledExactlyOnceWith(
      'https://datatug.app' + target,
    );
    expect(router.url).toBe('/');
  });
  it.each([
    '/fiddle',
    '/fiddle/',
    '/fiddle/nope',
    '/fiddle/import;x=1',
    '/fiddle/querydock/short/1',
    '/fiddle/querydock/abcdefghijklmnop/0',
  ])('fails closed for unsupported %s without friendly404', async (target) => {
    const { router, location } = setup();
    await router.navigateByUrl('/home');
    expect(await router.navigateByUrl(target)).toBe(false);
    expect(router.url).toBe('/home');
    expect(location.assign).not.toHaveBeenCalled();
    expect(router.routerState.snapshot.root.firstChild?.component).toBe(
      HomeStub,
    );
  });
  it('does not hard-navigate with missing navigation or browser location, wrong profile, or hidden/browserUrl semantics', async () => {
    const { router, location } = setup();
    expect(
      TestBed.runInInjectionContext(() =>
        (fiddleDocumentHandoff as () => boolean)(),
      ),
    ).toBe(false);
    expect(location.assign).not.toHaveBeenCalled();
    expect(
      await router.navigateByUrl(destination, { skipLocationChange: true }),
    ).toBe(false);
    expect(location.assign).not.toHaveBeenCalled();
    expect(
      await router.navigateByUrl(destination, { browserUrl: '/fiddle/import' }),
    ).toBe(false);
    expect(location.assign).not.toHaveBeenCalled();
    TestBed.resetTestingModule();
    const other = setup(PRODUCT_PROFILES.incidentius);
    expect(await other.router.navigateByUrl(destination)).toBe(false);
    expect(other.location.assign).not.toHaveBeenCalled();
    TestBed.resetTestingModule();
    const absent = setup(PRODUCT_PROFILES.datatug, null);
    expect(await absent.router.navigateByUrl(destination)).toBe(false);
  });
  it('rejects forged external/malformed serialization and performs at most one effect for one navigation', async () => {
    const { router, location } = setup();
    const navigation = {
      id: 77,
      extractedUrl: router.parseUrl('/fiddle/import'),
      extras: {},
    };
    vi.spyOn(router, 'currentNavigation').mockReturnValue(navigation as never);
    const serialize = vi.spyOn(router, 'serializeUrl');
    for (const invalid of [
      'https://foreign.test/fiddle/import',
      '//foreign.test/fiddle/import',
      '/fiddle/../fiddle/import',
      '/fiddle/import(aux:x)',
      '/fiddle/\\import',
    ]) {
      serialize.mockReturnValue(invalid);
      expect(
        TestBed.runInInjectionContext(() =>
          (fiddleDocumentHandoff as () => boolean)(),
        ),
      ).toBe(false);
    }
    expect(location.assign).not.toHaveBeenCalled();
    serialize.mockReturnValue(destination);
    TestBed.runInInjectionContext(() =>
      (fiddleDocumentHandoff as () => boolean)(),
    );
    TestBed.runInInjectionContext(() =>
      (fiddleDocumentHandoff as () => boolean)(),
    );
    expect(location.assign).toHaveBeenCalledTimes(1);
  });
});
