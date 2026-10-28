import { expect, test } from '../helpers/demodb-guard';
import { installFakeGithub } from '../helpers/fake-github';
import { demoProjectPin } from '../helpers/github-pins';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Locator, Page, Request } from '@playwright/test';
import { guardLocalApi } from './account-api-guard';
import { PROXY_DELAY_MS, readFixtureState, type BrowserProviderFixtureState } from './state';

const PROJECT_BASE =
  '/project/github.com/datatug/datatug-demo-project/demo-project-1/-';

interface ProviderCase {
  readonly id: 'couchdb' | 'postgrest';
  readonly queryId: string;
  readonly resource: string;
  readonly title: string;
  readonly queryMethod: 'GET' | 'POST';
  readonly identityColumn: string;
  readonly fractionColumn: string;
  /**
   * The fields this journey connects with, in the order the product dialog
   * offers them (the fixture's discovery order minus `excludedField`). The
   * saved profile must restore exactly this selection.
   */
  readonly fields: readonly string[];
  /** A field the fixture really discovers that the selection leaves out. */
  readonly excludedField: string;
  readonly identityText: (sequence: number) => string;
  readonly fractionText: (sequence: number) => string;
  readonly badCredential: (fixture: BrowserProviderFixtureState) => Record<string, string>;
  readonly goodCredential: (fixture: BrowserProviderFixtureState) => Record<string, string>;
  readonly endpoint: (fixture: BrowserProviderFixtureState) => string;
}

const CASES: readonly ProviderCase[] = [
  {
    id: 'couchdb',
    queryId: 'browser-provider/couch-orders',
    resource: 'browser_provider_orders',
    title: 'CouchDB',
    queryMethod: 'POST',
    identityColumn: '_id',
    fractionColumn: 'score',
    fields: ['_id', 'name', 'nullable', 'payload', 'score'],
    excludedField: '_rev',
    identityText: (sequence) => `order-${String(sequence).padStart(3, '0')}`,
    fractionText: (sequence) => String((sequence % 40) / 4),
    endpoint: (fixture) => fixture.couch.proxyUrl,
    badCredential: (fixture) => ({
      username: fixture.couch.user,
      password: `${fixture.couch.password}-wrong`,
    }),
    goodCredential: (fixture) => ({
      username: fixture.couch.user,
      password: fixture.couch.password,
    }),
  },
  {
    id: 'postgrest',
    queryId: 'browser-provider/pg-orders',
    resource: 'orders',
    title: 'PostgREST',
    queryMethod: 'GET',
    identityColumn: 'id',
    fractionColumn: 'amount',
    fields: ['id', 'title', 'amount', 'nullable', 'payload'],
    excludedField: 'created_at',
    identityText: (sequence) => String(sequence),
    fractionText: (sequence) => String(sequence / 4),
    endpoint: (fixture) => fixture.postgrest.proxyUrl,
    badCredential: (fixture) => ({
      apiKey: fixture.postgrest.apiKey,
      bearer: fixture.postgrest.expiredBearer,
    }),
    goodCredential: (fixture) => ({
      apiKey: fixture.postgrest.apiKey,
      bearer: fixture.postgrest.bearer,
    }),
  },
];

