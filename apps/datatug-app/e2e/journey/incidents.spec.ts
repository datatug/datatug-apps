import type { Page, Response } from '@playwright/test';
import { expect, test } from './fixtures/agent-server';
import { activePage } from './helpers/active-page';

/**
 * Incidentius Task 3's real browser contract. The incident agent owns an
 * isolated copy of the demo project because `datatug serve` persists the
 * default incident repository below `<project>/incidents`; nothing in this
 * journey intercepts or fabricates an incident response.
 *
 * Flow: incident list -> Houston create -> returned server detail -> cold
 * detail reload -> persisted list. The process restart between filling and
 * submitting rotates the real server-issued securityContextId while retaining
 * the same non-default agent URL and repository. That makes the first POST
 * fail STALE_CONTEXT and proves the UI refreshes that exact agent before
 * retrying the same mutation.
 */

const DEMO_PROJECT_ID = 'datatug-demo-project';
const DEMO_ENV_ID = 'local';
// The Chinook customer entity: integer ID plus the text-typed Email the `like`
// condition needs (demo-project-1/entities/ChinookCustomer). The demo's
// `Customer` entity means the Northwind customer (string ID, CompanyName).
const CUSTOMER_ENTITY = 'ChinookCustomer';

function isIncidentCreateResponse(
  response: Response,
  agentOrigin: string,
): boolean {
  return (
    response.request().method() === 'POST' &&
    response.url() === `${agentOrigin}/datatug/incidents`
  );
}

async function addNamedOverlay(
  page: Page,
  agentStoreId: string,
  options: {
    role: 'suspected' | 'healthy_control';
    layerKind: 'hypothesis' | 'question';
    layerId: string;
    value: string;
  } = {
    role: 'suspected',
    layerKind: 'hypothesis',
    layerId: 'H17',
    value: '11',
  },
): Promise<void> {
  const projectUrl = `/store/${agentStoreId}/project/${DEMO_PROJECT_ID}`;
  await page.goto(`${projectUrl}/env/${DEMO_ENV_ID}`);
  await expect(
    activePage(page).getByTestId('environment-identity'),
  ).toContainText(`Environment ID: ${DEMO_ENV_ID}`, { timeout: 15_000 });
  await page.goto(`${projectUrl}/variables`);
  await expect(
    activePage(page).getByText('Add a context variable', { exact: true }),
  ).toBeVisible({ timeout: 15_000 });

  const choose = async (label: string, option: string): Promise<void> => {
    await activePage(page).locator(`ion-select[label="${label}"]`).click();
    await page
      .locator('ion-popover')
      .getByText(option, { exact: true })
      .click();
  };
  await choose('Entity', CUSTOMER_ENTITY);
  await choose('Field', 'ID');
  await choose('Condition', '==');
  await choose('Cohort role', options.role);
  await choose('Context layer', options.layerKind);
  await activePage(page)
    .locator('ion-input[label="Layer ID"] input')
    .fill(options.layerId);
  await activePage(page)
    .locator('ion-input[label="Value"] input')
    .fill(options.value);
  await activePage(page)
    .locator('.investigation-context-page__form ion-button', {
      hasText: 'Add',
    })
    .click();
  await expect(
    activePage(page).getByText(`${options.layerKind}:${options.layerId}`, {
      exact: false,
    }),
  ).toBeVisible();
}

/** Adds one canonical context variable through the /variables form (no layer, no role). */
async function addCondition(
  page: Page,
  agentStoreId: string,
  entry: { field: string; condition: string; value: string },
): Promise<void> {
  const projectUrl = `/store/${agentStoreId}/project/${DEMO_PROJECT_ID}`;
  // Visit the environment page first, exactly as addNamedOverlay does: the basket is
  // keyed by project + environment + security context, and /variables opened cold has
  // no environment, so an added variable is not stored and the list stays empty.
  await page.goto(`${projectUrl}/env/${DEMO_ENV_ID}`);
  await expect(
    activePage(page).getByTestId('environment-identity'),
  ).toContainText(`Environment ID: ${DEMO_ENV_ID}`, { timeout: 15_000 });
  await page.goto(`${projectUrl}/variables`);
  await expect(
    activePage(page).getByText('Add a context variable', { exact: true }),
  ).toBeVisible({ timeout: 15_000 });
  const choose = async (label: string, option: string): Promise<void> => {
    await activePage(page).locator(`ion-select[label="${label}"]`).click();
    await page
      .locator('ion-popover')
      .getByText(option, { exact: true })
      .click();
  };
  await choose('Entity', CUSTOMER_ENTITY);
  await choose('Field', entry.field);
  await choose('Condition', entry.condition);
  // in/like switch the Value input to type=text (it is type=number for an integer
  // field); wait for that re-render before typing a list or a pattern.
  const valueInput = activePage(page).locator('ion-input[label="Value"] input');
  await expect(valueInput).toHaveAttribute('type', 'text');
  await valueInput.fill(entry.value);
  await activePage(page)
    .locator('.investigation-context-page__form ion-button', {
      hasText: 'Add',
    })
    .click();
}

