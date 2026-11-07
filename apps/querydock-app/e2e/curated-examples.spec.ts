import { test, expect } from '@playwright/test';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
const root = resolve('apps/querydock-app/public/curated');
const catalogs = readdirSync(root).map((name) => ({
  hash: name.slice(0, -5),
  value: JSON.parse(readFileSync(resolve(root, name), 'utf8')),
}));
const catalog = catalogs.find(
  ({ value }) => value.format === 'querydock-curated/1',
);
if (!catalog) throw new Error('Missing shipped curated catalog');
const entry = catalog.value.examples.join;
const path = `/sql/example/${catalog.hash}/join/${entry.snapshotDigest}/`;

test('curated: immutable article JOIN opens its pinned complete input and executes only on Run', async ({
  page,
  context,
  baseURL,
}) => {
  let workers = 0;
  const external: string[] = [];
  page.on('worker', () => workers++);
  context.on('request', (request) => {
    if (new URL(request.url()).origin !== baseURL) external.push(request.url());
  });
  await page.goto(path);
  await expect(page.locator('.title-field input')).toHaveValue(entry.title);
  await expect(
    page.getByText(
      'Ready to run. Nothing has run; your other drafts are preserved.',
      { exact: true },
    ),
  ).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(path);
  expect(workers).toBe(0);
  await expect(page.locator('.lesson-guidance')).toContainText('412 rows');
  await expect(page.locator('.lesson-guidance')).toContainText(
    'Inspect every match',
  );
  await page.getByRole('button', { name: /^Run/ }).click();
  await expect(page.locator('sneat-datatug-results-grid')).toContainText(
    'Luís',
  );
  expect(workers).toBeGreaterThan(0);
  expect(external).toEqual([]);
});

test('curated: an edited parameterized copy survives reload and executes its complete local inputs', async ({
  page,
}) => {
  await page.goto(path);
  await expect(
    page.getByText(
      'Ready to run. Nothing has run; your other drafts are preserved.',
      { exact: true },
    ),
  ).toBeVisible();
  const query = page.getByRole('textbox', { name: 'Query', exact: true });
  const original = JSON.parse(
    readFileSync(resolve(root, `${entry.queryDigest}.json`), 'utf8'),
  );
  const edited = original.sql.replace(
    'ORDER BY',
    'WHERE c.CustomerId = :customerId\nORDER BY',
  );
  await query.fill(edited);
  const parameter = page
    .locator('.parameter-row')
    .filter({ hasText: ':customerId' });
  await parameter.locator('ion-select').click();
  await page.getByRole('radio', { name: 'Number', exact: true }).click();
  await parameter
    .getByRole('textbox', { name: 'Value', exact: true })
    .fill('1');
  await expect(page.locator('.save-footer')).toContainText(
    'Saved only in this browser',
  );
  await expect.poll(() => new URL(page.url()).pathname).toBe('/sql/');
  await page.reload();
  await expect
    .poll(async () =>
      (await query.locator('.cm-line').allTextContents()).join('\n'),
    )
    .toBe(edited);
  await expect(
    parameter.getByRole('textbox', { name: 'Value', exact: true }),
  ).toHaveValue('1');
  await expect(page.locator('.result-summary')).toHaveCount(0);
  await page.getByRole('button', { name: /^Run/ }).click();
  await expect(page.locator('.result-summary')).toContainText('7 rows');
  await expect(page.locator('sneat-datatug-results-grid')).toContainText(
    'Luís',
  );
});

test('curated: the exact pinned JOIN renders its Russian goal, explanation and suggested edit without running', async ({
  page,
}) => {
  let workers = 0;
  page.on('worker', () => workers++);
  await page.goto(path);
  await expect(page.locator('.title-field input')).toHaveValue(entry.title);
  await page.locator('.workspace-controls ion-select').nth(2).click();
  await page.getByRole('radio', { name: 'Русский', exact: true }).click();
  const lesson = page.getByRole('region', { name: 'Разбор SQL', exact: true });
  await expect(lesson).toContainText('Какие покупатели имеют счета');
  await expect(lesson).toContainText('INNER JOIN');
  await expect(lesson).toContainText('Добавьте WHERE c.CustomerId = 1');
  await expect(lesson).toContainText('412 строк');
  await expect(page.locator('.result-summary')).toHaveCount(0);
  expect(workers).toBe(0);
});

test('curated: a missing asset has explicit retry and blank-query recovery without replacing local work', async ({
  page,
  baseURL,
}) => {
  await page.goto('/sql/');
  await expect(page.locator('.title-field input')).toBeVisible();
  await page
    .locator('.title-field input')
    .fill('Keep my existing article edits');
  await expect(page.locator('.save-footer')).toContainText(/saved/i);
  let missing = true;
  await page.route(
    `**/_querydock/curated/${catalog.hash}.json`,
    async (route) => {
      if (missing)
        await route.fulfill({
          status: 404,
          body: '',
          headers: { 'Cache-Control': 'no-store' },
        });
      else await route.continue();
    },
  );
  await page.goto(path);
  await expect(page.locator('.curated-error')).toContainText(
    'Unable to load this example',
  );
  await expect(page.locator('.title-field input')).toHaveValue(
    'Keep my existing article edits',
  );
  missing = false;
  await page
    .getByRole('button', { name: 'Retry example', exact: true })
    .click();
  await expect(page.locator('.title-field input')).toHaveValue(entry.title);
  await expect(page.locator('.curated-error')).toHaveCount(0);
  await page.goto(`/sql/example/${'a'.repeat(64)}/unknown/${'b'.repeat(64)}/`);
  await expect(page.locator('.curated-error')).toBeVisible();
  await page
    .locator('.curated-error')
    .getByRole('button', { name: 'New query', exact: true })
    .click();
  await expect(page).toHaveURL(new URL('/', baseURL).href);
  await expect(page.locator('.curated-error')).toHaveCount(0);
  await expect(
    page
      .locator('[data-draft-id]')
      .filter({ hasText: 'Keep my existing article edits' }),
  ).toHaveCount(1);
});
