import { DEMO_PROJECT_REF, projectUrl } from '@datatug/project-address';
import { expect, test } from './helpers/demodb-guard';

const project =
  '/project/github.com/datatug/datatug-demo-project/demo-project-1';
const cases = [
  ['queries', 'New query'],
  ['boards', '+ New board'],
  ['cards', 'New card'],
  ['environments', 'New environment'],
  ['meanings', 'New entity'],
  ['checks', 'New Check'],
  ['detective', 'New Case'],
  ['watch', 'New Watch'],
  ['work', 'New work'],
  ['sessions', 'New session'],
  ['servers', 'Add DB server'],
] as const;

for (const [screen, action] of cases) {
  test(`demo ${screen} exposes creation and requires a fork`, async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${project}/-/${screen}`);
    const button = page
      .locator('ion-header')
      .getByRole('button', { name: action, exact: true });
    await expect(button).toBeVisible({ timeout: 25_000 });
    // getByRole resolves Ionic's shadow-native pointer target, not only its host.
    const target = await button.boundingBox();
    if (!target)
      throw new Error('Creation action has no visible pointer target');
    expect(target.height).toBeGreaterThanOrEqual(44);
    expect(target.width).toBeGreaterThanOrEqual(44);
    await button.click();
    const dialog = page
      .locator('ion-modal')
      .filter({
        has: page.getByRole('link', { name: 'Fork on GitHub', exact: true }),
      });
    await expect(
      dialog.getByRole('link', { name: 'Fork on GitHub', exact: true }),
    ).toBeVisible();
    await expect(
      dialog.getByText('The demo project is read-only.', { exact: false }),
    ).toBeVisible();
    if (screen === 'work')
      await expect(
        dialog.getByText('Work items require a Space-owned cloud project.', {
          exact: false,
        }),
      ).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(`${project}/-/${screen}`);
    expect(errors).toEqual([]);
  });
}

test('queries have one primary creation control and a cancelable item management handoff', async ({
  page,
}) => {
  await page.goto(`${project}/-/queries`);
  await expect(
    page.getByRole('button', { name: 'New query', exact: true }),
  ).toHaveCount(1);
  await expect(
    page.getByRole('button', { name: '+ Add', exact: true }),
  ).toHaveCount(0);
  const remove = page.getByRole('button', { name: /^Manage query / }).first();
  await expect(remove).toBeVisible({ timeout: 25_000 });
  await remove.click();
  await expect(
    page
      .locator('ion-modal')
      .getByRole('heading', { name: 'Manage query', exact: true }),
  ).toBeVisible();
  await page
    .locator('ion-modal')
    .getByRole('button', { name: 'Cancel', exact: true })
    .click();
  await expect(remove).toBeEnabled();
});

test('creation actions and fork dialog fit a narrow screen', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${project}/-/cards`);
  const add = page
    .locator('ion-header')
    .getByRole('button', { name: 'New card', exact: true });
  await expect(add).toBeVisible({ timeout: 25_000 });
  await add.click();
  const copy = page
    .locator('ion-modal')
    .getByRole('link', { name: 'Fork on GitHub', exact: true });
  await expect(copy).toBeVisible();
  const box = await copy.boundingBox();
  if (!box) throw new Error('Fork action has no visible bounds');
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await expect
    .poll(() =>
      page.locator('ion-modal:visible').evaluate((element) => {
        const wrapper = element.shadowRoot?.querySelector('.modal-wrapper');
        return wrapper ? getComputedStyle(wrapper).opacity : 'missing';
      }),
    )
    .toBe('1');
  await page.screenshot({
    path: 'coverage/apps/datatug-app-e2e/mutation-fork-mobile.png',
  });
});

