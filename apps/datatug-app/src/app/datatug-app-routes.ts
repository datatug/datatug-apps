import { inject, InjectionToken } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import {
  CanActivateFn,
  CanMatchFn,
  RedirectCommand,
  Router,
  Routes,
  UrlSegment,
  UrlMatchResult,
  UrlSegmentGroup,
  UrlTree,
} from '@angular/router';
import { PRODUCT_PROFILE, tabStorage } from '@datatug/product-profiles';
import {
  DEMO_PROJECT_REF,
  hasOutletGroup,
  projectUrl,
} from '@datatug/project-address';
import { cliChatCapability } from './cli-chat-capability';
import {
  DEMO_HANDOFF_KEY,
  DEMO_HANDOFF_STASH,
  handoffAsked,
  handoffDecision,
  searchAsksQuestion,
  searchOfQueryParams,
} from './demo-handoff-asked';
import { handoffUrlMatcher, routeSegments } from './demo-handoff-path';
import { CheckoutLoadErrorComponent } from './checkout/checkout-load-error.component';
import recordsetcompareLock from '../../recordsetcompare-lock.json';

// Task 13 (S108, spec/research/2026-09-09-layered-acl-reconciliation.md,
// datatug/datatug): the read-only worktree
// `.worktrees/datatug-apps-layered-acl-query` (5ebb264) adds `pwa/repo/:repo/
// agent/:agentId` and `agent/:agentId` routes, both loading its own
// `OpenVaultDBPageComponent`. Deliberately NOT ported — `store/http-<host>:
// <port>` (nav-models.ts's `parseDatatugStoreRef`, Task 12/15, PRs #63/#65/
// #79) is the one store-id/agent-URL convention this app supports; a second,
// competing convention is exactly what Task 15 was created to avoid. See
// `datatug-app-routes.spec.ts` for the regression guard.

// The places a hand-off from the sites lands: datatug.io's "Ask DataTug" button opens `/demo`, and the project's
// `start-chat` page (founder ruling 2026-10-03, design demo-as-github-project.md 3.1) is the confirmation page that
// takes the question after `#`. `/demo` without a question opens the demo project (founder 2026-10-23). Until the live
// demo can answer a question, a question on either shows one holding page instead of
// failing to match any route, which opens Sentry's crash-report dialog and loses the visitor's question. No flag and
// no sign-in. demo-handoff-capture.ts explains how the question is taken out of the address bar before analytics
// starts, and which addresses may show it back (isTrustedHandoff: `/demo` and the demo project's own start-chat;
// any other repository gets neutral wording and no question). Registered ahead of the root feature routes; every
// other path is matched exactly as before.
//
// What each address gets (demo-handoff-asked.ts decides, from what index.html kept of the query):
//   - `/demo` and `/demo/start` (the demo's short opening address, founder 2026-10-24; one hand-off, identical
//     behaviour): without a question a replacing redirect to the demo project, with one the page.
//   - `/project/github.com/<owner>/<repo>[/<dir>…/-]/start-chat[?ref=<ref>]` (and the legacy
//     `…/<repo>/tree/<ref>[/<dir>…]/-/start-chat`): the page, always (with a question or without: nothing to confirm
//     is still a page that says so).
//   - `/project/github.com/<owner>/<repo>[/<dir>…/-]/chat[?ref=<ref>]` (and the legacy `…/tree/<ref>[/<dir>…]/-/chat`) that arrived with a question (`msg`, or `q`; the old
//     hand-off address): moved, replacing it, to the start-chat address of the same project, with no question in it.
//     Without a question it is the chat page of that project, opened at its short address like every other page of
//     it (the short project route, in the datatug-main routes). `/chat` never reads a question.
//   - the old form of a project address, and every other short address, are never hand-offs.
//
// One route with a matcher, not three `path`s: Angular's literal segments are case-sensitive, and `/Demo` must
// show the page too, as must `/demo;x=1` (the router ignores matrix parameters). demo-handoff-path.ts holds the
// rules, which index.html's inline script repeats so that the query is stripped for exactly these addresses.
//
// Only the DataTug product profile has the page: app.incidentius.com serves the same bundle and has no demo, so
// there the same addresses go to `/` (and on to that profile's home) instead of failing to match, which would
// raise NG04002, a Sentry event and the crash-report dialog. (A route guard, not a component, so product-profiles'
// rule that a component never branches on the profile's identity is not what this is.)
const demoHoldingPage = () =>
  import('./demo-holding-page.component').then(
    (m) => m.DemoHoldingPageComponent,
  );

