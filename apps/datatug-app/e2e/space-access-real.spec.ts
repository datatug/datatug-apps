import { readFileSync } from 'node:fs';
import type { Page, Request } from '@playwright/test';
import { expect, test } from './helpers/demodb-guard';
import { SIGN_IN_BUTTON } from './helpers/sign-in-button';

/** Native server-generated fixture; the browser never asserts its own bindings, funding or grant revisions. */
interface AccessFixture {
  contract: 'datatug-space-access-browser-fixture/1';
  owner: { uid: string; email: string; password: string };
  member: { uid: string; email: string; password: string };
  projectRef: { storeId: 'firestore'; spaceID: string; projectId: string };
  projectTitle: string;
  teams: readonly [
    { id: string; title: string },
    { id: string; title: string },
  ];
  firebaseProjectID?: string;
  authOrigin?: string;
  firestoreOrigin?: string;
  apiOrigin?: string;
  rawChildPath?: string;
}
async function signIn(page: Page, account: AccessFixture['owner']) {
  await page.goto('/login');
  const login = page.locator('sneat-login');
  await login.locator('ion-input[name="email"] input').fill(account.email);
  await login
    .locator('ion-input[type="password"] input:not(.cloned-input)')
    .fill(account.password);
  await login.getByRole('button', { name: SIGN_IN_BUTTON }).click();
  await expect(page).not.toHaveURL(/\/login/, { timeout: 20_000 });
}
function projectDocumentRequest(
  request: Request,
  fixture: AccessFixture,
): boolean {
  if (
    !request.url().includes('/google.firestore.v1.Firestore/') &&
    !request.url().includes('/documents/')
  )
    return false;
  let wire = request.url() + ' ' + (request.postData() || '');
  try {
    wire = decodeURIComponent(wire);
  } catch {
    /* Inspect the undecodable request verbatim. */
  }
  return wire.includes(
    `spaces/${fixture.projectRef.spaceID}/ext/datatug/projects/${fixture.projectRef.projectId}`,
  );
}
function loopback(origin: string): string {
  const url = new URL(origin);
  if (
    url.protocol !== 'http:' ||
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  )
    throw new Error('Browser fixtures must use isolated loopback emulators.');
  return url.origin;
}

