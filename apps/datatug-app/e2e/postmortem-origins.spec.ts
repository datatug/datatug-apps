import { expect, test } from './helpers/demodb-guard';
import type { APIRequestContext, Page } from '@playwright/test';
import { SIGN_IN_BUTTON } from './helpers/sign-in-button';
import type { WorkDetail, WorkPage } from '@sneat/datatug-main';
const base = 'http://127.0.0.1:8090/v0/datatug';
const scope = { spaceID: 'space', projectID: 'project' };
const workBase = '/space/space/store/firestore/project/project/work';
const relatedWork = (page: Page) =>
  activeWork(page)
    .locator('ion-card')
    .filter({
      has: page
        .locator('ion-item-divider')
        .filter({ hasText: 'Related work & references' }),
    });
const activeWork = (page: Page) =>
  page.locator(
    'sneat-work-page.ion-page:not(.ion-page-hidden):not(.ion-page-invisible)',
  );
async function signIn(page: Page) {
  await page.goto('/checkout/sign-in?plan=pro&period=monthly&checkout=test');
  await page.locator('ion-segment-button[value="in"]').click();
  await page
    .locator('ion-input[name="email"] input')
    .fill('alice@work.example.test');
  await page
    .locator('ion-input[type="password"] input:not(.cloned-input)')
    .fill('work-emulator-only-2026');
  await page.getByRole('button', { name: SIGN_IN_BUTTON }).click();
  await expect(
    page
      .locator('#main-content')
      .getByText('Signed in as alice@work.example.test', { exact: true }),
  ).toBeVisible();
}
async function addMappedValue(
  page: Page,
  label: string,
  subjectId: string,
  value: string,
  headers: { Authorization: string },
) {
  const work = activeWork(page);
  const selectedBag = await work
    .locator('ion-select[label="Set"]')
    .evaluate((node) =>
      String((node as HTMLElement & { value: unknown }).value),
    );
  await work.getByRole('button', { name: 'Add value', exact: true }).click();
  const mapping = work.locator('ion-select[label="Mapped entity field"]');
  if (
    (await mapping.evaluate(
      (node) => (node as HTMLElement & { value: string }).value,
    )) !== subjectId
  ) {
    await mapping.click();
    await page.getByRole('radio', { name: label, exact: true }).click();
  }
  await expect(mapping).toHaveJSProperty('value', subjectId);
  await work
    .getByRole('textbox', { name: 'Context value', exact: true })
    .fill(value);
  const saved = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/v0/datatug/work/actions' &&
      response.request().postDataJSON()?.contextCommand?.action === 'putEntry',
  );
  await work.getByRole('button', { name: 'Save value', exact: true }).click();
  expect((await saved).status()).toBe(200);
  const snapshotResponse = await page.request.get(`${base}/work/context`, {
    headers,
    params: {
      ...scope,
      id: new URL(page.url()).pathname.split('/').pop() ?? '',
    },
  });
  expect(snapshotResponse.ok()).toBe(true);
  const snapshot = (await snapshotResponse.json()) as NonNullable<
    WorkDetail['context']
  >;
  expect(
    snapshot.revisions.some(
      (revision) =>
        revision.bagId === selectedBag &&
        revision.value.scalar?.value === value,
    ),
  ).toBe(true);
  await selectBag(page, snapshot, selectedBag);
  await expect(
    work.getByRole('list', { name: 'Context Bag entries', exact: true }),
  ).toContainText(value);
}

async function selectBag(
  page: Page,
  snapshot: NonNullable<WorkDetail['context']>,
  bagId: string,
) {
  const index = snapshot.bags.findIndex((bag) => bag.id === bagId);
  expect(index).toBeGreaterThanOrEqual(0);
  await expect(activeWork(page)).toHaveCount(1);
  const select = activeWork(page).locator('ion-select[label="Set"]');
  await select.click();
  const choices = page.getByRole('radio');
  await expect(choices).toHaveCount(snapshot.bags.length);
  await choices.nth(index).click();
  await expect(select).toHaveJSProperty('value', bagId);
}
async function apiHeaders(request: APIRequestContext, actor: string) {
  const response = await request.post(
    'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=e2e',
    {
      data: {
        email: `${actor}@work.example.test`,
        password: 'work-emulator-only-2026',
        returnSecureToken: true,
      },
    },
  );
  expect(response.ok()).toBe(true);
  return { Authorization: `Bearer ${(await response.json()).idToken}` };
}

