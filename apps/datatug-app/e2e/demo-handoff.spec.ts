import { BrowserContext, Page, Route } from '@playwright/test';
import { expect, test } from './helpers/demodb-guard';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * G-0: a hand-off from datatug.io (`/demo?scenario=<id>&q=<question>&lang=<en|ru>`) must show the holding page
 * and keep the visitor's question out of every analytics and error report. Before this the router threw NG04002,
 * Sentry's crash-report dialog opened, the address bar was rewritten to `/` and the question was lost.
 *
 * MUST run against the PRODUCTION build (real Sentry DSN, optional analytics disabled): see
 * playwright.demo-handoff.config.ts, `pnpm e2e:demo-handoff`. Nothing here talks to a third party: every
 * request to a host other than the app's own is recorded and answered with an empty reply.
 *
 * Set DEMO_SHOTS_DIR to also write a screenshot of every page state.
 */
const SENTRY_DIALOG = '.sentry-error-embed';

/**
 * The page's own header title. The Chat page keeps its Chat settings modal mounted
 * (keepContentsMounted), so a bare `ion-title` with text "Chat" also matches that
 * modal's hidden "Chat settings" title; scope to the page title component instead.
 */
const pageTitle = (page: Page, title: string) =>
  page.locator('sneat-datatug-page-title ion-title', { hasText: title });
const MARKER = 'ZEBRA-SECRET-QUESTION-7731';
const CANONICAL_PROJECT = '/project/github.com/datatug/datatug-demo-project/demo-project-1';
const CANONICAL_CHAT = `${CANONICAL_PROJECT}/-/chat`;
const CANONICAL_START_CHAT = `${CANONICAL_PROJECT}/-/start-chat`;

const EN_QUESTION = `Which countries listen to the most jazz per person? ${MARKER} <b>bold</b> <img src=x onerror="window.__pwned=1">`;
const RU_QUESTION = `Какие страны слушают больше всего джаза на душу населения? ${MARKER} 🎷`;
const SCENARIO = 'countries-music-per-capita';

interface OwnedRoute {
  url: string;
  handler: (route: Route) => Promise<void>;
  pending: Set<Promise<void>>;
}
const ownedRoutes = new WeakMap<BrowserContext, OwnedRoute[]>();

async function routeForTest(
  context: BrowserContext,
  url: string,
  handler: (route: Route) => Promise<void>,
): Promise<void> {
  const pending = new Set<Promise<void>>();
  const tracked = async (route: Route): Promise<void> => {
    const completion = handler(route);
    pending.add(completion);
    try {
      await completion;
    } finally {
      pending.delete(completion);
    }
  };
  const routes = ownedRoutes.get(context) ?? [];
  routes.push({ url, handler: tracked, pending });
  ownedRoutes.set(context, routes);
  await context.route(url, tracked);
}

test.afterEach(async ({ context }) => {
  // Stop new lazy loads while all privacy guards are still installed, then
  // drain only this spec's callbacks before their request context is disposed.
  // Keep the shared DemoDB/GitHub guard and its assertions intact; handler
  // failures remain test failures rather than being ignored during teardown.
  for (const page of context.pages()) {
    if (!page.isClosed()) await page.goto('about:blank');
  }
  for (const route of ownedRoutes.get(context) ?? []) {
    await context.unroute(route.url, route.handler);
    await Promise.all(route.pending);
  }
  ownedRoutes.delete(context);
});

const SENTENCE = {
  en: {
    withQuestion:
      'This is the question you asked. The live demo is not open yet; it opens here soon.',
    without: 'The live demo is not open yet; it opens here soon.',
  },
  ru: {
    withQuestion:
      'Это ваш вопрос. Живое демо ещё не открыто, скоро оно появится здесь.',
    without: 'Живое демо ещё не открыто, скоро оно появится здесь.',
  },
};

interface External {
  url: string;
  method: string;
  body: string;
}

/** Records, and answers with nothing, every request that is not the app's own origin. */
async function stubExternal(
  context: BrowserContext,
  own: (origin: string) => boolean,
): Promise<External[]> {
  const seen: External[] = [];
  await routeForTest(context, '**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (own(url.origin)) return route.continue();
    seen.push({
      url: request.url(),
      method: request.method(),
      body: request.postData() ?? '',
    });
    const type = request.resourceType();
    if (type === 'script')
      return route.fulfill({
        status: 200,
        contentType: 'text/javascript',
        body: '',
      });
    if (type === 'image') return route.fulfill({ status: 204 });
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: '{}',
    });
  });
  return seen;
}

/**
 * Sentry's report dialog is an embed script fetched from the ingest host, and the stand-in above answers every
 * third-party script with an empty one, so `.sentry-error-embed` can never appear here. The request for that
 * script is the proof that the app asked for the dialog, so a "no dialog" assertion is made on both.
 */
const dialogRequested = (external: External[]): boolean =>
  external.some((request) => request.url.includes('/api/embed/error-page'));

/** True for `domain` itself and its subdomains, never for a host that only contains it (`sentry.io.example`). */
const isHostOrSubdomain = (host: string, domain: string): boolean =>
  host === domain || host.endsWith(`.${domain}`);

/**
 * Resolves once Sentry has sent the report of an error thrown after this call (its next request to the ingest
 * host), or after `ms` if none comes. Start it before throwing the probe: the report usually leaves within
 * milliseconds, so a fixed multi-second sleep only slowed every privacy test down.
 */
async function sentryReport(page: Page, ms = 3000): Promise<void> {
  await page
    .waitForRequest((request) => isHostOrSubdomain(new URL(request.url()).hostname, 'sentry.io'), { timeout: ms })
    .catch(() => undefined);
}

/**
 * Lets an asynchronous reaction (Sentry's crash dialog, a late request) happen before an absence is asserted:
 * waits until the page has had no network traffic for 500 ms instead of sleeping a fixed time.
 */
async function settle(page: Page): Promise<void> {
  await page.waitForLoadState('networkidle');
}

function consoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on(
    'console',
    (message) => message.type() === 'error' && errors.push(message.text()),
  );
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

async function noHorizontalScroll(page: Page): Promise<void> {
  const widths = await page.evaluate(() => {
    const inner = document
      .querySelector('ion-content')
      ?.shadowRoot?.querySelector('.inner-scroll');
    return {
      page: [
        document.documentElement.scrollWidth,
        document.documentElement.clientWidth,
      ],
      body: [document.body.scrollWidth, document.body.clientWidth],
      content: inner ? [inner.scrollWidth, inner.clientWidth] : [0, 0],
    };
  });
  for (const [name, [scroll, client]] of Object.entries(widths)) {
    expect(
      scroll,
      `${name} scrolls sideways (${scroll} > ${client})`,
    ).toBeLessThanOrEqual(client);
  }
}

async function shot(page: Page, name: string): Promise<void> {
  const dir = process.env['DEMO_SHOTS_DIR'];
  if (!dir) return;
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`) });
}

const HANDOFF_HOST = 'https://handoff.datatug.test';

/**
 * Serves the production build on an https host (Sentry diagnostics remain configured, while DataTug optional
 * analytics stay disabled), and stands in for Google Analytics with a script that
 * reports what gtag.js reports: the page location and every command.
 */
async function onProductionLikeHost(
  context: BrowserContext,
  baseURL: string,
): Promise<External[]> {
  const external = await stubExternal(
    context,
    (o) => o === HANDOFF_HOST || o === baseURL,
  );
  await routeForTest(context, `${HANDOFF_HOST}/**`, async (route) => {
    const url = new URL(route.request().url());
    const response = await route.fetch({
      url: baseURL + url.pathname + url.search,
    });
    await route.fulfill({ response });
  });
  await routeForTest(
    context,
    'https://www.googletagmanager.com/**',
    async (route) => {
      external.push({ url: route.request().url(), method: 'GET', body: '' });
      await route.fulfill({
        status: 200,
        contentType: 'text/javascript',
        body: `(function(){var dl=window.dataLayer=window.dataLayer||[];
        function report(args){new Image().src='https://www.google-analytics.com/g/collect?dl='+encodeURIComponent(location.href)+'&cmd='+encodeURIComponent(JSON.stringify(Array.prototype.slice.call(args)));}
        dl.slice().forEach(report);var push=dl.push;dl.push=function(a){report(a);return push.apply(dl,arguments);};})();`,
      });
    },
  );
  return external;
}

const leaks = (external: External[]): string[] =>
  external
    .filter((request) =>
      [request.url, request.body].some(
        (text) =>
          text.includes(MARKER) ||
          text.includes(encodeURIComponent(MARKER)) ||
          text.includes(SCENARIO),
      ),
    )
    .map((request) => request.method + ' ' + request.url.slice(0, 120));

// Shared by the privacy suites below.
const hasMarker = (text: string): boolean => {
  let decoded = text;
  for (let i = 0; i < 3; i++) {
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      break;
    }
  }
  return text.includes(MARKER) || decoded.includes(MARKER);
};

/** Everything the page did with the address after it was loaded, and where the question could have gone. */
async function openAndWatch(
  page: Page,
  context: BrowserContext,
  baseURL: string,
  path: string,
  ready: () => Promise<void>,
) {
  const external = await onProductionLikeHost(context, baseURL);
  await page.addInitScript(() => {
    const log: string[] = ((window as unknown as { __urls: string[] }).__urls =
      []);
    for (const name of ['pushState', 'replaceState'] as const) {
      const original = history[name].bind(history);
      history[name] = (state: unknown, title: string, url?: string | URL | null) => {
        log.push(`${name} ${String(url)}`);
        original(state, title, url);
        log.push(`${name} -> ${location.href}`);
      };
    }
    addEventListener('popstate', () => log.push(`popstate ${location.href}`));
  });
  const requests: string[] = [];
  page.on('request', (request) => {
    if (!request.isNavigationRequest()) requests.push(request.url());
  });
  await page.goto(`${HANDOFF_HOST}${path}`);
  await ready();
  // Make Sentry report something, so that its breadcrumbs and request URL are on the wire too.
  const reported = sentryReport(page);
  await page.evaluate(() =>
    setTimeout(() => {
      throw new Error('R2 probe: an uncaught error');
    }),
  );
  await reported;
  return { external, requests };
}

/**
 * The question is nowhere: not in the address, the history, the title, the storage, a request. The one place a
 * hand-off address that may echo its question keeps it, as on main, is this tab's sessionStorage, so that a
 * reload shows the holding page again (`keptForReload`).
 */
async function expectNoQuestion(
  page: Page,
  watched: { external: External[]; requests: string[] },
  keptForReload = false,
) {
  await expectDiagnosticsWithoutOptionalTracking(page, watched.external);
  expect(hasMarker(page.url()), `address bar ${page.url()}`).toBe(false);
  const state = await page.evaluate(() => ({
    title: document.title,
    session: JSON.stringify(Object.entries(sessionStorage)),
    local: JSON.stringify(Object.entries(localStorage)),
    recorded: (window as unknown as { __urls: string[] }).__urls,
    // every entry of the session history (the Navigation API, in Chromium)
    entries: (
      window as unknown as {
        navigation: { entries: () => { url: string }[] };
      }
    ).navigation
      .entries()
      .map((entry) => entry.url),
  }));
  expect(state.title.includes(MARKER)).toBe(false);
  expect(hasMarker(state.session), 'sessionStorage').toBe(keptForReload);
  expect(hasMarker(state.local), 'localStorage').toBe(false);
  expect(state.recorded.filter(hasMarker), 'history calls').toEqual([]);
  expect(state.entries.filter(hasMarker), 'history entries').toEqual([]);
  expect(watched.requests.filter(hasMarker), 'own requests').toEqual([]);
  expect(leaks(watched.external), 'third-party requests').toEqual([]);
}


/** Absence of optional SDK traffic is now the launch contract. Sentry's probe
 * still exercises the outgoing observer, and the separate GA control below
 * proves that the stub can detect a location leak when explicitly invoked.
 */
async function expectDiagnosticsWithoutOptionalTracking(
  page: Page,
  external: External[],
) {
  // Finish lazy chunk/preload requests and the error probe before evaluating
  // the observer or ending the test's intercepted request context.
  await page.waitForLoadState('networkidle');
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { __datatugOptionalTrackingDisabled?: boolean })
          .__datatugOptionalTrackingDisabled,
    ),
  ).toBe(true);
  const hosts = external.map((request) => new URL(request.url).hostname);
  expect(
    hosts.filter(
      (host) =>
        isHostOrSubdomain(host, 'google-analytics.com') ||
        isHostOrSubdomain(host, 'googletagmanager.com') ||
        isHostOrSubdomain(host, 'posthog.com'),
    ),
    'optional analytics must not start',
  ).toEqual([]);
  expect(
    hosts.some((host) => isHostOrSubdomain(host, 'sentry.io')),
    'Sentry error probe exercises the observer',
  ).toBe(true);
}

