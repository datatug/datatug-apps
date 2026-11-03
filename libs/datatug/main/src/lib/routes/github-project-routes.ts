import { inject } from '@angular/core';
import { convertToParamMap } from '@angular/router';
import { readProjectApiQuery } from '../nav/project-api-routing';
import {
  CanMatchFn,
  RedirectCommand,
  Router,
  Routes,
  UrlMatcher,
  UrlSegment,
  UrlSegmentGroup,
  UrlTree,
} from '@angular/router';
import { Location } from '@angular/common';
import { PRODUCT_PROFILE } from '@datatug/product-profiles';
import { hasOutletGroup, pathHasOutletGroup } from '@datatug/project-address';
import {
  GithubAddressCheck,
  GithubAddressProblemState,
  githubRefOfSegments,
  readShortGithubAddress,
} from './github-project-address-check';
import {
  routingParamProjectId,
  routingParamStoreId,
} from '../core/datatug-routing-params';

// The short project route (design `demo-as-github-project.md` 3.3, 3.4, 3.4a):
//   /project/github.com/<owner>/<repo>[/<dir>…][/-/<page>…][?ref=<ref>]
// (founder 2026-10-23: no ref for the default branch; the legacy `…/<repo>/tree/<ref>[/<dir>…][/-/<page>…]` redirects).
// Inside the router the ref is the matrix parameter `ref` of the repository segment (the app's URL serializer moves
// it there from the query, and back), so that the matcher below can read it.
// opens the same project pages as `/store/github.com/project/<repo>@<owner>@<dir>/<page>` (which keeps working,
// with no redirect, until the held task G-A1d). A matcher consumes the project locator and supplies the two
// positional parameters every page and tracker already reads (`storeId`, `projectId`); the project pages are its
// children, unchanged. Only the DataTug product profile has it: the other profiles do not match it at all, as
// before this route existed.
//
// Two routes share the address, in this order:
//   1. the address check (github-project-address-check.ts), which matches every `/project/github.com/…` address
//      and either redirects to the canonical spelling, or says there is a problem (an address that cannot be a
//      project, or no project file there, or an outlet group: see below), or does not match so that route 2 takes
//      the address;
//   2. the project.
//
// The visitor's chat question (`msg`, and the old `q`) is removed; only the exact Quick Search page owns `q`. Whatever the
// inline script of the app concluded about the path (it cannot read every spelling of it the way the router does),
// route 1 removes chat question parameters, keeping Quick Search q and every other parameter/fragment.
// That holds for in-app navigations as well. A hand-off address (the project chat that arrived with a question) is
// never seen here: the app's hand-off route takes it first. When the browser put the question in the address itself
// (the first navigation of the page, Back and Forward), the guard also takes it out of that address and its history
// entry at once (stripQuestionFromBrowserAddress): the router writes the address only when the redirected
// navigation commits, which can be seconds later.
//
// An address with an outlet group (`…/a(b)/-/queries`, a folder called `a(b)` pasted from GitHub, or
// `…/chat(menu:x)`) is another address for the router than the one that was typed: its parser drops what follows the
// group (and, for an unnamed group, the group too). The problem page says it is not supported, instead of opening
// folder `a` silently. Matrix parameters (`…/queries;a=1`) are another spelling of an address, so the canonical
// redirect drops them.
//
// The fixed segments (`project`, `github.com`, `tree`, the first page) are read in any letter case and redirect to
// the lower-case address (`readShortGithubAddress`): the hand-off route and index.html read them so, and an address
// that either of them lets through must never reach the router's "no route matches" failure. A redirect is built
// from segments, not parsed from a string (`urlTreeOfPath`).

const paths = (segments: readonly UrlSegment[]): string[] =>
  segments.map((segment) => segment.path);

/** Consumes the locator of a project at its short address, and supplies `storeId` and `projectId` (canonical). */
export const githubProjectMatcher: UrlMatcher = (segments) => {
  const address = readShortGithubAddress(
    paths(segments),
    githubRefOfSegments(segments),
  );
  if (address.kind !== 'project') {
    return null;
  }
  return {
    consumed: segments.slice(0, address.locatorLength),
    posParams: {
      [routingParamStoreId]: new UrlSegment(address.parts.storeId, {}),
      [routingParamProjectId]: new UrlSegment(address.parts.projectId, {}),
    },
  };
};

/** Consumes every `/project/github.com/…` address, whole: whether it is a project or not is the check's to say. */
export const githubAddressMatcher: UrlMatcher = (segments) =>
  readShortGithubAddress(paths(segments), githubRefOfSegments(segments))
    .kind === 'not-short-github'
    ? null
    : { consumed: segments };

/**
 * The URL tree of a canonical path, built from its segments and not parsed from the string: the router's parser
 * reads `(` as the start of an outlet group, so a folder called `a(b)` would open another project. Each segment is
 * decoded here and the serializer encodes it again, parentheses included.
 */