/** Run e2e-work first: this epilogue reuses its actual Northwind Incident/Case and retained evidence. */
test('resolved Northwind Incident origin, related investigation, stale editor and viewer isolation', async ({
  request,
  page,
}, testInfo) => {
  const headers = await apiHeaders(request, 'alice');
  const list = await request.get(`${base}/work/items`, {
    headers,
    params: { ...scope, type: 'incident' },
  });
  expect(list.ok()).toBe(true);
  const items = ((await list.json()) as WorkPage).items;
  const incident = items.find(
    (item) =>
      item.lifecycle === 'done' &&
      item.title.includes('11045') &&
      item.incident?.legacyRef,
  );
  expect(
    incident,
    'Run the real e2e-work profile first to retain the resolved Northwind11045 Incident.',
  ).toBeDefined();
  if (!incident) throw new Error('Missing persisted Northwind Incident');
  const reportTitle = `Northwind11045 Incident postmortem ${crypto.randomUUID().slice(0, 8)}`;
  const create = await request.post(`${base}/work/actions`, {
    headers,
    data: {
      ...scope,
      operationId: crypto.randomUUID(),
      action: 'create',
      parentId: incident.id,
      parentVersion: incident.version,
      inheritance: 'follow-parent',
      draft: {
        type: 'postmortem',
        title: reportTitle,
        assigneeIds: [incident.ownerId],
        primaryAssigneeId: incident.ownerId,
        priority: 'normal',
      },
    },
  });
  expect(create.ok(), await create.text()).toBe(true);
  const work = (await create.json()) as WorkDetail;
  const inheritedContextResponse = await request.get(`${base}/work/context`, {
    headers,
    params: { ...scope, id: work.item.id },
  });
  expect(inheritedContextResponse.ok()).toBe(true);
  const inheritedContext =
    (await inheritedContextResponse.json()) as NonNullable<
      WorkDetail['context']
    >;
  const initialBag = inheritedContext.bags.find((bag) =>
    inheritedContext.entries.some((entry) => entry.bagId === bag.id),
  );
  const inheritedEntry = inheritedContext.entries.find(
    (entry) => entry.bagId === initialBag?.id,
  );
  const inheritedRevision = inheritedContext.revisions.find(
    (revision) => revision.id === inheritedEntry?.currentRevisionId,
  );
  expect(
    inheritedRevision?.source,
    'Postmortem must retain an actual source context revision',
  ).toBeDefined();
  const inheritedValue = String(inheritedRevision?.value.scalar?.value ?? '');
  expect(inheritedValue).not.toBe('');
  const source = await request.get(`${base}/work/item`, {
    headers,
    params: { ...scope, id: incident.id },
  });
  expect(source.ok()).toBe(true);
  const origin = (await source.json()) as WorkDetail;
  const investigation = origin.relatedItems?.find(
    (item) => item.type === 'case',
  );
  if (investigation) {
    const link = await request.post(`${base}/work/actions`, {
      headers,
      data: {
        ...scope,
        itemId: work.item.id,
        expectedVersion: work.item.version,
        operationId: crypto.randomUUID(),
        action: 'link',
        relation: 'related',
        target: { kind: 'work', id: investigation.id },
      },
    });
    expect(link.ok(), await link.text()).toBe(true);
  }
  const details = await request.get(`${base}/postmortems/item`, {
    headers,
    params: { ...scope, id: work.item.id },
  });
  expect(details.ok()).toBe(true);
  const current = await details.json();
  const evidence = await request.get(`${base}/postmortems/evidence`, {
    headers,
    params: { ...scope, id: work.item.id },
  });
  expect(evidence.ok()).toBe(true);
  expect(
    (await evidence.json()).evidence.some(
      (item: { kind: string }) => item.kind === 'check-run',
    ),
  ).toBe(true);
  const action = {
    ...scope,
    itemId: work.item.id,
    expectedVersion: current.work.item.version,
    action: 'save',
    draft: {
      sections: [
        {
          name: 'root-cause',
          text: 'Root cause remains unverified by the retained evidence.',
          classification: 'unknown',
          evidenceIds: [],
        },
      ],
      recommendations: [],
    },
  };
  const first = await request.post(`${base}/postmortems/actions`, {
    headers,
    data: { ...action, operationId: crypto.randomUUID() },
  });
  expect(first.ok(), await first.text()).toBe(true);
  const stale = await request.post(`${base}/postmortems/actions`, {
    headers,
    data: { ...action, operationId: crypto.randomUUID() },
  });
  expect(stale.status()).toBe(409);
  const viewer = await apiHeaders(request, 'viewer');
  const denied = await request.post(`${base}/postmortems/actions`, {
    headers: viewer,
    data: {
      ...scope,
      itemId: work.item.id,
      operationId: crypto.randomUUID(),
      expectedVersion: (await first.json()).work.item.version,
      action: 'approve',
    },
  });
  expect(denied.status()).toBe(403);
  const unrelated = await request.get(`${base}/postmortems/item`, {
    headers,
    params: { spaceID: 'space', projectID: 'other', id: work.item.id },
  });
  expect([403, 404]).toContain(unrelated.status());
  // Exercise the same actual Work routes used by the Northwind demo audience.
  await signIn(page);
  await page.goto(`${workBase}/${incident.id}`);
  await expect(
    activeWork(page).getByRole('heading', {
      name: incident.title,
      exact: true,
    }),
  ).toBeVisible();
  expect(
    investigation,
    'The real Northwind Incident must retain its delegated Case',
  ).toBeDefined();
  if (!investigation) throw new Error('Missing Northwind related Case');
  await relatedWork(page)
    .getByRole('link', { name: investigation.title, exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`/work/${investigation.id}$`));
  await expect(activeWork(page)).toHaveCount(1);
  await expect(
    activeWork(page).getByRole('heading', {
      name: investigation.title,
      exact: true,
    }),
  ).toBeVisible();
  await page.goto(`${workBase}/${incident.id}`);
  await activeWork(page)
    .getByRole('link', { name: reportTitle, exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`/work/${work.item.id}$`));
  await expect(activeWork(page)).toHaveCount(1);
  await expect(
    activeWork(page).getByText('Postmortem report', { exact: true }),
  ).toBeVisible();
  const caseReferences = relatedWork(page).getByRole('link', {
    name: investigation.title,
    exact: true,
  });
  await expect(caseReferences.first()).toBeVisible();
  for (const reference of await caseReferences.all()) {
    await expect(reference).toBeVisible();
    await expect(reference).toHaveAttribute(
      'href',
      `${workBase}/${investigation.id}`,
    );
  }
  const bag = () =>
    activeWork(page).getByRole('list', {
      name: 'Context Bag entries',
      exact: true,
    });
  if (!initialBag || !inheritedRevision?.source)
    throw new Error('Missing inherited Context Bag source');
  await selectBag(page, inheritedContext, initialBag.id);
  await expect(bag()).toContainText(inheritedValue);
  await expect(bag()).toContainText('Inherited snapshot');
  const catalogResponse = await request.get(`${base}/work/items`, {
    headers,
    params: scope,
  });
  expect(catalogResponse.ok()).toBe(true);
  const catalog = (await catalogResponse.json()) as WorkPage;
  const environment =
    catalog.environments.find((item) =>
      /shipping/i.test(item.identityDomain),
    ) ?? catalog.environments[0];
  const subject = environment.subjects.find((item) =>
    /order.*id/i.test(item.label),
  );
  if (!subject) throw new Error('Missing native order context mapping');
  const suffix = String(Date.now()).slice(-6),
    localValue = `81${suffix}`,
    parentValue = `82${suffix}`;
  await addMappedValue(page, subject.label, subject.id, localValue, headers);
  await page.goto(`${workBase}/${incident.id}`);
  const parentContextResponse = await request.get(`${base}/work/context`, {
    headers,
    params: { ...scope, id: incident.id },
  });
  expect(parentContextResponse.ok()).toBe(true);
  const parentContext = (await parentContextResponse.json()) as NonNullable<
    WorkDetail['context']
  >;
  expect(
    parentContext.revisions.some(
      (revision) => revision.value.scalar?.value === localValue,
    ),
  ).toBe(false);
  await selectBag(page, parentContext, inheritedRevision.source.bagId);
  await expect(bag()).not.toContainText(localValue);
  await addMappedValue(page, subject.label, subject.id, parentValue, headers);
  await page.goto(`${workBase}/${work.item.id}`);
  await selectBag(page, inheritedContext, initialBag.id);
  await expect(bag()).toContainText(localValue);
  await expect(bag()).not.toContainText(parentValue);
  const refresh = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/v0/datatug/work/actions' &&
      response.request().postDataJSON()?.action === 'refresh-context',
  );
  await activeWork(page)
    .getByRole('button', { name: 'Refresh from parent', exact: true })
    .click();
  expect((await refresh).status()).toBe(200);
  await expect(bag()).toContainText(parentValue);
  await expect(bag()).toContainText(localValue);
  for (const checkbox of await bag().getByRole('checkbox').all())
    if (await checkbox.isChecked()) await checkbox.click();
  await bag()
    .getByRole('listitem')
    .filter({ hasText: localValue })
    .getByRole('checkbox')
    .click();
  await activeWork(page)
    .getByRole('button', { name: 'Propose to parent', exact: true })
    .click();
  await expect(
    activeWork(page).getByText('Awaiting parent review', { exact: true }),
  ).toBeVisible();
  await page.goto(`${workBase}/${incident.id}`);
  await selectBag(page, parentContext, inheritedRevision.source.bagId);
  await expect(bag()).not.toContainText(localValue);
  await activeWork(page)
    .getByRole('button', { name: 'Review proposal', exact: true })
    .click();
  await expect(page.locator('ion-modal:visible')).toContainText(localValue);
  const accepted = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/v0/datatug/work/actions' &&
      response.request().postDataJSON()?.action === 'accept-context',
  );
  await page
    .getByRole('button', { name: 'Accept proposed context', exact: true })
    .click();
  expect((await accepted).status()).toBe(200);
  await expect(page.locator('ion-modal:visible')).toHaveCount(0);
  const retainedContext = await request.get(`${base}/work/context`, {
    headers,
    params: { ...scope, id: incident.id },
  });
  expect(retainedContext.ok()).toBe(true);
  const acceptedSnapshot = (await retainedContext.json()) as NonNullable<
    WorkDetail['context']
  >;
  const acceptedRevision = acceptedSnapshot.revisions.find(
    (revision) => revision.value.scalar?.value === localValue,
  );
  expect(acceptedRevision).toBeDefined();
  if (!acceptedRevision)
    throw new Error('Accepted proposal context did not persist');
  await selectBag(page, acceptedSnapshot, acceptedRevision.bagId);
  await expect(bag()).toContainText(localValue);
  for (const path of [workBase, '/my/work']) {
    await page.goto(path);
    await activeWork(page)
      .locator('ion-segment-button[value="postmortem"]')
      .click();
    await activeWork(page).locator('ion-searchbar input').fill(reportTitle);
    const row = activeWork(page)
      .getByRole('list', { name: 'Work items', exact: true })
      .locator('ion-item')
      .filter({ hasText: reportTitle });
    await expect(row).toBeVisible();
    await row.click();
    await expect(page).toHaveURL(new RegExp(`/work/${work.item.id}$`));
    await expect(activeWork(page)).toHaveCount(1);
    await expect(
      activeWork(page).getByText('Postmortem report', { exact: true }),
    ).toBeVisible();
  }
  await testInfo.attach('postmortem-ui-and-context-receipts', {
    body: JSON.stringify({
      incidentAndRelatedCaseUi: true,
      postmortemDetailUi: true,
      projectWorkListing: true,
      myWorkListing: true,
      inheritedSnapshot: true,
      localEnrichmentDoesNotMutateParent: true,
      parentDoesNotAutoRefreshChild: true,
      explicitRefreshPreservesLocal: true,
      explicitProposalAndParentAcceptance: true,
      persistedContextRevision: true,
    }),
    contentType: 'application/json',
  });
  await testInfo.attach('origin-and-security-receipts', {
    body: JSON.stringify({
      origin: 'persisted Northwind11045 Incident',
      relatedCase: !!investigation,
      retainedCheckEvidence: true,
      staleStatus: stale.status(),
      viewerStatus: denied.status(),
      otherProjectStatus: unrelated.status(),
    }),
    contentType: 'application/json',
  });
});

