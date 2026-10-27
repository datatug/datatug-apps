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
  await page.getByRole('button', { name: /^Run/ }).click();
  await expect(page.locator('sneat-datatug-results-grid')).toContainText(
    'Luís',
  );
  expect(workers).toBeGreaterThan(0);
  expect(external).toEqual([]);
});

test('curated: a missing asset has explicit retry and blank-query recovery without replacing local work', async ({
  page,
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
  await expect(page).toHaveURL(/\/en\/$/);
  await expect(page.locator('.curated-error')).toHaveCount(0);
  await expect(
    page
      .locator('[data-draft-id]')
      .filter({ hasText: 'Keep my existing article edits' }),
  ).toHaveCount(1);
});
