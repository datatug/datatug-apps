import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
const id = 'abcdefghijklmnop';
const path = `/sql/${id}/3/embed`;
const versions = { postgres: '18.6', sqlite: '3.54.1', duckdb: '1.5.4' };
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object')
    return (
      '{' +
      Object.keys(value)
        .sort()
        .map(
          (k) =>
            JSON.stringify(k) +
            ':' +
            canonical((value as Record<string, unknown>)[k]),
        )
        .join(',') +
      '}'
    );
  return JSON.stringify(value);
}
function snapshot(engine: keyof typeof versions) {
  const content =
    engine === 'sqlite' ? '[{"i":1,"name":"Aurora"}]' : 'i,name\n1,Aurora\n';
  return {
    format: 'querydock-fiddle/1',
    language: 'sql',
    engine,
    engineVersion: versions[engine],
    title: '"><img src=x onerror=alert(1)> & pinned',
    schemaSql: 'CREATE TABLE t(i INTEGER, name TEXT);',
    seed:
      engine === 'postgres'
        ? { format: 'sql', sql: "INSERT INTO t VALUES (1,'Aurora');" }
        : {
            format: engine === 'sqlite' ? 'json' : 'csv',
            tables: [
              {
                table: 't',
                fileName: 'source.' + (engine === 'sqlite' ? 'json' : 'csv'),
                columns: ['i', 'name'],
                content,
              },
            ],
          },
    queries: [
      {
        id: 'active',
        name: 'Saved query',
        sql: 'SELECT name, :n AS bound, :label AS text, :flag AS flag, :nil AS missing FROM t;',
        parameters: {
          n: { type: 'number', value: 7 },
          label: { type: 'string', value: '<script>private & text</script>' },
          flag: { type: 'boolean', value: true },
          nil: { type: 'null', value: null },
        },
      },
      {
        id: 'inactive',
        name: 'Other query',
        sql: '-- complete inactive source <img>\nSELECT 99;',
        parameters: {},
      },
    ],
    activeQueryId: 'active',
  };
}
test.beforeEach(async ({ context, page }) => {
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.setCookieControls', {
    enableThirdPartyCookieRestriction: true,
  });
  await context.addInitScript(() => {
    const opened: string[] = [];
    Object.defineProperty(window, '__embedStores', { value: opened });
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (
      ...args: Parameters<IDBFactory['open']>
    ) {
      opened.push(args[0]);
      return open.apply(this, args);
    };
  });
});
for (const engine of ['postgres', 'sqlite', 'duckdb'] as const)
  test(`embed: cross-origin ${engine} is immutable, credentialless and runs native SQL only on request`, async ({
    page,
    context,
    baseURL,
  }) => {
    if (!baseURL) throw new Error('Missing owned edge origin');
    const saved = snapshot(engine),
      digest = createHash('sha256').update(canonical(saved)).digest('hex');
    let deleted = false,
      reads = 0;
    const requests: { url: string; method: string }[] = [];
    context.on('request', (r) =>
      requests.push({ url: r.url(), method: r.method() }),
    );
    await context.addCookies([
      { name: 'private_cookie', value: 'must_not_send', url: baseURL },
    ]);
    await context.route(
      `**/api/querydock/fiddles/${id}/revisions/3`,
      async (route) => {
        reads++;
        const headers = await route.request().allHeaders();
        expect(headers['cookie']).toBeUndefined();
        expect(headers['authorization']).toBeUndefined();
        expect(headers['referer'] ?? '').toBe('');
        await route.fulfill({
          status: deleted ? 404 : 200,
          contentType: 'application/json',
          headers: { 'Cache-Control': 'no-store, must-revalidate' },
          body: JSON.stringify(
            deleted
              ? { error: { code: 'not_found' } }
              : { id, revision: 3, digest, snapshot: saved },
          ),
        });
      },
    );
    let workers = 0;
    page.on('worker', () => workers++);
    await page.goto(
      process.env['QUERYDOCK_EMBED_PARENT'] ??
        (() => {
          throw new Error('Missing parent');
        })(),
    );
    const frame = page.frameLocator('iframe');
    await expect(frame.getByRole('heading', { level: 1 })).toHaveText(
      saved.title,
    );
    expect(new URL(page.url()).origin).not.toBe(baseURL);
    expect(workers).toBe(0);
    await expect(
      frame.getByRole('button', {
        name: /save|sign|share|fork|delete|parameter/i,
      }),
    ).toHaveCount(0);
    expect(
      requests.filter((r) => /\.wasm|pglite\.data|duckdb-blocking/.test(r.url)),
    ).toEqual([]);
    await expect(
      frame.locator('img, input, textarea, [contenteditable=true]'),
    ).toHaveCount(0);
    await expect(frame.locator('body')).toContainText(
      'complete inactive source <img>',
    );
    await expect(frame.locator('body')).toContainText('"type": "null"');
    const child = page.frames().find((f) => f.url().includes('/embed'));
    if (!child) throw new Error('Missing embed frame');
    expect(
      await child.evaluate(
        () => (window as unknown as { __embedStores: string[] }).__embedStores,
      ),
    ).toEqual([]);
    await expect(
      frame.getByRole('link', { name: 'Open in QueryDock' }),
    ).toHaveAttribute('href', `https://querydock.run/sql/${id}/3`);
    await frame.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(frame.locator('tbody')).toContainText('Aurora', {
      timeout: 65000,
    });
    await expect(frame.locator('tbody')).toContainText('7');
    await expect(frame.locator('tbody')).toContainText(
      '<script>private & text</script>',
    );
    const parentOrigin = new URL(process.env['QUERYDOCK_EMBED_PARENT'] ?? '')
      .origin;
    expect(
      requests.filter(
        (r) =>
          !r.url.startsWith(baseURL + '/') &&
          !r.url.startsWith(parentOrigin + '/') &&
          r.url !==
            'https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@1.33.1-dev57.0/dist/duckdb-eh.wasm',
      ),
    ).toEqual([]);
    expect(requests.some((r) => /private|Aurora|INSERT/.test(r.url))).toBe(
      false,
    );
    expect(workers).toBe(1);
    expect(reads).toBe(1);
    expect(
      await child.evaluate(
        () => (window as unknown as { __embedStores: string[] }).__embedStores,
      ),
    ).toEqual([]);
    expect(
      requests.filter(
        (r) =>
          r.method !== 'GET' ||
          /identitytoolkit|securetoken|auth\.sneat|apis\.google|querydock-publishing/.test(
            r.url,
          ),
      ),
    ).toEqual([]);
    const nextWorker = page.waitForEvent('worker');
    await frame.getByRole('button', { name: 'Run', exact: true }).click();
    await nextWorker;
    await expect(
      frame.getByRole('button', { name: 'Run', exact: true }),
    ).toBeEnabled({ timeout: 65000 });
    await expect(frame.locator('tbody')).toContainText('Aurora');
    await page.screenshot({
      path: test.info().outputPath(`embed-${engine}-results.png`),
      fullPage: true,
    });
    expect(
      await child.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      ),
    ).toBe(true);
    deleted = true;
    // Exercise the persisted-pageshow branch explicitly. This is not a claim
    // that Chromium selected native bfcache while request routing is enabled.
    await child.evaluate(() =>
      window.dispatchEvent(
        new PageTransitionEvent('pageshow', { persisted: true }),
      ),
    );
    await expect(frame.getByRole('alert')).toHaveText(
      'Public revision unavailable.',
    );
    await page.reload();
    await expect(frame.getByRole('alert')).toHaveText(
      'Public revision unavailable.',
    );
    await expect(
      frame.getByRole('button', { name: 'Run', exact: true }),
    ).toHaveCount(0);
    await expect(frame.getByRole('heading', { level: 1 })).toHaveCount(0);
    await frame.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(frame.getByRole('alert')).toHaveText(
      'Public revision unavailable.',
    );
    await page.screenshot({
      path: test.info().outputPath(`embed-${engine}.png`),
      fullPage: true,
    });
  });