test('two independent report editors preserve a stale draft until explicit latest-version reload', async ({
  page,
  browser,
  request,
  baseURL,
}, testInfo) => {
  const headers = await apiHeaders(request, 'alice');
  const sourceResponse = await request.get(`${base}/work/items`, {
    headers,
    params: { ...scope, type: 'incident' },
  });
  expect(sourceResponse.ok()).toBe(true);
  const incident = ((await sourceResponse.json()) as WorkPage).items.find(
    (item) => item.lifecycle === 'done' && item.title.includes('11045'),
  );
  if (!incident)
    throw new Error(
      'Run the real Northwind Work journey before concurrent report acceptance',
    );
  const create = await request.post(`${base}/work/actions`, {
    headers,
    data: {
      ...scope,
      action: 'create',
      operationId: crypto.randomUUID(),
      parentId: incident.id,
      parentVersion: incident.version,
      inheritance: 'snapshot',
      draft: {
        type: 'postmortem',
        title: `Northwind two-editor review ${crypto.randomUUID().slice(0, 8)}`,
        priority: 'normal',
      },
    },
  });
  expect(create.ok(), await create.text()).toBe(true);
  const work = (await create.json()) as WorkDetail;
  const path = `${workBase}/${work.item.id}`;
  const otherContext = await browser.newContext({ baseURL });
  try {
    const second = await otherContext.newPage();
    await signIn(page);
    await signIn(second);
    await page.goto(path);
    await second.goto(path);
    const firstReport = activeWork(page).locator('sneat-postmortem'),
      secondReport = activeWork(second).locator('sneat-postmortem');
    const firstInput = firstReport.locator('textarea').first(),
      secondInput = secondReport.locator('textarea').first();
    await expect(firstInput).toBeVisible();
    await expect(secondInput).toBeVisible();
    const firstText = 'First reviewer saved this verified report draft.',
      staleText = 'Second reviewer unsaved work must survive the conflict.';
    await firstInput.fill(firstText);
    const persisted = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
          '/v0/datatug/postmortems/actions' &&
        response.request().postDataJSON()?.action === 'save',
    );
    await firstReport
      .getByRole('button', { name: 'Save report', exact: true })
      .click();
    expect((await persisted).status()).toBe(200);
    await expect(
      firstReport.getByText('Change saved.', { exact: true }),
    ).toBeVisible();
    await secondInput.fill(staleText);
    const rejected = second.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
          '/v0/datatug/postmortems/actions' &&
        response.request().postDataJSON()?.action === 'save',
    );
    await secondReport
      .getByRole('button', { name: 'Save report', exact: true })
      .click();
    expect((await rejected).status()).toBe(409);
    await expect(secondReport.getByRole('alert')).toContainText(
      'This work changed elsewhere',
    );
    await expect(secondInput).toHaveValue(staleText);
    await second.screenshot({
      path: 'coverage/apps/datatug-postmortem/stale-editor-preserved.png',
      fullPage: true,
      animations: 'disabled',
    });
    await secondReport
      .getByRole('button', { name: 'Reload latest report', exact: true })
      .click();
    await expect(secondInput).toHaveValue(firstText);
    await expect(secondReport.getByRole('alert')).toHaveCount(0);
    await expect(
      secondReport.getByRole('button', { name: 'Save report', exact: true }),
    ).toBeDisabled();
    await testInfo.attach('two-session-expected-observed', {
      body: 'Expected: two independently authenticated browser sessions load the same report; the first save succeeds, the second gets a visible conflict while its input remains intact, and explicit latest-version reload replaces it with the first saved text. Observed: actual HTTP200/409 and rendered input/recovery assertions passed; stale-editor-preserved.png captures the preserved draft before explicit discard.',
      contentType: 'text/plain',
    });
  } finally {
    await otherContext.close();
  }
});
