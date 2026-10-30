import type { Page, Route } from '@playwright/test';
import { APP_ORIGIN } from './state';

/**
 * The local Sneat API origin the app selects in this lane
 * (`main-application.ts`: an emulator build served from 127.0.0.1 talks to
 * `http://127.0.0.1:8090/v0/`). This lane runs none of that backend, so nothing
 * here may reach a backend owned by someone else.
 */
export const LOCAL_API_ORIGIN = 'http://127.0.0.1:8090';

/** The project metadata endpoint the app reads on a project page. */
export const METADATA_PATH = '/v0/datatug/environments/state';

/** The account bootstrap endpoint a signed-in user without a stored record calls. */
export const BOOTSTRAP_PATH = '/v0/users/init_user_record';

/**
 * The exact project the journey opens, encoded the way
 * `formatGithubProjectApiKey` encodes a GitHub project (`repo@org@folder`).
 * The observed request (review evidence journey-2.log:87/109) carried exactly
 * these two parameters, in this order.
 */
export const EXPECTED_METADATA_QUERY = Object.freeze({
  storage: 'github.com',
  project: 'datatug-demo-project@datatug@demo-project-1',
});

/**
 * What this lane is allowed to do with the absent local API:
 *
 * - `metadata-unavailable`: the one documented project-metadata read, answered
 *   `503` because this lane has no project-metadata backend. The menu's
 *   environment selector already treats that failure as unavailable, so it does
 *   not need project state and must never be fed fake data.
 * - `bootstrap`: the optional account bootstrap the real backend would answer.
 *   The fixture seeds the persisted user directly, so the normal sign-in makes
 *   no such call and this journey never requires or claims one.
 * - `bootstrap-preflight`: the CORS preflight a real bootstrap POST would need.
 *   It carries no data and exists only so `bootstrap` stays usable.
 * - `unexpected`: every other method, path or parameter set. It is refused.
 */
export type LocalApiRequestClass =
  'metadata-unavailable' | 'bootstrap' | 'bootstrap-preflight' | 'unexpected';

/**
 * Exactly one key per expected parameter, no duplicates, no extras, and every
 * value byte-equal. A different project, storage or an added `branch` is not
 * the documented read and must not be answered as one.
 */
function sameQuery(
  actual: URLSearchParams,
  expected: Readonly<Record<string, string>>,
): boolean {
  const keys = [...actual.keys()];
  if (keys.length !== Object.keys(expected).length) return false;
  if (new Set(keys).size !== keys.length) return false;
  return Object.entries(expected).every(
    ([key, value]) => actual.get(key) === value,
  );
}

/**
 * Classifies a request before any answer is made. Pure, so the unit test can
 * prove the exact allowed shapes and every near miss without a browser.
 *
 * @param method the HTTP method, as the browser sent it
 * @param rawUrl the absolute request URL
 */
export function classifyLocalApiRequest(
  method: string,
  rawUrl: string,
): LocalApiRequestClass {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return 'unexpected';
  }
  if (url.origin !== LOCAL_API_ORIGIN) return 'unexpected';
  const verb = method.toUpperCase();
  if (
    verb === 'GET' &&
    url.pathname === METADATA_PATH &&
    sameQuery(url.searchParams, EXPECTED_METADATA_QUERY)
  )
    return 'metadata-unavailable';
  // The bootstrap endpoint has no query in the production contract; a query is
  // a different request and is refused rather than silently answered.
  if (url.search !== '') return 'unexpected';
  if (verb === 'POST' && url.pathname === BOOTSTRAP_PATH) return 'bootstrap';
  if (verb === 'OPTIONS' && url.pathname === BOOTSTRAP_PATH)
    return 'bootstrap-preflight';
  return 'unexpected';
}

export interface LocalApiGuard {
  /** Every refused request, as `METHOD URL`; the test asserts this is empty. */
  unexpected(): readonly string[];
  /** The documented metadata reads answered 503 (not asserted to occur). */
  metadataReads(): readonly string[];
  /** The optional bootstrap calls answered 200 (not asserted to occur). */
  bootstrapCalls(): readonly string[];
}

const LOCAL_API_URL = /^http:\/\/127\.0\.0\.1:8090(?:\/|$)/u;

function fulfillmentHeaders(route: Route): Record<string, string> {
  const request = route.request();
  const headers: Record<string, string> = {
    'access-control-allow-origin': APP_ORIGIN,
    'access-control-allow-credentials': 'true',
    vary: 'Origin',
  };
  if (request.method().toUpperCase() === 'OPTIONS') {
    headers['access-control-allow-methods'] = 'POST';
    const requested = request.headers()['access-control-request-headers'];
    if (requested) headers['access-control-allow-headers'] = requested;
    headers['access-control-max-age'] = '600';
  }
  return headers;
}

/**
 * Contains every request the page sends to the unowned local API origin.
 *
 * Only the exact documented metadata read and the optional exact bootstrap are
 * answered, with no query or vendor data. Every other request is recorded and
 * aborted (`blockedbyclient`) so it cannot leave for whatever happens to listen
 * on that shared port. The caller asserts `unexpected()` at the end of the
 * journey, after the normal sign-in and the final page state.
 */
export async function guardLocalApi(page: Page): Promise<LocalApiGuard> {
  const unexpected: string[] = [];
  const metadataReads: string[] = [];
  const bootstrapCalls: string[] = [];
  await page.route(LOCAL_API_URL, async (route) => {
    const request = route.request();
    const label = `${request.method()} ${request.url()}`;
    switch (classifyLocalApiRequest(request.method(), request.url())) {
      case 'metadata-unavailable':
        metadataReads.push(label);
        await route.fulfill({
          status: 503,
          headers: fulfillmentHeaders(route),
          json: { error: 'project_metadata_unavailable' },
        });
        return;
      case 'bootstrap':
        bootstrapCalls.push(label);
        await route.fulfill({
          status: 200,
          headers: fulfillmentHeaders(route),
          json: {},
        });
        return;
      case 'bootstrap-preflight':
        await route.fulfill({
          status: 204,
          headers: fulfillmentHeaders(route),
        });
        return;
      case 'unexpected':
        unexpected.push(label);
        await route.abort('blockedbyclient');
        return;
    }
  });
  return {
    unexpected: () => [...unexpected],
    metadataReads: () => [...metadataReads],
    bootstrapCalls: () => [...bootstrapCalls],
  };
}
