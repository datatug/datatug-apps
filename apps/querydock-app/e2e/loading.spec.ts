/** Real selected engines with a deliberately held first WASM response; no engine/protocol doubles. */
import { test, expect } from '@playwright/test';
const versions = {
  postgres: '18.6',
  sqlite: '3.54.1',
  duckdb: '1.5.4',
} as const;
test('engine loading: failed download offers an explicit retry with the complete SQL draft preserved', async ({
  page,
  context,
}) => {
  await page.setViewportSize({ width: 390, height: 664 });
  let denyWasm = true;
  let refused = false;
  let deniedRequests = 0;
  let recordRefusedAsset!: (url: string) => void;
  const refusedAsset = new Promise<string>((resolve) => {
    recordRefusedAsset = resolve;
  });
  await context.route('**/*.wasm', (route) => {
    if (denyWasm) {
      deniedRequests++;
      if (!refused) {
        refused = true;
        recordRefusedAsset(route.request().url());
      }
      return route.abort('failed');
    }
    return route.continue();
  });
  await page.goto('/sql/');
  const query = page.getByRole('textbox', { name: 'Query', exact: true });
  const navigation = page.locator('.mobile-workspace-navigation');
  const sql =
    'SELECT 33 AS preserved_after_download_failure WHERE :minimum >= 0;';
  await query.fill(sql);
  await page.getByRole('button', { name: 'Quick Run', exact: true }).click();
  const failedAssetUrl = await refusedAsset;
  expect(refused).toBe(true);
  expect(new URL(failedAssetUrl).pathname).toMatch(/\.wasm$/);
  const retry = page.getByRole('button', {
    name: 'Retry engine startup',
    exact: true,
  });
  await expect(retry).toBeVisible({ timeout: 65_000 });
  expect(deniedRequests).toBeGreaterThan(0);
  await expect(page.locator('.results-card')).toContainText(
    'Your SQL and seed data are preserved.',
  );
  await navigation.locator('ion-segment-button[value=editors]').click();
  await expect(
    navigation.getByRole('tab', { name: 'Editors', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await expect(query).toHaveText(sql);
  await navigation.locator('ion-segment-button[value=results]').click();
  await expect(
    navigation.getByRole('tab', { name: 'Results', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  denyWasm = false;
  await retry.click();
  await expect(page.locator('.result-summary')).toContainText('1 rows', {
    timeout: 65_000,
  });
  await expect(
    page.locator('.ag-cell[col-id=c0]').filter({ hasText: /^33$/ }),
  ).toBeVisible();
  await expect(retry).toHaveCount(0);
  await navigation.locator('ion-segment-button[value=editors]').click();
  await expect(
    navigation.getByRole('tab', { name: 'Editors', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await expect(query).toHaveText(sql);
});
for (const engine of Object.keys(versions) as (keyof typeof versions)[]) {
  test(`engine loading: ${engine} delayed asset, cancel, running and recovery`, async ({
    page,
    context,
  }, testInfo) => {
    const navigation = page.locator('.mobile-workspace-navigation');
    let release!: () => void,
      seen!: () => void,
      held = false;
    const gate = new Promise<void>((yes) => {
        release = yes;
      }),
      requested = new Promise<void>((yes) => {
        seen = yes;
      });
    await context.route('**/*.wasm', async (route) => {
      if (!held) {
        held = true;
        seen();
        await gate;
      }
      try {
        await route.continue();
      } catch {
        /* Terminating a real worker may already have cancelled this request. */
      }
    });
    try {
      const ru = engine === 'sqlite';
      if (ru) await page.setViewportSize({ width: 390, height: 844 });
      await page.goto('/sql/');
      await expect(
        page.getByRole('button', { name: /^(Run|Выполнить)/ }),
      ).toBeEnabled();
      if (ru) {
        await page.locator('.workspace-controls ion-select').nth(2).click();
        await page.getByRole('radio', { name: 'Русский', exact: true }).click();
        await expect(page.locator('ion-popover')).toHaveCount(0);
      }
      const slow =
        engine === 'postgres'
          ? 'DO $loop$ BEGIN LOOP PERFORM 1; END LOOP; END $loop$;'
          : engine === 'duckdb'
            ? 'WITH RECURSIVE n(i) AS (SELECT 1::BIGINT UNION ALL SELECT (i + 1) % 1000000 FROM n) SELECT sum(i) FROM n;'
            : 'WITH RECURSIVE endless(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM endless) SELECT SUM(n) FROM endless;';
      const snapshot = {
        format: 'querydock-fiddle/1',
        language: 'sql',
        engine,
        engineVersion: versions[engine],
        title: `Loading ${engine}`,
        schemaSql: 'CREATE TABLE t(i INTEGER);',
        seed: { format: 'sql', sql: 'INSERT INTO t VALUES (1);' },
        queries: [{ id: 'one', name: 'One', sql: slow, parameters: {} }],
        activeQueryId: 'one',
      };
      await page
        .locator('input[type=file]')
        .first()
        .setInputFiles({
          name: 'loading.json',
          mimeType: 'application/json',
          buffer: Buffer.from(JSON.stringify(snapshot)),
        });
      await expect(page.locator('.title-field input')).toHaveValue(
        snapshot.title,
      );
      await page.locator('.footer-run').click();
      await requested;
      await expect(page.locator('.footer-run ion-spinner')).toBeVisible();
      const name =
        engine === 'postgres'
          ? 'PostgreSQL'
          : engine === 'duckdb'
            ? 'DuckDB'
            : 'SQLite';
      await expect(page.locator('.engine-progress[role=status]')).toContainText(
        ru ? `Загрузка движка ${name}` : `Loading ${name} engine`,
      );
      await page
        .locator('.results-card .engine-progress')
        .scrollIntoViewIfNeeded();
      await expect(
        page.locator('.results-card .engine-progress'),
      ).toBeInViewport();
      const image = testInfo.outputPath(
        `loading-${engine}-${ru ? 'ru-mobile' : 'en-desktop'}.png`,
      );
      await page.screenshot({ path: image });
      await testInfo.attach('Actual delayed engine loading', {
        path: image,
        contentType: 'image/png',
      });
      const cancel = ru
        ? page.locator('[data-action=cancel-results]')
        : page
            .locator('.query-card-footer')
            .getByRole('button', { name: 'Cancel', exact: true });
      await cancel.click();
      await expect(page.locator('.engine-progress[role=status]')).toHaveCount(
        0,
      );
      await expect(page.locator('.footer-run')).toBeEnabled();
      await expect(
        page.getByRole('textbox', {
          name: ru ? 'Запрос' : 'Query',
          exact: true,
          includeHidden: true,
        }),
      ).toHaveText(slow);
      release();
      await page.locator('.footer-run').click();
      await expect(page.locator('.engine-progress[role=status]')).toContainText(
        ru ? 'Выполнение запроса' : 'Running query',
        { timeout: 65000 },
      );
      await page.keyboard.press('Escape');
      await expect(page.locator('.engine-progress[role=status]')).toHaveCount(
        0,
      );
      if (ru) {
        await navigation.locator('ion-segment-button[value=editors]').click();
        await expect(
          navigation.getByRole('tab', { name: 'Редакторы', exact: true }),
        ).toHaveAttribute('aria-selected', 'true');
      }
      await page
        .getByRole('textbox', { name: ru ? 'Запрос' : 'Query', exact: true })
        .fill('SELECT 1 AS recovered;');
      await page.locator('.footer-run').click();
      await expect(page.locator('.result-summary')).toContainText(
        ru ? '1 строк' : '1 rows',
        {
          timeout: 65000,
        },
      );
      await expect(page.locator('.engine-progress[role=status]')).toHaveCount(
        0,
      );
    } finally {
      release();
    }
  });
}
