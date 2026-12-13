import type { Frame, Page, Request, Route } from '@playwright/test';
import { TEST_CHECKOUT_ORIGIN } from '../../src/app/checkout/checkout-config.mjs';
import { DEMODB_HOST, DEMODB_LIVE, GITHUB_LIVE } from '../helpers/demodb-guard';
import { GITHUB_HOST } from '../helpers/fake-github';

export const checkoutAppOrigin = 'http://datatug.localhost:4328';
export const stripeCheckoutOrigin = 'https://checkout.stripe.com';

const firestoreListen =
  'https://firestore.googleapis.com/google.firestore.v1.Firestore/Listen/channel';
const firebaseAuthOrigin = 'https://identitytoolkit.googleapis.com';
const firebaseTokenOrigin = 'https://securetoken.googleapis.com';
const stripeApiOrigin = 'https://api.stripe.com';
const stripeJsOrigin = 'https://js.stripe.com';
const stripeTelemetry = new Set([
  'https://m.stripe.com/6',
  'https://r.stripe.com/b',
]);

const stripeAssetOrigins = new Set([
  stripeCheckoutOrigin,
  stripeJsOrigin,
  'https://hooks.stripe.com',
  'https://m.stripe.network',
  'https://b.stripecdn.com',
  'https://images.stripeassets.com',
  'https://files.stripe.com',
]);
const stripeTelemetryOrigins = new Set([
  'https://m.stripe.com',
  'https://r.stripe.com',
]);
const localReadApiOrigins = new Set([
  'https://api.sneat.cloud',
  'https://api.datatug.app',
]);
const recaptchaOrigins = new Set([
  'https://www.google.com',
  'https://www.recaptcha.net',
  'https://www.gstatic.com',
]);

const receiptOriginLabels = new Map([
  [stripeCheckoutOrigin, 'stripe-checkout'],
  [stripeApiOrigin, 'stripe-api'],
  [stripeJsOrigin, 'stripe-js'],
  ['https://hooks.stripe.com', 'stripe-hooks'],
  ['https://m.stripe.network', 'stripe-network'],
  ['https://b.stripecdn.com', 'stripe-cdn'],
  ['https://images.stripeassets.com', 'stripe-images'],
  ['https://files.stripe.com', 'stripe-files'],
  ['https://m.stripe.com', 'stripe-metrics'],
  ['https://r.stripe.com', 'stripe-reporting'],
  ['https://hcaptcha.com', 'hcaptcha'],
  ['https://api.hcaptcha.com', 'hcaptcha-api'],
  ['https://newassets.hcaptcha.com', 'hcaptcha-assets'],
  ['https://imgs.hcaptcha.com', 'hcaptcha-images'],
  [checkoutAppOrigin, 'local-app'],
  [TEST_CHECKOUT_ORIGIN, 'checkout-test-host'],
]);

function receiptRequestLabels(request: Request) {
  const url = new URL(request.url());
  const origin =
    receiptOriginLabels.get(url.origin) ??
    (recaptchaOrigins.has(url.origin) ? 'recaptcha' : 'unknown');
  const rawMethod = request.method();
  const method = [
    'GET',
    'HEAD',
    'OPTIONS',
    'POST',
    'PUT',
    'PATCH',
    'DELETE',
  ].includes(rawMethod)
    ? rawMethod
    : 'OTHER';
  const resource = request.resourceType();
  let route = request.isNavigationRequest() ? 'document' : 'asset';
  if (!request.isNavigationRequest()) {
    switch (resource) {
      case 'script':
        route = 'script';
        break;
      case 'stylesheet':
        route = 'style';
        break;
      case 'font':
        route = 'font';
        break;
      case 'image':
        route = 'image';
        break;
      case 'xhr':
      case 'fetch':
        route = 'api-resource';
        break;
    }
  }
  if (origin === 'hcaptcha' || origin.startsWith('hcaptcha-'))
    route = `captcha-${route}`;
  if (url.pathname.startsWith('/v0/checkout/')) route = 'checkout-api';
  else if (url.origin === stripeApiOrigin) {
    if (/^\/v1\/payment_pages\/[^/]+\/init$/.test(url.pathname))
      route = 'setup-init';
    else if (/^\/v1\/payment_pages\/[^/]+$/.test(url.pathname))
      route = 'payment-page';
    else if (url.pathname === '/v1/elements/sessions')
      route = 'elements-session';
    else route = 'other-stripe-api';
  } else if (stripeTelemetryOrigins.has(url.origin)) route = 'telemetry';
  return { origin, route, method };
}