/** Only the old first-party Chinook demo address is an alias of the consolidated project. */
export const legacyChinookDemoMatcher = (
  segments: UrlSegment[],
  group: UrlSegmentGroup,
) => {
  if (hasOutletGroup(group)) return null;
  if (segments.some((segment) => !/^[\x20-\x7e]+$/.test(segment.path)))
    return null;
  const names = segments.map((segment) => segment.path.toLowerCase());
  if (
    names[0] !== 'project' ||
    names[1] !== 'github.com' ||
    names[2] !== 'datatug' ||
    names[3] !== 'chinook-demo'
  )
    return null;
  // A `?ref=` (inside the router, the repository segment's matrix parameter `ref`) other than the default branch is
  // another version of that repository, never the alias; `?ref=HEAD` is the default branch spelled out.
  const ref = segments[3].parameters['ref'];
  if (ref !== undefined && ref !== 'HEAD') return null;
  const rest = names.slice(4);
  if (rest[0] === 'tree' && segments[5]?.path !== 'HEAD') return null;
  if (!(
    rest.length === 0 ||
    (rest.length === 1 && (rest[0] === 'chat' || rest[0] === 'start-chat')) ||
    (rest.length === 2 &&
      rest[0] === '-' &&
      (rest[1] === 'chat' || rest[1] === 'start-chat')) ||
    (rest.length === 2 && rest[0] === 'tree' && rest[1] === 'head') ||
    (rest.length === 4 &&
      rest[0] === 'tree' &&
      rest[1] === 'head' &&
      rest[2] === '-' &&
      (rest[3] === 'chat' || rest[3] === 'start-chat'))
  ))
    return null;
  return { consumed: segments };
};

/**
 * The site's historic folder/start-chat spelling (`…/demo-project-1/start-chat`, no `/-/`) names only this one shared
 * project. (`…/demo-project-1` itself is the canonical address now, founder 2026-10-23, and opens as any project.)
 */
export const canonicalDemoShortMatcher = (
  segments: UrlSegment[],
  group: UrlSegmentGroup,
) => {
  if (
    hasOutletGroup(group) ||
    segments.some((segment) => !/^[\x20-\x7e]+$/.test(segment.path))
  )
    return null;
  const names = segments.map((segment) => segment.path.toLowerCase());
  if (names.length !== 6) return null;
  if (
    names.slice(0, 5).join('/') !==
    'project/github.com/datatug/datatug-demo-project/demo-project-1'
  )
    return null;
  if (names[5] !== 'start-chat') return null;
  return { consumed: segments };
};

