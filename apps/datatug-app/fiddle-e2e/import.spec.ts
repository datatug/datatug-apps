import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
// Pin to the production contract, not a duplicate test engine/version list.
import { QUERYDOCK_ENGINE_VERSIONS } from '@datatug/querydock/engine-versions';
import type { QueryDockEngine } from '@datatug/querydock';
function snapshot(engine: QueryDockEngine) {
  return {
    format: 'querydock-fiddle/1',
    language: 'sql',
    engine,
    engineVersion: QUERYDOCK_ENGINE_VERSIONS[engine],
    title: 'Пример private_marker_6859',
    schemaSql:
      'CREATE TABLE ports (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE visits (port_id INTEGER, calls INTEGER);',
    seed: {
      format: 'sql',
      sql: "INSERT INTO ports VALUES (1, 'Dublin'), (2, '東京'); INSERT INTO visits VALUES (1, 3), (2, 7);",
    },
    queries: [
      {
        id: 'unused',
        name: 'Other query',
        sql: 'SELECT 99 AS ignored;',
        parameters: {},
      },
      {
        id: 'selected',
        name: 'Selected query',
        sql: "SELECT p.name, v.calls FROM ports p JOIN visits v ON p.id = v.port_id WHERE v.calls >= :minimum AND :note = 'private_value_6859' AND CAST(:enabled AS BOOLEAN) = true AND CAST(:optional AS TEXT) IS NULL ORDER BY v.calls;",
        parameters: {
          minimum: { type: 'number', value: 4 },
          note: { type: 'string', value: 'private_value_6859' },
          enabled: { type: 'boolean', value: true },
          optional: { type: 'null', value: null },
        },
      },
    ],
    activeQueryId: 'selected',
  };
}
async function importJson(page: Page, value: unknown) {
  await page.getByLabel('Fiddle JSON file').setInputFiles({
    name: 'fiddle.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(value)),
  });
  await expect(
    page.getByRole('status').filter({ hasText: 'Ready to run ·' }),
  ).toBeVisible();
}
async function exported(page: Page) {
  const pending = page.waitForEvent('download');
  await page
    .getByRole('button', { name: 'Download fiddle JSON', exact: true })
    .click();
  const download = await pending;
  const path = await download.path();
  if (!path) throw new Error('Missing download');
  return JSON.parse(await readFile(path, 'utf8'));
}
for (const engine of ['sqlite', 'postgres', 'duckdb'] as const) {
  test(`DataTug Worker imports complete ${engine} snapshot and runs native selected query only on request`, async ({
    page,
    context,
  }, info) => {
    const requests: string[] = [];
    const errors: string[] = [];
    const workers: string[] = [];
    context.on('request', (r) => requests.push(r.url()));
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('worker', (w) => workers.push(w.url()));
    await page.goto('/fiddle/import#keep-incoming-fragment');
    expect(await page.evaluate(() => location.hash)).toBe(
      '#keep-incoming-fragment',
    );
    const value = snapshot(engine);
    await importJson(page, value);
    expect(workers).toEqual([]);
    expect(await exported(page)).toEqual(value);
    await page.getByRole('button', { name: /^Run/ }).click();
    await expect(page.locator('.result-summary')).toContainText('1 rows');
    await expect(page.locator('.grid-pane')).toContainText('東京');
    await expect(page.locator('.grid-pane')).toContainText('7');
    expect(workers.length).toBe(1);
    expect(
      requests.some((url) =>
        /firebase|firestore|google-analytics|sentry/i.test(url),
      ),
    ).toBe(false);
    expect(
      requests.some((url) =>
        /private_marker_6859|private_value_6859|%E6%9D%B1%E4%BA%AC/.test(url),
      ),
    ).toBe(false);
    expect(errors).toEqual([]);
    await page.screenshot({
      path: info.outputPath(`datatug-${engine}-workspace.png`),
      fullPage: true,
    });
    await page.locator('.results-card').scrollIntoViewIfNeeded();
    await page.screenshot({
      path: info.outputPath(`datatug-${engine}-results.png`),
      fullPage: true,
    });
  });
}
test('malformed, unsupported and oversized files keep drafts intact; repeated imports create new drafts in one namespace', async ({
  page,
}) => {
  await page.goto('/fiddle/import#retained');
  const bad = { ...snapshot('sqlite'), engineVersion: 'unsupported' };
  await page.getByLabel('Fiddle JSON file').setInputFiles({
    name: 'bad.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(bad)),
  });
  await expect(page.getByRole('alert')).toContainText(
    'Choose a valid JSON fiddle to retry',
  );
  expect(await page.evaluate(() => location.hash)).toBe('#retained');
  await page.getByLabel('Fiddle JSON file').setInputFiles({
    name: 'large.json',
    mimeType: 'application/json',
    buffer: Buffer.alloc(512 * 1024 + 1, 32),
  });
  await expect(page.getByRole('alert')).toContainText('512 KiB');
  await importJson(page, snapshot('sqlite'));
  const before = await exported(page);
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: 'Saved only in this browser' })
      .first(),
  ).toBeVisible();
  await page.goto('/fiddle/import');
  await page.getByRole('button', { name: 'Open saved local fiddles' }).click();
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: 'Saved local workspace restored.' }),
  ).toBeVisible();
  expect(await exported(page)).toEqual(before);
  await page.goto('/fiddle/import');
  await importJson(page, { ...snapshot('sqlite'), title: 'Second import' });
  const names = await page.locator('ion-select-option').allTextContents();
  expect(names).toContain(before.title);
  expect(names).toContain('Second import');
  const dbs = await page.evaluate(async () =>
    (await indexedDB.databases()).map((db) => db.name),
  );
  expect(dbs.filter((name) => name?.startsWith('datatug-'))).toEqual([
    'datatug-local-fiddles',
  ]);
});
test('blocked storage retains imported content for download and explicit native Run', async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, 'indexedDB', {
      configurable: true,
      get() {
        throw new Error('Storage blocked');
      },
    }),
  );
  await page.goto('/fiddle/import#recoverable');
  const value = snapshot('sqlite');
  await importJson(page, value);
  await expect(
    page.getByRole('status').filter({ hasText: 'Not saved.' }).first(),
  ).toBeVisible();
  expect(await exported(page)).toEqual(value);
  expect(await page.evaluate(() => location.hash)).toBe('#recoverable');
  await page.getByRole('button', { name: /^Run/ }).click();
  await expect(page.locator('.grid-pane')).toContainText('東京');
});
test('pinned route reserves explicit revision without reading an arbitrary URL; engine misses stay 404', async ({
  page,
  request,
}) => {
  await page.goto(
    '/fiddle/querydock/abcdefghijklmnop/2?sha256=abc&url=https://evil.test',
  );
  await expect(page.getByRole('status')).toContainText(
    'pinned QueryDock reference',
  );
  expect(
    (
      await request.get(
        '/_querydock/engines/duckdb/1.33.1-dev57.0/duckdb-eh.wasm',
      )
    ).status(),
  ).toBe(404);
  expect((await request.get('/_querydock/missing.wasm')).status()).toBe(404);
});

