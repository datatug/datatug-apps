/** Worker-only production checks. Public SDK/helper bytes are real; OAuth handler navigation is stopped before any account exchange. */
import { test, expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
const authOrigins = new Set([
  'https://apis.google.com',
  'https://auth.sneat.co',
  'https://identitytoolkit.googleapis.com',
  'https://securetoken.googleapis.com',
]);
const canaries = [
  'private_schema_874239',
  'private_seed_874239',
  'private_query_874239',
  'private_parameter_874239',
  'private_value_874239',
];
test('Worker CSP: real Firebase GAPI/helper bootstrap preserves buffers without account exchange or SQL leakage', async ({
  page,
  context,
  baseURL,
}, testInfo) => {
  if (!baseURL) throw new Error('Owned Worker origin required');
  const requests: {
    origin: string;
    path: string;
    method: string;
    canary: boolean;
  }[] = [];
  let forbiddenExchange = 0,
    popupStops = 0;
  await page.addInitScript(() => {
    const scope = window as unknown as {
      __queryDockCsp: { directive: string; blocked: string }[];
    };
    scope.__queryDockCsp = [];
    document.addEventListener('securitypolicyviolation', (event) => {
      let blocked = event.blockedURI;
      try {
        const url = new URL(blocked);
        blocked = url.origin + url.pathname;
      } catch {
        /* inline/eval remain literal diagnostics */
      }
      scope.__queryDockCsp.push({
        directive: event.effectiveDirective,
        blocked,
      });
    });
  });
  context.on('request', (request) => {
    const url = new URL(request.url());
    let text = [
      request.url(),
      request.postData() ?? '',
      JSON.stringify(request.headers()),
    ].join('\n');
    try {
      text += '\n' + decodeURIComponent(text);
    } catch {
      /* Compare raw bytes if a third-party URL has non-percent text. */
    }
    requests.push({
      origin: url.origin,
      path: url.pathname,
      method: request.method(),
      canary: canaries.some((value) => text.includes(value)),
    });
  });
  await context.route('**/*', async (route) => {
    const request = route.request(),
      url = new URL(request.url());
    // This bootstrap check is read-only across every external origin, not just
    // the known token hosts. No account or telemetry mutation reaches a server.
    if (
      url.origin !== baseURL &&
      !['GET', 'HEAD', 'OPTIONS'].includes(request.method())
    ) {
      forbiddenExchange++;
      await route.abort('blockedbyclient');
      return;
    }
    if (
      url.origin === 'https://auth.sneat.co' &&
      url.pathname === '/__/auth/handler' &&
      request.isNavigationRequest()
    ) {
      popupStops++;
      await route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><title>OAuth stopped before account exchange</title><p>Account exchange intentionally stopped.</p>',
      });
      return;
    }
    if (
      url.pathname.startsWith('/api/querydock/') &&
      request.method() !== 'GET'
    ) {
      forbiddenExchange++;
      await route.abort('blockedbyclient');
      return;
    }
    // A remote helper document owns its own CSP/subresources. Allow only its
    // read-only bootstrap here; these are not added to the parent document policy.
    let helper = false;
    try {
      let frame = request.frame();
      while (frame) {
        if (frame.url().startsWith('https://auth.sneat.co/__/auth/iframe')) {
          helper = true;
          break;
        }
        const parent = frame.parentFrame();
        if (!parent) break;
        frame = parent;
      }
    } catch {
      /* Requests without a frame are not helper subresources. */
    }
    if (helper && request.method() === 'GET') {
      await route.continue();
      return;
    }
    if (url.origin === baseURL || authOrigins.has(url.origin)) {
      await route.continue();
      return;
    }
    await route.abort('blockedbyclient');
  });
  const documentResponse = await page.goto('/sql/');
  if (!documentResponse) throw new Error('Worker document missing');
  const policy = documentResponse.headers()['content-security-policy'];
  expect(policy).toContain('https://apis.google.com');
  expect(policy).toContain("frame-src 'self' https://auth.sneat.co");
  expect(policy).toContain(
    "connect-src 'self' https://identitytoolkit.googleapis.com https://securetoken.googleapis.com",
  );
  expect(policy).not.toContain("'unsafe-eval'");
  expect(policy).not.toContain('https://*.');
  await expect(
    page.getByRole('button', { name: 'Save online', exact: true }),
  ).toBeEnabled();
  const snapshot = {
    format: 'querydock-fiddle/1',
    language: 'sql',
    engine: 'sqlite',
    engineVersion: '3.54.1',
    title: 'Private CSP fixture',
    schemaSql: 'CREATE TABLE private_schema_874239(id INTEGER);',
    seed: {
      format: 'sql',
      sql: 'INSERT INTO private_schema_874239 VALUES(874239); -- private_seed_874239',
    },
    queries: [
      {
        id: 'one',
        name: 'One',
        sql: 'SELECT :private_parameter_874239 AS private_query_874239;',
        parameters: {
          private_parameter_874239: {
            type: 'string',
            value: 'private_value_874239',
          },
        },
      },
    ],
    activeQueryId: 'one',
  };
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles({
      name: 'private.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(snapshot)),
    });
  await expect(page.locator('.title-field input')).toHaveValue(snapshot.title);
  await page
    .locator('.cm-editor')
    .last()
    .evaluate((element) => element.setAttribute('data-csp-preserved', 'yes'));
  expect(requests.filter((r) => authOrigins.has(r.origin))).toEqual([]);
  await page.getByRole('button', { name: 'Save online', exact: true }).click();
  const modal = page.locator('ion-modal');
  const google = modal.getByRole('button', {
    name: 'Login with Google',
    exact: true,
  });
  await expect(google).toBeEnabled();
  const popupPromise = page.waitForEvent('popup', { timeout: 45000 });
  await google.click();
  const popup = await popupPromise;
  // SDK opens a popup only after its real GAPI iframe manager initialization and helper ping complete.
  await expect.poll(() => popupStops).toBeGreaterThan(0);
  // The route counter advances before fulfill commits the new popup document.
  // Closing during that navigation can leave Chromium's close command pending.
  await expect(
    popup.getByText('Account exchange intentionally stopped.', { exact: true }),
  ).toBeVisible();
  if (!popup.isClosed()) await popup.close();
  await expect(modal.getByRole('alert')).toContainText(
    'Sign-in cancelled or unavailable',
    { timeout: 20000 },
  );
  await expect
    .poll(() =>
      page
        .frames()
        .some((frame) =>
          frame.url().startsWith('https://auth.sneat.co/__/auth/iframe'),
        ),
    )
    .toBe(true);
  expect(
    requests.some(
      (r) => r.origin === 'https://apis.google.com' && r.path === '/js/api.js',
    ),
  ).toBe(true);
  expect(
    requests.some(
      (r) =>
        r.origin === 'https://apis.google.com' && r.path.startsWith('/_/scs/'),
    ),
  ).toBe(true);
  await page
    .locator('.title-field ion-input')
    .evaluate((element) =>
      element.dispatchEvent(
        new CustomEvent('ionInput', { detail: { value: '' }, bubbles: true }),
      ),
    );
  await modal.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(modal).toHaveCount(0);
  await expect(page.locator('.title-field input')).toHaveValue('');
  await expect(page.locator('[data-csp-preserved=yes]')).toHaveCount(1);
  await expect(
    page.getByRole('textbox', { name: 'Query', exact: true }),
  ).toHaveText(snapshot.queries[0].sql);
  await expect(page.locator('.parameters ion-input input')).toHaveValue(
    'private_value_874239',
  );
  await expect(
    page.getByRole('button', { name: 'Save online', exact: true }),
  ).toBeDisabled();
  const violations = await page.evaluate(
    () =>
      (
        window as unknown as {
          __queryDockCsp: { directive: string; blocked: string }[];
        }
      ).__queryDockCsp,
  );
  const blockedAuthViolations = violations.filter(
    (v) =>
      /^(script|frame|connect)-src/.test(v.directive) &&
      ([...authOrigins].some((origin) => v.blocked.startsWith(origin)) ||
        ['inline', 'eval'].includes(v.blocked)),
  );
  expect(
    blockedAuthViolations.filter(
      (v) =>
        !(
          v.directive === 'connect-src' &&
          v.blocked === 'https://apis.google.com/js/gen_204'
        ),
    ),
  ).toEqual([]);
  expect(requests.filter((r) => r.origin !== baseURL && r.canary)).toEqual([]);
  expect(forbiddenExchange).toBe(0);
  const worker = await context.request.get(
    baseURL + '/_querydock/engines/duckdb/1.33.1-dev57.0/duckdb-blocking.mjs',
  );
  expect(worker.headers()['content-security-policy']).toBe(
    "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' https://cdn.jsdelivr.net; worker-src 'self'",
  );
  const evidence = testInfo.outputPath('firebase-csp-bootstrap.json');
  await writeFile(
    evidence,
    JSON.stringify(
      { requests, violations, popupStops, forbiddenExchange },
      null,
      2,
    ) + '\n',
  );
  await testInfo.attach(
    'CSP bootstrap origins and violations (no query strings or credentials)',
    { path: evidence, contentType: 'application/json' },
  );
});
test('Worker PostgreSQL empty setup: empty schema/seed SELECT and nonempty schema/empty seed execute, blank query still fails', async ({
  page,
}) => {
  await page.goto('/sql/');
  await expect(page.getByRole('button', { name: /^Run/ })).toBeEnabled();
  for (const [index, schema, sql, answer] of [
    [0, '', 'SELECT 1 AS answer;', '1'],
    [
      1,
      'CREATE TABLE empty_seed_table(id INTEGER);',
      'SELECT count(*) AS answer FROM empty_seed_table;',
      '0',
    ],
  ] as const) {
    const snapshot = {
      format: 'querydock-fiddle/1',
      language: 'sql',
      engine: 'postgres',
      engineVersion: '18.6',
      title: `Empty PG setup ${index}`,
      schemaSql: schema,
      seed: { format: 'sql', sql: '' },
      queries: [{ id: 'one', name: 'One', sql, parameters: {} }],
      activeQueryId: 'one',
    };
    await page
      .locator('input[type=file]')
      .first()
      .setInputFiles({
        name: 'empty.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(snapshot)),
      });
    await expect(page.locator('.title-field input')).toHaveValue(
      snapshot.title,
    );
    await page.getByRole('button', { name: /^Run/ }).click();
    await expect(page.locator('.result-summary')).toContainText('1 rows', {
      timeout: 65000,
    });
    await expect(page.locator('.message.error')).toHaveCount(0);
    await expect(page.locator('.ag-cell[col-id=c0]')).toHaveText(answer);
  }
  await page.getByRole('textbox', { name: 'Query', exact: true }).fill('');
  await page.getByRole('button', { name: /^Run/ }).click();
  await expect(page.locator('.message.error')).toContainText(/empty/i);
  await expect(page.locator('.engine-status')).toHaveCount(0);
});