const VIEWPORTS = [
  { name: '390', width: 390, height: 844 },
  { name: '1440', width: 1440, height: 900 },
];

test.describe('the hand-off holding page', () => {
  // Founder 2026-10-23: "make datatug.app/demo open the demo project". `/demo` without a question is a replacing
  // redirect to the demo project (the next test); only a question still gets the holding page, which shows it back.
  test('/demo without a question opens the demo project, keeps the query (utm_…), and replaces itself in the history', async ({
    page,
    context,
    baseURL,
  }) => {
    const origin = new URL(baseURL ?? '').origin;
    const external = await stubExternal(context, (o) => o === origin);
    const errors = consoleErrors(page);
    await page.goto('/debug');
    await page.goto('/demo?utm_source=landing&utm_medium=cta&lang=en');
    await expect
      .poll(() => new URL(page.url()).pathname + new URL(page.url()).search, { timeout: 20_000 })
      .toBe(`${CANONICAL_PROJECT}?utm_source=landing&utm_medium=cta&lang=en`);
    await expect(page.locator('#demo-holding-message')).toHaveCount(0);
    const entries = await page.evaluate(() =>
      (window as unknown as { navigation: { entries: () => { url: string | null }[] } }).navigation
        .entries()
        .flatMap((entry) => (entry.url ? [new URL(entry.url, location.href).pathname] : [])),
    );
    expect(entries).not.toContain('/demo');
    await page.goBack();
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 20_000 }).toBe('/debug');
    await settle(page); // Sentry injects its dialog asynchronously
    await expect(page.locator(SENTRY_DIALOG)).toHaveCount(0);
    expect(dialogRequested(external)).toBe(false);
    expect(errors).toEqual([]);
  });

  // founder 2026-10-24: `/demo/start` is the demo's short opening address, with exactly the behaviour of `/demo`
  for (const path of ['/demo', '/Demo', '/demo;x=1', '/demo/start', '/Demo/Start/']) {
    test(`${path} without any query opens the demo project`, async ({ page, context, baseURL }) => {
      const origin = new URL(baseURL ?? '').origin;
      await stubExternal(context, (o) => o === origin);
      await page.goto(path);
      await expect
        .poll(() => new URL(page.url()).pathname + new URL(page.url()).search, { timeout: 20_000 })
        .toBe(CANONICAL_PROJECT);
    });
  }

  for (const lang of ['en', 'ru'] as const) {
    for (const withQuestion of [true]) {
      for (const viewport of VIEWPORTS) {
        const question = lang === 'en' ? EN_QUESTION : RU_QUESTION;
        const label = `${lang}, ${withQuestion ? 'with' : 'without'} a question, ${viewport.name} px`;

        test(`/demo in ${label}`, async ({ page, context, baseURL }) => {
          const origin = new URL(baseURL ?? '').origin;
          const external = await stubExternal(context, (o) => o === origin);
          await page.setViewportSize({
            width: viewport.width,
            height: viewport.height,
          });
          const errors = consoleErrors(page);
          const idb = await recordIndexedDb(page);

          const query = `?scenario=${SCENARIO}${withQuestion ? `&q=${encodeURIComponent(question)}` : ''}&lang=${lang}`;
          await page.goto(`/demo${query}`);

          // The page, in the visitor's language, with her question as text.
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible({
            timeout: 20_000,
          });
          await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
          const sentence = withQuestion
            ? SENTENCE[lang].withQuestion
            : SENTENCE[lang].without;
          await expect(page.locator('#demo-holding-message')).toContainText(
            sentence,
          );
          if (withQuestion) {
            await expect(page.locator('blockquote')).toHaveText(question);
            await expect(
              page.locator('blockquote b, blockquote img'),
            ).toHaveCount(0); // text, never markup
          } else {
            await expect(page.locator('blockquote')).toHaveCount(0);
          }
          expect(
            await page.evaluate(
              () => (window as unknown as { __pwned?: number }).__pwned,
            ),
          ).toBeUndefined();

          // The tab title and the document language follow the page's language.
          await expect(page).toHaveTitle(
            lang === 'en' ? 'DataTug live demo' : 'Живое демо DataTug',
          );
          await expect(page.locator('html')).toHaveAttribute('lang', lang);

          // The address bar no longer carries the question, the scenario or the language.
          expect(
            new URL(page.url()).pathname + new URL(page.url()).search,
          ).toBe('/demo');

          // Two links: the shared nested demo project as the home page opens it, and the site.
          await expect(
            page.getByRole('link', {
              name:
                lang === 'en' ? 'Open the demo project' : 'Открыть демо-проект',
            }),
          ).toHaveAttribute('href', '/project/github.com/datatug/datatug-demo-project/demo-project-1');
          await expect(
            page.getByRole('link', {
              name: lang === 'en' ? 'Back to the site' : 'Назад на сайт',
            }),
          ).toHaveAttribute('href', 'https://datatug.io/');

          // One main landmark, nothing scrolls sideways, no crash.
          await expect(page.getByRole('main')).toHaveCount(1);
          await noHorizontalScroll(page);
          await settle(page); // Sentry injects its dialog asynchronously
          await expect(page.locator(SENTRY_DIALOG)).toHaveCount(0);
          expect(dialogRequested(external)).toBe(false);
          expect(errors).toEqual([]);
          // No database of the app's own (chat sessions, query results, ...). The Firebase SDK of the app shell
          // opens its own on every route, this one included, exactly as on main.
          expect(
            (await idb()).filter(
              (call) => !/ (firebase|validate-browser-context)/.test(call),
            ),
          ).toEqual([]);

          await shot(
            page,
            `${lang}-${withQuestion ? 'question' : 'bare'}-${viewport.name}`,
          );

          // A reload shows the same page; the question is still there and the URL is still clean.
          await page.reload();
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible({
            timeout: 20_000,
          });
          await expect(page.locator('#demo-holding-message')).toContainText(
            sentence,
          );
          if (withQuestion)
            await expect(page.locator('blockquote')).toHaveText(question);
          expect(
            new URL(page.url()).pathname + new URL(page.url()).search,
          ).toBe('/demo');
          await noHorizontalScroll(page);
          expect(errors).toEqual([]);
        });
      }
    }
  }

  test('/demo?q=… with sessionStorage and localStorage blocked: the question is shown, the URL is clean, a reload (no question left) opens the demo project', async ({
    page,
    context,
    baseURL,
  }) => {
    const origin = new URL(baseURL ?? '').origin;
    const external = await stubExternal(context, (o) => o === origin);
    // What a browser set to block site data does: merely touching the property throws a SecurityError.
    await page.addInitScript(() => {
      for (const name of ['sessionStorage', 'localStorage']) {
        Object.defineProperty(window, name, {
          configurable: true,
          get() {
            throw new DOMException(
              'The operation is insecure.',
              'SecurityError',
            );
          },
        });
      }
    });
    await page.goto(`/demo?q=${encodeURIComponent(EN_QUESTION)}&lang=en`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.locator('blockquote')).toHaveText(EN_QUESTION);
    expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(
      '/demo',
    );
    await expect(page.locator(SENTRY_DIALOG)).toHaveCount(0);

    await page.reload();
    await expect
      .poll(() => new URL(page.url()).pathname + new URL(page.url()).search, { timeout: 20_000 })
      .toBe(CANONICAL_PROJECT);
    await expect(page.locator('blockquote')).toHaveCount(0);
    await expect(page.locator(SENTRY_DIALOG)).toHaveCount(0);
    expect(dialogRequested(external)).toBe(false);
  });

  test('the query is out of the address bar before the app has even started, and a reload at that moment loses nothing', async ({
    page,
    context,
    baseURL,
  }) => {
    const origin = new URL(baseURL ?? '').origin;
    await stubExternal(context, (o) => o === origin);
    // The app bundle never arrives: only index.html's first script has run.
    await page.route(/\/main[-.][^/]*\.js$/, (route) => route.abort());
    await page.goto(
      `/demo?scenario=${SCENARIO}&q=${encodeURIComponent(EN_QUESTION)}&lang=en`,
      { waitUntil: 'commit' },
    );
    await page.waitForLoadState('domcontentloaded');
    expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(
      '/demo',
    );
    await expect(page.locator('blockquote')).toHaveCount(0); // the app did not run

    await page.unroute(/\/main[-.][^/]*\.js$/);
    await page.reload();
    await expect(page.locator('blockquote')).toHaveText(EN_QUESTION, {
      timeout: 20_000,
    });
    expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(
      '/demo',
    );
  });

  for (const path of ['/demo;x=1', '/Demo', '/DEMO/', '/demo;x=1/', '/demo/start', '/Demo/Start/']) {
    test(`${path}?q=… (matrix parameter, letter case, trailing slash) shows the same page and strips the query`, async ({
      page,
      context,
      baseURL,
    }) => {
      const origin = new URL(baseURL ?? '').origin;
      const external = await stubExternal(context, (o) => o === origin);
      const errors = consoleErrors(page);
      await page.goto(
        `${path}?scenario=${SCENARIO}&q=${encodeURIComponent(EN_QUESTION)}&lang=en`,
      );
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.locator('blockquote')).toHaveText(EN_QUESTION);
      await expect(page.locator('#demo-holding-message')).toContainText(
        SENTENCE.en.withQuestion,
      );
      expect(new URL(page.url()).search).toBe('');
      expect(page.url()).not.toContain(MARKER);
      await settle(page); // Sentry injects its dialog asynchronously
      await expect(page.locator(SENTRY_DIALOG)).toHaveCount(0);
      expect(dialogRequested(external)).toBe(false);
      expect(errors).toEqual([]);
    });
  }

  test('a visitor who came from the Russian pages of datatug.ai goes back to its Russian home page', async ({
    page,
    context,
    baseURL,
  }) => {
    const origin = new URL(baseURL ?? '').origin;
    await stubExternal(context, (o) => o === origin);
    await page.goto('/demo?q=Hi&lang=ru', {
      referer: 'https://datatug.ai/ru/some/page?q=secret',
    });
    await expect(
      page.getByRole('link', { name: 'Назад на сайт' }),
    ).toHaveAttribute('href', 'https://datatug.ai/ru/');
  });

  test('a visitor who came from the DataTug.app landing goes back to its root (its Russian home page from the Russian pages), and one who came from the app itself goes to datatug.io', async ({
    page,
    context,
    baseURL,
  }) => {
    const origin = new URL(baseURL ?? '').origin;
    await stubExternal(context, (o) => o === origin);
    await page.goto('/demo?q=Hi&lang=en', {
      referer: 'https://datatug.app/en/pricing/?q=secret',
    });
    await expect(
      page.getByRole('link', { name: 'Back to the site' }),
    ).toHaveAttribute('href', 'https://datatug.app/');
    await page.goto('/demo?q=Hi&lang=ru', {
      referer: 'https://datatug.app/ru/some/page?q=secret',
    });
    await expect(
      page.getByRole('link', { name: 'Назад на сайт' }),
    ).toHaveAttribute('href', 'https://datatug.app/ru/');
    await page.goto('/demo?q=Hi&lang=en', {
      referer: 'https://datatug.app/home',
    });
    await expect(
      page.getByRole('link', { name: 'Back to the site' }),
    ).toHaveAttribute('href', 'https://datatug.io/');
  });

  test('blank lines in the question are collapsed and the quote picks its own text direction', async ({
    page,
    context,
    baseURL,
  }) => {
    const origin = new URL(baseURL ?? '').origin;
    await stubExternal(context, (o) => o === origin);
    await page.goto(`/demo?q=${encodeURIComponent('one\n\n\n\n\ntwo')}`);
    await expect(page.locator('blockquote')).toHaveText('one\n\ntwo', {
      timeout: 20_000,
    });
    await expect(page.locator('blockquote')).toHaveAttribute('dir', 'auto');
  });

  test('leaving through the "Open the demo project" link puts the title and language back, and Back brings the page\'s own again', async ({
    page,
    context,
    baseURL,
  }) => {
    const origin = new URL(baseURL ?? '').origin;
    await stubExternal(context, (o) => o === origin);
    await page.goto('/demo?q=hi&lang=ru');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page).toHaveTitle('Живое демо DataTug');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');

    await page.getByRole('link', { name: 'Открыть демо-проект' }).click();
    // The shared nested project, as the home page opens it.
    await expect(page).toHaveURL(/\/project\/github\.com\/datatug\/datatug-demo-project\/demo-project-1$/);
    // The app's own defaults (index.html): the page kept in the Ionic stack must not leave its own behind.
    await expect(page).toHaveTitle('DataTug.app');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    await page.goBack();
    await expect(page).toHaveURL(/\/demo$/);
    await expect(
      page.locator('sneat-datatug-demo-holding').getByRole('heading', { level: 1 }),
    ).toBeVisible();
    await expect(page).toHaveTitle('Живое демо DataTug');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  });

  test('on app.incidentius.com the hand-off addresses go to the root: no failed navigation, no crash dialog, query stripped', async ({
    page,
    context,
    baseURL,
  }) => {
    const HOST = 'https://app.incidentius.com';
    const external = await stubExternal(
      context,
      (o) => o === HOST || o === baseURL,
    );
    await routeForTest(context, `${HOST}/**`, async (route) => {
      const url = new URL(route.request().url());
      const response = await route.fetch({
        url: (baseURL ?? '') + url.pathname + url.search,
      });
      await route.fulfill({ response });
    });
    const errors = consoleErrors(page);
    await page.goto(
      `${HOST}/demo?q=${encodeURIComponent(EN_QUESTION)}&lang=en`,
    );
    await expect(page).not.toHaveURL(/\/demo/, { timeout: 20_000 });
    expect(new URL(page.url()).search).toBe('');
    await settle(page); // Sentry injects its dialog asynchronously
    await expect(page.locator(SENTRY_DIALOG)).toHaveCount(0);
    expect(dialogRequested(external)).toBe(false);
    expect(errors.filter((e) => e.includes('NG04002'))).toEqual([]);
    await expect(page.locator('blockquote')).toHaveCount(0);
  });

  test('a long question is cut at 1000 bytes and says so', async ({
    page,
    context,
    baseURL,
  }) => {
    const origin = new URL(baseURL ?? '').origin;
    await stubExternal(context, (o) => o === origin);
    await page.goto(`/demo?q=${encodeURIComponent('ж'.repeat(900))}&lang=ru`);
    await expect(page.locator('blockquote')).toHaveText('ж'.repeat(500), {
      timeout: 20_000,
    });
    await expect(page.locator('.note')).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await noHorizontalScroll(page);
  });

  test('a question that is one very long word does not scroll sideways at 390 px', async ({
    page,
    context,
    baseURL,
  }) => {
    const origin = new URL(baseURL ?? '').origin;
    await stubExternal(context, (o) => o === origin);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/demo?q=${'x'.repeat(900)}`);
    await expect(page.locator('blockquote')).toBeVisible({ timeout: 20_000 });
    await noHorizontalScroll(page);
  });

  for (const path of [
    '/project/github.com/datatug/chinook-demo/chat',
    '/project/github.com/Datatug/Chinook-Demo/chat',
    '/project/github.com/datatug/chinook-demo/tree/HEAD/-/chat',
  ]) {
    test(`the old demo project chat address (${path}?msg=…) is moved to start-chat, shows the question, and has a clean URL`, async ({
      page,
      context,
      baseURL,
    }) => {
      const origin = new URL(baseURL ?? '').origin;
      const external = await stubExternal(context, (o) => o === origin);
      const errors = consoleErrors(page);
      await page.goto(
        `${path}?msg=${encodeURIComponent(EN_QUESTION)}&q=ignored&lang=ru`,
      );
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.locator('blockquote')).toHaveText(EN_QUESTION); // msg wins over q
      await expect(page.locator('#demo-holding-message')).toContainText(
        SENTENCE.ru.withQuestion,
      );
      // The former repository is an alias of the shared project's start-chat page, with no query.
      expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(
        CANONICAL_START_CHAT,
      );
      await settle(page); // Sentry injects its dialog asynchronously
      await expect(page.locator(SENTRY_DIALOG)).toHaveCount(0);
      expect(dialogRequested(external)).toBe(false);
      // No "Something went wrong" toast and no logged error either (the nav context used to throw on this address).
      await expect(page.locator('ion-toast')).toHaveCount(0);
      expect(errors).toEqual([]);
    });
  }

  for (const path of [
    '/project/github.com/someone/else/chat',
    '/project/github.com/store/x/chat', // an owner called `store` is not a store: no error toast
    '/project/github.com/datatug/chinook-demo-evil/chat',
    '/project/github.com/datatug/chinook-demo/tree/0123abcd4567ef89/-/chat',
  ]) {
    test(`the old chat address of any other repository (${path}?msg=…) is moved to start-chat, never shows the message, claims no demo, and still strips the URL`, async ({
      page,
      context,
      baseURL,
    }) => {
      const origin = new URL(baseURL ?? '').origin;
      const external = await stubExternal(context, (o) => o === origin);
      const errors = consoleErrors(page);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`${path}?msg=${encodeURIComponent(EN_QUESTION)}&lang=en`);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        'DataTug',
        { timeout: 20_000 },
      );
      await expect(page.locator('#demo-holding-message')).toHaveText(
        'This page is not available yet.',
      );
      const body =
        (await page.locator('body').innerText()) + (await page.content());
      expect(body).not.toContain(MARKER);
      expect(body).not.toContain('Which countries');
      await expect(page.locator('blockquote')).toHaveCount(0);
      await expect(
        page.getByRole('link', { name: 'Open the demo project' }),
      ).toHaveCount(0);
      expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(
        path.replace(/chat$/, 'start-chat'),
      );
      await noHorizontalScroll(page);
      await shot(
        page,
        `neutral-${path.includes('tree') ? 'tree' : path.includes('evil') ? 'evil' : 'other'}-390`,
      );

      // Reload: still nothing, and blocked or not, the message is not kept anywhere it could come back from.
      await page.reload();
      await expect(page.locator('#demo-holding-message')).toHaveText(
        'This page is not available yet.',
      );
      expect(await page.content()).not.toContain(MARKER);
      const kept = await page.evaluate(() =>
        JSON.stringify(Object.entries(sessionStorage)),
      );
      expect(kept).not.toContain(MARKER);
      await settle(page);
      await expect(page.locator(SENTRY_DIALOG)).toHaveCount(0);
      expect(dialogRequested(external)).toBe(false);
      await expect(page.locator('ion-toast')).toHaveCount(0);
      expect(errors).toEqual([]);
    });
  }

  // G-A1b: the short project route and the holding page share the project chat address. With a question the
  // holding page (the chat cannot run it yet, and it must not be lost); without one, the project's own chat page.
  // The demo flag is off in this production build and is not consulted either way.
  const TRUSTED = CANONICAL_CHAT;

  test('the demo project chat address with no question is the project chat page, not the holding page, and keeps its URL', async ({
    page,
    context,
    baseURL,
  }) => {
    const origin = new URL(baseURL ?? '').origin;
    const external = await stubExternal(context, (o) => o === origin);
    await page.goto(TRUSTED);
    await expect(pageTitle(page, 'Chat')).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.locator('#demo-holding-message')).toHaveCount(0);
    await expect(page.locator('blockquote')).toHaveCount(0);
    await expect(page).not.toHaveTitle('DataTug live demo');
    expect(new URL(page.url()).pathname).toBe(TRUSTED);
    await settle(page); // Sentry injects its dialog asynchronously
    await expect(page.locator(SENTRY_DIALOG)).toHaveCount(0);
    expect(dialogRequested(external)).toBe(false);
  });

  for (const query of ['?lang=ru', '?msg=', '?msg=%20%20&utm_source=x']) {
    test(`the demo project chat address with ${query} (no question) is the project chat page, and its query is stripped`, async ({
      page,
      context,
      baseURL,
    }) => {
      const origin = new URL(baseURL ?? '').origin;
      await stubExternal(context, (o) => o === origin);
      await page.goto(TRUSTED + query);
      await expect(pageTitle(page, 'Chat')).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.locator('#demo-holding-message')).toHaveCount(0);
      expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(
        CANONICAL_CHAT,
      );
    });
  }

  // Review minor 11: what only a project page has. The problem page ("No DataTug project here", "This address is not
  // supported") also has a header, so a header proves nothing. The stand-in for GitHub answers with `{}`, which is a
  // project file the pages read; the page that opens is the project's own, with the title of its page.
  test('a project page other than the chat opens the project, question or not', async ({
    page,
    context,
    baseURL,
  }) => {
    const origin = new URL(baseURL ?? '').origin;
    await stubExternal(context, (o) => o === origin);
    for (const [url, title] of [
      ['/project/github.com/datatug/chinook-demo/queries?msg=Hello', 'Queries'],
      ['/project/github.com/datatug/chinook-demo/tree/HEAD/dir/-/chat', 'Chat'],
      ['/project/github.com/datatug/chinook-demo', ''],
    ]) {
      await page.goto(url);
      if (title) {
        await expect(
          pageTitle(page, title),
          url,
        ).toBeVisible({ timeout: 20_000 });
      } else {
        await expect(page.locator('ion-header').first()).toBeVisible({
          timeout: 20_000,
        });
      }
      await page.waitForTimeout(500);
      await expect(page.locator('#demo-holding-message'), url).toHaveCount(0);
      await expect(
        page.getByRole('heading', {
          name: /No DataTug project here|This address is not supported/,
        }),
        url,
      ).toHaveCount(0);
    }
  });

  // Review B1: the fixed segments of a hand-off address match in any letter case, as they do on main. With a
  // question: the holding page, as on main. Without: the project's chat at its canonical lower-case address, through
  // one redirect, never the crash page (NG04002).
  for (const typed of [
    '/Project/GitHub.com/datatug/chinook-demo/chat',
    '/PROJECT/github.com/datatug/chinook-demo/chat?lang=ru',
    '/project/github.com/datatug/chinook-demo/Chat',
    '/project/github.com/datatug/chinook-demo/Tree/HEAD/-/chat',
  ]) {
    const [path, ownQuery] = typed.split('?');
    const join = (more: string): string =>
      path + '?' + [ownQuery, more].filter(Boolean).join('&');

    test(`${typed} without a question is the project chat at ${TRUSTED}, and never the crash page`, async ({
      page,
      context,
      baseURL,
    }) => {
      const origin = new URL(baseURL ?? '').origin;
      const external = await stubExternal(context, (o) => o === origin);
      const errors = consoleErrors(page);
      await page.goto(typed);
      await expect(pageTitle(page, 'Chat')).toBeVisible({
        timeout: 20_000,
      });
      expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(
        TRUSTED,
      );
      await expect(page.locator('#demo-holding-message')).toHaveCount(0);
      await settle(page); // Sentry injects its dialog asynchronously
      await expect(page.locator(SENTRY_DIALOG)).toHaveCount(0);
      expect(dialogRequested(external)).toBe(false);
      expect(errors.filter((e) => e.includes('NG04002'))).toEqual([]);
    });

    test(`${typed} with a question shows the holding page with the question, as on main`, async ({
      page,
      context,
      baseURL,
    }) => {
      const origin = new URL(baseURL ?? '').origin;
      const external = await stubExternal(context, (o) => o === origin);
      const errors = consoleErrors(page);
      await page.goto(join(`msg=${encodeURIComponent(EN_QUESTION)}`));
      await expect(page.locator('blockquote')).toHaveText(EN_QUESTION, {
        timeout: 20_000,
      });
      expect(new URL(page.url()).search).toBe('');
      await settle(page); // Sentry injects its dialog asynchronously
      await expect(page.locator(SENTRY_DIALOG)).toHaveCount(0);
      expect(dialogRequested(external)).toBe(false);
      expect(errors).toEqual([]);
    });
  }

  test('a reload of a chat address that arrived with a question shows the holding page again, for the demo project and for any other repository', async ({
    page,
    context,
    baseURL,
  }) => {
    const origin = new URL(baseURL ?? '').origin;
    await stubExternal(context, (o) => o === origin);
    await page.goto(`${TRUSTED}?msg=${encodeURIComponent(EN_QUESTION)}`);
    await expect(page.locator('blockquote')).toHaveText(EN_QUESTION, {
      timeout: 20_000,
    });
    await page.reload();
    await expect(page.locator('blockquote')).toHaveText(EN_QUESTION, {
      timeout: 20_000,
    });

    const other = '/project/github.com/someone/else/chat';
    await page.goto(`${other}?msg=${encodeURIComponent(EN_QUESTION)}`);
    await expect(page.locator('#demo-holding-message')).toHaveText(
      'This page is not available yet.',
      { timeout: 20_000 },
    );
    await page.reload();
    await expect(page.locator('#demo-holding-message')).toHaveText(
      'This page is not available yet.',
      { timeout: 20_000 },
    );
    expect(await page.content()).not.toContain(MARKER);
  });

  test('a fresh visit to the bare chat address after a question, in the same tab, is the project chat page', async ({
    page,
    context,
    baseURL,
  }) => {
    const origin = new URL(baseURL ?? '').origin;
    await stubExternal(context, (o) => o === origin);
    await page.goto(`${TRUSTED}?msg=${encodeURIComponent(EN_QUESTION)}`);
    await expect(page.locator('blockquote')).toBeVisible({ timeout: 20_000 });
    await page.goto(TRUSTED);
    await expect(pageTitle(page, 'Chat')).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.locator('#demo-holding-message')).toHaveCount(0);
  });

  // Review S1: a bare visit forgets the question kept for the tab, so a reload shows the project chat.
  for (const [what, path] of [
    ['the demo project', TRUSTED],
    ['another repository', '/project/github.com/someone/else/chat'],
  ]) {
    test(`a question, then the bare chat address of ${what}, then a reload: still the project chat`, async ({
      page,
      context,
      baseURL,
    }) => {
      const origin = new URL(baseURL ?? '').origin;
      await stubExternal(context, (o) => o === origin);
      await page.goto(`${path}?msg=${encodeURIComponent(EN_QUESTION)}`);
      await expect(page.locator('#demo-holding-message')).toBeVisible({
        timeout: 20_000,
      });
      await page.goto(path);
      await expect(pageTitle(page, 'Chat')).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.locator('#demo-holding-message')).toHaveCount(0);
      expect(
        await page.evaluate(() => sessionStorage.getItem('datatug.demo.handoff.v1')),
      ).toBeNull();
      expect(
        await page.evaluate(
          () => (window as unknown as Record<string, unknown>)['__datatugHandoffSearch'],
        ),
      ).toBeUndefined();

      await page.reload();
      await expect(pageTitle(page, 'Chat')).toBeVisible({
        timeout: 20_000,
      });
      await expect(page.locator('#demo-holding-message')).toHaveCount(0);
      expect(await page.content()).not.toContain(MARKER);
    });

    test(`the same in a second tab opened from the first (it starts with a copy of the first tab's storage): ${what}`, async ({
      page,
      context,
      baseURL,
    }) => {
      const origin = new URL(baseURL ?? '').origin;
      await stubExternal(context, (o) => o === origin);
      await page.goto(`${path}?msg=${encodeURIComponent(EN_QUESTION)}`);
      await expect(page.locator('#demo-holding-message')).toBeVisible({
        timeout: 20_000,
      });
      const [second] = await Promise.all([
        context.waitForEvent('page'),
        page.evaluate((url) => window.open(url, '_blank'), origin + path),
      ]);
      await expect(pageTitle(second, 'Chat')).toBeVisible({
        timeout: 20_000,
      });
      await second.reload();
      await expect(pageTitle(second, 'Chat')).toBeVisible({
        timeout: 20_000,
      });
      await expect(second.locator('#demo-holding-message')).toHaveCount(0);
      // and the first tab, reloaded, still has its own question
      await page.reload();
      await expect(page.locator('#demo-holding-message')).toBeVisible({
        timeout: 20_000,
      });
    });
  }

  test('a non-canonical spelling of a project address is replaced by the canonical one, query kept', async ({
    page,
    context,
    baseURL,
  }) => {
    const origin = new URL(baseURL ?? '').origin;
    await stubExternal(context, (o) => o === origin);
    await page.goto('/project/github.com/Datatug/Chinook-Demo/tree/HEAD/-/queries?x=1');
    await expect(page).toHaveURL(
      /\/project\/github\.com\/datatug\/chinook-demo\/queries\?x=1(&|$)/,
      { timeout: 20_000 },
    );
  });

  for (const [legacy, canonical] of [
    [
      '/project/github.com/datatug/datatug-demo-project/tree/HEAD/demo-project-1/-/queries?x=1',
      '/project/github.com/datatug/datatug-demo-project/demo-project-1/-/queries?x=1',
    ],
    [
      '/project/github.com/datatug/datatug-demo-project/demo-project-1?ref=HEAD&x=1',
      '/project/github.com/datatug/datatug-demo-project/demo-project-1?x=1',
    ],
    [
      '/project/github.com/acme/demo/tree/0123abcd4567ef89/dir/-/queries?x=1',
      '/project/github.com/acme/demo/dir/-/queries?x=1&ref=0123abcd4567ef89',
    ],
  ]) {
    test(`a legacy tree/<ref> or ?ref=HEAD address (${legacy}) is replaced by the short canonical one, page and query kept`, async ({
      page,
      context,
      baseURL,
    }) => {
      const origin = new URL(baseURL ?? '').origin;
      await stubExternal(context, (o) => o === origin);
      await page.goto(CANONICAL_START_CHAT);
      await page.goto(legacy);
      await expect
        .poll(() => new URL(page.url()).pathname + new URL(page.url()).search, { timeout: 20_000 })
        .toBe(canonical);
      // Replaced, not pushed: Back leaves the project instead of returning to the legacy spelling.
      await page.goBack();
      await expect.poll(() => new URL(page.url()).pathname, { timeout: 20_000 }).toBe(CANONICAL_START_CHAT);
    });
  }

  test('the old form of a project address opens as before: no redirect', async ({
    page,
    context,
    baseURL,
  }) => {
    const origin = new URL(baseURL ?? '').origin;
    await stubExternal(context, (o) => o === origin);
    await page.goto('/store/github.com/project/chinook-demo@datatug@/queries');
    await expect(page.locator('ion-header').first()).toBeVisible({
      timeout: 20_000,
    });
    await page.waitForTimeout(500);
    expect(new URL(page.url()).pathname).toBe(
      '/store/github.com/project/chinook-demo@datatug@/queries',
    );
  });
});

