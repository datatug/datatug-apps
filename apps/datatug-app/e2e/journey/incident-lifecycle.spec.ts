import {expect, test} from './fixtures/agent-server';
import {activePage} from './helpers/active-page';

// Every Incident, catalog, review, mutation, fact and query response is native.
// This owner fixture has its own project and private history outside Git.
test('a provider-attested native Incident archives and restores without losing its facts or query execution', async ({
  page, request, incidentLifecycleAgentServer: agent,
}) => {
  const origin = `http://${agent.host}:${agent.port}`, project = 'datatug-demo-project', environment = 'local';
  const agentInfo = await request.get(`${origin}/datatug/agent-info`);
  expect(agentInfo.status()).toBe(200);
  const {securityContextId} = await agentInfo.json();
  const scope = {storeId: project, project, environment, securityContextId};
  const created = await request.post(`${origin}/datatug/incidents`, {data: {
    ...scope, mutationId: 'native-lifecycle-incident', title: 'Customer invoice investigation',
    description: 'Keep this customer fact and its saved query usable after Archive.',
    canonicalContext: {facts: [{id: 'customer-1', entity: 'ChinookCustomer', field: 'ID',
      value: {type: 'integer', value: '1'}, origin: 'manual', enabled: true,
      scope: {storeId: 'local', projectId: project, environment}}]},
  }});
  expect(created.status()).toBe(201);
  const saved = (await created.json()).incident;
  expect(saved.workItemId).toBeFalsy();
  expect(saved.canonicalContext.facts).toEqual(expect.arrayContaining([
    expect.objectContaining({id: 'customer-1', value: {type: 'integer', value: '1'}}),
  ]));
  const directQuery = new URLSearchParams(scope);
  const readIncident = async () => {
    const response = await request.get(`${origin}/datatug/incidents/${saved.ref.incidentId}?${directQuery}`);
    expect(response.status()).toBe(200);
    return (await response.json()).incident;
  };
  const readEvents = async () => {
    // Match IncidentClientService.events: follow=false selects the native
    // finite snapshot rather than waiting for an open-ended live feed.
    const eventQuery = new URLSearchParams(directQuery);
    eventQuery.set('follow', 'false');
    const response = await request.get(`${origin}/datatug/incidents/${saved.ref.incidentId}/events?${eventQuery}`);
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toMatch(/^application\/x-ndjson/);
    const lines = (await response.text()).split(/\r?\n/).filter(line => line.trim());
    expect(Number.isSafeInteger(saved.lastSeq)).toBe(true);
    expect(saved.lastSeq).toBeGreaterThan(0);
    expect(lines).toHaveLength(saved.lastSeq);
    return lines.map((line, index) => {
      const frame: unknown = JSON.parse(line);
      if (!frame || typeof frame !== 'object' || Array.isArray(frame) ||
          !('cursor' in frame) || typeof frame.cursor !== 'string' || !frame.cursor.trim() ||
          !('event' in frame) || !frame.event || typeof frame.event !== 'object' || Array.isArray(frame.event))
        throw new Error('Invalid native Incident snapshot frame');
      expect(Object.keys(frame).sort()).toEqual(['cursor', 'event']);
      expect(Object.keys(frame.event).every(key => [
        'id', 'seq', 'at', 'visibleAt', 'incident', 'importedFrom', 'actor',
        'type', 'assertion', 'refs', 'payload',
      ].includes(key))).toBe(true);
      expect(frame.event).toEqual(expect.objectContaining({
        id: expect.any(String), seq: index + 1,
        at: expect.any(String), visibleAt: expect.any(String),
        incident: saved.ref, actor: expect.objectContaining({id: 'admin'}),
        type: 'incident.created', payload: expect.any(Object),
      }));
      // Cursors are opaque transport state; compare the actual retained events.
      return frame.event;
    });
  };
  const execute = async () => {
    const response = await request.post(`${origin}/datatug/exec/run_query`, {data: {
      project, environment, securityContextId, queryId: 'customers/customer-invoices',
      parameters: {CustomerId: saved.canonicalContext.facts[0].value},
      bindingOrigins: [{parameterId: 'CustomerId', origin: 'manual'}], mode: 'live',
    }});
    expect(response.status()).toBe(200);
    const result = await response.json();
    expect(result.recordset.rows.length).toBeGreaterThan(0);
    return result.recordset.rows;
  };
  const before = await readIncident(), events = await readEvents(), recordset = await execute();
  const catalog = await request.get(`${origin}/datatug/projects/lifecycle/catalog?${new URLSearchParams({storage: 'local', project, environment, archived: 'false'})}`);
  expect(catalog.status()).toBe(200);
  expect((await catalog.json()).items).toEqual(expect.arrayContaining([
    expect.objectContaining({ref: {kind: 'incident', id: `${saved.ref.storeId}/${saved.ref.incidentId}`}, archived: false}),
  ]));
  const routeScope = new URLSearchParams({agent: agent.storeId, storeId: project, project, environment});
  const projectUrl = `/store/${agent.storeId}/project/${project}`, listUrl = `${projectUrl}/incidents?${routeScope}`;
  await page.goto(listUrl);
  const row = () => activePage(page).locator('ion-item').filter({has: page.getByRole('link', {name: saved.title, exact: true})});
  await expect(row()).toBeVisible();
  await row().getByRole('button', {name: 'Manage Incident', exact: true}).click();
  const dialog = page.locator('ion-modal');
  await expect(dialog.locator('ion-title')).toHaveText('Manage incident');
  await expect(dialog.getByRole('button', {name: 'Archive', exact: true})).toBeEnabled();
  await dialog.getByRole('button', {name: 'Archive', exact: true}).click();
  await dialog.getByRole('button', {name: 'Confirm archive', exact: true}).click();
  await expect(dialog).toBeHidden();
  await expect(row()).toHaveCount(0);
  await page.reload();
  await expect(activePage(page).getByRole('heading', {name: 'Follow the evidence. Find the cause.'})).toBeVisible();
  expect(await readIncident()).toEqual(before);
  expect(await readEvents()).toEqual(events);
  expect(await execute()).toEqual(recordset);
  await page.goto(`${projectUrl}/incidents/${saved.ref.storeId}/${saved.ref.incidentId}?${routeScope}`);
  await expect(activePage(page).locator('ion-header ion-title')).toHaveText(saved.title);
  await page.reload();
  await expect(activePage(page).locator('ion-header ion-title')).toHaveText(saved.title);
  await activePage(page).getByRole('button', {name: 'Manage Incident', exact: true}).click();
  await expect(dialog.getByRole('button', {name: 'Restore', exact: true})).toBeEnabled();
  await dialog.getByRole('button', {name: 'Close', exact: true}).click();
  await expect(dialog).toBeHidden();
  await page.goto(`${projectUrl}/archived`);
  const archived = activePage(page).locator('ion-item').filter({has: page.getByRole('heading', {name: saved.title, exact: true})});
  await expect(archived).toBeVisible();
  await archived.getByRole('button', {name: `Manage incident: ${saved.title}`, exact: true}).click();
  await expect(dialog.getByRole('button', {name: 'Restore', exact: true})).toBeEnabled();
  await dialog.getByRole('button', {name: 'Restore', exact: true}).click();
  await dialog.getByRole('button', {name: 'Confirm restore', exact: true}).click();
  await expect(dialog).toBeHidden();
  await expect(archived).toHaveCount(0);
  await page.goto(listUrl);
  await expect(row()).toBeVisible();
  expect(await readIncident()).toEqual(before);
  expect(await readEvents()).toEqual(events);
});
