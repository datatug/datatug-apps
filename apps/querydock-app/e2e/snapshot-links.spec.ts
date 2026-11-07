import { test, expect, type Page } from '@playwright/test';
import { gzipSync } from 'node:zlib';
import snapshot from './fixtures/article-snapshot.json';

async function exported(page: Page) {
  const options = page.locator('.file-options');
  if ((await options.getAttribute('open')) === null)
    await options.locator('summary').click();
  const download = page.waitForEvent('download');
  await page
    .getByRole('button', { name: 'Download snippet JSON', exact: true })
    .click();
  const stream = await (await download).createReadStream();
  if (!stream) throw new Error('Expected snapshot download');
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

test('portable: a cold article link restores complete inputs without running, preserves drafts, and executes only on Run', async ({
  page: initial,
  context,
  baseURL,
}) => {
  const requests: string[] = [];
  let workers = 0;
  context.on('request', (request) => requests.push(request.url()));
  await initial.goto('/sql/');
  await expect(initial.locator('.title-field input')).toBeVisible();
  await initial.locator('.title-field input').fill('Keep my existing draft');
  await expect(initial.locator('.save-footer')).toContainText(/saved/i);
  const count = await initial
    .locator('.workspace-controls ion-select')
    .first()
    .locator('ion-select-option')
    .count();
  await initial.close();
  const page = await context.newPage();
  page.on('worker', () => workers++);
  const fragment =
    '#s=' + gzipSync(JSON.stringify(snapshot)).toString('base64url');
  await page.goto('/sql/' + fragment);
  await expect(page.locator('.title-field input')).toHaveValue(snapshot.title);
  await expect(
    page.getByText(
      'Query opened locally. Nothing has run; your other drafts are preserved.',
      { exact: true },
    ),
  ).toBeVisible();
  await expect(
    page
      .locator('.workspace-controls ion-select')
      .first()
      .locator('ion-select-option'),
  ).toHaveCount(count + 1);
  await expect(
    page
      .locator('.workspace-controls ion-select')
      .first()
      .locator('ion-select-option')
      .filter({ hasText: 'Keep my existing draft' }),
  ).toHaveCount(1);
  expect(new URL(page.url()).hash).toBe('');
  expect(workers).toBe(0);
  expect(await exported(page)).toEqual(snapshot);
  await page.reload();
  await expect(page.locator('.title-field input')).toHaveValue(snapshot.title);
  await page.getByRole('button', { name: /^Run/ }).click();
  await expect(page.locator('sneat-datatug-results-grid')).toContainText('412');
  await expect(page.locator('sneat-datatug-results-grid')).toContainText('59');
  expect(workers).toBeGreaterThan(0);
  expect(requests.filter((url) => new URL(url).origin !== baseURL)).toEqual([]);
  expect(
    requests.some((url) => url.includes('SELECT') || url.includes('Chinook')),
  ).toBe(false);
});
