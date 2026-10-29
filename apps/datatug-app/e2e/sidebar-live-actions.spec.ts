import { expect, test } from './helpers/demodb-guard';

const project =
  '/project/github.com/datatug/datatug-demo-project/demo-project-1';

test('project sidebar offers active queries and a working saved-query path at wide and narrow widths', async ({
  page,
}) => {
  for (const width of [1440, 900, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(project);
    await expect(page.locator('sneat-datatug-root')).toHaveAttribute(
      'ng-version',
      /^\d/,
    );
    const projectPage = page.locator(
      'sneat-datatug-project:not(.ion-page-hidden)',
    );
    // Document load precedes Angular bootstrap and the lazy route host becoming attached.
    await expect(projectPage).toBeAttached();
    await expect(
      projectPage.getByRole('heading', {
        name: 'DataTug Demo Project',
        exact: true,
      }),
    ).toBeVisible();
    const menu = page.locator('sneat-datatug-project-menu');
    if (width < 992) {
      // The shell menu yields to this page's adopted toolbar after navigation.
      // Target its accessible control instead of retaining the outgoing shell.
      await projectPage
        .getByRole('button', { name: 'Open navigation menu', exact: true })
        .click();
    }
    await expect(menu).toBeVisible();
    await expect(
      menu.locator('ion-segment-button[value="boards"]'),
    ).toHaveCount(0);
    await menu.locator('ion-segment-button[value="queries"]').click();
    await expect(menu.getByText('Active queries')).toBeVisible();
    await expect(
      menu.getByText('No queries open in this session'),
    ).toBeVisible();
    await expect(menu.getByText('Not implemented yet')).toHaveCount(0);
    await expect(menu.getByText('Bookmarked')).toHaveCount(0);
    await expect(menu.getByText('New query')).toBeVisible();
    await menu.getByText('Browse saved queries').click();
    await expect
      .poll(() => new URL(page.url()).pathname)
      .toBe(`${project}/-/queries`);
  }
});