test('real native grants preserve organization, qualified access and backend-only content authority', async ({
  page,
  context,
}) => {
  const path = process.env['DATATUG_SPACE_ACCESS_FIXTURE'];
  if (!path) throw new Error('Missing native fixture');
  const fixture = JSON.parse(readFileSync(path, 'utf8')) as AccessFixture;
  expect(fixture.contract).toBe('datatug-space-access-browser-fixture/1');
  expect(fixture.projectRef.storeId).toBe('firestore');
  expect(fixture.teams).toHaveLength(2);
  const base = `/space/${encodeURIComponent(fixture.projectRef.spaceID)}/store/firestore/project/${encodeURIComponent(fixture.projectRef.projectId)}`;
  const rawRequests: Request[] = [];
  page.on('request', (request) => {
    if (projectDocumentRequest(request, fixture)) rawRequests.push(request);
  });
  await signIn(page, fixture.owner);
  await page.goto(`${base}/menu`);
  const access = page.locator('sneat-datatug-project-space-access-panel');
  await expect(
    access.getByRole('button', { name: 'Grant team access', exact: true }),
  ).toBeVisible();
  const grants = access.locator('ion-list[aria-label="Current team grants"]');

  for (const [index, team] of fixture.teams.entries()) {
    await access
      .getByRole('button', { name: 'Grant team access', exact: true })
      .click();
    await access
      .getByRole('button', { name: 'Add space', exact: true })
      .click();
    await access
      .getByRole('button', { name: `Choose ${team.title}`, exact: true })
      .click();
    // A new association starts with no roles; each scenario selects its roles explicitly.
    await access
      .getByRole('checkbox', { name: 'Viewer', exact: true })
      .click();
    if (index === 1)
      await access
        .getByRole('checkbox', { name: 'Contributor', exact: true })
        .click();
    const previewResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith('/datatug/projects/space_access_preview') &&
        response.request().method() === 'POST',
    );
    await access.getByRole('button', { name: 'Save', exact: true }).click();
    const preview = await previewResponse;
    expect(preview.ok(), await preview.text()).toBe(true);
    const impact = await preview.json();
    expect(impact.granteeSpaceID).toBe(team.id);
    expect(impact.roles).toEqual(
      index === 0 ? ['viewer'] : ['contributor', 'viewer'],
    );
    expect(impact.blockers || []).toEqual([]);
    await expect(
      access.getByText('Confirm current access impact', { exact: true }),
    ).toBeVisible();
    await expect(
      access.getByText(/Project roles grant no database credential/),
    ).toBeVisible();
    const commitResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith('/datatug/projects/space_access_commit') &&
        response.request().method() === 'POST',
    );
    await access
      .getByRole('button', { name: 'Confirm team access grant', exact: true })
      .click();
    const committed = await commitResponse;
    expect(committed.ok(), await committed.text()).toBe(true);
    expect((await committed.json()).auditReceipt).toBeTruthy();
    await expect(
      grants.locator('ion-item').filter({ hasText: team.title }),
    ).toContainText(index === 0 ? 'viewer' : 'contributor');
  }

  const memberRaw: Request[] = [];
  // A separate browser context is required: identities must never share the owner's Firebase persistence.
  const browser = context.browser();
  if (!browser)
    throw new Error('A browser is required for separate member identity.');
  const memberContext = await browser.newContext({
    baseURL: new URL(page.url()).origin,
  });
  const memberPage = await memberContext.newPage();
  memberPage.on('request', (request) => {
    if (projectDocumentRequest(request, fixture)) memberRaw.push(request);
  });
  await signIn(memberPage, fixture.member);
  const authOrigin = loopback(fixture.authOrigin || 'http://127.0.0.1:19199');
  const signed = await memberPage.request.post(
    `${authOrigin}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=e2e`,
    {
      data: {
        email: fixture.member.email,
        password: fixture.member.password,
        returnSecureToken: true,
      },
    },
  );
  expect(signed.ok()).toBe(true);
  const { idToken } = await signed.json();
  const firestore = loopback(
    fixture.firestoreOrigin || 'http://127.0.0.1:19180',
  );
  const firebaseProjectID = fixture.firebaseProjectID || 'demo-datatug-access';
  expect(firebaseProjectID).toMatch(/^demo-[a-z0-9-]+$/);
  const documents = `${firestore}/v1/projects/${firebaseProjectID}/databases/(default)/documents`;
  const authHeaders = { Authorization: `Bearer ${idToken}` };
  const memberRecord = await memberPage.request.get(
    `${documents}/users/${fixture.member.uid}`,
    { headers: authHeaders },
  );
  expect(memberRecord.ok()).toBe(true);
  const memberFields = (await memberRecord.json()).fields;
  expect(
    memberFields.spaceIDs.arrayValue.values.map(
      (value: { stringValue: string }) => value.stringValue,
    ),
  ).toContain(fixture.projectRef.spaceID);
  const owningSpace = await memberPage.request.get(
    `${documents}/spaces/${fixture.projectRef.spaceID}`,
    { headers: authHeaders },
  );
  expect(owningSpace.ok()).toBe(true);
  const owningFields = (await owningSpace.json()).fields;
  expect([
    'team',
    'company',
    'department',
    'organization',
    'organisation',
    'business',
    'educator',
    'realtor',
  ]).toContain(owningFields.type.stringValue);
  expect(
    owningFields.userIDs.arrayValue.values.map(
      (value: { stringValue: string }) => value.stringValue,
    ),
  ).toContain(fixture.member.uid);
  const nativeProject = `${documents}/spaces/${fixture.projectRef.spaceID}/ext/datatug/projects/${fixture.projectRef.projectId}`;
  const api = loopback(fixture.apiOrigin || 'http://127.0.0.1:19001');
  async function memberSummary(status: number) {
    const response = memberPage.waitForResponse(
      (response) =>
        response.url().includes('/datatug/projects/project_summary') &&
        new URL(response.url()).searchParams.get('project') ===
          fixture.projectRef.projectId,
    );
    await memberPage.goto(`${base}/overview`);
    const summary = await response;
    expect(summary.status(), await summary.text()).toBe(status);
    if (status === 200)
      expect((await summary.json()).title).toBe(fixture.projectTitle);
  }
  async function memberRoles(expected: string[], basisSpaceIDs: string[]) {
    const response = await memberPage.request.post(
      `${api}/v0/datatug/projects/space_access`,
      {
        headers: authHeaders,
        data: {
          expectedActor: fixture.member.uid,
          projectRef: fixture.projectRef,
        },
      },
    );
    expect(response.ok(), await response.text()).toBe(true);
    const accessState = await response.json();
    expect([...accessState.effectiveRoles].sort()).toEqual(
      [...expected].sort(),
    );
    expect(
      accessState.bases
        .filter(
          (basis: { kind: string; roles: string[] }) =>
            basis.kind === 'space' && basis.roles.length,
        )
        .map((basis: { spaceID: string }) => basis.spaceID)
        .sort(),
    ).toEqual([...basisSpaceIDs].sort());
  }
  async function deniedRawContent() {
    const denied = await memberPage.request.get(nativeProject, {
      headers: authHeaders,
    });
    expect(denied.status()).toBe(403);
    const child = fixture.rawChildPath || 'queries/raw-authority-probe';
    expect(child).toMatch(/^[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/);
    const childDenied = await memberPage.request.get(
      `${nativeProject}/${child}`,
      { headers: authHeaders },
    );
    expect(childDenied.status()).toBe(403);
    const childQuery = await memberPage.request.post(
      `${nativeProject}:runQuery`,
      {
        headers: authHeaders,
        data: {
          structuredQuery: { from: [{ collectionId: 'queries' }], limit: 1 },
        },
      },
    );
    expect(childQuery.status()).toBe(403);
    const projectQuery = await memberPage.request.post(
      `${documents}/spaces/${fixture.projectRef.spaceID}/ext/datatug:runQuery`,
      {
        headers: authHeaders,
        data: {
          structuredQuery: { from: [{ collectionId: 'projects' }], limit: 1 },
        },
      },
    );
    expect(projectQuery.status()).toBe(403);
  }
  await memberSummary(200);
  await memberRoles(
    ['viewer', 'contributor'],
    fixture.teams.map((team) => team.id),
  );
  await deniedRawContent();

  // Clearing roles keeps this native edge and minimal listing; it must not retain content permission on its own.
  const first = fixture.teams[0],
    second = fixture.teams[1];
  await grants
    .locator('ion-item')
    .filter({ hasText: first.title })
    .getByRole('button', { name: 'Edit access', exact: true })
    .click();
  await access.getByRole('checkbox', { name: 'Viewer', exact: true }).click();
  await access.getByRole('button', { name: 'Save', exact: true }).click();
  await access
    .getByRole('button', { name: 'Confirm clear access roles', exact: true })
    .click();
  await expect(
    grants.locator('ion-item').filter({ hasText: first.title }),
  ).toContainText('List only');
  await memberSummary(200);
  await memberRoles(['viewer', 'contributor'], [second.id]);
  await deniedRawContent();
  // Explicit unlink removes only the second edge, leaving the first list-only association intact.
  await grants
    .locator('ion-item')
    .filter({ hasText: second.title })
    .getByRole('button', { name: 'Edit access', exact: true })
    .click();
  await access.getByRole('button', { name: 'Remove', exact: true }).click();
  await access.getByRole('button', { name: 'Save', exact: true }).click();
  await access
    .getByRole('button', { name: 'Confirm unlink', exact: true })
    .click();
  await expect(
    grants.locator('ion-item').filter({ hasText: second.title }),
  ).toHaveCount(0);
  await expect(
    grants.locator('ion-item').filter({ hasText: first.title }),
  ).toContainText('List only');

  const summaryResponse = page.waitForResponse(
    (response) =>
      response.url().includes('/datatug/projects/project_summary') &&
      new URL(response.url()).searchParams.get('project') ===
        fixture.projectRef.projectId,
  );
  await page.goto(`${base}/overview`);
  const ownerSummary = await summaryResponse;
  expect(ownerSummary.ok(), await ownerSummary.text()).toBe(true);
  expect((await ownerSummary.json()).title).toBe(fixture.projectTitle);

  await memberPage.goto(`/team/${encodeURIComponent(first.id)}`);
  const listing = memberPage.locator('sneat-datatug-team-page');
  await expect(
    listing.getByText(fixture.projectTitle, { exact: true }),
  ).toBeVisible();
  await expect(
    listing.getByText('Access required — ask a project Owner for access.', {
      exact: true,
    }),
  ).toBeVisible();
  expect(memberRaw).toHaveLength(0);
  expect(rawRequests).toHaveLength(0);
  await memberSummary(403);
  await deniedRawContent();
  await memberContext.close();
});
