import { waitForAngularRoot } from './helpers/app-readiness';
import { expect, test } from './helpers/demodb-guard';

// Hub `product-profiles` (spec/features/product-profiles/README.md) and
// `incidents` (spec/features/incidents/README.md) — plan Task 9 scaffold
// slice. Production selects Incidentius on `app.incidentius.com`; this local
// dev-server exercise uses `?profile=incidentius`, which is deliberately inert
// outside local development. Screenshots go to Playwright's per-test output
// directory for review.

test('?profile=incidentius lands on the incident list with the "Houston" entry point (AC:incidentius-profile-home)', async ({
  page,
}, testInfo) => {
  await page.goto('/?profile=incidentius');
  await waitForAngularRoot(page);

  // profile-home-redirect.guard.ts sends the empty root route to the
  // profile's own homePath — no query string carries over because
  // PRODUCT_PROFILE is already resolved (from the initial location.search)
  // before that navigation happens.
  await expect(page).toHaveURL('/incidents');

  await expect(
    page.getByRole('link', { name: 'Incidentius home' }),
  ).toBeVisible();
  // Hub REQ:brand-and-domain-honesty: once the approved app hostname ships,
  // the live profile must not retain the old planned marker.
  await expect(page.getByText('Planned', { exact: true })).toHaveCount(0);

  await expect(
    page.getByText('Follow the evidence.', { exact: false }),
  ).toBeVisible();

  await page.screenshot({
    path: testInfo.outputPath('incidentius-home.png'),
    fullPage: true,
  });
});

// AC:incidents-always-in-datatug-menu, re-homed (UX brief §13, 2026-10-14):
// the awkward standalone sidebar card (colored icon below auth) became a
// standard project-navigation row inside an open project. "Always" now means
// "always in every project menu" for the datatug profile.
test('the datatug profile shows an Incidents row in project navigation, linking to the incident list (AC:incidents-always-in-datatug-menu)', async ({
  page,
}, testInfo) => {
  await page.goto(
    '/store/github.com/project/datatug-demo-project@datatug@demo-project-1/overview',
  );
  await waitForAngularRoot(page);

  await expect(
    page.getByRole('link', { name: 'DataTug.app home' }),
  ).toBeVisible();
  const incidentsItem = page.getByTestId('incidents-project-menu-item');
  await expect(incidentsItem).toBeVisible({ timeout: 30_000 });
  await expect(incidentsItem).toContainText('Incidents');
  // Standard project-menu icon style: same outline icon, no special color.
  await expect(incidentsItem.locator('ion-icon')).toHaveAttribute(
    'name',
    'warning-outline',
  );
  await expect(incidentsItem.locator('ion-icon')).not.toHaveAttribute(
    'color',
    /.*/,
  );

  await page.screenshot({
    path: testInfo.outputPath('project-menu-incidents-item.png'),
    fullPage: true,
  });

  await incidentsItem.click();
  await expect(page).toHaveURL(/\/incidents/);
});

test('build info is visible under the datatug profile (hub REQ:brand-and-domain-honesty)', async ({
  page,
}) => {
  await page.goto('/');
  await waitForAngularRoot(page);
  await expect(page.locator('sneat-app-version')).toBeVisible();
});

test('build info is visible under the incidentius profile too — same shared component, no per-profile implementation', async ({
  page,
}) => {
  await page.goto('/?profile=incidentius');
  await waitForAngularRoot(page);
  await expect(page).toHaveURL('/incidents');
  await expect(page.locator('sneat-app-version')).toBeVisible();
});

test('a cold incident detail deep link stays on the same route family under both profiles', async ({
  page,
}) => {
  const detail =
    '/incidents/datatug-demo-project/INC-1?agent=demo&storeId=datatug-demo-project&project=datatug-demo-project&environment=local';
  const record = `${detail.replace('/INC-1?', '/INC-1/record?')}`;

  await page.goto(`${detail}&profile=incidentius`);
  await waitForAngularRoot(page);
  await expect(page).toHaveURL(/\/incidents\/datatug-demo-project\/INC-1/);
  await expect(page).not.toHaveURL(/\/incidents$/);

  await page.goto(`${record}&profile=incidentius`);
  await waitForAngularRoot(page);
  await expect(page).toHaveURL(
    /\/incidents\/datatug-demo-project\/INC-1\/record/,
  );

  await page.goto(detail);
  await waitForAngularRoot(page);
  await expect(page).toHaveURL(/\/incidents\/datatug-demo-project\/INC-1/);
  await page.goto(record);
  await waitForAngularRoot(page);
  await expect(page).toHaveURL(
    /\/incidents\/datatug-demo-project\/INC-1\/record/,
  );
});
