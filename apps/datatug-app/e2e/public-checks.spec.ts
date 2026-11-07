import { expect, test } from './helpers/demodb-guard';
import { installPinnedChinookSqlite } from './helpers/pinned-chinook-sqlite';
import { activePage } from './journey/helpers/active-page';

const project =
  '/project/github.com/datatug/datatug-demo-project/demo-project-1';
const fake = process.env['DATATUG_E2E_GITHUB_FAKE'];

test.beforeEach(async ({ context }) => {
  if (fake) {
    await installPinnedChinookSqlite(context, fake);
  }
});

test('unsigned public Checks browse inspect run pass and intentional fail', async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(project);
  await page
    .locator('sneat-datatug-project-menu-top ion-item', { hasText: 'Checks' })
    .click();
  let view = activePage(page).locator('sneat-public-demo-checks');
  await expect(
    view.getByTestId('public-checks-list').getByTestId('list-card-count'),
  ).toHaveText('4');
  await view.getByText('Chinook customer coverage', { exact: true }).click();
  view = page.locator('sneat-public-demo-checks').filter({
    has: page.locator('[data-public-check=chinook-customer-coverage]'),
  });
  await expect(
    view.getByRole('heading', {
      name: 'Chinook customer coverage',
      exact: true,
    }),
  ).toBeVisible();
  await expect(view).toHaveCount(1);
  await expect(view).toContainText('expected-customers: row-count 59');
  await view.getByRole('button', { name: 'Run Check', exact: true }).click();
  await expect(view.getByTestId('public-check-result')).toContainText(
    'Browser run result · pass',
    { timeout: 30_000 },
  );
  await view.getByRole('button', { name: 'Show all passing details' }).click();
  await expect(view.getByTestId('public-check-result')).toContainText(
    'Expected 59 rows; observed 59.',
  );
  await page.screenshot({
    path: testInfo.outputPath('public-checks-pass-desktop.png'),
    fullPage: true,
  });
  const checkURL = page.url();
  const queryID = 'demodb/chinook-customer-inventory';
  const queryLink = view.getByRole('link', { name: queryID, exact: true });
  const href = await queryLink.getAttribute('href');
  if (!href) throw new Error('The saved Check query reference has no target.');
  const queryURL = new URL(href, page.url());
  expect(queryURL.pathname).toBe(
    `${project}/-/query/${encodeURIComponent(queryID)}`,
  );
  expect(queryURL.searchParams.get('id')).toBe(queryID);
  expect(queryURL.pathname).not.toContain('%252F');
  await queryLink.click();
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === queryURL.pathname &&
      url.searchParams.get('id') === queryID,
  );
  await expect(
    activePage(page).getByRole('heading', {
      name: 'Chinook Customer Inventory',
      exact: true,
    }),
  ).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === queryURL.pathname &&
      url.searchParams.get('id') === queryID,
  );
  await expect(
    activePage(page).getByRole('heading', {
      name: 'Chinook Customer Inventory',
      exact: true,
    }),
  ).toBeVisible();
  await page.goto(checkURL);
  await expect(
    view.getByRole('heading', {
      name: 'Chinook customer coverage',
      exact: true,
    }),
  ).toBeVisible();
  await view.getByRole('link', { name: 'All Checks', exact: true }).click();
  view = activePage(page)
    .locator('sneat-public-demo-checks')
    .filter({ has: page.getByTestId('public-checks-list') });
  await view
    .getByText('Chinook customer coverage — intentional failure', {
      exact: true,
    })
    .click();
  view = page.locator('sneat-public-demo-checks').filter({
    has: page.locator('[data-public-check=chinook-customer-coverage-failure]'),
  });
  await expect(view).toHaveCount(1);
  await view.getByRole('button', { name: 'Run Check', exact: true }).click();
  await expect(view.getByTestId('public-check-result')).toContainText(
    'Browser run result · fail',
    { timeout: 30_000 },
  );
  await expect(view.getByTestId('public-check-result')).toContainText(
    'Expected 60 rows; observed 59.',
  );
  for (const width of [900, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(
      view.getByRole('button', { name: 'Run Check', exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath(`public-checks-fail-${width}.png`),
      fullPage: true,
    });
  }
  expect(errors).toEqual([]);
});
