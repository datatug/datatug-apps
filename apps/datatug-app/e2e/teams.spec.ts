import { expect, test } from './helpers/demodb-guard';
import { SIGN_IN_BUTTON } from './helpers/sign-in-button';

test('organizes a project into two business teams without changing project identity or access (mock API contract)', async ({
  page,
}) => {
  const email = `teams-${crypto.randomUUID()}@example.test`;
  const password = 'local-teams-fixture-password';
  const signup = await page.request.post(
    'http://127.0.0.1:18288/identitytoolkit.googleapis.com/v1/accounts:signUp?key=e2e',
    { data: { email, password, returnSecureToken: true } },
  );
  expect(signup.ok()).toBe(true);
  const { localId: actor } = await signup.json();
  const documents =
    'http://127.0.0.1:18289/v1/projects/demo-local-sneat-app/databases/(default)/documents';
  const str = (value: string) => ({ stringValue: value });
  const arr = (values: string[]) => ({
    arrayValue: { values: values.map(str) },
  });
  const spaces = Object.fromEntries(
    [
      ['team_a', 'Analytics', 'team'],
      ['team_b', 'Company', 'company'],
      ['family', 'Household', 'family'],
    ].map(([id, title, type]) => [
      id,
      {
        mapValue: {
          fields: {
            title: str(title),
            type: str(type),
            roles: arr(['owner']),
            userContactID: str(actor),
          },
        },
      },
    ]),
  );
  const seeded = await page.request.patch(`${documents}/users/${actor}`, {
    data: {
      fields: {
        title: str('Teams fixture'),
        email: str(email),
        emailIsVerified: { booleanValue: true },
        spaces: { mapValue: { fields: spaces } },
        spaceIDs: arr(Object.keys(spaces)),
      },
    },
  });
  expect(seeded.ok()).toBe(true);
  // A genuinely non-native project reference: a personal Firestore project (no Space) still supports the legacy
  // organizational teams backend, while native team access is reserved for Space-backed Firestore projects.
  const ref = {
    storeId: 'firestore',
    projectId: 'project_one',
  };
  const base = `/store/${ref.storeId}/project/${ref.projectId}`;
  const linked = new Set<string>();
  const writes: { teamID: string; linked: boolean }[] = [];
  let denyNext = true;
  await page.route('http://127.0.0.1:8090/v0/**', (route) =>
    route.fulfill({ json: {} }),
  );
  await page.route('http://127.0.0.1:18290/v0/**', async (route) => {
    const request = route.request();
    const endpoint = new URL(request.url()).pathname.split('/').pop();
    const body = request.method() === 'POST' ? request.postDataJSON() : {};
    if (
      ['project_teams', 'team_projects', 'set_project_team'].includes(
        endpoint || '',
      )
    ) {
      expect(request.headers()['authorization']).toMatch(/^Bearer /);
      expect(body.expectedActor).toBe(actor);
    }
    if (endpoint === 'project_teams') {
      expect(body.projectRef).toEqual(ref);
      return route.fulfill({
        json: { teamIDs: [...linked], manageableTeamIDs: ['team_a', 'team_b'] },
      });
    }
    if (endpoint === 'team_projects')
      return route.fulfill({
        json: {
          projects: linked.has(body.teamID)
            ? [{ ref, title: 'Shared project' }]
            : [],
        },
      });
    if (endpoint === 'set_project_team') {
      expect(body.projectRef).toEqual(ref);
      expect(Object.keys(body).sort()).toEqual([
        'expectedActor',
        'linked',
        'projectRef',
        'teamID',
      ]);
      if (denyNext) {
        denyNext = false;
        return route.fulfill({
          status: 403,
          json: { error: { code: 'forbidden' } },
        });
      }
      if (body.linked) linked.add(body.teamID);
      else linked.delete(body.teamID);
      writes.push({ teamID: body.teamID, linked: body.linked });
      return route.fulfill({
        json: { teamID: body.teamID, linked: body.linked },
      });
    }
    return route.fulfill({ json: {} });
  });
  await page.goto('/teams');
  await expect(page.getByTestId('teams-main-menu-item')).toBeVisible();
  await expect(
    page.getByText('Sign in to see your teams and their projects.'),
  ).toBeVisible();
  await page.goto('/checkout/sign-in?plan=pro&period=monthly&checkout=test');
  await page.locator('ion-segment-button[value="in"]').click();
  await page.locator('ion-input[name="email"] input').fill(email);
  await page
    .locator('ion-input[type="password"] input:not(.cloned-input)')
    .fill(password);
  await page.getByRole('button', { name: SIGN_IN_BUTTON }).click();
  await expect(
    page.getByText(`Signed in as ${email}`, { exact: true }),
  ).toBeVisible();
  await page.goto('/teams');
  const teamsPage = page.locator('sneat-datatug-teams-page');
  await expect(teamsPage.getByText('Analytics', { exact: true })).toBeVisible();
  await expect(teamsPage.getByText('Company', { exact: true })).toBeVisible();
  await expect(teamsPage.getByText('Household', { exact: true })).toHaveCount(
    0,
  );
  await page.goto(`${base}/settings`);
  const projectPage = page.locator('sneat-datatug-project-settings-page');
  await expect(
    projectPage.getByText(
      'Organizing a project here does not change who can access it.',
    ),
  ).toBeVisible();
  await expect(projectPage.getByText('Analytics', { exact: true })).toHaveCount(
    0,
  );
  await expect(projectPage.getByText('Company', { exact: true })).toHaveCount(
    0,
  );
  await projectPage
    .getByRole('button', { name: 'Add team', exact: true })
    .click();
  await projectPage
    .getByRole('button', { name: 'Add Analytics', exact: true })
    .click();
  await expect(projectPage.getByRole('alert')).toContainText(
    'could not be saved',
  );
  await expect(
    projectPage.getByRole('button', { name: 'Add Analytics', exact: true }),
  ).toBeVisible();
  await projectPage
    .getByRole('button', { name: 'Add Analytics', exact: true })
    .click();
  await projectPage
    .getByRole('button', { name: 'Add team', exact: true })
    .click();
  await projectPage
    .getByRole('button', { name: 'Add Company', exact: true })
    .click();
  await expect(
    projectPage.getByRole('button', {
      name: 'Remove from Analytics',
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    projectPage.getByRole('button', {
      name: 'Remove from Company',
      exact: true,
    }),
  ).toBeVisible();
  await page.reload();
  await projectPage
    .getByRole('button', { name: 'Remove from Analytics', exact: true })
    .click();
  await expect(
    projectPage.getByRole('button', {
      name: 'Remove from Company',
      exact: true,
    }),
  ).toBeVisible();
  expect([...linked]).toEqual(['team_b']);
  await projectPage.getByRole('link', { name: 'Company', exact: true }).click();
  await expect(page).toHaveURL('/team/team_b');
  await page
    .locator('sneat-datatug-team-page')
    .getByText('Shared project', { exact: true })
    .click();
  await expect(page).toHaveURL(base);
  expect(writes).toEqual([
    { teamID: 'team_a', linked: true },
    { teamID: 'team_b', linked: true },
    { teamID: 'team_a', linked: false },
  ]);
  await page.goto('/teams');
  await page.locator('ion-button[title="Sign-out"]').click();
  await expect(
    teamsPage.getByText('Sign in to see your teams and their projects.'),
  ).toBeVisible();
  await expect(teamsPage.getByText('Analytics', { exact: true })).toHaveCount(
    0,
  );
});
