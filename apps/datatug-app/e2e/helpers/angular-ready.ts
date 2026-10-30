import type { BrowserContext, Page } from '@playwright/test';

/**
 * Every navigation of a guarded test waits for Angular to bootstrap and activate its first route before the spec's first
 * assertion runs.
 *
 * Why: `page.goto` resolves on the document's `load` event, but `bootstrapApplication` only starts once the module scripts
 * have been evaluated, and creating the root component, resolving the first route (guards, lazy chunks) and creating its
 * page are all main-thread work. On a 2-vCPU CI runner with two Playwright workers that is several seconds for the
 * unoptimized e2e bundle (run 41005974782: every request had finished by 2.56 s, the home hero appeared at 5.25 s). A spec
 * whose first check is a 5 s `expect` on page content then measured the runner, not the app.
 *
 * Two signals, both set by the framework, never by a spec:
 *  1. Angular sets `ng-version` on the root host element when it creates the root component (bootstrap).
 *  2. Ionic's router outlet adds the `ion-page` class to a routed component when it enters (StackController.transition),
 *     so `<ion-router-outlet> > .ion-page` means the first navigation, including a guard's redirect, has activated a page.
 * Measured locally under 8x CPU throttling: load 0.1 s, `ng-version` 1.3 s, first `.ion-page` 3.4 s, home content 3.45 s;
 * bootstrap alone is under 40% of the time to first render. The specs keep their own 5 s content expectations after this:
 * those then measure the app's data and rendering, not its start-up.
 *
 * Wired centrally (helpers/demodb-guard.ts installs it on every context of every test that imports `test` from there),
 * so a spec needs nothing. Navigations with `waitUntil: 'commit'` are left alone: a caller that asks for the earliest
 * moment is testing that moment. A document without the root element (a fixture page, `about:blank`) never waits.
 */
export const ANGULAR_ROOT_SELECTOR = 'sneat-datatug-root';
const ROUTED_PAGE_SELECTOR = `${ANGULAR_ROOT_SELECTOR} ion-router-outlet > .ion-page`;
/** Generous on purpose: it bounds a cold start on a loaded runner, it is not a performance budget. */
export const ANGULAR_BOOTSTRAP_TIMEOUT_MS = 20_000;

/**
 * Waits until no `<sneat-datatug-root>` without `ng-version` is in the document and, when the document is the app, its router
 * outlet holds a page. Returns at once for a document without the root element.
 */
export async function waitForAngular(page: Page, timeout = ANGULAR_BOOTSTRAP_TIMEOUT_MS): Promise<void> {
  const started = Date.now();
  const deadline = started + timeout;
  // The real wait, not the budget: the test's own timeout (or a closed page) can end it early, and the message must say so.
  const waited = (): string => `after ${Date.now() - started} ms (budget ${timeout} ms)`;
  try {
    await page.locator(`${ANGULAR_ROOT_SELECTOR}:not([ng-version])`).waitFor({ state: 'detached', timeout });
  } catch (error) {
    throw new Error(
      `Angular did not bootstrap ${waited()} at ${page.url()}: <${ANGULAR_ROOT_SELECTOR}> has no ng-version attribute.`,
      { cause: error },
    );
  }
  if ((await page.locator(ANGULAR_ROOT_SELECTOR).count()) === 0) return;
  try {
    await page.locator(ROUTED_PAGE_SELECTOR).first().waitFor({ state: 'attached', timeout: Math.max(1, deadline - Date.now()) });
  } catch (error) {
    throw new Error(
      `Angular bootstrapped but activated no route ${waited()} at ${page.url()}: no \`${ROUTED_PAGE_SELECTOR}\`.`,
      { cause: error },
    );
  }
}

type Navigate = (options?: { waitUntil?: string }) => Promise<unknown>;

/**
 * Local CI parity, opt-in: DATATUG_E2E_CPU_THROTTLE=4 slows every Chromium page's main thread 4x through CDP
 * (Emulation.setCPUThrottlingRate), roughly what a 2-vCPU runner with two workers gives the app, so a bootstrap race
 * reproduces on a fast workstation. Unset (CI, normal runs): nothing happens. Other browsers ignore it.
 */
const CPU_THROTTLE = Number(process.env['DATATUG_E2E_CPU_THROTTLE'] || 0);
async function throttleCpu(page: Page): Promise<void> {
  if (!(CPU_THROTTLE > 1) || page.context().browser()?.browserType().name() !== 'chromium') return;
  const session = await page.context().newCDPSession(page);
  await session.send('Emulation.setCPUThrottlingRate', { rate: CPU_THROTTLE });
}

const pages = new WeakSet<Page>();
const contexts = new WeakSet<BrowserContext>();

/** Makes `goto`, `reload`, `goBack` and `goForward` of one page wait for Angular after they resolve. Idempotent. */
export function waitForAngularAfterNavigation(page: Page): void {
  if (pages.has(page)) return;
  pages.add(page);
  // A page closed before its first navigation must not leave an unhandled rejection; the run then just is not throttled.
  const throttled = throttleCpu(page).catch((error: unknown) => console.error(`[angular-ready] CPU throttle not applied: ${String(error)}`));
  const goto = page.goto.bind(page);
  page.goto = (async (url: string, options?: Parameters<Page['goto']>[1]) => {
    await throttled;
    const response = await goto(url, options);
    if (options?.waitUntil !== 'commit') await waitForAngular(page);
    return response;
  }) as Page['goto'];
  for (const name of ['reload', 'goBack', 'goForward'] as const) {
    const original = (page[name] as Navigate).bind(page);
    (page as unknown as Record<string, Navigate>)[name] = async (options?: { waitUntil?: string }) => {
      const response = await original(options);
      if (options?.waitUntil !== 'commit') await waitForAngular(page);
      return response;
    };
  }
}

/** Applies {@link waitForAngularAfterNavigation} to every current and future page of a context. Idempotent. */
export function waitForAngularOnContext(context: BrowserContext): void {
  if (contexts.has(context)) return;
  contexts.add(context);
  for (const page of context.pages()) waitForAngularAfterNavigation(page);
  context.on('page', waitForAngularAfterNavigation);
}
