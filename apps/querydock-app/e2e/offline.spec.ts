import { test, expect, type Page, type Locator } from '@playwright/test';

function nativeInput(scope: Page | Locator, name: string): Locator {
  // Ionic's iOS scroll assistance adds a temporary, noninteractive cloned input.
  // Keep the accessible-name match and strict uniqueness on the real control.
  return scope
    .getByRole('textbox', { name, exact: true })
    .and(scope.locator('input.native-input:not(.cloned-input)'));
}

async function ready(page: Page): Promise<void> {
  await page.goto('/sql/sqlite/');
  await expect(
    page.getByRole('textbox', { name: 'Query', exact: true }),
  ).toBeVisible();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller)
      await new Promise<void>((resolve) =>
        navigator.serviceWorker.addEventListener(
          'controllerchange',
          () => resolve(),
          { once: true },
        ),
      );
  });
  await page
    .getByRole('button', { name: 'Prepare offline', exact: true })
    .click();
  await expect(page.getByTestId('offline-status')).toHaveText(
    'SQLite is ready offline in this browser.',
    { timeout: 65_000 },
  );
  // Generic resume URL must retain the selected local snippet, unlike engine launch URLs.
  await page.goto('/sql/');
}
async function run(page: Page, expected: string): Promise<void> {
  await page.getByRole('button', { name: 'Quick Run', exact: true }).click();
  await expect(page.locator('.result-summary')).toContainText('1 rows', {
    timeout: 65_000,
  });
  await expect(
    page
      .locator('.ag-cell[col-id=c0]')
      .filter({ hasText: new RegExp('^' + expected + '$') }),
  ).toBeVisible();
}
const RETAINED_SQL = `-- qd_pwa_source_canary
SELECT amount AS offline_retained FROM local_items WHERE id = :picked AND note = :tag;`;
const CREATED_SQL =
  'SELECT amount AS offline_new FROM local_items WHERE id = :picked;';