test('embed: edge framing protections reject workspace and malformed embed paths', async ({
  page,
  baseURL,
  request,
}) => {
  const valid = await request.get(baseURL + path);
  expect(valid.headers()['x-frame-options']).toBeUndefined();
  expect(valid.headers()['content-security-policy']).toContain(
    'frame-ancestors *',
  );
  expect(valid.headers()['content-security-policy']).not.toMatch(
    /auth.sneat|apis.google/,
  );
  for (const suffix of [
    '/sql/',
    '/sql/short/3/embed',
    `/sql/${id}/9007199254740992/embed`,
  ]) {
    const response = await request.get(baseURL + suffix);
    expect(response.headers()['x-frame-options']).toBe('DENY');
    expect(response.headers()['content-security-policy']).toContain(
      "frame-ancestors 'none'",
    );
  }
  await page.goto(
    process.env['QUERYDOCK_EMBED_PARENT'] +
      '/?path=' +
      encodeURIComponent('/sql/'),
  );
  await expect(
    page.frameLocator('iframe').locator('querydock-root'),
  ).toHaveCount(0);
});

test('embed: held CDN bootstrap shows loading, cancels and retries with real DuckDB', async ({
  page,
  context,
}) => {
  const saved = snapshot('duckdb'),
    digest = createHash('sha256').update(canonical(saved)).digest('hex');
  await context.route(`**/api/querydock/fiddles/${id}/revisions/3`, (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ id, revision: 3, digest, snapshot: saved }),
    }),
  );
  const cdn =
    'https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@1.33.1-dev57.0/dist/duckdb-eh.wasm';
  let requested!: () => void, release!: () => void;
  const pending = new Promise<void>((resolve) => {
      requested = resolve;
    }),
    held = new Promise<void>((resolve) => {
      release = resolve;
    });
  await context.route(cdn, async (route) => {
    requested();
    await held;
    await route.abort().catch(() => undefined);
  });
  try {
    await page.goto(process.env['QUERYDOCK_EMBED_PARENT'] ?? '');
    const frame = page.frameLocator('iframe');
    await frame.getByRole('button', { name: 'Run', exact: true }).click();
    await pending;
    await expect(frame.getByRole('status')).toContainText('Loading engine');
    await page.screenshot({
      path: test.info().outputPath('embed-loading-duckdb-en.png'),
      fullPage: true,
    });
    await frame.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(
      frame.getByRole('button', { name: 'Run', exact: true }),
    ).toBeEnabled();
  } finally {
    release();
    await context.unroute(cdn);
  }
  const frame = page.frameLocator('iframe');
  await frame.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(frame.locator('tbody')).toContainText('Aurora', {
    timeout: 65000,
  });
});

