import { expect, test, type Page, type Route } from '@playwright/test';
import { TEST_CHECKOUT_ORIGIN } from '../src/app/checkout/checkout-config.mjs';
import {
  dispatchVerifiedReceiptCard,
  inspectHostedSetupForm,
  revealReceiptCardOnce,
  waitForStableReceipt,
} from './fixtures/checkout-provider-form';
import {
  checkoutAppOrigin,
  installCheckoutProviderGuard,
  parseHostedTestSetupUrl,
} from './fixtures/checkout-provider-guard';

import {
  assertPrivateProviderDebugOff,
  existingSetupOnly,
} from './fixtures/checkout-provider-mode';

test.skip(
  existingSetupOnly,
  'Existing TEST setup mode runs only the hosted display check.',
);

test('provider guard blocks and counts rejected writes and redirects offline', async () => {
  expect(() => assertPrivateProviderDebugOff({})).not.toThrow();
  for (const flag of [
    'DEBUG',
    'PWDEBUG',
    'PWDEBUGIMPL',
    'NODE_DEBUG',
    'NODE_DEBUG_NATIVE',
  ]) {
    expect(() =>
      assertPrivateProviderDebugOff({ [flag]: 'privateDebugCanary' }),
    ).toThrow(
      /^Private TEST browser checks require debug and protocol logging to be disabled\.$/,
    );
  }
  const handlers: Array<(route: Route) => Promise<void>> = [];
  let documentURL = `${checkoutAppOrigin}/login`;
  const mainFrame = { parentFrame: () => null, url: () => documentURL };
  const cdpCalls: string[] = [];
  const cdpListeners: Array<
    (event: { requestId: string; responseStatusCode?: number }) => Promise<void>
  > = [];
  const page = {
    mainFrame: () => mainFrame,
    context: () => ({
      newCDPSession: async () => ({
        on: (_: string, handler: (typeof cdpListeners)[number]) =>
          cdpListeners.push(handler),
        send: async (method: string) => {
          cdpCalls.push(method);
        },
      }),
      route: (_: string, handler: (route: Route) => Promise<void>) =>
        handlers.push(handler),
    }),
  } as unknown as Page;
  let buyerValid = false;
  const receiptDiagnostics: string[] = [];
  const guard = await installCheckoutProviderGuard(
    page,
    async () => buyerValid,
    (message) => receiptDiagnostics.push(message),
  );
  const localDocument = new URL('/subscribe?checkout=test', checkoutAppOrigin);
  guard.allowDocument(new URL(documentURL));
  guard.allowCheckout((request) => request.method() === 'POST');

  async function send(
    url: string,
    {
      method = 'GET',
      document = false,
      subframe = false,
      subframeUrl = 'https://js.stripe.com/fixture',
      nested = false,
      resource = 'other',
      redirects = false,
      allowOrigins = [] as string[],
      body = '',
      waitForFetch = undefined as Promise<void> | undefined,
    } = {},
  ) {
    const calls: string[] = [];
    await handlers[0]({
      request: () => ({
        url: () => url,
        method: () => method,
        resourceType: () => resource,
        allHeaders: async () => ({ origin: checkoutAppOrigin }),
        postData: () => body,
        isNavigationRequest: () => document,
        frame: () =>
          subframe
            ? {
                parentFrame: () =>
                  nested
                    ? { url: () => 'https://unapproved.invalid' }
                    : mainFrame,
                url: () => subframeUrl,
              }
            : mainFrame,
      }),
      abort: async () => {
        calls.push('abort');
      },
      fetch: async (options: NonNullable<Parameters<Route['fetch']>[0]>) => {
        expect(options.maxRedirects).toBe(0);
        const requestUrl = new URL(url);
        if (requestUrl.origin === checkoutAppOrigin) {
          expect(options.url).toBe(
            `http://127.0.0.1:4328${requestUrl.pathname}${requestUrl.search}`,
          );
          expect(options.headers).toEqual({
            origin: checkoutAppOrigin,
            host: 'datatug.localhost:4328',
          });
        } else {
          expect(options.url).toBeUndefined();
          expect(options.headers).toBeUndefined();
        }
        calls.push('fetch');
        if (waitForFetch) await waitForFetch;
        return {
          status: () => (redirects ? 302 : 200),
          headers: () =>
            redirects ? { location: 'https://unapproved.invalid' } : {},
          headersArray: () =>
            allowOrigins.map((value) => ({
              name: 'Access-Control-Allow-Origin',
              value,
            })),
          dispose: async () => undefined,
        };
      },
      fulfill: async () => {
        calls.push('fulfill');
      },
      continue: async () => {
        calls.push('continue');
      },
      fallback: async () => {
        calls.push('fallback');
      },
    } as unknown as Route);
    return calls;
  }

  expect(await send('https://www.googletagmanager.com/gtag/js')).toEqual([
    'abort',
  ]);
  guard.assertNoBlockedRequests();
  const loginDocument = documentURL;
  documentURL = 'https://checkout.stripe.com/g/pay/cs_test_telemetryFixture';
  guard.allowDocument(new URL(documentURL));
  expect(
    await send('https://r.stripe.com/b', {
      method: 'POST',
      subframe: true,
      subframeUrl: 'https://newassets.hcaptcha.com/fixture',
    }),
  ).toEqual(['abort']);
  expect(receiptDiagnostics).toContain(
    'optional-telemetry-blocked origin=stripe-reporting route=telemetry method=POST',
  );
  guard.assertNoBlockedRequests();
  documentURL = loginDocument;
  guard.allowDocument(new URL(documentURL));

  const firebase = 'https://identitytoolkit.googleapis.com/v1/accounts:';
  const refresh = 'https://securetoken.googleapis.com/v1/token';
  const paymentPage = 'https://api.stripe.com/v1/payment_pages/cs_test_guarded';
  const stripeInit = `${paymentPage}/init`;
  const post = { method: 'POST' };
  expect(await send(`${firebase}signInWithPassword`, post)).toEqual([
    'fetch',
    'fulfill',
  ]);
  expect(await send(`${firebase}lookup`, post)).toEqual(['fetch', 'fulfill']);
  expect(
    await send(refresh, { ...post, body: 'grant_type=refresh_token' }),
  ).toEqual(['fetch', 'fulfill']);
  expect(await send(refresh, { ...post, body: 'grant_type=password' })).toEqual(
    ['abort'],
  );
  expect(await send(`${firebase}update`, post)).toEqual(['abort']);
  expect(await send(`${firebase}delete`, post)).toEqual(['abort']);
  expect(
    await send(`${firebase}signInWithPassword`, { ...post, subframe: true }),
  ).toEqual(['abort']);
  expect(await send(stripeInit, post)).toEqual(['abort']);
  documentURL = localDocument.href;
  guard.allowDocument(localDocument);
  expect(await send(`${firebase}signInWithPassword`, post)).toEqual(['abort']);

  const checkout = `${TEST_CHECKOUT_ORIGIN}/v0/checkout/session`;
  expect(
    await send('https://unapproved.invalid/v0/checkout/session', {
      method: 'POST',
    }),
  ).toEqual(['abort']);
  expect(await send(checkout)).toEqual(['abort']);
  expect(await send(checkout, { method: 'POST' })).toEqual(['abort']);
  expect(
    await send('https://unapproved.invalid/private', { document: true }),
  ).toEqual(['abort']);
  expect(
    await send(localDocument.href, { document: true, redirects: true }),
  ).toEqual(['fetch', 'abort']);
  expect(await send(localDocument.href, { document: true })).toEqual([
    'fetch',
    'fulfill',
  ]);
  expect(await send(`${checkoutAppOrigin}/main.js`)).toEqual([
    'fetch',
    'fulfill',
  ]);
  expect(
    await send('https://auth.sneat.co/__/auth/iframe', {
      document: true,
      subframe: true,
    }),
  ).toEqual(['fetch', 'fulfill']);
  expect(
    await send('https://auth.sneat.co/unapproved', {
      document: true,
      subframe: true,
    }),
  ).toEqual(['abort']);
  expect(await send('https://unapproved.invalid/local-read')).toEqual([
    'abort',
  ]);
  expect(await send('https://js.stripe.com/v3/')).toEqual(['abort']);
  expect(
    await send('https://js.stripe.com/v3/', {
      document: true,
      subframe: true,
    }),
  ).toEqual(['abort']);
  expect(receiptDiagnostics).toContain(
    'stripe-js-document mainMatches=no frame=stripe-js-direct',
  );
  expect(await send('https://demodb.dev/corpus.json')).toEqual(['fallback']);
  expect(await send('https://api.github.com/repos/datatug/example')).toEqual([
    'fallback',
  ]);
  const listener =
    'https://firestore.googleapis.com/google.firestore.v1.Firestore/Listen/channel';
  expect(await send(listener, { method: 'POST' })).toEqual(['continue']);
  await cdpListeners[0]({ requestId: 'stream', responseStatusCode: 200 });
  await cdpListeners[0]({ requestId: 'stream' });
  await cdpListeners[0]({ requestId: 'redirect', responseStatusCode: 302 });
  expect(cdpCalls).toEqual([
    'Fetch.enable',
    'Fetch.continueResponse',
    'Fetch.failRequest',
  ]);
  const hosted = 'https://checkout.stripe.com/g/pay/cs_test_guarded';
  const hostedWithFragment = `${hosted}#private-fragment`;
  const approved = parseHostedTestSetupUrl(
    hostedWithFragment,
    'cs_test_guarded',
  );
  expect(approved?.href).toBe(hostedWithFragment);
  expect(
    parseHostedTestSetupUrl(hostedWithFragment, 'cs_test_other'),
  ).toBeUndefined();
  expect(
    parseHostedTestSetupUrl(
      hosted.replace('cs_test_', 'cs_live_'),
      'cs_live_guarded',
    ),
  ).toBeUndefined();
  expect(
    parseHostedTestSetupUrl(
      hosted.replace('/g/pay/', '/g/setup/'),
      'cs_test_guarded',
    ),
  ).toBeUndefined();
  expect(
    parseHostedTestSetupUrl(
      hosted.replace('checkout.stripe.com', 'other.invalid'),
      'cs_test_guarded',
    ),
  ).toBeUndefined();
  expect(
    parseHostedTestSetupUrl(
      'https://checkout.stripe.com/c/setup/cs_test_guarded',
      'cs_test_guarded',
    ),
  ).toBeDefined();
  expect(
    parseHostedTestSetupUrl(
      'https://checkout.stripe.com/c/pay/cs_test_guarded',
      'cs_test_guarded',
    ),
  ).toBeDefined();
  if (!approved) throw new Error('Missing fixture URL');
  guard.allowDocument(approved);
  expect(await send(stripeInit, { ...post, subframe: true })).toEqual([
    'abort',
  ]);
  expect(await send(`${hosted}Other`, { document: true })).toEqual(['abort']);
  expect(await send(hosted, { document: true })).toEqual(['fetch', 'fulfill']);
  expect(await send(hosted, { document: true, redirects: true })).toEqual([
    'fetch',
    'abort',
  ]);
  expect(
    await send('https://checkout.stripe.com/g/pay/cs_live_dummy', {
      document: true,
      subframe: true,
    }),
  ).toEqual(['abort']);
  expect(await send(hosted)).toEqual(['abort']);
  expect(await send(hosted, { document: true, subframe: true })).toEqual([
    'abort',
  ]);
  documentURL = `${hosted}#private-fragment`;
  expect(guard.settledSetupInitialization()).toBeUndefined();
  expect(await send(stripeInit, { ...post, redirects: true })).toEqual([
    'fetch',
    'abort',
  ]);
  expect(guard.settledSetupInitialization()).toBeUndefined();
  expect(await send(stripeInit, post)).toEqual(['fetch', 'fulfill']);
  expect(guard.settledSetupInitialization()).toBe(2);
  let releaseInit = () => undefined;
  const waitForFetch = new Promise<void>((resolve) => {
    releaseInit = () => {
      resolve();
      return undefined;
    };
  });
  const pendingInit = send(stripeInit, { ...post, waitForFetch });
  expect(guard.settledSetupInitialization()).toBeUndefined();
  releaseInit();
  expect(await pendingInit).toEqual(['fetch', 'fulfill']);
  expect(guard.settledSetupInitialization()).toBe(3);
  expect(await send(paymentPage)).toEqual(['fetch', 'fulfill']);
  expect(await send('https://m.stripe.com/6', post)).toEqual([
    'fetch',
    'fulfill',
  ]);
  expect(await send(`${paymentPage}/update`, post)).toEqual(['abort']);
  expect(await send(`${paymentPage}/confirm`, post)).toEqual(['abort']);
  expect(await send('https://api.stripe.com/v1/payment_methods', post)).toEqual(
    ['abort'],
  );
  expect(
    await send(
      'https://api.stripe.com/v1/payment_pages/cs_test_other/init',
      post,
    ),
  ).toEqual(['abort']);
  expect(await send(stripeInit, { ...post, subframe: true })).toEqual([
    'fetch',
    'fulfill',
  ]);
  expect(
    await send(stripeInit, { ...post, subframe: true, nested: true }),
  ).toEqual(['abort']);
  expect(
    await send(stripeInit, {
      ...post,
      subframe: true,
      subframeUrl: 'https://js.stripe.com.unapproved.invalid/frame',
    }),
  ).toEqual(['abort']);
  expect(
    await send(stripeInit, { ...post, subframe: true, document: true }),
  ).toEqual(['abort']);
  expect(
    await send(`${paymentPage}/confirm`, { ...post, subframe: true }),
  ).toEqual(['abort']);
  expect(await send(`${firebase}lookup`, post)).toEqual(['abort']);
  expect(await send(listener, post)).toEqual(['abort']);
  expect(await send('https://checkout.stripe.com/static/support.js')).toEqual([
    'fetch',
    'fulfill',
  ]);
  expect(await send('https://demodb.dev/corpus.json')).toEqual(['abort']);
  expect(await send('https://api.github.com/repos/datatug/example')).toEqual([
    'abort',
  ]);
  expect(await send('https://api.sneat.cloud/v0/profile')).toEqual(['abort']);
  expect(await send('https://unapproved.invalid/write', post)).toEqual([
    'abort',
  ]);
  for (const method of ['GET', 'HEAD', 'OPTIONS']) {
    expect(
      await send('https://unapproved.invalid/iframe', {
        method,
        document: true,
        subframe: true,
        redirects: true,
      }),
    ).toEqual(['abort']);
  }
  expect(
    await send('https://js.stripe.com/v3/', {
      document: true,
      subframe: true,
    }),
  ).toEqual(['fetch', 'fulfill']);
  expect(
    await send('https://js.stripe.com/v3/', {
      document: true,
      subframe: true,
      redirects: true,
    }),
  ).toEqual(['fetch', 'abort']);
  expect(await send('https://js.stripe.com.unapproved.invalid/v3/')).toEqual([
    'abort',
  ]);

  buyerValid = true;
  expect(await send(checkout, { method: 'POST', redirects: true })).toEqual([
    'fetch',
    'abort',
  ]);
  expect(await send(checkout, { method: 'POST' })).toEqual(['fetch', 'abort']);
  expect(await send(checkout, { method: 'POST', allowOrigins: ['*'] })).toEqual(
    ['fetch', 'abort'],
  );
  expect(
    await send(checkout, {
      method: 'POST',
      allowOrigins: [checkoutAppOrigin, '*'],
    }),
  ).toEqual(['fetch', 'abort']);
  expect(
    await send(checkout, { method: 'POST', allowOrigins: [checkoutAppOrigin] }),
  ).toEqual(['fetch', 'fulfill']);
  const privateFixture = 'privateFixtureSentinel';
  expect(
    await send(
      `https://api.stripe.com/v1/payment_pages/cs_test_wrongPrivate/init?token=${privateFixture}`,
      post,
    ),
  ).toEqual(['abort']);
  expect(
    await send(
      `https://${privateFixture}.invalid/private_path?identity=${privateFixture}`,
      { method: 'PROPPATCH' },
    ),
  ).toEqual(['abort']);
  expect(
    await send(
      'https://api.stripe.com/v1/payment_pages/cs_test_wrongPrivate/init',
      {
        ...post,
        subframe: true,
      },
    ),
  ).toEqual(['abort']);
  expect(
    await send('https://newassets.hcaptcha.com/fixture/private-host-test', {
      resource: 'script',
    }),
  ).toEqual(['abort']);
  expect(receiptDiagnostics).toContain(
    'blocked origin=hcaptcha-assets route=captcha-script method=GET',
  );
  expect(receiptDiagnostics).toContain(
    'setup-init sessionMatches=yes mainMatches=no frame=stripe-js-direct navigation=no',
  );
  expect(receiptDiagnostics).toContain(
    'setup-init sessionMatches=no mainMatches=yes frame=stripe-js-direct navigation=no',
  );
  expect(receiptDiagnostics).toContain(
    'setup-init sessionMatches=yes mainMatches=yes frame=stripe-js-direct navigation=yes',
  );
  expect(receiptDiagnostics).toContain('setup-init HTTP 200');
  expect(receiptDiagnostics).toContain(
    'blocked origin=stripe-api route=setup-init method=POST',
  );
  expect(receiptDiagnostics).toContain(
    'blocked origin=unknown route=asset method=OTHER',
  );
  expect(receiptDiagnostics).toContain(
    'blocked origin=unknown route=document method=GET',
  );
  expect(receiptDiagnostics.join(' ')).not.toMatch(
    /privateFixtureSentinel|cs_test_|private_path|https?:|chromium/i,
  );
  expect(() => guard.assertNoBlockedRequests()).toThrow(
    /checkout origin, checkout policy, checkout buyer/,
  );
  expect(() => guard.assertNoBlockedRequests()).toThrow(
    /checkout response CORS, checkout response CORS, checkout response CORS/,
  );
});

