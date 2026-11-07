import {expect, test} from './fixtures/agent-server';
import {activePage} from './helpers/active-page';

// Real native-agent writes into a worker-owned Git repository. No mutation or
// lifecycle response is intercepted; unknown retained usage must stay disabled.
for (const width of [390, 1440]) {
  test(`create and reload an empty nested query folder at ${width}px`, async ({page, mutationAgentServer}, testInfo) => {
    await page.setViewportSize({width, height: 1000});
    await page.goto(`/store/${mutationAgentServer.storeId}/project/datatug-demo-project/queries#view=folders`);
    const create = async (name: string) => {
      const button = activePage(page).getByRole('button', {name: 'New folder', exact: true});
      await expect(button).toBeEnabled();
      const box = await button.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44);
      await button.click();
      const form = activePage(page).getByTestId('new-folder-form');
      await expect(form).toBeVisible();
      await form.locator('ion-input[label="Folder name"] input:not(.cloned-input)').fill(name);
      const response = page.waitForResponse(response => response.request().method() === 'PUT' && new URL(response.url()).pathname.endsWith('/queries/create_folder'));
      await form.getByRole('button', {name: 'Create folder', exact: true}).click();
      expect((await response).status()).toBe(201);
      await expect(page).toHaveURL(new RegExp(`folder=.*${name}`));
      await expect(activePage(page).getByRole('button', {name: 'Manage folder', exact: true})).toBeEnabled();
    };
    await create(`acceptance-${width}`);
    await create('monthly');
    await page.reload();
    const manage = activePage(page).getByRole('button', {name: 'Manage folder', exact: true});
    await expect(manage).toBeEnabled();
    await expect(activePage(page).locator('[aria-current="page"]')).toHaveText('monthly');
    const presented = page.evaluate(() => new Promise<void>(resolve => document.addEventListener('ionModalDidPresent', () => resolve(), {once: true})));
    await manage.click();
    await presented;
    const modal = page.locator('ion-modal');
    await expect(modal.locator('ion-title')).toHaveText('Manage query folder');
    await expect(modal.getByRole('button', {name: 'Archive', exact: true})).toBeDisabled();
    await expect(modal.getByRole('button', {name: 'Delete', exact: true})).toBeDisabled();
    await expect(modal.getByRole('alert')).toContainText('Project usage could not be verified.');
    await page.screenshot({path: testInfo.outputPath(`query-folder-usage-${width}.png`), fullPage: true});
    await modal.getByRole('button', {name: 'Close', exact: true}).click();
    await expect(modal).toBeHidden();
    await expect(activePage(page).getByRole('button', {name: 'New folder', exact: true})).toBeEnabled();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);
    await page.screenshot({path: testInfo.outputPath(`query-folder-${width}.png`), fullPage: true});
    await activePage(page).getByRole('button', {name: 'Open parent folder', exact: true}).click();
    await expect(activePage(page).locator('[aria-current="page"]')).toHaveText(`acceptance-${width}`);
    await activePage(page).getByRole('button', {name: 'Queries', exact: true}).press('Enter');
    await expect(activePage(page).getByRole('button', {name: 'Manage folder', exact: true})).toHaveCount(0);
  });
}
