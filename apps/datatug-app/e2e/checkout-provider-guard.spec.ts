import { expect, test, type Page, type Route } from '@playwright/test';
import { TEST_CHECKOUT_ORIGIN } from '../src/app/checkout/checkout-config.mjs';
import {
  checkoutAppOrigin,
  installCheckoutProviderGuard,
} from './fixtures/checkout-provider-guard';

test('provider guard blocks and counts rejected writes and redirects offline', async () => {
  const handlers: Array<(route: Route) => Promise<void>> = [];
  const mainFrame = { parentFrame: () => null };
  const page = {
    mainFrame: () => mainFrame,
    context: () => ({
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
    { method = 'GET', document = false, redirects = false } = {},
  ) {
    const calls: string[] = [];
    await handlers[0]({
      request: () => ({
        url: () => url,
        method: () => method,
        isNavigationRequest: () => document,
        frame: () => mainFrame,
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
          dispose: async () => undefined,
        };
      },
      fulfill: async () => {
        calls.push('fulfill');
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
  buyerValid = true;
  expect(await send(checkout, { method: 'POST', redirects: true })).toEqual([
    'fetch',
    'abort',
  ]);
  expect(() => guard.assertNoBlockedRequests()).toThrow(
    /^The provider guard blocked: checkout origin, checkout policy, checkout buyer, document policy, network redirect, document policy, network redirect, network redirect\.$/,
  );
});