// Founder ruling 2026-10-03: the hand-off goes to the project's `start-chat` page, with the question after `#`.
// The page is a confirmation page; while the demo is not live (the flag is off in this build) it is the holding page.
test.describe('the start-chat confirmation page (founder ruling 2026-10-03)', () => {
  const TRUSTED_ROOT = '/project/github.com/datatug/chinook-demo';
  const OTHER_ROOT = '/project/github.com/acme/demo';
  const enc = encodeURIComponent(MARKER);

  test('the site short folder start-chat link keeps its fragment question through the canonical redirect and reload', async ({
    page, context, baseURL,
  }) => {
    const short = '/project/github.com/datatug/datatug-demo-project/demo-project-1/start-chat';
    const watched = await openAndWatch(page, context, baseURL ?? '', `${short}#msg=${enc}&lang=ru`, async () => {
      await expect(page.locator('#demo-holding-message')).toBeVisible({ timeout: 20_000 });
    });
    await expect(page.locator('blockquote')).toHaveText(MARKER);
    expect(new URL(page.url()).pathname + new URL(page.url()).search + new URL(page.url()).hash).toBe(CANONICAL_START_CHAT);
    await expectNoQuestion(page, watched, true);
    await page.reload();
    await expect(page.locator('blockquote')).toHaveText(MARKER);
    expect(new URL(page.url()).pathname + new URL(page.url()).search + new URL(page.url()).hash).toBe(CANONICAL_START_CHAT);
  });

  test('the short folder start-chat GET form strips its query before analytics and keeps the question on reload', async ({
    page, context, baseURL,
  }) => {
    const short = '/project/github.com/datatug/datatug-demo-project/demo-project-1/start-chat';
    const watched = await openAndWatch(page, context, baseURL ?? '', `${short}?msg=${enc}&lang=ru`, async () => {
      await expect(page.locator('#demo-holding-message')).toBeVisible({ timeout: 20_000 });
    });
    await expect(page.locator('blockquote')).toHaveText(MARKER);
    expect(new URL(page.url()).pathname + new URL(page.url()).search + new URL(page.url()).hash).toBe(CANONICAL_START_CHAT);
    await expectNoQuestion(page, watched, true);
    await page.reload();
    await expect(page.locator('blockquote')).toHaveText(MARKER);
    expect(new URL(page.url()).pathname + new URL(page.url()).search + new URL(page.url()).hash).toBe(CANONICAL_START_CHAT);
  });

  // The five addresses of the ruling, and the old ones, each on the trusted project and on another one: the question
  // is in no address, history entry, title, storage but the one per-tab hand-off key (trusted only), or request.
  const ADDRESSES: [label: string, path: (root: string) => string, own: (root: string) => string][] = [
    ['fragment', (r) => `${r}/start-chat#msg=${enc}&lang=ru`, (r) => `${r}/start-chat`],
    ['fragment, q alias', (r) => `${r}/start-chat#q=${enc}&lang=ru`, (r) => `${r}/start-chat`],
    ['query (a form post from a site)', (r) => `${r}/start-chat?msg=${enc}&lang=ru`, (r) => `${r}/start-chat`],
    ['query, another key kept', (r) => `${r}/start-chat?utm_source=x&msg=${enc}&lang=ru`, (r) => `${r}/start-chat?utm_source=x`],
    ['the old chat address', (r) => `${r}/chat?msg=${enc}&lang=ru`, (r) => `${r}/start-chat`],
    ['the old chat address, q', (r) => `${r}/chat?q=${enc}&lang=ru`, (r) => `${r}/start-chat`],
    ['a path that starts with //', (r) => `/${r}/start-chat#msg=${enc}&lang=ru`, (r) => `${r}/start-chat`],
    ['a path written as one group', (r) => `/(${r.slice(1)}/start-chat)#msg=${enc}&lang=ru`, (r) => `${r}/start-chat`],
  ];

  for (const [label, path, own] of ADDRESSES) {
    for (const [what, root, trusted] of [
      ['the demo project', TRUSTED_ROOT, true],
      ['another repository', OTHER_ROOT, false],
    ] as const) {
      test(`${label}, ${what}: ${trusted ? 'the question is shown' : 'neutral wording'}, and it is in no address, history entry, title, storage or request`, async ({
        page,
        context,
        baseURL,
      }) => {
        const watched = await openAndWatch(page, context, baseURL ?? '', path(root), async () => {
          await expect(page.locator('#demo-holding-message')).toBeVisible({ timeout: 20_000 });
        });
        // The exact old demo alias redirects to the shared project, clearing its query. Other repositories
        // retain their own safe query keys. The router normalizes `//` and root-group spellings.
        const url = new URL(page.url());
        expect(url.pathname + url.search + url.hash).toBe(
          trusted ? CANONICAL_START_CHAT : own(root),
        );
        if (trusted) {
          await expect(page.locator('blockquote')).toHaveText(MARKER);
          await expect(page.locator('#demo-holding-message')).toContainText(SENTENCE.ru.withQuestion);
          await expect(page).toHaveTitle('Живое демо DataTug');
        } else {
          await expect(page.locator('blockquote')).toHaveCount(0);
          await expect(page.locator('#demo-holding-message')).toHaveText('Эта страница пока недоступна.'); // lang=ru
          expect(await page.content()).not.toContain(MARKER);
        }
        await expectNoQuestion(page, watched, trusted);

        // A reload shows the same page, with the question from this tab's own store for the trusted project.
        await page.reload();
        await expect(page.locator('#demo-holding-message')).toBeVisible({ timeout: 20_000 });
        if (trusted) await expect(page.locator('blockquote')).toHaveText(MARKER);
        else expect(await page.content()).not.toContain(MARKER);
        const again = new URL(page.url());
        expect(again.pathname + again.search + again.hash).toBe(
          trusted ? CANONICAL_START_CHAT : own(root),
        );
      });
    }
  }

  // review of eb9f5b26, 1: `?ref=` names the project, so the old chat address keeps it on its way to start-chat;
  // a ref other than the default branch is not the trusted demo, so the wording is neutral.
  for (const [typed, landed] of [
    [`${OTHER_ROOT}/dir/-/chat?ref=feature/x&msg=${enc}&lang=ru`, `${OTHER_ROOT}/dir/-/start-chat?ref=feature/x`],
    [
      `/project/github.com/datatug/datatug-demo-project/demo-project-1/-/chat?msg=${enc}&ref=0123abcd&lang=ru`,
      '/project/github.com/datatug/datatug-demo-project/demo-project-1/-/start-chat?ref=0123abcd',
    ],
  ]) {
    test(`the old chat address with a ref (${landed}) keeps the ref, and the question is not echoed`, async ({
      page,
      context,
      baseURL,
    }) => {
      const watched = await openAndWatch(page, context, baseURL ?? '', typed, async () => {
        await expect(page.locator('#demo-holding-message')).toBeVisible({ timeout: 20_000 });
      });
      const url = new URL(page.url());
      expect(url.pathname + url.search + url.hash).toBe(landed);
      await expect(page.locator('blockquote')).toHaveCount(0);
      expect(await page.content()).not.toContain(MARKER);
      await expectNoQuestion(page, watched, false);
    });
  }

  test('/demo/start?utm_…, the short opening address, opens the demo project with the query and replaces itself in the history', async ({
    page,
    context,
    baseURL,
  }) => {
    const origin = new URL(baseURL ?? '').origin;
    await stubExternal(context, (o) => o === origin);
    await page.goto('/debug');
    await page.goto('/demo/start?utm_source=landing&utm_medium=cta');
    await expect
      .poll(() => new URL(page.url()).pathname + new URL(page.url()).search, { timeout: 20_000 })
      .toBe(`${CANONICAL_PROJECT}?utm_source=landing&utm_medium=cta`);
    await page.goBack();
    await expect.poll(() => new URL(page.url()).pathname, { timeout: 20_000 }).toBe('/debug');
  });

  test('/demo/start?q=…&scenario=…&lang=…, the same hand-off at the short address, shows the holding page and strips the question', async ({
    page,
    context,
    baseURL,
  }) => {
    const watched = await openAndWatch(
      page,
      context,
      baseURL ?? '',
      `/demo/start?q=${enc}&scenario=x&lang=ru`,
      async () => {
        await expect(page.locator('#demo-holding-message')).toBeVisible({ timeout: 20_000 });
      },
    );
    await expect(page.locator('blockquote')).toHaveText(MARKER);
    expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe('/demo/start');
    await expectNoQuestion(page, watched, true);
    expect(leaks(watched.external)).toEqual([]);
  });

  test('/demo?q=…&scenario=…&lang=…, the live Ask button of datatug.io, still shows the holding page and strips the question', async ({
    page,
    context,
    baseURL,
  }) => {
    const watched = await openAndWatch(
      page,
      context,
      baseURL ?? '',
      `/demo?q=${enc}&scenario=x&lang=ru`,
      async () => {
        await expect(page.locator('#demo-holding-message')).toBeVisible({ timeout: 20_000 });
      },
    );
    await expect(page.locator('blockquote')).toHaveText(MARKER);
    expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe('/demo');
    await expectNoQuestion(page, watched, true);
    expect(leaks(watched.external)).toEqual([]);
  });

  test('a question in the fragment never reaches the server, even the document request', async ({ page, context, baseURL }) => {
    const origin = new URL(baseURL ?? '').origin;
    const external = await stubExternal(context, (o) => o === origin);
    const urls: string[] = [];
    page.on('request', (request) => urls.push(request.url()));
    const referrers: string[] = [];
    page.on('request', (request) => referrers.push(request.headers()['referer'] ?? ''));
    await page.goto(`${TRUSTED_ROOT}/start-chat#msg=${enc}&lang=en`);
    await expect(page.locator('blockquote')).toHaveText(MARKER, { timeout: 20_000 });
    await settle(page);
    expect(urls.filter(hasMarker)).toEqual([]);
    expect(referrers.filter(hasMarker)).toEqual([]);
    expect(leaks(external)).toEqual([]);
  });

  // With the question in the query (a no-JS form post), the document request carries it, as it must; nothing after.
  test('a question in the query is only ever in the document request', async ({ page, context, baseURL }) => {
    const origin = new URL(baseURL ?? '').origin;
    const external = await stubExternal(context, (o) => o === origin);
    const later: string[] = [];
    page.on('request', (request) => {
      if (!request.isNavigationRequest()) later.push(request.url());
    });
    await page.goto(`${TRUSTED_ROOT}/start-chat?msg=${enc}&lang=en`);
    await expect(page.locator('blockquote')).toHaveText(MARKER, { timeout: 20_000 });
    await settle(page);
    expect(later.filter(hasMarker)).toEqual([]);
    expect(leaks(external)).toEqual([]);
  });

  // Keep a separate unchanged test budget per route, and prime each rejection in its own context
  // with a trusted question so a previously stored hand-off cannot escape the no-echo assertions.
  for (const [name, path, echoes] of [
    ['default branch at root', `${TRUSTED_ROOT}/tree/HEAD/-/start-chat`, true],
    ['pinned commit', `${TRUSTED_ROOT}/tree/0123abcd4567ef89/-/start-chat`, false],
    ['default branch in a folder', `${TRUSTED_ROOT}/tree/HEAD/some/dir/-/start-chat`, false],
    ['another project with branch and folder', `${OTHER_ROOT}/tree/HEAD/dir/-/start-chat`, false],
    ['commit query parameter', `${TRUSTED_ROOT}/start-chat?ref=0123abcd4567ef89`, false],
    ['another project in a folder', `${OTHER_ROOT}/dir/-/start-chat`, false],
    ['another demo project with main ref', '/project/github.com/datatug/datatug-demo-project/demo-project-1/-/start-chat?ref=main', false],
    ['lookalike project name', '/project/github.com/datatug/chinook-demo-evil/start-chat', false],
  ] as const) {
    test(`the folder and ref forms are the page too; only the demo project at its default branch and root echoes the question: ${name}`, async ({
      page,
      context,
      baseURL,
    }) => {
      const origin = new URL(baseURL ?? '').origin;
      await stubExternal(context, (o) => o === origin);
      if (!echoes) {
        await page.goto(`${TRUSTED_ROOT}/start-chat#msg=${enc}`);
        await expect(page.locator('blockquote')).toHaveText(MARKER, { timeout: 20_000 });
        expect(new URL(page.url()).pathname + new URL(page.url()).search + new URL(page.url()).hash).toBe(
          CANONICAL_START_CHAT,
        );
      }
      await page.goto(`${path}#msg=${enc}`);
      await expect(page.locator('#demo-holding-message'), path).toBeVisible({ timeout: 20_000 });
      if (echoes) await expect(page.locator('blockquote'), path).toHaveText(MARKER);
      else {
        await expect(page.locator('blockquote'), path).toHaveCount(0);
        expect(await page.content(), path).not.toContain(MARKER);
      }
      expect(new URL(page.url()).pathname + new URL(page.url()).search + new URL(page.url()).hash, path).toBe(
        echoes ? CANONICAL_START_CHAT : path,
      );
    });
  }

  // Chosen where the design is silent (6.5 has no row for it): a bare start-chat is the same page, with nothing to
  // confirm. It does not open the project chat, which for a GitHub project shows a data error until G-A7.
  test('a bare start-chat address is the page with nothing to confirm, and a question from an earlier visit does not come back', async ({
    page,
    context,
    baseURL,
  }) => {
    const origin = new URL(baseURL ?? '').origin;
    await stubExternal(context, (o) => o === origin);
    await page.goto(`${TRUSTED_ROOT}/start-chat`);
    await expect(page.locator('#demo-holding-message')).toContainText(SENTENCE.en.without, { timeout: 20_000 });
    await expect(page.locator('blockquote')).toHaveCount(0);
    await page.goto(`${TRUSTED_ROOT}/start-chat#msg=${enc}`);
    await expect(page.locator('blockquote')).toHaveText(MARKER, { timeout: 20_000 });
    await page.goto(`${TRUSTED_ROOT}/start-chat`);
    await expect(page.locator('#demo-holding-message')).toContainText(SENTENCE.en.without, { timeout: 20_000 });
    await expect(page.locator('blockquote')).toHaveCount(0);
    await page.reload();
    await expect(page.locator('#demo-holding-message')).toContainText(SENTENCE.en.without, { timeout: 20_000 });
    await expect(page.locator('blockquote')).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe(CANONICAL_START_CHAT);
  });

  test('the project chat page never reads a question: a fragment or a stored hand-off does not turn it into the confirmation page', async ({
    page,
    context,
    baseURL,
  }) => {
    const origin = new URL(baseURL ?? '').origin;
    await stubExternal(context, (o) => o === origin);
    await page.goto(`${TRUSTED_ROOT}/start-chat#msg=${enc}`);
    await expect(page.locator('blockquote')).toHaveText(MARKER, { timeout: 20_000 });
    await page.goto(`${TRUSTED_ROOT}/chat#msg=${enc}`);
    await expect(pageTitle(page, 'Chat')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('#demo-holding-message')).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe(CANONICAL_CHAT);
  });

  test('the old chat address with a question is replaced by start-chat: Back does not return to it', async ({ page, context, baseURL }) => {
    const origin = new URL(baseURL ?? '').origin;
    await stubExternal(context, (o) => o === origin);
    await page.goto(CANONICAL_START_CHAT);
    await expect(page.locator('#demo-holding-message')).toBeVisible({ timeout: 20_000 });
    await page.goto(`${TRUSTED_ROOT}/chat?msg=${enc}`);
    await expect(page.locator('blockquote')).toHaveText(MARKER, { timeout: 20_000 });
    const entries = await page.evaluate(() =>
      (window as unknown as { navigation: { entries: () => { url: string | null }[] } }).navigation
        .entries()
        // no-referrer hides the URL of an earlier document's entry (null). A /chat entry replaced by the router
        // belongs to this document, so its URL stays visible and the assertion below still sees it.
        .flatMap((entry) => (entry.url === null ? [] : [new URL(entry.url).pathname])),
    );
    expect(entries.at(-1)).toBe(CANONICAL_START_CHAT);
    expect(entries.filter((e) => e.endsWith('/chat'))).toEqual([]);
  });

  // The confirmation page in every look the founder will see. Set DEMO_SHOTS_DIR to write them.
  for (const viewport of [
    { name: '390', width: 390, height: 844 },
    { name: '1280', width: 1280, height: 800 },
  ]) {
    for (const [name, root, lang] of [
      ['trusted-en', TRUSTED_ROOT, 'en'],
      ['trusted-ru', TRUSTED_ROOT, 'ru'],
      ['untrusted-en', OTHER_ROOT, 'en'],
      ['trusted-bare', TRUSTED_ROOT, ''],
    ] as const) {
      test(`the page (${name}) at ${viewport.name} px does not scroll sideways`, async ({ page, context, baseURL }) => {
        const origin = new URL(baseURL ?? '').origin;
        await stubExternal(context, (o) => o === origin);
        await page.setViewportSize({ width: viewport.width, height: viewport.height });
        const question =
          lang === 'ru'
            ? 'Какие страны слушают больше всего джаза на душу населения?'
            : 'Which countries listen to the most jazz per person?';
        await page.goto(`${root}/start-chat${lang ? `#msg=${encodeURIComponent(question)}&lang=${lang}` : ''}`);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 20_000 });
        await noHorizontalScroll(page);
        await shot(page, `start-chat-${name}-${viewport.name}`);
      });
    }
  }
});

test.describe('the question reaches no analytics or error report', () => {
  const HOST = 'https://handoff.datatug.test';

  test('control: the same stand-in for Google Analytics detects an explicitly emitted location leak (so it is not blind)', async ({
    page,
    context,
    baseURL,
  }) => {
    const external = await onProductionLikeHost(context, baseURL ?? '');
    // Keep this observer control independent of the production app. The app
    // correctly scrubs unknown routes during startup, which can remove the
    // marker before the deliberately injected SDK observes location.href.
    await page.route(
      (url) =>
        url.origin === HOST && url.pathname === '/__observer-control.html',
      (route) =>
        route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: '<!doctype html><title>observer control</title>',
        }),
    );
    await page.goto(`${HOST}/__observer-control.html?q=${MARKER}`);
    // Deliberately invoke the fixture SDK only in this observer control. The app
    // must never load it; a Sentry request alone must not make this control pass.
    await page.addScriptTag({
      url: 'https://www.googletagmanager.com/gtag/js?id=observer-control',
    });
    await page.evaluate(() => {
      (window as unknown as { dataLayer: unknown[] }).dataLayer.push([
        'observer-control',
      ]);
    });
    await expect
      .poll(
        () =>
          leaks(
            external.filter(
              (request) =>
                new URL(request.url).hostname === 'www.google-analytics.com',
            ),
          ).length,
      )
      .toBeGreaterThan(0);
  });

  test('/demo: Google Analytics, Sentry (an error is thrown on purpose) and PostHog never receive it', async ({
    page,
    context,
    baseURL,
  }) => {
    const external = await onProductionLikeHost(context, baseURL ?? '');
    await page.goto(
      `${HOST}/demo?scenario=${SCENARIO}&q=${encodeURIComponent(EN_QUESTION)}&lang=en`,
    );
    await expect(page.locator('blockquote')).toHaveText(EN_QUESTION, {
      timeout: 20_000,
    });
    expect(page.url()).toBe(`${HOST}/demo`);

    // Make Sentry send something, with its breadcrumbs and request URL.
    const reported = sentryReport(page);
    await page.evaluate(() =>
      setTimeout(() => {
        throw new Error('G-0 probe: an uncaught error on the holding page');
      }),
    );
    await reported;

    await expectDiagnosticsWithoutOptionalTracking(page, external);
    expect(leaks(external)).toEqual([]);
  });
});