function scratchProject(): string {
  const directory = mkdtempSync(join(tmpdir(), 'datatug-browser-provider-project-'));
  execFileSync('git', ['clone', '--local', '--quiet', demoProjectPin().dir, directory]);
  const queries = join(directory, 'demo-project-1', 'queries', 'browser-provider');
  mkdirSync(queries, { recursive: true });
  const query = (id: string, title: string, table: string, columns: { name: string; type: string }[]) => {
    writeFileSync(
      join(queries, `${id}.query.json`),
      `${JSON.stringify({
        createdAt: '2026-10-27T00:00:00Z',
        id,
        title,
        type: 'TugQL',
        recordsets: [{ columns }],
      }, null, 2)}\n`,
    );
    writeFileSync(
      join(queries, `${id}.query.tugql.yaml`),
      // This runtime executes one source table: a `columns` list is only valid
      // for a joined/aliased relation model, which the browser provider refuses
      // by design. The declared recordset columns above still shape the grid.
      `from: {name: ${table}}\nlimit: 250\n`,
    );
  };
  query('couch-orders', 'CouchDB orders', 'browser_provider_orders', [
    { name: '_id', type: 'string' },
    { name: 'name', type: 'string' },
    { name: 'score', type: 'number' },
    { name: 'nullable', type: 'string' },
    { name: 'payload', type: 'string' },
  ]);
  query('pg-orders', 'PostgREST orders', 'orders', [
    { name: 'id', type: 'integer' },
    { name: 'title', type: 'string' },
    { name: 'amount', type: 'number' },
    { name: 'nullable', type: 'string' },
    { name: 'payload', type: 'string' },
  ]);
  execFileSync('git', ['add', 'demo-project-1/queries/browser-provider'], { cwd: directory });
  execFileSync(
    'git',
    [
      '-c', 'user.name=Browser provider acceptance',
      '-c', 'user.email=browser-provider-acceptance@example.invalid',
      'commit', '-m', 'test: add browser provider acceptance queries',
    ],
    { cwd: directory },
  );
  return directory;
}