export function urlTreeOfPath(
  path: string,
  queryParams: Record<string, string | string[]>,
  fragment: string | null,
): UrlTree {
  // A canonical GitHub address may end with `?ref=<ref>`: inside the router that is the repository segment's matrix
  // parameter (github-ref-url-serializer.ts).
  const queryAt = path.indexOf('?');
  const ref =
    queryAt < 0
      ? undefined
      : (new URLSearchParams(path.slice(queryAt + 1)).get('ref') ?? undefined);
  const segments = (queryAt < 0 ? path : path.slice(0, queryAt))
    .split('/')
    .slice(1)
    .map(
      (segment, i) =>
        new UrlSegment(
          decodeURIComponent(segment),
          i === 3 && ref !== undefined ? { ref } : {},
        ),
    );
  const primary = new UrlSegmentGroup(segments, {});
  const root = new UrlSegmentGroup([], { primary });
  primary.parent = root;
  return new UrlTree(root, { ...queryParams }, fragment);
}

/** The parameters that carry a visitor's question: the project chat's `msg`, and the old name of it, `q`. */
const QUESTION_PARAMS = ['msg', 'q'];

/** The parameters that carry a question at this address: Quick Search and the exact unsaved query editor own `q`; other pages retain the chat-privacy rule. */
function questionParamsOf(
  segments: readonly UrlSegment[],
  allowSearchQuery: boolean,
): readonly string[] {
  const address = readShortGithubAddress(
    paths(segments),
    githubRefOfSegments(segments),
  );
  return allowSearchQuery &&
    address.kind === 'project' &&
    ['/quick-search', '/query'].includes(address.parts.rest)
    ? ['msg']
    : QUESTION_PARAMS;
}

/**
 * The URL of this navigation without the visitor's question, in every other way as it was (path as typed, other
 * parameters, fragment); undefined when it has none, or when there is no navigation (a guard run outside one).
 */
function withoutQuestion(
  router: Router,
  questionParams: readonly string[],
): UrlTree | undefined {
  const typed = router.getCurrentNavigation()?.extractedUrl;
  if (
    !typed ||
    !questionParams.some((name) =>
      Object.prototype.hasOwnProperty.call(typed.queryParams, name),
    )
  ) {
    return undefined;
  }
  const kept = Object.fromEntries(
    Object.entries(typed.queryParams).filter(
      ([name]) => !questionParams.includes(name),
    ),
  );
  return new UrlTree(typed.root, kept, typed.fragment);
}

