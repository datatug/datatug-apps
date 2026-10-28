import { test, expect, type Page } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
const evidence = process.env['QUERYDOCK_HOMEPAGE_EVIDENCE'];
async function shot(page: Page, name: string) {
  if (!evidence) return;
  await mkdir(evidence, { recursive: true });
  await page.screenshot({ path: `${evidence}/${name}.png`, fullPage: true });
}
async function ready(page: Page, path = '/en/') {
  await page.goto(path);
  await expect(
    page.getByRole('button', { name: /^Run|^Выполнить/ }),
  ).toBeEnabled();
  await expect(page.locator('.cm-content')).toHaveCount(3);
}
async function exported(page: Page) {
  const options = page.locator('.file-options');
  const opened =
    (await options.count()) && (await options.getAttribute('open')) === null;
  if (opened) await options.locator('summary').click();
  const pending = page.waitForEvent('download');
  await page
    .getByRole('button', { name: 'Download fiddle JSON', exact: true })
    .click();
  const stream = await (await pending).createReadStream();
  if (!stream) throw new Error('Missing download');
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  if (opened) await options.locator('summary').click();
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
async function example(page: Page, id: string) {
  await page
    .locator('.home-hero')
    .getByRole('button', { name: 'See examples', exact: true })
    .click();
  if (id === 'harbour') await shot(page, 'examples-en');
  await page
    .locator(`[data-example="${id}"]`)
    .getByRole('button', { name: 'Open example', exact: true })
    .click();
  await expect(page.locator('.home-hero')).toBeVisible();
}
test('homepage: complete examples, independent Clone, history, privacy and real SQLite run', async ({
  page,
  context,
}) => {
  const requests: { url: string; method: string }[] = [];
  const errors: string[] = [];
  let workers = 0;
  page.on('worker', () => workers++);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  context.on('request', (r) =>
    requests.push({ url: r.url(), method: r.method() }),
  );
  await page.setViewportSize({ width: 1440, height: 1024 });
  await ready(page);
  await expect(page.locator('.results-card .state')).toHaveCSS(
    'color',
    'rgb(82, 106, 107)',
  );
  await expect(page.locator('.storage-summary')).toHaveCSS(
    'color',
    'rgb(244, 248, 241)',
  );
  await expect(page.locator('.home-hero small')).toHaveCSS(
    'color',
    'rgb(82, 106, 107)',
  );
  await shot(page, 'home-1440-ready');
  const count = await page.locator('[data-draft-id]').count();
  await page.locator('.title-field input').fill('Keep this original');
  await page
    .locator('.home-hero')
    .getByRole('button', { name: 'New query', exact: true })
    .click();
  await expect(page.locator('[data-draft-id]')).toHaveCount(count + 1);
  await expect(
    page.locator('[data-draft-id]').filter({ hasText: 'Keep this original' }),
  ).toHaveCount(1);
  await example(page, 'harbour');
  await expect(page.locator('[data-draft-id]')).toHaveCount(count + 2);
  const original = await exported(page);
  const sourceId = await page
    .locator('[data-draft-id][aria-current="true"]')
    .getAttribute('data-draft-id');
  expect(original.queries).toHaveLength(2);
  await page.getByRole('button', { name: 'Clone', exact: true }).click();
  await expect(page.locator('[data-draft-id]')).toHaveCount(count + 3);
  const clone = await exported(page);
  expect({ ...clone, title: original.title }).toEqual(original);
  const cloneId = await page
    .locator('[data-draft-id][aria-current="true"]')
    .getAttribute('data-draft-id');
  expect(cloneId).not.toBe(sourceId);
  await page.locator('.title-field input').fill('My independent cargo copy');
  await page.locator(`[data-draft-id="${sourceId}"]`).click();
  expect(await exported(page)).toEqual(original);
  await page.locator(`[data-draft-id="${cloneId}"]`).click();
  await expect(page.locator('.title-field input')).toHaveValue(
    'My independent cargo copy',
  );
  await page.locator('.title-field input').fill(clone.title);

  await page.getByRole('button', { name: 'Focus', exact: true }).click();
  await expect(page.locator('.home-hero')).toBeHidden();
  await shot(page, 'home-focus-desktop');
  await page.getByRole('button', { name: 'Overview', exact: true }).click();
  await expect(page.locator('.home-hero')).toBeVisible();
  expect(workers, 'local navigation and Clone do not construct an engine').toBe(
    0,
  );
  await page.getByRole('button', { name: /^Run/ }).click();
  await expect(page.locator('.result-summary')).toContainText('sqlite', {
    timeout: 65000,
  });
  await expect(page.locator('.message.error')).toHaveCount(0);
  for (const text of ['Bristol', '205', 'Portsmouth', '140'])
    await expect(page.locator('.grid-pane')).toContainText(text);
  // The dedicated Run card adds a row; results remain reachable below it.
  await page.locator('.grid-pane').scrollIntoViewIfNeeded();
  const lastRow = await page
    .locator('.grid-pane [role="gridcell"]')
    .filter({ hasText: 'Portsmouth' })
    .boundingBox();
  expect(lastRow, 'real second result row is rendered').not.toBeNull();
  if (lastRow === null)
    throw new Error('The second result row was not rendered');
  expect(
    lastRow.y + lastRow.height,
    'both result rows are above the desktop footer',
  ).toBeLessThan(970);
  await shot(page, 'home-1440-sqlite-results');
  await page.locator('.title-field input').fill('');
  await expect(page.getByRole('button', { name: /^Run/ })).toBeDisabled();
  await expect(page.locator('.title-field input')).toHaveValue('');
  await page.locator('.title-field input').fill(clone.title);
  await expect(page.getByRole('button', { name: /^Run/ })).toBeEnabled();
  const schemaEditor = page.getByRole('textbox', {
    name: 'Schema',
    exact: true,
  });
  await schemaEditor.fill('/*' + 'x'.repeat(512 * 1024) + '*/');
  await expect(page.getByRole('button', { name: /^Run/ })).toBeDisabled();
  await schemaEditor.fill(original.schemaSql);
  await expect(page.getByRole('button', { name: /^Run/ })).toBeEnabled();
  expect(errors).toEqual([]);
  await page.locator('.parameters-disclosure summary').click();
  await page.locator('.parameters ion-input input').fill('');
  await page
    .locator('.home-hero')
    .getByRole('button', { name: 'See examples', exact: true })
    .click();
  await expect(page).toHaveURL(/\/en\/examples\/$/);
  await page
    .locator('[data-example="monthly"]')
    .getByRole('button', { name: 'Open example', exact: true })
    .click();
  await expect(page.getByRole('alert')).toContainText(/not saved|Fix it/);
  await page.goBack();
  await expect(page.locator('.parameters ion-input input')).toHaveValue('');
  await expect(page.getByRole('button', { name: /^Run/ })).toBeDisabled();
  await page.locator('.parameters ion-input input').fill('0');
  await page.setViewportSize({ width: 1280, height: 720 });
  await shot(page, 'home-1280-workspace');
  await page.setViewportSize({ width: 390, height: 844 });
  const menu = page.getByRole('button', {
    name: 'Toggle sidebar',
    exact: true,
  });
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await menu.click();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('.home-sidebar')).toBeVisible();
  await page.getByRole('button', { name: 'Focus', exact: true }).click();
  await expect(page.locator('.home-sidebar')).toBeHidden();
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await page.getByRole('button', { name: 'Overview', exact: true }).click();
  await shot(page, 'home-mobile-390');
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(
    requests.every(
      (r) =>
        r.method === 'GET' &&
        new URL(r.url).origin === new URL(page.url()).origin,
    ),
  ).toBe(true);
  await page.reload();
  await expect(page.locator('.title-field input')).toHaveValue(clone.title);
});
for (const id of ['monthly', 'quiet-ports', 'csv-cargo'])
  test(`homepage: ${id} executes complete native example`, async ({ page }) => {
    await ready(page);
    await example(page, id);
    await page.getByRole('button', { name: /^Run/ }).click();
    await expect(page.locator('.result-summary')).toBeVisible({
      timeout: 65000,
    });
    await expect(page.locator('.message.error')).toHaveCount(0);
    await expect(page.locator('.grid-pane')).toContainText(
      id === 'monthly' ? '200' : id === 'quiet-ports' ? 'Dover' : '205',
    );
  });