async function editorPane(page: Page): Promise<void> {
  const tab = page.locator(
    '.mobile-workspace-navigation ion-segment-button[value=editors]',
  );
  if (await tab.isVisible()) await tab.click();
}
async function durable(page: Page, sql: string, picked: number): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(
        ({ sql, picked }) =>
          new Promise<boolean>((resolve, reject) => {
            const open = indexedDB.open('querydock-editor-recovery');
            open.onerror = () =>
              reject(new Error('Editor recovery store unavailable'));
            open.onsuccess = () => {
              const db = open.result,
                request = db
                  .transaction('editor')
                  .objectStore('editor')
                  .get('current');
              request.onerror = () => {
                db.close();
                reject(new Error('Editor receipt unavailable'));
              };
              request.onsuccess = () => {
                const snapshot = request.result?.state?.snapshot;
                const selected = snapshot?.queries?.find(
                  (query: { id: string }) =>
                    query.id === snapshot.activeQueryId,
                );
                db.close();
                resolve(
                  selected?.sql === sql &&
                    selected?.parameters?.picked?.value === picked,
                );
              };
            };
          }),
        { sql, picked },
      ),
    )
    .toBe(true);
}
async function privateCacheCanaries(page: Page): Promise<void> {
  const evidence = await page.evaluate(async () => {
    const api = [
      '/api/querydock/__pwa_private_canary',
      '/api/querydock/fiddles/pwa_private_canary01/revisions/1',
    ];
    for (const url of api) {
      const response = await fetch(url, { credentials: 'omit' });
      if (
        !response.ok ||
        (await response.json()).private !== 'qd_pwa_private_response_canary'
      )
        throw new Error('Private cache canary missing');
    }
    const violations: string[] = [];
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        const url = new URL(request.url);
        if (
          /\/(api|auth)\/|google-analytics|securetoken|identitytoolkit|\/sql\/[A-Za-z0-9_-]{16,}\//.test(
            url.pathname,
          )
        )
          violations.push('private cache URL');
        const response = await cache.match(request);
        if (
          response &&
          /text|json|javascript/.test(
            response.headers.get('content-type') ?? '',
          )
        ) {
          const text = await response.text();
          if (
            /qd_pwa_source_canary|qd_pwa_seed_canary|qd_pwa_private_response_canary|offline_retained|offline_new/.test(
              text,
            )
          )
            violations.push('private cache body');
        }
      }
    }
    return { responses: api.length, violations };
  });
  expect(evidence.responses).toBe(2);
  expect(evidence.violations).toEqual([]);
}
test('PWA: real schema, seed and bound SQLite queries survive offline reloads and reopen both local queries', async ({
  page,
  context,
}, info) => {
  const requests: { url: string; method: string; body: string | null }[] = [];
  const errors: string[] = [],
    sqliteWorkers: string[] = [];
  // A reload tears the old document down while its offline cache check may still be awaiting a Cache API call
  // (every such call is awaited in a try/catch, see offline/cache.ts). WebKit then reports that in-flight call as
  // "Context is stopped" from the dying page. Only that exact error, only during a reload, is not a failure.
  let reloading = false;
  page.on('pageerror', (error) => {
    if (
      reloading &&
      error.name === 'Cache API operation failed' &&
      error.message === 'Context is stopped'
    )
      return;
    errors.push(error.message);
  });
  const reload = async () => {
    reloading = true;
    try {
      await page.reload();
    } finally {
      reloading = false;
    }
  };
  page.on('worker', (worker) => sqliteWorkers.push(worker.url()));
  context.on('request', (request) =>
    requests.push({
      url: request.url(),
      method: request.method(),
      body: request.postData(),
    }),
  );
  const alias = await context.request.get('/en/', { maxRedirects: 0 });
  expect(alias.status()).toBe(308);
  expect(new URL(alias.headers()['location']).pathname).toBe('/');
  await ready(page);
  expect(sqliteWorkers, 'no engine may be warmed by an online Run').toEqual([]);
  await page.locator('.import-export input[type=file]').setInputFiles({
    name: 'offline-local.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        format: 'querydock-fiddle/1',
        language: 'sql',
        engine: 'sqlite',
        engineVersion: '3.54.1',
        title: 'Local offline database',
        schemaSql:
          'CREATE TABLE local_items(id INTEGER PRIMARY KEY, amount INTEGER NOT NULL, note TEXT NOT NULL);',
        seed: {
          format: 'sql',
          sql: "INSERT INTO local_items VALUES(1,37,'qd_pwa_seed_canary'),(2,59,'qd_pwa_second_seed');",
        },
        queries: [
          {
            id: 'retained',
            name: 'Retained offline',
            sql: RETAINED_SQL,
            parameters: {
              picked: { type: 'number', value: 1 },
              tag: { type: 'string', value: 'qd_pwa_seed_canary' },
            },
          },
        ],
        activeQueryId: 'retained',
      }),
    ),
  });
  const query = page.getByRole('textbox', { name: 'Query', exact: true });
  await expect(query).toHaveText(RETAINED_SQL, { useInnerText: true });
  await durable(page, RETAINED_SQL, 1);
  await privateCacheCanaries(page);
  await context.setOffline(true);
  await reload();
  await expect(query).toHaveText(RETAINED_SQL, { useInnerText: true });
  await expect(page.getByTestId('offline-status')).toHaveText(
    'SQLite is ready offline in this browser.',
  );
  await run(page, '37');
  expect(
    sqliteWorkers.length,
    'actual dedicated SQLite worker after offline reload',
  ).toBeGreaterThan(0);
  await editorPane(page);
  await page.getByRole('button', { name: 'New query', exact: true }).click();
  await nativeInput(page, 'Query name').fill('Created offline');
  await query.fill(CREATED_SQL);
  const parameter = page
    .locator('.parameter-row')
    .filter({ hasText: ':picked' });
  await parameter.locator('ion-select').click();
  await page.getByRole('radio', { name: 'Number', exact: true }).click();
  // Selection is not finished while the popover still owns/restores focus.
  await expect(page.locator('ion-popover')).toHaveCount(0);
  const value = nativeInput(parameter, 'Value');
  await value.fill('2');
  await expect(value).toHaveValue('2');
  await durable(page, CREATED_SQL, 2);
  await run(page, '59');
  // Reopen the selected new query and then the older query after another cold
  // offline reload. Every Run rebuilds SQLite from retained schema/seed bytes.
  await reload();
  await expect(query).toHaveText(CREATED_SQL);
  await expect(nativeInput(page, 'Query name')).toHaveValue('Created offline');
  await run(page, '59');
  await editorPane(page);
  await page
    .getByRole('button', { name: 'Retained offline', exact: true })
    .click();
  await expect(query).toHaveText(RETAINED_SQL, { useInnerText: true });
  await run(page, '37');
  expect(
    requests.filter((item) => /sqlite3\.wasm/.test(item.url)).length,
  ).toBeGreaterThan(0);
  expect(
    requests.every((item) => item.method === 'GET' && item.body === null),
  ).toBe(true);
  expect(
    requests.some((item) =>
      /qd_pwa_source_canary|qd_pwa_seed_canary|offline_retained|offline_new|SELECT/.test(
        item.url,
      ),
    ),
  ).toBe(false);
  expect(
    requests.some((item) =>
      /^https:\/\/(?:cdn\.|identitytoolkit|securetoken)/.test(item.url),
    ),
  ).toBe(false);
  expect(errors).toEqual([]);
  await info.attach('offline-proof', {
    body: JSON.stringify({
      browser: info.project.name,
      networkDisabled: true,
      onlineRuns: 0,
      sqliteWorkers: sqliteWorkers.length,
      schemaAndSeed: true,
      boundQuery: true,
      reopenedOldAndNew: true,
      privateCacheCanaries: 2,
      retainedResult: 37,
      newQueryResult: 59,
      physicalIPhone: false,
    }),
    contentType: 'application/json',
  });
});