export const redirectLegacyChinookDemo: CanMatchFn = (_route, segments) => {
  if (!datatugProfileOnly()) return inject(Router).parseUrl('/');
  const names = segments.map((segment) => segment.path);
  const page = segments.at(-1)?.path.toLowerCase();
  let asked = false;
  if (page === 'chat' || page === 'start-chat') {
    const router = inject(Router);
    const routerSearch = searchOfQueryParams(
      router.getCurrentNavigation()?.extractedUrl.queryParams ?? {},
    );
    if (page === 'chat') {
      asked = handoffAsked(names, undefined, routerSearch);
      if (
        asked &&
        typeof (window as unknown as Record<string, unknown>)[
          DEMO_HANDOFF_STASH
        ] !== 'string'
      ) {
        try {
          const saved = tabStorage()?.getItem(DEMO_HANDOFF_KEY) ?? '';
          const split = saved.indexOf('?');
          if (
            split >= 0 &&
            routeSegments(saved.slice(0, split))
              .map((value) => value.toLowerCase())
              .join('/') === names.map((value) => value.toLowerCase()).join('/')
          ) {
            (window as unknown as Record<string, unknown>)[DEMO_HANDOFF_STASH] =
              saved.slice(split);
          }
        } catch {
          /* Blocked storage leaves only the current page-load hand-off. */
        }
      }
    } else if (
      routerSearch &&
      typeof (window as unknown as Record<string, unknown>)[
        DEMO_HANDOFF_STASH
      ] !== 'string'
    ) {
      (window as unknown as Record<string, unknown>)[DEMO_HANDOFF_STASH] =
        routerSearch;
    }
  } else {
    delete (window as unknown as Record<string, unknown>)[DEMO_HANDOFF_STASH];
  }
  const suffix =
    page === 'chat' || page === 'start-chat'
      ? ['-', asked ? 'start-chat' : page]
      : [];
  // The folder/start-chat alias is of this same repository: its `?ref=` (the repository segment's matrix parameter)
  // names the version and is carried over (review of eb9f5b26, 2). The Chinook alias never has one other than HEAD.
  const destination = urlTreeOfSegments(
    [
      'project',
      'github.com',
      'datatug',
      'datatug-demo-project',
      'demo-project-1',
      ...suffix,
    ],
    segments[3]?.parameters['ref'],
  );
  if (suffix.length) {
    // The key is the path alone: a `?ref=` stays in the address, not in the kept question.
    const canonicalPath = inject(Router)
      .serializeUrl(destination)
      .split('?')[0];
    let search = (window as unknown as Record<string, unknown>)[
      DEMO_HANDOFF_STASH
    ];
    if (typeof search !== 'string' || !searchAsksQuestion(search)) {
      try {
        const saved = tabStorage()?.getItem(DEMO_HANDOFF_KEY) ?? '';
        const split = saved.indexOf('?');
        const stored = split < 0 ? [] : routeSegments(saved.slice(0, split));
        if (
          stored.length === names.length &&
          stored.every((part) => /^[\x20-\x7e]+$/.test(part)) &&
          (names[4]?.toLowerCase() !== 'tree' || stored[5] === 'HEAD') &&
          stored.map((part) => part.toLowerCase()).join('/') ===
            names.map((part) => part.toLowerCase()).join('/')
        ) {
          search = saved.slice(split);
        }
      } catch {
        /* Blocked storage leaves this page's in-memory hand-off intact. */
      }
    }
    if (typeof search === 'string' && searchAsksQuestion(search)) {
      (window as unknown as Record<string, unknown>)[DEMO_HANDOFF_STASH] =
        search;
      try {
        tabStorage()?.setItem(DEMO_HANDOFF_KEY, canonicalPath + search);
      } catch {
        /* A blocked store still permits this page-load hand-off. */
      }
    }
  }
  return new RedirectCommand(destination, { replaceUrl: true });
};

// Both exact aliases use the same canonical destination and question rekeying.
export const redirectCanonicalDemoShort = redirectLegacyChinookDemo;

/** The hand-off page belongs to the DataTug product profile only. */
export const datatugProfileOnly = (): boolean =>
  inject(PRODUCT_PROFILE).id === 'datatug';

/**
 * The URL tree of an address built from its decoded segments, not parsed from a string: the router's parser reads
 * `(` as the start of an outlet group and `//` as a boundary, and the serializer encodes each segment again.
 */
function urlTreeOfSegments(segments: readonly string[], ref?: string): UrlTree {
  // `ref`: the GitHub project's `?ref=`, inside the router the repository segment's matrix parameter (index 3).
  // `HEAD` is the default branch spelled out: the address has no ref (founder 2026-10-23).
  const primary = new UrlSegmentGroup(
    segments.map(
      (segment, i) =>
        new UrlSegment(
          segment,
          i === 3 && ref !== undefined && ref !== 'HEAD' ? { ref } : {},
        ),
    ),
    {},
  );
  const root = new UrlSegmentGroup([], { primary });
  primary.parent = root;
  return new UrlTree(root, {}, null);
}

/**
 * `canMatch` of the hand-off route: under the DataTug profile a replacing redirect to the demo project for `/demo`
 * without a question, the page for `/demo` with one and for a start-chat address, a
 * replacing redirect to start-chat for an old project chat address that arrived with a question, and no match (the
 * router goes on to the project routes) for a project chat address without one; under every other profile, the root.
 */
