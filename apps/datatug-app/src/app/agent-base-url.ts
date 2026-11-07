import { getStoreUrl } from '@sneat/api';
import { isLocalAgentOrigin, localAgentBaseUrl } from './local-runtime';

/**
 * The two ids of the GitHub store in an address (`GITHUB_STORE_ID` of `@datatug/project-address`, and the bare store
 * type). Written out here, not imported: this runs at start-up, and importing the constant makes the bundler keep
 * the whole of that module in the initial bundle (about 3 kB); the spec asserts they are the same.
 */
export const GITHUB_STORE_IDS: readonly string[] = ['github.com', 'github'];

/** The store whose agent is used when the address names none: the default local agent (`datatug serve`). */
export const DEFAULT_AGENT_STORE_ID = 'localhost:8989';

/**
 * The agent base URL of a page that has no agent: a GitHub project is read from GitHub, never from an agent, and
 * this is not an address any request can reach (`about:` has no network). The agent base URL token must not be
 * empty (the semantic client's agent context throws on an empty one), and must not fall back to the local agent: a
 * visitor's browser would then call `localhost:8989` from a public page.
 */
export const NO_AGENT_BASE_URL = 'about:blank';

/** The first path segment as the router reads it: `//project`, `/(project/…)`, `/Project;a=1` are all `project`. */
function firstSegmentOf(pathname: string): string {
  const path = pathname.replace(/^\/+/, '').replace(/^\(/, '');
  return (path.split(/[/;()]/)[0] ?? '').toLowerCase();
}

/** The store of a store address (`/store/<id>…`) that names no project, or none. */
function storeIdOfStorePath(pathname: string): string | undefined {
  const segments = pathname.split('/');
  if (segments[1] !== 'store' || !segments[2]) {
    return undefined;
  }
  try {
    return decodeURIComponent(segments[2]);
  } catch {
    return segments[2];
  }
}

/**
 * The base URL of the agent API (`<agent>/datatug`) for the page at `pathname` (design
 * `demo-as-github-project.md` 3.4: `main.ts` read the store id out of `/store/<id>` and fell back to the local agent
 * on any other address, which gave a GitHub project at its short address `/project/github.com/…` an agent address).
 *
 * - any `/project/…` address (the short address of a GitHub project, or the hand-off address the holding page
 *   answers), and the GitHub store at its old addresses: no agent ({@link NO_AGENT_BASE_URL});
 * - `/store/<id>` and `/store/<id>/project/<id>/…`: the agent of that store;
 * - any other address: the default local agent.
 *
 * Only the STORE is read, never the project, so this does not need `parseProjectUrl` (which is not part of the
 * initial bundle: this runs at start-up, and the parser would add about 7 kB of it).
 */
export function agentBaseUrlOfPath(pathname: string): string {
  if (firstSegmentOf(pathname) === 'project') {
    return NO_AGENT_BASE_URL;
  }
  const explicitStoreId = storeIdOfStorePath(pathname);
  // Local mode (`datatug serve --web-ui`): the agent that served the page is the default agent.
  const local = localAgentBaseUrl();
  if (local && explicitStoreId === undefined) return local;
  const storeId = explicitStoreId ?? DEFAULT_AGENT_STORE_ID;
  return GITHUB_STORE_IDS.includes(storeId)
    ? NO_AGENT_BASE_URL
    : `${getStoreUrl(storeId)}/datatug`;
}

/**
 * Whether the page at `pathname` can be served by the default local agent, so the agent context may probe its
 * `agent-info` there (`DATATUG_AGENT_PROBE_ALLOWED`). A Space project's pages (`/space/<id>/…`: DataTug Cloud and
 * Detective projects) are served by datatug-cloud and a GitHub project's by GitHub, never by a local agent. Asked
 * with the address current at the time of the read, unlike {@link agentBaseUrlOfPath} (read once at start-up).
 */
export function agentProbeAllowedOnPath(pathname: string): boolean {
  return (
    firstSegmentOf(pathname) !== 'space' &&
    agentBaseUrlOfPath(pathname) !== NO_AGENT_BASE_URL
  );
}

/**
 * The store an incident address names in its `agent` query parameter (`/incidents[/…]?agent=<store id>&…`, the
 * incident pages' own agent selector, libs/.../incident-route-context.ts), or none.
 */
function storeIdOfIncidentAddress(
  pathname: string,
  search: string,
): string | undefined {
  if (firstSegmentOf(pathname) !== 'incidents') {
    return undefined;
  }
  return new URLSearchParams(search).get('agent') || undefined;
}

/**
 * The loopback agent named by an explicit `/store/<id>` route, or by the `agent` parameter of an incident address;
 * unlike the API base fallback, this never guesses. The session token goes only to this origin.
 */
export function explicitAgentOriginOfPath(
  pathname: string,
  search = '',
): string | undefined {
  const creationPage = /^\/new-project\/?$/.test(pathname);
  const params = new URLSearchParams(search);
  // A creation form explicitly selects its destination. Ambiguous or incomplete
  // addresses must never select one of the browser's stored agent credentials.
  if (
    creationPage &&
    (params.getAll('store').length !== 1 ||
      params.get('store') !== 'local' ||
      params.getAll('agentStore').length !== 1)
  )
    return undefined;
  const storeId = creationPage
    ? params.get('agentStore')
    : (storeIdOfStorePath(pathname) ??
      storeIdOfIncidentAddress(pathname, search));
  if (!storeId || GITHUB_STORE_IDS.includes(storeId)) return undefined;
  let url: URL;
  try {
    url = new URL(getStoreUrl(storeId), location.href);
  } catch {
    return undefined;
  }
  if (creationPage && (url.pathname !== '/' || url.search || url.hash))
    return undefined;
  if (
    (url.protocol === 'http:' || url.protocol === 'https:') &&
    !url.username &&
    !url.password &&
    (['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      isLocalAgentOrigin(url.origin))
  ) {
    return url.origin;
  }
  return undefined;
}
