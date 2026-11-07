import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from './helpers/demodb-guard';

const GITHUB_FAKE_DIR = process.env['DATATUG_E2E_GITHUB_FAKE'];
const PROJECT_URL =
  '/project/github.com/datatug/datatug-demo-project/demo-project-1';

test.skip(
  !GITHUB_FAKE_DIR,
  'set DATATUG_E2E_GITHUB_FAKE to the demo project checkout',
);


// The first assertion after a cold load (goto/reload in a fresh document) waits for the dev-mode app to boot and then
// read the project's environments from the GitHub fake: the app's first GitHub request alone came 4.2 s after goto on
// CI's 2-vCPU runner (run 40243461442), so the 5 s default flaked with all five choices rendered just after it.
const coldLoad = { timeout: 20_000 };

test('environment selector follows project data, URL, reload, and Clear', async ({
  page,
}) => {
  await page.goto(PROJECT_URL);
  const selector = page.locator('sneat-datatug-menu-env-selector ion-select');
  const environmentControls = page.locator('sneat-datatug-menu-env-selector');
  const choices = environmentControls.getByRole('group', { name: 'Choose an environment' });
  await expect(choices.getByRole('button')).toHaveCount(5, coldLoad);
  await expect(selector).toHaveCount(0);
  await expect(page.locator('sneat-datatug-project-menu-top').getByRole('link', { name: 'Environments', exact: true })).toHaveCount(0);
  await environmentControls.getByRole('link', { name: 'Environments', exact: true }).click();
  await expect(page).toHaveURL(/\/environments$/);

  await choices.getByRole('button', { name: 'prod', exact: true }).click();
  await expect(page).toHaveURL(/\/env\/prod$/);
  await expect(selector).toBeVisible();
  await expect(selector.locator('ion-select-option')).toHaveCount(5);
  await expect(selector).toHaveJSProperty('value', 'prod');
  await expect(choices).toHaveCount(0);
  const iconEndGap = await selector.locator('.select-icon').evaluate((icon) => {
    const root = icon.getRootNode() as ShadowRoot;
    return root.host.getBoundingClientRect().right - icon.getBoundingClientRect().right;
  });
  expect(iconEndGap).toBeLessThanOrEqual(12);

  await selector.click();
  await page.getByRole('radio', { name: 'local', exact: true }).click();
  await expect(page).toHaveURL(/\/env\/local$/);
  await expect(selector).toHaveJSProperty('value', 'local');

  await page.reload();
  const reloadedSelector = page.locator(
    'sneat-datatug-menu-env-selector ion-select',
  );
  await expect(reloadedSelector).toHaveJSProperty('value', 'local', coldLoad);

  await page
    .locator('sneat-datatug-menu-env-selector ion-button[color="medium"]')
    .click();
  await expect(page).toHaveURL(/\/demo-project-1\/?$/);
  await expect(
    page.locator('sneat-datatug-menu-env-selector ion-select'),
  ).toHaveCount(0);
  await expect(choices.getByRole('button')).toHaveCount(5);
  await page.reload();
  await expect(page).toHaveURL(/\/demo-project-1\/?$/);
  // Wait for the reloaded project's environments, so the Clear button's absence below is checked on a booted page.
  await expect(choices.getByRole('button')).toHaveCount(5, coldLoad);
  await expect(
    page.locator('sneat-datatug-menu-env-selector ion-button[color="medium"]'),
  ).toHaveCount(0);
});


