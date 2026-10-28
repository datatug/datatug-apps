import { expect, test } from '../helpers/demodb-guard';
import { installFakeGithub } from '../helpers/fake-github';
import { demoProjectPin } from '../helpers/github-pins';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { readFixtureState, type BrowserProviderFixtureState } from './state';

const PROJECT_BASE =
  '/project/github.com/datatug/datatug-demo-project/demo-project-1/-';

interface ProviderCase {
  readonly id: 'couchdb' | 'postgrest';
  readonly queryId: string;
  readonly resource: string;
  readonly title: string;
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
      `from: {name: ${table}}\ncolumns:\n${columns
        .map((column) => `  - {field: ${column.name}}`)
        .join('\n')}\nlimit: 250\n`,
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

async function signUpAndSignIn(page: Page): Promise<string> {
  const email = `browser-provider-${crypto.randomUUID()}@example.test`;
  const password = `local-browser-provider-${crypto.randomUUID()}`;
  const signup = await page.request.post(
    'http://127.0.0.1:19099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=e2e',
    { data: { email, password, returnSecureToken: true } },
  );
  expect(signup.ok()).toBe(true);
  await page.goto('/login');
  await page
    .locator('sneat-email-login-form ion-segment-button')
    .filter({ hasText: 'Sign in' })
    .click();
  await page.locator('sneat-email-login-form input[type="email"]').fill(email);
  await page
    .locator('sneat-email-login-form input[type="password"] input:not(.cloned-input)')
    .fill(password)
    .catch(async () => {
      await page
        .locator('sneat-email-login-form input[type="password"]')
        .fill(password);
    });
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
  return email;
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

  // Cancel the first execute while the provider request is in flight.
  await page.getByTestId('workspace-run').click();
  const cancel = page.getByTestId('browser-provider-cancel');
  await expect(cancel).toBeVisible();
  await cancel.click();
  await expect(cancel).toHaveCount(0);
  await expect(page.locator('[aria-label="Result pages"]')).toHaveCount(0);
  await assertNoRunFailure(page);

  // First page, then cancel a later-page request without corrupting it.
  await runToFirstPage(page);
  const firstIds = await exportIds(page);
  expect(firstIds).toHaveLength(100);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(cancel).toBeVisible();
  await cancel.click();
  await expect(cancel).toHaveCount(0);
  await expectPage(page, /Rows 1.*100/u, 100);
  await assertNoRunFailure(page);

  // A fresh run proves every page, with no duplicate and no silent cap.
  await runToFirstPage(page);
  // Native data on the first page: identity, a real fraction, a NULL and a JSON object.
  const firstRow = page.locator('.ag-center-cols-container .ag-row').first();
  await expect(firstRow).toContainText(
    provider.id === 'couchdb' ? 'order-001' : 'Order 1',
  );
  await expect(firstRow).toContainText('0.25');
  await expect(firstRow).toContainText('"sequence":1');
  const pageOne = await exportIds(page);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expectPage(page, /Rows 101.*200/u, 100);
  const pageTwo = await exportIds(page);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expectPage(page, /Rows 201.*250.*of 250/u, 50);
  const pageThree = await exportIds(page);
  const allIds = [...pageOne, ...pageTwo, ...pageThree];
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

  await assertNoSecrets(page, secrets, failureText);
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