test('provider guard blocks untrusted frame evidence and observes only visible Stripe setup controls offline', async ({
  page,
}) => {
  const hosted = new URL('https://checkout.stripe.com/g/pay/cs_test_fixture');
  const trusted = 'https://js.stripe.com/elements-fixture';
  const untrusted = 'https://unapproved.invalid/elements-fixture';
  const fakePrivate = 'PrivateValueSentinel';
  const challenge = 'https://hcaptcha.com/challenge-fixture';
  const documents = new Map([
    [
      hosted.href,
      `<iframe src="${trusted}" id="trusted" hidden></iframe>
      <iframe src="${untrusted}"></iframe>
      <iframe src="${challenge}" title="Security challenge" id="challenge" hidden></iframe>`,
    ],
    [
      trusted,
      `<input name="cardnumber" value="${fakePrivate}"><input type="email" placeholder="${fakePrivate}">
       <label><input type="radio">Card</label><button>Card</button><button>Link</button>
       <button>Google Pay</button><button>Add a card</button>
       <button>Set up payment method</button><button role="tab">Card</button>
       <p>Card payments are unavailable</p><p>Your card was declined</p>`,
    ],
    [untrusted, '<input autocomplete="cc-number"><button>Save card</button>'],
    [challenge, '<p>challenge fixture</p>'],
  ]);
  await page.route('**/*', async (route) => {
    const body = documents.get(route.request().url());
    if (body === undefined) await route.abort();
    else await route.fulfill({ contentType: 'text/html', body });
  });
  await page.goto(hosted.href);
  expect(await inspectHostedSetupForm(page, hosted)).toEqual({
    trustedFrames: 1,
    visibleCard: 'none',
    cardScope: 'none',
    cardTab: false,
    visibleAction: 'none',
    challenge: false,
    details: undefined,
  });
  await page
    .locator('#trusted')
    .evaluate((frame) => frame.removeAttribute('hidden'));
  await page
    .locator('#challenge')
    .evaluate((frame) => frame.removeAttribute('hidden'));
  const observed = await inspectHostedSetupForm(page, hosted, true);
  expect(observed).toEqual({
    trustedFrames: 1,
    visibleCard: 'card-number-name',
    cardScope: 'stripe-js',
    cardTab: true,
    visibleAction: 'setup',
    challenge: true,
    details: {
      cardRadio: true,
      cardButton: true,
      link: true,
      wallet: true,
      addCard: true,
      cardError: true,
      unsupported: true,
      inputs: {
        text: 1,
        email: 1,
        tel: 0,
        number: 0,
        radio: 1,
        checkbox: 0,
        password: 0,
        other: 0,
      },
    },
  });
  expect(JSON.stringify(observed)).not.toContain(fakePrivate);
  await page
    .locator('#trusted')
    .evaluate((frame) => frame.setAttribute('hidden', ''));
  expect((await inspectHostedSetupForm(page, hosted)).visibleCard).toBe('none');
  await page.evaluate(() => {
    const label = document.createElement('label');
    label.textContent = 'Card number';
    label.append(document.createElement('input'));
    document.body.append(label);
  });
  expect(await inspectHostedSetupForm(page, hosted)).toMatchObject({
    visibleCard: 'card-number-label',
    cardScope: 'hosted',
  });
  await page.locator('input').evaluate((input) => {
    input.id = 'cardNumber';
  });
  expect(await inspectHostedSetupForm(page, hosted)).toMatchObject({
    visibleCard: 'card-number-id',
    cardScope: 'hosted',
  });
});

