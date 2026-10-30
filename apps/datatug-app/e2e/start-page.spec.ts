import { expect, test } from './helpers/demodb-guard';
import type { Page } from '@playwright/test';

// The start page has an address of its own, `/home`. A full page load of `/`
// on datatug.app is answered by the DataTug.app landing page, not by this app,
// so the start page cannot live at `/` (hub `product-profiles`; the approved
// design is `spec/ideas/datatug-domain-roles.md` in datatug/websites). Each
// product profile declares where `/` goes (`homePath`): `home` for datatug,
// `incidents` for incidentius. The dev server answers every path with the app,
// as datatug.app does for every path the landing does not take.
//
// The incidentius profile is selected with `?profile=incidentius`, which is
// honoured only on a local-development hostname (resolve-product-profile.ts).

const startPageHeading = (page: Page) =>
  page.getByTestId('home-hero').getByRole('heading', { level: 1 });

// The first assertion after a cold load (goto/reload in a fresh context) waits for the dev-mode app to boot and
// lazy-load the start page: 3-5.6 s on CI's 2-vCPU runner with two workers, so the 5 s default flaked
// (runs 40243505300, 40243461442: the hero rendered right after the timeout). Later assertions keep the default.
const coldLoad = { timeout: 20_000 };

test('/home opens the start page directly', async ({ page }) => {
  await page.goto('/home');

  await expect(page).toHaveURL('/home');
  await expect(startPageHeading(page)).toBeVisible(coldLoad);
  await expect(page.locator('sneat-datatug-home')).toBeVisible();
});

test('/ ends on /home under the datatug profile', async ({ page }) => {
  await page.goto('/');

  await expect(page).toHaveURL('/home', coldLoad);
  await expect(startPageHeading(page)).toBeVisible(coldLoad);
});

test('a reload on /home stays on /home and shows the start page', async ({
  page,
}) => {
  await page.goto('/home');
  await expect(startPageHeading(page)).toBeVisible(coldLoad);

  await page.reload();

  await expect(page).toHaveURL('/home');
  await expect(startPageHeading(page)).toBeVisible(coldLoad);
});

test('/ does not carry its query string or fragment to /home', async ({
  page,
}) => {
  await page.goto('/?ref=e2e#frag');

  await expect(page).toHaveURL('/home', coldLoad);
  await expect(startPageHeading(page)).toBeVisible(coldLoad);
});

test('in-app navigation to / ends on /home', async ({ page }) => {
  await page.goto('/login');
  await expect(page.getByText('Login @ DataTug.app')).toBeVisible(coldLoad);

  await page.locator('sneat-login ion-header ion-back-button').click();

  await expect(page).toHaveURL('/home');
  await expect(startPageHeading(page)).toBeVisible(coldLoad);
});

test('under the incidentius profile / still ends on /incidents', async ({
  page,
}) => {
  await page.goto('/?profile=incidentius');

  await expect(page).toHaveURL('/incidents', coldLoad);
  await expect(
    page.getByText('Follow the evidence.', { exact: false }),
  ).toBeVisible(coldLoad);
  await expect(startPageHeading(page)).toHaveCount(0);
});

test('under the incidentius profile /home goes to /incidents and never shows the DataTug start page', async ({
  page,
}) => {
  await page.goto('/home?profile=incidentius');

  await expect(page).toHaveURL('/incidents', coldLoad);
  await expect(
    page.getByText('Follow the evidence.', { exact: false }),
  ).toBeVisible(coldLoad);
  await expect(startPageHeading(page)).toHaveCount(0);
  await expect(page.locator('sneat-datatug-home')).toHaveCount(0);
});
