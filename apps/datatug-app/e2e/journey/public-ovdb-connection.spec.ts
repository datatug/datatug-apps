import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import type {Request} from '@playwright/test';
import {expect, test} from './fixtures/agent-server';
import {activePage} from './helpers/active-page';

// Real native writes into the fixture-owned temporary Git project. No connection
// state, creation, operation-status or lifecycle HTTP response is intercepted.
for (const width of [390, 1440]) {
  test(`add a configured public database to one environment at ${width}px`, async ({page, request, mutationAgentServer}, testInfo) => {
    const databaseId = `acceptance-${width}`, connectionId = `${databaseId}-public`;
    const agentOrigin = `http://${mutationAgentServer.host}:${mutationAgentServer.port}`;
    const screenshotDir = process.env['DATATUG_MUTATION_SCREENSHOTS'];
    if (screenshotDir) mkdirSync(screenshotDir, {recursive: true});
    const screenshotPath = (name: string) => screenshotDir ? join(screenshotDir, name) : testInfo.outputPath(name);
    const projectFile = join(mutationAgentServer.demoDir, 'datatug-project.json');
    const project = JSON.parse(readFileSync(projectFile, 'utf8'));
    project.databases = [...(project.databases ?? []), {id: databaseId, title: `Acceptance ${width}`, connectionId, ovdb: {baseUrl: 'https://cloud.openvaultdb.com', databaseId: 'chinook-postgresql'}}];
    writeFileSync(projectFile, JSON.stringify(project));
    await page.setViewportSize({width, height: 1000});
    const root = `/store/${mutationAgentServer.storeId}/project/datatug-demo-project`;
    await page.goto(`${root}/env/local`);
    const add = activePage(page).getByRole('button', {name: 'Add connection', exact: true});
    await expect(add).toBeEnabled();
    expect((await add.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await add.click();
    const modal = page.locator('ion-modal');
    await expect(modal.locator('ion-title')).toHaveText('Add connection');
    await modal.getByRole('button', {name: /^Database,/}).press('Enter');
    await page.getByRole('radio', {name: `Acceptance ${width}`, exact: true}).click();
    await expect(page.locator('ion-popover')).toBeHidden();
    await expect(modal.getByText(`Connection ID: ${connectionId}`, {exact: false})).toBeVisible();
    const create = modal.getByRole('button', {name: 'Add connection', exact: true});
    await expect(create).toBeEnabled();
    await page.screenshot({path: screenshotPath(`add-connection-${width}.png`), fullPage: true});
    const response = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/connections/create_public_ovdb'));
    await create.click();
    const created = await response; expect(created.status()).toBe(200);
    await expect(modal).toBeHidden();
    await expect(activePage(page).getByTestId('edition-assignment').filter({hasText: connectionId})).toBeVisible();
    await page.reload();
    await expect(activePage(page).getByTestId('edition-assignment').filter({hasText: connectionId})).toBeVisible();
    const open = activePage(page).getByRole('link', {name: new RegExp(`Acceptance ${width}.*Browse tables and start a query`)});
    await expect(open).toHaveAttribute('href', new RegExp(`/database/${databaseId}$`));
    const environment = JSON.parse(readFileSync(join(mutationAgentServer.demoDir, 'environments/local/local.env.json'), 'utf8'));
    expect(environment.editionConnections).toContain(connectionId);
    const otherEnvironment = JSON.parse(readFileSync(join(mutationAgentServer.demoDir, 'environments/dev/dev.env.json'), 'utf8'));
    expect(otherEnvironment.editionConnections ?? []).not.toContain(connectionId);
    const catalog = await request.get(`http://${mutationAgentServer.host}:${mutationAgentServer.port}/datatug/projects/connection_catalog?storage=local&project=datatug-demo-project`, {headers: mutationAgentServer.authHeaders()});
    expect(catalog.status()).toBe(200);
    expect((await catalog.json()).connections).toEqual(expect.arrayContaining([expect.objectContaining({id: connectionId})]));
    expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
    await page.screenshot({path: screenshotPath(`environment-connection-${width}.png`), fullPage: true});
    if (width === 390) {
      // Seed a retained copy of this real committed request, as if its receipt
      // had not reached the browser. The provider journal and status stay real.
      const key = JSON.stringify(['public-ovdb-connection/1', `datatug-demo-project@${mutationAgentServer.storeId}`, 'local']);
      const retained = {identity: 'prior-agent-session', connectionId, request: created.request().postDataJSON()};
      await page.evaluate(async ({key, retained}) => {
        await new Promise<void>((resolve, reject) => {
          const open = indexedDB.open('datatug-public-ovdb-connection-operations', 1);
          open.onupgradeneeded = () => open.result.createObjectStore('pending');
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const db = open.result, tx = db.transaction('pending', 'readwrite');
            tx.objectStore('pending').put(retained, key);
            tx.oncomplete = () => {db.close(); resolve();}; tx.onerror = () => reject(tx.error);
          };
        });
      }, {key, retained});
      await mutationAgentServer.restart(); await page.reload();
      let replayedWrites = 0;
      page.on('request', request => {
        if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/connections/create_public_ovdb')) replayedWrites++;
      });
      // Browser response bodies can disappear from CDP even when consumed
      // eagerly. Require the real UI acknowledgement, then independently read
      // the owning provider with this same browser actor; never replay a write.
      const readHeaders = async (observed: Request) => {
        const headers = await observed.allHeaders();
        const authorization = headers['authorization'];
        const origin = headers['origin'];
        expect(new URL(observed.url()).origin).toBe(agentOrigin);
        // Compare secrets as a boolean so a failed assertion cannot print them.
        expect(!!authorization && authorization === mutationAgentServer.authHeaders()['authorization'],
          'the observed browser request uses the current fixture-issued session').toBe(true);
        expect(origin).toBe(new URL(page.url()).origin);
        return {authorization, origin};
      };
      const fresh = page.waitForResponse(response => {
        const url = new URL(response.url());
        return response.request().method() === 'GET' && url.origin === agentOrigin &&
          url.pathname === '/datatug/connections/public_ovdb_state' && url.searchParams.get('database') === databaseId;
      });
      const [freshResponse] = await Promise.all([
        fresh,
        activePage(page).getByRole('button', {name: 'Add connection', exact: true}).click(),
      ]);
      expect(freshResponse.status()).toBe(200);
      const freshUrl = new URL(freshResponse.url());
      expect([...freshUrl.searchParams.entries()].sort()).toEqual([
        ['database', databaseId], ['environment', 'local'], ['project', 'datatug-demo-project'], ['storage', 'local'],
      ]);
      await expect(modal.getByRole('button', {name: 'Retry operation', exact: true})).toBeDisabled();
      const check = modal.getByRole('button', {name: 'Check status', exact: true}); await expect(check).toBeEnabled();
      const stateRead = await page.request.get(freshUrl.href, {headers: await readHeaders(freshResponse.request()), maxRedirects: 0});
      expect(stateRead.status()).toBe(200);
      const freshBody = await stateRead.json();
      expect(freshBody).toEqual(expect.objectContaining({
        contract: 'public-ovdb-connection-state/1', scope: retained.request.scope,
        environmentId: 'local', databaseId, connectionId, canAdd: false,
      }));
      expect(freshBody.scopeBinding).toMatch(/^[a-f0-9]{64}$/);
      expect(retained.request.operationId.startsWith(`${freshBody.scopeBinding}.`)).toBe(true);
      await modal.getByText('Your account or agent session changed.', {exact: false}).scrollIntoViewIfNeeded();
      await expect(modal.getByText('Your account or agent session changed.', {exact: false})).toBeInViewport();
      await expect(check).toBeInViewport();
      await page.screenshot({path: screenshotPath(`connection-recovery-${width}.png`), fullPage: true});
      const statusUrl = `${agentOrigin}/datatug/environments/operation_status`;
      const status = page.waitForResponse(response => response.request().method() === 'POST' && response.url() === statusUrl);
      const [receipt] = await Promise.all([status, check.click()]); expect(receipt.status()).toBe(200);
      const statusRequest = {scope: retained.request.scope, operationId: retained.request.operationId};
      expect(receipt.request().postDataJSON()).toEqual(statusRequest);
      await expect(modal).toBeHidden(); expect(replayedWrites).toBe(0);
      // This POST is the existing read-only journal lookup, not create/retry.
      const statusRead = await page.request.post(statusUrl, {
        headers: await readHeaders(receipt.request()), data: statusRequest, maxRedirects: 0,
      });
      expect(statusRead.status()).toBe(200);
      const body = await statusRead.json();
      expect(body).toEqual(expect.objectContaining({
        kind: 'create-public-ovdb-connection', operationId: retained.request.operationId,
        status: 'committed', environmentId: 'local', databaseId, connectionId,
      }));
      expect(body.payloadDigest).toMatch(/^[a-f0-9]{64}$/);
      expect(body.afterStateDigest).toMatch(/^[a-f0-9]{64}$/);
      expect(await page.evaluate(async key => new Promise<boolean>((resolve, reject) => {
        const open = indexedDB.open('datatug-public-ovdb-connection-operations', 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result, get = db.transaction('pending').objectStore('pending').get(key);
          get.onsuccess = () => {resolve(get.result === undefined); db.close();}; get.onerror = () => reject(get.error);
        };
      }), key)).toBe(true);
      await expect(activePage(page).getByRole('link', {name: new RegExp(`Acceptance ${width}.*Browse tables and start a query`)})).toBeVisible();
      expect(JSON.parse(readFileSync(join(mutationAgentServer.demoDir, 'environments/local/local.env.json'), 'utf8'))).toEqual(environment);
      expect(JSON.parse(readFileSync(join(mutationAgentServer.demoDir, 'environments/dev/dev.env.json'), 'utf8'))).toEqual(otherEnvironment);
      const recoveredCatalog = await page.request.get(`${agentOrigin}/datatug/projects/connection_catalog?storage=local&project=datatug-demo-project`, {
        headers: await readHeaders(receipt.request()), maxRedirects: 0,
      });
      expect(recoveredCatalog.status()).toBe(200);
      expect((await recoveredCatalog.json()).connections.filter((connection: {id: string}) => connection.id === connectionId)).toHaveLength(1);
      expect(replayedWrites).toBe(0);
    }
    // Only source-descriptor reads are answered with a readonly UI fixture.
    // Native authoring, catalog/state/status and lifecycle calls remain real.
    await page.route('https://cloud.openvaultdb.com/v1/databases/chinook-postgresql', route => route.fulfill({json: {id: 'chinook-postgresql', capabilities: {tugql: true}, collections: []}}));
    await open.click();
    await expect(page).toHaveURL(new RegExp(`/database/${databaseId}$`));
    await expect(activePage(page).getByRole('button', {name: 'Manage database', exact: true})).toBeEnabled();
  });
}