test('provider guard blocks unsafe Card disclosure and permits one exact receipt selection offline', async ({
  page,
}) => {
  const hosted = new URL(
    'https://checkout.stripe.com/g/pay/cs_test_receiptFixture#offline',
  );
  const base = `${hosted.origin}${hosted.pathname}`;
  const stripeFrame = 'https://js.stripe.com/elements-disclosure-fixture';
  const badge = '<p>Test Mode</p>';
  let documentHtml = '';
  let embedded = '';
  const intercept = (target: Page) =>
    target.route('**/*', async (route) => {
      const url = route.request().url();
      if (url === base)
        await route.fulfill({ contentType: 'text/html', body: documentHtml });
      else if (url === stripeFrame)
        await route.fulfill({ contentType: 'text/html', body: embedded });
      else await route.abort();
    });
  await intercept(page);

  for (const [body, reason, diagnostic] of [
    [
      '<button type="button">Card</button>',
      /badge is missing/,
      'preflight:test-badge-missing',
    ],
    [
      `${badge}<button type="button">Card</button><button type="button">Card</button>`,
      /ambiguous/,
      'preflight:card-ambiguous',
    ],
    [
      `${badge}<form><button type="submit">Card</button></form>`,
      /unsafe/,
      'dispatch:button-type',
    ],
    [
      `${badge}<form><button type="button">Card</button></form>`,
      /unsafe/,
      'dispatch:form-owner',
    ],
    [`${badge}<button>Card</button>`, /unsafe/, 'dispatch:button-type'],
    [
      `${badge}<span id="label">Card</span><button type="button" aria-labelledby="label"></button>`,
      /unsafe/,
      'dispatch:label-reference',
    ],
    [
      `${badge}<button type="button" aria-expanded="true">Card</button>`,
      /unsafe/,
      'dispatch:card-already-selected',
    ],
    [
      `${badge}<button type="button">Link</button><button type="button">Add card</button>`,
      /single enabled Card/,
      'preflight:card-unavailable',
    ],
    [
      `${badge}<iframe title="Security challenge"></iframe><button type="button">Card</button>`,
      /challenge/,
      'preflight:challenge-visible',
    ],
  ] as const) {
    const refusal = await page.context().newPage();
    try {
      await intercept(refusal);
      documentHtml = body;
      await refusal.goto(hosted.href);
      await refusal.evaluate(() => {
        document.body.addEventListener('click', () =>
          document.body.setAttribute('data-clicked', 'yes'),
        );
      });
      const diagnostics: string[] = [];
      await expect(
        revealReceiptCardOnce(refusal, hosted, (message) =>
          diagnostics.push(message),
        ),
      ).rejects.toThrow(reason);
      const [phase, code] = diagnostic.split(':');
      expect(diagnostics.at(-1)).toBe(
        `card-disclosure phase=${phase} code=${code}`,
      );
      expect(diagnostics).not.toContain(
        'card-disclosure phase=dispatch code=dispatched',
      );
      await expect(refusal.locator('body')).not.toHaveAttribute(
        'data-clicked',
        'yes',
      );
    } finally {
      await refusal.close();
    }
  }

  documentHtml = `${badge}<iframe src="${stripeFrame}"></iframe>`;
  embedded = `<button type="button" aria-expanded="false"
    onclick="this.setAttribute('aria-expanded','true'); document.querySelector('input').hidden=false">Card</button>
    <input id="cardNumber" hidden><button type="button">Save card</button>`;
  await page.goto('about:blank');
  await page.goto(hosted.href);
  const diagnostics: string[] = [];
  const report = (message: string) => diagnostics.push(message);
  await expect(
    revealReceiptCardOnce(page, new URL(`${base}#different`), report),
  ).rejects.toThrow(/receipt or its frames changed/);
  expect(diagnostics).toEqual([
    'card-disclosure phase=preflight code=receipt-fragment-mismatch',
  ]);
  expect(await revealReceiptCardOnce(page, hosted, report)).toBe('revealed');
  expect(diagnostics.at(-1)).toBe(
    'card-disclosure phase=dispatch code=dispatched',
  );
  expect(await inspectHostedSetupForm(page, hosted)).toMatchObject({
    visibleCard: 'card-number-id',
    cardScope: 'stripe-js',
    visibleAction: 'save',
  });
  const frame = page.frameLocator('iframe');
  await frame
    .getByRole('button', { name: 'Card', exact: true })
    .evaluate((button) => button.setAttribute('aria-expanded', 'false'));
  await frame
    .locator('#cardNumber')
    .evaluate((input) => input.setAttribute('hidden', ''));
  await expect(revealReceiptCardOnce(page, hosted)).rejects.toThrow(
    /already attempted/,
  );
  const changed = await page.context().newPage();
  try {
    await intercept(changed);
    documentHtml = `${badge}<button type="button" onclick="document.body.append(document.createElement('iframe'))">Card</button>`;
    await changed.goto(hosted.href);
    diagnostics.length = 0;
    await expect(
      revealReceiptCardOnce(changed, hosted, report),
    ).rejects.toThrow(/receipt or its frames changed/);
    expect(diagnostics).toEqual([
      'card-disclosure phase=dispatch code=attempted',
      'card-disclosure phase=dispatch code=dispatched',
      'card-disclosure phase=post-dispatch code=frame-attached',
    ]);
  } finally {
    await changed.close();
  }
});

