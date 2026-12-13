import { expect, test, type Page, type Route } from '@playwright/test';
import { TEST_CHECKOUT_ORIGIN } from '../src/app/checkout/checkout-config.mjs';
import {
  checkoutAppOrigin,
  installCheckoutProviderGuard,
} from './fixtures/checkout-provider-guard';

test('provider guard blocks and counts rejected writes and redirects offline', async () => {
  const handlers: Array<(route: Route) => Promise<void>> = [];
  const mainFrame = { parentFrame: () => null };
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
  guard.allowDocument(localDocument);
  guard.allowCheckout((request) => request.method() === 'POST');

  async function send(
    url: string,
    {
      method = 'GET',
      document = false,
      subframe = false,
      redirects = false,
      allowOrigins = [] as string[],
    } = {},
  ) {
    const calls: string[] = [];
    await handlers[0]({
      request: () => ({
        url: () => url,
        method: () => method,
        isNavigationRequest: () => document,
        frame: () => (subframe ? { parentFrame: () => mainFrame } : mainFrame),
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
  const hosted = 'https://checkout.stripe.com/c/pay/cs_test_guarded';
  guard.allowDocument(new URL(`${hosted}#private-fragment`));
  expect(await send(`${hosted}Other`, { document: true })).toEqual(['abort']);
  expect(await send(hosted, { document: true })).toEqual(['fetch', 'fulfill']);
  expect(await send(hosted, { document: true, redirects: true })).toEqual([
    'fetch',
    'abort',
  ]);
  expect(
    await send('https://checkout.stripe.com/c/pay/cs_live_dummy', {
      document: true,
      subframe: true,
    }),
  ).toEqual(['abort']);
  expect(await send(hosted)).toEqual(['abort']);
  expect(await send('https://checkout.stripe.com/static/support.js')).toEqual([
    'fetch',
    'fulfill',
  ]);
  expect(await send('https://demodb.dev/corpus.json')).toEqual(['fallback']);
  expect(await send('https://api.github.com/repos/datatug/example')).toEqual([
    'fallback',
  ]);
  expect(
    await send('https://unapproved.invalid/write', { method: 'POST' }),
  ).toEqual(['abort']);
  expect(
    await send('https://unapproved.invalid/iframe', {
      document: true,
      subframe: true,
      redirects: true,
    }),
  ).toEqual(['fetch', 'abort']);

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
    /^The provider guard blocked: checkout origin, checkout policy, checkout buyer, document policy, network redirect, document policy, network redirect, Stripe session outside the main document, Stripe session outside the main document, unsupported browser write, network redirect, Firestore listener redirect, network redirect, checkout response CORS, checkout response CORS, checkout response CORS\.$/,
  );
});
