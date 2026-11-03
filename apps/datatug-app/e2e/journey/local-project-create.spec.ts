import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from './fixtures/agent-server';
import { activePage } from './helpers/active-page';

// Real UI -> authenticated released CLI -> operator-owned scratch root. No
// registry, create, archive, direct-read or restore response is intercepted.
test('create a local project, cold reload, archive and restore without losing its files', async ({
  page,
  request,
  localCreationAgentServer: agent,
}) => {
  if (!agent.projectsRoot)
    throw new Error('The local-creation agent has no trusted project root.');
  const id = `created-${crypto.randomUUID().slice(0, 8)}`;
  const title = `Local project ${id}`;
  const origin = `http://${agent.host}:${agent.port}`;
  const registryUrl = `${origin}/datatug/projects/registry`;
  const headers = () => ({
    ...agent.authHeaders(),
    Origin: 'http://datatug.localhost:4390',
  });
  const registry = async () => {
    const response = await request.get(registryUrl, { headers: headers() });
    expect(response.ok(), await response.text()).toBe(true);
    return (await response.json()) as {
      canCreate: boolean;
      canArchive: boolean;
      projects: { id: string; title: string; archived: boolean }[];
    };
  };
  const initial = await registry();
  expect(initial.canCreate).toBe(true);
  expect(initial.canArchive).toBe(true);
  await page.goto(`/store/${agent.storeId}`);
  await activePage(page)
    .locator('ion-button[title="New project"]')
    .getByRole('button', { name: 'Add', exact: true })
    .click();
  await expect(page).toHaveURL(/\/new-project\?/);
  await expect(
    page.locator(
      'ion-input[label="CLI agent address"] input:not(.cloned-input)',
    ),
  ).toHaveValue(origin);
  await page
    .getByTestId('new-project-title')
    .locator('input:not(.cloned-input)')
    .fill(title);
  await page
    .locator('ion-input[label="Project ID"] input:not(.cloned-input)')
    .fill(id);
  const created = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname.endsWith('/projects/create_project'),
  );
  const [response] = await Promise.all([
    created,
    page.getByTestId('new-project-submit').click(),
  ]);
  const creationFailureBody =
    response.status() === 200
      ? ''
      : await response
          .text()
          .catch(() => 'Response body unavailable after navigation');
  expect(response.status(), creationFailureBody).toBe(200);
  expect(response.request().postDataJSON()).toMatchObject({
    store: 'local',
    id,
    title,
    operationId: expect.any(String),
  });
  expect(response.request().postDataJSON()).not.toHaveProperty('path');
  await expect(page).toHaveURL(
    new RegExp(`/store/${agent.storeId}/project/${id}(?:/overview)?$`),
  );
  const home = new URL(page.url()).pathname;
  await page.reload();
  await expect(
    activePage(page).locator('ion-header ion-title').first(),
  ).toContainText(title);
  const projectFile = join(agent.projectsRoot, id, 'datatug-project.json');
  const originalBytes = readFileSync(projectFile);
  const environmentFile = join(
    agent.projectsRoot,
    id,
    'environments',
    'dev',
    'dev.env.json',
  );
  const originalEnvironmentBytes = readFileSync(environmentFile);
  expect(JSON.parse(originalEnvironmentBytes.toString('utf8'))).toMatchObject({
    id: 'dev',
    title: 'Development',
  });
  expect(JSON.parse(originalBytes.toString('utf8'))).toMatchObject({
    id,
    title,
  });
  await page.getByRole('link', { name: 'Environments', exact: true }).click();
  await expect(page).toHaveURL(
    new RegExp(`/store/${agent.storeId}/project/${id}/environments$`),
  );
  const development = activePage(page)
    .getByTestId('environment-list-item')
    .getByRole('link', { name: 'Development', exact: true });
  await expect(development).toBeVisible();
  await expect(development).toHaveAttribute(
    'href',
    `/store/${agent.storeId}/project/${id}/env/dev`,
  );
  await page.goto(home);
  await expect(
    activePage(page).locator('ion-header ion-title').first(),
  ).toContainText(title);
  expect(
    (await registry()).projects.find((project) => project.id === id),
  ).toMatchObject({ id, title, archived: false });
  await agent.restart();
  await page.reload();
  await expect(
    activePage(page).locator('ion-header ion-title').first(),
  ).toContainText(title);
  expect(
    (await registry()).projects.find((project) => project.id === id),
  ).toMatchObject({ id, title, archived: false });
  expect(readFileSync(projectFile)).toEqual(originalBytes);
  expect(readFileSync(environmentFile)).toEqual(originalEnvironmentBytes);

  const archive = async (action: 'Archive' | 'Restore') => {
    // Archive and Restore are on the project's Settings page, opened from the header's ⋯ menu.
    await activePage(page).getByTestId('project-actions').click();
    await page.getByTestId('project-menu-settings').click();
    await activePage(page)
      .getByRole('button', { name: 'Local project actions', exact: true })
      .click();
    const result = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname.endsWith('/projects/archive_project'),
    );
    const [response] = await Promise.all([
      result,
      page
        .locator('ion-action-sheet:visible')
        .getByRole('button', { name: `${action} project`, exact: true })
        .click(),
    ]);
    const failureBody = response.ok()
      ? ''
      : await response
          .text()
          .catch(() => 'Response body unavailable after navigation');
    expect(response.ok(), failureBody).toBe(true);
    expect(response.request().postDataJSON()).toMatchObject({
      storage: 'local',
      project: id,
      archived: action === 'Archive',
      operationId: expect.any(String),
    });
  };
  await archive('Archive');
  expect(
    (await registry()).projects.find((project) => project.id === id)?.archived,
  ).toBe(true);
  expect(readFileSync(projectFile)).toEqual(originalBytes);
  expect(readFileSync(environmentFile)).toEqual(originalEnvironmentBytes);
  await page.goto(`/store/${agent.storeId}`);
  await page.reload();
  await expect(activePage(page).getByText(title, { exact: true })).toHaveCount(
    0,
  );
  await activePage(page).getByTestId('archived-projects-toggle').click();
  await activePage(page).getByText(title, { exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/project/${id}(?:/overview)?$`));
  await page.reload();
  const direct = await request.get(
    `${origin}/datatug/projects/project_summary?id=${encodeURIComponent(id)}`,
    { headers: headers() },
  );
  expect(direct.ok(), await direct.text()).toBe(true);
  expect(await direct.json()).toMatchObject({ id, title });
  await archive('Restore');
  expect(
    (await registry()).projects.find((project) => project.id === id)?.archived,
  ).toBe(false);
  expect(readFileSync(projectFile)).toEqual(originalBytes);
  expect(readFileSync(environmentFile)).toEqual(originalEnvironmentBytes);
  await page.goto(`/store/${agent.storeId}`);
  await page.reload();
  await expect(
    activePage(page).getByText(title, { exact: true }),
  ).toBeVisible();
  await page.goto(home);
  await page.reload();
  await expect(
    activePage(page).locator('ion-header ion-title').first(),
  ).toContainText(title);
});
