import { expect, test } from './helpers/demodb-guard';

const project =
  '/project/github.com/datatug/datatug-demo-project/demo-project-1';

for (const width of [390, 1440]) {
  test(`archive navigation, unavailable state and Fork fit ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${project}/-/archived`);
    const content = page.locator('sneat-datatug-archived-items-page');
    const title = content.locator('ion-header ion-title');
    await expect(title).toHaveText('Project items');
    await expect(title).toBeVisible();
    await expect(
      content.locator('ion-card ion-item-divider ion-label').filter({
        hasText: /^Project items$/,
      }),
    ).toBeVisible();
    await expect(
      content.getByText('Archived items are unavailable', { exact: false }),
    ).toBeVisible();
    await expect(
      content.getByRole('button', { name: 'Retry', exact: true }),
    ).toBeEnabled();
    const cards = content.locator('ion-card');
    expect(await cards.count()).toBe(2);
    for (const card of await cards.all()) {
      const box = await card.boundingBox();
      if (!box) throw new Error('Archive card has no bounds');
      expect(box.x).toBeGreaterThanOrEqual(12);
      expect(box.x + box.width).toBeLessThanOrEqual(width - 12);
      expect(await card.locator('ion-card').count()).toBe(0);
    }
    await content
      .getByRole('button', { name: 'Fork project', exact: true })
      .click();
    const modal = page.locator('ion-modal:visible');
    await expect(
      modal.getByRole('link', { name: 'Fork on GitHub', exact: true }),
    ).toBeVisible();
    await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(modal).toHaveCount(0);
    await expect(page).toHaveURL(`${project}/-/archived`);
    await page.screenshot({
      path: `coverage/apps/datatug-app-e2e/archive-${width}.png`,
    });
    expect(errors).toEqual([]);
  });
}

test('project menu connects overview to Archived items', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${project}/-/overview`);
  const menu = page.locator('sneat-datatug-project-menu-top');
  await menu.getByText('Archived items', { exact: true }).click();
  await expect(page).toHaveURL(`${project}/-/archived`);
  const title = page.locator(
    'sneat-datatug-archived-items-page ion-header ion-title',
  );
  await expect(title).toHaveText('Project items');
  await expect(title).toBeVisible();
});

// UI contract fixture only. This does not assert a production provider has
// complete reference inventory or supports lifecycle writes.
test('archived list reviews and restores a single item, then refreshes', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const object = { kind: 'query', id: 'customers' };
  let archived = true;
  const writes: unknown[] = [];
  await page.route('http://localhost:8879/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    let json: unknown = {};
    if (path.endsWith('/projects_summary'))
      json = [{ id: 'archive-fixture', title: 'Archive fixture' }];
    else if (path.endsWith('/all_entities')) json = [];
    else if (path.endsWith('/all_queries'))
      json = { id: '~', items: [], folders: [] };
    else if (path.endsWith('/environments/state')) {
      await route.fulfill({ status: 426, json: {} });
      return;
    } else if (path.endsWith('/agent-info')) json = { version: '0.140.0' };
    else if (
      path.endsWith('/project_summary') ||
      path.endsWith('/project_full')
    )
      json = {
        id: 'archive-fixture',
        title: 'Archive fixture',
        access: 'private',
        environments: [],
        entities: [],
      };
    else if (path.endsWith('/projects/lifecycle/catalog'))
      json = {
        revision: archived ? 'r1' : 'r2',
        complete: true,
        items: archived
          ? [{ ref: object, title: 'Customers', archived: true }]
          : [],
      };
    else if (path.endsWith('/projects/lifecycle/review'))
      json = {
        revision: 'r1',
        complete: true,
        target: { ref: object, title: 'Customers', archived: true },
        incoming: [],
        canArchive: false,
        canDelete: false,
        canRestore: true,
      };
    else if (path.endsWith('/projects/lifecycle/change')) {
      const body = route.request().postDataJSON();
      writes.push(body);
      expect(body.change).toEqual({ object, action: 'restore' });
      expect(body.expectedRevision).toBe('r1');
      archived = false;
      json = {
        operationId: body.operationId,
        revision: 'r2',
        change: body.change,
      };
    }
    await route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*' },
      json,
    });
  });
  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(
    '/store/http-localhost:8879/project/archive-fixture/archived',
  );
  const content = page.locator('sneat-datatug-archived-items-page');
  const manage = content.getByRole('button', {
    name: 'Manage query: Customers',
    exact: true,
  });
  await expect(manage).toBeVisible();
  const bounds = await manage.boundingBox();
  expect(bounds?.height).toBeGreaterThanOrEqual(44);
  await content
    .getByRole('searchbox', { name: 'Filter project items' })
    .fill('missing');
  await expect(
    content.getByText('No archived items match your filter.'),
  ).toBeVisible();
  await content
    .getByRole('searchbox', { name: 'Filter project items' })
    .fill('Customers');
  await manage.click();
  const modal = page.locator('ion-modal:visible');
  await modal.getByRole('button', { name: 'Restore', exact: true }).click();
  await modal
    .getByRole('button', { name: 'Confirm restore', exact: true })
    .click();
  await expect(modal).toHaveCount(0);
  await expect(
    content.getByText('No archived items are visible in this project.'),
  ).toBeVisible();
  expect(writes).toHaveLength(1);
  expect(errors).toEqual([]);
});
