import { test, expect } from './helpers/demodb-guard';
import { demoProjectPin } from './helpers/github-pins';

const editorRoute = '/project/github.com/datatug/datatug-demo-project/sql-lessons/-/query';
const link = (q: string, connection = 'chinook-teaching-sqlite', queryType = 'sql') => `${editorRoute}?${new URLSearchParams({ q, queryType, connection, run: '1', ref: demoProjectPin().sha })}`;

for (const width of [390, 1280]) {
  test(`article SQL opens an unsaved editor and auto-runs actual public SQLite at ${width}px`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 900 });
    const sql = '-- Exact article link text: + & # 100% 日本語\nSELECT COUNT(*) AS CustomerCount FROM Customer;';
    let downloads = 0;
    page.on('request', request => { if (request.url().endsWith('/assets/showcase/chinook-teaching.sqlite')) downloads++; });
    await page.goto(link(sql));
    const editor = page.getByTestId('query-body-text').locator('.cm-content').filter({ visible: true });
    await expect(editor).toBeVisible({ timeout: 30_000 });
    await expect.poll(async () => (await editor.locator('.cm-line').allTextContents()).join('\n')).toBe(sql);
    const grid = page.locator('sneat-datatug-results-grid').filter({ visible: true }).first();
    await expect(grid.getByTestId('results-grid-count')).toContainText('1 row', { timeout: 30_000 });
    await expect(grid.locator('.ag-cell').filter({ hasText: /^4$/ })).toBeVisible();
    expect(downloads).toBe(1);
    expect(new URL(page.url()).searchParams.has('sql')).toBe(false);
    expect(new URL(page.url()).searchParams.get('q')).toBe(sql);
    expect(new URL(page.url()).searchParams.get('queryType')).toBe('sql');
    expect(new URL(page.url()).hash).toBe('');
    await expect(page.getByTestId('public-sql-handoff-error')).toHaveCount(0);
    await editor.fill('SELECT 123 AS Edited;');
    await page.getByTestId('workspace-parameters-tab').filter({ visible: true }).click();
    await page.getByTestId('workspace-sql-tab').filter({ visible: true }).click();
    await expect(editor).toHaveText('SELECT 123 AS Edited;');
    await expect(grid.locator('.ag-cell').filter({ hasText: /^4$/ })).toBeVisible();
    expect(downloads).toBe(1);
    await page.reload();
    await expect.poll(async () => (await editor.locator('.cm-line').allTextContents()).join('\n')).toBe(sql);
    await expect(grid.locator('.ag-cell').filter({ hasText: /^4$/ })).toBeVisible();
    expect(downloads).toBe(2);
  });
}

test('a real window lesson runs the full public dataset, without synthetic result injection', async ({ page }) => {
  const sql = 'SELECT InvoiceId, CustomerId, COUNT(*) OVER () AS InvoiceCount FROM Invoice ORDER BY InvoiceId LIMIT 3;';
  await page.goto(link(sql, 'chinook-sqlite'));
  const grid = page.locator('sneat-datatug-results-grid').filter({ visible: true }).first();
  await expect(grid.getByTestId('results-grid-count')).toContainText('3 rows', { timeout: 30_000 });
  await expect(grid.getByRole('gridcell', { name: '412', exact: true }).first()).toHaveText('412');
  await expect(page.getByTestId('query-body-text').locator('.cm-content').filter({ visible: true })).toHaveText(sql);
});

test('a mutation is rejected by the real read-only worker and is not auto-retried', async ({ page }) => {
  await page.goto(link('DELETE FROM Customer;'));
  await expect(page.getByText('Use one read-only SELECT statement of at most 64 KiB.', { exact: false }).filter({ visible: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('sneat-datatug-results-grid').filter({ visible: true })).toHaveCount(0);
});

test('teaching window uses the 21-invoice extract', async ({ page }) => {
  await page.goto(link('SELECT InvoiceId, COUNT(*) OVER () AS InvoiceCount FROM Invoice ORDER BY InvoiceId LIMIT 3;'));
  const grid = page.locator('sneat-datatug-results-grid').filter({ visible: true }).first();
  await expect(grid.getByTestId('results-grid-count')).toContainText('3 rows', { timeout: 30_000 });
  await expect(grid.getByRole('gridcell', { name: '21', exact: true }).first()).toBeVisible();
});

test('full-database option runs 59 customers explicitly', async ({ page }) => {
  await page.goto(link('SELECT COUNT(*) AS Customers FROM Customer;', 'chinook-sqlite'));
  await expect(page.getByRole('gridcell', { name: '59', exact: true })).toBeVisible({ timeout: 30_000 });
});

test('missing or unsupported type never auto-executes', async ({ page }) => {
  await page.goto(link('SELECT 1;', 'chinook-teaching-sqlite', 'graphql'));
  await expect(page.getByTestId('public-sql-handoff-error')).toContainText('unsupported');
  const missing = new URL(link('SELECT 1;'), 'http://localhost'); missing.searchParams.delete('queryType');
  await page.goto(missing.pathname + missing.search);
  await expect(page.getByTestId('public-sql-handoff-error')).toContainText('queryType');
  await expect(page.locator('sneat-datatug-results-grid').filter({ visible: true })).toHaveCount(0);
});