test('embed: failed, mismatched and unsupported public data never substitutes a fixture', async ({
  page,
  context,
}) => {
  let mode = 'missing';
  const saved = snapshot('postgres'),
    digest = createHash('sha256').update(canonical(saved)).digest('hex');
  let workers = 0;
  page.on('worker', () => workers++);
  await context.route(`**/api/querydock/fiddles/${id}/revisions/3`, (route) =>
    route.fulfill({
      status: mode === 'missing' ? 404 : 200,
      contentType: 'application/json',
      body: JSON.stringify(
        mode === 'missing'
          ? { error: { code: 'not_found' } }
          : {
              id,
              revision: mode === 'revision' ? 4 : 3,
              digest: mode === 'digest' ? '0'.repeat(64) : digest,
              snapshot:
                mode === 'unsupported'
                  ? { ...saved, format: 'querydock-fiddle/99' }
                  : saved,
            },
      ),
    }),
  );
  for (mode of ['missing', 'revision', 'digest', 'unsupported']) {
    await page.goto(process.env['QUERYDOCK_EMBED_PARENT'] ?? '');
    const frame = page.frameLocator('iframe');
    await expect(frame.getByRole('alert')).toHaveText(
      'Public revision unavailable.',
    );
    await expect(
      frame.getByRole('button', { name: 'Run', exact: true }),
    ).toHaveCount(0);
  }
  expect(workers).toBe(0);
  mode = 'valid';
  await page
    .frameLocator('iframe')
    .getByRole('button', { name: 'Retry', exact: true })
    .click();
  await expect(
    page.frameLocator('iframe').getByRole('heading', { level: 1 }),
  ).toHaveText(saved.title);
  expect(workers).toBe(0);
});

