import type { Page } from '@playwright/test';
import { expect, test } from './fixtures/checkout-test-buyer';
import { TEST_CHECKOUT_ORIGIN } from '../src/app/checkout/checkout-config.mjs';
import {
  assertPrivateProviderCaptureOff,
  existingSetupOnly,
} from './fixtures/checkout-provider-mode';

import {
  checkoutAppOrigin as origin,
  stripeCheckoutOrigin as stripeOrigin,
  installCheckoutProviderGuard,
  parseHostedTestSetupUrl,
} from './fixtures/checkout-provider-guard';

import {
  inspectHostedSetupForm,
  isExpectedHostedSetup,
  revealReceiptCardOnce,
  waitForStableReceipt,
} from './fixtures/checkout-provider-form';

test.skip(
  process.env['DATATUG_CHECKOUT_PROVIDER_TEST'] !== '1',
  'Deployed-provider checks require the explicit isolated TEST opt-in.',
);

const checkoutTest = existingSetupOnly ? test.skip : test;

const monthlyPlan = 'datatug-pro-monthly';
const annualPlan = 'datatug-pro-annual';
const proPeriod = process.env['DATATUG_CHECKOUT_TEST_PRO_PERIOD'] ?? 'monthly';
if (!existingSetupOnly && proPeriod !== 'monthly' && proPeriod !== 'annual') {
  throw new Error(
    'DATATUG_CHECKOUT_TEST_PRO_PERIOD must be monthly or annual.',
  );
}
const proSelection =
  proPeriod === 'annual'
    ? { id: annualPlan, routePeriod: 'yearly', amount: 19000 }
    : { id: monthlyPlan, routePeriod: 'monthly', amount: 1900 };
const configPath = '/v0/checkout/config';
const sessionPath = '/v0/checkout/session';
const statusPath = '/v0/checkout/session-status';

async function waitForUnpaidTestSetupForm(
  page: Page,
  hosted: URL,
  onStage?: (stage: string) => void,
  logReceiptDiagnostic?: (message: string) => void,
  settledReceiptInitialization?: () => number | undefined,
) {
  onStage?.('checking the hosted TEST URL');
  await page.waitForURL((url) => isExpectedHostedSetup(url, hosted));
  onStage?.('waiting for the TEST badge');
  await page
    .getByText(/^(Test Mode|Sandbox)$/i)
    .first()
    .waitFor({ state: 'visible' });
  let lastEvidence: string | undefined;
  async function observe() {
    const evidence = await inspectHostedSetupForm(
      page,
      hosted,
      Boolean(logReceiptDiagnostic),
    );
    if (logReceiptDiagnostic) {
      const current = `form trustedFrames=${evidence.trustedFrames} card=${evidence.visibleCard} cardScope=${evidence.cardScope} cardTab=${evidence.cardTab ? 'yes' : 'no'} action=${evidence.visibleAction} challenge=${evidence.challenge ? 'yes' : 'no'} details=${JSON.stringify(evidence.details)}`;
      if (current !== lastEvidence) logReceiptDiagnostic(current);
      lastEvidence = current;
    }
    return evidence;
  }
  if (settledReceiptInitialization) {
    onStage?.('waiting for the existing receipt Card control');
    await expect
      .poll(async () => {
        const evidence = await observe();
        return (
          evidence.visibleCard !== 'none' ||
          evidence.challenge ||
          evidence.details?.cardButton === true
        );
      })
      .toBe(true);
    const evidence = await observe();
    if (evidence.challenge)
      throw new Error('A challenge is visible on the TEST receipt.');
    if (evidence.visibleCard === 'none') {
      onStage?.('waiting for stable TEST setup initialization');
      await waitForStableReceipt(
        page,
        hosted,
        settledReceiptInitialization,
        logReceiptDiagnostic,
      );
      onStage?.('revealing the collapsed TEST Card control');
      const disclosure = await revealReceiptCardOnce(
        page,
        hosted,
        logReceiptDiagnostic,
      );
      logReceiptDiagnostic?.(`card disclosure=${disclosure}`);
    }
  }
  onStage?.('waiting for the card field');
  await expect.poll(async () => (await observe()).visibleCard).not.toBe('none');
  onStage?.('waiting for the Save button');
  await expect
    .poll(async () => {
      const evidence = await observe();
      return (
        evidence.visibleCard !== 'none' && evidence.visibleAction !== 'none'
      );
    })
    .toBe(true);
}

checkoutTest(
  'deployed TEST catalog and preflights enforce the Pro-only preview',
  async ({ request }) => {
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
      [monthlyPlan, 'month', 1900],
      [annualPlan, 'year', 19000],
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
        '/v0/checkout/purchase-options',
        'POST',
        'authorization,content-type',
        404,
        origin,
      ],
      [
        '/v0/checkout/space-service/quote',
        'POST',
        'authorization,content-type',
        404,
        origin,
      ],
      [
        '/v0/checkout/space-service/session',
        'POST',
        'authorization,content-type',
        404,
        origin,
      ],
      [
        '/v0/checkout/space-service/session-status',
        'GET',
        'authorization',
        404,
        origin,
      ],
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
  },
);

