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

function supabaseFixture(fixture: BrowserProviderFixtureState) {
  if (!fixture.supabase)
    throw new Error('The Supabase gateway fixture was not recorded by global setup.');
  return fixture.supabase;
}

interface ProviderCase {
  readonly id: 'couchdb' | 'postgrest' | 'supabase' | 'libsql';
  readonly queryId: string;
  readonly resource: string;
  readonly title: string;
  readonly queryMethod: 'GET' | 'POST';
  /** Configured mode: known relation + selected columns + owner guarantee, no discovery. */
  readonly configured?: boolean;
  /** The configured kind's required native identity class, when it has one. */
  readonly identityType?: 'text' | 'integer' | 'real';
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

function libsqlFixture(fixture: BrowserProviderFixtureState) {
  if (!fixture.libsql)
    throw new Error('The libSQL fixture was not recorded by global setup.');
  return fixture.libsql;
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
  {
    id: 'supabase',
    queryId: 'browser-provider/supabase-records',
    resource: 'browser_provider_records',
    title: 'Supabase',
    queryMethod: 'GET',
    configured: true,
    identityColumn: 'record_id',
    fractionColumn: 'amount',
    fields: ['record_id', 'title', 'amount', 'nullable', 'payload'],
    excludedField: 'created_at',
    identityText: (sequence) => String(sequence),
    fractionText: (sequence) => String(sequence / 8),
    endpoint: (fixture) => supabaseFixture(fixture).proxyUrl,
    badCredential: (fixture) => ({
      apiKey: supabaseFixture(fixture).apiKey,
      bearer: supabaseFixture(fixture).expiredBearer,
    }),
    goodCredential: (fixture) => ({
      apiKey: supabaseFixture(fixture).apiKey,
      bearer: supabaseFixture(fixture).bearer,
    }),
  },
  {
    id: 'libsql',
    queryId: 'browser-provider/libsql-records',
    resource: 'browser_provider_records',
    title: 'libSQL',
    queryMethod: 'POST',
    configured: true,
    identityType: 'integer',
    identityColumn: 'record_id',
    fractionColumn: 'amount',
    fields: ['record_id', 'title', 'amount', 'nullable', 'payload'],
    excludedField: 'created_at',
    identityText: (sequence) => String(sequence),
    fractionText: (sequence) => String((sequence % 40) / 4),
    endpoint: (fixture) => libsqlFixture(fixture).proxyUrl,
    badCredential: (fixture) => ({
      token: libsqlFixture(fixture).expiredToken,
    }),
    goodCredential: (fixture) => ({
      token: libsqlFixture(fixture).readerToken,
    }),
  },
];

/**
 * The exact canonical endpoint the profile normalizer stores and the form
 * displays: `URL#href`. It keeps an origin-only address (the libSQL origin)
 * with the trailing slash a URL always serializes, while a path-bearing
 * endpoint keeps its path. This is an exact expected value, not a relaxed
 * pattern, and it never weakens the protocol/origin rules.
 */
function canonicalEndpoint(
  provider: ProviderCase,
  fixture: BrowserProviderFixtureState,
): string {
  return new URL(provider.endpoint(fixture)).href;
}

function scratchProject(): string {
  const directory = mkdtempSync(join(tmpdir(), 'datatug-browser-provider-project-'));
  execFileSync('git', ['clone', '--local', '--quiet', demoProjectPin().dir, directory]);
  const queries = join(directory, 'demo-project-1', 'queries', 'browser-provider');
  mkdirSync(queries, { recursive: true });
  const query = (
    id: string,
    title: string,
    table: string,
    columns: { name: string; type: string }[],
    yaml = `from: {name: ${table}}\nlimit: 250\n`,
  ) => {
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
      yaml,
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
  query('supabase-records', 'Supabase records', 'browser_provider_records', [
    { name: 'record_id', type: 'integer' },
    { name: 'title', type: 'string' },
    { name: 'amount', type: 'number' },
    { name: 'nullable', type: 'string' },
    { name: 'payload', type: 'string' },
  ]);
  query('libsql-records', 'libSQL records', 'browser_provider_records', [
    { name: 'record_id', type: 'integer' },
    { name: 'title', type: 'string' },
    { name: 'amount', type: 'number' },
    { name: 'nullable', type: 'string' },
    { name: 'payload', type: 'string' },
  ]);
  query('libsql-text-key', 'libSQL text key', 'text_key_items', [
    { name: 'code', type: 'string' },
    { name: 'title', type: 'string' },
  ]);
  query('libsql-empty', 'libSQL empty relation', 'empty_items', [
    { name: 'record_id', type: 'integer' },
    { name: 'title', type: 'string' },
  ]);
  // An ordinary saved query that filters and orders on the native identity
  // column. The person's YAML names `record_id`, never the adapter's internal
  // key; the provider must remap only that field at its own boundary.
  query(
    'libsql-filtered-ordered',
    'libSQL filtered and ordered',
    'browser_provider_records',
    [
      { name: 'record_id', type: 'integer' },
      { name: 'title', type: 'string' },
    ],
    [
      'from: {name: browser_provider_records}',
      'where: {op: ">=", left: {field: record_id}, right: {value: 101}}',
      'orderBy: [{field: record_id}]',
      'limit: 150',
      '',
    ].join('\n'),
  );
  // The bounded negative relations are queried through the same normal UI; each
  // one really holds the duplicate, NULL or unsafe identity the provider must
  // refuse instead of rounding, coercing or dropping a row.
  for (const [id, table, title] of [
    ['negative-duplicate', 'negative_duplicate_identity', 'Duplicate identity'],
    ['negative-null', 'negative_null_identity', 'NULL identity'],
    ['negative-unsafe', 'negative_unsafe_identity', 'Unsafe identity'],
  ] as const) {
    query(id, title, table, [
      { name: 'record_id', type: 'integer' },
      { name: 'title', type: 'string' },
    ]);
  }
  // libSQL refuses a missing selected column, a BLOB and an unsafe 64-bit
  // value; these use native relations of their own.
  for (const [id, table, title, columns] of [
    [
      'libsql-negative-missing',
      'negative_missing_column',
      'libSQL missing column',
      [
        { name: 'record_id', type: 'integer' },
        { name: 'absent_column', type: 'string' },
      ],
    ],
    [
      'libsql-negative-blob',
      'negative_blob',
      'libSQL BLOB value',
      [
        { name: 'record_id', type: 'integer' },
        { name: 'payload', type: 'string' },
      ],
    ],
    [
      'libsql-negative-unsafe-value',
      'negative_unsafe_value',
      'libSQL unsafe value',
      [
        { name: 'record_id', type: 'integer' },
        { name: 'amount', type: 'integer' },
      ],
    ],
  ] as const) {
    query(id, title, table, [...columns]);
  }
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

async function signUpAndSignIn(
  page: Page,
): Promise<{ readonly localId: string; readonly email: string }> {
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
  return { localId, email };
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

/**
 * Fills the configured-mode contract through the normal controls: the known
 * relation, its selected columns in order, the identity selected from those
 * columns, and the owner's explicit UNIQUE + NOT NULL guarantee. There is no
 * discovery step and no second table control in this mode.
 */
async function configureKnownRelation(
  page: Page,
  provider: ProviderCase,
): Promise<void> {
  await expect(page.getByTestId('browser-provider-discover')).toHaveCount(0);
  await fillInput(page, 'browser-provider-resource', provider.resource);
  await fillInput(
    page,
    'browser-provider-configured-columns',
    provider.fields.join(', '),
  );
  const identity = page.getByTestId('browser-provider-identity');
  await identity.click();
  const popover = page.locator('ion-popover.select-popover:visible');
  await expect(popover).toHaveCount(1);
  const option = popover
    .locator('ion-item')
    .filter({
      hasText: new RegExp(`^\\s*${escapeRegExp(provider.identityColumn)}\\s*$`, 'u'),
    })
    .first();
  await expect(option).toBeVisible();
  await option.click();
  await expect(popover).toBeHidden();
  await expect(identity).toHaveJSProperty('value', provider.identityColumn);
  if (provider.identityType) {
    // The generic form derives a required native storage-class control from
    // the provider's configured kind; libSQL sets it, PostgREST does not.
    const type = page.getByTestId('browser-provider-identity-type');
    await expect(type).toBeVisible();
    await type.click();
    const typePopover = page.locator('ion-popover.select-popover:visible');
    await expect(typePopover).toHaveCount(1);
    const typeOption = typePopover
      .locator('ion-item')
      .filter({
        hasText: new RegExp(`^\\s*${provider.identityType}\\s*$`, 'u'),
      })
      .first();
    await expect(typeOption).toBeVisible();
    await typeOption.click();
    await expect(typePopover).toBeHidden();
    await expect(type).toHaveJSProperty('value', provider.identityType);
  } else {
    await expect(page.getByTestId('browser-provider-identity-type')).toHaveCount(0);
  }
  const guarantee = page.getByTestId('browser-provider-identity-guarantee');
  await guarantee.click();
  await expect(guarantee).toHaveJSProperty('checked', true);
  // Ionic paints the check from the host class, not from the property alone.
  await expect(guarantee).toHaveClass(/checkbox-checked/u);
}

/** The saved non-secret contract that reopening and cold reload must restore. */
async function expectConfiguredContractRestored(
  page: Page,
  provider: ProviderCase,
): Promise<void> {
  await expect(
    page.getByTestId('browser-provider-resource').locator('input'),
  ).toHaveValue(provider.resource);
  await expect(
    page
      .getByTestId('browser-provider-configured-columns')
      .locator('input:not(.cloned-input)'),
  ).toHaveValue(provider.fields.join(', '));
  await expect(
    page.getByTestId('browser-provider-identity'),
  ).toHaveJSProperty('value', provider.identityColumn);
  await expect(
    page.getByTestId('browser-provider-identity-guarantee'),
  ).toHaveJSProperty('checked', true);
  if (provider.identityType)
    await expect(
      page.getByTestId('browser-provider-identity-type'),
    ).toHaveJSProperty('value', provider.identityType);
  // A previous Test success is not part of the saved profile.
  await expect(page.getByTestId('browser-provider-test-success')).toHaveCount(0);
}

interface ProviderTraffic {
  readonly method: string;
  readonly path: string;
  readonly search: string;
  /**
   * The non-secret Hrana statement body for this provider call. It is kept in
   * memory only (never logged or written) so the libSQL journey can prove the
   * bounded single statement, the ordered projection and the keyset cursor.
   */
  readonly body?: string;
}

/**
 * Records every browser request that reaches the provider origin. It keeps only
 * method, path and, for the libSQL Hrana route, the statement body; never
 * headers, credentials or query values. The journey uses it to prove that only
 * the named relation was addressed (no metadata root, no admin route, no Go
 * query backend) and to count Connect's one read.
 */
function recordProviderTraffic(page: Page, endpoint: string): ProviderTraffic[] {
  const origin = new URL(endpoint).origin;
  const traffic: ProviderTraffic[] = [];
  page.on('request', (request) => {
    let url: URL;
    try {
      url = new URL(request.url());
    } catch {
      return;
    }
    if (url.origin !== origin) return;
    const body =
      request.method() === 'POST' && url.pathname === '/v3/pipeline'
        ? (request.postData() ?? undefined)
        : undefined;
    traffic.push({
      method: request.method(),
      path: url.pathname,
      search: url.search,
      ...(body === undefined ? {} : { body }),
    });
  });
  return traffic;
}

interface HranaRequestStatement {
  readonly type: string;
  readonly stmt?: {
    readonly sql: string;
    readonly args: readonly unknown[];
    readonly want_rows: boolean;
  };
}

function hranaStatements(body: string | undefined): readonly HranaRequestStatement[] {
  if (!body) return [];
  try {
    const parsed = JSON.parse(body) as {
      readonly baton?: unknown;
      readonly requests?: readonly HranaRequestStatement[];
    };
    return Array.isArray(parsed.requests) ? parsed.requests : [];
  } catch {
    return [];
  }
}

/** The single executable statement of one libSQL request, if it is well-shaped. */
function hranaSelect(body: string | undefined): HranaRequestStatement['stmt'] | undefined {
  const requests = hranaStatements(body);
  if (requests.length !== 2) return undefined;
  if (requests[0]?.type !== 'execute' || requests[1]?.type !== 'close') return undefined;
  return requests[0].stmt;
}

function isRelationRead(
  entry: ProviderTraffic,
  provider: ProviderCase,
  fixture: BrowserProviderFixtureState,
  limit: string,
): boolean {
  if (entry.method !== provider.queryMethod) return false;
  if (entry.path !== nativeQueryPath(provider, fixture)) return false;
  if (provider.id === 'libsql') {
    const statement = hranaSelect(entry.body);
    return (
      !!statement &&
      statement.want_rows &&
      statement.sql.endsWith(`LIMIT ${limit}`)
    );
  }
  return new URLSearchParams(entry.search).get('limit') === limit;
}

/**
 * Connect in configured mode owns exactly one bounded relation read: the
 * coordinator no longer repeats a preliminary Test. Count it against the real
 * browser traffic after the explicit good Test the person already ran.
 */
async function connectWithSingleRelationRead(
  page: Page,
  provider: ProviderCase,
  fixture: BrowserProviderFixtureState,
  traffic: readonly ProviderTraffic[],
): Promise<void> {
  const before = traffic.filter((entry) =>
    isRelationRead(entry, provider, fixture, '1'),
  ).length;
  const read = page.waitForRequest(
    (request) => {
      if (request.method() !== provider.queryMethod) return false;
      const url = new URL(request.url());
      if (url.origin !== new URL(provider.endpoint(fixture)).origin) return false;
      if (url.pathname !== nativeQueryPath(provider, fixture)) return false;
      if (provider.id === 'libsql')
        return hranaSelect(request.postData() ?? undefined)?.sql.endsWith(
          'LIMIT 1',
        ) === true;
      return url.searchParams.get('limit') === '1';
    },
    { timeout: 30_000 },
  );
  await page.getByTestId('browser-provider-connect').click();
  await read;
  await expect(page.getByTestId('browser-provider-active-source')).toBeVisible();
  await expect(page.getByTestId('browser-provider-active-source')).toContainText(
    provider.title,
  );
  const after = traffic.filter((entry) =>
    isRelationRead(entry, provider, fixture, '1'),
  ).length;
  expect(after - before, 'Connect must issue exactly one bounded relation read').toBe(1);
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
  await expect(page.getByTestId('author-run-error')).toHaveCount(0);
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

/**
 * The exact record {@link DeviceBrowserProviderProfiles} writes to its native
 * IndexedDB store: `key` is the scope key plus the profile id, `scope` is the
 * serialized principal/project/environment, and `revision` is the optimistic
 * save revision. Nothing here is a credential.
 */
interface StoredBrowserProviderRecord {
  readonly key: string;
  readonly scope: string;
  readonly revision: number;
  readonly profile: {
    readonly id: string;
    readonly providerId?: string;
    readonly endpoint?: string;
    readonly resource?: string;
    readonly createdAt?: string;
    readonly schema?: {
      readonly tables?: readonly {
        readonly name?: string;
        readonly fields?: readonly string[];
      }[];
    };
    readonly configuredMetadata?: unknown;
  };
}

async function storedProfiles(page: Page): Promise<StoredBrowserProviderRecord[]> {
  return JSON.parse(await storedProfileText(page)) as StoredBrowserProviderRecord[];
}

/**
 * The saved configured profile for this relation, checked as the store really
 * persists it: scope, key, revision and the non-secret contract. The scope is
 * the implemented `browserProviderScopeKey` array, whose last two entries are
 * the signed-in principal and the selected environment.
 */
function savedConfiguredProfile(
  stored: readonly StoredBrowserProviderRecord[],
  provider: ProviderCase,
  identity: { readonly localId: string },
): StoredBrowserProviderRecord {
  const saved = stored.find(
    (entry) => entry.profile.resource === provider.resource,
  );
  expect(
    saved,
    'the saved configured profile must be in the native IndexedDB store',
  ).toBeDefined();
  if (!saved) throw new Error('The saved configured profile is missing.');
  const scope = JSON.parse(saved.scope) as unknown;
  expect(Array.isArray(scope)).toBe(true);
  expect(scope).toHaveLength(7);
  const parts = scope as readonly string[];
  expect(parts[0]).toBe('github.com');
  expect(parts[5]).toBe(identity.localId);
  expect(parts[6]).toBe('local');
  expect(saved.key).toBe(`${saved.scope}:${saved.profile.id}`);
  expect(Number.isSafeInteger(saved.revision)).toBe(true);
  expect(saved.revision).toBeGreaterThanOrEqual(1);
  expect(saved.profile.providerId).toBe(provider.id);
  expect(saved.profile.resource).toBe(provider.resource);
  expect(saved.profile.schema?.tables?.[0]?.name).toBe(provider.resource);
  expect(saved.profile.schema?.tables?.[0]?.fields).toEqual(provider.fields);
  // The native kind records the owner-declared storage class; the PostgREST
  // kind has no such class because its protocol exposes one JSON number type.
  expect(saved.profile.configuredMetadata).toEqual(
    provider.id === 'libsql'
      ? {
          kind: 'libsql-known-relation',
          identity: {
            column: provider.identityColumn,
            type: provider.identityType,
            unique: true,
            nonNull: true,
            source: 'user-guarantee',
          },
        }
      : {
          kind: 'postgrest-known-relation',
          identity: {
            column: provider.identityColumn,
            unique: true,
            nonNull: true,
            source: 'user-guarantee',
          },
        },
  );
  expect(
    Number.isFinite(Date.parse(saved.profile.createdAt ?? '')),
    'the saved profile keeps a real creation instant',
  ).toBe(true);
  return saved;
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
  if (provider.id === 'libsql') return `${prefix}/v3/pipeline`;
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
  if (provider.id === 'libsql') {
    // The real Hrana body: exactly one bounded execute plus its close, never a
    // batch, a second statement or a metadata query.
    const statement = hranaSelect(request.postData() ?? undefined);
    expect(statement, 'one bounded execute and close statement').toBeDefined();
    const sql = statement?.sql ?? '';
    expect(statement?.want_rows).toBe(true);
    expect(sql).toMatch(/^SELECT /u);
    expect(sql).toContain(' AS "__dalgo_key"');
    expect(sql).toContain('ORDER BY t."record_id" ASC NULLS FIRST');
    expect(sql.endsWith('LIMIT 100')).toBe(true);
    // Strict ordered projection of exactly the selected columns: the excluded
    // fixture column is never addressed, and every selected column is.
    for (const field of provider.fields.filter(
      (field) => field !== provider.identityColumn,
    ))
      expect(sql).toContain(`"${field}" AS "${field}"`);
    expect(sql).not.toContain('created_at');
    expect(sql.toLowerCase()).not.toContain('pragma');
    expect(sql.toLowerCase()).not.toContain('sqlite_master');
    // A keyset continuation sends the previous page's key as a positional
    // binding; the first page sends none.
    expect(statement?.args).toHaveLength(cursor ? 1 : 0);
    return;
  }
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
 * The saved YAML named the selected identity `record_id`; the compiled SQL must
 * therefore address the native key column and keep the WHERE and ORDER clauses
 * the person really wrote. A continuation carries the same clauses plus the one
 * opaque keyset handle the previous page returned.
 */
function assertFilteredOrderedRequest(
  request: Request,
  cursor: boolean,
): void {
  const statement = hranaSelect(request.postData() ?? undefined);
  expect(statement, 'one bounded execute and close statement').toBeDefined();
  const sql = statement?.sql ?? '';
  expect(statement?.want_rows).toBe(true);
  expect(sql).toMatch(/^SELECT /u);
  expect(sql).toContain(' AS "__dalgo_key"');
  expect(sql).toContain('WHERE t."record_id" >= ?');
  expect(sql).toContain('ORDER BY t."record_id" ASC NULLS FIRST');
  expect(sql.endsWith('LIMIT 100')).toBe(true);
  // The person's real column name never leaks the adapter's internal key
  // symbol into the SQL, and no excluded or metadata column is addressed.
  expect(sql).not.toContain('__name__');
  expect(sql).not.toContain('created_at');
  expect(sql.toLowerCase()).not.toContain('pragma');
  expect(sql.toLowerCase()).not.toContain('sqlite_master');
  expect(statement?.args).toEqual(
    cursor
      ? [
          { type: 'integer', value: '101' },
          { type: 'integer', value: '200' },
        ]
      : [{ type: 'integer', value: '101' }],
  );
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

/**
 * Moves the grid's own horizontal scroll back to its first selected columns.
 *
 * AG Grid renders a cell only while its column is inside that scroll window
 * (with a small buffer). Photographing a later column scrolls the real grid
 * right; an earlier column then leaves the DOM, so asking for its cell finds
 * nothing at all (`element(s) not found`, journey-4.log). Scrolling the real
 * viewport back is what a person does with the grid's scrollbar: it renders the
 * leading columns again, and never injects or fabricates a cell.
 */
async function showLeadingColumns(grid: Locator): Promise<void> {
  await grid.evaluate((host) => {
    for (const viewport of host.querySelectorAll<HTMLElement>(
      '.ag-grid-viewport, .ag-body-horizontal-scroll-viewport',
    ))
      viewport.scrollLeft = 0;
  });
}

/**
 * Proves a cell intersects the grid's *rendered* viewport, not merely the page.
 * The grid clips its scroll containers, so an element can exist in the page
 * viewport while being scrolled outside the part of the grid a person sees.
 * The value starts at the cell's left edge, so that edge must be inside the
 * rendered window; a column wider than the window is captured as far as it
 * renders, never claimed complete (the DOM assertion proves the full value).
 * Polling waits for the real scroll position to be painted after
 * {@link alignCellLeft}.
 */
async function expectRenderedInGrid(cell: Locator): Promise<void> {
  const geometry = () =>
    cell.evaluate((element) => {
      const clip = element.closest('.ag-grid-viewport');
      if (!clip) return null;
      const viewport = clip.getBoundingClientRect();
      const box = element.getBoundingClientRect();
      // Pinned-left cells are sticky over the scrolling area, so the visible
      // window starts at their right edge, not at the viewport's left edge.
      const pinned = element
        .closest('.ag-row')
        ?.querySelector('.ag-grid-pinned-left-cells')
        ?.getBoundingClientRect();
      const visibleLeft = Math.max(viewport.left, pinned?.right ?? viewport.left);
      return {
        startsInside: box.left >= visibleLeft - 1 && box.left < viewport.right - 1,
        insideVertically:
          box.top >= viewport.top - 1 && box.bottom <= viewport.bottom + 1,
      };
    });
  await expect
    .poll(geometry, {
      timeout: 5_000,
      message:
        'the photographed cell must be rendered inside the grid scroll viewport',
    })
    .toEqual({ startsInside: true, insideVertically: true });
}

/**
 * Proves a cell is wholly inside the grid's rendered viewport (both axes), so a
 * right-aligned value such as a fraction is readable and not clipped. Polling
 * waits for the real scroll position to be painted.
 */
async function expectWholeCellInGrid(cell: Locator): Promise<void> {
  const geometry = () =>
    cell.evaluate((element) => {
      const clip = element.closest('.ag-grid-viewport');
      if (!clip) return null;
      const viewport = clip.getBoundingClientRect();
      const box = element.getBoundingClientRect();
      const pinned = element
        .closest('.ag-row')
        ?.querySelector('.ag-grid-pinned-left-cells')
        ?.getBoundingClientRect();
      const visibleLeft = Math.max(viewport.left, pinned?.right ?? viewport.left);
      return {
        inside:
          box.left >= visibleLeft - 1 &&
          box.right <= viewport.right + 1 &&
          box.top >= viewport.top - 1 &&
          box.bottom <= viewport.bottom + 1,
      };
    });
  await expect
    .poll(geometry, {
      timeout: 5_000,
      message: 'the photographed cell must be wholly inside the grid viewport',
    })
    .toEqual({ inside: true });
}

/**
 * Aligns a rendered cell's left edge just inside the grid's scroll viewport.
 * `scrollIntoViewIfNeeded` may satisfy itself by showing a wide cell's right
 * edge, which hides the start of the native value (journey-5.log showed the
 * JSON beginning cut off). This scrolls the real grid so the value starts in
 * view; it never changes the cell, its text or the data behind it.
 */
async function alignCellLeft(cell: Locator): Promise<void> {
  await cell.evaluate((element) => {
    const viewport = element.closest<HTMLElement>('.ag-grid-viewport');
    if (!viewport) return;
    const clip = viewport.getBoundingClientRect();
    // Pinned-left cells stay over the scrolling area; a value aligned to the
    // raw viewport edge would hide behind them.
    const pinned = element
      .closest('.ag-row')
      ?.querySelector('.ag-grid-pinned-left-cells')
      ?.getBoundingClientRect();
    const visibleLeft = Math.max(clip.left, pinned?.right ?? clip.left);
    const box = element.getBoundingClientRect();
    viewport.scrollLeft += box.left - visibleLeft - 8;
  });
}

/**
 * Photographs one native value inside the real, rendered grid: scroll the cell
 * into the grid's own viewport (both axes), optionally align its value start,
 * centre the grid in the page so the fixed app header and emulator banner
 * cannot cover it, prove the cell really intersects the rendered viewport, then
 * capture that same grid element. The screenshot is the actual grid a person
 * sees, never a fabricated image or a substitute cell.
 *
 * `fit: 'whole'` keeps the leading columns in place instead of pulling the cell
 * to the left edge, so a right-aligned fraction stays readable beside the row
 * identity.
 */
async function photographGridValue(
  page: Page,
  row: Locator,
  column: string,
  path: string,
  fit: 'start' | 'whole' = 'start',
): Promise<void> {
  const grid = resultsGrid(page);
  const cell = row.locator(`.ag-cell[col-id="${column}"]`);
  if (fit === 'whole') await showLeadingColumns(grid);
  await cell.scrollIntoViewIfNeeded();
  await expect(cell).toBeVisible();
  if (fit === 'whole') await expectWholeCellInGrid(cell);
  else {
    await alignCellLeft(cell);
    await expectRenderedInGrid(cell);
  }
  const rendered = grid.locator('ag-grid-angular');
  await rendered.evaluate((element) =>
    element.scrollIntoView({ block: 'center', inline: 'nearest' }),
  );
  await expect(cell).toBeInViewport();
  await rendered.screenshot({ path });
}

/**
 * Photographs the native identity, fraction, JSON, NULL and empty values in the
 * grid's own rendered viewport. Each value is proven visible before its capture;
 * the DOM assertions in {@link assertNativePage} still prove the values that a
 * narrow column cannot show in full (for example the whole JSON document).
 */
async function photographNativeValues(
  page: Page,
  provider: ProviderCase,
  ids: readonly string[],
  proof: NativePageProof,
  evidence: (name: string) => string,
): Promise<void> {
  const { identityColumn, fractionColumn, payloadColumn, nullableColumn, row, sequence } =
    proof;
  // The results pane keeps a details column beside the grid. Collapsing it with
  // the product's own toggle widens the grid so the native identity, title and
  // fraction are visible in one frame; it changes no data or query.
  const currentRow = page.getByTestId('author-current-row-toggle');
  await expect(currentRow).toHaveAttribute('aria-expanded', 'true');
  await currentRow.click();
  await expect(page.locator('sneat-author-current-row')).toHaveCount(0);
  // The grid starts at its leading columns, where the native identity and the
  // real fraction are both rendered.
  await expect(
    row.locator(`.ag-cell[col-id="${fractionColumn}"]`),
  ).toHaveText(provider.fractionText(sequence));
  await photographGridValue(
    page,
    row,
    fractionColumn,
    evidence('04-native-row.png'),
    'whole',
  );
  await photographGridValue(page, row, payloadColumn, evidence('04-native-json.png'));
  const nullSequence = ids
    .map((id) => sequenceOf(provider, id))
    .find((value) => value % 5 === 0);
  if (nullSequence !== undefined) {
    const nullRow = await nativeRow(
      page,
      identityColumn,
      provider.identityText(nullSequence),
    );
    await expect(
      nullRow.locator(`.ag-cell[col-id="${nullableColumn}"]`),
    ).toHaveText('null');
    await photographGridValue(
      page,
      nullRow,
      nullableColumn,
      evidence('04-native-null.png'),
    );
  }
  const emptySequence = ids
    .map((id) => sequenceOf(provider, id))
    .find((value) => value % 7 === 0 && value % 5 !== 0);
  if (emptySequence !== undefined) {
    const emptyRow = await nativeRow(
      page,
      identityColumn,
      provider.identityText(emptySequence),
    );
    await expect(
      emptyRow.locator(`.ag-cell[col-id="${nullableColumn}"]`),
    ).toHaveText('');
    await photographGridValue(
      page,
      emptyRow,
      nullableColumn,
      evidence('04-native-empty.png'),
    );
  }
}

/** Real forwarded requests since an offset; never a fabricated or truncated reply. */
function forwardedSince(log: string, offset: number): number {
  return [...readFileSync(log, 'utf8').slice(offset).matchAll(/^forward GET /gmu)]
    .length;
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
  // A previous capture may have scrolled the grid to a later column, which
  // removes the identity column's cells from the DOM. Restore the real scroll
  // position first, then wait for the rendered identity cells to come back.
  await showLeadingColumns(grid);
  await expect(
    grid.locator(`.ag-cell[col-id="${identityColumn}"]`).first(),
  ).toBeVisible();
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
    if (text !== identity) continue;
    // Return the row by the grid's own row index. The identity cell is only
    // rendered while its column is in the horizontal scroll window, so a
    // locator filtered by it stops matching as soon as another column is
    // photographed; the row's own `row-index` keeps the same real row (and its
    // other cells) addressable across that scroll.
    const rowIndex = await row.getAttribute('row-index');
    if (!rowIndex || !/^\d+$/u.test(rowIndex))
      throw new Error(
        `The results row for identity ${JSON.stringify(identity)} has no row index.`,
      );
    return grid.locator(`.ag-row[row-index="${rowIndex}"]`);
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
interface NativePageProof {
  readonly identityColumn: string;
  readonly fractionColumn: string;
  readonly payloadColumn: string;
  readonly nullableColumn: string;
  readonly sequence: number;
  readonly row: Locator;
}

async function assertNativePage(
  page: Page,
  provider: ProviderCase,
  ids: readonly string[],
): Promise<NativePageProof> {
  const grid = resultsGrid(page);
  // Header cells are virtualized by the same horizontal window as body cells.
  // A previous page's photographs may have left the grid scrolled right, so
  // restore its real leading position before resolving any column id.
  await showLeadingColumns(grid);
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
  const payload = row.locator(`.ag-cell[col-id="${payloadColumn}"]`);
  await expect(payload).toContainText(`"sequence":${sequence}`);
  if (provider.id === 'supabase') {
    // Native JSON is displayed as JSON, including a selected document's own
    // `type: value` pair and its own `__proto__` key. No DALGO envelope is
    // invented and the key is never reinterpreted as a prototype.
    await expect(payload).toContainText('"type":"value"');
    await expect(payload).toContainText(
      `"__proto__":"own-proto-${sequence}"`,
    );
  }
  const nullable = row.locator(`.ag-cell[col-id="${nullableColumn}"]`);
  if (sequence % 5 === 0) {
    await expect(nullable).toHaveClass(/dt-rg-null/u);
    await expect(nullable).toHaveText('null');
  } else if (
    (provider.id === 'supabase' || provider.id === 'libsql') &&
    sequence % 7 === 0
  ) {
    // The fixture really has empty text as well as NULL; an empty string must
    // not be drawn as the grid's NULL.
    await expect(nullable).toHaveText('');
    await expect(nullable).not.toHaveClass(/dt-rg-null/u);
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
  if (provider.id === 'supabase' || provider.id === 'libsql') {
    const emptySequence = ids
      .map((id) => sequenceOf(provider, id))
      .find((value) => value % 7 === 0 && value % 5 !== 0);
    if (emptySequence !== undefined) {
      const emptyRow = await nativeRow(
        page,
        identityColumn,
        provider.identityText(emptySequence),
      );
      const emptyCell = emptyRow.locator(
        `.ag-cell[col-id="${nullableColumn}"]`,
      );
      await expect(emptyCell).toHaveText('');
      await expect(emptyCell).not.toHaveClass(/dt-rg-null/u);
    }
  }
  return {
    identityColumn,
    fractionColumn,
    payloadColumn,
    nullableColumn,
    sequence,
    row,
  };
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
    ...(fixture.supabase
      ? [
          fixture.supabase.apiKey,
          fixture.supabase.bearer,
          fixture.supabase.expiredBearer,
          fixture.supabase.emptyBearer,
        ]
      : []),
    ...(fixture.libsql
      ? [fixture.libsql.readerToken, fixture.libsql.expiredToken]
      : []),
  ];
  const traffic = recordProviderTraffic(page, provider.endpoint(fixture));

  // This lane runs no Sneat API backend. The guard answers only the documented
  // project-metadata read (503: no project metadata exists here) and the
  // optional exact account bootstrap, and records plus refuses everything else
  // instead of letting it reach the shared loopback port. The seeded user means
  // the normal sign-in makes no bootstrap call; this journey never requires one.
  const localApi = await guardLocalApi(page);
  const identity = await signUpAndSignIn(page);
  await page.goto(queryUrl(provider.queryId));
  await expect(page.getByTestId('browser-provider-source')).toBeVisible();
  await page.screenshot({ path: evidence('01-query-before-connect.png'), fullPage: true });

  // Configure -> bad credentials -> good credentials -> (discover/select or the
  // configured contract) -> connect. The configured Supabase mode never offers
  // or calls discovery; its relationship and guarantee are entered up front.
  await openConnectionDialog(page);
  await chooseProvider(page, provider);
  await fillInput(page, 'browser-provider-endpoint', provider.endpoint(fixture));
  if (provider.configured) {
    await configureKnownRelation(page, provider);
    // Ionic's checkmark has a short paint transition; the property and host
    // class above are the assertion, this only settles the evidence frame.
    await page.waitForTimeout(250);
    await page.screenshot({
      path: evidence('02-configured-guarantee.png'),
      fullPage: true,
    });
  }
  await fillCredentials(page, provider.badCredential(fixture));
  const failureText = await expectBadCredentialFailure(page, provider, fixture);
  await expect(page.getByTestId('browser-provider-test-success')).toHaveCount(0);
  await fillCredentials(page, provider.goodCredential(fixture));
  await testGoodCredentials(page);
  let firstSaved: StoredBrowserProviderRecord | undefined;
  let savedBeforeReload: StoredBrowserProviderRecord | undefined;
  if (provider.configured) {
    await connectWithSingleRelationRead(page, provider, fixture, traffic);
    // A successful Connect persists the non-secret contract in the real device
    // store at its first revision.
    firstSaved = savedConfiguredProfile(
      await storedProfiles(page),
      provider,
      identity,
    );
    expect(firstSaved.revision).toBe(1);
  } else {
    await discoverResource(page, provider);
    await page.screenshot({ path: evidence('02-discovered.png'), fullPage: true });
    await connect(page, provider);
  }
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
  const firstPageOffset = readFileSync(log, 'utf8').length;
  await runToFirstPage(page);
  if (provider.id === 'supabase') {
    // The real server cap is 37, so one logical 100-row page is three forwarded
    // physical reads (37 + 37 + 37, keeping an 11-row cached tail). Nothing is
    // fabricated or truncated by the delay proxy.
    expect(
      forwardedSince(log, firstPageOffset),
      'the first logical page must be three real capped physical reads',
    ).toBe(3);
  }
  const firstIds = await exportIds(page);
  expect(firstIds).toHaveLength(100);
  const firstProof = await assertNativePage(page, provider, firstIds);
  if (provider.id === 'supabase' || provider.id === 'libsql') {
    await photographNativeValues(page, provider, firstIds, firstProof, evidence);
  }
  const pageOffset = readFileSync(log, 'utf8').length;
  const nextStarted = await beginNextPage(page, provider, fixture);
  assertBoundedCursorRequest(nextStarted, provider, true);
  await cancelNativeRequest(page, nextStarted);
  await expectPage(page, /Rows 1.*100/u, 100);
  await assertNoRunFailure(page);
  await expectCancelledBeforeForward(page, provider, fixture, pageOffset);
  await page.locator('[aria-label="Result pages"]').scrollIntoViewIfNeeded();
  await page.screenshot({
    path: evidence('06-next-page-cancelled.png'),
    fullPage: false,
  });
  // The accepted page survives the abort byte for byte.
  expect(await exportIds(page)).toEqual(firstIds);

  // Retry the cancelled page through `Next` with the retained cursor; no fresh
  // Run stands in for it.
  const retryOffset = readFileSync(log, 'utf8').length;
  const retried = waitForNativeQueryStart(page, provider, fixture);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  assertBoundedCursorRequest(await retried, provider, true);
  await expectPage(page, /Rows 101.*200/u, 100);
  if (provider.id === 'supabase') {
    expect(
      forwardedSince(log, retryOffset),
      'the retried page must continue with three more real capped reads',
    ).toBe(3);
  }
  const pageTwo = await exportIds(page);
  await assertNativePage(page, provider, pageTwo);
  const lastOffset = readFileSync(log, 'utf8').length;
  const lastStarted = waitForNativeQueryStart(page, provider, fixture);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  // The last transport page is still bounded, even though it carries 50 rows.
  assertBoundedCursorRequest(await lastStarted, provider, true);
  await expectPage(page, /Rows 201.*250.*of 250/u, 50);
  if (provider.id === 'supabase') {
    // The 7th physical response is the real 28-row tail (37*6 + 28 = 250).
    expect(
      forwardedSince(log, lastOffset),
      'the final logical page must be one real 28-row capped read',
    ).toBe(1);
  }
  const pageThree = await exportIds(page);
  await assertNativePage(page, provider, pageThree);
  const allIds = [...firstIds, ...pageTwo, ...pageThree];
  expect(new Set(allIds).size).toBe(250);
  expect(allIds).toHaveLength(250);
  // Bring the rendered grid into the page's scroll area so the last page's
  // native identities are visible in the evidence frame, not below the fold.
  await resultsGrid(page).evaluate((element) =>
    element.scrollIntoView({ block: 'center', inline: 'nearest' }),
  );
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
  ).toHaveValue(canonicalEndpoint(provider, fixture));
  for (const field of Object.keys(provider.goodCredential(fixture))) {
    await expect(
      page
        .getByTestId(`browser-provider-credential-${field}`)
        .locator('input:not(.cloned-input)'),
    ).toHaveValue('');
  }
  if (provider.configured) await expectConfiguredContractRestored(page, provider);
  await page.screenshot({ path: evidence('07-reopened-without-credentials.png'), fullPage: true });
  await fillCredentials(page, provider.goodCredential(fixture));
  await testGoodCredentials(page);
  if (provider.configured) {
    await connectWithSingleRelationRead(page, provider, fixture, traffic);
    // Reopening and reconnecting reuses the same profile id/scope/creation
    // instant and moves the optimistic revision forward by one.
    const reopenedSaved = savedConfiguredProfile(
      await storedProfiles(page),
      provider,
      identity,
    );
    expect(reopenedSaved.revision).toBe(2);
    expect(reopenedSaved.profile).toEqual(firstSaved?.profile);
    expect(reopenedSaved.scope).toBe(firstSaved?.scope);
    expect(reopenedSaved.key).toBe(firstSaved?.key);
    savedBeforeReload = reopenedSaved;
  } else {
    await discoverResource(page, provider);
    await connect(page, provider);
  }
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
  await expect(reloaded).toContainText(canonicalEndpoint(provider, fixture));
  await reloaded.getByRole('button', { name: 'Open', exact: true }).click();
  await expect(page.getByTestId('browser-provider-form')).toBeVisible();
  await expect(page.getByText(/Saved settings restored/u)).toBeVisible();
  await expect(
    page.getByTestId('browser-provider-endpoint').locator('input'),
  ).toHaveValue(canonicalEndpoint(provider, fixture));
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
  if (provider.configured) {
    await expectConfiguredContractRestored(page, provider);
    // The native IndexedDB profile holds the exact selected field order and the
    // owner guarantee with its explicit `user-guarantee` source. This is the
    // real browser store, not a fake-indexeddb unit double, and the cold reload
    // must round-trip the same record: key, scope, revision and contract.
    const reloadedSaved = savedConfiguredProfile(
      await storedProfiles(page),
      provider,
      identity,
    );
    expect(
      reloadedSaved,
      'the cold reload must not rewrite the non-secret profile record',
    ).toEqual(savedBeforeReload);
  }
  await page.screenshot({ path: evidence('08-cold-reload-restored.png'), fullPage: true });

  // The normal path still works after the reload: re-enter credentials,
  // reconnect and query for real.
  await fillCredentials(page, provider.goodCredential(fixture));
  await testGoodCredentials(page);
  if (provider.configured) {
    await connectWithSingleRelationRead(page, provider, fixture, traffic);
  } else {
    await discoverResource(page, provider);
    await connect(page, provider);
  }
  await runToFirstPage(page);

  // The configured Supabase path must never read the OpenAPI metadata root, an
  // admin route or any Go query backend: every request it makes is the one named
  // relation. The metadata-driven CouchDB and PostgREST providers legitimately
  // discover their resources, so this guarantee is about configured mode.
  if (provider.configured) {
    const expectedProviderPath = nativeQueryPath(provider, fixture);
    for (const entry of traffic)
      expect(
        entry.path,
        `${entry.method} ${entry.path} is not the selected relation`,
      ).toBe(expectedProviderPath);
  }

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

// ---- configured Supabase refusals and the honest empty result ------------

function supabaseProviderCase(): ProviderCase {
  const provider = CASES.find((candidate) => candidate.id === 'supabase');
  if (!provider)
    throw new Error('The Supabase provider case is required by this journey.');
  return provider;
}

interface SupabaseRefusalCase {
  readonly title: string;
  readonly queryId: string;
  readonly relation: string;
  readonly fields: readonly string[];
  /**
   * The real boundary of the refusal: `test` for a configuration the bounded
   * Test read already rejects (the server refuses the selected column), `run`
   * for a page whose rows the query must refuse after Connect succeeded on a
   * safe first row.
   */
  readonly boundary: 'test' | 'run';
  readonly message: RegExp;
  /**
   * What the real 200 response body had to contain for a run-boundary refusal:
   * the page received the NULL / duplicate / unsafe identity, so the refusal
   * below is about that native data and not about an unrelated transport error.
   */
  readonly received?: RegExp;
}

const SUPABASE_REFUSALS: readonly SupabaseRefusalCase[] = [
  {
    title: 'a selected column the relation does not have',
    queryId: 'browser-provider/supabase-records',
    relation: 'negative_missing_column',
    fields: ['record_id', 'absent_column'],
    boundary: 'test',
    // The configured read asks PostgREST for the relation (no projection
    // filter) and the production strict projection refuses the real response
    // because the promised `absent_column` is not in the row. The bounded Test
    // read therefore fails before any success or connection.
    message: /returned a row this page cannot use/u,
  },
  {
    title: 'an identity the page observes twice',
    queryId: 'browser-provider/negative-duplicate',
    relation: 'negative_duplicate_identity',
    fields: ['record_id', 'title'],
    boundary: 'run',
    message: /same identity value twice/u,
    received: /"title":"duplicate"/u,
  },
  {
    title: 'a row with a NULL identity',
    queryId: 'browser-provider/negative-null',
    relation: 'negative_null_identity',
    fields: ['record_id', 'title'],
    boundary: 'run',
    // The merged adapter refuses to key a record from a NULL id, so no rounded,
    // coerced or dropped row can reach the page. The query service redacts the
    // adapter's raw error instead of repeating a vendor message.
    message: /browser provider query failed/u,
    received: /"record_id":null/u,
  },
  {
    title: 'a row with the unsafe 2^53+1 identity',
    queryId: 'browser-provider/negative-unsafe',
    relation: 'negative_unsafe_identity',
    fields: ['record_id', 'title'],
    boundary: 'run',
    message: /browser provider query failed/u,
    // The browser really received the exact digits; no rounded 2^53 value may
    // be shown anywhere.
    received: /"record_id":9007199254740993/u,
  },
];

test('Supabase: configured relations refuse a missing column, a duplicate, a NULL and an unsafe identity', async ({
  context,
  page,
}, testInfo) => {
  const fixture = readFixtureState();
  const provider = supabaseProviderCase();
  const project = scratchProject();
  try {
    await installFakeGithub(context, [
      { fullName: 'datatug/datatug-demo-project', dir: project },
    ]);
    const localApi = await guardLocalApi(page);
    await signUpAndSignIn(page);
    const credentials = provider.goodCredential(fixture);
    const secrets = Object.values(credentials);
    for (const refusal of SUPABASE_REFUSALS) {
      const relation: ProviderCase = {
        ...provider,
        resource: refusal.relation,
        fields: refusal.fields,
        identityColumn: 'record_id',
      };
      const traffic = recordProviderTraffic(page, provider.endpoint(fixture));
      await page.goto(queryUrl(refusal.queryId));
      await expect(page.getByTestId('browser-provider-source')).toBeVisible();
      await openConnectionDialog(page);
      await chooseProvider(page, relation);
      await fillInput(
        page,
        'browser-provider-endpoint',
        provider.endpoint(fixture),
      );
      await configureKnownRelation(page, relation);
      await fillCredentials(page, provider.goodCredential(fixture));
      if (refusal.boundary === 'test') {
        await page.getByTestId('browser-provider-test').click();
        const error = page.getByTestId('browser-provider-error');
        await expect(error).toBeVisible();
        await expect(error).toContainText(refusal.message);
        const refusalText = await error.innerText();
        for (const secret of secrets)
          expect(refusalText).not.toContain(secret);
        await assertNoSecrets(page, secrets, refusalText);
        await expect(
          page.getByTestId('browser-provider-test-success'),
        ).toHaveCount(0);
        // A refused contract never becomes a connected source or a result.
        await expect(
          page.getByTestId('browser-provider-active-source'),
        ).toHaveCount(0);
        await expect(page.locator('[aria-label="Result pages"]')).toHaveCount(0);
        // The dialog scrolls; bring its refusal note into the captured frame.
        await error.scrollIntoViewIfNeeded();
        await page.screenshot({
          path: testInfo.outputPath('09-refused-missing-column.png'),
          fullPage: true,
        });
        await page.getByRole('button', { name: 'Cancel', exact: true }).click();
        await expect(page.getByTestId('browser-provider-form')).toHaveCount(0);
        continue;
      }
      // The bounded limit-1 row the dialog reads is safe, so the real refusal
      // belongs to the query page, not to an early fabricated Test failure.
      await testGoodCredentials(page);
      await connectWithSingleRelationRead(page, relation, fixture, traffic);
      const started = waitForNativeQueryStart(page, relation, fixture);
      const received = page.waitForResponse(
        (response) =>
          response.request().method() === 'GET' &&
          isNativeQueryRequest(response.url(), relation, fixture),
      );
      await page.getByTestId('workspace-run').click();
      assertBoundedCursorRequest(await started, relation, false);
      const response = await received;
      expect(response.status()).toBe(200);
      if (refusal.received)
        expect(await response.text()).toMatch(refusal.received);
      const failure = page.getByTestId('author-run-error');
      await expect(failure).toBeVisible();
      await expect(failure).toContainText(refusal.message);
      // A refused page is never shown as a successful result: no pager, and no
      // admitted data cell at all (the grid may not even be drawn).
      await expect(page.locator('[aria-label="Result pages"]')).toHaveCount(0);
      for (const text of await page
        .getByTestId('results-grid-count')
        .allTextContents())
        expect(text).not.toMatch(/[1-9]/u);
      await expect(
        page.locator('sneat-datatug-results-grid .ag-cell[col-id^="result_"]'),
      ).toHaveCount(0);
      const failureText = await failure.innerText();
      for (const secret of secrets)
        await expect(failure).not.toContainText(secret);
      await assertNoSecrets(page, secrets, failureText);
      await page.screenshot({
        path: testInfo.outputPath(
          `09-refused-${refusal.queryId.split('/')[1]}.png`,
        ),
        fullPage: true,
      });
      await page.getByTestId('browser-provider-disconnect').click();
      await expect(
        page.getByTestId('browser-provider-active-source'),
      ).toHaveCount(0);
    }
    expect(
      localApi.unexpected(),
      'unexpected traffic left the page for the unowned local API origin',
    ).toEqual([]);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});

test('Supabase: a role with no visible rows reads an honest empty result', async ({
  context,
  page,
}, testInfo) => {
  const fixture = readFixtureState();
  const provider = supabaseProviderCase();
  const supabase = supabaseFixture(fixture);
  const project = scratchProject();
  try {
    await installFakeGithub(context, [
      { fullName: 'datatug/datatug-demo-project', dir: project },
    ]);
    const localApi = await guardLocalApi(page);
    await signUpAndSignIn(page);
    const credentials = {
      apiKey: supabase.apiKey,
      bearer: supabase.emptyBearer,
    };
    const traffic = recordProviderTraffic(page, provider.endpoint(fixture));
    await page.goto(queryUrl(provider.queryId));
    await expect(page.getByTestId('browser-provider-source')).toBeVisible();
    await openConnectionDialog(page);
    await chooseProvider(page, provider);
    await fillInput(page, 'browser-provider-endpoint', provider.endpoint(fixture));
    await configureKnownRelation(page, provider);
    // A real signed user whose RLS policies expose no row at all.
    await fillCredentials(page, credentials);
    // An empty visible page is an honest access success, not an error.
    await testGoodCredentials(page);
    await connectWithSingleRelationRead(page, provider, fixture, traffic);
    const started = waitForNativeQueryStart(page, provider, fixture);
    await page.getByTestId('workspace-run').click();
    assertBoundedCursorRequest(await started, provider, false);
    await expect(page.getByTestId('results-grid-count')).toHaveText('0 rows');
    await expect(page.getByText('No rows.', { exact: true })).toBeVisible();
    await expect(page.locator('[aria-label="Result pages"]')).toHaveCount(0);
    await assertNoRunFailure(page);
    // No fabricated row: the grid holds no data cell at all.
    await expect(
      page.locator(
        'sneat-datatug-results-grid .ag-cell[col-id^="result_"]',
      ),
    ).toHaveCount(0);
    await page.screenshot({
      path: testInfo.outputPath('10-honest-empty-result.png'),
      fullPage: true,
    });
    // The real empty page retains no credential, including the public fixture
    // key the browser had to send.
    await assertNoSecrets(page, Object.values(credentials), '');
    expect(
      localApi.unexpected(),
      'unexpected traffic left the page for the unowned local API origin',
    ).toEqual([]);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});

// ---- configured libSQL refusals and the honest empty result --------------

function libsqlProviderCase(): ProviderCase {
  const provider = CASES.find((candidate) => candidate.id === 'libsql');
  if (!provider)
    throw new Error('The libSQL provider case is required by this journey.');
  return provider;
}

/**
 * One native Hrana scalar exactly as the real server serializes it: integers
 * (including 64-bit ones) travel as decimal strings, text as text, NULL as a
 * type-only cell. This is the wire shape, not a PostgREST object row.
 */
interface HranaWireValue {
  readonly type?: string;
  readonly value?: unknown;
}

function wireInteger(value: number): HranaWireValue {
  return { type: 'integer', value: String(value) };
}

function wireText(value: string): HranaWireValue {
  return { type: 'text', value };
}

/** Parses the real reply and returns its native rows under the exact projection. */
function hranaNativeRows(
  text: string,
  cols: readonly string[] = ['__dalgo_key', 'title'],
): readonly (readonly HranaWireValue[])[] {
  const parsed = JSON.parse(text) as {
    readonly results?: readonly {
      readonly type?: string;
      readonly response?: {
        readonly result?: {
          readonly cols?: readonly {
            readonly name?: string;
            readonly decltype?: string | null;
          }[];
          readonly rows?: readonly (readonly HranaWireValue[])[];
        };
      };
    }[];
  };
  expect(parsed.results?.[0]?.type).toBe('ok');
  const result = parsed.results?.[0]?.response?.result;
  expect(
    result,
    'the real native reply must carry a statement result',
  ).toBeDefined();
  // The wire is a native column vector plus typed cells; never a manufactured
  // object row. Asserting it here proves the refusal below is about native data.
  // The ordered vector must match the exact projection; the protocol may attach
  // optional `decltype` metadata, which must never replace the column names.
  const resultCols = result?.cols ?? [];
  expect(resultCols).toHaveLength(cols.length);
  expect(resultCols.map((col) => col.name)).toEqual(cols);
  for (const col of resultCols) {
    if (col.decltype !== undefined && col.decltype !== null) {
      expect(
        typeof col.decltype,
        'a present native column decltype is a string',
      ).toBe('string');
    }
  }
  return result?.rows ?? [];
}

function expectMissingColumnWire(text: string): void {
  const parsed = JSON.parse(text) as {
    readonly results?: readonly { readonly type?: string }[];
  };
  // The pinned server refuses the compiled statement in-band (SQLITE_ERROR),
  // so the refusal is the missing column itself, not an adapter-shaped error.
  expect(parsed.results?.[0]?.type).toBe('error');
}

function expectBlobWire(text: string): void {
  const rows = hranaNativeRows(text, ['__dalgo_key', 'payload']);
  expect(rows).toHaveLength(1);
  expect(rows[0]?.map((cell) => cell.type)).toEqual(['integer', 'blob']);
}

function expectUnsafeValueWire(text: string): void {
  const rows = hranaNativeRows(text, ['__dalgo_key', 'amount']);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toEqual([
    wireInteger(1),
    { type: 'integer', value: '9223372036854775807' },
  ]);
}

function expectNullIdentityWire(text: string): void {
  const rows = hranaNativeRows(text);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toEqual([{ type: 'null' }, wireText('null-identity')]);
}

function expectDuplicateIdentityWire(text: string): void {
  const rows = hranaNativeRows(text);
  expect(rows).toHaveLength(3);
  // Every cell keeps its native typed shape: integer ids are decimal strings
  // and text is text. The identity 1 really repeats beside `duplicate`.
  expect(rows.map((row) => row.map((cell) => cell.type))).toEqual([
    ['integer', 'text'],
    ['integer', 'text'],
    ['integer', 'text'],
  ]);
  expect(rows.map((row) => row[0])).toEqual([
    wireInteger(1),
    wireInteger(1),
    wireInteger(2),
  ]);
  expect(rows.map((row) => row[1]?.value).sort()).toEqual([
    'duplicate',
    'first',
    'third',
  ]);
}

function expectUnsafeIdentityWire(text: string): void {
  const rows = hranaNativeRows(text);
  // The safe row 1 is the bounded Test row; this page really carries the exact
  // 2^53+1 identity on the wire, which must never be rounded into a number.
  expect(rows).toEqual([
    [wireInteger(1), wireText('safe')],
    [{ type: 'integer', value: '9007199254740993' }, wireText('unsafe')],
  ]);
}

interface LibsqlRefusalCase {
  readonly title: string;
  readonly queryId: string;
  readonly relation: string;
  readonly fields: readonly string[];
  /**
   * `test` for a relation whose very first bounded row is already refused,
   * `run` for a relation whose limit-1 Test row is safe while a real page holds
   * the duplicate or unsafe identity.
   */
  readonly boundary: 'test' | 'run';
  readonly message: RegExp;
  /** Real response evidence that the refusal was about this native data. */
  readonly received?: RegExp;
  /**
   * Parses the real native wire reply and asserts its typed Hrana shape. It
   * never manufactures an object row from the response.
   */
  readonly wire?: (text: string) => void;
}

const LIBSQL_REFUSALS: readonly LibsqlRefusalCase[] = [
  {
    title: 'a selected column the relation does not have',
    queryId: 'browser-provider/libsql-negative-missing',
    relation: 'negative_missing_column',
    fields: ['record_id', 'absent_column'],
    boundary: 'test',
    // The server itself refuses the compiled statement (in-band SQLITE_ERROR),
    // so Test fails before a success or a connection.
    message: /selected column/iu,
    wire: expectMissingColumnWire,
  },
  {
    title: 'a BLOB value in a selected column',
    queryId: 'browser-provider/libsql-negative-blob',
    relation: 'negative_blob',
    fields: ['record_id', 'payload'],
    boundary: 'test',
    message: /BLOB/iu,
    wire: expectBlobWire,
  },
  {
    title: 'an unsafe 64-bit integer value',
    queryId: 'browser-provider/libsql-negative-unsafe-value',
    relation: 'negative_unsafe_value',
    fields: ['record_id', 'amount'],
    boundary: 'test',
    message: /64-bit/iu,
    wire: expectUnsafeValueWire,
  },
  {
    title: 'a row with a NULL identity',
    queryId: 'browser-provider/negative-null',
    relation: 'negative_null_identity',
    fields: ['record_id', 'title'],
    boundary: 'test',
    // SQLite sorts NULL first ascending, so the bounded Test row is the NULL
    // identity itself and the adapter refuses to key a record from it.
    message: /identity/iu,
    wire: expectNullIdentityWire,
  },
  {
    title: 'an identity the page observes twice',
    queryId: 'browser-provider/negative-duplicate',
    relation: 'negative_duplicate_identity',
    fields: ['record_id', 'title'],
    boundary: 'run',
    message: /browser provider query failed|same identity/iu,
    wire: expectDuplicateIdentityWire,
  },
  {
    title: 'a row with the unsafe 2^53+1 identity',
    queryId: 'browser-provider/negative-unsafe',
    relation: 'negative_unsafe_identity',
    fields: ['record_id', 'title'],
    boundary: 'run',
    // The safe row 1 is the Test row; the later page really carries the exact
    // 2^53+1 identity, which must never be rounded into a number.
    message: /browser provider query failed|64-bit/iu,
    wire: expectUnsafeIdentityWire,
  },
];

test('libSQL: configured relations refuse a missing column, a BLOB, an unsafe value, a NULL and duplicate or unsafe identities', async ({
  context,
  page,
}, testInfo) => {
  const fixture = readFixtureState();
  const provider = libsqlProviderCase();
  const project = scratchProject();
  try {
    await installFakeGithub(context, [
      { fullName: 'datatug/datatug-demo-project', dir: project },
    ]);
    const localApi = await guardLocalApi(page);
    await signUpAndSignIn(page);
    const credentials = provider.goodCredential(fixture);
    const secrets = Object.values(credentials);
    for (const refusal of LIBSQL_REFUSALS) {
      const relation: ProviderCase = {
        ...provider,
        resource: refusal.relation,
        fields: refusal.fields,
      };
      const traffic = recordProviderTraffic(page, provider.endpoint(fixture));
      await page.goto(queryUrl(refusal.queryId));
      await expect(page.getByTestId('browser-provider-source')).toBeVisible();
      await openConnectionDialog(page);
      await chooseProvider(page, relation);
      await fillInput(
        page,
        'browser-provider-endpoint',
        provider.endpoint(fixture),
      );
      await configureKnownRelation(page, relation);
      await fillCredentials(page, credentials);
      if (refusal.boundary === 'test') {
        const response = page.waitForResponse(
          (candidate) =>
            candidate.request().method() === 'POST' &&
            isNativeQueryRequest(
              candidate.url(),
              relation,
              fixture,
            ),
        );
        await page.getByTestId('browser-provider-test').click();
        const bounded = await response;
        expect(bounded.status()).toBe(200);
        const boundedText = await bounded.text();
        if (refusal.received) expect(boundedText).toMatch(refusal.received);
        refusal.wire?.(boundedText);
        const error = page.getByTestId('browser-provider-error');
        await expect(error).toBeVisible();
        await expect(error).toContainText(refusal.message);
        const refusalText = await error.innerText();
        for (const secret of secrets)
          expect(refusalText).not.toContain(secret);
        await assertNoSecrets(page, secrets, refusalText);
        await expect(
          page.getByTestId('browser-provider-test-success'),
        ).toHaveCount(0);
        await expect(
          page.getByTestId('browser-provider-active-source'),
        ).toHaveCount(0);
        await expect(page.locator('[aria-label="Result pages"]')).toHaveCount(0);
        await error.scrollIntoViewIfNeeded();
        await page.screenshot({
          path: testInfo.outputPath(
            `09-libsql-refused-${refusal.queryId.split('/')[1]}.png`,
          ),
          fullPage: true,
        });
        await page.getByRole('button', { name: 'Cancel', exact: true }).click();
        await expect(page.getByTestId('browser-provider-form')).toHaveCount(0);
        continue;
      }
      // The bounded limit-1 row is safe, so the refusal belongs to the query.
      await testGoodCredentials(page);
      await connectWithSingleRelationRead(page, relation, fixture, traffic);
      const started = waitForNativeQueryStart(page, relation, fixture);
      const received = page.waitForResponse(
        (candidate) =>
          candidate.request().method() === 'POST' &&
          isNativeQueryRequest(candidate.url(), relation, fixture),
      );
      await page.getByTestId('workspace-run').click();
      assertBoundedCursorRequest(await started, relation, false);
      const response = await received;
      expect(response.status()).toBe(200);
      const receivedText = await response.text();
      if (refusal.received) expect(receivedText).toMatch(refusal.received);
      refusal.wire?.(receivedText);
      const failure = page.getByTestId('author-run-error');
      await expect(failure).toBeVisible();
      await expect(failure).toContainText(refusal.message);
      await expect(page.locator('[aria-label="Result pages"]')).toHaveCount(0);
      for (const text of await page
        .getByTestId('results-grid-count')
        .allTextContents())
        expect(text).not.toMatch(/[1-9]/u);
      await expect(
        page.locator('sneat-datatug-results-grid .ag-cell[col-id^="result_"]'),
      ).toHaveCount(0);
      const failureText = await failure.innerText();
      for (const secret of secrets)
        await expect(failure).not.toContainText(secret);
      await assertNoSecrets(page, secrets, failureText);
      await page.screenshot({
        path: testInfo.outputPath(
          `09-libsql-refused-${refusal.queryId.split('/')[1]}.png`,
        ),
        fullPage: true,
      });
      await page.getByTestId('browser-provider-disconnect').click();
      await expect(
        page.getByTestId('browser-provider-active-source'),
      ).toHaveCount(0);
    }
    expect(
      localApi.unexpected(),
      'unexpected traffic left the page for the unowned local API origin',
    ).toEqual([]);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});

test('libSQL: a table with no rows reads an honest empty result', async ({
  context,
  page,
}, testInfo) => {
  const fixture = readFixtureState();
  const provider = libsqlProviderCase();
  const project = scratchProject();
  try {
    await installFakeGithub(context, [
      { fullName: 'datatug/datatug-demo-project', dir: project },
    ]);
    const localApi = await guardLocalApi(page);
    await signUpAndSignIn(page);
    const emptyRelation: ProviderCase = {
      ...provider,
      resource: 'empty_items',
      fields: ['record_id', 'title'],
    };
    const credentials = provider.goodCredential(fixture);
    const traffic = recordProviderTraffic(page, provider.endpoint(fixture));
    await page.goto(queryUrl('browser-provider/libsql-empty'));
    await expect(page.getByTestId('browser-provider-source')).toBeVisible();
    await openConnectionDialog(page);
    await chooseProvider(page, emptyRelation);
    await fillInput(
      page,
      'browser-provider-endpoint',
      provider.endpoint(fixture),
    );
    await configureKnownRelation(page, emptyRelation);
    await fillCredentials(page, credentials);
    // An empty visible page is an honest access success, not an error, and it
    // cannot prove the relation is empty for every role.
    await testGoodCredentials(page);
    await connectWithSingleRelationRead(page, emptyRelation, fixture, traffic);
    const started = waitForNativeQueryStart(page, emptyRelation, fixture);
    const received = page.waitForResponse(
      (candidate) =>
        candidate.request().method() === 'POST' &&
        isNativeQueryRequest(candidate.url(), emptyRelation, fixture),
    );
    await page.getByTestId('workspace-run').click();
    assertBoundedCursorRequest(await started, emptyRelation, false);
    const response = await received;
    expect(response.status()).toBe(200);
    expect(await response.text()).toMatch(/"rows":\[\]/u);
    await expect(page.getByTestId('results-grid-count')).toHaveText('0 rows');
    await expect(page.getByText('No rows.', { exact: true })).toBeVisible();
    await expect(page.locator('[aria-label="Result pages"]')).toHaveCount(0);
    await assertNoRunFailure(page);
    // No fabricated row: the grid holds no data cell at all.
    await expect(
      page.locator('sneat-datatug-results-grid .ag-cell[col-id^="result_"]'),
    ).toHaveCount(0);
    await page.screenshot({
      path: testInfo.outputPath('10-libsql-honest-empty-result.png'),
      fullPage: true,
    });
    await assertNoSecrets(page, Object.values(credentials), '');
    expect(
      localApi.unexpected(),
      'unexpected traffic left the page for the unowned local API origin',
    ).toEqual([]);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});

test('libSQL: an ordinary saved filter and order on the native identity pages every native row once', async ({
  context,
  page,
}, testInfo) => {
  const fixture = readFixtureState();
  const provider = libsqlProviderCase();
  const project = scratchProject();
  try {
    await installFakeGithub(context, [
      { fullName: 'datatug/datatug-demo-project', dir: project },
    ]);
    const localApi = await guardLocalApi(page);
    await signUpAndSignIn(page);
    const relation: ProviderCase = {
      ...provider,
      queryId: 'browser-provider/libsql-filtered-ordered',
      resource: 'browser_provider_records',
      fields: ['record_id', 'title'],
    };
    const credentials = provider.goodCredential(fixture);
    const traffic = recordProviderTraffic(page, provider.endpoint(fixture));
    await page.goto(queryUrl(relation.queryId));
    await expect(page.getByTestId('browser-provider-source')).toBeVisible();
    await openConnectionDialog(page);
    await chooseProvider(page, relation);
    await fillInput(
      page,
      'browser-provider-endpoint',
      provider.endpoint(fixture),
    );
    await configureKnownRelation(page, relation);
    await fillCredentials(page, credentials);
    await testGoodCredentials(page);
    await connectWithSingleRelationRead(page, relation, fixture, traffic);

    // The ordinary saved query filters and orders on the native identity. The
    // first page is the ordered native subset 101..200, not a reordered or
    // fabricated set.
    const firstStarted = waitForNativeQueryStart(page, relation, fixture);
    await page.getByTestId('workspace-run').click();
    assertFilteredOrderedRequest(await firstStarted, false);
    // The pager prints "of <total>" only when no further page exists, so the
    // first page of 150 shows "Rows 1–100"; the last page below shows the total.
    await expectPage(page, /Rows 1.*100/u, 100);
    const firstIds = await exportIds(page);
    expect(firstIds).toEqual(
      Array.from({ length: 100 }, (_, index) => String(101 + index)),
    );
    const identityColumn = await gridColumnId(page, 'record_id');
    const titleColumn = await gridColumnId(page, 'title');
    const firstRow = await nativeRow(page, identityColumn, '101');
    await expect(
      firstRow.locator(`.ag-cell[col-id="${titleColumn}"]`),
    ).toHaveText('Record 101');

    // The continuation carries the same filter and order plus the opaque key
    // handle: the retained page continues at 201 and ends the 150-row result.
    const secondStarted = waitForNativeQueryStart(page, relation, fixture);
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    assertFilteredOrderedRequest(await secondStarted, true);
    await expectPage(page, /Rows 101.*150.*of 150/u, 50);
    const secondIds = await exportIds(page);
    expect(secondIds).toEqual(
      Array.from({ length: 50 }, (_, index) => String(201 + index)),
    );
    // The 50-row page is virtualised: row 250 is in the data (proved by the CSV
    // above) but its cells are absent from the DOM until the real grid viewport
    // reaches it, exactly as a person scrolls down with the grid's own
    // scrollbar. Only this native DOM scroll is added; every data assertion
    // below stays unchanged.
    const grid = resultsGrid(page);
    await grid.locator('.ag-body-vertical-scroll-viewport').evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await expect(
      grid
        .locator(`.ag-cell[col-id="${identityColumn}"]`)
        .filter({ hasText: /^250$/u }),
    ).toBeVisible();
    const lastRow = await nativeRow(page, identityColumn, '250');
    await expect(
      lastRow.locator(`.ag-cell[col-id="${titleColumn}"]`),
    ).toHaveText('Record 250');

    const allIds = [...firstIds, ...secondIds];
    expect(allIds, 'no row is dropped across the continuation').toEqual(
      Array.from({ length: 150 }, (_, index) => String(101 + index)),
    );
    expect(
      new Set(allIds).size,
      'no row is duplicated across the continuation',
    ).toBe(150);
    await assertNoRunFailure(page);
    await page.screenshot({
      path: testInfo.outputPath('11-libsql-filtered-ordered.png'),
      fullPage: true,
    });
    await assertNoSecrets(page, Object.values(credentials), '');
    expect(
      localApi.unexpected(),
      'unexpected traffic left the page for the unowned local API origin',
    ).toEqual([]);
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});
