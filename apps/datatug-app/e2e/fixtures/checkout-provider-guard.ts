import type { Page, Request, Route } from '@playwright/test';
import { TEST_CHECKOUT_ORIGIN } from '../../src/app/checkout/checkout-config.mjs';

export const checkoutAppOrigin = 'http://datatug.localhost:4328';
export const stripeCheckoutOrigin = 'https://checkout.stripe.com';

export async function installCheckoutProviderGuard(
  page: Page,
  matchesBuyer: (request: Request) => Promise<boolean>,
) {
  let allowedDocument = '';
  let allowCheckout: ((request: Request) => boolean) | undefined;
  const blocked: string[] = [];

  async function block(route: Route, reason: string) {
    blocked.push(reason);
    await route.abort().catch(() => undefined);
  }

  async function forwardWithoutRedirects(
    route: Route,
    requireCheckoutCors = false,
  ) {
    // Playwright routes only the first hop of a browser redirect. Fetch just
    // that hop and give the browser a response only if it cannot redirect.
    try {
      const response = await route.fetch({ maxRedirects: 0 });
      const redirects =
        (response.status() >= 300 && response.status() < 400) ||
        'refresh' in response.headers();
      try {
        if (redirects) {
          await block(route, 'network redirect');
          return;
        }
        // Playwright may supply Allow-Origin itself when fulfilling a route.
        // Require the checkout host's own exact grant before fulfilling it.
        if (requireCheckoutCors) {
          const grants = response
            .headersArray()
            .filter(
              (header) =>
                header.name.toLowerCase() === 'access-control-allow-origin',
            );
          if (grants.length !== 1 || grants[0].value !== checkoutAppOrigin) {
            await block(route, 'checkout response CORS');
            return;
          }
        }
        await route.fulfill({ response });
      } finally {
        await response.dispose();
      }
    } catch {
      await block(route, 'guarded network failure');
    }
  }

  await page.context().route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());

    if (url.pathname.startsWith('/v0/checkout/')) {
      if (url.origin !== TEST_CHECKOUT_ORIGIN) {
        await block(route, 'checkout origin');
      } else if (!allowCheckout?.(request)) {
        await block(route, 'checkout policy');
      } else if (
        url.pathname !== '/v0/checkout/config' &&
        !(await matchesBuyer(request).catch(() => false))
      ) {
        await block(route, 'checkout buyer');
      } else {
        await forwardWithoutRedirects(route, true);
      }
      return;
    }
    if (request.isNavigationRequest()) {
      // A new top-level window may have no Playwright frame yet.
      const frame = (() => {
        try {
          return request.frame();
        } catch {
          return undefined;
        }
      })();
      if (!frame || !frame.parentFrame()) {
        if (
          frame !== page.mainFrame() ||
          request.method() !== 'GET' ||
          url.href !== allowedDocument
        ) {
          await block(route, 'document policy');
        } else {
          await forwardWithoutRedirects(route);
        }
        return;
      }
    }
    if (
      /^checkout\.stripe\.com\.?$/.test(url.hostname) &&
      /^\/(?:c\/)?(?:pay|setup)\/cs_(?:test|live)_/.test(url.pathname)
    ) {
      await block(route, 'Stripe session outside the main document');
      return;
    }
    if (
      url.hostname === 'api.stripe.com' &&
      /\/(?:payment_intents|setup_intents|payment_pages)\/[^/]+\/confirm\/?$/.test(
        url.pathname,
      )
    ) {
      await block(route, 'Stripe confirmation');
      return;
    }
    if (
      /(?:sentry\.io|posthog\.com|google-analytics\.com)/.test(url.hostname)
    ) {
      await route.abort();
      return;
    }
    await route.fallback();
  });

  return {
    allowCheckout(policy: (request: Request) => boolean) {
      allowCheckout = policy;
    },
    allowDocument(document: URL) {
      const stripeSetupPath = /^\/c\/(?:setup|pay)\/cs_test_[A-Za-z0-9]+$/;
      if (
        document.username ||
        document.password ||
        (document.origin !== checkoutAppOrigin &&
          !(
            document.origin === stripeCheckoutOrigin &&
            stripeSetupPath.test(document.pathname)
          ))
      ) {
        throw new Error('Invalid TEST document in the provider guard.');
      }
      const url = new URL(document.href);
      url.hash = '';
      allowedDocument = url.href;
    },
    assertNoBlockedRequests() {
      if (blocked.length) {
        throw new Error(`The provider guard blocked: ${blocked.join(', ')}.`);
      }
    },
  };
}