export const handoffOrRoot: CanMatchFn = (_route, segments) => {
  const router = inject(Router);
  if (!datatugProfileOnly()) return router.parseUrl('/');
  // The query the router has is normally empty (index.html's script took it out of the address bar before the
  // router started). It is not when the script reads the path another way than the router does: then a question in
  // it is as good as one the script stashed (demo-handoff-asked.ts).
  const decision = handoffDecision(
    segments.map((segment) => segment.path),
    undefined,
    searchOfQueryParams(
      router.getCurrentNavigation()?.extractedUrl.queryParams ?? {},
    ),
  );
  if (decision.kind === 'open-demo-project')
    return new RedirectCommand(
      router.parseUrl(projectUrl(DEMO_PROJECT_REF) + decision.search),
      { replaceUrl: true },
    );
  if (decision.kind === 'move-to-start-chat')
    return new RedirectCommand(
      // The ref names the project: it stays (review of eb9f5b26, 1).
      urlTreeOfSegments(decision.segments, segments[3]?.parameters['ref']),
      { replaceUrl: true },
    );
  return decision.kind === 'page';
};

/**
 * `/demo/sqlite[/<dataset>[/table/<table>]]`: DemoDB.dev's "Explore SQLite in DataTug" opens a writable local copy
 * of the dataset in this browser (DemoSqlitePageComponent). The literal segments match case-insensitively, as the
 * dataset id does (an unknown id gets the page's "no such dataset" list); the table name keeps its case.
 */
export const demoSqliteMatcher = (
  segments: UrlSegment[],
  group: UrlSegmentGroup,
): UrlMatchResult | null => {
  if (hasOutletGroup(group)) return null;
  const names = segments.map((segment) => segment.path.toLowerCase());
  if (names[0] !== 'demo' || names[1] !== 'sqlite') return null;
  if (segments.length === 2) return { consumed: segments };
  if (segments.length === 3)
    return { consumed: segments, posParams: { dataset: segments[2] } };
  if (segments.length === 5 && names[3] === 'table')
    return {
      consumed: segments,
      posParams: { dataset: segments[2], table: segments[4] },
    };
  return null;
};

/**
 * `/demo/ovdb[/<database>[/table/<table>]]`: DemoDB.dev's "Explore PostgreSQL in DataTug" opens a hosted, read-only
 * PostgreSQL edition (`<dataset>-postgresql`) through the public OpenVaultDB server (DemoOvdbPageComponent). Matched
 * like demoSqliteMatcher: literal segments case-insensitively, the table name with its case.
 */
export const demoOvdbMatcher = (
  segments: UrlSegment[],
  group: UrlSegmentGroup,
): UrlMatchResult | null => {
  if (hasOutletGroup(group)) return null;
  const names = segments.map((segment) => segment.path.toLowerCase());
  if (names[0] !== 'demo' || names[1] !== 'ovdb') return null;
  if (segments.length === 2) return { consumed: segments };
  if (segments.length === 3)
    return { consumed: segments, posParams: { database: segments[2] } };
  if (segments.length === 5 && names[3] === 'table')
    return {
      consumed: segments,
      posParams: { database: segments[2], table: segments[4] },
    };
  return null;
};

export const checkoutOrRoot: CanMatchFn = () =>
  datatugProfileOnly() ? true : inject(Router).parseUrl('/');

// The rejected promise branch covers only the lazy module import. A loaded
// component's constructor, rendering, auth, and payment errors stay on their
// existing paths. Never include the rejection or URL in diagnostics.
const loadBusinessCheckoutPage = () =>
  import('./checkout/business-checkout-page.component').then(
    (module) => module.BusinessCheckoutPageComponent,
    () => {
      console.warn('business_checkout_page_import_failed');
      return CheckoutLoadErrorComponent;
    },
  );

const loadProCheckoutPage = () =>
  import('./checkout/checkout-page.component').then(
    (module) => module.CheckoutPageComponent,
    () => {
      console.warn('pro_checkout_page_import_failed');
      return CheckoutLoadErrorComponent;
    },
  );

/** Browser document boundary; tests replace the native navigation capability, not the guard. */
export const FIDDLE_DOCUMENT_LOCATION = new InjectionToken<
  Pick<Location, 'origin' | 'assign' | 'replace'> | undefined
>('FIDDLE_DOCUMENT_LOCATION', {
  providedIn: 'root',
  factory: () => inject(DOCUMENT).defaultView?.location,
});
const assignedFiddleNavigations = new WeakMap<Router, number>();