test('embed: real PostgreSQL results retain the bounded prefix and label truncation', async ({
  page,
  context,
}) => {
  const saved = snapshot('postgres');
  saved.queries[0].sql = 'SELECT generate_series(1,1100) AS n;';
  saved.queries[0].parameters = {} as (typeof saved.queries)[0]['parameters'];
  const digest = createHash('sha256').update(canonical(saved)).digest('hex');
  await context.route(`**/api/querydock/fiddles/${id}/revisions/3`, (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ id, revision: 3, digest, snapshot: saved }),
    }),
  );
  await page.goto(process.env['QUERYDOCK_EMBED_PARENT'] ?? '');
  const frame = page.frameLocator('iframe');
  await frame.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(frame.locator('tbody tr')).toHaveCount(1000, { timeout: 65000 });
  await expect(frame.getByRole('status')).toContainText('Results truncated');
});

test('embed: running native PostgreSQL remains cancellable and enforces the real deadline', async ({
  page,
  context,
}) => {
  const saved = snapshot('postgres');
  saved.queries[0].sql =
    'DO $loop$ BEGIN LOOP PERFORM 1; END LOOP; END $loop$;';
  saved.queries[0].parameters = {} as (typeof saved.queries)[0]['parameters'];
  const digest = createHash('sha256').update(canonical(saved)).digest('hex');
  await context.route(`**/api/querydock/fiddles/${id}/revisions/3`, (route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({ id, revision: 3, digest, snapshot: saved }),
    }),
  );
  await page.goto(process.env['QUERYDOCK_EMBED_PARENT'] ?? '');
  const frame = page.frameLocator('iframe');
  await frame.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(frame.getByRole('status')).toContainText('Running query', {
    timeout: 65000,
  });
  await page.screenshot({
    path: test.info().outputPath('embed-running-postgres-en.png'),
    fullPage: true,
  });
  await frame.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(
    frame.getByRole('button', { name: 'Run', exact: true }),
  ).toBeEnabled();
  await frame.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(frame.getByRole('alert')).toContainText(
    /deadline|timed out|10.*second/i,
    { timeout: 65000 },
  );
  await expect(
    frame.getByRole('button', { name: 'Run', exact: true }),
  ).toBeEnabled();
  await expect(frame.locator('body')).toContainText(
    'DO $loop$ BEGIN LOOP PERFORM 1; END LOOP; END $loop$;',
  );
});

// ---- Account-free hash-carried embed (/sql/embed#…) ----
const HASH_EMBED =
  "/sql/embed#engine=sqlite&title=Ships+%26+%3Cb%3Etonnage%3C%2Fb%3E&schema=CREATE+TABLE+ship(name+TEXT,+tons+INTEGER);&seed=INSERT+INTO+ship+VALUES('Aurora',+7),('Brig',+3),('Clipper',+12);&query=SELECT+name,+tons+FROM+ship+WHERE+tons+%3E+:min+ORDER+BY+tons+DESC&p.min:number=5";
const hashParent = (target: string) =>
  `${process.env['QUERYDOCK_EMBED_PARENT']}/?path=${encodeURIComponent(target)}`;
