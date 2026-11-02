import { expect, test } from './helpers/demodb-guard';

const project = '/project/github.com/datatug/datatug-demo-project/demo-project-1';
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
  test(`demo ${screen} exposes creation and requires a fork`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`${project}/-/${screen}`);
    const button = page.locator('ion-header').getByRole('button', {name: action, exact: true});
    await expect(button).toBeVisible({timeout: 25_000});
    // getByRole resolves Ionic's shadow-native pointer target, not only its host.
    const target = await button.boundingBox();
    if (!target) throw new Error('Creation action has no visible pointer target');
    expect(target.height).toBeGreaterThanOrEqual(44);
    expect(target.width).toBeGreaterThanOrEqual(44);
    await button.click();
    const dialog = page.locator('ion-modal').filter({has: page.getByRole('link', {name: 'Fork on GitHub', exact: true})});
    await expect(dialog.getByRole('link', {name: 'Fork on GitHub', exact: true})).toBeVisible();
    await expect(dialog.getByText('The demo project is read-only.', {exact: false})).toBeVisible();
    if (screen === 'work') await expect(dialog.getByText('Work items require a Space-owned cloud project.', {exact: false})).toBeVisible();
    await dialog.getByRole('button', {name: 'Cancel', exact: true}).click();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(`${project}/-/${screen}`);
    expect(errors).toEqual([]);
  });
}

test('queries have one primary creation control and a cancelable item management handoff', async ({page}) => {
  await page.goto(`${project}/-/queries`);
  await expect(page.getByRole('button', {name: 'New query', exact: true})).toHaveCount(1);
  await expect(page.getByRole('button', {name: '+ Add', exact: true})).toHaveCount(0);
  const remove = page.getByRole('button', {name: /^Manage query /}).first();
  await expect(remove).toBeVisible({timeout: 25_000});
  await remove.click();
  await expect(page.locator('ion-modal').getByRole('heading', {name: 'Manage query', exact: true})).toBeVisible();
  await page.locator('ion-modal').getByRole('button', {name: 'Cancel', exact: true}).click();
  await expect(remove).toBeEnabled();
});

test('creation actions and fork dialog fit a narrow screen', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await page.goto(`${project}/-/cards`);
  const add = page.locator('ion-header').getByRole('button', {name: 'New card', exact: true});
  await expect(add).toBeVisible({timeout: 25_000});
  await add.click();
  const copy = page.locator('ion-modal').getByRole('link', {name: 'Fork on GitHub', exact: true});
  await expect(copy).toBeVisible();
  const box = await copy.boundingBox();
  if (!box) throw new Error('Fork action has no visible bounds');
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  await expect.poll(() => page.locator('ion-modal:visible').evaluate(element => {
    const wrapper = element.shadowRoot?.querySelector('.modal-wrapper');
    return wrapper ? getComputedStyle(wrapper).opacity : 'missing';
  })).toBe('1');
  await page.screenshot({path: 'coverage/apps/datatug-app-e2e/mutation-fork-mobile.png'});
});


test('mobile query secondary actions keep the title readable and require a fork', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await page.goto(`${project}/-/query/reference%2Fchinook-customers-per-million?id=reference%2Fchinook-customers-per-million&editor=text&env=local`);
  const menu = page.getByRole('button', {name: 'More project actions', exact: true});
  await expect(menu).toBeVisible({timeout: 25_000});
  await menu.click();
  const actions = page.locator('ion-popover:visible');
  await expect(actions.getByText('Edit query', {exact: true})).toBeVisible();
  await actions.getByText('Delete query', {exact: true}).click();
  const dialog = page.locator('ion-modal:visible');
  await expect(dialog.getByRole('link', {name: 'Fork on GitHub', exact: true})).toBeVisible();
  await expect(actions).toHaveCount(0);
  await dialog.getByRole('button', {name: 'Cancel', exact: true}).click();
  await expect(menu).toBeEnabled();
});

test('environment navigation and Manage have separate comfortable mobile targets', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await page.goto(`${project}/-/environments`);
  await expect(page.getByRole('note').filter({hasText: 'This demo project is read-only.'})).toBeVisible();
  const row = page.getByTestId('environment-list-item').first();
  await expect(row).toBeVisible({timeout: 25_000});
  const link = row.locator('a.environment-link');
  const manage = row.getByRole('button', {name: /^Manage environment /});
  await expect(link).toBeVisible(); await expect(manage).toBeVisible();
  const bounds = await link.boundingBox();
  if (!bounds) throw new Error('Environment link has no visible bounds');
  expect(bounds.height).toBeGreaterThanOrEqual(44);
  const ends = await page.getByRole('button', {name: /^Manage environment /}).evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().right));
  expect(ends.length).toBe(5);
  expect(Math.max(...ends) - Math.min(...ends)).toBeLessThanOrEqual(1);
  await manage.click();
  const dialog = page.locator('ion-modal:visible');
  await expect(dialog.getByRole('link', {name: 'Fork on GitHub', exact: true})).toBeVisible();
  await dialog.getByRole('button', {name: 'Cancel', exact: true}).click();
  await expect(page).toHaveURL(`${project}/-/environments`);
});

test('saved demo Check has a comfortable Manage target and requires a Fork', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${project}/-/checks`);
  const first = page.getByTestId('public-checks-list').locator('ion-list ion-item').first();
  await expect(first).toBeVisible({timeout: 25_000});
  await first.click();
  const manage = page.locator('sneat-public-demo-checks').getByRole('button', {name: 'Manage Check', exact: true});
  await expect(manage).toBeVisible();
  const bounds = await manage.boundingBox();
  expect(bounds?.height).toBeGreaterThanOrEqual(44);
  expect(bounds?.width).toBeGreaterThanOrEqual(44);
  await manage.click();
  const modal = page.locator('ion-modal:visible');
  await expect(modal.getByRole('link', {name: 'Fork on GitHub', exact: true})).toBeVisible();
  await modal.getByRole('button', {name: 'Cancel', exact: true}).click();
  await expect(modal).toHaveCount(0);
  await expect(manage).toBeEnabled();
  expect(errors).toEqual([]);
});
