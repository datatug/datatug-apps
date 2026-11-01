import { waitForAngularRoot } from './helpers/app-readiness';
import type { Locator } from '@playwright/test';
import { expect, test } from './helpers/demodb-guard';

const projectPath = '/store/http-localhost:19881/project/search-demo';
const metadata = {
  id: 'search-demo',
  title: 'Search demo',
  access: 'public',
  boards: [
    { id: 'customers-board', title: 'Customers' },
    { id: 'orders-board', title: 'Orders' },
  ],
  entities: [],
  environments: [],
  tags: { Customers: 1 },
};
const documents = [
  {
    kind: 'tag',
    id: 'Customers',
    name: 'Customers',
    tags: ['Customers'],
    reference: { objectId: 'Customers' },
  },
  ...['Chinook', 'Northwind'].map((source) => ({
    kind: 'table',
    id: source + '/Customers',
    name: 'Customers',
    sourceName: source,
    tags: ['Customers'],
    reference: { dbModelId: source, schema: 'dbo', table: 'Customers' },
  })),
  {
    kind: 'dashboard',
    id: 'customers-board',
    name: 'Customers',
    tags: ['Customers'],
    reference: { objectId: 'customers-board' },
  },
];
/** Left edge, font size and weight of every result title in `scope`: query rows (shared row) and other kinds alike. */
async function titleMetrics(scope: Locator, selector: string) {
  return scope.locator(selector).evaluateAll((titles) =>
    titles.map((title) => {
      const style = getComputedStyle(title);
      return {
        left: Math.round(title.getBoundingClientRect().left),
        size: style.fontSize,
        weight: style.fontWeight,
      };
    }),
  );
}

/** Every kind's row title starts at the same x and uses the same type as the shared query row. */
async function expectAlignedTitles(scope: Locator, selector: string) {
  const metrics = await titleMetrics(scope, selector);
  expect(metrics.length).toBeGreaterThan(1);
  for (const metric of metrics) expect(metric).toEqual(metrics[0]);
}

