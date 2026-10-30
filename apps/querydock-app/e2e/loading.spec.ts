/** Real selected engines with a deliberately held first WASM response; no engine/protocol doubles. */
import { test, expect } from '@playwright/test';
const versions = {
  postgres: '18.6',
  sqlite: '3.54.1',
  duckdb: '1.5.4',
} as const;
for (const engine of Object.keys(versions) as (keyof typeof versions)[]) {
  test(`engine loading: ${engine} delayed asset, cancel, running and recovery`, async ({
    page,
    context,
  }, testInfo) => {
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
      await page.getByRole('button', { name: /^(Run|Выполнить)/ }).click();
      await requested;
      await expect(page.locator('.footer-run ion-spinner')).toBeVisible();
      const name =
        engine === 'postgres'
          ? 'PostgreSQL'
          : engine === 'duckdb'
            ? 'DuckDB'
            : 'SQLite';
      await expect(page.locator('.state[role=status]')).toContainText(
        ru ? `Загрузка движка ${name}` : `Loading ${name} engine`,
      );
      await page
        .locator('.query-card-footer .engine-status')
        .scrollIntoViewIfNeeded();
      await expect(
        page.locator('.query-card-footer .engine-status'),
      ).toBeInViewport();
      const image = testInfo.outputPath(
        `loading-${engine}-${ru ? 'ru-mobile' : 'en-desktop'}.png`,
      );
      await page.screenshot({ path: image });
      await testInfo.attach('Actual delayed engine loading', {
        path: image,
        contentType: 'image/png',
      });
      await page.keyboard.press('Escape');
      await expect(page.locator('.state[role=status]')).toHaveCount(0);
      release();
      await page.getByRole('button', { name: /^(Run|Выполнить)/ }).click();
      await expect(page.locator('.state[role=status]')).toContainText(
        ru ? 'Выполнение запроса' : 'Running query',
        { timeout: 65000 },
      );
      await page.keyboard.press('Escape');
      await expect(page.locator('.state[role=status]')).toHaveCount(0);
      await page
        .getByRole('textbox', { name: ru ? 'Запрос' : 'Query', exact: true })
        .fill('SELECT 1 AS recovered;');
      await page.getByRole('button', { name: /^(Run|Выполнить)/ }).click();
      await expect(page.locator('.result-summary')).toContainText(
        ru ? '1 строк' : '1 rows',
        {
          timeout: 65000,
        },
      );
      await expect(page.locator('.state[role=status]')).toHaveCount(0);
    } finally {
      release();
    }
  });
}
