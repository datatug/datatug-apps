/** Offline browser evidence, not live Firebase/account acceptance. Real app/editor/modal, blocked external auth requests. */
import { test, expect, type BrowserContext } from '@playwright/test';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
async function authBootstrapAssets(): Promise<string[]> {
  const root = resolve('dist/apps/querydock-app/browser'),
    files = (await readdir(root)).filter((name) => name.endsWith('.js'));
  const entries = await Promise.all(
    files.map(async (name) => ({
      name,
      source: await readFile(resolve(root, name), 'utf8'),
    })),
  );
  const assets = entries
    .filter((file) => file.source.includes('querydock-publishing'))
    .map((file) => file.name);
  expect(
    assets.length,
    'actual compiled Firebase initializer chunk must be identifiable',
  ).toBeGreaterThan(0);
  return assets;
}
async function observe(context: BrowserContext, origin: string) {
  const requests: {
    url: string;
    method: string;
    headers: Record<string, string>;
  }[] = [];
  context.on('request', (r) =>
    requests.push({ url: r.url(), method: r.method(), headers: r.headers() }),
  );
  await context.route('**/*', (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort('blockedbyclient'),
  );
  return requests;
}
test('publishing: anonymous privacy, invalid-buffer guard and login cancellation retain mounted editors', async ({
  page,
  context,
  baseURL,
}) => {
  const requests = await observe(
    context,
    baseURL ??
      (() => {
        throw new Error('Owned test origin required');
      })(),
  );
  await page.goto('/sql/');
  await expect(
    page.getByRole('button', { name: 'Save online', exact: true }),
  ).toBeEnabled();
  const query = page.getByRole('textbox', { name: 'Query', exact: true });
  await query.fill('SELECT :minimum AS calls;');
  await page.locator('.parameters ion-input input').fill('');
  await expect(
    page.getByRole('button', { name: 'Save online', exact: true }),
  ).toBeDisabled();
  expect(
    requests.every(
      (r) => new URL(r.url).origin === baseURL && r.method === 'GET',
    ),
  ).toBe(true);
  const authAssets = await authBootstrapAssets();
  expect(
    requests.filter((r) =>
      authAssets.includes(new URL(r.url).pathname.split('/').at(-1) ?? ''),
    ),
    'anonymous local editing must not fetch the Firebase initializer',
  ).toEqual([]);
  await page.locator('.parameters ion-input input').fill('2');
  await page
    .locator('.cm-editor')
    .last()
    .evaluate((element) =>
      element.setAttribute('data-preserved-editor', 'original'),
    );
  await page.getByRole('button', { name: 'Save online', exact: true }).click();
  await expect
    .poll(() =>
      requests.some((r) =>
        authAssets.includes(new URL(r.url).pathname.split('/').at(-1) ?? ''),
      ),
    )
    .toBe(true);
  const dialog = page.locator('ion-modal');
  await expect(
    dialog.getByText(
      'Your local draft stays open. Signing in publishes nothing.',
    ),
  ).toBeVisible();
  // Simulate a pending raw input arriving while the focus-blocking modal is open; no component doubles.
  await page
    .locator('.parameters ion-input')
    .evaluate((element) =>
      element.dispatchEvent(
        new CustomEvent('ionInput', { detail: { value: '' }, bubbles: true }),
      ),
    );
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('[data-preserved-editor=original]')).toHaveCount(1);
  await expect(query).toHaveText('SELECT :minimum AS calls;');
  await expect(page.locator('.parameters ion-input input')).toHaveValue('');
  await expect(
    page.getByRole('button', { name: 'Save online', exact: true }),
  ).toBeDisabled();
  expect(
    requests.filter(
      (r) => r.url.includes('/api/querydock/') && r.method !== 'GET',
    ),
  ).toEqual([]);
});
test('publishing: blocked provider initialization leaves local content intact', async ({
  page,
  context,
  baseURL,
}) => {
  const requests = await observe(
    context,
    baseURL ??
      (() => {
        throw new Error('Owned test origin required');
      })(),
  );
  await page.goto('/sql/');
  await expect(
    page.getByRole('button', { name: 'Save online', exact: true }),
  ).toBeEnabled();
  const query = page.getByRole('textbox', { name: 'Query', exact: true }),
    before = await query.textContent();
  await page.getByRole('button', { name: 'Save online', exact: true }).click();
  const dialog = page.locator('ion-modal');
  const google = dialog.getByRole('button', {
    name: 'Login with Google',
    exact: true,
  });
  await expect(google).toBeEnabled();
  context.on('page', (opened) => {
    void opened.close();
  });
  await google.click();
  await expect(dialog.getByRole('alert')).toContainText(
    'Sign-in cancelled or unavailable',
    { timeout: 20000 },
  );
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(query).toHaveText(before ?? '');
  expect(
    requests.filter(
      (r) => r.url.includes('/api/querydock/') && r.method !== 'GET',
    ),
  ).toEqual([]);
});
const id = 'public_abcdefghijklmnop';
const snapshot = {
  format: 'querydock-fiddle/1',
  language: 'sql',
  engine: 'sqlite',
  engineVersion: '3.54.1',
  title: 'Public pinned source',
  schemaSql: 'CREATE TABLE ships(id INTEGER);',
  seed: { format: 'sql', sql: 'INSERT INTO ships VALUES (1);' },
  queries: [
    {
      id: 'one',
      name: 'One',
      sql: 'SELECT id FROM ships WHERE id >= :minimum;',
      parameters: { minimum: { type: 'number', value: 1 } },
    },
  ],
  activeQueryId: 'one',
};
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object')
    return (
      '{' +
      Object.keys(value)
        .sort()
        .map(
          (k) =>
            JSON.stringify(k) +
            ':' +
            canonical((value as Record<string, unknown>)[k]),
        )
        .join(',') +
      '}'
    );
  return JSON.stringify(value);
}
test('publishing: two explicit saved revisions compare additions and removals without replacing local SQL', async ({
  page,
  context,
  baseURL,
}) => {
  if (!baseURL) throw new Error('Owned candidate origin required');
  const requests = await observe(context, baseURL);
  const target = {
    ...snapshot,
    title: 'Target saved revision',
    queries: [
      {
        id: 'new',
        name: 'New published query',
        sql: 'SELECT 2 AS saved_target;',
        parameters: {},
      },
    ],
    activeQueryId: 'new',
  };
  await context.route(`**/api/querydock/fiddles/${id}**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    const revision = path.endsWith('/revisions/1') ? 1 : 2;
    const value = revision === 1 ? snapshot : target;
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id,
        revision,
        digest: createHash('sha256').update(canonical(value)).digest('hex'),
        snapshot: value,
      }),
    });
  });
  await page.goto(`/sql/${id}/1`);
  const query = page.getByRole('textbox', { name: 'Query', exact: true });
  await expect(query).toHaveText(snapshot.queries[0].sql);
  await query.fill('SELECT 999 AS keep_local_draft;');
  await page
    .getByRole('button', { name: 'Revision history', exact: true })
    .click();
  const panel = page.getByRole('region', {
    name: 'Revision comparison',
    exact: true,
  });
  const base = panel.getByRole('combobox', {
    name: 'Base revision',
    exact: true,
  });
  const targetRevision = panel.getByRole('combobox', {
    name: 'Target revision',
    exact: true,
  });
  await base.selectOption('1');
  await targetRevision.selectOption('2');
  await expect(base).toHaveValue('1');
  await expect(targetRevision).toHaveValue('2');
  await panel
    .getByRole('button', { name: 'Compare saved revisions', exact: true })
    .click();
  await expect(panel).toContainText('Revision 1 → Revision 2');
  await expect(panel).toContainText('query one · SQL · removed');
  await expect(panel).toContainText('query new · SQL · added');
  await panel.locator('summary').filter({ hasText: 'query new · SQL' }).click();
  await expect(panel).toContainText('SELECT 2 AS saved_target;');
  await expect(panel).not.toContainText('keep_local_draft');
  await expect(query).toHaveText('SELECT 999 AS keep_local_draft;');
  await expect(page.locator('.result-summary')).toHaveCount(0);
  expect(requests.every((request) => request.method === 'GET')).toBe(true);
});
test('publishing: Back restores immutable source after a tab edit and Forward restores the edited local snippet', async ({
  page,
  context,
  baseURL,
}) => {
  if (!baseURL) throw new Error('Owned test origin required');
  const requests = await observe(context, baseURL);
  const source = {
    ...snapshot,
    queries: [
      ...snapshot.queries,
      {
        id: 'two',
        name: 'Two',
        sql: 'SELECT 2 AS original_two;',
        parameters: {},
      },
    ],
  };
  const digest = createHash('sha256').update(canonical(source)).digest('hex');
  await context.route(`**/api/querydock/fiddles/${id}/revisions/2`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'Cache-Control': 'no-store, must-revalidate' },
      body: JSON.stringify({ id, revision: 2, digest, snapshot: source }),
    }),
  );
  await page.goto(`/sql/${id}/2`);
  const query = page.getByRole('textbox', { name: 'Query', exact: true });
  await expect(query).toHaveText(source.queries[0].sql);
  await page
    .locator('.query-tabs')
    .getByRole('button', { name: 'Two', exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`/sql/${id}/2#q=two$`));
  await query.fill('SELECT 7 AS edited_two;');
  await expect(page).toHaveURL(/\/sql\/#q=two$/);
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/sql/${id}/2$`));
  await expect(query).toHaveText(source.queries[0].sql);
  await expect(
    page
      .locator('.query-tabs')
      .getByRole('button', { name: 'One', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.goForward();
  await expect(page).toHaveURL(/\/sql\/#q=two$/);
  await expect(query).toHaveText('SELECT 7 AS edited_two;');
  await expect(
    page
      .locator('.query-tabs')
      .getByRole('button', { name: 'Two', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.result-summary')).toHaveCount(0);
  expect(requests.every((request) => request.method === 'GET')).toBe(true);
});
test('publishing: an edited public Clone survives reload as the active complete local draft', async ({
  page,
  context,
  baseURL,
}) => {
  if (!baseURL) throw new Error('Owned test origin required');
  const requests = await observe(context, baseURL);
  const digest = createHash('sha256').update(canonical(snapshot)).digest('hex');
  await context.route(`**/api/querydock/fiddles/${id}/revisions/2`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'Cache-Control': 'no-store, must-revalidate' },
      body: JSON.stringify({ id, revision: 2, digest, snapshot }),
    }),
  );
  await page.goto(`/sql/${id}/2`);
  const query = page.getByRole('textbox', { name: 'Query', exact: true });
  await expect(query).toHaveText(snapshot.queries[0].sql);
  await page
    .getByTestId('snippet-actions')
    .getByRole('button', { name: 'Clone', exact: true })
    .click();
  await expect(
    page.getByText('Created a local fork. No online write was performed.', {
      exact: true,
    }),
  ).toBeVisible();
  const changedSql = 'SELECT :minimum AS durable_clone;';
  await query.fill(changedSql);
  await expect(page).toHaveURL(`${baseURL}/sql/`);
  await page.reload();
  await expect(query).toHaveText(changedSql);
  const files = page.locator('.file-options');
  if ((await files.getAttribute('open')) === null)
    await files.locator('summary').click();
  const next = page.waitForEvent('download');
  await page
    .getByRole('button', { name: 'Download snippet JSON', exact: true })
    .click();
  const stream = await (await next).createReadStream();
  if (!stream) throw new Error('Missing complete local snapshot download');
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  expect(JSON.parse(Buffer.concat(chunks).toString('utf8'))).toEqual({
    ...snapshot,
    queries: [{ ...snapshot.queries[0], sql: changedSql }],
  });
  await expect(page.locator('.result-summary')).toHaveCount(0);
  await page.getByRole('button', { name: /^Run(?:\s|$)/ }).click();
  await expect(page.locator('.result-summary')).toContainText('1 rows', {
    timeout: 65000,
  });
  await expect(
    page
      .locator('sneat-datatug-results-grid .ag-cell[col-id="c0"]')
      .filter({ hasText: /^1$/ }),
  ).toBeVisible();
  expect(
    requests.filter(
      (request) =>
        request.url.includes('/api/querydock/') && request.method !== 'GET',
    ),
  ).toEqual([]);
});
test('publishing: signed-out pinned read, exact Share and local Fork never write online', async ({
  page,
  context,
  baseURL,
}) => {
  const requests = await observe(
    context,
    baseURL ??
      (() => {
        throw new Error('Owned test origin required');
      })(),
  );
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const digest = createHash('sha256').update(canonical(snapshot)).digest('hex');
  await context.route(`**/api/querydock/fiddles/${id}/revisions/2`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'Cache-Control': 'no-store, must-revalidate' },
      body: JSON.stringify({ id, revision: 2, digest, snapshot }),
    }),
  );
  await page.goto(`/sql/${id}/2`);
  await expect(page.locator('.title-field input')).toHaveValue(snapshot.title);
  const drafts = page
    .locator('.workspace-controls ion-select')
    .first()
    .locator('ion-select-option');
  const initialCount = await drafts.count();
  await expect(page.locator('ion-footer [role=status]')).toContainText(
    'Local only',
  );
  await page.reload();
  await expect(page.locator('.title-field input')).toHaveValue(snapshot.title);
  await expect(drafts).toHaveCount(initialCount);
  const share = page.getByRole('button', {
    name: 'Copy pinned Share link',
    exact: true,
  });
  await expect(share).toBeEnabled();
  await share.click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(`https://querydock.run/sql/${id}/2`);
  await page.getByRole('button', { name: 'Fork locally', exact: true }).click();
  await expect(
    page.getByText('Created a local fork. No online write was performed.'),
  ).toBeVisible();
  await page.locator('.parameters ion-input input').fill('2');
  await expect(share).toBeDisabled();
  await page.locator('.parameters ion-input input').fill('1');
  await expect(share).toBeEnabled();
  await context.route(`**/api/querydock/fiddles/${id}`, (route) =>
    route.fulfill({
      status: 404,
      contentType: 'application/json',
      body: JSON.stringify({ error: { code: 'not_found' } }),
    }),
  );
  await page
    .getByRole('button', { name: 'Open latest as local copy', exact: true })
    .click();
  await expect(
    page.getByText('Public revision unavailable. Local drafts are unchanged.'),
  ).toBeVisible();
  await expect(share).toBeDisabled();
  await expect(
    page.getByRole('textbox', { name: 'Query', exact: true }),
  ).toHaveText(snapshot.queries[0].sql);
  const authAssets = await authBootstrapAssets();
  expect(
    requests.filter((r) =>
      authAssets.includes(new URL(r.url).pathname.split('/').at(-1) ?? ''),
    ),
  ).toEqual([]);
  const api = requests.filter((r) => r.url.includes('/api/querydock/'));
  expect(api).toHaveLength(3);
  expect(api[0].method).toBe('GET');
  expect(api[0].headers['authorization']).toBeUndefined();
  expect(requests.filter((r) => new URL(r.url).origin !== baseURL)).toEqual([]);
});