/** Seeds the emulator user document the normal sign-in page waits for. */
async function seedUserRecord(
  page: Page,
  localId: string,
  email: string,
): Promise<void> {
  const personalId = `personal_${localId}`;
  const response = await page.request.patch(
    `http://127.0.0.1:19180/v1/projects/demo-local-sneat-app/databases/(default)/documents/users/${localId}`,
    {
      data: {
        fields: {
          title: { stringValue: 'Browser provider acceptance' },
          email: { stringValue: email },
          emailIsVerified: { booleanValue: true },
          spaces: {
            mapValue: {
              fields: {
                [personalId]: {
                  mapValue: {
                    fields: {
                      title: { stringValue: 'Personal' },
                      type: { stringValue: 'personal' },
                      roles: {
                        arrayValue: { values: [{ stringValue: 'owner' }] },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  );
  expect(response.ok()).toBe(true);
}

async function signUpAndSignIn(page: Page): Promise<void> {
  const email = `browser-provider-${crypto.randomUUID()}@example.test`;
  const password = `local-browser-provider-${crypto.randomUUID()}`;
  const signup = await page.request.post(
    'http://127.0.0.1:19099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=e2e',
    { data: { email, password, returnSecureToken: true } },
  );
  expect(signup.ok()).toBe(true);
  const { localId } = (await signup.json()) as { localId: string };
  // The emulator lane seeds the same persisted Sneat user record the real
  // account bootstrap would create, so the normal login page can proceed to
  // the app. No production auth path or database vendor response is replaced.
  await seedUserRecord(page, localId, email);
  await page.goto('/login');
  await page
    .locator('sneat-email-login-form ion-segment-button')
    .filter({ hasText: 'Sign in' })
    .click();
  await page.locator('sneat-email-login-form input[type="email"]').fill(email);
  // Ionic renders the real input inside ion-input; target that native input
  // (the ion-input host itself is not fillable).
  const passwordField = page.locator(
    'sneat-email-login-form input[type="password"]',
  );
  await expect(passwordField).toBeVisible();
  await passwordField.fill(password);
  await expect(
    page.getByRole('button', { name: /^Sign in(?:\s+with password)?$/u }),
  ).toBeEnabled();
  await page.getByRole('button', { name: /^Sign in(?:\s+with password)?$/u }).click();
  await expect
    .poll(
      async () => {
        if (!page.url().includes('/login')) return true;
        return page
          .getByText(`Signed in as ${email}`, { exact: true })
          .isVisible()
          .catch(() => false);
      },
      { timeout: 20_000 },
    )
    .toBe(true);
}

function queryUrl(id: string): string {
  const encoded = encodeURIComponent(id);
  return `${PROJECT_BASE}/query/${encoded}?id=${encoded}&editor=text&env=local`;
}

async function fillInput(page: Page, testId: string, value: string): Promise<void> {
  await page.getByTestId(testId).locator('input:not(.cloned-input)').fill(value);
}

async function openConnectionDialog(page: Page): Promise<void> {
  await page.getByTestId('browser-provider-connect-database').click();
  await expect(page.getByTestId('browser-provider-sources')).toBeVisible();
}

async function chooseProvider(page: Page, provider: ProviderCase): Promise<void> {
  const entry = page.getByTestId(`browser-provider-entry-${provider.id}`);
  await expect(entry).toBeVisible();
  await entry.getByRole('button', { name: 'Choose', exact: true }).click();
  await expect(page.getByTestId('browser-provider-form')).toBeVisible();
}

async function fillCredentials(
  page: Page,
  credentials: Record<string, string>,
): Promise<void> {
  for (const [field, value] of Object.entries(credentials)) {
    await fillInput(page, `browser-provider-credential-${field}`, value);
  }
}

async function expectBadCredentialFailure(
  page: Page,
  provider: ProviderCase,
  fixture: BrowserProviderFixtureState,
): Promise<string> {
  const secrets = Object.values(provider.badCredential(fixture));
  await expect(page.getByTestId('browser-provider-test')).toBeEnabled();
  await page.getByTestId('browser-provider-test').click();
  const error = page.getByTestId('browser-provider-error');
  await expect(error).toBeVisible();
  const text = await error.innerText();
  for (const secret of secrets)
    expect(text).not.toContain(secret);
  expect(text).toMatch(/HTTP 401|not allowed to read|metadata/iu);
  return text;
}

async function testGoodCredentials(page: Page): Promise<void> {
  await page.getByTestId('browser-provider-test').click();
  await expect(page.getByTestId('browser-provider-test-success')).toBeVisible();
}

async function discoverResource(page: Page, provider: ProviderCase): Promise<void> {
  await page.getByTestId('browser-provider-discover').click();
  const select = page.getByTestId('browser-provider-resource-select');
  await expect(select).toBeVisible();
  if (provider.id === 'postgrest') {
    // Discovery declares both relations; this journey selects `orders` explicitly.
    await select.click();
    const option = page
      .locator('ion-popover ion-item')
      .filter({ hasText: provider.resource })
      .first();
    await expect(option).toBeVisible();
    await option.click();
  }
  const fields = page.getByTestId(`browser-provider-fields-${provider.resource}`);
  await expect(fields).toBeVisible();
  const table = page.locator('ion-checkbox').filter({ hasText: provider.resource });
  await expect(table).toBeVisible();
  await expect(table).toHaveJSProperty('checked', true);
  // Discovery preselects every declared field. Leave one out through the same
  // multi-select a person uses, so the saved profile carries a real selection
  // (and cold reload can prove that selection round-trips) rather than a copy
  // of whatever discovery happens to return.
  await fields.click();
  // Ionic keeps dismissed overlays in the DOM; only the open select popover is
  // the one this interaction reads and closes.
  const popover = page.locator('ion-popover.select-popover:visible');
  await expect(popover).toHaveCount(1);
  const excluded = popover
    .locator('ion-item')
    .filter({
      hasText: new RegExp(`^\\s*${escapeRegExp(provider.excludedField)}\\s*$`, 'u'),
    })
    .first();
  await expect(excluded).toBeVisible();
  await excluded.locator('ion-checkbox').click();
  await page.keyboard.press('Escape');
  await expect(popover).toBeHidden();
  expect(
    await fields.evaluate(
      (element) => (element as unknown as { value: string[] }).value,
    ),
  ).toEqual(provider.fields);
}

async function connect(page: Page, provider: ProviderCase): Promise<void> {
  await page.getByTestId('browser-provider-connect').click();
  await expect(page.getByTestId('browser-provider-active-source')).toBeVisible();
  await expect(page.getByTestId('browser-provider-active-source')).toContainText(
    provider.title,
  );
}

async function exportIds(page: Page): Promise<string[]> {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('results-grid-export-csv').click(),
  ]);
  const path = await download.path();
  if (!path) throw new Error('The result CSV export produced no file.');
  const rows = parseCsv(readFileSync(path, 'utf8'));
  const ids = rows.slice(1).map((row) => row[0] ?? '');
  expect(ids.every((id) => id.length > 0)).toBe(true);
  return ids;
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const source = text.replace(/^\uFEFF/u, '');
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quoted) {
      if (character === '"') {
        if (source[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else quoted = false;
      } else cell += character;
      continue;
    }
    if (character === '"') {
      quoted = true;
    } else if (character === ',') {
      row.push(cell);
      cell = '';
    } else if (character === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (character !== '\r') {
      cell += character;
    }
  }
  if (cell.length || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

async function expectPage(page: Page, range: RegExp, count: number): Promise<void> {
  const pager = page.locator('[aria-label="Result pages"]');
  await expect(pager).toBeVisible();
  await expect(pager).toContainText(range);
  await expect(page.getByTestId('results-grid-count')).toContainText(
    `${count} rows`,
  );
}

async function runToFirstPage(page: Page): Promise<void> {
  await page.getByTestId('workspace-run').click();
  await expectPage(page, /Rows 1.*100/u, 100);
}

async function assertNoRunFailure(page: Page): Promise<void> {
  await expect(page.locator('ion-card[color="danger"]')).toHaveCount(0);
}

async function storedProfileText(page: Page): Promise<string> {
  return page.evaluate(
    () =>
      new Promise<string>((resolve, reject) => {
        const open = indexedDB.open('datatug-browser-provider-profiles', 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          try {
            const tx = db.transaction('profiles', 'readonly');
            const all = tx.objectStore('profiles').getAll();
            all.onerror = () => reject(all.error);
            all.onsuccess = () => resolve(JSON.stringify(all.result));
            tx.oncomplete = () => db.close();
          } catch (error) {
            db.close();
            reject(error);
          }
        };
      }),
  );
}

async function assertNoSecrets(
  page: Page,
  secrets: readonly string[],
  failureText: string,
): Promise<void> {
  const storage = await page.evaluate(() => ({
    local: JSON.stringify({ ...localStorage }),
    session: JSON.stringify({ ...sessionStorage }),
    history: JSON.stringify(history.state),
  }));
  const profiles = await storedProfileText(page);
  const url = page.url();
  for (const secret of secrets)
    for (const [where, text] of [
      ['localStorage', storage.local],
      ['sessionStorage', storage.session],
      ['history', storage.history],
      ['IndexedDB profile', profiles],
      ['URL', url],
      ['error', failureText],
    ] as const)
      expect(text, `${where} must not retain a credential`).not.toContain(secret);
}

// ---- cancellation proof --------------------------------------------------

/** The recorded log of the owned proxy this provider queries through. */
function proxyLogPath(
  fixture: BrowserProviderFixtureState,
  provider: ProviderCase,
): string {
  const port = Number(new URL(provider.endpoint(fixture)).port);
  const proxy = fixture.proxies.find((candidate) => candidate.port === port);
  if (!proxy)
    throw new Error(`No owned delay proxy is recorded for ${provider.title}.`);
  return proxy.log;
}

/** The exact path the native adapter uses for a query, not its base endpoint. */
function nativeQueryPath(
  provider: ProviderCase,
  fixture: BrowserProviderFixtureState,
): string {
  const base = new URL(provider.endpoint(fixture));
  const prefix = base.pathname.replace(/\/+$/u, '');
  return provider.id === 'couchdb'
    ? `${prefix}/_find`
    : `${prefix}/${provider.resource}`;
}

/** The provider request itself, not a health/test/discovery call. */
function isNativeQueryRequest(
  url: string,
  provider: ProviderCase,
  fixture: BrowserProviderFixtureState,
): boolean {
  const expected = new URL(provider.endpoint(fixture));
  const actual = new URL(url);
  return (
    actual.origin === expected.origin &&
    actual.pathname === nativeQueryPath(provider, fixture)
  );
}

function waitForNativeQueryStart(
  page: Page,
  provider: ProviderCase,
  fixture: BrowserProviderFixtureState,
): Promise<Request> {
  return page.waitForRequest(
    (request) =>
      request.method() === provider.queryMethod &&
      isNativeQueryRequest(request.url(), provider, fixture),
    { timeout: 30_000 },
  );
}

async function beginRun(
  page: Page,
  provider: ProviderCase,
  fixture: BrowserProviderFixtureState,
): Promise<Request> {
  const started = waitForNativeQueryStart(page, provider, fixture);
  await page.getByTestId('workspace-run').click();
  return started;
}

/** Starts the next logical page and returns the real provider request it makes. */
async function beginNextPage(
  page: Page,
  provider: ProviderCase,
  fixture: BrowserProviderFixtureState,
): Promise<Request> {
  const started = waitForNativeQueryStart(page, provider, fixture);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  return started;
}

/**
 * The non-secret wire shape of one native page request: the provider is asked
 * for exactly one bounded page, and a later page carries the cursor the
 * previous response handed back. Headers, credentials and row bodies are never
 * read or logged here.
 */
function assertBoundedCursorRequest(
  request: Request,
  provider: ProviderCase,
  cursor: boolean,
): void {
  if (provider.id === 'couchdb') {
    const body = (request.postDataJSON() ?? {}) as {
      readonly limit?: unknown;
      readonly bookmark?: unknown;
    };
    expect(body.limit).toBe(100);
    if (cursor) expect(typeof body.bookmark).toBe('string');
    else expect(body.bookmark).toBeUndefined();
    return;
  }
  const url = new URL(request.url());
  expect(url.searchParams.get('limit')).toBe('100');
  expect(url.searchParams.has('or')).toBe(cursor);
}

/**
 * Cancels the request the browser actually started, through the normal editor
 * control, and requires the browser to report that same request aborted. It
 * never substitutes a mocked result.
 */
async function cancelNativeRequest(page: Page, request: Request): Promise<void> {
  const aborted = page.waitForEvent('requestfailed', {
    predicate: (failed: Request) =>
      failed.method() === request.method() && failed.url() === request.url(),
    timeout: 30_000,
  });
  const cancel = page.getByTestId('browser-provider-cancel');
  await expect(cancel).toBeVisible();
  await cancel.click();
  const failure = await aborted;
  expect(failure.failure()?.errorText ?? '').toMatch(/ABORT|CANCEL|NS_BINDING/iu);
  await expect(cancel).toHaveCount(0);
}

/**
 * Over the full proxy hold delay, a cancelled request must never be forwarded
 * and no result may appear. The proxy's own scoped event lines are the
 * evidence; the delay window is the point, not a workaround for a missing
 * signal.
 */
async function expectCancelledBeforeForward(
  page: Page,
  provider: ProviderCase,
  fixture: BrowserProviderFixtureState,
  offset: number,
): Promise<void> {
  await page.waitForTimeout(PROXY_DELAY_MS + 800);
  const appended = readFileSync(proxyLogPath(fixture, provider), 'utf8').slice(offset);
  expect(appended).toMatch(
    new RegExp(`cancel-before-forward ${provider.queryMethod} `, 'u'),
  );
  expect(appended).not.toMatch(
    new RegExp(`^forward ${provider.queryMethod} `, 'mu'),
  );
}

// ---- native values -------------------------------------------------------

function sequenceOf(provider: ProviderCase, id: string): number {
  if (provider.id === 'couchdb') {
    const match = /^order-(\d+)$/u.exec(id);
    if (!match) throw new Error(`Unexpected CouchDB identity ${JSON.stringify(id)}`);
    return Number(match[1]);
  }
  const sequence = Number(id);
  if (!Number.isInteger(sequence) || sequence <= 0)
    throw new Error(`Unexpected PostgREST identity ${JSON.stringify(id)}`);
  return sequence;
}

/** The one results grid the query page draws. */
function resultsGrid(page: Page): Locator {
  return page.locator('sneat-datatug-results-grid').first();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/**
 * Resolves the AG Grid `col-id` of a recordset field from its header name.
 *
 * DataTug derives each column's internal id from the recordset position
 * (`c0`, `c1`, ...) and keeps the native field name only in the header:
 * `results-grid-columns.ts` sets `colId`, `field: colId` and
 * `headerName: column.name`. A native field name such as `_id` is therefore not
 * a `col-id`, and asking for `.ag-cell[col-id="_id"]` finds nothing
 * (journey-3.log:126/165). This is the established selector of the results-grid
 * E2E (agent-links/results-grid.spec.ts:190-210): find the header cell by its
 * exact header name, read the real `col-id`, then locate cells by that id.
 */
async function gridColumnId(page: Page, name: string): Promise<string> {
  const colId = await resultsGrid(page)
    .locator('.ag-header-cell')
    .filter({
      has: page.locator('[data-testid="header-name"]', {
        hasText: new RegExp(`^${escapeRegExp(name)}$`, 'u'),
      }),
    })
    .first()
    .getAttribute('col-id');
  if (!colId)
    throw new Error(
      `The results grid shows no header ${JSON.stringify(name)}; its column cannot be resolved.`,
    );
  return colId;
}

/**
 * The body row whose identity cell holds exactly `identity`, matched inside the
 * real results grid on the resolved identity `col-id`. Matching by the identity
 * cell also keeps the pinned-left section's row (selection and `#` only) from
 * ever standing in for the common row that carries the native values.
 */
async function nativeRow(
  page: Page,
  identityColumn: string,
  identity: string,
): Promise<Locator> {
  const grid = resultsGrid(page);
  // `has` must be a bare, relative locator: a locator built from `grid` would
  // carry the grid ancestor into the filter and demand a nested grid.
  const candidates = grid
    .locator('.ag-row')
    .filter({ has: page.locator(`.ag-cell[col-id="${identityColumn}"]`) });
  await expect(candidates.first()).toBeVisible();
  const count = await candidates.count();
  for (let index = 0; index < count; index += 1) {
    const row = candidates.nth(index);
    const text = (
      await row.locator(`.ag-cell[col-id="${identityColumn}"]`).innerText()
    ).trim();
    if (text === identity) return row;
  }
  throw new Error(
    `No results row shows identity ${JSON.stringify(identity)} in its native column.`,
  );
}

/**
 * Proves the grid holds the provider's native values on this page: the row
 * identity, a real fraction, a native JSON object, and an actually NULL cell
 * (drawn as the grid's dimmed `null`, never an empty string). Every value is
 * read through the real `col-id` resolved from the column header, and the first
 * row is derived from the exported page itself, so it does not assume an order.
 */
async function assertNativePage(
  page: Page,
  provider: ProviderCase,
  ids: readonly string[],
): Promise<void> {
  const grid = resultsGrid(page);
  const identityColumn = await gridColumnId(page, provider.identityColumn);
  const fractionColumn = await gridColumnId(page, provider.fractionColumn);
  const payloadColumn = await gridColumnId(page, 'payload');
  const nullableColumn = await gridColumnId(page, 'nullable');
  const sequence = sequenceOf(provider, ids[0]);
  const row = await nativeRow(
    page,
    identityColumn,
    provider.identityText(sequence),
  );
  await expect(row.locator(`.ag-cell[col-id="${identityColumn}"]`)).toHaveText(
    provider.identityText(sequence),
  );
  await expect(row.locator(`.ag-cell[col-id="${fractionColumn}"]`)).toHaveText(
    provider.fractionText(sequence),
  );
  await expect(row.locator(`.ag-cell[col-id="${payloadColumn}"]`)).toContainText(
    `"sequence":${sequence}`,
  );
  const nullable = row.locator(`.ag-cell[col-id="${nullableColumn}"]`);
  if (sequence % 5 === 0) {
    await expect(nullable).toHaveClass(/dt-rg-null/u);
    await expect(nullable).toHaveText('null');
  } else {
    await expect(nullable).toHaveText(`note-${sequence}`);
    await expect(nullable).not.toHaveClass(/dt-rg-null/u);
  }
  // Every page contains real NULLs; the grid must draw one as a NULL in the
  // native `nullable` column, not as an empty string or a fabricated value.
  const nullCells = grid.locator(
    `.ag-cell[col-id="${nullableColumn}"].dt-rg-null`,
  );
  await expect(nullCells.first()).toBeVisible();
  await expect(nullCells.first()).toHaveText('null');
}

// ---- the journey ---------------------------------------------------------

async function journey(
  page: Page,
  provider: ProviderCase,
  fixture: BrowserProviderFixtureState,
  evidence: (name: string) => string,
): Promise<void> {
  const secrets = [
    fixture.couch.password,
    fixture.postgrest.bearer,
    fixture.postgrest.expiredBearer,
    fixture.postgrest.apiKey,
  ];

  // This lane runs no Sneat API backend. The guard answers only the documented
  // project-metadata read (503: no project metadata exists here) and the
  // optional exact account bootstrap, and records plus refuses everything else
  // instead of letting it reach the shared loopback port. The seeded user means
  // the normal sign-in makes no bootstrap call; this journey never requires one.
  const localApi = await guardLocalApi(page);
  await signUpAndSignIn(page);
  await page.goto(queryUrl(provider.queryId));
  await expect(page.getByTestId('browser-provider-source')).toBeVisible();
  await page.screenshot({ path: evidence('01-query-before-connect.png'), fullPage: true });

  // Configure -> bad credentials -> good credentials -> discover/select -> connect.
  await openConnectionDialog(page);
  await chooseProvider(page, provider);
  await fillInput(page, 'browser-provider-endpoint', provider.endpoint(fixture));
  await fillCredentials(page, provider.badCredential(fixture));
  const failureText = await expectBadCredentialFailure(page, provider, fixture);
  await expect(page.getByTestId('browser-provider-test-success')).toHaveCount(0);
  await fillCredentials(page, provider.goodCredential(fixture));
  await testGoodCredentials(page);
  await discoverResource(page, provider);
  await page.screenshot({ path: evidence('02-discovered.png'), fullPage: true });
  await connect(page, provider);
  await page.screenshot({ path: evidence('03-connected.png'), fullPage: true });

  const log = proxyLogPath(fixture, provider);

  // Cancel the first execute while the provider request is in flight. The
  // browser must abort that exact native request, and the proxy must never
  // forward the cancelled call.
  const runStarted = await beginRun(page, provider, fixture);
  assertBoundedCursorRequest(runStarted, provider, false);
  const runOffset = readFileSync(log, 'utf8').length;
  await cancelNativeRequest(page, runStarted);
  await expect(page.locator('[aria-label="Result pages"]')).toHaveCount(0);
  await assertNoRunFailure(page);
  await expectCancelledBeforeForward(page, provider, fixture, runOffset);

  // First page, then cancel a real Next-page provider request and retry it on
  // the cursor the session retained. `Next` is the editor's own paging
  // control, and the runtime refuses a page read that names a set it does not
  // serve, so a page here is always a real native request at a bounded limit.
  await runToFirstPage(page);
  const firstIds = await exportIds(page);
  expect(firstIds).toHaveLength(100);
  await assertNativePage(page, provider, firstIds);
  const pageOffset = readFileSync(log, 'utf8').length;
  const nextStarted = await beginNextPage(page, provider, fixture);
  assertBoundedCursorRequest(nextStarted, provider, true);
  await cancelNativeRequest(page, nextStarted);
  await expectPage(page, /Rows 1.*100/u, 100);
  await assertNoRunFailure(page);
  await expectCancelledBeforeForward(page, provider, fixture, pageOffset);
  // The accepted page survives the abort byte for byte.
  expect(await exportIds(page)).toEqual(firstIds);

  // Retry the cancelled page through `Next` with the retained cursor; no fresh
  // Run stands in for it.
  const retried = waitForNativeQueryStart(page, provider, fixture);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  assertBoundedCursorRequest(await retried, provider, true);
  await expectPage(page, /Rows 101.*200/u, 100);
  const pageTwo = await exportIds(page);
  await assertNativePage(page, provider, pageTwo);
  const lastStarted = waitForNativeQueryStart(page, provider, fixture);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  // The last transport page is still bounded, even though it carries 50 rows.
  assertBoundedCursorRequest(await lastStarted, provider, true);
  await expectPage(page, /Rows 201.*250.*of 250/u, 50);
  const pageThree = await exportIds(page);
  await assertNativePage(page, provider, pageThree);
  const allIds = [...firstIds, ...pageTwo, ...pageThree];
  expect(new Set(allIds).size).toBe(250);
  expect(allIds).toHaveLength(250);
  await page.screenshot({ path: evidence('04-last-page.png'), fullPage: true });

  // Disconnect clears the connection and the displayed result.
  await page.getByTestId('browser-provider-disconnect').click();
  await expect(page.getByTestId('browser-provider-active-source')).toHaveCount(0);
  await expect(page.locator('[aria-label="Result pages"]')).toHaveCount(0);
  await assertNoRunFailure(page);

  // Reopen the saved non-secret settings: credentials are empty and must be re-entered.
  await openConnectionDialog(page);
  const saved = page
    .locator('[data-testid^="browser-provider-profile-"]')
    .first();
  await expect(saved).toBeVisible();
  await expect(saved).toContainText(provider.resource);
  await saved.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByTestId('browser-provider-form')).toBeVisible();
  await expect(page.getByText(/Saved settings restored/u)).toBeVisible();
  await expect(
    page.getByTestId('browser-provider-endpoint').locator('input'),
  ).toHaveValue(provider.endpoint(fixture));
  for (const field of Object.keys(provider.goodCredential(fixture))) {
    await expect(
      page
        .getByTestId(`browser-provider-credential-${field}`)
        .locator('input:not(.cloned-input)'),
    ).toHaveValue('');
  }
  await page.screenshot({ path: evidence('05-reopened-without-credentials.png'), fullPage: true });
  await fillCredentials(page, provider.goodCredential(fixture));
  await testGoodCredentials(page);
  await discoverResource(page, provider);
  await connect(page, provider);
  await runToFirstPage(page);

  // Cold reload: the signed-in identity and the non-secret profile survive,
  // while the page-memory provider connection and its credentials do not.
  await page.reload();
  await expect(page).not.toHaveURL(/\/login/u);
  await expect(page.getByTestId('browser-provider-source')).toBeVisible();
  await expect(page.getByTestId('browser-provider-active-source')).toHaveCount(0);
  await openConnectionDialog(page);
  const reloaded = page
    .locator('[data-testid^="browser-provider-profile-"]')
    .first();
  await expect(reloaded).toBeVisible();
  await expect(reloaded).toContainText(provider.resource);
  await expect(reloaded).toContainText(provider.endpoint(fixture));
  await reloaded.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByTestId('browser-provider-form')).toBeVisible();
  await expect(page.getByText(/Saved settings restored/u)).toBeVisible();
  await expect(
    page.getByTestId('browser-provider-endpoint').locator('input'),
  ).toHaveValue(provider.endpoint(fixture));
  await expect(
    page.getByTestId('browser-provider-resource').locator('input'),
  ).toHaveValue(provider.resource);
  for (const field of Object.keys(provider.goodCredential(fixture))) {
    await expect(
      page
        .getByTestId(`browser-provider-credential-${field}`)
        .locator('input:not(.cloned-input)'),
    ).toHaveValue('');
  }
  // The selected fields were saved with the profile and are restored as-is.
  const restoredInputs = await page
    .locator('section[data-testid="browser-provider-form"] ion-input input')
    .evaluateAll((inputs) =>
      inputs.map((input) => (input as HTMLInputElement).value),
    );
  expect(restoredInputs).toContain(provider.fields.join(', '));
  await page.screenshot({ path: evidence('06-cold-reload-restored.png'), fullPage: true });

  // The normal path still works after the reload: re-enter credentials,
  // reconnect and query for real.
  await fillCredentials(page, provider.goodCredential(fixture));
  await testGoodCredentials(page);
  await discoverResource(page, provider);
  await connect(page, provider);
  await runToFirstPage(page);

  await assertNoSecrets(page, secrets, failureText);

  // The only traffic this lane may send to the unowned local API origin is the
  // documented metadata read (answered 503) and, if the app ever makes it, the
  // exact optional bootstrap. Anything else was recorded and refused, never
  // answered as data and never allowed to reach a shared backend.
  expect(
    localApi.unexpected(),
    'unexpected traffic left the page for the unowned local API origin',
  ).toEqual([]);
}

for (const provider of CASES) {
  test(`${provider.title}: configure, query, page, cancel and reopen through the production UI`, async ({
    context,
    page,
  }, testInfo) => {
    const fixture = readFixtureState();
    const project = scratchProject();
    try {
      await installFakeGithub(context, [
        { fullName: 'datatug/datatug-demo-project', dir: project },
      ]);
      await journey(page, provider, fixture, (name) =>
        testInfo.outputPath(`${provider.id}-${name}`),
      );
    } finally {
      rmSync(project, { recursive: true, force: true });
    }
  });
}
