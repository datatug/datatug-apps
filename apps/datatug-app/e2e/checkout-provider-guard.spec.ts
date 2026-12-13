import { expect, test, type Page, type Route } from '@playwright/test';
import { TEST_CHECKOUT_ORIGIN } from '../src/app/checkout/checkout-config.mjs';
import {
  checkoutAppOrigin,
  installCheckoutProviderGuard,
  parseHostedTestSetupUrl,
} from './fixtures/checkout-provider-guard';

import { existingSetupOnly } from './fixtures/checkout-provider-mode';

test.skip(
  existingSetupOnly,
  'Existing TEST setup mode runs only the hosted display check.',
);

test('provider guard blocks and counts rejected writes and redirects offline', async () => {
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
  const guard = await installCheckoutProviderGuard(
    page,
    async () => buyerValid,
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
      redirects = false,
      allowOrigins = [] as string[],
      body = '',
    } = {},
  ) {
    const calls: string[] = [];
    await handlers[0]({
      request: () => ({
        url: () => url,
        method: () => method,
        postData: () => body,
        isNavigationRequest: () => document,
        frame: () =>
          subframe
            ? {
                parentFrame: () => mainFrame,
                url: () => 'https://js.stripe.com/fixture',
              }
            : mainFrame,
      }),
      abort: async () => {
        calls.push('abort');
      },
      fetch: async (options: { maxRedirects: number }) => {
        expect(options.maxRedirects).toBe(0);
        calls.push('fetch');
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
  expect(await send(stripeInit, post)).toEqual(['fetch', 'fulfill']);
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
    'abort',
  ]);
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
  expect(() => guard.assertNoBlockedRequests()).toThrow(
    /checkout origin, checkout policy, checkout buyer/,
  );
  expect(() => guard.assertNoBlockedRequests()).toThrow(
    /checkout response CORS, checkout response CORS, checkout response CORS/,
  );
});
