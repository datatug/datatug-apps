import { expect, test } from './helpers/demodb-guard';
import { waitForAngularRoot } from './helpers/app-readiness';
import { installFakeGithub } from './helpers/fake-github';
import { demoProjectDeclaringLogs } from './helpers/log-sources-fixture';
import { SIGN_IN_BUTTON } from './helpers/sign-in-button';

const email = `cloud-logs-${crypto.randomUUID()}@example.test`;
const password = 'local-cloud-logs-fixture-password';
const authOrigin =
  process.env['DATATUG_LOGS_AUTH_ORIGIN'] ?? 'http://127.0.0.1:9099';
const firestoreOrigin =
  process.env['DATATUG_LOGS_FIRESTORE_ORIGIN'] ?? 'http://127.0.0.1:8180';
const projectID = 'demo-local-sneat-app';

test('signed-out direct visit redirects to login and preserves the hosted logs destination', async ({
  page,
}) => {
  await page.goto('/my/cloud-logs');
  // A cold document must bootstrap Angular before its auth guard can redirect.
  await expect(page.locator('sneat-datatug-root')).toHaveAttribute(
    'ng-version',
    /^\d/,
  );
  await expect(page).toHaveURL(/\/login#\/my\/cloud-logs$/);
  await expect(
    page.getByRole('heading', { name: 'Personal Google Cloud log views' }),
  ).toHaveCount(0);
});

test('malformed demo log entries explain and clear retained identifier filters', async ({
  page,
}) => {
  const requests: Array<{ url: string; body?: Record<string, unknown> }> = [];
  const fixture = demoProjectDeclaringLogs();
  test.info().attach('log-sources-fixture', { body: fixture.dir });
  await installFakeGithub(page, [
    { fullName: 'datatug/datatug-demo-project', dir: fixture.dir },
  ]);
  page.on('close', fixture.dispose);
  await page.route(
    'http://127.0.0.1:6832/v1/databases/northwind_evidence',
    async (route) => {
      await route.fulfill({
        status: 200,
        json: {
          id: 'northwind_evidence',
          collections: ['fulfillment_events'],
          capabilities: { query: true, write: false, read: false },
        },
      });
    },
  );
  await page.route(
    'http://127.0.0.1:6832/v1/databases/northwind_evidence/query',
    async (route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      requests.push({
        url: route.request().url(),
        body,
      });
      const where = (body['where'] ?? []) as Array<{ field: string }>;
      const hasIdentifierFilter = where.some(({ field }) =>
        ['order_id', 'correlation_id'].includes(field),
      );
      await route.fulfill({
        status: 200,
        json: {
          records: hasIdentifierFilter
            ? []
            : [
                {
                  key: 'fulfillment_events/malformed-entry',
                  data: {
                    severity: 'WARN',
                    service: 'carrier-gateway',
                    message: 'Malformed line without structured identifiers',
                    source_ref: 'file:abc:11:201',
                    raw: 'unparsed carrier warning',
                    parse_status: 'malformed',
                  },
                },
              ],
        },
      });
    },
  );
  await page.goto('/demo/logs?source=northwind-local&order=11039');
  await expect(
    page.getByRole('status').filter({ hasText: 'No entries matched' }),
  ).toBeVisible();
  // An ion-checkbox updates aria-checked after its re-render, which Playwright's check() verifies too early.
  const untimed = page.getByRole('checkbox', {
    name: /Include untimed or malformed entries/,
  });
  await untimed.click();
  await expect(untimed).toBeChecked();
  await expect(
    page.getByText(/Order ID, correlation, severity filters still apply/),
  ).toBeVisible();
  await expect(
    page.getByText(/Malformed entries may not contain those fields/),
  ).toBeVisible();
  expect(requests.at(-1)?.body).toMatchObject({
    where: expect.arrayContaining([
      { field: 'order_id', op: '==', value: '11039' },
    ]),
  });
  await page
    .getByRole('button', { name: 'Clear identifier and correlation filters' })
    .click();
  await page.getByRole('button', { name: 'Find evidence' }).click();
  await expect(page).toHaveURL(
    /\/demo\/logs\?source=northwind-local&collection=fulfillment_events&from=[^&]*&to=[^&]*&order=$/,
  );
  await expect.poll(() => requests.length).toBeGreaterThan(1);
  const where = (requests.at(-1)?.body?.['where'] ?? []) as Array<{
    field: string;
  }>;
  expect(
    where.some(({ field }) => ['order_id', 'correlation_id'].includes(field)),
  ).toBe(false);
  await page
    .getByRole('gridcell', {
      name: /Malformed line without structured identifiers/,
    })
    .click();
  await expect(page.locator('.entry-details')).toContainText('Not supplied');
  await expect(page.locator('.entry-details')).toContainText('malformed');
});

test('signed-in user connects, queries, removes a view and revokes the Google grant', async ({
  page,
}, testInfo) => {
  const seededUser = await page.request.post(
    `${authOrigin}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=e2e`,
    { data: { email, password, returnSecureToken: true } },
  );
  expect(seededUser.ok()).toBe(true);
  const { localId } = (await seededUser.json()) as { localId: string };
  const personalID = `personal_${localId}`;
  const userDocument = await page.request.patch(
    `${firestoreOrigin}/v1/projects/${projectID}/databases/(default)/documents/users/${localId}`,
    {
      data: {
        fields: {
          title: { stringValue: 'Cloud Logs Fixture' },
          email: { stringValue: email },
          emailIsVerified: { booleanValue: true },
          spaces: {
            mapValue: {
              fields: {
                [personalID]: {
                  mapValue: {
                    fields: {
                      title: { stringValue: 'Personal' },
                      type: { stringValue: 'personal' },
                      roles: {
                        arrayValue: {
                          values: [{ stringValue: 'owner' }],
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          spaceIDs: {
            arrayValue: { values: [{ stringValue: personalID }] },
          },
        },
      },
    },
  );
  expect(userDocument.ok()).toBe(true);
  const personalSpace = await page.request.patch(
    `${firestoreOrigin}/v1/projects/${projectID}/databases/(default)/documents/spaces/${personalID}`,
    {
      data: {
        fields: {
          title: { stringValue: 'Personal' },
          type: { stringValue: 'personal' },
          userIDs: {
            arrayValue: { values: [{ stringValue: localId }] },
          },
        },
      },
    },
  );
  expect(personalSpace.ok()).toBe(true);
  await page.goto('/checkout/sign-in?plan=pro&period=monthly&checkout=test');
  const checkout = page.locator(
    'datatug-checkout-page.ion-page:not(.ion-page-hidden):not(.ion-page-invisible):has([data-checkout-page="authentication"])',
  );
  await expect(checkout).toHaveCount(1);
  // Ionic routes pointer events through the segment-button host rather than
  // the nested button with role=tab (Playwright would be intercepted there).
  await checkout.locator('ion-segment-button[value="in"]').click();
  await expect(checkout.getByRole('tab', { name: 'Sign in' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await page.locator('ion-input[name="email"] input').fill(email);
  const passwordInput = page.locator(
    'ion-input[type="password"] input:not(.cloned-input)',
  );
  await expect(passwordInput).toBeVisible();
  await passwordInput.fill(password);
  await page.getByRole('button', { name: SIGN_IN_BUTTON }).click();
  await expect(
    // Scoped to the page: the side menu's auth card reads the same.
    page
      .locator('#main-content')
      .getByText(`Signed in as ${email}`, { exact: true }),
  ).toBeVisible({ timeout: 20_000 });

  const calls: Array<{
    method: string;
    path: string;
    body?: Record<string, unknown>;
  }> = [];
  let connected = false;
  let disconnected = false;
  let finished = false;
  let accessAllowed = false;
  let queryAccessAllowed = true;
  await page.route('**/v0/datatug/me/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const body =
      request.method() === 'POST'
        ? (request.postDataJSON() as Record<string, unknown>)
        : undefined;
    calls.push({ method: request.method(), path: url.pathname, body });
    if (!request.headers()['authorization']?.startsWith('Bearer ')) {
      await route.fulfill({ status: 401, json: { error: 'unauthorized' } });
      return;
    }
    if (
      request.method() === 'GET' &&
      url.pathname.endsWith('/me/log-connections')
    ) {
      if (!accessAllowed) {
        await route.fulfill({
          status: 403,
          json: { error: 'permission_denied' },
        });
        return;
      }
      await route.fulfill({
        status: 200,
        json: {
          grants: [
            {
              id: 'grant-1',
              email: 'investigator@example.test',
              state: disconnected ? 'revocation_pending' : 'active',
            },
            ...(finished
              ? [
                  {
                    id: 'grant-finished',
                    email: 'new-owner@example.test',
                    state: 'active',
                    previousRevocationUnconfirmed: true,
                  },
                ]
              : []),
          ],
          connections:
            connected && !disconnected
              ? [
                  {
                    id: 'view-1',
                    grantId: 'grant-1',
                    projectId: 'billing-prod',
                    logViewId:
                      'projects/billing-prod/locations/global/buckets/_Default/views/hosted',
                    active: true,
                  },
                ]
              : [],
        },
      });
      return;
    }
    if (
      request.method() === 'POST' &&
      url.pathname.endsWith('/me/google-log-grants/oauth/finish')
    ) {
      finished = true;
      await route.fulfill({
        status: 200,
        json: {
          id: 'grant-finished',
          email: 'new-owner@example.test',
          state: 'active',
          previousRevocationUnconfirmed: true,
        },
      });
      return;
    }
    if (
      request.method() === 'POST' &&
      url.pathname.endsWith('/me/log-connections') &&
      !url.pathname.endsWith('/query')
    ) {
      connected = true;
      await route.fulfill({
        status: 200,
        json: {
          id: 'view-1',
          grantId: 'grant-1',
          projectId: 'billing-prod',
          logViewId:
            'projects/billing-prod/locations/global/buckets/_Default/views/hosted',
          active: true,
        },
      });
      return;
    }
    if (
      request.method() === 'POST' &&
      url.pathname.endsWith('/me/log-connections/query')
    ) {
      if (!queryAccessAllowed) {
        await route.fulfill({
          status: 403,
          json: { error: 'permission_denied' },
        });
        return;
      }
      await route.fulfill({
        status: 200,
        json: {
          entries: [
            {
              timestamp: '2026-10-19T10:00:00Z',
              severity: 'ERROR',
              source: 'projects/billing-prod',
              message: 'Invoice request failed',
              orderId: 'order-4',
              correlationId: 'corr-9',
              service: 'billing-api',
              fields: { order_id: 'order-4', nested: { status: 'failed' } },
              raw: {
                jsonPayload: {
                  order_id: 'order-4',
                  detail: 'Synthetic failure evidence',
                  untrusted: '<img src=x onerror=alert(1)>',
                },
              },
              sourceRef: 'versioned:fixture:entry-1',
            },
          ],
          capped: true,
          morePossible: true,
        },
      });
      return;
    }
    if (
      request.method() === 'POST' &&
      url.pathname.endsWith('/me/log-connections/remove')
    ) {
      connected = false;
      await route.fulfill({ status: 200, json: { removed: true } });
      return;
    }
    if (
      request.method() === 'POST' &&
      url.pathname.endsWith('/me/google-log-grants/disconnect')
    ) {
      disconnected = true;
      await route.fulfill({
        status: 200,
        json: { state: 'revocation_pending' },
      });
      return;
    }
    await route.fulfill({ status: 404, json: { error: 'not_found' } });
  });

  await page.goto('/my/cloud-logs?receipt=untrusted-denied-return');
  await expect(page).toHaveURL(/\/my\?cloudLogsAccess=denied$/);
  await expect(
    page.getByText(
      /Your account does not have access to hosted Google Cloud Logs/,
    ),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Google Cloud log connections' }),
  ).toHaveCount(0);

  accessAllowed = true;
  await page.reload();
  await waitForAngularRoot(page);
  await expect(
    page.getByRole('link', { name: 'Google Cloud log connections' }),
  ).toBeVisible();

  await page.evaluate((uid) => {
    sessionStorage.setItem(
      'datatug:google-cloud-logs:finish-key',
      JSON.stringify({ uid, finishKey: 'K'.repeat(43) }),
    );
  }, localId);
  await page.goto(
    `/my/cloud-logs?googleLogs=complete&receipt=${'R'.repeat(43)}`,
  );
  await waitForAngularRoot(page);
  await expect(
    page.locator(
      'ion-router-outlet#main-content > sneat-datatug-cloud-logs-page.ion-page:not(.ion-page-hidden)',
    ),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/my\/cloud-logs$/);
  await expect(
    page
      .locator('article.account')
      .filter({ hasText: 'new-owner@example.test' })
      .getByText('new-owner@example.test', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(/Review Google Account access controls/),
  ).toBeVisible();
  expect(
    calls.find((call) =>
      call.path.endsWith('/me/google-log-grants/oauth/finish'),
    )?.body,
  ).toEqual({ receipt: 'R'.repeat(43), finishKey: 'K'.repeat(43) });
  expect(
    await page.evaluate(() =>
      sessionStorage.getItem('datatug:google-cloud-logs:finish-key'),
    ),
  ).toBeNull();

  await page.goto('/my/cloud-logs');
  await expect(
    page.getByText(/Review Google Account access controls/),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Personal Google Cloud log views' }),
  ).toBeVisible();
  await expect(
    page
      .locator('article.account')
      .filter({ hasText: 'investigator@example.test' })
      .getByText('investigator@example.test', { exact: true }),
  ).toBeVisible();
  await page
    .getByRole('textbox', { name: 'Google Cloud project ID' })
    .fill('billing-prod');
  await page
    .getByRole('textbox', { name: 'Full log view resource name' })
    .fill(
      'projects/billing-prod/locations/global/buckets/_Default/views/hosted',
    );
  await page.getByRole('button', { name: 'Probe and connect view' }).click();
  await expect(
    page.getByText(
      'projects/billing-prod/locations/global/buckets/_Default/views/hosted',
    ),
  ).toBeVisible();
  await page.getByRole('button', { name: 'View logs' }).click();
  await page.getByRole('textbox', { name: 'Order ID' }).fill('order-4');
  await page.getByRole('textbox', { name: 'Correlation ID' }).fill('corr-9');
  await page.getByRole('textbox', { name: 'Service' }).fill('billing-api');
  await page
    .getByRole('textbox', { name: 'From (RFC3339 UTC)' })
    .fill('2026-10-17T23:00:00Z');
  await page
    .getByRole('textbox', { name: 'To (RFC3339 UTC)' })
    .fill('2026-10-19T00:00:00Z');
  const queryCount = () =>
    calls.filter((call) => call.path.endsWith('/me/log-connections/query'))
      .length;
  const beforeInvalidWindow = queryCount();
  await page.getByRole('button', { name: 'Find evidence' }).click();
  await expect(page.locator('.timeline [role="alert"]')).toHaveText(
    'Choose a time range no longer than 24 hours.',
  );
  await expect(page.locator('.account [role="alert"]')).toContainText(
    'Google did not confirm revocation of an earlier grant',
  );
  expect(queryCount()).toBe(beforeInvalidWindow);
  await page
    .getByRole('textbox', { name: 'From (RFC3339 UTC)' })
    .fill('2026-10-18T00:00:00Z');
  await page
    .getByRole('textbox', { name: 'To (RFC3339 UTC)' })
    .fill('2026-10-19T00:00:00Z');
  queryAccessAllowed = false;
  await page.getByRole('button', { name: 'Find evidence' }).click();
  await expect(
    page.getByText(/Google denied Cloud Logging access to this view/),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry query' })).toBeVisible();
  queryAccessAllowed = true;
  await page.getByRole('button', { name: 'Retry query' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'result cap reached' }),
  ).toBeVisible();
  await page
    .getByRole('gridcell', { name: /Invoice request failed/ })
    .press('Enter');
  await expect(page.getByText('Synthetic failure evidence')).toBeVisible();
  await expect(page.locator('.details pre').last()).toContainText(
    '<img src=x onerror=alert(1)>',
  );
  await expect(page.locator('.details img')).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'Structured fields' }),
  ).toBeVisible();
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByRole('button', { name: 'Copy evidence reference' }).click();
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe('versioned:fixture:entry-1');
  const grid = page.getByRole('grid', {
    name: 'Cloud Logging entries',
    exact: true,
  });
  await expect(grid).toHaveAttribute('aria-describedby', 'cloud-log-grid-help');
  await expect(grid.locator('.ag-row').first()).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const messageCell = grid.getByRole('gridcell', {
    name: 'Invoice request failed',
    exact: true,
  });
  await messageCell.press('Space');
  await expect(grid.locator('.ag-row').first()).toHaveAttribute(
    'aria-selected',
    'false',
  );
  await expect(page.locator('.details')).toHaveCount(0);
  await messageCell.press('Space');
  await expect(grid.locator('.ag-row').first()).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.locator('.details')).toContainText(
    'Synthetic failure evidence',
  );
  await expect(grid.getByRole('columnheader')).toHaveText([
    'Timestamp',
    'Severity',
    'Service',
    'Source',
    'Message',
  ]);
  await grid.screenshot({
    path: testInfo.outputPath('cloud-log-grid-desktop.png'),
  });
  await page.setViewportSize({ width: 375, height: 812 });
  expect(
    await grid.evaluate((element) => element.getBoundingClientRect().right),
  ).toBeLessThanOrEqual(375);
  await grid.screenshot({
    path: testInfo.outputPath('cloud-log-grid-mobile.png'),
  });
  await expect(page.locator('a[href*="northwind"]')).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(
    page.getByText(/Record navigation requires a destination/),
  ).toBeVisible();
  const query = calls.find((call) =>
    call.path.endsWith('/me/log-connections/query'),
  )?.body;
  expect(query).toMatchObject({
    connectionId: 'view-1',
    orderId: 'order-4',
    correlationId: 'corr-9',
    service: 'billing-api',
  });
  expect(Object.keys(query ?? {}).sort()).toEqual([
    'connectionId',
    'correlationId',
    'from',
    'orderId',
    'service',
    'to',
  ]);

  await page.getByRole('button', { name: 'Remove view' }).click();
  await expect(page.getByText('No log views connected.')).toBeVisible();
  await page
    .locator('article.account')
    .filter({ hasText: 'investigator@example.test' })
    .getByRole('button', { name: 'Revoke Google access' })
    .click();
  await expect(
    page.getByText(/permissions for the shared Sneat app/),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Confirm revocation' }).click();
  await expect(
    page
      .getByRole('status')
      .filter({ hasText: 'revocation is being completed' }),
  ).toBeVisible();
  expect(calls.map((call) => call.path)).toContain(
    '/v0/datatug/me/log-connections',
  );
});

test.describe('hosted origin (REQ:logs-read-in-place)', () => {
  const HOSTED = 'https://hosted.datatug.test';

  /** Serves the app under a non-loopback origin, so the page behaves as it does on datatug.app. */
  async function openHosted(
    page: import('@playwright/test').Page,
    baseURL: string,
  ) {
    const fixture = demoProjectDeclaringLogs({ withShipping: true });
    page.on('close', fixture.dispose);
    await installFakeGithub(page, [
      { fullName: 'datatug/datatug-demo-project', dir: fixture.dir },
    ]);
    const local: string[] = [];
    page.on('request', (request) => {
      if (
        /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])[:/]/.test(request.url())
      )
        local.push(request.url());
    });
    await page.route('https://ovdb.demodb.dev/**', async (route) => {
      const url = route.request().url();
      if (url.endsWith('/query')) {
        await route.fulfill({ status: 200, json: { records: [] } });
      } else {
        await route.fulfill({
          status: 200,
          json: {
            id: 'shipping-logs',
            collections: ['baseline'],
            capabilities: { query: true, write: false, read: true },
          },
        });
      }
    });
    await page.route(`${HOSTED}/**`, async (route) => {
      const url = new URL(route.request().url());
      const response = await route.fetch({
        url: `${baseURL}${url.pathname}${url.search}`,
      });
      await route.fulfill({ response });
    });
    return local;
  }

  for (const path of [
    '/demo/logs?source=shipping-logs&order=11045',
    '/demo/logs?source=northwind-local&order=11039',
    '/demo/logs',
  ]) {
    test(`${path} sends no request to the visitor's machine`, async ({
      page,
      baseURL,
    }) => {
      const local = await openHosted(page, baseURL as string);
      const picker = page.locator('ion-select[label="Log source"]');
      await page.goto(`${HOSTED}${path}`);
      await expect(page.locator('main.evidence-page')).toBeVisible({
        timeout: 30_000,
      });
      await expect(
        page.getByRole('status').or(page.getByRole('alert')).first(),
      ).toBeVisible({ timeout: 30_000 });
      if (path.includes('northwind-local')) {
        await expect(page.getByRole('alert')).toContainText(
          'hosted app does not read it',
        );
      } else {
        await expect(picker.locator('ion-select-option')).toHaveText([
          'Shipping logs',
        ]);
      }
      await expect(page.getByText('local agent')).toHaveCount(0);
      await expect(page.locator('details.source-settings')).toHaveCount(0);
      expect(local).toEqual([]);
    });
  }
});