test.describe('Business preview hold', () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  checkoutTest(
    'Business shows Coming soon without starting a checkout session',
    async ({ page }) => {
      const guard = await installCheckoutProviderGuard(page, async () => false);
      const business = new URL(
        `/business/checkout?planID=datatug-business-usage-monthly&checkout=test&purchaseId=${crypto.randomUUID()}`,
        origin,
      );
      guard.allowDocument(business);
      await page.goto(business.href);
      await expect(page).toHaveTitle('DataTug Business — Coming soon');
      await expect(
        page.getByText('DataTug Business is coming soon.', { exact: true }),
      ).toBeVisible();
      await expect(
        page.getByRole('button', { name: 'Continue to payment', exact: true }),
      ).toHaveCount(0);
      guard.assertNoBlockedRequests();
    },
  );
});

checkoutTest(
  `Pro opens the real unpaid hosted TEST setup form (${proPeriod})`,
  async ({ page, signedInTestBuyer }) => {
    test.setTimeout(90000);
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
          JSON.stringify({
            site: 'datatug',
            plan: proSelection.id,
            mode: 'test',
          });
      sessionAttempts.push(approvedSession);
      return approvedSession && sessionAttempts.length === 1;
    });

    // Keep the hosted URL private, including on assertion failures. Only the
    // exact TEST setup document issued by the quote may be opened.
    let hosted: URL | undefined;
    const checkout = new URL(
      `/subscribe?plan=pro&period=${proSelection.routePeriod}&checkout=test`,
      origin,
    );
    signedInTestBuyer.allowDocument(checkout);
    let phase = 'requesting the selected Pro TEST session';
    let responseStatus: number | undefined;
    try {
      const [, quoteResponse] = await Promise.all([
        page.goto(checkout.href),
        page.waitForResponse(
          (response) =>
            response.url() === `${TEST_CHECKOUT_ORIGIN}${sessionPath}` &&
            response.request().method() === 'POST',
        ),
      ]);
      responseStatus = quoteResponse.status();
      expect(responseStatus).toBe(200);
      phase = 'validating the selected Pro TEST quote';
      const quote = await quoteResponse.json();
      expect(quote.mode).toBe('test');
      expect(/^cs_test_[A-Za-z0-9]+$/.test(quote.sessionId ?? '')).toBe(true);
      expect(quote.accountKind).toBe('personal');
      expect(quote.amount?.currency).toBe('eur');
      expect(quote.amount?.list).toBe(proSelection.amount);
      expect(quote.amount?.due).toBe(proSelection.amount);
      expect(quote.amount?.taxIncluded).toBe(true);

      hosted = parseHostedTestSetupUrl(
        quote.url ?? quote.checkoutUrl,
        quote.sessionId,
      );
      if (
        !hosted ||
        (quote.url && quote.checkoutUrl && quote.url !== quote.checkoutUrl)
      ) {
        throw new Error('Invalid TEST setup URL.');
      }
      signedInTestBuyer.allowDocument(hosted);
    } catch {
      await page.close().catch(() => undefined);
      const status =
        responseStatus === undefined ? '' : ` (HTTP ${responseStatus})`;
      throw new Error(`The Pro TEST smoke failed while ${phase}${status}.`);
    }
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

    phase = 'opening the hosted TEST document';
    responseStatus = undefined;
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
      responseStatus = document.status();
      if (!document.ok())
        throw new Error('Stripe Checkout document did not load');
      phase = 'locating the unpaid TEST form';
      await waitForUnpaidTestSetupForm(page, hosted);
    } catch {
      const status =
        responseStatus === undefined ? '' : ` (HTTP ${responseStatus})`;
      throw new Error(`The Pro TEST smoke failed while ${phase}${status}.`);
    } finally {
      await page.close();
    }
    expect(sessionAttempts).toEqual([true]);
    // The flow stops at the real unpaid form before card entry or confirmation.
  },
);