const shot = (name: string) =>
  process.env['QUERYDOCK_EMBED_SHOTS']
    ? `${process.env['QUERYDOCK_EMBED_SHOTS']}/${name}`
    : test.info().outputPath(name);

for (const theme of ['light', 'dark'] as const)
  test(`hash embed: cross-site ${theme} frame reads only its fragment and runs only on request`, async ({
    page,
    context,
    baseURL,
  }) => {
    if (!baseURL) throw new Error('Missing owned edge origin');
    await page.emulateMedia({ colorScheme: theme });
    const requests: { url: string; method: string }[] = [];
    context.on('request', (r) =>
      requests.push({ url: r.url(), method: r.method() }),
    );
    let workers = 0;
    page.on('worker', () => workers++);
    await page.goto(hashParent(HASH_EMBED));
    expect(new URL(page.url()).origin).not.toBe(baseURL);
    const frame = page.frameLocator('iframe');
    await expect(frame.getByRole('heading', { level: 1 })).toHaveText(
      'Ships & <b>tonnage</b>',
    );
    await expect(frame.locator('b, img')).toHaveCount(0);
    await expect(frame.locator('pre.query')).toHaveText(
      'SELECT name, tons FROM ship WHERE tons > :min ORDER BY tons DESC',
    );
    await expect(
      frame.getByText('Nothing runs until you press Run.'),
    ).toBeVisible();
    await expect(
      frame.getByRole('link', { name: 'Open in QueryDock' }),
    ).toHaveAttribute(
      'href',
      'https://querydock.run' + HASH_EMBED.replace('/embed', '/'),
    );
    await expect(
      frame.getByRole('button', { name: /save|sign|share|fork|delete/i }),
    ).toHaveCount(0);
    const child = page.frames().find((f) => f.url().includes('/sql/embed'));
    if (!child) throw new Error('Missing hash embed frame');
    expect(
      await child.evaluate(() =>
        document.documentElement.classList.contains('ion-palette-dark'),
      ),
    ).toBe(theme === 'dark');
    expect(workers).toBe(0);
    await page.screenshot({
      path: shot(`hash-embed-${theme}-before-run.png`),
      fullPage: true,
    });
    const min = frame.locator('.parameters input[type=text]');
    await expect(min).toHaveValue('5');
    await min.fill('2');
    await frame.getByRole('button', { name: 'Run', exact: true }).click();
    await expect(frame.locator('tbody tr')).toHaveCount(3, { timeout: 65000 });
    await expect(frame.locator('tbody tr').first()).toContainText('Clipper');
    await expect(frame.locator('tbody')).toContainText('Brig');
    expect(workers).toBe(1);
    await page.screenshot({
      path: shot(`hash-embed-${theme}-after-run.png`),
      fullPage: true,
    });
    expect(
      await child.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth,
      ),
    ).toBe(true);
    expect(
      await child.evaluate(
        () => (window as unknown as { __embedStores: string[] }).__embedStores,
      ),
    ).toEqual([]);
    const parentOrigin = new URL(process.env['QUERYDOCK_EMBED_PARENT'] ?? '')
      .origin;
    expect(
      requests.filter(
        (r) =>
          r.method !== 'GET' ||
          /\/api\/|identitytoolkit|securetoken|auth\.sneat|apis\.google|googletagmanager|google-analytics/.test(
            r.url,
          ) ||
          (!r.url.startsWith(baseURL + '/') &&
            !r.url.startsWith(parentOrigin + '/')),
      ),
    ).toEqual([]);
    expect(
      requests.some((r) =>
        /Aurora|INSERT|tonnage|engine=/.test(r.url.replace(/\?path=.*/, '')),
      ),
    ).toBe(false);
    // A writer edits the iframe source: the frame re-reads it and runs nothing.
    await page.evaluate(() => {
      const iframe = document.querySelector('iframe') as HTMLIFrameElement;
      iframe.src = iframe.src.replace(
        /query=[^&]*/,
        'query=SELECT+count(*)+AS+ships+FROM+ship',
      );
    });
    await expect(frame.locator('pre.query')).toHaveText(
      'SELECT count(*) AS ships FROM ship',
    );
    await expect(frame.locator('tbody')).toHaveCount(0);
    expect(workers).toBe(1);
  });