test('Quick Search consent, grouped kind navigation, tags and deletion retry', async ({
  page,
}, testInfo) => {
  let enabled = false,
    uploads = 0,
    deletes = 0;
  const status = () => ({
    state: enabled ? 'ready' : 'disabled',
    canManage: true,
    eligible: true,
    audience: 'public',
    provider: 'Typesense',
    documentCount: enabled ? documents.length : 0,
    consentVersion: enabled ? 'project-quick-search/1' : undefined,
  });
  await page.route('http://localhost:19881/**', async (route) => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname;
    if (path === '/datatug/projects/lifecycle/catalog') {
      expect(request.method()).toBe('GET');
      expect([...url.searchParams.entries()].sort()).toEqual([['storage', 'local'], ['project', 'search-demo'], ['archived', 'true']].sort());
      return route.fulfill({ json: { revision: 'search-visibility-1', complete: false, archiveSupported: true, items: [] } });
    }
    if (path.endsWith('/projects/projects_summary'))
      return route.fulfill({ json: [metadata] });
    if (path.endsWith('/projects/project_summary'))
      return route.fulfill({ json: metadata });
    if (path.endsWith('/projects/project_full'))
      return route.fulfill({
        json: {
          ...metadata,
          dbModels: [
            {
              id: 'Chinook',
              schemas: [
                {
                  id: 'dbo',
                  tables: [
                    {
                      name: 'Customers',
                      Columns: [{ name: 'ID', dbType: 'int' }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      });
    if (
      [
        '/boards/all_boards',
        '/entities/all_entities',
        '/environments/all_environments',
      ].some((endpoint) => path.endsWith(endpoint))
    )
      return route.fulfill({ json: [] });
    if (path.endsWith('/queries/all_queries'))
      return route.fulfill({
        json: {
          id: '~',
          folders: [],
          items: [
            {
              id: 'top-customers',
              title: 'Top Customers',
              type: 'SQL',
              createdAt: '2026-01-05T10:00:00Z',
            },
          ],
        },
      });
    // A released agent that predates environment-state/1 answers its own agent-info (the app confirms an old agent
    // by its version, 0.107.0 or earlier, before it falls back to the read-only environment list).
    if (path.endsWith('/agent-info'))
      return route.fulfill({ json: { version: '0.100.0' } });
    // Like every released `datatug serve`, this agent has no
    // environment-state/1 route: Go's router answers it with a plain-text 404.
    if (path.endsWith('/environments/state'))
      return route.fulfill({
        status: 404,
        contentType: 'text/plain; charset=utf-8',
        body: '404 page not found\n',
      });
    return route.fulfill({ status: 404, json: { error: 'unsupported_fixture_endpoint' } });
  });
  await page.route('**/v0/datatug/project/quick-search/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/status')) return route.fulfill({ json: status() });
    if (path.endsWith('/enable')) {
      uploads++;
      const body = route.request().postDataJSON();
      expect(body.consent).toBe(true);
      expect(body.consentVersion).toBe('project-quick-search/1');
      expect(JSON.stringify(body)).not.toMatch(/dbType|SQL|password/);
      enabled = true;
      return route.fulfill({ json: status() });
    }
    if (path.endsWith('/search')) {
      const body = route.request().postDataJSON();
      if (typeof body.q !== 'string' || !body.q.trim() || body.q.length > 256)
        return route.fulfill({
          status: 400,
          json: { error: 'invalid_request' },
        });
      const items = body.tags?.length
        ? documents.filter((item) => item.tags.includes(body.tags[0]))
        : documents;
      return route.fulfill({
        json: { items, itemCount: items.length, tags: ['Customers'] },
      });
    }
    if (path.endsWith('/disable')) {
      enabled = false;
      deletes++;
      if (deletes === 1)
        return route.fulfill({
          status: 503,
          json: { error: 'provider unavailable' },
        });
      return route.fulfill({ json: status() });
    }
    return route.fulfill({ status: 404 });
  });
  await page.goto(projectPath + '/overview');
  await waitForAngularRoot(page);
  const overviewSearch = page.getByRole('combobox', {
    name: 'Quick Search',
    exact: true,
  });
  const overviewRows = page.locator(
    'sneat-datatug-project:not(.ion-page-hidden) sneat-datatug-list-card ion-card > ion-list > ion-item',
  );
  await expect(overviewRows).toHaveCount(2);
  const rowBorders = await overviewRows.evaluateAll((rows) =>
    rows.map((row) => {
      const native = row.shadowRoot?.querySelector('.item-native'),
        inner = row.shadowRoot?.querySelector('.item-inner');
      return (
        (native ? parseFloat(getComputedStyle(native).borderBottomWidth) : 0) +
        (inner ? parseFloat(getComputedStyle(inner).borderBottomWidth) : 0)
      );
    }),
  );
  expect(rowBorders[0]).toBeGreaterThan(0);
  expect(rowBorders[1]).toBe(0);
  await overviewSearch.fill('Customers');
  // Instant suggestions under the field; a saved query is the shared query row with its type badge.
  const suggestions = page.getByRole('listbox', {
    name: 'Quick Search suggestions',
  });
  await expect(suggestions).toBeVisible();
  await expect(overviewSearch).toHaveAttribute('aria-expanded', 'true');
  const querySuggestion = suggestions.getByRole('option', {
    name: /Top Customers, SQL query/,
  });
  await expect(querySuggestion).toBeVisible();
  await expect(
    suggestions.locator('sneat-datatug-query-list-item .query-type-badge'),
  ).toHaveText('SQL');
  await expect(querySuggestion.locator('mark')).toHaveText('Customers');
  await expect(querySuggestion).toHaveAccessibleDescription('Query');
  await expect(
    suggestions.getByRole('option', { name: /See all \d+ results/ }),
  ).toBeVisible();
  await expectAlignedTitles(
    suggestions,
    'sneat-datatug-query-list-item h3, .option:not(.see-all) .title',
  );
  await page.screenshot({
    path: testInfo.outputPath('quick-search-overview-input.png'),
    fullPage: true,
  });
  // At phone width the suggestions stay inside the page: no horizontal scroll.
  const desktopViewport = page.viewportSize();
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(querySuggestion).toBeVisible();
  await expectAlignedTitles(
    suggestions,
    'sneat-datatug-query-list-item h3, .option:not(.see-all) .title',
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath('quick-search-overview-input-mobile.png'),
  });
  if (desktopViewport) await page.setViewportSize(desktopViewport);
  await overviewSearch.press('Enter');
  await expect(page).toHaveURL(/quick-search\?q=Customers$/);
  await page.locator('sneat-datatug-quick-search').waitFor();
  const main = page.locator(
    'sneat-datatug-quick-search[data-search-view=search]:not(.ion-page-hidden)',
  );
  const schemaPage = page.locator(
    'sneat-datatug-quick-search[data-search-view=schema]:not(.ion-page-hidden)',
  );
  const tagPage = page.locator(
    'sneat-datatug-quick-search[data-search-view=tags]:not(.ion-page-hidden)',
  );
  // Quick Search answers at once from the metadata the app already reads: no index, consent or upload.
  const results = main.locator('ion-card.results-card');
  await expect(
    results.locator('ion-item-group > ion-item-divider h3'),
  ).toHaveText(['Queries', 'Boards', 'Tables', 'Tags']);
  // Results list the saved query with the same shared row and type badge as the suggestions.
  await expect(
    results.locator('sneat-datatug-query-list-item .query-type-badge'),
  ).toHaveText('SQL');
  await expect(
    main.getByText('no search index yet', { exact: false }),
  ).toHaveCount(0);
  const chinookTable = results.locator('ion-item', {
    hasText: 'Table · Chinook · dbo',
  });
  await expect(chinookTable).toBeVisible();
  await expectAlignedTitles(
    results,
    'sneat-datatug-query-list-item h3, ion-item-group > ion-item ion-label h3',
  );
  await expect(results.locator('mark').first()).toHaveText('Customers');
  expect(uploads).toBe(0);

  const settingsButton = main.getByRole('button', {
    name: 'Index settings',
    exact: true,
  });
  await settingsButton.click();
  const settings = main.locator('#quick-search-index-settings');
  await expect(settings).toBeVisible();
  // Development-only Angular debug API supplies the controlled HTTP fixture's
  // bearer token through the real auth bridge; no application test hook ships.
  await page.evaluate(() => {
    const debug = window as unknown as {
      ng: {
        getComponent(element: Element): {
          api: { api: { setApiAuthToken(token: string): void } };
        };
      };
    };
    debug.ng
      .getComponent(
        document.querySelector('sneat-datatug-quick-search') as Element,
      )
      .api.api.setApiAuthToken('quick-search-http-fixture');
  });
  await settings.getByRole('button', { name: 'Retry status' }).click();
  await settings
    .getByRole('button', { name: 'Preview selected metadata' })
    .click();
  await expect(
    settings.getByText('selected items.', { exact: false }),
  ).toBeVisible();
  await expect(
    settings.getByRole('button', { name: 'Enable and index', exact: true }),
  ).toBeDisabled();
  expect(uploads).toBe(0);
  await settings.locator('ion-checkbox').click();
  expect(uploads).toBe(0);
  await settings
    .getByRole('button', { name: 'Enable and index', exact: true })
    .click();
  await expect.poll(() => uploads).toBe(1);
  // The ready index adds the Northwind table; every result row is a real link.
  const northwind = results.getByRole('link', {
    name: /Customers Table · Northwind · dbo/,
  });
  await expect(northwind).toBeVisible();
  await expect(
    results.locator('ion-item', { hasText: 'Table · Northwind · dbo' }),
  ).toHaveAttribute(
    'href',
    /search-schema\/Northwind\?schema=dbo&table=Customers/,
  );
  await page.screenshot({
    path: testInfo.outputPath('quick-search-grouped-desktop.png'),
    fullPage: true,
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: testInfo.outputPath('quick-search-grouped-mobile.png'),
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  // Keyboard: focus a result row and open it with Enter.
  const chinookLink = results.getByRole('link', {
    name: /Customers Table · Chinook · dbo/,
  });
  await chinookLink.focus();
  await expect(chinookLink).toBeFocused();
  await chinookLink.press('Enter');
  await expect(page).toHaveURL(
    /search-schema\/Chinook\?schema=dbo&table=Customers/,
  );
  await expect(
    schemaPage.getByRole('heading', { name: 'Customers', exact: true }),
  ).toBeVisible();
  await expect(schemaPage).toHaveCount(1);
  await expect(schemaPage.locator('.results')).toContainText('ID');
  await schemaPage
    .getByRole('link', { name: 'Column@Chinook', exact: true })
    .click();
  await expect(page).toHaveURL(
    /search-schema\/Chinook\?schema=dbo&table=Customers&column=ID/,
  );
  await expect(schemaPage.locator('.results > li')).toHaveCount(1);
  await expect(schemaPage.locator('a.name')).toHaveText('ID');
  await page.goBack();
  await expect(schemaPage.locator('.results > li')).toHaveCount(2);

  await page.goBack();
  await expect(main).toHaveCount(1);
  await expect(page).toHaveURL(/quick-search\?q=Customers$/);
  await results.locator('ion-item', { hasText: 'Tag · ' }).click();
  await expect(page).toHaveURL(/\/tags\?name=Customers/);
  await expect(
    tagPage.getByText('Items explicitly tagged', { exact: false }),
  ).toBeVisible();
  // The board and tables carry the tag only in their full files, which the ready index holds.
  await expect(
    tagPage.locator('ion-item-group > ion-item-divider h3'),
  ).toHaveText(['Boards', 'Tables']);
  await page.goBack();
  await expect(page).toHaveURL(/quick-search\?q=Customers$/);
  if (!(await settings.isVisible())) await settingsButton.click();
  await settings
    .getByRole('button', { name: 'Disable and delete index', exact: true })
    .click();
  await settings
    .getByRole('button', { name: 'Confirm disable and delete', exact: true })
    .click();
  await expect(settings.getByRole('alert')).toContainText(
    'Index operation failed',
  );
  await settings
    .getByRole('button', { name: 'Confirm disable and delete', exact: true })
    .click();
  await expect(
    settings.getByText('Hosted index: not enabled', { exact: false }),
  ).toBeVisible();
  expect(deletes).toBe(2);
  // Search keeps working without the index.
  await expect(chinookTable).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath('quick-search-disabled-mobile.png'),
    fullPage: true,
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});