function requestFrame(request: Request) {
  try {
    return request.frame();
  } catch {
    // A new top-level window may have no Playwright frame yet.
    return undefined;
  }
}

function frameOrigin(frame: Frame | undefined) {
  return new URL(frame?.url() || 'about:blank').origin;
}

function isRecaptchaAsset(url: URL) {
  return (
    recaptchaOrigins.has(url.origin) && url.pathname.startsWith('/recaptcha/')
  );
}

function withoutFragment(value: URL) {
  const url = new URL(value.href);
  url.hash = '';
  return url;
}

function hostedTestSession(url: URL) {
  if (url.origin !== stripeCheckoutOrigin || url.username || url.password)
    return undefined;
  return /^\/(?:c\/(?:setup|pay)|g\/pay)\/(cs_test_[A-Za-z0-9]+)$/.exec(
    url.pathname,
  )?.[1];
}

export function parseHostedTestSetupUrl(
  value: unknown,
  expectedSession: unknown,
) {
  if (typeof value !== 'string' || typeof expectedSession !== 'string') {
    return undefined;
  }
  try {
    const url = new URL(value);
    return hostedTestSession(url) === expectedSession ? url : undefined;
  } catch {
    return undefined;
  }
}

export async function installCheckoutProviderGuard(
  page: Page,
  matchesBuyer: (request: Request) => Promise<boolean>,
  logReceiptDiagnostic?: (message: string) => void,
) {
  let allowedDocument: URL | undefined;
  let stripeTestSession: string | undefined;
  let setupInitialization = { started: 0, succeeded: 0, inFlight: 0 };
  let allowCheckout: ((request: Request) => boolean) | undefined;
  const blocked: string[] = [];

  function logBlockedReceiptRequest(
    request: Request,
    optionalTelemetry = false,
  ) {
    if (!logReceiptDiagnostic) return;
    const { origin, route, method } = receiptRequestLabels(request);
    logReceiptDiagnostic(
      `${optionalTelemetry ? 'optional-telemetry-blocked' : 'blocked'} origin=${origin} route=${route} method=${method}`,
    );
    const stripeDocument = origin === 'stripe-js' && route === 'document';
    if (route !== 'setup-init' && !stripeDocument) return;
    const frame = requestFrame(request);
    const mainFrame = page.mainFrame();
    const mainDocument = withoutFragment(
      new URL(mainFrame.url() || 'about:blank'),
    );
    const mainMatches =
      allowedDocument?.origin === stripeCheckoutOrigin &&
      mainDocument.href === allowedDocument.href;
    const frameLabel =
      frame === mainFrame
        ? 'main'
        : frameOrigin(frame) === stripeJsOrigin &&
            frame?.parentFrame() === mainFrame
          ? 'stripe-js-direct'
          : (receiptOriginLabels.get(frameOrigin(frame)) ??
            (frame ? 'unknown' : 'unavailable'));
    const navigation = request.isNavigationRequest();
    if (stripeDocument) {
      logReceiptDiagnostic(
        `stripe-js-document mainMatches=${mainMatches ? 'yes' : 'no'} frame=${frameLabel}`,
      );
      return;
    }
    const sessionMatches =
      Boolean(stripeTestSession) &&
      new URL(request.url()).pathname ===
        `/v1/payment_pages/${stripeTestSession}/init`;
    logReceiptDiagnostic(
      `setup-init sessionMatches=${sessionMatches ? 'yes' : 'no'} mainMatches=${mainMatches ? 'yes' : 'no'} frame=${frameLabel} navigation=${navigation ? 'yes' : 'no'}`,
    );
  }

  async function block(route: Route, reason: string) {
    blocked.push(reason);
    logBlockedReceiptRequest(route.request());
    await route.abort().catch(() => undefined);
  }

  async function forwardWithoutRedirects(
    route: Route,
    requireCheckoutCors = false,
  ) {
    // Playwright routes only the first hop of a browser redirect. Fetch just
    // that hop and give the browser a response only if it cannot redirect.
    const request = route.request();
    const requestUrl = new URL(request.url());
    const initialization = setupInitialization;
    const initSequence =
      stripeTestSession &&
      request.method() === 'POST' &&
      requestUrl.origin === stripeApiOrigin &&
      requestUrl.pathname === `/v1/payment_pages/${stripeTestSession}/init`
        ? ++initialization.started
        : 0;
    if (initSequence) initialization.inFlight++;
    try {
      const options: Parameters<Route['fetch']>[0] = { maxRedirects: 0 };
      if (requestUrl.origin === checkoutAppOrigin) {
        // The Playwright API client resolves via Node, outside Chromium's
        // localhost handling. Keep the browser authority and connect to IPv4.
        const host = requestUrl.host;
        requestUrl.hostname = '127.0.0.1';
        options.url = requestUrl.href;
        options.headers = { ...(await request.allHeaders()), host };
      }
      const response = await route.fetch(options);
      const status = response.status();
      if (initSequence) logReceiptDiagnostic?.(`setup-init HTTP ${status}`);
      const redirects =
        (status >= 300 && status < 400) || 'refresh' in response.headers();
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
        if (initSequence && status === 200) {
          initialization.succeeded = Math.max(
            initialization.succeeded,
            initSequence,
          );
        }
      } finally {
        await response.dispose();
      }
    } catch {
      await block(route, 'guarded network failure');
    } finally {
      if (initSequence) initialization.inFlight--;
    }
  }

  if (DEMODB_LIVE || GITHUB_LIVE) {
    throw new Error(
      'Checkout provider acceptance requires fixture-mode DemoDB and GitHub interception.',
    );
  }

  // The account-readiness Firestore listener streams its successful response.
  // Intercept its response headers in Chromium so redirects can be refused
  // without buffering an open stream or forwarding any Firestore write.
  const context = page.context();
  const cdp = await context.newCDPSession(page);
  cdp.on(
    'Fetch.requestPaused',
    async (event: {
      requestId: string;
      responseStatusCode?: number;
      responseHeaders?: { name: string }[];
    }) => {
      const { requestId, responseStatusCode, responseHeaders } = event;
      // Chromium can report a cancelled stream again without a response.
      if (responseStatusCode === undefined) return;
      try {
        if (
          (responseStatusCode >= 300 && responseStatusCode < 400) ||
          responseHeaders?.some(({ name }) => name.toLowerCase() === 'refresh')
        ) {
          blocked.push('Firestore listener redirect');
          await cdp.send('Fetch.failRequest', {
            requestId,
            errorReason: 'BlockedByClient',
          });
        } else {
          await cdp.send('Fetch.continueResponse', { requestId });
        }
      } catch {
        blocked.push('guarded Firestore failure');
        await cdp
          .send('Fetch.failRequest', {
            requestId,
            errorReason: 'BlockedByClient',
          })
          .catch(() => undefined);
      }
    },
  );
  await cdp.send('Fetch.enable', {
    patterns: [{ urlPattern: `${firestoreListen}*`, requestStage: 'Response' }],
  });

  await context.route('**/*', async (route) => {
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
    const frame = requestFrame(request);
    const mainFrame = page.mainFrame();
    if (request.isNavigationRequest() && (!frame || !frame.parentFrame())) {
      if (
        frame !== mainFrame ||
        request.method() !== 'GET' ||
        url.href !== allowedDocument?.href
      ) {
        await block(route, 'document policy');
      } else {
        await forwardWithoutRedirects(route);
      }
      return;
    }
    if (
      /^checkout\.stripe\.com\.?$/.test(url.hostname) &&
      /^\/(?:(?:c|g)\/)?(?:pay|setup)\/cs_(?:test|live)_/.test(url.pathname)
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
      /(^|\.)(?:sentry\.io|posthog\.com|google-analytics\.com|googletagmanager\.com)$/.test(
        url.hostname,
      ) ||
      (stripeTelemetryOrigins.has(url.origin) &&
        !stripeTelemetry.has(`${url.origin}${url.pathname}`))
    ) {
      logBlockedReceiptRequest(request, true);
      await route.abort();
      return;
    }
    const method = request.method();
    const endpoint = `${url.origin}${url.pathname}`;
    const mainDocument = withoutFragment(
      new URL(mainFrame.url() || 'about:blank'),
    );
    const onLocalPage =
      mainDocument.origin === checkoutAppOrigin &&
      allowedDocument?.origin === checkoutAppOrigin;
    const fromLocalApp = frame === mainFrame && onLocalPage;
    const onHostedPage =
      stripeTestSession !== undefined &&
      allowedDocument?.origin === stripeCheckoutOrigin &&
      mainDocument.href === allowedDocument.href;

    if (
      onLocalPage &&
      (DEMODB_HOST.test(url.hostname) || GITHUB_HOST.test(url.hostname))
    ) {
      // The fixture handlers synthesize these responses locally.
      await route.fallback();
      return;
    }

    if (
      endpoint === firestoreListen &&
      fromLocalApp &&
      ['GET', 'POST'].includes(method)
    ) {
      await route.continue();
      return;
    }

    const readMethod = ['GET', 'HEAD', 'OPTIONS'].includes(method);
    const localAsset =
      url.origin === checkoutAppOrigin ||
      (fromLocalApp &&
        !request.isNavigationRequest() &&
        localReadApiOrigins.has(url.origin)) ||
      (url.origin === 'https://auth.sneat.co' &&
        url.pathname.startsWith('/__/auth/')) ||
      (url.origin === 'https://www.gstatic.com' &&
        url.pathname.startsWith('/firebasejs/')) ||
      isRecaptchaAsset(url);
    const hostedAsset =
      stripeAssetOrigins.has(url.origin) || isRecaptchaAsset(url);
    let supported =
      readMethod &&
      ((onLocalPage && localAsset) || (onHostedPage && hostedAsset));
    if (
      url.origin === firebaseAuthOrigin ||
      url.origin === firebaseTokenOrigin
    ) {
      // Firebase uses POST for password sign-in, user lookup and token refresh.
      // Account creation, profile writes and deletion have no place here.
      supported =
        fromLocalApp &&
        ((method === 'GET' &&
          url.origin === firebaseAuthOrigin &&
          url.pathname === '/v1/projects') ||
          (method === 'POST' &&
            ((endpoint ===
              `${firebaseAuthOrigin}/v1/accounts:signInWithPassword` &&
              allowedDocument?.pathname === '/login' &&
              mainDocument.pathname === '/login') ||
              endpoint === `${firebaseAuthOrigin}/v1/accounts:lookup` ||
              (endpoint === `${firebaseTokenOrigin}/v1/token` &&
                new URLSearchParams(request.postData() ?? '')
                  .getAll('grant_type')
                  .join(',') === 'refresh_token'))));
    } else if (
      url.origin === stripeApiOrigin ||
      stripeTelemetry.has(endpoint)
    ) {
      const paymentPage = `/v1/payment_pages/${stripeTestSession}`;
      const stripeFrame = stripeAssetOrigins.has(frameOrigin(frame));
      const trustedInitFrame =
        frame === mainFrame ||
        (frameOrigin(frame) === stripeJsOrigin &&
          frame?.parentFrame() === mainFrame);
      const init = method === 'POST' && url.pathname === `${paymentPage}/init`;
      supported =
        onHostedPage &&
        !request.isNavigationRequest() &&
        ((stripeTelemetry.has(endpoint) &&
          stripeFrame &&
          (method === 'POST' || readMethod)) ||
          (url.origin === stripeApiOrigin &&
            ((init && trustedInitFrame) ||
              (frame === mainFrame &&
                readMethod &&
                (url.pathname === paymentPage ||
                  (url.pathname === '/v1/elements/sessions' &&
                    url.searchParams.get('checkout_session') ===
                      stripeTestSession))))));
      if (!supported && stripeTelemetry.has(endpoint)) {
        logBlockedReceiptRequest(request, true);
        await route.abort();
        return;
      }
    }

    if (!supported) {
      await block(
        route,
        onHostedPage
          ? 'hosted TEST support policy'
          : 'local app support policy',
      );
      return;
    }
    // Successive browser redirects can bypass the Playwright route callback.
    // Forward all otherwise allowed subresources and subframes one hop only.
    await forwardWithoutRedirects(route);
  });

  return {
    allowCheckout(policy: (request: Request) => boolean) {
      allowCheckout = policy;
    },
    allowDocument(document: URL) {
      const session = hostedTestSession(document);
      if (
        document.username ||
        document.password ||
        (document.origin !== checkoutAppOrigin && !session)
      ) {
        throw new Error('Invalid TEST document in the provider guard.');
      }
      allowedDocument = withoutFragment(document);
      stripeTestSession = session;
      setupInitialization = { started: 0, succeeded: 0, inFlight: 0 };
    },
    settledSetupInitialization() {
      const { started, succeeded, inFlight } = setupInitialization;
      return started > 0 && succeeded === started && inFlight === 0
        ? succeeded
        : undefined;
    },
    assertNoBlockedRequests() {
      if (blocked.length) {
        throw new Error(`The provider guard blocked: ${blocked.join(', ')}.`);
      }
    },
  };
}