/** A query-string pair's key as the router reads it: `+` is a space, percent-decoded (as typed when it does not decode). */
function keyOfPair(pair: string): string {
  const raw = pair.split('=')[0].replace(/\+/g, ' ');
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

/**
 * Takes the visitor's question out of the browser's address at once, when that address is the one this navigation
 * opens: the first navigation of the page, and Back and Forward, where the browser put it there, question and all.
 * The redirect this guard returns does not do it soon enough: the router writes the address only when the
 * navigation it redirects to commits, after the project check, the lazy project pages and their guards. Until then
 * the question would stay in the address bar and in the history entry (seconds on a slow machine; the e2e spec's
 * Back/Forward test failed on CI for this). This does not depend on when, or whether, the router commits.
 *
 * Only the question's parameters go: the path, every other parameter and the fragment stay as the browser has
 * them, so the guard of the redirected navigation still reads the address as typed (an outlet group:
 * urlHasOutletGroup). An in-app navigation never put the question in the address bar, and the entry it starts from
 * is another page's: it is left alone, and the redirect alone keeps the question out (the router writes no address
 * before it commits).
 */
function stripQuestionFromBrowserAddress(
  router: Router,
  location: Location,
  questionParams: readonly string[],
): void {
  const typed = router.getCurrentNavigation()?.extractedUrl;
  const shown = location.path(true);
  if (
    !typed ||
    router.serializeUrl(router.parseUrl(shown)) !== router.serializeUrl(typed)
  ) {
    return;
  }
  const hashAt = shown.indexOf('#');
  const beforeHash = hashAt < 0 ? shown : shown.slice(0, hashAt);
  const fragment = hashAt < 0 ? '' : shown.slice(hashAt);
  const queryAt = beforeHash.indexOf('?');
  if (queryAt < 0) {
    return;
  }
  const pairs = beforeHash.slice(queryAt + 1).split('&');
  const kept = pairs.filter(
    (pair) => !questionParams.includes(keyOfPair(pair)),
  );
  if (kept.length === pairs.length) {
    return;
  }
  // The router reads `//project/…` as `/project/…`; to the History API it would be an address on another host.
  const path = beforeHash.slice(0, queryAt).replace(/^\/{2,}/, '/');
  try {
    location.replaceState(
      path + (kept.length > 0 ? `?${kept.join('&')}` : '') + fragment,
      '',
      location.getState(),
    );
  } catch {
    // A browser that refuses (an exotic embedding) keeps the question until the router replaces the address.
  }
}

/**
 * Whether the router reads the URL of this navigation as having an outlet group. A named group
 * (`…/chat(menu:x)`) is in the URL tree. An unnamed one (`…/a(b)/-/queries`) leaves nothing in it: the parser
 * drops it with the rest of the path, so only the address as typed shows it. That is the browser's own address,
 * when this navigation is the one that put it there (the first navigation of the page, Back and Forward); an
 * in-app navigation builds its URL from segments (`urlTreeOfPath`, `projectUrl`), which encode parentheses.
 */
export function urlHasOutletGroup(
  router: Router,
  location: Pick<Location, 'path'>,
): boolean {
  const typed = router.getCurrentNavigation()?.extractedUrl;
  if (!typed) {
    return false;
  }
  if (hasOutletGroup(typed.root.children['primary'])) {
    return true;
  }
  const asTyped = location.path().split(/[?#]/)[0];
  const pathOf = (tree: UrlTree): string =>
    router.serializeUrl(new UrlTree(tree.root, {}, null));
  return (
    pathHasOutletGroup(asTyped) &&
    pathOf(router.parseUrl(asTyped)) === pathOf(typed)
  );
}

/**
 * Whether a segment has a matrix parameter, another spelling of the address, but for the repository segment's `ref`,
 * which is how the router holds the address's `?ref=` (github-ref-url-serializer.ts).
 */
function hasMatrixParameters(segments: readonly UrlSegment[]): boolean {
  return segments.some((segment, i) =>
    Object.keys(segment.parameters).some(
      (name) => !(i === 3 && name === 'ref'),
    ),
  );
}

/** The short route belongs to the DataTug product profile only. */
export const datatugProfileForShortRoute = (): boolean =>
  inject(PRODUCT_PROFILE).id === 'datatug';

/**
 * `canMatch` of the address route. True when the page to show is the problem page (it has been told which problem);
 * a UrlTree for the canonical spelling; false when the address is a project that the project route should open.
 */
export const githubAddressCanMatch: CanMatchFn = async (_route, segments) => {
  if (!datatugProfileForShortRoute()) {
    return false;
  }
  const router = inject(Router);
  // The question first, before anything is asked of GitHub: the address may be kept in the address bar for as long
  // as that takes.
  const location = inject(Location);
  const outletGroup = urlHasOutletGroup(router, location);
  const questionParams = questionParamsOf(segments, !outletGroup);
  const stripped = withoutQuestion(router, questionParams);
  if (stripped) {
    stripQuestionFromBrowserAddress(router, location, questionParams);
    return stripped;
  }
  const check = inject(GithubAddressCheck);
  const state = inject(GithubAddressProblemState);
  if (outletGroup) {
    state.problem.set({ kind: 'unsupported', reason: 'invalid-path-segment' });
    return true;
  }
  const typed = router.getCurrentNavigation()?.extractedUrl;
  if (typed && Object.prototype.hasOwnProperty.call(typed.queryParams, 'ref')) {
    // A `ref` the serializer left in the query: given twice, or beside a matrix `ref`. No one project.
    state.problem.set({ kind: 'unsupported', reason: 'invalid-path-segment' });
    return true;
  }
  if (
    typed &&
    Object.prototype.hasOwnProperty.call(typed.queryParams, 'projectApi')
  ) {
    // Private registered projects are resolved by the authenticated API. Never
    // ask the anonymous manifest/default-branch reader about this address.
    const address = readShortGithubAddress(
      paths(segments),
      githubRefOfSegments(segments),
    );
    try {
      const selection = readProjectApiQuery(
        convertToParamMap(typed.queryParams),
      );
      if (
        selection.projectApi !== 'cloud' ||
        address.kind !== 'project' ||
        address.parts.github?.ref !== undefined
      )
        throw new Error('Invalid common route');
      if (!address.parts.isCanonical || hasMatrixParameters(segments)) {
        return urlTreeOfPath(
          address.parts.canonicalPath,
          typed.queryParams,
          typed.fragment,
        );
      }
      return false;
    } catch {
      state.problem.set({
        kind: 'unsupported',
        reason: 'invalid-path-segment',
      });
      return true;
    }
  }
  const decision = await check.decide(paths(segments), {
    matrixParameters: hasMatrixParameters(segments),
    ref: githubRefOfSegments(segments),
  });
  switch (decision.kind) {
    case 'redirect': {
      // Another spelling of the address (a legacy `/tree/<ref>/…`, `?ref=HEAD`, case, `.git`…) is REPLACED in the
      // history by the canonical one: Back never returns to the old spelling.
      return new RedirectCommand(
        urlTreeOfPath(
          decision.path,
          typed?.queryParams ?? {},
          typed?.fragment ?? null,
        ),
        { replaceUrl: true },
      );
    }
    case 'problem':
      state.problem.set(decision.problem);
      return true;
    default:
      return false;
  }
};

export const githubProjectRoutes: Routes = [
  {
    matcher: githubAddressMatcher,
    canMatch: [githubAddressCanMatch],
    loadComponent: () =>
      import('./github-address-problem-page.component').then(
        (m) => m.GithubAddressProblemPageComponent,
      ),
  },
  {
    matcher: githubProjectMatcher,
    canMatch: [datatugProfileForShortRoute],
    loadChildren: () =>
      import('./datatug-routing-proj').then(
        (m) => m.DatatugProjectRoutingModule,
      ),
  },
];
