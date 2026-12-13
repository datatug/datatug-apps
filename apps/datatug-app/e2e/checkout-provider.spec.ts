import { expect, test } from './fixtures/checkout-test-buyer';
import { TEST_CHECKOUT_ORIGIN } from '../src/app/checkout/checkout-config.mjs';

const origin = 'http://datatug.localhost:4328';

test.skip(
  process.env['DATATUG_CHECKOUT_PROVIDER_TEST'] !== '1',
  'Deployed-provider checks require the explicit isolated TEST opt-in.',
);

const planID = 'datatug-pro-monthly';
const stripeOrigin = 'https://checkout.stripe.com';
const configPath = '/v0/checkout/config';
const sessionPath = '/v0/checkout/session';
const statusPath = '/v0/checkout/session-status';

test('deployed TEST catalog and preflights enforce the Pro-only preview', async ({
  request,
}) => {
  const response = await request.get(
    `${TEST_CHECKOUT_ORIGIN}${configPath}?site=datatug&mode=test`,
    { headers: { Origin: origin }, maxRedirects: 0 },
  );
  expect(response.status()).toBe(200);
  expect(response.headers()['access-control-allow-origin']).toBe(origin);
  const config = await response.json();
  expect(config.site).toBe('datatug');
  expect(config.mode).toBe('test');
  expect(/^pk_test_.+$/.test(config.publishableKey ?? '')).toBe(true);
  expect(config.plans).toHaveLength(2);
  for (const [id, interval, amount] of [
    [planID, 'month', 1900],
    ['datatug-pro-annual', 'year', 19000],
  ] as const) {
    expect(config.plans).toContainEqual(
      expect.objectContaining({
        id,
        family: 'datatug',
        tier: 'pro',
        interval,
        accountKind: 'personal',
        accountRequired: true,
        amount,
        amounts: { eur: amount },
        currency: 'eur',
        taxIncluded: true,
        perSeat: false,
        trialDays: 0,
      }),
    );
  }

  for (const [path, method, headers, expectedStatus, requestOrigin] of [
    [configPath, 'GET', '', 204, origin],
    [sessionPath, 'POST', 'authorization,content-type', 204, origin],
    [statusPath, 'GET', 'authorization', 204, origin],
    [
      '/v0/checkout/purchase-setup',
      'POST',
      'authorization,content-type',
      404,
      origin,
    ],
    ['/v0/checkout/purchase-options', 'GET', 'authorization', 404, origin],
    [
      sessionPath,
      'POST',
      'authorization,content-type',
      404,
      'https://unapproved.invalid',
    ],
  ] as const) {
    const preflight = await request.fetch(`${TEST_CHECKOUT_ORIGIN}${path}`, {
      method: 'OPTIONS',
      maxRedirects: 0,
      headers: {
        Origin: requestOrigin,
        'Access-Control-Request-Method': method,
        ...(headers ? { 'Access-Control-Request-Headers': headers } : {}),
      },
    });
    const label = `TEST preflight for ${method} ${path} from ${requestOrigin}`;
    expect(preflight.status(), label).toBe(expectedStatus);
    const allowed = preflight.headers();
    if (expectedStatus === 404) {
      expect(allowed['access-control-allow-origin'], label).toBeUndefined();
      continue;
    }
    expect(allowed['access-control-allow-origin'], label).toBe(origin);
    expect(
      allowed['access-control-allow-methods']?.split(/,\s*/),
      label,
    ).toContain(method);
    if (headers) {
      expect(
        allowed['access-control-allow-headers']?.toLowerCase().split(/,\s*/),
        label,
      ).toEqual(expect.arrayContaining(headers.split(',')));
    }
  }
});

