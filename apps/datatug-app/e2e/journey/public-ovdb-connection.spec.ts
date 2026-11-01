import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {expect, test} from './fixtures/agent-server';
import {activePage} from './helpers/active-page';

// Real native writes into the fixture-owned temporary Git project. No connection
// state, creation, operation-status or lifecycle HTTP response is intercepted.
for (const width of [390, 1440]) {
  test(`add a configured public database to one environment at ${width}px`, async ({page, request, mutationAgentServer}, testInfo) => {
    const databaseId = `acceptance-${width}`, connectionId = `${databaseId}-public`;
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
      // Consume the response as it arrives rather than after the click, which
      // can finish after the response's document has already changed.
      const fresh = page.waitForResponse(response => response.ok() && new URL(response.url()).pathname.endsWith('/connections/public_ovdb_state') && new URL(response.url()).searchParams.get('database') === databaseId)
        .then(response => response.json());
      const [freshBody] = await Promise.all([
        fresh,
        activePage(page).getByRole('button', {name: 'Add connection', exact: true}).click(),
      ]);
      expect(freshBody.canAdd).toBe(false);
      await expect(modal.getByRole('button', {name: 'Retry operation', exact: true})).toBeDisabled();
      const check = modal.getByRole('button', {name: 'Check status', exact: true}); await expect(check).toBeEnabled();
      await modal.getByText('Your account or agent session changed.', {exact: false}).scrollIntoViewIfNeeded();
      await expect(modal.getByText('Your account or agent session changed.', {exact: false})).toBeInViewport();
      await expect(check).toBeInViewport();
      await page.screenshot({path: screenshotPath(`connection-recovery-${width}.png`), fullPage: true});
      const status = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/environments/operation_status'))
        .then(async response => ({response, body: await response.json()}));
      const [{response: receipt, body}] = await Promise.all([status, check.click()]); expect(receipt.status()).toBe(200);
      expect(receipt.request().postDataJSON()).toEqual({scope: retained.request.scope, operationId: retained.request.operationId});
      expect(body.status).toBe('committed');
      await expect(modal).toBeHidden(); expect(replayedWrites).toBe(0);
      expect(await page.evaluate(async key => new Promise<boolean>((resolve, reject) => {
        const open = indexedDB.open('datatug-public-ovdb-connection-operations', 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result, get = db.transaction('pending').objectStore('pending').get(key);
          get.onsuccess = () => {resolve(get.result === undefined); db.close();}; get.onerror = () => reject(get.error);
        };
      }), key)).toBe(true);
      await expect(activePage(page).getByRole('link', {name: new RegExp(`Acceptance ${width}.*Browse tables and start a query`)})).toBeVisible();
    }
    // Only source-descriptor reads are answered with a readonly UI fixture.
    // Native authoring, catalog/state/status and lifecycle calls remain real.
    await page.route('https://cloud.openvaultdb.com/v1/databases/chinook-postgresql', route => route.fulfill({json: {id: 'chinook-postgresql', capabilities: {tugql: true}, collections: []}}));
    await open.click();
    await expect(page).toHaveURL(new RegExp(`/database/${databaseId}$`));
    await expect(activePage(page).getByRole('button', {name: 'Manage database', exact: true})).toBeEnabled();
  });
}