test.describe('a question on a project address that is not a hand-off address is dropped, and reaches no analytics (review S2)', () => {
  const HOST = 'https://handoff.datatug.test';

  for (const path of [
    '/project/github.com/datatug/chinook-demo/tree/HEAD/dir/-/chat',
    '/project/github.com/datatug/chinook-demo/queries',
    '/project/github.com/datatug/chinook-demo',
    '/Project/GitHub.com/datatug/chinook-demo/tree/HEAD/dir/-/Chat',
  ]) {
    test(`${path}?msg=…&x=1: the address bar loses msg and nothing outgoing carries it`, async ({
      page,
      context,
      baseURL,
    }) => {
      const external = await stubExternal(
        context,
        (o) => o === HOST || o === baseURL,
      );
      await routeForTest(context, `${HOST}/**`, async (route) => {
        const url = new URL(route.request().url());
        const response = await route.fetch({
          url: (baseURL ?? '') + url.pathname + url.search,
        });
        await route.fulfill({ response });
      });
      await routeForTest(
        context,
        'https://www.googletagmanager.com/**',
        async (route) => {
          external.push({
            url: route.request().url(),
            method: 'GET',
            body: '',
          });
          await route.fulfill({
            status: 200,
            contentType: 'text/javascript',
            body: `(function(){var dl=window.dataLayer=window.dataLayer||[];
          function report(args){new Image().src='https://www.google-analytics.com/g/collect?dl='+encodeURIComponent(location.href)+'&cmd='+encodeURIComponent(JSON.stringify(Array.prototype.slice.call(args)));}
          dl.slice().forEach(report);var push=dl.push;dl.push=function(a){report(a);return push.apply(dl,arguments);};})();`,
          });
        },
      );
      await page.goto(
        `${HOST}${path}?msg=${encodeURIComponent(MARKER)}&q=${encodeURIComponent(MARKER)}&x=1#frag`,
      );
      await expect(page.locator('ion-header').first()).toBeVisible({
        timeout: 20_000,
      });
      const reported = sentryReport(page);
      await page.evaluate(() =>
        setTimeout(() => {
          throw new Error('S2 probe: an uncaught error on a project page');
        }),
      );
      await reported;

      // The app rewrites the address after it has rendered: wait for the end state, not a fixed time.
      const url = () => new URL(page.url());
      await expect.poll(() => url().searchParams.has('msg')).toBe(false);
      await expect.poll(() => url().searchParams.has('q')).toBe(false);
      // Only an ordinary project page keeps unrelated query keys. Nested chat is now a hand-off,
      // and the exact old repository root redirects to the shared project; both clear the query.
      await expect
        .poll(() => url().searchParams.get('x'))
        .toBe(path.endsWith('/queries') ? '1' : null);
      // Queries preserves ordinary fragments now that folder view uses the hash.
      // Hand-off capture and the old root redirect still clear their fragments.
      await expect.poll(() => url().hash).toBe(path.endsWith('/queries') ? '#frag' : '');
      expect(page.url()).not.toContain(MARKER);
      await expectDiagnosticsWithoutOptionalTracking(page, external);
      const leaked = external.filter((request) =>
        [request.url, request.body].some(
          (text) =>
            text.includes(MARKER) || text.includes(encodeURIComponent(MARKER)),
        ),
      );
      expect(leaked.map((r) => r.url.slice(0, 120))).toEqual([]);
      // nothing keeps it in the tab either
      expect(
        await page.evaluate(
          () =>
            JSON.stringify(Object.entries(sessionStorage)) +
            JSON.stringify(Object.entries(localStorage)),
        ),
      ).not.toContain(MARKER);
    });
  }
});