test.describe('Existing unpaid hosted TEST setup', () => {
  const privateUrl = process.env['DATATUG_CHECKOUT_TEST_EXISTING_SETUP_URL'];
  const sessionId = process.env['DATATUG_CHECKOUT_TEST_EXISTING_SETUP_SESSION'];
  test.skip(
    !existingSetupOnly,
    'Requires a private, pre-existing unpaid TEST setup URL and session ID.',
  );
  test.use({ storageState: { cookies: [], origins: [] } });

  test('an existing unpaid TEST setup form is visible without a new checkout', async ({
    page,
    trace,
    video,
    screenshot,
  }, testInfo) => {
    assertPrivateProviderCaptureOff({ trace, video, screenshot }, testInfo);
    let phase = 'validating the existing TEST setup document';
    const logReceiptDiagnostic = (message: string) =>
      console.log(`[TEST receipt] ${message}`);
    const reportStage = (stage: string) => {
      phase = stage;
      logReceiptDiagnostic(stage);
    };
    try {
      const hosted = parseHostedTestSetupUrl(privateUrl, sessionId);
      if (!hosted) throw new Error('Invalid existing TEST setup URL.');
      const guard = await installCheckoutProviderGuard(
        page,
        async () => false,
        logReceiptDiagnostic,
      );
      guard.allowDocument(hosted);
      reportStage('opening the existing TEST setup document');
      const response = await page.goto(hosted.href);
      if (response)
        logReceiptDiagnostic(`main document HTTP ${response.status()}`);
      if (!response?.ok())
        throw new Error('Unable to open the existing TEST setup document.');
      await waitForUnpaidTestSetupForm(
        page,
        hosted,
        reportStage,
        logReceiptDiagnostic,
        guard.settledSetupInitialization,
      );
      logReceiptDiagnostic('visible unpaid TEST form verified');
      await page.close();
      reportStage('checking the read-only browser guard');
      guard.assertNoBlockedRequests();
    } catch {
      await page.close().catch(() => undefined);
      throw new Error(
        `The existing unpaid TEST setup check failed while ${phase}.`,
      );
    }
  });
});

test.describe('Paid TEST return', () => {
  test.skip(
    () =>
      existingSetupOnly || !process.env['DATATUG_CHECKOUT_TEST_RETURN_SESSION'],
    'Requires an existing paid TEST session; this case never creates a payment.',
  );

  test('an existing paid Pro TEST return reconciles without creating another session', async ({
    page,
    signedInTestBuyer,
  }) => {
    test.setTimeout(120000);
    const sessionId = process.env['DATATUG_CHECKOUT_TEST_RETURN_SESSION'];
    if (!sessionId) throw new Error('Missing existing paid TEST session');
    expect(/^cs_test_[A-Za-z0-9]+$/.test(sessionId)).toBe(true);
    signedInTestBuyer.allowCheckout((request) => {
      const url = new URL(request.url());
      if (request.method() !== 'GET') return false;
      return (
        url.searchParams.get('site') === 'datatug' &&
        url.searchParams.get('mode') === 'test' &&
        (url.pathname === configPath ||
          (url.pathname === statusPath &&
            url.searchParams.get('session_id') === sessionId))
      );
    });
    let readyPlan: string | undefined;
    let ready = false;
    let invalidStatus = false;
    page.on('response', async (response) => {
      const url = new URL(response.url());
      if (
        url.origin !== TEST_CHECKOUT_ORIGIN ||
        url.pathname !== statusPath ||
        url.searchParams.get('session_id') !== sessionId ||
        response.request().method() !== 'GET'
      )
        return;

      try {
        const status = await response.json();
        if (
          response.status() !== 200 ||
          status.mode !== 'test' ||
          status.status !== 'complete'
        ) {
          invalidStatus = true;
        } else if (status.ready === true) {
          readyPlan = status.plan;
          ready = true;
        }
      } catch {
        invalidStatus = true;
      }
    });

    let phase = 'opening the return page';
    try {
      const returnPage = new URL(
        `/pricing/return?mode=test&session_id=${encodeURIComponent(sessionId)}`,
        origin,
      );
      signedInTestBuyer.allowDocument(returnPage);
      await page.goto(returnPage.href);
      phase = 'reading the paid TEST session status';
      const retry = page.getByRole('button', {
        name: 'Check again',
        exact: true,
      });
      // Automatic polling can complete reconciliation before a manual retry is
      // offered. Keep observing both paths for the same TEST session.
      await expect
        .poll(
          async () => {
            if (invalidStatus) return 'invalid';
            if (ready) return 'ready';
            if ((await retry.isVisible()) && (await retry.isEnabled())) {
              try {
                await retry.click({ timeout: 1000 });
              } catch {
                if ((await retry.isVisible()) && (await retry.isEnabled())) {
                  throw new Error('Unable to request another status check.');
                }
              }
            }
            return invalidStatus ? 'invalid' : ready ? 'ready' : 'pending';
          },
          { timeout: 90000, intervals: [1000, 2000, 5000] },
        )
        .toBe('ready');

      phase = 'checking the reconciled return';
      expect([monthlyPlan, annualPlan].includes(readyPlan ?? '')).toBe(true);
      await expect(
        page.getByText(
          'Test checkout complete. This does not activate a live Pro plan.',
          { exact: true },
        ),
      ).toBeVisible();
      await expect(page.locator('ion-menu')).toBeHidden();
      expect(invalidStatus).toBe(false);
    } catch {
      await page.close().catch(() => undefined);
      // The guarded navigation and Playwright's own errors can include the
      // private return URL. Discard them after closing the page.
      throw new Error(`The paid TEST return failed while ${phase}.`);
    }
  });
});