test('provider guard blocks same-node mutation into a submit control offline', async ({
  page,
}) => {
  await page.route('**/*', (route) => route.abort());
  await page.setContent(
    `<form id="other"></form><button type="button">Card</button>`,
  );
  const card = page.getByRole('button', { name: 'Card', exact: true });
  const pinned = await card.elementHandle();
  if (!pinned) throw new Error('Missing fixture action');
  try {
    await pinned.evaluate((node) => {
      node.addEventListener('click', () =>
        document.body.setAttribute('data-clicked', 'yes'),
      );
      node.setAttribute('type', 'submit');
      node.setAttribute('form', 'other');
    });
    expect(await dispatchVerifiedReceiptCard(card, pinned, page.url())).toBe(
      'button-type',
    );
    await expect(page.locator('body')).not.toHaveAttribute(
      'data-clicked',
      'yes',
    );

    await pinned.evaluate((node) => {
      node.setAttribute('type', 'button');
      node.removeAttribute('form');
      node.addEventListener('click', (event) => {
        if (event.defaultPrevented)
          document.body.setAttribute('data-canceled', 'yes');
        node.setAttribute('type', 'submit');
        node.setAttribute('form', 'other');
      });
      document.querySelector('#other')?.addEventListener('submit', (event) => {
        event.preventDefault();
        document.body.setAttribute('data-submitted', 'yes');
      });
    });
    expect(await dispatchVerifiedReceiptCard(card, pinned, page.url())).toBe(
      'dispatched',
    );
    await expect(page.locator('body')).toHaveAttribute('data-clicked', 'yes');
    await expect(page.locator('body')).toHaveAttribute('data-canceled', 'yes');
    await expect(page.locator('body')).not.toHaveAttribute(
      'data-submitted',
      'yes',
    );
  } finally {
    await pinned.dispose();
  }
});