/** A local SQL workspace must receive a fresh document and its Worker policy. */
export const fiddleDocumentHandoff: CanActivateFn = () => {
  if (inject(PRODUCT_PROFILE).id !== 'datatug') return false;
  const router = inject(Router),
    navigation = router.currentNavigation();
  const browserLocation = inject(FIDDLE_DOCUMENT_LOCATION);
  if (
    !navigation ||
    !browserLocation ||
    navigation.extras.skipLocationChange ||
    navigation.extras.browserUrl
  )
    return false;
  try {
    const serialized = router.serializeUrl(navigation.extractedUrl);
    if (
      !serialized.startsWith('/') ||
      serialized.startsWith('//') ||
      serialized.includes('\\')
    )
      return false;
    const path = serialized.split(/[?#]/, 1)[0];
    if (
      !/^\/fiddle\/import\/?$/.test(path) &&
      !/^\/fiddle\/querydock\/[A-Za-z0-9_-]{16,128}\/[1-9][0-9]*\/?$/.test(path)
    )
      return false;
    const target = new URL(serialized, browserLocation.origin);
    if (
      !['https:', 'http:'].includes(target.protocol) ||
      target.origin !== browserLocation.origin ||
      target.pathname !== path
    )
      return false;
    if (assignedFiddleNavigations.get(router) === navigation.id) return false;
    assignedFiddleNavigations.set(router, navigation.id);
    if (navigation.extras.replaceUrl) browserLocation.replace(target.href);
    else browserLocation.assign(target.href);
  } catch {
    // No target payload in errors/logs and no fallback to the old location.
  }
  return false; // canActivate cancels; canMatch(false) would fall through to the friendly 404.
};

export const routes: Routes = [
  {
    path: 'auth/callback',
    loadComponent: () =>
      import('@sneat/datatug-main/app-runtime').then((main) =>
        main.loadProductAuthCallback(),
      ),
  },
  {
    path: 'fiddle',
    children: [
      { path: '**', canActivate: [fiddleDocumentHandoff], children: [] },
    ],
  },
  ...[
    'subscriptions/:accountId/transfer',
    'subscriptions/:accountId',
    'subscriptions',
  ].map((path) => ({
    path,
    canMatch: [checkoutOrRoot],
    data: { subscriptionTransfer: path.endsWith('/transfer') },
    loadComponent: () =>
      import('./checkout/subscription-settings-page.component').then(
        (m) => m.SubscriptionSettingsPageComponent,
      ),
  })),
  {
    path: 'checkout/sign-in',
    canMatch: [checkoutOrRoot],
    data: { checkoutAuth: true },
    loadComponent: loadProCheckoutPage,
  },
  ...['business/checkout/return', 'business/checkout'].map((path) => ({
    path,
    canMatch: [checkoutOrRoot],
    data: { businessCheckoutReturn: path === 'business/checkout/return' },
    loadComponent: path.endsWith('/return')
      ? loadBusinessCheckoutPage
      : loadProCheckoutPage,
  })),
  ...['subscribe', 'pricing/return'].map((path) => ({
    path,
    canMatch: [checkoutOrRoot],
    data: { checkoutReturn: path === 'pricing/return' },
    loadComponent: loadProCheckoutPage,
  })),
  {
    matcher: demoSqliteMatcher,
    // DataTug profile only: app.incidentius.com serves the same bundle and has no demo.
    canMatch: [checkoutOrRoot],
    loadComponent: () =>
      import('@sneat/datatug-main/app-runtime').then((m) =>
        m.loadDemoSqlitePage(),
      ),
  },
  {
    matcher: demoOvdbMatcher,
    // DataTug profile only, like /demo/sqlite.
    canMatch: [checkoutOrRoot],
    loadComponent: () =>
      import('@sneat/datatug-main/app-runtime').then((m) =>
        m.loadDemoOvdbPage(),
      ),
  },
  {
    // tugql.org "Try in DataTug.app": `/try#tugql=<base64url gzip TugQL text>` (pages/try-tugql). DataTug profile only.
    path: 'try',
    canMatch: [checkoutOrRoot],
    loadComponent: () =>
      import('@sneat/datatug-main/app-runtime').then((m) =>
        m.loadTryTugqlPage(),
      ),
  },
  {
    path: 'demo/logs',
    canMatch: [checkoutOrRoot],
    loadComponent: () =>
      import('@sneat/datatug-main/app-runtime').then((m) =>
        m.loadDemoLogsPage(),
      ),
  },
  {
    matcher: legacyChinookDemoMatcher,
    canMatch: [redirectLegacyChinookDemo],
    loadComponent: demoHoldingPage,
  },
  {
    matcher: canonicalDemoShortMatcher,
    canMatch: [redirectCanonicalDemoShort],
    loadComponent: demoHoldingPage,
  },
  {
    matcher: handoffUrlMatcher,
    canMatch: [handoffOrRoot],
    loadComponent: demoHoldingPage,
  },
  {
    path: 'store/:storeId/project/:projectId/chat',
    canMatch: [() => !!cliChatCapability()],
    loadComponent: () =>
      import('./cli-chat-page.component').then((m) => m.CliChatPageComponent),
  },
  {
    path: 'chat',
    loadComponent: () =>
      import('./cli-chat-page.component').then((m) => m.CliChatPageComponent),
  },
  {
    path: 'hello-world',
    loadChildren: () =>
      import('./hello-world-page.component').then(
        (m) => m.HelloWorldPageComponent,
      ),
  },
  {
    path: 'debug',
    loadComponent: () =>
      import('./debug-page.component').then((m) => m.DebugPageComponent),
  },
  // DataTug's own join page for a project invite, `/join/group?id=<inviteID>&project=<projectID>#pin=<pin>`
  // (first-cloud-project-journey REQ share-with-a-friend). Public: it shows the invite anonymously and asks for
  // sign-in at Join. The page itself provides contactus's InviteService, so the app (the composition root), never
  // datatug-main, imports `@sneat/extension-contactus`, and only in this lazily loaded chunk.
  {
    path: 'join/:spaceType',
    loadChildren: async () => {
      const [main, page] = await Promise.all([
        import('@sneat/datatug-main'),
        import('./join/datatug-join-page.component'),
      ]);
      return [
        {
          path: '',
          providers: [
            {
              provide: page.JOIN_PROJECT_API,
              useFactory: () => inject(main.ProjectSharingService),
            },
          ],
          component: page.DatatugJoinPageComponent,
        },
      ];
    },
  },
  {
    // The side menu is lazy-loaded into the named "menu" outlet in the app
    // shell, so it is code-split out of the initial bundle and the router (not
    // a static import) handles its loading.
    path: '',
    outlet: 'menu',
    loadComponent: () =>
      import('@sneat/datatug-main/app-runtime').then((m) =>
        m.loadDatatugMenu(),
      ),
  },
  {
    path: '',
    loadChildren: async () => {
      const main = await import('@sneat/datatug-main/app-runtime');
      return [
        {
          path: '',
          providers: [
            {
              provide: main.PUBLIC_SQLITE_COMPARE_WASM_PIN,
              useValue: Object.freeze({
                wasmSHA256:
                  recordsetcompareLock.files['recordsetcompare.wasm'].sha256,
                wasmBytes:
                  recordsetcompareLock.files['recordsetcompare.wasm'].bytes,
              }),
            },
          ],
          loadChildren: () => main.loadDatatugRoutingModule(),
        },
      ];
    },
  },
  // The shared Sneat login page (@sneat/auth-ui) sends a signed-in user on to the space that is saved for them:
  // `/space/<type>/<id>` (a Sneat family or company space), a route of sneat.app that DataTug does not have. Its
  // "Continue" button and every fresh sign-in ended in `NG04002: Cannot match any routes. URL Segment:
  // 'space/family/<id>'` and the crash dialog. DataTug has no space home: that address is the root, which the
  // product profile sends on to its own home (`/home`, or `/incidents` at app.incidentius.com). Exact match only:
  // `space/:spaceId/store/...` (a space-owned project) and `space/<type>/<id>/settings/sso` are different routes.
  {
    path: 'space/:spaceType/:spaceId',
    pathMatch: 'full',
    redirectTo: '/',
  },
];

/**
 * Last of all, after the auth routes (main.ts): any address no route answers (`/my/profile`, a mistyped path) is a
 * friendly 404, never NG04002 and Sentry's crash dialog. A project address has its own project-scoped 404 (datatug-main).
 */
export const notFoundRoute: Routes[number] = {
  path: '**',
  loadComponent: () =>
    import('@sneat/datatug-main/app-runtime').then((m) => m.loadNotFoundPage()),
};