test.describe('an address that the router reads another way than the inline script leaves no question behind (review r2, B1)', () => {
  const HOST = HANDOFF_HOST;
  const query = `?msg=${encodeURIComponent(MARKER)}&lang=ru`;

  // Hand-off addresses spelled so that the script did not recognise them: the holding page, as on main.
  for (const [path, trusted] of [
    ['//project/github.com/datatug/chinook-demo/chat', true],
    ['//project/github.com/acme/demo/chat', false],
    ['/(project/github.com/datatug/chinook-demo/chat)', true],
    ['/(project/github.com/acme/demo/chat)', false],
    ['///project/github.com/datatug/chinook-demo/chat', true],
    ['//project/github.com/datatug/chinook-demo/tree/HEAD/-/chat', true],
    ['/(project/github.com/acme/demo/tree/HEAD/-/chat)', false],
    ['/project/github.com/datatug/chinook-demo/Tree/HEAD/-/chat', true],
    ['/project/github.com/acme/demo/Tree/HEAD/-/chat', false],
  ] as const) {
    test(`${path}${'?msg=…'}: the holding page, ${trusted ? 'with the question' : 'with neutral wording'}, and the question nowhere else`, async ({
      page,
      context,
      baseURL,
    }) => {
      const watched = await openAndWatch(
        page,
        context,
        baseURL ?? '',
        path + query,
        async () => {
          await expect(page.locator('#demo-holding-message')).toBeVisible({
            timeout: 20_000,
          });
        },
      );
      if (trusted) {
        await expect(page.locator('blockquote')).toHaveText(MARKER);
      } else {
        await expect(page.locator('blockquote')).toHaveCount(0);
        await expect(page.locator('body')).not.toContainText(MARKER);
      }
      expect(new URL(page.url()).searchParams.get('lang')).toBeNull();
      await expectNoQuestion(page, watched, trusted);
    });
  }

  // Every other address under /project/github.com: the project, or the page that says what is wrong with the
  // address, with the question dropped.
  for (const path of [
    '//project/github.com/acme/demo/queries',
    '///project/github.com/acme/demo/queries',
    '/(project/github.com/acme/demo/queries)',
    '/project/github.com/acme/demo/queries',
    '//project/github.com/acme/demo',
    '/project;a=1/github.com/acme/demo/queries',
    // (no file extension: the dev server of CI answers 404 to an address that looks like a file, with no SPA fallback)
    '/project/github.com/acme/demo/blob/main/dir/notes',
  ]) {
    test(`${path}${'?msg=…&x=1'}: the address loses the question and keeps x=1, and the question is nowhere`, async ({
      page,
      context,
      baseURL,
    }) => {
      const watched = await openAndWatch(
        page,
        context,
        baseURL ?? '',
        `${path}?msg=${encodeURIComponent(MARKER)}&x=1`,
        async () => {
          await expect(page.locator('ion-header').first()).toBeVisible({
            timeout: 20_000,
          });
        },
      );
      await expect
        .poll(() => new URL(page.url()).pathname)
        .toMatch(
          /^\/project\/github\.com\/acme\/demo(\/queries|\/blob\/main\/dir\/notes)?$/,
        );
      await expectNoQuestion(page, watched);
    });
  }

  // The question as a matrix parameter of the path (`…;msg=Q`) is not a query: index.html's script does not look
  // for it (it would have to rewrite the path), so an analytics tag that reads the address before the router has
  // started could see it. The router then drops it with the canonical redirect: the address and the history keep
  // nothing of it.
  for (const typed of [
    '/project/github.com/acme/demo;msg=' + MARKER + '/queries',
    '/project/github.com/acme/demo/queries;msg=' + MARKER,
    '/project;q=' + MARKER + '/github.com/acme/demo/queries',
  ]) {
    test(`${typed}: the router's canonical redirect leaves it neither in the address nor in the history`, async ({
      page,
      context,
      baseURL,
    }) => {
      await onProductionLikeHost(context, baseURL ?? '');
      await page.goto(`${HOST}${typed}?x=1`);
      await expect(page.locator('ion-header').first()).toBeVisible({
        timeout: 20_000,
      });
      await expect
        .poll(() => new URL(page.url()).pathname, { timeout: 20_000 })
        .toBe('/project/github.com/acme/demo/queries');
      // The router rewrites the address once its navigation ends, which a loaded CI runner can delay: wait for the
      // end state instead of a fixed time.
      await expect
        .poll(() => hasMarker(page.url()), { timeout: 15_000 })
        .toBe(false);
      expect(new URL(page.url()).searchParams.get('x')).toBe('1');
      // The end state, whole address (#517): the canonical path, x=1 kept, no msg. Polled, never a fixed wait (#523).
      await expect(page).toHaveURL(
        /^[^?#]*\/project\/github\.com\/acme\/demo\/queries\?x=1(?:$|[&#])/,
        { timeout: 20_000 },
      );
      const state = await page.evaluate(() => ({
        title: document.title,
        storage:
          JSON.stringify(Object.entries(sessionStorage)) +
          JSON.stringify(Object.entries(localStorage)),
        entries: (
          window as unknown as { navigation: { entries: () => { url: string }[] } }
        ).navigation
          .entries()
          .map((entry) => entry.url),
      }));
      expect(hasMarker(page.url())).toBe(false);
      expect(state.entries.filter(hasMarker)).toEqual([]);
      expect(hasMarker(state.title + state.storage)).toBe(false);
    });
  }

  test('the matrix parameters of a short address are dropped by the canonical redirect', async ({
    page,
    context,
    baseURL,
  }) => {
    await onProductionLikeHost(context, baseURL ?? '');
    for (const typed of [
      '/project;a=1/github.com/acme/demo/queries',
      '/project/github.com/acme/demo;b=2/queries',
      '/project/github.com/acme/demo/queries;c=3',
    ]) {
      await page.goto(`${HOST}${typed}`);
      await expect(page.locator('ion-header').first()).toBeVisible({
        timeout: 20_000,
      });
      await expect
        .poll(() => new URL(page.url()).pathname, { message: typed })
        .toBe('/project/github.com/acme/demo/queries');
    }
  });

  test('a folder with literal parentheses (as pasted from GitHub) shows the unsupported-address page, not folder a', async ({
    page,
    context,
    baseURL,
  }) => {
    await onProductionLikeHost(context, baseURL ?? '');
    await page.goto(
      `${HOST}/project/github.com/Acme/demo/tree/HEAD/a(b)/-/queries`,
    );
    await expect(page.getByText('This address is not supported')).toBeVisible({
      timeout: 20_000,
    });
  });

  test('a path written as one group at the root, without a question, is the project chat, not the holding page', async ({
    page,
    context,
    baseURL,
  }) => {
    await onProductionLikeHost(context, baseURL ?? '');
    await page.goto(`${HOST}/(project/github.com/acme/demo/chat)`);
    await expect(page.locator('ion-header').first()).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.locator('#demo-holding-message')).toHaveCount(0);
    await expect
      .poll(() => new URL(page.url()).pathname)
      .toBe('/project/github.com/acme/demo/chat');
  });

  // An in-app navigation: the page is already open, and the router is asked to go to a short address with a
  // question. The router's own Back/Forward handling is the way into the router that a production build allows
  // from outside (it has no debugging handle); the unit specs call `router.navigateByUrl` itself.
  test('a navigation inside the app to a short address with a question ends without it, in the address and the history', async ({
    page,
    context,
    baseURL,
  }) => {
    await onProductionLikeHost(context, baseURL ?? '');
    await page.goto(`${HOST}/project/github.com/acme/demo/chat`);
    await expect(page.locator('ion-header').first()).toBeVisible({
      timeout: 20_000,
    });
    // Back and Forward are the browser telling the router that the address changed.
    await page.evaluate(
      (question) => {
        history.pushState(
          history.state,
          '',
          `/project/github.com/acme/demo/queries?msg=${encodeURIComponent(question)}&x=1`,
        );
        dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
      },
      MARKER,
    );
    await expect
      .poll(() => new URL(page.url()).pathname, { timeout: 20_000 })
      .toBe('/project/github.com/acme/demo/queries');
    // The router replaces the address once its redirected navigation ends (its lazy chunks loaded), which a loaded
    // CI runner can delay well past a fixed wait: poll for the end state.
    await expect
      .poll(() => new URL(page.url()).searchParams.has('msg'), { timeout: 15_000 })
      .toBe(false);
    expect(new URL(page.url()).searchParams.get('x')).toBe('1');
    // The end state, whole address (#517): the canonical path, x=1 kept, no msg. Polled, never a fixed wait (#523).
    await expect(page).toHaveURL(
      /^[^?#]*\/project\/github\.com\/acme\/demo\/queries\?x=1$/,
      { timeout: 20_000 },
    );
    const entries = await page.evaluate(() =>
      (
        window as unknown as { navigation: { entries: () => { url: string }[] } }
      ).navigation
        .entries()
        .map((entry) => entry.url),
    );
    // the entry the test pushed itself carried the question; the router replaced it
    expect(entries.filter(hasMarker)).toEqual([]);
  });
});

test.describe('the matrix-parameter address reaches no analytics either', () => {
  const HOST = 'https://handoff.datatug.test';
  test('/demo;x=1?q=…: Google Analytics, Sentry and PostHog never receive the question', async ({
    page,
    context,
    baseURL,
  }) => {
    const external = await stubExternal(
      context,
      (o) => o === HOST || o === baseURL,
    );
    await routeForTest(context, `${HOST}/**`, async (route) => {
      const url = new URL(route.request().url());
      const response = await route.fetch({
        url: (baseURL ?? '') + url.pathname + url.search,
      });
      await route.fulfill({ response });
    });
    await routeForTest(
      context,
      'https://www.googletagmanager.com/**',
      async (route) => {
        external.push({ url: route.request().url(), method: 'GET', body: '' });
        await route.fulfill({
          status: 200,
          contentType: 'text/javascript',
          body: `(function(){var dl=window.dataLayer=window.dataLayer||[];
          function report(args){new Image().src='https://www.google-analytics.com/g/collect?dl='+encodeURIComponent(location.href)+'&cmd='+encodeURIComponent(JSON.stringify(Array.prototype.slice.call(args)));}
          dl.slice().forEach(report);var push=dl.push;dl.push=function(a){report(a);return push.apply(dl,arguments);};})();`,
        });
      },
    );
    await page.goto(
      `${HOST}/demo;x=1?scenario=${SCENARIO}&q=${encodeURIComponent(EN_QUESTION)}&lang=en`,
    );
    await expect(page.locator('blockquote')).toHaveText(EN_QUESTION, {
      timeout: 20_000,
    });
    const reported = sentryReport(page);
    await page.evaluate(() =>
      setTimeout(() => {
        throw new Error('G-0 probe: an uncaught error on the holding page');
      }),
    );
    await reported;
    await expectDiagnosticsWithoutOptionalTracking(page, external);
    const leaked = external.filter((request) =>
      [request.url, request.body].some(
        (text) =>
          text.includes(MARKER) ||
          text.includes(encodeURIComponent(MARKER)) ||
          text.includes(SCENARIO),
      ),
    );
    expect(leaked.map((r) => r.url.slice(0, 120))).toEqual([]);
  });
});

test.describe('an address no route answers shows a friendly 404', () => {
  for (const path of [
    '/no-such-route-xyz?q=1',
    // (`/project/github.com/datatug/chinook-demo` used to be here: since G-A1b it is the project, at its short address.)
    '/project/github.com/datatug/chinook-demo/chat/extra',
    '/demo/other?q=1',
    '/demo(menu:x)?q=1', // an outlet group: not a hand-off address, for the script and the router alike
  ]) {
    test(`${path} shows the not-found page, asks for no crash-report dialog and keeps no question in the address`, async ({
      page,
      context,
      baseURL,
    }) => {
      const origin = new URL(baseURL ?? '').origin;
      const external = await stubExternal(context, (o) => o === origin);
      const errors = consoleErrors(page);
      await page.goto(path);
      await expect(
        page.getByRole('heading', { name: 'This page does not exist' }),
      ).toBeVisible({ timeout: 20_000 });
      // A routing miss is not a crash: no report dialog is requested and no NG04002 reaches the console as an error.
      expect(dialogRequested(external)).toBe(false);
      expect(errors.some((e) => e.includes('NG04002'))).toBe(false);
      // The visitor's question (`?q=` / `?msg=`) is never left in the address bar of a page that does not answer it.
      await expect
        .poll(() => {
          const { searchParams } = new URL(page.url());
          return ['q', 'msg'].filter((name) => searchParams.has(name));
        })
        .toEqual([]);
    });
  }
});

/** Records every IndexedDB database the page opens or deletes; returns the list read back from the page. */
async function recordIndexedDb(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const calls: string[] = [];
    (window as unknown as { __idb: string[] }).__idb = calls;
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (name: string, version?: number) {
      calls.push(`open ${name}${version === undefined ? '' : '@' + version}`);
      return open.call(this, name, version);
    };
    const del = IDBFactory.prototype.deleteDatabase;
    IDBFactory.prototype.deleteDatabase = function (name: string) {
      calls.push(`delete ${name}`);
      return del.call(this, name);
    };
  });
  return () =>
    page.evaluate(() => (window as unknown as { __idb: string[] }).__idb);
}