test.describe('Business preview hold', () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test('Business shows Coming soon without starting a checkout session', async ({
    page,
  }) => {
    const checkoutRequests: string[] = [];
    await page.route(
      /\/v0\/checkout\/|\/\/checkout\.stripe\.com\//,
      async (route) => {
        checkoutRequests.push(new URL(route.request().url()).pathname);
        await route.abort();
      },
    );
    await page.goto(
      `/business/checkout?planID=datatug-business-usage-monthly&checkout=test&purchaseId=${crypto.randomUUID()}`,
    );
    await expect(page).toHaveTitle('DataTug Business — Coming soon');
    await expect(
      page.getByText('DataTug Business is coming soon.', { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Continue to payment', exact: true }),
    ).toHaveCount(0);
    expect(checkoutRequests).toEqual([]);
  });
});

test('Pro opens the real unpaid hosted TEST setup form', async ({
  page,
  signedInTestBuyer,
}) => {
  const sessionAttempts: boolean[] = [];
  signedInTestBuyer.allowCheckout((request) => {
    const url = new URL(request.url());
    if (url.pathname === configPath)
      return (
        request.method() === 'GET' && url.search === '?site=datatug&mode=test'
      );

    const approvedSession =
      url.pathname === sessionPath &&
      url.search === '' &&
      request.method() === 'POST' &&
      request.postData() ===
        JSON.stringify({ site: 'datatug', plan: planID, mode: 'test' });
    sessionAttempts.push(approvedSession);
    return approvedSession && sessionAttempts.length === 1;
  });

  // Keep the hosted URL private, including on assertion failures. Only the
  // exact TEST setup document issued by the quote may be opened.
  let hosted: URL | undefined;
  await page.route('https://checkout.stripe.com/**', async (route) => {
    const request = route.request();
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      const expected = hosted ? new URL(hosted.href) : undefined;
      if (expected) expected.hash = '';
      if (request.method() !== 'GET' || request.url() !== expected?.href) {
        await route.abort();
        return;
      }
    }
    await route.continue();
  });

  const [, quoteResponse] = await Promise.all([
    page.goto('/subscribe?plan=pro&period=monthly&checkout=test'),
    page.waitForResponse(
      (response) =>
        response.url() === `${TEST_CHECKOUT_ORIGIN}${sessionPath}` &&
        response.request().method() === 'POST',
    ),
  ]);
  expect(quoteResponse.status()).toBe(200);
  const quote = await quoteResponse.json();
  expect(quote.mode).toBe('test');
  const testSession = /^cs_test_[A-Za-z0-9]+$/.test(quote.sessionId ?? '');
  expect(testSession, 'The quote identifies a TEST session').toBe(true);
  expect(quote.accountKind).toBe('personal');
  expect(quote.amount?.currency).toBe('eur');
  expect(quote.amount?.list).toBe(1900);
  expect(quote.amount?.due).toBe(1900);
  expect(quote.amount?.taxIncluded).toBe(true);
  try {
    const candidate = new URL(quote.url ?? quote.checkoutUrl);
    if (
      candidate.origin === stripeOrigin &&
      !candidate.username &&
      !candidate.password &&
      (candidate.pathname === `/c/setup/${quote.sessionId}` ||
        candidate.pathname === `/c/pay/${quote.sessionId}`) &&
      (!quote.url || !quote.checkoutUrl || quote.url === quote.checkoutUrl)
    )
      hosted = candidate;
  } catch {
    // Invalid provider URLs fail below with no response data in the error.
  }
  expect(
    !!hosted,
    'The quote includes a hosted Stripe TEST setup URL for its session',
  ).toBe(true);
  await expect(page.locator('sneat-auth-panel')).toBeHidden();
  await expect(page.locator('ion-menu')).toBeHidden();
  await expect(page.locator('#business-destination')).toHaveCount(0);
  const continueButton = page.getByRole('button', {
    name: 'Continue to payment',
    exact: true,
  });
  await expect(continueButton).toBeDisabled();
  await page
    .getByLabel(
      'I understand this is early access and my subscription starts now.',
    )
    .check();

  try {
    const [document] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.request().isNavigationRequest() &&
          response.frame() === page.mainFrame() &&
          new URL(response.url()).origin === stripeOrigin &&
          new URL(response.url()).pathname === hosted?.pathname,
      ),
      continueButton.click(),
    ]);
    if (!document.ok())
      throw new Error('Stripe Checkout document did not load');
    await page.waitForURL(
      (url) => url.origin === stripeOrigin && url.pathname === hosted?.pathname,
    );
    await page
      .getByText(/^(Test Mode|Sandbox)$/i)
      .first()
      .waitFor({ state: 'visible' });
    await page
      .locator('input[autocomplete="cc-number"]')
      .waitFor({ state: 'visible' });
    await page
      .getByRole('button', { name: /^(Save|Save card|Save payment method)$/i })
      .waitFor({ state: 'visible' });
  } catch {
    throw new Error(
      'The hosted Stripe TEST setup form did not open for the quoted session.',
    );
  } finally {
    await page.close();
  }
  expect(sessionAttempts).toEqual([true]);
  // The flow stops at the real unpaid form before card entry or confirmation.
});

