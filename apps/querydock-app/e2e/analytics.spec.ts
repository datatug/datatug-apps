/** Real production Worker/browser origin, GA protocol fixture only; no hosted GA acceptance claim. */
import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
const ID = 'G-0Y3KSYJCEF',
  KEY = 'querydock.analytics-consent.v1',
  PROD = 'https://querydock.run';
const TAG = `https://www.googletagmanager.com/gtag/js?id=${ID}`;
const sdkFixture = String.raw`(()=>{
 const disabled='ga-disable-G-0Y3KSYJCEF';
 const queue=window.dataLayer||[];
 window.__gaContractCommands=[];
 function consume(command){
  const args=Array.from(command);window.__gaContractCommands.push(args);
  if(args[0]==='event'&&args[1]==='page_view'&&!window[disabled]){
   const p=args[2];document.cookie='_ga=fixture; path=/; Secure; SameSite=Lax';
   fetch('https://www.google-analytics.com/g/collect',{method:'POST',credentials:'omit',referrerPolicy:'no-referrer',body:new URLSearchParams({en:'page_view',tid:p.send_to,dl:p.page_location,dt:p.page_title,dr:p.page_referrer})});
  }
 }
 queue.forEach(consume);const push=queue.push.bind(queue);queue.push=function(...entries){entries.forEach(consume);return push(...entries);};
 // Google's documented opt-out switch must already be true before later SDK handlers run.
 function automatic(){if(!window[disabled])fetch('https://www.google-analytics.com/g/collect',{method:'POST',body:'unexpected_automatic='+encodeURIComponent(location.href)});}
 addEventListener('hashchange',automatic);addEventListener('popstate',automatic);
})();`;
async function transport(
  context: BrowserContext,
  origin: string,
  realSdk = false,
) {
  const sdk: { url: string; sha256: string; bytes: number }[] = [];
  const google: {
    url: string;
    method: string;
    body: string | null;
    headers: Record<string, string>;
  }[] = [];
  const unexpected: string[] = [];
  context.on('request', (request) => {
    const url = new URL(request.url());
    if (
      url.origin === 'https://www.googletagmanager.com' ||
      url.origin === 'https://www.google-analytics.com' ||
      url.origin === 'https://region1.google-analytics.com'
    )
      google.push({
        url: request.url(),
        method: request.method(),
        body: request.postData(),
        headers: request.headers(),
      });
  });
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === PROD) {
      const response = await route.fetch({
        url: origin + url.pathname + url.search,
      });
      await route.fulfill({ response });
    } else if (url.origin === new URL(origin).origin) await route.continue();
    else if (
      url.href === TAG ||
      (realSdk &&
        url.origin === 'https://www.googletagmanager.com' &&
        url.pathname === '/gtag/destination' &&
        url.searchParams.get('id') === ID)
    ) {
      if (realSdk) {
        if (decodeURIComponent(url.href).includes('private_'))
          throw new Error('Private marker reached an SDK resource URL');
        const response = await route.fetch();
        expect(response.status(), 'actual Google SDK resource').toBe(200);
        const body = await response.body();
        sdk.push({
          url: url.href,
          sha256: createHash('sha256').update(body).digest('hex'),
          bytes: body.length,
        });
        await route.fulfill({ response, body });
      } else
        await route.fulfill({
          contentType: 'application/javascript',
          body: sdkFixture,
        });
    } else if (
      [
        'https://www.google-analytics.com',
        'https://region1.google-analytics.com',
      ].includes(url.origin) &&
      url.pathname === '/g/collect'
    )
      await route.fulfill({ status: 204, body: '' });
    else {
      unexpected.push(url.href);
      await route.abort('blockedbyclient');
    }
  });
  return { google, unexpected, sdk };
}
async function commands(page: Page) {
  return page.evaluate(
    () =>
      (window as unknown as { __gaContractCommands?: unknown[][] })
        .__gaContractCommands ?? [],
  );
}
async function started(page: Page) {
  await expect(page.locator('querydock-root')).toHaveAttribute(
    'ng-version',
    /^\d/,
  );
}
test('analytics: opt-in sends only safe manual pageviews and disables before private navigation', async ({
  page,
  context,
  baseURL,
}) => {
  if (!baseURL) throw new Error('Owned Worker origin required');
  const network = await transport(context, baseURL);
  const response = await page.goto(PROD + '/en/');
  await started(page);
  await expect(
    page.getByRole('button', { name: 'Accept analytics', exact: true }),
  ).toBeVisible();
  expect(response?.headers()['content-security-policy']).toContain(
    'https://www.googletagmanager.com',
  );
  expect(network.google).toEqual([]);
  await page.evaluate(() => {
    document.title = 'private_document_title_2947';
  });
  const actualUrl = page.url();
  await page
    .getByRole('button', { name: 'Accept analytics', exact: true })
    .click();
  await expect
    .poll(
      () => network.google.filter((r) => r.url.includes('/g/collect')).length,
    )
    .toBe(1);
  expect(page.url()).toBe(actualUrl);
  expect(await page.title()).toBe('private_document_title_2947');
  await page.locator('.title-field input').fill('private_workspace_name_2947');
  await page
    .getByRole('textbox', { name: 'Schema', exact: true })
    .fill('CREATE TABLE private_schema_2947 (value TEXT);');
  await page
    .getByRole('textbox', { name: 'Seed', exact: true })
    .fill("INSERT INTO private_schema_2947 VALUES ('private_seed_2947');");
  await page
    .getByRole('textbox', { name: 'Query', exact: true })
    .fill('SELECT :private_parameter_2947;');
  await page.locator('.query-options summary').click();
  await page
    .locator('.query-options ion-input input')
    .fill('private_query_name_2947');
  expect((await commands(page)).filter((c) => c[0] === 'event')).toHaveLength(
    1,
  );
  await page
    .locator('.home-hero')
    .getByRole('button', { name: 'See examples', exact: true })
    .click();
  await expect
    .poll(
      () => network.google.filter((r) => r.url.includes('/g/collect')).length,
    )
    .toBe(2);
  const configs = (await commands(page)).filter((c) => c[0] === 'config');
  for (const config of configs)
    expect(config[2]).toMatchObject({
      send_page_view: false,
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      page_referrer: PROD,
    });
  const views = network.google
    .filter((r) => r.url.includes('/g/collect'))
    .map((r) => Object.fromEntries(new URLSearchParams(r.body ?? '')));
  expect(views).toEqual([
    {
      en: 'page_view',
      tid: ID,
      dl: PROD + '/en/',
      dt: 'QueryDock website',
      dr: PROD,
    },
    {
      en: 'page_view',
      tid: ID,
      dl: PROD + '/en/examples/',
      dt: 'QueryDock examples',
      dr: PROD,
    },
  ]);
  const before = (await commands(page)).length;
  await page.evaluate(() => {
    history.pushState(null, '', '/en/#s=private_transfer_2947');
    dispatchEvent(new HashChangeEvent('hashchange'));
  });
  expect(
    await page.evaluate(
      () =>
        (window as unknown as Record<string, unknown>)[
          'ga-disable-G-0Y3KSYJCEF'
        ],
    ),
  ).toBe(true);
  expect(await commands(page)).toHaveLength(before);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => requestAnimationFrame(() => resolve())),
  );
  expect(
    network.google.filter((r) => r.url.includes('/g/collect')),
  ).toHaveLength(2);
  expect(JSON.stringify(network.google)).not.toContain('private_');
  expect(
    network.google.every(
      (r) =>
        !r.headers['referer'] &&
        !r.headers['authorization'] &&
        !r.headers['cookie'],
    ),
  ).toBe(true);
  expect(network.unexpected).toEqual([]);
});
test('analytics: RU reject persists without Google, core Run works, and settings allow opt-in then withdrawal', async ({
  page,
  context,
  baseURL,
}) => {
  if (!baseURL) throw new Error('Owned Worker origin required');
  const network = await transport(context, baseURL);
  await page.goto(PROD + '/ru/');
  await started(page);
  const reject = page.getByRole('button', {
    name: 'Отклонить аналитику',
    exact: true,
  });
  const consentButtons = page.locator('.website-consent ion-button');
  await expect(
    consentButtons.filter({ hasText: 'Разрешить аналитику' }),
  ).toHaveAttribute('fill', 'outline');
  await expect(
    consentButtons.filter({ hasText: 'Отклонить аналитику' }),
  ).toHaveAttribute('fill', 'outline');
  await reject.click();
  await page.reload();
  await started(page);
  await expect(
    page.getByRole('button', { name: 'Настройки аналитики', exact: true }),
  ).toBeVisible();
  expect(network.google).toEqual([]);
  await page.getByRole('button', { name: /^Выполнить/ }).click();
  await expect(page.locator('.result-summary')).toContainText('2', {
    timeout: 65000,
  });
  expect(network.google).toEqual([]);
  await page
    .getByRole('button', { name: 'Настройки аналитики', exact: true })
    .click();
  await page
    .getByRole('button', { name: 'Разрешить аналитику', exact: true })
    .click();
  await expect
    .poll(
      () => network.google.filter((r) => r.url.includes('/g/collect')).length,
    )
    .toBe(1);
  await page
    .getByRole('button', { name: 'Настройки аналитики', exact: true })
    .click();
  const before = (await commands(page)).length;
  await page
    .getByRole('button', { name: 'Отозвать согласие', exact: true })
    .click();
  expect(await commands(page)).toHaveLength(before);
  expect(
    await page.evaluate(
      () =>
        (window as unknown as Record<string, unknown>)[
          'ga-disable-G-0Y3KSYJCEF'
        ],
    ),
  ).toBe(true);
  expect(await page.evaluate(() => document.cookie)).not.toContain('_ga=');
  await expect(page.locator('.result-summary')).toContainText('2');
  expect(network.unexpected).toEqual([]);
});
test('analytics: stored grants cannot enable private, auth, engine, embed or nonproduction documents', async ({
  page,
  context,
  baseURL,
}) => {
  if (!baseURL) throw new Error('Owned Worker origin required');
  const network = await transport(context, baseURL);
  await context.addInitScript(
    ({ key }) => localStorage.setItem(key, 'granted'),
    { key: KEY },
  );
  for (const path of [
    '/sql/',
    '/sql/abcdefghijklmnop/3',
    '/en/sql/sqlite/run/',
    '/en/?auth_token=private_2947',
    '/en/#s=private_2947',
    '/sql/abcdefghijklmnop/3/embed',
  ]) {
    const response = await page.goto(PROD + path);
    await started(page);
    await expect(page.locator('.website-consent')).toHaveCount(0);
    await expect(
      page.getByRole('button', {
        name: /^(?:Analytics settings|Настройки аналитики)$/,
      }),
    ).toHaveCount(0);
    if (!path.includes('#'))
      expect(response?.headers()['content-security-policy']).not.toContain(
        'googletagmanager.com',
      );
  }
  await page.goto('/en/');
  await started(page);
  expect(network.google).toEqual([]);
  expect(network.unexpected).toEqual([]);
});