test('workspace JSON import admission rejects unsupported pins before any draft mutation and accepts pinned snapshots', async ({
  page,
}) => {
  const workers: string[] = [];
  page.on('worker', (worker) => workers.push(worker.url()));
  await page.goto('/fiddle/import#preserve-on-rejection');
  const original = snapshot('sqlite');
  await importJson(page, original);
  await expect(page.locator('ion-footer')).toContainText(
    'Saved only in this browser',
  );
  const stored = () =>
    page.evaluate(
      async () =>
        new Promise<unknown>((resolve, reject) => {
          const open = indexedDB.open('datatug-local-fiddles');
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const database = open.result;
            const read = database
              .transaction('workspace', 'readonly')
              .objectStore('workspace')
              .get('current');
            read.onsuccess = () => {
              database.close();
              resolve(read.result);
            };
            read.onerror = () => {
              database.close();
              reject(read.error);
            };
          };
        }),
    );
  const before = await stored();
  const activeBefore = await page
    .locator('.workspace-controls ion-select')
    .first()
    .evaluate((element) => (element as HTMLElement & { value: string }).value);
  const choose = async (value: unknown) => {
    const pending = page.waitForEvent('filechooser');
    await page
      .getByRole('button', { name: 'Import fiddle JSON', exact: true })
      .click();
    await (
      await pending
    ).setFiles({
      name: 'workspace-import.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(value)),
    });
  };
  await choose({ ...original, engineVersion: 'unsupported' });
  await expect(page.getByRole('alert')).toContainText(
    'Unsupported sqlite engine version',
  );
  expect(await exported(page)).toEqual(original);
  expect(await stored()).toEqual(before);
  expect(
    await page
      .locator('.workspace-controls ion-select')
      .first()
      .evaluate(
        (element) => (element as HTMLElement & { value: string }).value,
      ),
  ).toBe(activeBefore);
  expect(await page.evaluate(() => location.hash)).toBe(
    '#preserve-on-rejection',
  );
  expect(workers).toEqual([]);
  const pinned = {
    ...snapshot('postgres'),
    title: 'Pinned second-input import',
  };
  await choose(pinned);
  await expect(
    page.getByRole('textbox', { name: 'Fiddle title', exact: true }),
  ).toHaveValue(pinned.title);
  await expect(page.locator('ion-footer')).toContainText(
    'Saved only in this browser',
  );
  expect(await exported(page)).toEqual(pinned);
  expect(
    await page
      .locator('.workspace-controls ion-select')
      .first()
      .locator('ion-select-option')
      .allTextContents(),
  ).toEqual([original.title, pinned.title]);
  expect(workers).toEqual([]);
});