test('provider guard blocks premature disclosure and waits for hosted readiness offline', async ({
  page,
}) => {
  const hosted = new URL(
    'https://checkout.stripe.com/g/pay/cs_test_readinessFixture',
  );
  await page.route('**/*', async (route) => {
    if (route.request().url() === hosted.href) {
      await route.fulfill({
        contentType: 'text/html',
        body: '<p>Test Mode</p><button type="button">Card</button>',
      });
    } else await route.abort();
  });
  await page.goto(hosted.href);

  const diagnostics: string[] = [];
  const report = (message: string) => diagnostics.push(message);
  const quietMs = 120;
  const initialization: { value?: number } = {};
  let frameAttachedAt: number | undefined;
  page.once('frameattached', () => {
    frameAttachedAt = performance.now();
  });
  const ready = waitForStableReceipt(
    page,
    hosted,
    () => initialization.value,
    report,
    {
      quietMs,
      timeoutMs: 2000,
    },
  );
  initialization.value = 1;
  await page.evaluate(() => {
    setTimeout(
      () => document.body.append(document.createElement('iframe')),
      40,
    );
  });
  await ready;
  expect(frameAttachedAt).toBeDefined();
  expect(performance.now() - (frameAttachedAt ?? 0)).toBeGreaterThanOrEqual(
    quietMs - 5,
  );
  expect(diagnostics).toContain(
    'card-readiness code=waiting-for-initialization',
  );
  expect(diagnostics.at(-1)).toBe('card-readiness code=ready');

  await expect(
    waitForStableReceipt(page, hosted, () => undefined, report, {
      quietMs,
      timeoutMs: 170,
    }),
  ).rejects.toThrow(/did not become ready/);
  expect(diagnostics.at(-1)).toBe('card-readiness code=deadline');
});
