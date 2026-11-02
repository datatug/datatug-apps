import { test, expect, type Page, type Locator } from '@playwright/test';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
const CDN =
  'https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@1.33.1-dev57.0/dist/duckdb-eh.wasm';
const headerChecks = new WeakMap<Page, Promise<void>[]>();
const pageErrors = new WeakMap<Page, string[]>();
const network = new WeakMap<
  Page,
  { url: string; method: string; body: string | null }[]
>();
test.afterEach(async ({ page }, info) => {
  await Promise.all(headerChecks.get(page) ?? []);
  const requests = network.get(page) ?? [];
  expect(pageErrors.get(page) ?? [], 'unhandled browser errors').toEqual([]);
  for (const request of requests) {
    const url = new URL(request.url);
    expect(
      url.search,
      'draft contents must not enter request query strings',
    ).toBe('');
    const asset = decodeURIComponent(
      url.pathname.replace(/^\/_querydock\//, ''),
    );
    expect(
      request.url === CDN ||
        url.pathname === '/sql/' ||
        (url.pathname.startsWith('/_querydock/') &&
          existsSync(resolve('dist/apps/querydock-app/browser', asset))),
      'only the document and built static assets may be requested',
    ).toBe(true);
  }

  expect(
    requests.filter(
      (request) => request.method !== 'GET' || request.body !== null,
    ),
  ).toEqual([]);
  expect(
    requests.filter(
      (request) =>
        request.url !== CDN &&
        !request.url.startsWith(process.env['QUERYDOCK_E2E_ORIGIN'] + '/'),
    ),
  ).toEqual([]);

  if (info.status !== info.expectedStatus)
    console.error(
      'Rendered browser diagnostics:',
      await page.locator('.message, [role=alert]').allTextContents(),
    );
});
type WorkerReceipt = { runs: number; lastRun: number; terminations: number };
async function receipt(page: Page): Promise<WorkerReceipt> {
  return page.evaluate(
    () =>
      (window as unknown as { __queryDockWorkerReceipt: WorkerReceipt })
        .__queryDockWorkerReceipt,
  );
}
test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  pageErrors.set(page, errors);
  const checks: Promise<void>[] = [];
  headerChecks.set(page, checks);
  page.on('console', (message) => {
    if (/violates.*Content Security Policy/i.test(message.text()))
      errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  const requests: { url: string; method: string; body: string | null }[] = [];
  network.set(page, requests);
  page.context().on('request', (request) => {
    if (request.url() === CDN) {
      checks.push(
        request.allHeaders().then((headers) => {
          expect(headers['referer'] ?? '').toBe('');
          expect(headers['cookie'] ?? '').toBe('');
          expect(headers['authorization'] ?? '').toBe('');
        }),
      );
    }
    requests.push({
      url: request.url(),
      method: request.method(),
      body: request.postData(),
    });
  });

  await page.addInitScript(() => {
    const record = { runs: 0, lastRun: 0, terminations: 0 };
    Object.defineProperty(window, '__queryDockWorkerReceipt', {
      value: record,
    });
    const post = Worker.prototype.postMessage;
    const terminate = Worker.prototype.terminate;
    // Passive receipts only: delegate every native message and termination unchanged.
    Worker.prototype.postMessage = function (message, options) {
      if (message?.op === 'run') {
        record.runs++;
        record.lastRun = performance.now();
      }
      return post.call(this, message, options as StructuredSerializeOptions);
    };
    Worker.prototype.terminate = function () {
      record.terminations++;
      return terminate.call(this);
    };
  });
});
async function open(page: Page) {
  page.on('pageerror', (error) =>
    console.error('browser pageerror:', error.message),
  );
  page.on('requestfailed', (request) =>
    console.error(
      'browser requestfailed:',
      request.url(),
      request.failure()?.errorText,
    ),
  );
  await page.goto('/sql/');
  await expect(page.getByRole('button', { name: /^Run/ })).toBeEnabled();
  await expect(page.locator('.cm-content')).toHaveCount(3);
}
test('production PostgreSQL worker, editor and grid smoke', async ({
  page,
}) => {
  await open(page);
  await run(page, 'postgres');
  await expect(
    page.locator('.ag-cell').filter({ hasText: 'Aurora' }),
  ).toBeVisible();
});

const versions = {
  postgres: '18.6',
  sqlite: '3.54.1',
  duckdb: '1.5.4',
} as const;
type Engine = keyof typeof versions;
function snapshot(
  engine: Engine,
  sql = 'SELECT name, id AS calls FROM vessels WHERE id >= :minimum AND id >= :minimum ORDER BY id;',
) {
  return {
    format: 'querydock-fiddle/1',
    language: 'sql',
    engine,
    engineVersion: versions[engine],
    title: `Private harbour ${engine}`,
    schemaSql: 'CREATE TABLE vessels (id INTEGER PRIMARY KEY, name TEXT);',
    seed: {
      format: 'sql',
      sql: "INSERT INTO vessels VALUES (1, 'Aurora'), (2, 'Endeavour');",
    },
    queries: [
      {
        id: 'vessels',
        name: 'Vessels',
        sql,
        parameters: sql.includes(':minimum')
          ? { minimum: { type: 'number', value: 1 } }
          : {},
      },
      {
        id: 'count',
        name: 'Count',
        sql: 'SELECT COUNT(*) AS total FROM vessels;',
        parameters: {},
      },
    ],
    activeQueryId: 'vessels',
  };
}
async function importSnapshot(page: Page, value: unknown) {
  await page
    .locator('input[type=file]')
    .nth(0)
    .setInputFiles({
      name: 'fiddle.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(value)),
    });
  await expect(page.locator('.title-field input')).toHaveValue(
    (value as { title: string }).title,
  );
}
async function workspacePane(page: Page, pane: 'editors' | 'results') {
  const navigation = page.locator('.mobile-workspace-navigation');
  if (await navigation.isVisible()) {
    const button = navigation.locator(`ion-segment-button[value=${pane}]`);
    await button.click();
    await expect(button.getByRole('tab')).toHaveAttribute(
      'aria-selected',
      'true',
    );
  }
}
async function editor(page: Page, label: string, sql: string) {
  if (label === 'Schema' || label === 'Seed') {
    await page.locator(`#${label.toLowerCase()}-editor-tab`).click();
  }
  const field = page.getByRole('textbox', { name: label, exact: true });
  await field.fill(sql);
  await expect(field).toHaveText(sql);
  if (
    !sql.includes(':minimum') &&
    (await page
      .locator('.parameters')
      .getByRole('button', { name: 'Remove', exact: true })
      .count())
  )
    await page
      .locator('.parameters')
      .getByRole('button', { name: 'Remove', exact: true })
      .click();
}
async function run(page: Page, engine: Engine) {
  const quickRun = page.getByRole('button', { name: 'Quick Run', exact: true });
  await quickRun.click();
  await expect(quickRun).toBeEnabled({
    timeout: 65_000,
  });
  await expect(
    page.locator('.result-summary, .message.error').first(),
  ).toBeVisible({ timeout: 65_000 });
  expect(
    await page.locator('.message.error').allTextContents(),
    'native worker errors',
  ).toEqual([]);
  await expect(page.locator('.result-summary')).toContainText(
    `${engine} ${versions[engine]}`,
    { timeout: 65_000 },
  );
  await workspacePane(page, 'editors');
  await expect(page.getByRole('button', { name: /^Run/ })).toBeEnabled();
  await workspacePane(page, 'results');
}
async function downloadText(
  page: Page,
  button: string,
  within: Page | Locator = page,
) {
  const pending = page.waitForEvent('download');
  await within
    .getByRole('button', { name: button, exact: true })
    .first()
    .click();
  const stream = await (await pending).createReadStream();
  if (!stream) throw new Error('Download stream unavailable.');
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}
for (const engine of Object.keys(versions) as Engine[]) {
  test(`${engine}: real bindings, fresh fixture, plans, cancellation, errors and bounds`, async ({
    page,
  }) => {
    const requests: { url: string; method: string; body: string | null }[] = [];
    page.context().on('request', (request) =>
      requests.push({
        url: request.url(),
        method: request.method(),
        body: request.postData(),
      }),
    );
    const workers: string[] = [];
    page.on('worker', (worker) => workers.push(worker.url()));
    await open(page);
    expect(workers).toHaveLength(0);
    await importSnapshot(page, snapshot(engine));
    await run(page, engine);
    await expect(
      page.locator('.ag-cell').filter({ hasText: 'Aurora' }),
    ).toBeVisible();
    expect(workers).toHaveLength(1);
    await page.locator('.parameters ion-input input').fill('2');
    await run(page, engine);
    await expect(page.locator('.result-summary')).toContainText('1 rows');
    await expect(
      page.locator('.ag-cell').filter({ hasText: 'Endeavour' }),
    ).toBeVisible();
    await expect(
      page.locator('.ag-cell').filter({ hasText: 'Aurora' }),
    ).toHaveCount(0);
    const beforeInvalid = workers.length;
    await page.locator('.parameters ion-input input').fill('');
    await expect(page.getByRole('button', { name: /^Run/ })).toBeDisabled();
    expect(workers).toHaveLength(beforeInvalid);
    await page.locator('.parameters ion-input input').fill('2');
    const punctuation = "private'; DROP TABLE vessels; --";
    await importSnapshot(page, {
      ...snapshot(engine),
      queries: [
        {
          id: 'typed',
          name: 'Typed values',
          sql: 'SELECT :text AS label, CAST(:number AS INTEGER) + CAST(:number AS INTEGER) AS calls, CAST(:flag AS BOOLEAN) AS flag, :empty AS empty;',
          parameters: {
            text: { type: 'string', value: punctuation },
            number: { type: 'number', value: 3 },
            flag: { type: 'boolean', value: true },
            empty: { type: 'null', value: null },
          },
        },
      ],
      activeQueryId: 'typed',
    });
    await run(page, engine);
    await expect(page.locator('.ag-cell[col-id=c0]')).toHaveText(punctuation);
    await expect(page.locator('.ag-cell[col-id=c1]')).toHaveText('6');
    await expect(page.locator('.ag-cell[col-id=c3]')).toHaveText('NULL');
    await expect(page.locator('.ag-cell[col-id=c2]')).toHaveText(/^(true|1)$/);
    await importSnapshot(page, snapshot(engine));
    await editor(
      page,
      'Query',
      'DELETE FROM vessels WHERE id=1; SELECT COUNT(*) AS total FROM vessels;',
    );
    await run(page, engine);
    await expect(
      page.locator('.ag-cell[col-id=c0]').filter({ hasText: /^1$/ }),
    ).toBeVisible();
    await editor(page, 'Query', 'SELECT COUNT(*) AS total FROM vessels;');
    await run(page, engine);
    await expect(
      page.locator('.ag-cell[col-id=c0]').filter({ hasText: /^2$/ }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Explain', exact: true }).click();
    await expect(page.locator('.plan-output')).toContainText(
      /SCAN|Aggregate|SEQ_SCAN|TABLE_SCAN/i,
      { timeout: 65_000 },
    );
    await editor(page, 'Query', 'SELECT * FROM missing_private_table;');
    await page.getByRole('button', { name: /^Run/ }).click();
    await expect(page.locator('.message.error')).toContainText(/query/i, {
      timeout: 65_000,
    });
    await editor(
      page,
      'Query',
      'WITH RECURSIVE numbers(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM numbers WHERE n<1200) SELECT n FROM numbers;',
    );
    await run(page, engine);
    await expect(page.locator('.result-summary')).toContainText('1000 rows');
    await expect(page.locator('.warning')).toContainText('Truncated');
    await editor(
      page,
      'Query',
      'SELECT ' +
        Array.from({ length: 101 }, (_, index) => `${index} AS c${index}`).join(
          ',',
        ) +
        ';',
    );
    await run(page, engine);
    await expect(page.locator('.result-summary')).toContainText('100 columns');
    await expect(page.locator('.warning')).toContainText('Truncated');
    await editor(
      page,
      'Query',
      engine === 'sqlite'
        ? "SELECT printf('%.*c',1100000,'a') AS oversized;"
        : "SELECT repeat('a',1100000) AS oversized;",
    );
    await run(page, engine);
    await expect(page.locator('.result-summary')).toContainText('0 rows');
    await expect(page.locator('.warning')).toContainText('Truncated');
    const slow =
      engine === 'postgres'
        ? 'DO $loop$ BEGIN LOOP PERFORM 1; END LOOP; END $loop$;'
        : engine === 'duckdb'
          ? 'WITH RECURSIVE n(i) AS (SELECT 1::BIGINT UNION ALL SELECT (i + 1) % 1000000 FROM n) SELECT sum(i) FROM n;'
          : 'WITH RECURSIVE endless(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM endless) SELECT SUM(n) FROM endless;';
    await editor(page, 'Query', slow);
    const beforeSlow = await receipt(page);
    await page.getByRole('button', { name: /^Run/ }).click();
    await expect(
      page.getByRole('button', { name: 'Cancel', exact: true }),
    ).toBeEnabled();
    const beforeCancel = await receipt(page);
    await expect
      .poll(async () => (await receipt(page)).runs)
      .toBeGreaterThan(beforeSlow.runs);
    // A negative observation after native dispatch: the expensive query is still unfinished.
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            performance.now() -
            (window as unknown as { __queryDockWorkerReceipt: WorkerReceipt })
              .__queryDockWorkerReceipt.lastRun,
        ),
      )
      .toBeGreaterThanOrEqual(100);
    await expect(
      page.getByRole('button', { name: 'Cancel', exact: true }),
    ).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect
      .poll(async () => (await receipt(page)).terminations)
      .toBeGreaterThan(beforeCancel.terminations);
    await expect(page.getByRole('button', { name: /^Run/ })).toBeEnabled();
    // Let the same genuinely expensive native query reach the real execution deadline.
    await page.getByRole('button', { name: /^Run/ }).click();
    await expect(page.locator('.message.error')).toContainText(
      /deadline|timed out|10.*second/i,
      { timeout: 75_000 },
    );
    const executionElapsed = await page.evaluate(
      () =>
        performance.now() -
        (window as unknown as { __queryDockWorkerReceipt: WorkerReceipt })
          .__queryDockWorkerReceipt.lastRun,
    );
    expect(executionElapsed).toBeGreaterThanOrEqual(9900);
    expect(executionElapsed).toBeLessThan(15_000);
    await editor(
      page,
      'Query',
      'SELECT name, id AS calls FROM vessels ORDER BY id;',
    );
    await page.keyboard.press('Control+Enter');
    await expect(page.locator('.result-summary')).toContainText('2 rows', {
      timeout: 65_000,
    });
    await expect(
      page.locator('.ag-cell').filter({ hasText: 'Aurora' }),
    ).toBeVisible();
    expect(requests.filter((r) => r.method !== 'GET')).toEqual([]);
    const origin = new URL(page.url()).origin;
    expect(
      requests.filter((r) => r.url !== CDN && !r.url.startsWith(origin + '/')),
    ).toEqual([]);
    expect(
      requests.some((r) =>
        /private_harbour|missing_private_table|minimum|INSERT%20INTO/.test(
          r.url,
        ),
      ),
    ).toBe(false);
    expect(
      workers.every((url) => url.startsWith(origin + '/_querydock/worker-')),
    ).toBe(true);
  });
}

for (const width of [390, 1280])
  for (const locale of ['en', 'ru']) {
    test(`layout/tools ${width}px ${locale}: real JSON/CSV, chart and safe download`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: 900 });
      await open(page);
      const value = snapshot(
        'sqlite',
        'SELECT name, id AS calls FROM vessels ORDER BY id;',
      );
      await importSnapshot(page, value);
      await editor(
        page,
        'Schema',
        value.schemaSql +
          ' CREATE TABLE ports (id INTEGER PRIMARY KEY, name TEXT);',
      );
      await page.locator('#seed-editor-tab').click();
      // Real file picker input feeds the shared editor and keyed multi-table importer.
      await page
        .locator('input[type=file]')
        .nth(2)
        .setInputFiles({
          name: 'vessels.json',
          mimeType: 'application/json',
          buffer: Buffer.from(
            JSON.stringify({
              vessels: [
                { id: 1, name: '=2+2' },
                { id: 2, name: 'Quote, "ship"' },
              ],
              ports: [{ id: 1, name: 'Private quay' }],
            }),
          ),
        });
      await page.getByRole('button', { name: 'Continue', exact: true }).click();
      await expect(
        page.getByRole('textbox', { name: 'Seed', exact: true }),
      ).toContainText('=2+2');
      await run(page, 'sqlite');
      await expect(page.locator('.schema-rail')).toContainText('ports');
      await page
        .locator('.results-card ion-segment-button')
        .filter({
          has: page.getByRole('tab', {
            name: /^(Chart|Диаграмма)$/,
            exact: true,
          }),
        })
        .click();
      await expect(page.locator('.category-bars li')).toHaveCount(2);
      await page
        .locator('.results-card ion-segment-button')
        .filter({
          has: page.getByRole('tab', {
            name: /^(Results|Результаты)$/,
            exact: true,
          }),
        })
        .click();
      const csv = await downloadText(page, 'Export CSV');
      expect(csv).toContain("'=2+2");
      expect(csv).toContain('"Quote, ""ship"""');
      // CSV import preserves quoted comma/newline and supplies its header mapping.
      await workspacePane(page, 'editors');
      await page
        .locator('input[type=file]')
        .nth(2)
        .setInputFiles({
          name: 'vessels.csv',
          mimeType: 'text/csv',
          buffer: Buffer.from(
            'id,name\r\n1,"Line\none"\r\n2,"Quote, ""ship"""\r\n',
          ),
        });
      await page.getByRole('button', { name: 'Continue', exact: true }).click();
      await expect(
        page.getByRole('textbox', { name: 'Seed', exact: true }),
      ).toContainText('Line');
      await run(page, 'sqlite');
      await expect(
        page.locator('.ag-cell').filter({ hasText: 'Line\none' }),
      ).toBeVisible();
      await workspacePane(page, 'editors');
      if (locale === 'ru') {
        await page.locator('.workspace-controls ion-select').nth(2).click();
        await page.getByRole('radio', { name: 'Русский', exact: true }).click();
        await expect(
          page.getByRole('button', { name: /^Выполнить/ }),
        ).toBeEnabled();
        await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
      }
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await expect(
        page.getByRole('textbox', {
          name: locale === 'ru' ? 'Запрос' : 'Query',
          exact: true,
        }),
      ).toBeVisible();
      await page.locator('.workspace-controls').scrollIntoViewIfNeeded();
      await page.screenshot({
        path: info.outputPath(`workspace-${width}-${locale}.png`),
      });
      await workspacePane(page, 'results');
      await page.locator('.results-card').scrollIntoViewIfNeeded();
      await page.screenshot({
        path: info.outputPath(`results-${width}-${locale}.png`),
      });
    });
  }