test('hash embed: malformed, unsupported and oversized fragments are explained and never run', async ({
  page,
}) => {
  let workers = 0;
  page.on('worker', () => workers++);
  for (const [target, expected] of [
    ['/sql/embed', /no example in its link/],
    ['/sql/embed#engine=mysql&query=SELECT+1', /Unsupported engine "mysql"/],
    [
      '/sql/embed#engine=sqlite&query=1&query=2',
      /"query" appears more than once/,
    ],
    [
      '/sql/embed#engine=postgres&v=9&query=1',
      /Unsupported PostgreSQL version "9"/,
    ],
    [
      '/sql/embed#engine=sqlite&query=:x&p.x:number=many',
      /p\.x:number needs a number/,
    ],
  ] as const) {
    await page.goto(hashParent(target));
    const frame = page.frameLocator('iframe');
    await expect(frame.getByRole('alert')).toContainText(expected);
    await expect(
      frame.getByRole('button', { name: 'Run', exact: true }),
    ).toHaveCount(0);
  }
  await page.evaluate(() => {
    const iframe = document.querySelector('iframe') as HTMLIFrameElement;
    iframe.src = new URL(
      '/sql/embed#engine=sqlite&query=' + 'x'.repeat(140 * 1024),
      iframe.src,
    ).href;
  });
  await expect(page.frameLocator('iframe').getByRole('alert')).toContainText(
    '128 KiB limit',
  );
  expect(workers).toBe(0);
});

test('hash embed: the edge frames exactly /sql/embed, noindex, and denies everything else', async ({
  baseURL,
  request,
}) => {
  for (const target of ['/sql/embed', '/sql/embed/']) {
    const response = await request.get(baseURL + target);
    expect(response.status()).toBe(200);
    expect(response.headers()['x-frame-options']).toBeUndefined();
    expect(response.headers()['content-security-policy']).toContain(
      'frame-ancestors *',
    );
    expect(response.headers()['content-security-policy']).not.toMatch(
      /auth.sneat|apis.google|googletagmanager/,
    );
    expect(response.headers()['x-robots-tag']).toBe('noindex');
  }
  for (const target of ['/sql/embed/x', '/sql/', '/sql/embeds']) {
    const response = await request.get(baseURL + target);
    expect(response.headers()['x-frame-options'], target).toBe('DENY');
  }
});

test('hash embed: Open in QueryDock target imports the same fragment as a new local draft without running', async ({
  page,
}) => {
  let workers = 0;
  page.on('worker', () => workers++);
  await page.goto('/sql/');
  await expect(page.locator('.title-field input')).toBeVisible();
  await page.locator('.title-field input').fill('Keep my existing draft');
  await expect(page.locator('.save-footer')).toContainText(/saved/i);
  const options = page
    .locator('.workspace-controls ion-select')
    .first()
    .locator('ion-select-option');
  const count = await options.count();
  await page.goto(HASH_EMBED.replace('/sql/embed', '/sql/'));
  await expect(page.locator('.title-field input')).toHaveValue(
    'Ships & <b>tonnage</b>',
  );
  await expect(
    page.getByText(
      'Query opened locally. Nothing has run; your other drafts are preserved.',
      { exact: true },
    ),
  ).toBeVisible();
  await expect(options).toHaveCount(count + 1);
  await expect(
    options.filter({ hasText: 'Keep my existing draft' }),
  ).toHaveCount(1);
  expect(new URL(page.url()).hash).not.toContain('engine=');
  expect(workers).toBe(0);
});