test('overview query sorting uses persisted creation dates and native Ionic tabs', async ({ page }) => {
  if (!GITHUB_FAKE_DIR) return;
  // Controlled provider fixtures only: historical demo files remain unchanged.
  // The two dates must be newer than every query the pinned demo project declares (github-pins.json
  // demo-browser), so that these two lead "Newest first"; a pin bump that adds newer queries fails here first.
  const fixtures = [
    ['artists/artists_with_albums.sql.json', '2026-10-31T12:00:00Z'],
    ['albums/albums_by_title.sql.json', '2026-10-31T11:00:00Z'],
  ];
  const queriesDir = join(GITHUB_FAKE_DIR, 'demo-project-1/queries');
  const pinnedNewest = readdirSync(queriesDir, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.json'))
    .map((file) => JSON.parse(readFileSync(join(queriesDir, file), 'utf8'))?.createdAt)
    .filter((createdAt): createdAt is string => typeof createdAt === 'string')
    .sort()
    .at(-1);
  expect(pinnedNewest, 'pinned demo queries declare creation dates').toBeTruthy();
  expect(Date.parse(fixtures[1][1]), `fixture dates must be newer than the pinned newest query (${pinnedNewest})`)
    .toBeGreaterThan(Date.parse(pinnedNewest ?? ''));
  for (const [path, createdAt] of fixtures) {
    const definition = JSON.parse(readFileSync(join(GITHUB_FAKE_DIR, 'demo-project-1/queries', path), 'utf8'));
    await page.route(url => url.hostname === 'raw.githubusercontent.com' && url.pathname.endsWith('/queries/' + path),
      route => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ ...definition, createdAt }) }));
  }
  await page.goto(PROJECT_URL);
  await page
    .getByRole('tablist', { name: 'Project overview sections' })
    .locator('ion-segment-button')
    .filter({ hasText: /^\s*Queries/ })
    .click();
  const preview = page.locator('sneat-datatug-project-queries-preview');
  const rows = preview.locator('sneat-datatug-query-list-item h3');
  await expect(rows).not.toHaveCount(0);
  await expect(page.locator('.overview-tabs ion-badge')).toHaveCount(0);
  await expect(preview.locator('ion-card-title')).toHaveCount(0);
  await expect(preview).not.toContainText('Reusable requests');
  await expect(rows.nth(0)).toHaveText('Artists with albums');
  await expect(rows.nth(1)).toHaveText('Albums by title');
  await expect(preview).toContainText('Added Oct 31, 2026');
  await expect(preview.getByRole('button', { name: 'Newest first. Reverse sort order' })).toBeVisible();
  expect(await rows.count()).toBeGreaterThan(5);
  expect(await rows.count()).toBeLessThanOrEqual(100);
  await preview.getByRole('button', { name: 'Newest first. Reverse sort order' }).click();
  await expect(rows.first()).toHaveText('Tracks by title');
  await preview.locator('ion-segment-button[value="name"]').click();
  await expect(rows.first()).toHaveText('Actor Filmographies');
  await preview.getByRole('button', { name: 'A–Z. Reverse sort order' }).click();
  // Last title of the demo-browser pin (its dated currency-rate query, datatug-demo-project#77).
  await expect(rows.first()).toHaveText("USD amount in the customer's currency on a date");
  await expect(preview.locator('ion-segment-button ion-icon')).toHaveCount(2);
});

test('overview tabs restore their URL fragment and follow browser history', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${PROJECT_URL}?branch=main#tab=databases`);
  const tabs = page.getByRole('tablist', { name: 'Project overview sections' });
  await expect(tabs).toBeVisible(coldLoad);
  await expect(tabs).toHaveJSProperty('value', 'databases');
  await expect(page.locator('.overview-environments')).toBeHidden();
  await tabs.locator('ion-segment-button[value="entities"]').click();
  await expect(page).toHaveURL(/\?branch=main#tab=entities$/);
  await page.reload();
  await expect(tabs).toHaveJSProperty('value', 'entities', coldLoad);
  await tabs.locator('ion-segment-button[value="boards"]').click();
  await page.goBack();
  await expect(tabs).toHaveJSProperty('value', 'entities');
  await page.setViewportSize({ width: 390, height: 800 });
  await expect(page.locator('.overview-environments')).toBeVisible();
});

test('queries page keeps folder view in the fragment and requires a demo fork for a new query', async ({ page }) => {
  await page.goto(`${PROJECT_URL}/-/queries?branch=main#view=folders`);
  await expect(page.getByTestId('queries-by-folder')).toBeVisible(coldLoad);
  await expect(page.getByTestId('project-challenges')).toHaveCount(0);
  await page.locator('.queries-view ion-segment-button[value="all"]').click();
  await expect(page).toHaveURL(/\?branch=main$/);
  const queryPanel = page.getByTestId('overview-queries-panel');
  await expect(queryPanel.locator('ion-select')).toBeVisible();
  await expect(queryPanel.locator('ion-item-divider [aria-label="Query type"]')).toBeVisible();
  await page.locator('.queries-view ion-segment-button[value="folders"]').click();
  await expect(page).toHaveURL(/\?branch=main#view=folders$/);
  await page.reload();
  await expect(page.getByTestId('queries-by-folder')).toBeVisible(coldLoad);
  await page.getByTestId('queries-by-folder').getByText('albums', { exact: true }).click();
  await expect(page).toHaveURL(/folder=albums.*#view=folders$/);
  await page.getByRole('button', { name: 'New query', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'New query', exact: true })).toBeVisible();
  await expect(page.getByRole('link', {name: 'Fork on GitHub', exact: true})).toBeVisible();
  await page.getByRole('button', {name: 'Cancel', exact: true}).click();
  await expect(page).toHaveURL(/folder=albums.*#view=folders$/);
});

test('overview query Add requires a demo project copy', async ({ page }) => {
  await page.goto(`${PROJECT_URL}#tab=queries`);
  const panel = page.getByTestId('overview-queries-panel');
  await expect(panel).toBeVisible(coldLoad);
  await panel.getByRole('button', { name: '+ Add' }).click();
  await expect(page.getByRole('link', {name: 'Fork on GitHub', exact: true})).toBeVisible();
});