test.describe('Incidentius Task 3 — real persisted Houston journey', () => {
  test('creates through stale-context recovery, opens server detail, cold reloads, and remains listed', async ({
    incidentAgentServer,
    page,
  }) => {
    const agentStoreId = incidentAgentServer.storeId;
    const agentOrigin = `http://${incidentAgentServer.host}:${incidentAgentServer.port}`;
    const scope = new URLSearchParams({
      agent: agentStoreId,
      storeId: DEMO_PROJECT_ID,
      project: DEMO_PROJECT_ID,
      environment: DEMO_ENV_ID,
    });
    const listUrl = `/incidents?${scope.toString()}`;
    const title = `Houston journey worker ${test.info().workerIndex}`;
    const description = 'Persisted by the real released datatug-cli agent.';

    const initialInfoResponse = page.waitForResponse(
      (response) =>
        response.url() === `${agentOrigin}/datatug/agent-info` && response.ok(),
    );
    const initialListResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        response.url().startsWith(`${agentOrigin}/datatug/incidents?`) &&
        response.ok(),
    );
    await page.goto(listUrl);
    const initialInfo = await initialInfoResponse;
    await initialListResponse;

    const initialSecurityContextId = String(
      ((await initialInfo.json()) as { securityContextId?: unknown })
        .securityContextId,
    );
    expect(initialSecurityContextId).toMatch(/^[a-f0-9]{32}$/);
    await expect(activePage(page).getByRole('heading', { name: 'Follow the evidence. Find the cause.' })).toBeVisible();

    await activePage(page)
      .getByRole('link', { name: 'Report an incident' })
      .click();
    await expect(page).toHaveURL(/\/incidents\/new\?/);
    await activePage(page)
      .getByTestId('incident-title-input')
      .locator('input')
      .fill(title);
    await activePage(page)
      .getByTestId('incident-description-input')
      .locator('textarea')
      .fill(description);

    await incidentAgentServer.restart();

    const staleResponsePromise = page.waitForResponse(
      (response) =>
        isIncidentCreateResponse(response, agentOrigin) &&
        response.status() === 409,
    );
    const refreshedInfoPromise = page.waitForResponse(
      (response) =>
        response.url() === `${agentOrigin}/datatug/agent-info` && response.ok(),
    );
    const createdResponsePromise = page.waitForResponse(
      (response) =>
        isIncidentCreateResponse(response, agentOrigin) &&
        response.status() === 201,
    );

    await activePage(page)
      .getByRole('button', { name: 'Create incident' })
      .click();

    const staleResponse = await staleResponsePromise;
    const staleBody = (await staleResponse.json()) as {
      error?: { code?: unknown };
    };
    expect(staleBody.error?.code).toBe('STALE_CONTEXT');
    const staleRequest = staleResponse.request().postDataJSON() as {
      mutationId?: unknown;
    };
    expect(staleRequest.mutationId).toEqual(expect.any(String));
    expect(String(staleRequest.mutationId)).not.toHaveLength(0);

    const refreshedInfo = await refreshedInfoPromise;
    const refreshedSecurityContextId = String(
      ((await refreshedInfo.json()) as { securityContextId?: unknown })
        .securityContextId,
    );
    expect(refreshedSecurityContextId).toMatch(/^[a-f0-9]{32}$/);
    expect(refreshedSecurityContextId).not.toBe(initialSecurityContextId);

    const createdResponse = await createdResponsePromise;
    const createdBody = (await createdResponse.json()) as {
      incident?: { ref?: { storeId?: unknown; incidentId?: unknown } };
    };
    const retriedRequest = createdResponse.request().postDataJSON() as {
      mutationId?: unknown;
    };
    expect(retriedRequest.mutationId).toBe(staleRequest.mutationId);
    expect(createdBody.incident?.ref?.storeId).toBe(DEMO_PROJECT_ID);
    expect(createdBody.incident?.ref?.incidentId).toBe('INC-1');

    await expect(page).toHaveURL(
      new RegExp(`/incidents/${DEMO_PROJECT_ID}/INC-1\\?`),
    );
    await expect(
      activePage(page).getByRole('heading', { name: title }),
    ).toBeVisible();
    await expect(
      activePage(page).getByRole('paragraph').filter({ hasText: description }),
    ).toBeVisible();
    await expect(
      activePage(page).getByRole('heading', { name: 'Timeline' }),
    ).toBeVisible();
    await expect(activePage(page).getByText('incident.created')).toBeVisible();
    await expect(
      activePage(page).getByRole('heading', { name: 'Status', exact: true }),
    ).toBeVisible();
    await expect(
      activePage(page).getByRole('heading', { name: 'Participants' }),
    ).toBeVisible();

    const detailPage = page.locator('sneat-datatug-incident-detail');
    const recordPage = page.locator('sneat-datatug-incident-resolution-record');
    const recordDetailResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        response.url().startsWith(`${agentOrigin}/datatug/incidents/INC-1?`) &&
        response.ok(),
    );
    const recordEventsResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        response
          .url()
          .startsWith(`${agentOrigin}/datatug/incidents/INC-1/events?`) &&
        response.ok(),
    );
    await detailPage
      .locator('ion-button', { hasText: 'Resolution Record' })
      .click();
    await recordDetailResponse;
    await recordEventsResponse;
    await expect(page).toHaveURL(
      new RegExp(`/incidents/${DEMO_PROJECT_ID}/INC-1/record\\?`),
    );
    await expect(
      recordPage.locator('ion-title', { hasText: 'Resolution Record' }),
    ).toBeVisible();
    await expect(
      recordPage.getByRole('heading', { name: title }),
    ).toBeVisible();

    await recordPage
      .locator('ion-button', { hasText: 'Back to incident' })
      .click();
    await expect(page).toHaveURL(
      new RegExp(`/incidents/${DEMO_PROJECT_ID}/INC-1\\?`),
    );
    await expect(
      detailPage.getByRole('heading', { name: title }),
    ).toBeVisible();

    const coldDetailResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        response.url().startsWith(`${agentOrigin}/datatug/incidents/INC-1?`) &&
        response.ok(),
    );
    const coldEventsResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        response
          .url()
          .startsWith(`${agentOrigin}/datatug/incidents/INC-1/events?`) &&
        response.ok(),
    );
    await page.reload();
    await coldDetailResponse;
    await coldEventsResponse;
    await expect(
      activePage(page).getByRole('heading', { name: title }),
    ).toBeVisible();
    await expect(
      activePage(page).getByRole('paragraph').filter({ hasText: description }),
    ).toBeVisible();
    await expect(activePage(page).getByText('incident.created')).toBeVisible();

    await activePage(page)
      .getByTestId('incident-compare-query')
      .locator('input')
      .fill('customer-invoices');
    const compareResponsePromise = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        response.url() === `${agentOrigin}/datatug/compare`,
    );
    await activePage(page).getByTestId('incident-compare-run').click();
    const compareResponse = await compareResponsePromise;
    const compareRequest = compareResponse.request().postDataJSON() as {
      queryId?: unknown;
      mutationId?: unknown;
      left?: { kind?: unknown; cohortRole?: unknown; storeId?: unknown };
      right?: { kind?: unknown; cohortRole?: unknown };
      incident?: { incidentId?: unknown };
    };
    expect(compareRequest).toMatchObject({
      queryId: 'customer-invoices',
      mutationId: expect.any(String),
      left: { kind: 'facts', storeId: 'local', cohortRole: 'affected' },
      right: { kind: 'facts', cohortRole: 'control' },
      incident: { incidentId: 'INC-1' },
    });
    await expect(
      activePage(page).getByTestId('incident-compare-panel'),
    ).toContainText(
      /Matching|no current-policy-visible facts|native field IN|SOURCE_UNAVAILABLE|the incident has no|saved query/i,
    );

    const persistedListResponse = page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        response.url().startsWith(`${agentOrigin}/datatug/incidents?`) &&
        response.ok(),
    );
    await page.goto(listUrl);
    await persistedListResponse;
    await expect(activePage(page).getByText(title)).toBeVisible();
  });
});