function collectedEvents(requests: { url: string; body: string | null }[]) {
  return requests
    .filter((request) => new URL(request.url).pathname === '/g/collect')
    .flatMap((request) => {
      const common = Object.fromEntries(new URL(request.url).searchParams);
      return request.body
        ? request.body.split('\n').map((line) => ({
            ...common,
            ...Object.fromEntries(new URLSearchParams(line)),
          }))
        : [common];
    });
}
test('analytics: actual Google SDK emits sanitized manual views; collection is intercepted, not provider acceptance', async ({
  page,
  context,
  baseURL,
}, info) => {
  test.skip(
    process.env['QUERYDOCK_REAL_GA_SDK'] !== '1',
    'Explicit external-SDK probe; ordinary CI uses the offline protocol fixture.',
  );
  if (!baseURL) throw new Error('Owned Worker origin required');
  const network = await transport(context, baseURL, true);
  await page.goto(PROD + '/en/');
  await started(page);
  await expect(
    page.getByRole('button', { name: 'Accept analytics', exact: true }),
  ).toBeVisible();
  expect(network.google).toEqual([]);
  await page.evaluate(() => {
    document.title = 'private_document_title_2947';
  });
  await page
    .getByRole('button', { name: 'Accept analytics', exact: true })
    .click();
  await expect
    .poll(
      () =>
        collectedEvents(network.google).filter(
          (event) => event['en'] === 'page_view',
        ).length,
      { timeout: 30000 },
    )
    .toBe(1);
  await page.locator('.title-field input').fill('private_workspace_2947');
  await page
    .getByRole('textbox', { name: 'Query', exact: true })
    .fill('SELECT :private_parameter_2947;');
  await page
    .locator('.home-hero')
    .getByRole('button', { name: 'See examples', exact: true })
    .click();
  await expect
    .poll(
      () =>
        collectedEvents(network.google).filter(
          (event) => event['en'] === 'page_view',
        ).length,
      { timeout: 30000 },
    )
    .toBe(2);
  const events = collectedEvents(network.google);
  expect(
    events
      .filter((event) => event['en'] === 'page_view')
      .map((event) => ({ location: event['dl'], title: event['dt'] })),
  ).toEqual([
    { location: PROD + '/en/', title: 'QueryDock website' },
    { location: PROD + '/en/examples/', title: 'QueryDock examples' },
  ]);
  for (const event of events) {
    if (event['dl'])
      expect([PROD + '/en/', PROD + '/en/examples/']).toContain(event['dl']);
    if (event['dr']) expect([PROD, PROD + '/']).toContain(event['dr']);
  }
  expect(JSON.stringify(events)).not.toContain('private_');
  expect(
    network.google.every(
      (request) =>
        !request.headers['referer'] && !request.headers['authorization'],
    ),
  ).toBe(true);
  const count = network.google.filter(
    (request) => new URL(request.url).pathname === '/g/collect',
  ).length;
  await page.evaluate(() => {
    history.pushState(null, '', '/en/#auth_token=private_token_2947');
    dispatchEvent(new HashChangeEvent('hashchange'));
    dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
  });
  expect(
    await page.evaluate(
      () =>
        (window as unknown as Record<string, unknown>)[
          'ga-disable-G-0Y3KSYJCEF'
        ],
    ),
  ).toBe(true);
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  expect(
    network.google.filter(
      (request) => new URL(request.url).pathname === '/g/collect',
    ),
  ).toHaveLength(count);
  expect(JSON.stringify(collectedEvents(network.google))).not.toContain(
    'private_',
  );
  expect(network.unexpected).toEqual([]);
  expect(network.sdk.length).toBeGreaterThan(0);
  const observation = {
    sdk: network.sdk,
    events: events.map((event) => ({
      event: event['en'],
      location: event['dl'],
      title: event['dt'],
      referrer: event['dr'],
    })),
    collection:
      'Every collection request intercepted before Google; SDK resource fetched/executed after explicit test opt-in. No provider delivery claim.',
  };
  await info.attach('actual-google-sdk-observation', {
    body: JSON.stringify(observation, null, 2),
    contentType: 'application/json',
  });
  const output = process.env['QUERYDOCK_ANALYTICS_EVIDENCE'];
  if (output) {
    await mkdir(output, { recursive: true });
    await writeFile(
      output + '/actual-google-sdk.json',
      JSON.stringify(observation, null, 2) + '\n',
    );
  }
});