test('homepage: RU documents, examples refresh, exact engine entries and no autorun', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1024 });
  await ready(page, '/ru/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  await expect(page.locator('.home-hero')).toContainText('Смотреть примеры');
  await shot(page, 'home-ru-1440');
  await page
    .locator('.home-hero')
    .getByRole('button', { name: 'Смотреть примеры', exact: true })
    .click();
  await expect(page).toHaveURL(/\/ru\/examples\/$/);
  await shot(page, 'examples-ru');
  await page.reload();
  await expect(page.locator('[data-example]')).toHaveCount(4);
  await page
    .locator('[data-example="harbour"]')
    .getByRole('button', { name: 'Открыть пример', exact: true })
    .click();
  await expect(page).toHaveURL(/\/ru\/$/);
  await expect(page.locator('.result-summary')).toHaveCount(0);
  await expect(page.locator('ion-footer')).toContainText(
    'Сохранено только в этом браузере',
  );
  for (const engine of ['postgres', 'sqlite', 'duckdb']) {
    await ready(page, `/en/sql/${engine}/run/`);
    const data = await exported(page);
    expect(data.engine).toBe(engine);
    expect(data.schemaSql).toBe('');
    await expect(page.locator('.result-summary')).toHaveCount(0);
    await expect(page.locator('ion-footer')).toContainText(
      'Saved only in this browser',
    );
  }
  expect(await page.locator('[data-draft-id]').count()).toBeGreaterThanOrEqual(
    5,
  );
});