test.describe('Incidentius Task 4 — real context overlay decisions', () => {
  test('creates a named overlay and carries it into the real incident form', async ({
    incidentAgentServer,
    page,
  }, testInfo) => {
    await addNamedOverlay(page, incidentAgentServer.storeId);
    await expect(
      activePage(page).getByText('Use for runs', { exact: true }),
    ).toBeVisible();
    await activePage(page)
      .getByText('hypothesis:H17', { exact: false })
      .scrollIntoViewIfNeeded();
    await activePage(page).screenshot({
      path: testInfo.outputPath('incidentius-task4-context-overlay.png'),
    });

    await activePage(page).getByTestId('make-incident').click();
    await expect(page).toHaveURL(/\/incidents\/new\?/);
    await expect(
      activePage(page).getByTestId('incident-context-fact-count'),
    ).toContainText('1 enabled Investigation Context fact');
  });

  test('adds an `in` and a `like` context variable and lists both readably', async ({
    incidentAgentServer,
    page,
  }) => {
    await addCondition(page, incidentAgentServer.storeId, {
      field: 'ID',
      condition: 'in',
      value: '1, 2, 3',
    });
    await expect(
      activePage(page).getByText(`${CUSTOMER_ENTITY}.ID in (1, 2, 3)`, {
        exact: false,
      }),
    ).toBeVisible();
    // Like is offered for the text-typed Email field only.
    await activePage(page).locator('ion-select[label="Field"]').click();
    await page
      .locator('ion-popover')
      .getByText('Email', { exact: true })
      .click();
    await activePage(page).locator('ion-select[label="Condition"]').click();
    await page
      .locator('ion-popover')
      .getByText('like', { exact: true })
      .click();
    await activePage(page)
      .locator('ion-input[label="Value"] input')
      .fill('%@example.com');
    await activePage(page)
      .locator('.investigation-context-page__form ion-button', {
        hasText: 'Add',
      })
      .click();
    await expect(
      activePage(page).getByText(
        `${CUSTOMER_ENTITY}.Email like '%@example.com'`,
        {
          exact: false,
        },
      ),
    ).toBeVisible();
    await expect(
      activePage(page).getByText(`${CUSTOMER_ENTITY}.ID in (1, 2, 3)`, {
        exact: false,
      }),
    ).toBeVisible();
  });

  test('promotes and rejects named overlays through real idempotent append events and keeps both after reload', async ({
    incidentAgentServer,
    page,
  }) => {
    const agentStoreId = incidentAgentServer.storeId;
    const agentOrigin = `http://${incidentAgentServer.host}:${incidentAgentServer.port}`;
    await addNamedOverlay(page, agentStoreId);
    await addNamedOverlay(page, agentStoreId, {
      role: 'healthy_control',
      layerKind: 'question',
      layerId: 'compare / EU west',
      value: '12',
    });

    await activePage(page).getByTestId('make-incident').click();
    await expect(page).toHaveURL(/\/incidents\/new\?/);
    await expect(
      activePage(page).getByTestId('incident-context-fact-count'),
    ).toContainText('2 enabled Investigation Context facts');
    const title = `Overlay decision worker ${test.info().workerIndex}`;
    await activePage(page)
      .getByTestId('incident-title-input')
      .locator('input')
      .fill(title);

    const createResponsePromise = page.waitForResponse((response) =>
      isIncidentCreateResponse(response, agentOrigin),
    );
    await activePage(page)
      .getByRole('button', { name: 'Create incident' })
      .click();
    const createResponse = await createResponsePromise;
    expect(createResponse.status()).toBe(201);
    const createRequest = createResponse.request().postDataJSON() as {
      canonicalContext?: {
        facts?: Array<{ id?: string; role?: string; layer?: string }>;
      };
    };
    const attached = createRequest.canonicalContext?.facts?.find(
      (fact) => fact.layer === 'hypothesis:H17',
    );
    const rejected = createRequest.canonicalContext?.facts?.find(
      (fact) => fact.layer === 'question:compare / EU west',
    );
    expect(attached).toMatchObject({
      role: 'suspected',
      layer: 'hypothesis:H17',
    });
    expect(attached?.id).toEqual(expect.any(String));
    expect(rejected).toMatchObject({
      role: 'healthy_control',
      layer: 'question:compare / EU west',
    });

    await expect(
      activePage(page)
        .locator('ion-item', { hasText: 'hypothesis:H17' })
        .getByRole('button', { name: 'Promote as affected' }),
    ).toBeVisible({ timeout: 15_000 });
    const appendResponsePromise = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        response.url().startsWith(`${agentOrigin}/datatug/incidents/`) &&
        response.url().endsWith('/events'),
    );
    await activePage(page)
      .locator('ion-item', { hasText: 'hypothesis:H17' })
      .getByRole('button', { name: 'Promote as affected' })
      .click();
    const appendResponse = await appendResponsePromise;
    expect(appendResponse.ok()).toBe(true);
    const appendRequest = appendResponse.request().postDataJSON() as {
      mutationId?: unknown;
      expectedSeq?: unknown;
      event?: {
        type?: unknown;
        payload?: { fact?: { id?: unknown; layer?: unknown }; role?: unknown };
      };
    };
    expect(appendRequest).toMatchObject({
      mutationId: expect.any(String),
      expectedSeq: expect.any(Number),
      event: {
        type: 'context.fact.promoted',
        payload: {
          fact: { id: attached?.id, layer: 'hypothesis:H17' },
          role: 'affected',
        },
      },
    });
    await expect(
      activePage(page).getByText('Decided', { exact: true }),
    ).toBeVisible();
    await expect(
      activePage(page).getByText('context.fact.promoted', { exact: true }),
    ).toBeVisible();

    const rejectResponsePromise = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        response.url().startsWith(`${agentOrigin}/datatug/incidents/`) &&
        response.url().endsWith('/events'),
    );
    await activePage(page)
      .locator('ion-item', { hasText: 'question:compare / EU west' })
      .getByRole('button', { name: 'Reject' })
      .click();
    const rejectResponse = await rejectResponsePromise;
    expect(rejectResponse.ok()).toBe(true);
    const rejectRequest = rejectResponse.request().postDataJSON() as {
      mutationId?: unknown;
      event?: { type?: unknown; payload?: { layer?: unknown } };
    };
    expect(rejectRequest).toMatchObject({
      mutationId: expect.any(String),
      event: {
        type: 'context.fact.rejected',
        payload: { layer: 'question:compare / EU west' },
      },
    });
    const rejectedBody = (await rejectResponse.json()) as {
      event?: { id?: unknown; seq?: unknown };
      replayed?: unknown;
    };
    expect(rejectedBody.replayed).toBe(false);

    const replay = await page.evaluate(
      async ({ url, body, auth }) => {
        const response = await fetch(url, {
          method: 'POST',
          // A raw page fetch is not the app's HttpClient: it carries the agent's session token itself.
          headers: { 'content-type': 'application/json', ...auth },
          body: JSON.stringify(body),
        });
        return {
          status: response.status,
          body: (await response.json()) as {
            event?: { id?: unknown; seq?: unknown };
            replayed?: unknown;
          },
        };
      },
      {
        url: rejectResponse.url(),
        body: rejectRequest,
        auth: incidentAgentServer.authHeaders(),
      },
    );
    expect(replay.status).toBe(200);
    expect(replay.body).toMatchObject({
      event: {
        id: rejectedBody.event?.id,
        seq: rejectedBody.event?.seq,
      },
      replayed: true,
    });
    await expect(
      activePage(page).getByText('context.fact.rejected', { exact: true }),
    ).toBeVisible();
    await expect(
      activePage(page).getByText('Decided', { exact: true }),
    ).toHaveCount(2);

    await page.reload();
    await expect(
      activePage(page).getByText('Decided', { exact: true }),
    ).toHaveCount(2, {
      timeout: 15_000,
    });
    await expect(
      activePage(page).getByText('context.fact.promoted', { exact: true }),
    ).toBeVisible();
    await expect(
      activePage(page).getByText('context.fact.rejected', { exact: true }),
    ).toBeVisible();
    await expect(
      activePage(page).getByText('Decided', { exact: true }),
    ).toHaveCount(2);
  });
});