test.describe('Paid TEST return', () => {
  test.skip(
    () => !process.env['DATATUG_CHECKOUT_TEST_RETURN_SESSION'],
    'Requires an existing paid TEST session; this case never creates a payment.',
  );

  test('an existing paid TEST return reconciles without creating another session or changing its space', async ({
    page,
    signedInTestBuyer,
  }) => {
    test.setTimeout(120000);
    const sessionId = process.env['DATATUG_CHECKOUT_TEST_RETURN_SESSION'];
    if (!sessionId) throw new Error('Missing existing paid TEST session');
    expect(/^cs_test_[A-Za-z0-9]+$/.test(sessionId)).toBe(true);
    const writes: string[] = [];
    signedInTestBuyer.allowCheckout((request) => {
      const url = new URL(request.url());
      if (request.method() !== 'GET') {
        writes.push(request.method());
        return false;
      }
      return (
        url.searchParams.get('site') === 'datatug' &&
        url.searchParams.get('mode') === 'test' &&
        (url.pathname === configPath ||
          (url.pathname === statusPath &&
            url.searchParams.get('session_id') === sessionId))
      );
    });
    const statusResponse = page.waitForResponse(
      (response) =>
        new URL(response.url()).origin === TEST_CHECKOUT_ORIGIN &&
        new URL(response.url()).pathname === statusPath &&
        response.request().method() === 'GET',
    );
    await page.goto(
      `/pricing/return?mode=test&session_id=${encodeURIComponent(sessionId)}`,
    );
    const response = await statusResponse;
    expect(response.status()).toBe(200);
    let status = await response.json();
    expect(status.mode).toBe('test');
    expect(status.status).toBe('complete');
    // A paid provider return can precede webhook projection. Exercise the
    // user's read-only recovery action instead of freezing the first response.
    await expect
      .poll(
        async () => {
          if (status.ready) return true;
          const retry = page.getByRole('button', {
            name: 'Check again',
            exact: true,
          });
          if (!(await retry.isVisible()) || !(await retry.isEnabled()))
            return false;
          const nextStatus = page.waitForResponse(
            (response) =>
              new URL(response.url()).origin === TEST_CHECKOUT_ORIGIN &&
              new URL(response.url()).pathname === statusPath &&
              response.request().method() === 'GET',
          );
          await retry.click();
          const response = await nextStatus;
          expect(response.status()).toBe(200);
          status = await response.json();
          expect(status.mode).toBe('test');
          expect(status.status).toBe('complete');
          return status.ready;
        },
        { timeout: 90000, intervals: [1000, 2000, 5000] },
      )
      .toBe(true);
    if (status.plan?.includes('business')) {
      expect(status.purchase?.paid).toBe(true);
      await expect(
        page.getByRole('heading', {
          name: status.purchase.setupRequired
            ? 'Your Business subscription is paid. Choose its space.'
            : 'Your Business space is ready',
        }),
      ).toBeVisible();
    } else {
      expect(['datatug-pro-monthly', 'datatug-pro-annual']).toContain(
        status.plan,
      );
      await expect(
        page.getByText('Test checkout complete.', { exact: false }),
      ).toBeVisible();
    }
    await expect(page.locator('ion-menu')).toBeHidden();
    expect(writes).toEqual([]);
  });
});