test('PWA: eviction removes readiness and failed preparation never deletes local drafts', async ({
  page,
  context,
}) => {
  await ready(page);
  const query = page.getByRole('textbox', { name: 'Query', exact: true });
  await query.fill('SELECT 71 AS keep_local;');
  await context.setOffline(true);
  await expect(
    page.getByRole('button', { name: 'Prepare offline', exact: true }),
  ).toBeDisabled();
  await expect(page.getByTestId('offline-status')).toHaveText(
    'SQLite is ready offline in this browser.',
  );
  await page.evaluate(async () => {
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      await cache.delete(location.origin + '/_querydock/sqlite3.wasm');
    }
  });
  // No connectivity/manual-check event follows eviction: only the real failed
  // startup can invalidate this deliberately stale Ready state.
  await expect(page.getByTestId('offline-status')).toHaveText(
    'SQLite is ready offline in this browser.',
  );
  await page.getByRole('button', { name: 'Quick Run', exact: true }).click();
  await expect(page.locator('[data-action=retry-engine]')).toBeVisible({
    timeout: 65_000,
  });
  await expect(page.getByTestId('offline-status')).not.toContainText(
    'ready offline',
  );
  await editorPane(page);
  await expect(query).toHaveText('SELECT 71 AS keep_local;');
  await expect(
    page.getByRole('button', { name: 'Prepare offline', exact: true }),
  ).toBeDisabled();
  await context.setOffline(false);
  await page
    .getByRole('button', { name: 'Prepare offline', exact: true })
    .click();
  await expect(
    page.getByRole('button', { name: 'Prepare offline', exact: true }),
  ).toBeEnabled({ timeout: 65_000 });
  await expect(page.getByTestId('offline-status')).not.toContainText(
    'ready offline',
  );
  await expect(query).toHaveText('SELECT 71 AS keep_local;');
  await run(page, '71');
  await expect(page.getByTestId('offline-status')).toHaveText(
    'SQLite is ready offline in this browser.',
  );
});

test('PWA: invalid raw parameter and mapping text survives an explicit offline reopen without execution', async ({
  page,
  context,
}) => {
  const workers: string[] = [];
  page.on('worker', (worker) => workers.push(worker.url()));
  await ready(page);
  await page.locator('.import-export input[type=file]').setInputFiles({
    name: 'local-offline.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        format: 'querydock-fiddle/1',
        language: 'sql',
        engine: 'sqlite',
        engineVersion: '3.54.1',
        title: 'Offline raw editor',
        schemaSql: '',
        seed: {
          format: 'csv',
          tables: [
            {
              table: 'items',
              fileName: 'items.csv',
              content: 'n\n1',
              columns: ['n'],
            },
          ],
        },
        queries: [
          {
            id: 'selected',
            name: 'Selected query',
            sql: 'SELECT :minimum;',
            parameters: { minimum: { type: 'number', value: 1 } },
          },
        ],
        activeQueryId: 'selected',
      }),
    ),
  });
  await expect(
    page.locator('.title-field input.native-input:not(.cloned-input)'),
  ).toHaveValue('Offline raw editor');
  await nativeInput(page.locator('.parameters'), 'Value').fill('');
  await page.locator('#seed-editor-tab').click();
  const mapping = nativeInput(
    page,
    'Columns in destination order (JSON array)',
  );
  await mapping.fill('[raw invalid mapping');
  await mapping.blur();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<boolean>((resolve, reject) => {
            const open = indexedDB.open('querydock-editor-recovery');
            open.onerror = () => reject(new Error('Recovery unavailable'));
            open.onsuccess = () => {
              const db = open.result,
                request = db
                  .transaction('editor')
                  .objectStore('editor')
                  .get('current');
              request.onsuccess = () => {
                const state = request.result?.state;
                db.close();
                resolve(
                  state?.parameters?.minimum === '' &&
                    state?.mapping === '[raw invalid mapping' &&
                    state?.snapshot?.activeQueryId === 'selected',
                );
              };
              request.onerror = () => {
                db.close();
                reject(new Error('Recovery unavailable'));
              };
            };
          }),
      ),
    )
    .toBe(true);
  await context.setOffline(true);
  // Explicit browser reload is allowed after accepting its unsaved-input warning;
  // the application's update button remains blocked for invalid input.
  page.once('dialog', (dialog) => dialog.accept());
  await page.reload();
  await expect(nativeInput(page.locator('.parameters'), 'Value')).toHaveValue(
    '',
  );
  await expect(
    page.getByRole('button', { name: 'Quick Run', exact: true }),
  ).toBeDisabled();
  await page.locator('#seed-editor-tab').click();
  await expect(mapping).toHaveValue('[raw invalid mapping');
  expect(workers).toEqual([]);
});

