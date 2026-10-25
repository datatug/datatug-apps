import {
  expect,
  test,
  type APIRequestContext,
  type Page,
} from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
const readyFile =
  process.env['DATATUG_SUMMARY_BROWSER_READY'] ||
  '/private/tmp/datatug-everywhere-summary-01a17328/browser-ready.json';
type Ready = {
  apiBase: string;
  frontendOrigin: string;
  spaceID: string;
  project: string;
  environment: string;
  summaryId: string;
  userEmail: string;
  userPassword?: string;
  password?: string;
  foreignEmail: string;
  foreignPassword?: string;
  cliAcceptance?: boolean;
};
let ready: Ready;
const summaryPath = '/v0/datatug/shipping/check-summary';
const stats = {
  summaryReads: 0,
  authenticatedReads: 0,
  statuses: [] as number[],
  cancelledReads: 0,
  unexpectedWrites: 0,
};
const refPath = () =>
  `/space/${ready.spaceID}/store/firestore/project/${ready.project}/overview`;
const fragment = () =>
  'check-summary=' +
  Buffer.from(
    JSON.stringify({
      v: 1,
      environment: ready.environment,
      summaryId: ready.summaryId,
    }),
  ).toString('base64url');
const handoff = () => refPath() + '#' + fragment();
async function control(request: APIRequestContext, verb: string) {
  const result = await request.post(
    new URL('/test/' + verb, ready.apiBase).href,
    { headers: { 'X-Summary-Test': '1' } },
  );
  expect(result.ok(), 'root-owned synthetic control ' + verb).toBe(true);
  return result;
}
async function login(
  page: Page,
  email = ready.userEmail,
  password = ready.userPassword || ready.password,
) {
  if (!password) throw new Error('Synthetic password missing');
  await page
    .getByRole('button', { name: 'Sign in to open', exact: true })
    .click();
  expect(new URL(page.url()).hash).toBe('');
  await page.getByRole('textbox', { name: 'Email', exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}
async function loaded(page: Page) {
  await expect(
    page.getByText('Client-reported summary.', { exact: false }),
  ).toBeVisible();
}
async function openFresh(page: Page) {
  await page.goto(handoff());
  await expect(
    page.getByRole('button', { name: 'Sign in to open', exact: true }),
  ).toBeVisible();
  await login(page);
  await loaded(page);
}
async function leave(page: Page) {
  await page
    .getByRole('link', { name: 'Open project Checks', exact: true })
    .click();
  await expect(
    page.getByText('This reference destination does not execute Checks.'),
  ).toBeVisible();
}
const activeSummary = (page: Page) =>
  page.locator('sneat-summary-harness-overview:not(.ion-page-hidden)');
test.beforeAll(async () => {
  ready = JSON.parse(await readFile(readyFile, 'utf8'));
});
test.beforeEach(async ({ page, request }) => {
  await control(request, 'reset');
  page.on('request', (request) => {
    if (
      new URL(request.url()).origin === new URL(ready.apiBase).origin &&
      request.method() !== 'GET' &&
      request.method() !== 'OPTIONS'
    )
      stats.unexpectedWrites++;
    if (
      new URL(request.url()).pathname === summaryPath &&
      request.method() === 'GET'
    ) {
      stats.summaryReads++;
      if (request.headers()['authorization']?.startsWith('Bearer '))
        stats.authenticatedReads++;
    }
  });
  page.on('response', (response) => {
    if (
      new URL(response.url()).pathname === summaryPath &&
      response.request().method() === 'GET'
    )
      stats.statuses.push(response.status());
  });
  page.on('requestfailed', (request) => {
    if (
      new URL(request.url()).pathname === summaryPath &&
      request.method() === 'GET'
    )
      stats.cancelledReads++;
  });
});
test.afterEach(async () => {
  expect(stats.unexpectedWrites).toBe(0);
});
test.afterAll(async () => {
  await writeFile(
    'coverage/check-summary-browser/journey-receipt.json',
    JSON.stringify(
      {
        scope:
          'Actual panel and API wrapper, Ionic cached router outlet, synthetic Firebase Auth emulator, real root-owned backend HTTP. Reference harness only.',
        cliAcceptance: ready?.cliAcceptance === true,
        ...stats,
      },
      null,
      2,
    ),
  );
});

test('anonymous sign-in returns to the actual authorized summary and cached Back rechecks revoked grants', async ({
  page,
  request,
}) => {
  await page.goto(handoff());
  await expect(
    page.getByRole('button', { name: 'Sign in to open', exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: 'coverage/check-summary-browser/signed-out.png',
    fullPage: true,
  });
  const beforeLogin = stats.summaryReads;
  await login(page);
  await loaded(page);
  expect(stats.summaryReads).toBeGreaterThan(beforeLogin);
  expect(stats.authenticatedReads).toBe(stats.summaryReads);
  await expect(
    page.getByText('seven-day retention', { exact: false }),
  ).toBeVisible();
  await page.screenshot({
    path: 'coverage/check-summary-browser/authorized.png',
    fullPage: true,
  });
  const instance = await activeSummary(page)
    .getByTestId('overview-instance')
    .textContent();
  await leave(page);
  await expect(
    page
      .locator('sneat-summary-harness-overview')
      .getByText('Client-reported summary.', { exact: false }),
  ).toHaveCount(0);
  await control(request, 'revoke');
  const beforeBack = stats.summaryReads;
  await page
    .getByRole('button', { name: 'Back to summary', exact: true })
    .click();
  await expect(
    activeSummary(page).getByText('This Check summary is unavailable.', {
      exact: false,
    }),
  ).toBeVisible();
  await expect(activeSummary(page).getByTestId('overview-instance')).toHaveText(
    instance || 'missing-instance',
  );
  expect(stats.summaryReads).toBeGreaterThan(beforeBack);
  expect(stats.statuses.at(-1)).toBe(403);
  await expect(
    page.getByText('Client-reported summary.', { exact: false }),
  ).toHaveCount(0);
  await page.screenshot({
    path: 'coverage/check-summary-browser/revoked-back.png',
    fullPage: true,
  });
});

test('a held real HTTP read cancels on cached leave and cannot complete into the returning view', async ({
  page,
  request,
}) => {
  await openFresh(page);
  await leave(page);
  await control(request, 'hold');
  const before = stats.summaryReads;
  const cancelledBefore = stats.cancelledReads;
  await page
    .getByRole('button', { name: 'Back to summary', exact: true })
    .click();
  await expect
    .poll(async () => {
      const state = await control(request, 'hold-state');
      return (await state.json()).waiting;
    })
    .toBe(1);
  await expect(
    activeSummary(page).getByText('Checking current summary access', {
      exact: false,
    }),
  ).toBeVisible();
  await leave(page);
  await expect
    .poll(() => stats.cancelledReads)
    .toBeGreaterThan(cancelledBefore);
  await control(request, 'release');
  await expect(
    page
      .locator('sneat-summary-harness-overview')
      .getByText('Client-reported summary.', { exact: false }),
  ).toHaveCount(0);
  await page
    .getByRole('button', { name: 'Back to summary', exact: true })
    .click();
  await loaded(page);
  expect(stats.summaryReads).toBeGreaterThan(before + 1);
});

test('expiry, foreign actor/scope and explicit close show safe states without execution or content', async ({
  page,
  request,
}) => {
  await openFresh(page);
  await leave(page);
  await control(request, 'expire');
  await page
    .getByRole('button', { name: 'Back to summary', exact: true })
    .click();
  await expect(
    activeSummary(page).getByText('This Check summary is unavailable.', {
      exact: false,
    }),
  ).toBeVisible();
  await page.screenshot({
    path: 'coverage/check-summary-browser/expired.png',
    fullPage: true,
  });
  await control(request, 'reset');
  await page
    .getByRole('button', { name: 'Retry access check', exact: true })
    .click();
  await loaded(page);
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(
    activeSummary(page).getByText('Shared Check summary', { exact: true }),
  ).toHaveCount(0);
  expect(new URL(page.url()).hash).toBe('');
  await page.goto(handoff());
  await loaded(page);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await expect(
    page.getByText('Client-reported summary.', { exact: false }),
  ).toHaveCount(0);
  await login(
    page,
    ready.foreignEmail,
    ready.foreignPassword || ready.userPassword || ready.password,
  );
  await expect(
    activeSummary(page).getByText('This Check summary is unavailable.', {
      exact: false,
    }),
  ).toBeVisible();
  await page.screenshot({
    path: 'coverage/check-summary-browser/foreign-actor.png',
    fullPage: true,
  });
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await login(page);
  await loaded(page);
  const missingScopeResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === summaryPath && url.searchParams.get('spaceID') === 'foreign-space';
  });
  await page.goto(
    `/space/foreign-space/store/firestore/project/foreign-project/overview#${fragment()}`,
  );
  expect((await missingScopeResponse).status()).toBe(403);
  await expect(
    activeSummary(page).getByText('This Check summary is unavailable.', {
      exact: false,
    }),
  ).toBeVisible();
  await expect(
    page.getByText('Client-reported summary.', { exact: false }),
  ).toHaveCount(0);
  await page.screenshot({
    path: 'coverage/check-summary-browser/foreign-scope.png',
    fullPage: true,
  });
});