test('Worker CSP: unsafe URL query and pending snapshot fragment pause auth without losing local recovery', async ({
  page,
}) => {
  const external: string[] = [];
  page.on('request', (request) => {
    if (!new URL(request.url()).hostname.match(/^(127\.0\.0\.1|localhost)$/))
      external.push(new URL(request.url()).origin);
  });
  await page.goto('/sql/');
  const save = page.getByRole('button', { name: 'Save online', exact: true });
  await expect(save).toBeEnabled();
  const query = page.getByRole('textbox', { name: 'Query', exact: true });
  const beforeQuery = await query.textContent();
  await page
    .locator('.cm-editor')
    .last()
    .evaluate((element) => element.setAttribute('data-url-preserved', 'yes'));
  const unsafe = '/sql/?private_url_query_874239#s=private_url_fragment_874239';
  await page.evaluate((url) => history.replaceState({}, '', url), unsafe);
  await save.click();
  await expect(
    page.getByText(/Sign-in paused: this URL contains a query or fragment/),
  ).toBeVisible();
  await expect(page.locator('ion-modal')).toHaveCount(0);
  expect(new URL(page.url()).search + new URL(page.url()).hash).toBe(
    '?private_url_query_874239#s=private_url_fragment_874239',
  );
  expect(await query.textContent()).toBe(beforeQuery);
  await expect(page.locator('[data-url-preserved=yes]')).toHaveCount(1);
  expect(external).toEqual([]);
  // Recovery is explicit; exporting it must never consume or clear a pending URL handoff.
  const download = page.waitForEvent('download');
  await page
    .getByRole('button', { name: /Download all drafts/i })
    .first()
    .click();
  const recovery = await download;
  expect(recovery.suggestedFilename()).toMatch(/\.json$/);
  expect(new URL(page.url()).hash).toBe('#s=private_url_fragment_874239');
  expect(external).toEqual([]);
});