test('PWA: a real second version waits for explicit full-state save and keeps the selected query', async ({
  page,
  context,
}) => {
  await ready(page);
  const query = page.getByRole('textbox', { name: 'Query', exact: true });
  await page.getByRole('button', { name: 'New query', exact: true }).click();
  await query.fill('SELECT 83 AS after_update;');
  const previousVersion = await page
    .locator('meta[name=querydock-offline-version]')
    .getAttribute('content');
  if (!previousVersion || !/^[a-f0-9]{64}$/.test(previousVersion))
    throw new Error('Missing packaged offline version');
  expect(
    (await context.request.post('/__pwa_test__/switch-version')).status(),
  ).toBe(204);
  await page
    .getByRole('button', { name: 'Check for updates', exact: true })
    .click();
  const reload = page.getByRole('button', {
    name: 'Save and reload',
    exact: true,
  });
  await expect(reload).toBeVisible({ timeout: 65_000 });
  await expect(query).toHaveText('SELECT 83 AS after_update;');
  await expect(
    page.locator('meta[name=querydock-offline-version]'),
  ).toHaveAttribute('content', previousVersion);
  await page.getByRole('button', { name: 'Later', exact: true }).click();
  await expect(reload).not.toBeVisible();
  await expect(query).toHaveText('SELECT 83 AS after_update;');
  await page
    .getByRole('button', { name: 'Check for updates', exact: true })
    .click();
  const name = nativeInput(page, 'Query name');
  await name.fill('');
  await expect(reload).toBeDisabled();
  await name.fill('Selected offline update');
  await expect(reload).toBeEnabled();
  await reload.click();
  await expect(
    page.locator('meta[name=querydock-offline-version]'),
  ).not.toHaveAttribute('content', previousVersion);
  await expect(query).toHaveText('SELECT 83 AS after_update;');
  await expect(name).toHaveValue('Selected offline update');
  await expect(page.getByTestId('offline-status')).toHaveText(
    'SQLite is ready offline in this browser.',
    { timeout: 65_000 },
  );
  await context.setOffline(true);
  await page.reload();
  await expect(query).toHaveText('SELECT 83 AS after_update;');
  await run(page, '83');
});

test('PWA: cached English/Russian documents retain explicit light and dark appearance offline', async ({
  page,
  context,
}) => {
  await ready(page);
  await page.getByTestId('theme-dark').click();
  await expect(page.locator('html')).toHaveClass(/ion-palette-dark/);
  await context.setOffline(true);
  await page.goto('/ru/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  await expect(page.locator('html')).toHaveClass(/ion-palette-dark/);
  await expect(page.getByTestId('offline-status')).toHaveText(
    'SQLite готов к работе офлайн в этом браузере.',
  );
  await expect(
    page.getByRole('button', { name: 'Проверить кеш', exact: true }),
  ).toBeVisible();
  await page.getByTestId('theme-light').click();
  await expect(page.locator('html')).not.toHaveClass(/ion-palette-dark/);
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('html')).not.toHaveClass(/ion-palette-dark/);
  await expect(page.getByTestId('offline-status')).toHaveText(
    'SQLite is ready offline in this browser.',
  );
  await expect(
    page.getByRole('button', { name: 'Check cache', exact: true }),
  ).toBeVisible();
});