test('complete JSON roundtrip, local query/fiddle selection, failed storage and recovery', async ({
  page,
}) => {
  await open(page);
  const original = snapshot('sqlite');
  await importSnapshot(page, original);
  const exported = JSON.parse(await downloadText(page, 'Download snippet JSON'));
  expect(exported).toEqual(original);
  await page.getByRole('button', { name: 'Count', exact: true }).click();
  await page
    .locator('.workspace-controls')
    .getByRole('button', { name: 'Duplicate', exact: true })
    .click();
  await expect(page.locator('.title-field input')).toHaveValue(original.title);
  await expect(page.locator('.title-field input')).toHaveCSS(
    'font-weight',
    '700',
  );
  await page
    .getByRole('textbox', { name: 'Snippet title', exact: true })
    .fill('Second private harbour');
  await expect(page.locator('ion-footer')).toContainText(
    'Saved only in this browser',
  );
  await page.reload();
  await expect(page.getByRole('button', { name: /^Run/ })).toBeEnabled();
  await expect(
    page.getByRole('button', { name: 'Count', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await expect(
    page.locator('.workspace-controls ion-select').first(),
  ).toContainText('Private harbour sqlite');
  await page
    .locator('.query-card .button-row')
    .getByRole('button', { name: 'Duplicate', exact: true })
    .click();
  await page
    .getByRole('textbox', { name: 'Query name', exact: true })
    .fill('Copied count');
  await expect(
    page.getByRole('button', { name: 'Copied count', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page
    .locator('.query-card .button-row')
    .getByRole('button', { name: 'Delete', exact: true })
    .click();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Copied count', exact: true }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'New query', exact: true }).click();
  await expect(
    page.getByRole('textbox', { name: 'Query name', exact: true }),
  ).toHaveValue('New query');
  await page
    .getByRole('textbox', { name: 'Query name', exact: true })
    .fill('New local query');
  await expect(
    page.getByRole('button', { name: 'New local query', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Count', exact: true }).click();
  await page.getByRole('button', { name: 'New snippet', exact: true }).click();
  await expect(
    page.getByRole('textbox', { name: 'Snippet title', exact: true }),
  ).toHaveValue('Untitled snippet');
  await page
    .getByRole('textbox', { name: 'Snippet title', exact: true })
    .fill('Temporary fiddle');
  await page
    .locator('.workspace-controls')
    .getByRole('button', { name: 'Delete', exact: true })
    .click();
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(
    page.getByRole('textbox', { name: 'Snippet title', exact: true }),
  ).not.toHaveValue('Temporary fiddle');
  await page.locator('.workspace-controls ion-select').first().click();
  await page
    .getByRole('radio', { name: 'Second private harbour', exact: true })
    .click();
  await expect(
    page.getByRole('textbox', { name: 'Snippet title', exact: true }),
  ).toHaveValue('Second private harbour');
  // Only storage writes fail: real reads/engines remain intact. No injected query results.
  await page.evaluate(() => {
    const original = IDBObjectStore.prototype.put;
    Object.defineProperty(window, '__restoreQueryDockStorage', {
      value: () => {
        IDBObjectStore.prototype.put = original;
      },
      configurable: true,
    });
    IDBObjectStore.prototype.put = function () {
      throw new DOMException('Test quota reached', 'QuotaExceededError');
    };
  });
  await page
    .getByRole('textbox', { name: 'Snippet title', exact: true })
    .fill('Unsaved private harbour');
  await expect(page.locator('ion-footer')).toContainText('Not saved');
  await page.locator('.storage-summary').click();
  await expect(page.locator('.storage-details')).toContainText(
    'Browser cleanup and private browsing may remove drafts.',
  );
  await expect(
    page.getByRole('textbox', { name: 'Snippet title', exact: true }),
  ).toHaveValue('Unsaved private harbour');
  const recovery = JSON.parse(
    await downloadText(
      page,
      'Download all drafts / recovery',
      page.locator('.storage-details'),
    ),
  );
  expect(JSON.stringify(recovery)).toContain('Unsaved private harbour');
  await page.evaluate(() =>
    (
      window as unknown as { __restoreQueryDockStorage: () => void }
    ).__restoreQueryDockStorage(),
  );
  await page
    .locator('.storage-details')
    .getByRole('button', { name: 'Retry save', exact: true })
    .click();
  await expect(page.locator('ion-footer')).toContainText(
    'Saved only in this browser',
  );
  await page.reload();
  await expect(
    page.getByRole('textbox', { name: 'Snippet title', exact: true }),
  ).toHaveValue('Unsaved private harbour');
});

test('strict snapshot and payload import failures preserve the current local draft', async ({
  page,
}) => {
  await open(page);
  const before = await receipt(page);
  for (const [name, content, message] of [
    [
      'duplicate.json',
      '{"format":"querydock-fiddle/1","format":"querydock-fiddle/1"}',
      /duplicate/i,
    ],
    [
      'unsupported.json',
      JSON.stringify({ ...snapshot('sqlite'), format: 'querydock-fiddle/99' }),
      /format|version/i,
    ],
    ['oversized.json', ' '.repeat(512 * 1024 + 1), /limit/i],
  ] as const) {
    await page
      .locator('input[type=file]')
      .nth(0)
      .setInputFiles({
        name,
        mimeType: 'application/json',
        buffer: Buffer.from(content),
      });
    await expect(page.locator('[role=alert]').first()).toContainText(message);
    await expect(
      page.getByRole('textbox', { name: 'Snippet title', exact: true }),
    ).toHaveValue('Harbour calls');
  }
  await page
    .locator('input[type=file]')
    .nth(2)
    .setInputFiles({
      name: 'too-large.csv',
      mimeType: 'text/csv',
      buffer: Buffer.alloc(384 * 1024 + 1, 65),
    });
  await expect(page.locator('[role=alert]').first()).toContainText(/limit/i);
  expect((await receipt(page)).runs).toBe(before.runs);
});

for (const failure of ['missing', 'corrupt'] as const) {
  test(`DuckDB CDN ${failure} fails before instantiation and explicit Run retries`, async ({
    page,
  }) => {
    const compiled: string[] = [];
    page.on('console', (message) => {
      if (message.text() === 'TEST_LARGE_WASM_COMPILE')
        compiled.push(message.text());
    });
    await page.route('**/worker-*.js', async (route) => {
      const response = await route.fetch();
      const source = await response.text();
      await route.fulfill({
        response,
        body: `const originalCompile=WebAssembly.compile; WebAssembly.compile=function(bytes){if(bytes.byteLength>1000000)console.log('TEST_LARGE_WASM_COMPILE');return originalCompile.call(this,bytes)};\n${source}`,
      });
    });
    await page.route(CDN, (route) =>
      route.fulfill(
        failure === 'missing'
          ? { status: 503, headers: { 'Access-Control-Allow-Origin': '*' } }
          : {
              status: 200,
              body: Buffer.alloc(35913747),
              contentType: 'application/wasm',
              headers: { 'Access-Control-Allow-Origin': '*' },
            },
      ),
    );
    await open(page);
    await importSnapshot(page, snapshot('duckdb'));
    await page.context().addCookies([
      {
        name: 'cdn_private_marker',
        value: 'must_not_send',
        url: CDN,
        secure: true,
        sameSite: 'None',
      },
    ]);
    await page.evaluate(() =>
      history.replaceState(
        {},
        '',
        '/sql/?private_marker=must_not_send#private_marker',
      ),
    );

    await page.getByRole('button', { name: /^Run/ }).click();
    await expect(page.locator('.message.error')).toContainText(
      failure === 'missing'
        ? 'download failed'
        : 'integrity verification failed',
      { timeout: 65000 },
    );
    expect(compiled).toEqual([]);
    await page.unroute(CDN);
    await run(page, 'duckdb');
    expect(compiled).toHaveLength(1);
  });
}

test('DuckDB CDN bootstrap cancellation terminates the worker and explicit Run recovers', async ({
  page,
}) => {
  let requested!: () => void;
  const pending = new Promise<void>((resolve) => {
    requested = resolve;
  });
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(CDN, async (route) => {
    requested();
    await held;
    await route.abort().catch(() => undefined);
  });
  try {
    await open(page);
    await importSnapshot(page, snapshot('duckdb'));
    const before = await receipt(page);
    await page.getByRole('button', { name: /^Run/ }).click();
    await pending;
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect
      .poll(async () => (await receipt(page)).terminations)
      .toBeGreaterThan(before.terminations);
    await expect(page.getByRole('button', { name: /^Run/ })).toBeEnabled();
  } finally {
    release();
    await page.unroute(CDN);
  }
  await run(page, 'duckdb');
});