for (const locale of ['en', 'ru'] as const) {
  for (const viewport of [
    { width: 1440, height: 1000 },
    { width: 1280, height: 800 },
    { width: 390, height: 844 },
  ]) {
    test(`analytics: ${locale} consent stays clickable above the footer at ${viewport.width}px`, async ({
      page,
      context,
      baseURL,
    }, info) => {
      if (!baseURL) throw new Error('Owned Worker origin required');
      await page.setViewportSize(viewport);
      const network = await transport(context, baseURL);
      await page.goto(`${PROD}/${locale}/`);
      await started(page);
      await expect(page.locator('.cm-content').first()).toBeVisible();
      const banner = page.locator('.website-consent');
      await expect(banner).toBeVisible();
      const bounds = await banner.boundingBox();
      if (!bounds) throw new Error('Consent banner has no visible bounds');
      expect(bounds.y).toBeGreaterThanOrEqual(0);
      expect(bounds.y + bounds.height).toBeLessThanOrEqual(viewport.height + 1);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(viewport.width);
      await page.screenshot({
        path: info.outputPath(`consent-${locale}-${viewport.width}.png`),
      });
      await page
        .getByRole('button', {
          name: locale === 'ru' ? 'Отклонить аналитику' : 'Reject analytics',
          exact: true,
        })
        .click();
      await expect(banner).toHaveCount(0);
      await expect(
        page.getByRole('button', {
          name: locale === 'ru' ? 'Настройки аналитики' : 'Analytics settings',
          exact: true,
        }),
      ).toBeVisible();
      expect(network.google).toEqual([]);
      expect(network.unexpected).toEqual([]);
    });
  }
}