test('mobile query secondary actions keep the title readable and offer a cancelable cloud copy', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // Observe the metadata request already made by the real source resolver; do not
  // assume the live repository ID equals this lane's checkout-backed identity.
  const repositoryResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      response.request().method() === 'GET' &&
      url.origin === 'https://api.github.com' &&
      url.pathname === '/repos/datatug/datatug-demo-project'
    );
  });
  await page.setViewportSize({ width: 390, height: 844 });
  const id = 'reference/chinook-customers-per-million';
  const savedQueryUrl = `${projectUrl(DEMO_PROJECT_REF, ['query', id])}?id=${encodeURIComponent(id)}&editor=text`;
  await page.goto(savedQueryUrl);
  const query = page.locator('sneat-datatug-sql-editor:visible');
  const title = query.locator('.query-mobile-title [role="heading"]');
  await expect(title).toBeVisible({ timeout: 25_000 });
  await expect(title).not.toHaveText(/^(?:Query|Loading.*)?$/);
  const savedTitle = await title.innerText();
  const editor = query.getByTestId('query-body-text').locator('.cm-content');
  await expect(editor).toHaveCount(1);
  await expect(editor).not.toBeEmpty();
  const savedSQL = await editor.innerText();
  const notExecuted = query
    .getByTestId('author-results-empty')
    .getByText('Not executed', { exact: true });
  await expect(notExecuted).toBeVisible();
  // The complete accessible heading is intentionally clipped by Ionic's title host.
  const titleBounds = await query.locator('.query-mobile-title').boundingBox();
  if (!titleBounds) throw new Error('Saved query title has no visible bounds');
  expect(titleBounds.width).toBeGreaterThan(0);
  expect(titleBounds.x).toBeGreaterThanOrEqual(0);
  expect(titleBounds.x + titleBounds.width).toBeLessThanOrEqual(390);

  const menu = query.getByRole('button', {
    name: 'More project actions',
    exact: true,
  });
  await expect(menu).toBeVisible();
  await menu.click();
  const actions = page.locator('ion-popover:visible');
  const copy = actions.getByRole('button', {
    name: 'Make my own cloud copy',
    exact: true,
  });
  await expect(copy).toHaveCount(1);
  await expect(copy).toBeVisible();
  await expect(actions.getByText('Edit query', { exact: true })).toHaveCount(0);
  await expect(actions.getByText('Delete query', { exact: true })).toHaveCount(
    0,
  );
  await expect(
    actions.getByRole('link', { name: 'Fork on GitHub', exact: true }),
  ).toHaveCount(0);
  const copyBounds = await copy.boundingBox();
  if (!copyBounds) throw new Error('Cloud copy action has no visible bounds');
  expect(copyBounds.x).toBeGreaterThanOrEqual(0);
  expect(copyBounds.x + copyBounds.width).toBeLessThanOrEqual(390);
  await copy.click();
  await expect(page).toHaveURL(/\/new-project\?/);
  const destination = new URL(page.url());
  expect(destination.searchParams.get('store')).toBe('cloud');
  expect(destination.searchParams.get('returnUrl')).toBe(savedQueryUrl);
  const repository = await (await repositoryResponse).json();
  expect(Number.isSafeInteger(repository.id) && repository.id > 0).toBe(true);
  expect(repository.full_name).toBe('datatug/datatug-demo-project');
  expect(
    JSON.parse(destination.searchParams.get('source') ?? 'null'),
  ).toMatchObject({
    kind: 'github-project',
    repositoryID: repository.id,
    owner: 'datatug',
    name: 'datatug-demo-project',
    folder: 'demo-project-1',
    branch: 'main',
    commit: expect.stringMatching(/^[a-f0-9]{40}$/i),
    tree: expect.stringMatching(/^[a-f0-9]{40}$/i),
  });
  await expect(actions).toHaveCount(0);
  const form = page.locator('sneat-datatug-new-project-form:visible');
  await expect(page.getByTestId('project-copy-summary')).toContainText(
    'Destination: A private DataTug Cloud project in its own Space',
  );
  await form.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page).toHaveURL(savedQueryUrl);
  await expect(title).toHaveText(savedTitle);
  await expect.poll(() => editor.innerText()).toBe(savedSQL);
  await expect(menu).toBeEnabled();
  await expect(notExecuted).toBeVisible();
  expect(errors).toEqual([]);
});

test('environment navigation and Manage have separate comfortable mobile targets', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${project}/-/environments`);
  await expect(
    page
      .getByRole('note')
      .filter({ hasText: 'This demo project is read-only.' }),
  ).toBeVisible();
  const row = page.getByTestId('environment-list-item').first();
  await expect(row).toBeVisible({ timeout: 25_000 });
  const link = row.locator('a.environment-link');
  const manage = row.getByRole('button', { name: /^Manage environment / });
  await expect(link).toBeVisible();
  await expect(manage).toBeVisible();
  const bounds = await link.boundingBox();
  if (!bounds) throw new Error('Environment link has no visible bounds');
  expect(bounds.height).toBeGreaterThanOrEqual(44);
  const ends = await page
    .getByRole('button', { name: /^Manage environment / })
    .evaluateAll((buttons) =>
      buttons.map((button) => button.getBoundingClientRect().right),
    );
  expect(ends.length).toBe(5);
  expect(Math.max(...ends) - Math.min(...ends)).toBeLessThanOrEqual(1);
  await manage.click();
  const dialog = page.locator('ion-modal:visible');
  await expect(
    dialog.getByRole('link', { name: 'Fork on GitHub', exact: true }),
  ).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page).toHaveURL(`${project}/-/environments`);
});

test('saved demo Check has a comfortable Manage target and requires a Fork', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`${project}/-/checks`);
  const first = page
    .getByTestId('public-checks-list')
    .locator('ion-list ion-item')
    .first();
  await expect(first).toBeVisible({ timeout: 25_000 });
  await first.click();
  const manage = page
    .locator('sneat-public-demo-checks')
    .getByRole('button', { name: 'Manage Check', exact: true });
  await expect(manage).toBeVisible();
  const bounds = await manage.boundingBox();
  expect(bounds?.height).toBeGreaterThanOrEqual(44);
  expect(bounds?.width).toBeGreaterThanOrEqual(44);
  await manage.click();
  const modal = page.locator('ion-modal:visible');
  await expect(
    modal.getByRole('link', { name: 'Fork on GitHub', exact: true }),
  ).toBeVisible();
  await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(modal).toHaveCount(0);
  await expect(manage).toBeEnabled();
  expect(errors).toEqual([]);
});
