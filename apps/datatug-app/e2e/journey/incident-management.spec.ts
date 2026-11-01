import type { Request } from '@playwright/test';
import { expect, test } from './fixtures/agent-server';
import { activePage } from './helpers/active-page';

// Uses the existing worker-owned native Incident repository and server actor.
// No response or capability is intercepted. Manage is deliberately unavailable.
for (const width of [390, 1440]) {
  test(`saved Incident management keeps unknown ownership readonly at ${width}px`, async ({
    page,
    request,
    incidentManagementAgentServer,
  }, info) => {
    await page.setViewportSize({ width, height: 900 });
    const origin = `http://${incidentManagementAgentServer.host}:${incidentManagementAgentServer.port}`;
    const project = 'datatug-demo-project';
    const scope = new URLSearchParams({
      agent: incidentManagementAgentServer.storeId,
      storeId: project,
      project,
      environment: 'local',
    });
    const projectUrl = `/store/${incidentManagementAgentServer.storeId}/project/${project}`;
    const agentInfo = await request.get(`${origin}/datatug/agent-info`);
    expect(agentInfo.ok()).toBe(true);
    const { securityContextId } = await agentInfo.json();
    const created = await request.post(`${origin}/datatug/incidents`, {
      data: {
        storeId: project,
        project,
        environment: 'local',
        securityContextId,
        mutationId: `incident-manage-${width}`,
        title: `Retained Incident ${width}`,
        description: 'Exact native Incident ownership remains separate.',
        canonicalContext: { facts: [] },
      },
    });
    expect(created.status()).toBe(201);
    const saved = (await created.json()).incident;
    expect(saved.ref.storeId).toBe(project);
    const lifecycleRequests: string[] = [];
    const discoveryReads: Request[] = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (!/\/projects\/lifecycle\//.test(url.pathname)) return;
      if (url.pathname === '/datatug/projects/lifecycle/catalog' && request.method() === 'GET') discoveryReads.push(request);
      else lifecycleRequests.push(`${request.method()} ${request.url()}`);
    });
    await page.goto(`${projectUrl}/incidents?${scope}`);
    const row = activePage(page)
      .locator('ion-item')
      .filter({
        has: page.getByRole('link', { name: saved.title, exact: true }),
      });
    const manageRow = row.getByRole('button', {
      name: 'Manage Incident',
      exact: true,
    });
    await expect(manageRow).toBeEnabled();
    const rowBox = await manageRow.boundingBox();
    expect(rowBox?.width).toBeGreaterThanOrEqual(44);
    expect(rowBox?.height).toBeGreaterThanOrEqual(44);
    const listUrl = page.url();
    const rowDialogPresented = page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          document.addEventListener('ionModalDidPresent', () => resolve(), {
            once: true,
          }),
        ),
    );
    await manageRow.click();
    await rowDialogPresented;
    const dialog = page.locator('ion-modal');
    await expect(dialog.locator('ion-title')).toHaveText('Manage incident');
    await expect(
      dialog.getByText('This Incident store may belong to a separate project', {
        exact: false,
      }),
    ).toBeVisible();
    await expect(
      dialog.getByRole('button', { name: 'Archive', exact: true }),
    ).toBeDisabled();
    await expect(
      dialog.getByRole('button', { name: 'Delete', exact: true }),
    ).toBeDisabled();
    expect(page.url()).toBe(listUrl);
    await page.screenshot({
      path: info.outputPath(`incident-management-unavailable-${width}.png`),
      fullPage: true,
    });
    // The explanation scrolls inside the compact dialog while its controls
    // remain usable even when the viewport has little vertical space.
    if (width === 390) {
      await page.setViewportSize({ width, height: 480 });
      const content = dialog.locator('ion-content');
      await expect
        .poll(async () =>
          content.evaluate(async (element) => {
            const scroll = await (
              element as HTMLElement & {
                getScrollElement(): Promise<HTMLElement>;
              }
            ).getScrollElement();
            return scroll.scrollHeight > scroll.clientHeight;
          }),
        )
        .toBe(true);
      await content.evaluate(async (element) => {
        const scroll = await (
          element as HTMLElement & {
            getScrollElement(): Promise<HTMLElement>;
          }
        ).getScrollElement();
        scroll.scrollTop = scroll.scrollHeight;
      });
      await expect(
        dialog.getByRole('button', { name: 'Close', exact: true }),
      ).toBeInViewport({ ratio: 1 });
      await expect(
        dialog.getByRole('button', { name: 'Archive', exact: true }),
      ).toBeInViewport({ ratio: 1 });
      await expect(
        dialog.getByRole('button', { name: 'Delete', exact: true }),
      ).toBeInViewport({ ratio: 1 });
      await page.screenshot({
        path: info.outputPath(`incident-management-scroll-${width}.png`),
        fullPage: true,
      });
      await page.setViewportSize({ width, height: 900 });
    }
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(dialog).toBeHidden();
    await row.getByRole('link', { name: saved.title, exact: true }).click();
    await expect(page).toHaveURL(
      (url) =>
        url.pathname ===
        `${projectUrl}/incidents/${saved.ref.storeId}/${saved.ref.incidentId}`,
    );
    await page.reload();
    const headerManage = activePage(page)
      .locator('ion-header')
      .getByRole('button', { name: 'Manage Incident', exact: true });
    await expect(headerManage).toBeEnabled();
    const detailDialogPresented = page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          document.addEventListener('ionModalDidPresent', () => resolve(), {
            once: true,
          }),
        ),
    );
    await headerManage.click();
    await detailDialogPresented;
    await expect(
      dialog.getByRole('button', { name: 'Archive', exact: true }),
    ).toBeDisabled();
    await expect(
      dialog.getByRole('button', { name: 'Delete', exact: true }),
    ).toBeDisabled();
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(dialog).toBeHidden();
    // Project discovery may read its owning archive metadata; this unknown
    // Incident must never authorize a usage review or lifecycle mutation.
    expect(discoveryReads.length).toBeGreaterThan(0);
    for (const request of discoveryReads) {
      const url = new URL(request.url());
      expect(request.method()).toBe('GET');
      expect(url.origin).toBe(origin);
      const permissionCheck = url.searchParams.has('environment');
      const archived = url.searchParams.get('archived');
      if (permissionCheck) expect(['false', 'true']).toContain(archived);
      else expect(archived).toBe('true');
      expect([...url.searchParams.entries()].sort()).toEqual([
        ['storage', 'local'], ['project', project], ['archived', archived],
        ...(permissionCheck ? [['environment', 'local']] : []),
      ].sort());
      expect(request.headers()['authorization']).toBe(`Bearer ${incidentManagementAgentServer.sessionToken()}`);
    }
    expect(lifecycleRequests).toEqual([]);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      ),
    ).toBe(false);
    await page.screenshot({
      path: info.outputPath(`incident-detail-manage-${width}.png`),
      fullPage: true,
    });
  });
}
