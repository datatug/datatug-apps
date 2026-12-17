import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from './helpers/demodb-guard';
import {
  PUBLIC_ROUTE_OBSERVATION_WINDOW_MS,
  PUBLIC_ROUTE_PAYLOAD_BUDGET_BYTES,
  installPublicRoutePayloadMonitor,
  payloadFailureMessage,
  persistPublicRoutePayloadReport,
} from './helpers/public-route-payload';

/**
 * PRODUCTION public-route cold-transfer regression gate.
 *
 * Each test opens its own fresh signed-out Chromium context (no storage, HTTP cache disabled over CDP,
 * service workers blocked), starts measuring before the first navigation, and asserts the real rendered
 * home/login UI. It then keeps observing for three seconds after the route is visible, to catch eager late
 * imports, and sums the encoded HTTP transfer (response body + response headers) of every page and worker
 * request. The approved budget is 2,500,000 bytes per route. It is a real transfer budget, not the decoded
 * JavaScript size and not an unoptimized development bundle.
 *
 * There are no clicks and no query/provider feature is opened. Database engine downloads (any WASM, PGlite
 * data, DuckDB/SQLite engine workers) are forbidden on these routes and fail the measurement.
 */

interface PublicRoute {
  name: string;
  path: string;
  assertVisible: (page: Page) => Promise<void>;
}

/** Built by the same all-chunk guard that qualifies the production artifact. */
function httpAdapterChunks(): ReadonlySet<string> {
  const raw: unknown = JSON.parse(
    readFileSync(resolve('dist/apps/datatug-app/browser-provider-chunks.json'), 'utf8'),
  );
  if (!raw || typeof raw !== 'object' || !('schemaVersion' in raw) || raw.schemaVersion !== 1 ||
      !('httpAdapterChunks' in raw) || !Array.isArray(raw.httpAdapterChunks) ||
      raw.httpAdapterChunks.length < 1 ||
      !raw.httpAdapterChunks.every((path: unknown) => typeof path === 'string' && path.startsWith('/')))
    throw new Error('The production browser adapter chunk manifest is missing or invalid.');
  return new Set(raw.httpAdapterChunks as string[]);
}

const routes: readonly PublicRoute[] = [
  {
    name: 'home',
    path: '/home',
    async assertVisible(page) {
      await expect(page.locator('.home-header-brand')).toBeVisible();
      await expect(page.locator('sneat-datatug-home')).toBeVisible();
      await expect(
        page.getByTestId('home-hero').getByRole('heading', { level: 1 }),
      ).toBeVisible();
    },
  },
  {
    name: 'login',
    path: '/login',
    async assertVisible(page) {
      await expect(page.locator('sneat-login')).toBeVisible();
      await expect(page.getByText('Login @ DataTug.app')).toBeVisible();
      await expect(page.getByRole('button', { name: /Google/i })).toBeVisible();
      await expect(page.getByRole('button', { name: /GitHub/i })).toBeVisible();
    },
  },
];

for (const route of routes) {
  test(`measures the production cold transfer of ${route.path}`, async ({
    browser,
  }, testInfo) => {
    const baseURL = testInfo.project.use.baseURL;
    expect(baseURL, 'the dedicated config must set a loopback baseURL').toBeTruthy();
    expect(testInfo.project.name).toBe('chromium');
    expect(testInfo.project.retries).toBe(0);
    const origin = new URL(baseURL as string).origin;
    const forbiddenAdapterChunks = httpAdapterChunks();
    const downloadedAdapters = new Set<string>();

    // A fresh signed-out context for this route: no storage, no cookies, service workers blocked.
    const context = await browser.newContext({ baseURL: origin, serviceWorkers: 'block' });
    context.on('request', (request) => {
      const url = new URL(request.url());
      if (url.origin === origin && forbiddenAdapterChunks.has(url.pathname))
        downloadedAdapters.add(url.pathname);
    });
    try {
      const page = await context.newPage();
      const monitor = await installPublicRoutePayloadMonitor(context, page, { origin });

      const response = await page.goto(route.path, { waitUntil: 'load' });
      expect(response, `${route.path} must return a document response`).not.toBeNull();
      expect(response?.status(), `${route.path} document status`).toBe(200);
      expect(response?.headers()['content-type'] ?? '').toMatch(/^text\/html/i);

      await route.assertVisible(page);
      // Service workers are blocked by the context; assert the page confirms it.
      expect(
        await page.evaluate(() => navigator.serviceWorker?.controller ?? null),
      ).toBeNull();

      // Bounded idle/background window after the route is visible: late eager imports and analytics/beacon
      // requests still count toward the cold transfer.
      await page.waitForTimeout(PUBLIC_ROUTE_OBSERVATION_WINDOW_MS);
      const stillPending = await monitor.waitForSettled();
      expect(
        stillPending.map((row) => `${row.method} ${row.url}`),
        'one-shot requests must finish so their encoded transfer can be measured',
      ).toEqual([]);

      const report = await monitor.finalize({
        route: route.name,
        path: route.path,
        observationWindowMs: PUBLIC_ROUTE_OBSERVATION_WINDOW_MS,
      });
      const reportFile = await persistPublicRoutePayloadReport(report, testInfo);

      expect(report.violations, payloadFailureMessage(report)).toEqual([]);
      expect(
        [...downloadedAdapters],
        'Home/login must not download any HTTP query adapter, even a small late-loaded chunk',
      ).toEqual([]);
      expect(report.transferBytes, payloadFailureMessage(report)).toBeLessThanOrEqual(
        PUBLIC_ROUTE_PAYLOAD_BUDGET_BYTES,
      );
      expect(report.categories.engine.count, `${reportFile} must record no engine request`).toBe(0);
      expect(report.categories.script.count, `${reportFile} must record scripts`).toBeGreaterThan(0);
    } finally {
      await context.close();
    }
  });
}
