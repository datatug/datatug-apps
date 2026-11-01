import { test, expect, type Page, type Locator } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
const evidence = process.env['QUERYDOCK_HOMEPAGE_EVIDENCE'];
test('homepage: ten public EN/RU documents expose styled initial HTML without JavaScript', async ({
  browser,
  baseURL,
}, testInfo) => {
  if (!baseURL) throw new Error('Owned candidate origin required');
  const context = await browser.newContext({
    javaScriptEnabled: false,
    viewport: { width: 1280, height: 900 },
    colorScheme: 'light',
  });
  const writes: string[] = [];
  await context.route('**/*', (route) => {
    const request = route.request();
    if (request.method() !== 'GET') {
      writes.push(request.url());
      return route.abort();
    }
    return new URL(request.url()).origin === baseURL &&
      ['document', 'stylesheet', 'image'].includes(request.resourceType())
      ? route.continue()
      : route.abort();
  });
  try {
    const page = await context.newPage();
    for (const locale of ['en', 'ru']) {
      for (const suffix of [
        '',
        'examples/',
        'sql/postgres/run/',
        'sql/sqlite/run/',
        'sql/duckdb/run/',
      ]) {
        const path = locale === 'en' && !suffix ? '/' : `/${locale}/${suffix}`;
        const response = await page.goto(path, {
          waitUntil: 'domcontentloaded',
        });
        expect(response?.status()).toBe(200);
        await expect(page.locator('html')).toHaveAttribute('lang', locale);
        await expect(page.locator('h1')).toHaveCount(1);
        await expect(page.locator('main').first()).toBeVisible();
        await expect(page.locator('main').first()).toContainText(
          locale === 'en' ? /without sign-up|no account/i : /без регистрации/i,
        );
        await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
          'href',
          'https://querydock.run' + path,
        );
        await expect(page.locator('meta[name="description"]')).toHaveAttribute(
          'content',
          locale === 'en'
            ? /Sign in to save online/i
            : /Для онлайн-сохранения нужен вход/i,
        );
        await expect(page.locator('link[rel="alternate"]')).toHaveCount(3);
        expect((await response?.text())?.length).toBeLessThan(2 * 1024 * 1024);
        if (path === '/') {
          const preboot = page.getByTestId('preboot-home');
          await expect(preboot).toHaveCSS(
            'background-color',
            'rgb(249, 248, 243)',
          );
          await expect(preboot).toHaveCSS('color', 'rgb(24, 59, 70)');
          await page.screenshot({ path: testInfo.outputPath('root-nojs.png') });
        }
      }
    }
    expect(writes).toEqual([]);
  } finally {
    await context.close();
  }
});
async function shot(page: Page, name: string) {
  if (!evidence) return;
  await mkdir(evidence, { recursive: true });
  await page.screenshot({ path: `${evidence}/${name}.png`, fullPage: true });
}
async function ready(page: Page, path = '/') {
  await page.goto(path);
  await expect(
    page.getByRole('button', { name: /^Run|^Выполнить/ }),
  ).toBeEnabled();
  await expect(page.locator('.cm-content')).toHaveCount(3);
}
const firstPaintCases: {
  width: number;
  scenario: string;
  system: 'light' | 'dark';
  stored?: 'light' | 'dark';
  dark: boolean;
  selected: 'System' | 'Light' | 'Dark';
}[] = [
  ...[1280, 800, 390].map((width) => ({
    width,
    scenario: '',
    system: 'light' as const,
    dark: false,
    selected: 'System' as const,
  })),
  {
    width: 390,
    scenario: 'System dark',
    system: 'dark',
    dark: true,
    selected: 'System',
  },
  {
    width: 1280,
    scenario: 'stored Dark overrides System light',
    system: 'light',
    stored: 'dark',
    dark: true,
    selected: 'Dark',
  },
  {
    width: 800,
    scenario: 'stored Light overrides System dark',
    system: 'dark',
    stored: 'light',
    dark: false,
    selected: 'Light',
  },
];
for (const {
  width,
  scenario,
  system,
  stored,
  dark,
  selected,
} of firstPaintCases)
  test(`homepage: root and English alias reserve styled first-paint geometry at ${width}px before scripts complete${scenario ? ` (${scenario})` : ''}`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme: system });
    if (stored) {
      await page.addInitScript((mode) => {
        localStorage.setItem('datatug.theme.v1', mode);
      }, stored);
    }
    const palette = dark
      ? {
          background: 'rgb(11, 17, 27)',
          text: 'rgb(230, 237, 245)',
          muted: 'rgb(189, 202, 220)',
          border: 'rgb(38, 51, 71)',
          sidebar: 'rgb(17, 30, 42)',
          card: 'rgb(15, 23, 36)',
          link: 'rgb(255, 154, 77)',
        }
      : {
          background: 'rgb(249, 248, 243)',
          text: 'rgb(24, 59, 70)',
          muted: 'rgb(82, 106, 107)',
          border: 'rgb(215, 223, 214)',
          sidebar: 'rgb(238, 241, 233)',
          card: 'rgb(255, 255, 255)',
          link: 'rgb(23, 104, 102)',
        };
    let releaseScripts!: () => void;
    let releaseStyles!: () => void;
    const scripts = new Promise<void>((resolve) => {
      releaseScripts = resolve;
    });
    const styles = new Promise<void>((resolve) => {
      releaseStyles = resolve;
    });
    await page.route('**/*.js', async (route) => {
      await scripts;
      await route.continue();
    });
    await page.route('**/*.css', async (route) => {
      await styles;
      await route.continue();
    });
    try {
      await page.setViewportSize({ width, height: 900 });
      const stylesheet = page.waitForResponse(
        (response) => response.request().resourceType() === 'stylesheet',
      );
      const response = await page.goto('/', { waitUntil: 'commit' });
      expect(response?.status()).toBe(200);
      // Normal render-blocking CSS is released before visible-paint assertions; Angular stays held.
      releaseStyles();
      const stylesheetResponse = await stylesheet;
      expect(stylesheetResponse.status()).toBe(200);
      await stylesheetResponse.finished();
      // Geometry and computed typography only: no editor contents or URL payloads.
      const geometry = (locator: Locator) =>
        locator.evaluate((element) => {
          const box = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return {
            box: { x: box.x, y: box.y, width: box.width, height: box.height },
            padding: [
              style.paddingTop,
              style.paddingRight,
              style.paddingBottom,
              style.paddingLeft,
            ],
            margin: [
              style.marginTop,
              style.marginRight,
              style.marginBottom,
              style.marginLeft,
            ],
            display: style.display,
            fontFamily: style.fontFamily,
            fontSize: style.fontSize,
            lineHeight: style.lineHeight,
          };
        });
      const preboot = page.getByTestId('preboot-home');
      await expect(
        preboot.getByRole('heading', {
          name: 'Give your query a place to dock.',
        }),
      ).toBeVisible();
      await expect(preboot).toHaveCSS('background-color', palette.background);
      await expect(preboot).toHaveCSS('color', palette.text);
      await expect(page.locator('html')).toHaveCSS(
        'color-scheme',
        dark ? 'dark' : 'light',
      );
      await expect(preboot.locator('.home-hero')).toHaveCSS(
        'font-family',
        'Arial, Helvetica, sans-serif',
      );
      await expect(preboot.locator('.home-hero')).toHaveCSS(
        'font-size',
        '14px',
      );
      await expect(preboot.locator('.home-hero')).toHaveCSS(
        'line-height',
        '21px',
      );
      await expect(
        preboot.locator('.home-hero > div > p:not(.eyebrow)'),
      ).toHaveCSS('color', palette.muted);
      await expect(preboot.locator('.preboot-sidebar')).toHaveCSS(
        'background-color',
        palette.sidebar,
      );
      await expect(preboot.locator('.preboot-sidebar')).toHaveCSS(
        'border-right-color',
        palette.border,
      );
      await expect(preboot.locator('.preboot-panel').first()).toHaveCSS(
        'background-color',
        palette.card,
      );
      await expect(preboot.locator('.preboot-panel').first()).toHaveCSS(
        'border-top-color',
        palette.border,
      );
      await expect(
        preboot.getByRole('link', { name: 'See examples', exact: true }),
      ).toHaveCSS('color', palette.link);
      await expect(preboot.locator('.hero-actions a').first()).toHaveCSS(
        'background-color',
        'rgb(232, 185, 67)',
      );
      await expect(preboot.locator('.hero-actions a').first()).toHaveCSS(
        'color',
        'rgb(35, 62, 63)',
      );
      const before = await preboot.locator('.home-hero').boundingBox();
      const beforeWorkspace = await preboot
        .locator('.preboot-workspace')
        .boundingBox();
      expect(before).not.toBeNull();
      expect(
        await preboot
          .locator('h1')
          .evaluate((element) =>
            parseFloat(getComputedStyle(element).fontSize),
          ),
      ).toBeGreaterThanOrEqual(25);
      await expect(
        preboot.getByRole('link', { name: 'See examples', exact: true }),
      ).toHaveAttribute('href', '/en/examples/');
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
        'href',
        'https://querydock.run/',
      );
      await expect(page.locator('link[hreflang="x-default"]')).toHaveAttribute(
        'href',
        'https://querydock.run/',
      );
      await expect(page.locator('link[rel="stylesheet"]')).toHaveCount(1);
      await expect(page.locator('link[rel="stylesheet"]')).not.toHaveAttribute(
        'media',
        'print',
      );
      const beforeGeometry = {
        hero: await geometry(preboot.locator('.home-hero')),
        workspace: await geometry(preboot.locator('.preboot-workspace')),
        shell: await geometry(preboot.locator('.workspace-shell')),
        header: await geometry(preboot.locator('.preboot-header')),
        theme: await geometry(preboot.locator('.preboot-theme')),
        heading: await geometry(preboot.locator('h1')),
        paragraph: await geometry(
          preboot.locator('.home-hero > div > p:not(.eyebrow)'),
        ),
        actions: await geometry(preboot.locator('.hero-actions')),
        disclaimer: await geometry(preboot.locator('.home-hero small')),
        workspaceHeading: await geometry(
          preboot.locator('.preboot-workspace > h2'),
        ),
      };
      await page.screenshot({
        path: info.outputPath('root-styled-before-angular.png'),
      });
      releaseScripts();
      await expect(page.locator('querydock-root')).toHaveAttribute(
        'ng-version',
        /^\d/,
      );
      await expect(preboot).toHaveCount(0);
      await expect(page.locator('ion-header')).toHaveClass(/hydrated/);
      await expect(
        page.getByRole('tab', { name: selected, exact: true }),
      ).toHaveAttribute('aria-selected', 'true');
      await expect(
        page
          .getByTestId('snippet-actions')
          .getByRole('button', { name: 'Clone', exact: true }),
      ).toBeEnabled();
      await expect(page.locator('.querydock-home')).toHaveCSS(
        'background-color',
        palette.background,
      );
      await expect(page.locator('.home-hero')).toHaveCSS('color', palette.text);
      await expect(page.locator('.home-hero')).toHaveCSS(
        'font-family',
        'Arial, Helvetica, sans-serif',
      );
      await expect(page.locator('.home-hero')).toHaveCSS('font-size', '14px');
      await expect(page.locator('.home-hero')).toHaveCSS('line-height', '21px');
      await expect(
        page.locator('.home-hero > div > p:not(.eyebrow)'),
      ).toHaveCSS('color', palette.muted);
      await expect(page.locator('.home-sidebar')).toHaveCSS(
        'background-color',
        palette.sidebar,
      );
      await expect(page.locator('.home-sidebar')).toHaveCSS(
        'border-right-color',
        palette.border,
      );
      await expect(page.locator('.querydock-home ion-card').first()).toHaveCSS(
        'background-color',
        palette.card,
      );
      await expect(page.locator('.querydock-home ion-card').first()).toHaveCSS(
        'border-top-color',
        palette.border,
      );
      await expect(page.locator('.home-engines a').first()).toHaveCSS(
        'color',
        palette.link,
      );
      await expect(page.locator('html')).toHaveCSS(
        'color-scheme',
        dark ? 'dark' : 'light',
      );
      const after = await page.locator('.home-hero').boundingBox();
      const afterWorkspace = await page
        .locator('.snippet-header')
        .boundingBox();
      if (!before || !after || !beforeWorkspace || !afterWorkspace)
        throw new Error('Home hero/workspace geometry is unavailable');
      await info.attach('first-paint-geometry', {
        contentType: 'application/json',
        body: JSON.stringify(
          {
            viewport: { width, height: 900 },
            theme: { system, stored: stored ?? null, dark, selected },
            measured: {
              before: { hero: before, workspace: beforeWorkspace },
              after: { hero: after, workspace: afterWorkspace },
            },
            before: beforeGeometry,
            after: {
              hero: await geometry(page.locator('.home-hero')),
              workspace: await geometry(page.locator('.snippet-header')),
              shell: await geometry(page.locator('.workspace-shell')),
              header: await geometry(page.locator('ion-header')),
              theme: await geometry(page.getByTestId('theme-switcher')),
              heading: await geometry(page.locator('.home-hero h1')),
              paragraph: await geometry(
                page.locator('.home-hero > div > p:not(.eyebrow)'),
              ),
              actions: await geometry(page.locator('.hero-actions')),
              disclaimer: await geometry(page.locator('.home-hero small')),
            },
          },
          null,
          2,
        ),
      });
      // The visible semantic shell reserves the real header/sidebar/hero, rather than a bare article.
      expect(Math.abs(after.x - before.x)).toBeLessThanOrEqual(2);
      expect(Math.abs(after.y - before.y)).toBeLessThanOrEqual(2);
      expect(Math.abs(after.width - before.width)).toBeLessThanOrEqual(2);
      expect(Math.abs(after.height - before.height)).toBeLessThanOrEqual(2);
      expect(
        Math.abs(after.y + after.height - (before.y + before.height)),
      ).toBeLessThanOrEqual(2);
      expect(
        Math.abs(afterWorkspace.x - beforeWorkspace.x),
      ).toBeLessThanOrEqual(2);
      expect(
        Math.abs(afterWorkspace.y - beforeWorkspace.y),
      ).toBeLessThanOrEqual(2);
      await page.goto('/en/');
      await expect(page.locator('querydock-root')).toHaveAttribute(
        'ng-version',
        /^\d/,
      );
      await expect(page).toHaveURL(/\/en\/$/);
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
        'href',
        'https://querydock.run/',
      );
    } finally {
      releaseStyles();
      releaseScripts();
    }
  });

test('homepage: both snippet action placements are accessible and keep the header and footer usable at desktop and phone widths', async ({
  page,
}) => {
  for (const locale of ['en', 'ru']) {
    for (const width of [1280, 1101, 1100, 800, 721, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await ready(page, locale === 'en' ? '/' : '/ru/');
      const header = page.locator('ion-header');
      const actionNames =
        locale === 'en'
          ? ['Clone', 'Open in DataTug']
          : ['Клонировать', 'Открыть в DataTug'];
      for (const name of actionNames)
        await expect(
          header.getByRole('button', { name, exact: true }),
        ).toHaveCount(0);
      const heading = await header.boundingBox();
      const theme = await page.locator('.workspace-appearance').boundingBox();
      const brand = await page.locator('.workspace-brand-group').boundingBox();
      const brandContent = await page.locator('.workspace-brand').boundingBox();
      const headerActions = await header
        .locator('.workspace-heading > ion-buttons ion-button')
        .all();
      if (!heading || !theme || !brand || !brandContent)
        throw new Error('Header geometry is unavailable');
      expect(
        Math.abs(theme.x + theme.width / 2 - (heading.x + heading.width / 2)),
      ).toBeLessThanOrEqual(2);
      expect(
        Math.abs(theme.y + theme.height / 2 - (heading.y + heading.height / 2)),
      ).toBeLessThanOrEqual(2);
      expect(
        Math.abs(brand.y + brand.height / 2 - (theme.y + theme.height / 2)),
      ).toBeLessThanOrEqual(2);
      type Bounds = { x: number; y: number; width: number; height: number };
      const overlaps = (a: Bounds, b: Bounds) =>
        a.x < b.x + b.width &&
        b.x < a.x + a.width &&
        a.y < b.y + b.height &&
        b.y < a.y + a.height;
      expect(overlaps(brand, theme)).toBe(false);
      expect(brandContent.x + brandContent.width).toBeLessThanOrEqual(theme.x);
      const actionBounds: Bounds[] = [];
      for (const action of headerActions) {
        const box = await action.boundingBox();
        if (!box) throw new Error('Header action geometry is unavailable');
        expect(
          Math.abs(box.y + box.height / 2 - (theme.y + theme.height / 2)),
        ).toBeLessThanOrEqual(2);
        expect(overlaps(box, theme)).toBe(false);
        expect(overlaps(brand, box)).toBe(false);
        actionBounds.push(box);
      }
      await expect(header.locator('.footer-focus')).toHaveCount(0);
      for (const group of [brand, theme, ...actionBounds]) {
        expect(group.x).toBeGreaterThanOrEqual(heading.x);
        expect(group.x + group.width).toBeLessThanOrEqual(
          heading.x + heading.width,
        );
      }
      const themeNames =
        locale === 'en'
          ? ['Light', 'Dark', 'System']
          : ['Светлая', 'Тёмная', 'Системная'];
      for (const name of themeNames)
        await expect(
          header.getByRole('tab', { name, exact: true }),
        ).toBeVisible();
      for (const control of [
        ...(await header.getByRole('button').all()),
        ...(await header.getByRole('tab').all()),
      ]) {
        const box = await control.boundingBox();
        if (!box) throw new Error('Header control has no bounds');
        expect(box.height).toBeGreaterThanOrEqual(44);
      }
      const snippet = await page.locator('.snippet-header').boundingBox();
      const engine = await page.getByTestId('snippet-engine').boundingBox();
      if (!snippet || !engine)
        throw new Error('Snippet title/engine geometry is unavailable');
      expect(engine.y).toBeGreaterThanOrEqual(snippet.y + snippet.height);
      for (const id of ['snippet-actions', 'footer-snippet-actions']) {
        const actions = page.getByTestId(id);
        for (const name of actionNames) {
          const action = actions.getByRole('button', { name, exact: true });
          await expect(action).toBeEnabled();
          const box = await action.boundingBox();
          if (!box) throw new Error('Snippet action has no bounds');
          expect(box.height).toBeGreaterThanOrEqual(44);
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width).toBeLessThanOrEqual(width);
        }
      }
      const footer = page.locator('ion-footer');
      const actions = await page
        .getByTestId('footer-snippet-actions')
        .boundingBox();
      const run = await footer
        .getByRole('button', {
          name: locale === 'en' ? 'Quick Run' : 'Быстро выполнить',
          exact: true,
        })
        .boundingBox();
      const hint = await footer.locator('.storage-summary').boundingBox();
      if (!actions || !run || !hint)
        throw new Error('Footer geometry is unavailable');
      expect(hint.width).toBeGreaterThanOrEqual(44);
      expect(hint.height).toBeGreaterThanOrEqual(44);
      const footerBounds = await footer.boundingBox();
      if (!footerBounds) throw new Error('Footer has no bounds');
      expect(footerBounds.height).toBeLessThanOrEqual(60);
      expect(
        Math.abs(
          hint.x + hint.width / 2 - (footerBounds.x + footerBounds.width / 2),
        ),
      ).toBeLessThanOrEqual(2);
      expect(actions.x + actions.width).toBeLessThanOrEqual(run.x);
      expect(hint.x).toBeGreaterThanOrEqual(actions.x + actions.width);
      expect(hint.x + hint.width).toBeLessThanOrEqual(run.x);
      expect(
        Math.abs(hint.y + hint.height / 2 - (run.y + run.height / 2)),
      ).toBeLessThanOrEqual(2);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth),
      ).toBeLessThanOrEqual(width);
    }
  }
});

test('homepage: local row deletion cancels safely, targets inactive drafts, replaces the last draft and survives reload without online writes', async ({
  page,
  context,
}) => {
  const writes: string[] = [];
  context.on('request', (request) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method()))
      writes.push(request.url());
  });
  await page.setViewportSize({ width: 1280, height: 900 });
  await ready(page);
  await page.locator('.title-field input').fill('Keep this draft');
  const original = await page
    .locator('[data-draft-id][aria-current="true"]')
    .getAttribute('data-draft-id');
  await page
    .getByTestId('footer-snippet-actions')
    .getByRole('button', { name: 'Clone', exact: true })
    .click();
  await page.locator('.title-field input').fill('Delete this copy');
  const active = await page
    .locator('[data-draft-id][aria-current="true"]')
    .getAttribute('data-draft-id');
  if (!original || !active)
    throw new Error('Local draft identities are unavailable');
  await page.locator(`[data-delete-draft-id="${original}"]`).click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm).toContainText('Online copies are unchanged');
  await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.locator('[data-draft-id]')).toHaveCount(2);
  await page.locator(`[data-delete-draft-id="${original}"]`).click();
  await confirm.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.locator(`[data-draft-id="${original}"]`)).toHaveCount(0);
  await expect(page.locator(`[data-draft-id="${active}"]`)).toHaveAttribute(
    'aria-current',
    'true',
  );
  await page.reload();
  await expect(page.locator('[data-draft-id]')).toHaveCount(1);
  await expect(page.locator('.title-field input')).toHaveValue(
    'Delete this copy',
  );
  await page.locator(`[data-delete-draft-id="${active}"]`).click();
  await confirm.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.locator(`[data-draft-id="${active}"]`)).toHaveCount(0);
  await expect(page.locator('[data-draft-id]')).toHaveCount(1);
  const replacement = await page
    .locator('[data-draft-id]')
    .getAttribute('data-draft-id');
  await expect(
    page.getByRole('textbox', { name: 'Query', exact: true }),
  ).toHaveText('');
  await expect(page.locator('ion-footer [role="status"]')).toContainText(
    'Local only',
  );
  await page.reload();
  await expect(page.locator('[data-draft-id]')).toHaveAttribute(
    'data-draft-id',
    replacement ?? '',
  );
  expect(writes).toEqual([]);
});
async function exported(page: Page) {
  const options = page.locator('.file-options');
  const opened =
    (await options.count()) && (await options.getAttribute('open')) === null;
  if (opened) await options.locator('summary').click();
  const pending = page.waitForEvent('download');
  await page
    .getByRole('button', { name: 'Download snippet JSON', exact: true })
    .click();
  const stream = await (await pending).createReadStream();
  if (!stream) throw new Error('Missing download');
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  if (opened) await options.locator('summary').click();
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
async function example(page: Page, id: string) {
  await page
    .locator('.home-hero')
    .getByRole('button', { name: 'See examples', exact: true })
    .click();
  if (id === 'harbour') await shot(page, 'examples-en');
  await page
    .locator(`[data-example="${id}"]`)
    .getByRole('button', { name: 'Open example', exact: true })
    .click();
  await expect(page.locator('.home-hero')).toBeVisible();
}
test('homepage: complete examples, independent Clone, history, privacy and real SQLite run', async ({
  page,
  context,
}) => {
  const requests: { url: string; method: string }[] = [];
  const errors: string[] = [];
  let workers = 0;
  page.on('worker', () => workers++);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  context.on('request', (r) =>
    requests.push({ url: r.url(), method: r.method() }),
  );
  await page.setViewportSize({ width: 1440, height: 1024 });
  await ready(page);
  await expect(page.locator('.results-card .state')).toHaveCSS(
    'color',
    'rgb(82, 106, 107)',
  );
  await expect(page.locator('.storage-summary')).toHaveCSS(
    'color',
    'rgb(244, 248, 241)',
  );
  await expect(page.locator('.home-hero small')).toHaveCSS(
    'color',
    'rgb(82, 106, 107)',
  );
  await shot(page, 'home-1440-ready');
  const count = await page.locator('[data-draft-id]').count();
  await page.locator('.title-field input').fill('Keep this original');
  await page
    .locator('.home-hero')
    .getByRole('button', { name: 'New query', exact: true })
    .click();
  await expect(page.locator('[data-draft-id]')).toHaveCount(count + 1);
  await expect(
    page.locator('[data-draft-id]').filter({ hasText: 'Keep this original' }),
  ).toHaveCount(1);
  await example(page, 'harbour');
  await expect(page.locator('[data-draft-id]')).toHaveCount(count + 2);
  const original = await exported(page);
  const sourceId = await page
    .locator('[data-draft-id][aria-current="true"]')
    .getAttribute('data-draft-id');
  expect(original.queries).toHaveLength(2);
  await page
    .getByTestId('snippet-actions')
    .getByRole('button', { name: 'Clone', exact: true })
    .click();
  await expect(page.locator('[data-draft-id]')).toHaveCount(count + 3);
  const clone = await exported(page);
  expect({ ...clone, title: original.title }).toEqual(original);
  const cloneId = await page
    .locator('[data-draft-id][aria-current="true"]')
    .getAttribute('data-draft-id');
  expect(cloneId).not.toBe(sourceId);
  await page.locator('.title-field input').fill('My independent cargo copy');
  await page.locator(`[data-draft-id="${sourceId}"]`).click();
  expect(await exported(page)).toEqual(original);
  await page.locator(`[data-draft-id="${cloneId}"]`).click();
  await expect(page.locator('.title-field input')).toHaveValue(
    'My independent cargo copy',
  );
  await page.locator('.title-field input').fill(clone.title);

  await expect(
    page.getByTestId('footer-snippet-actions').getByRole('button').first(),
  ).toHaveAttribute('aria-label', 'Focus');
  await page
    .locator('ion-footer')
    .getByRole('button', { name: 'Focus', exact: true })
    .click();
  await expect(page.locator('.home-hero')).toBeHidden();
  await shot(page, 'home-focus-desktop');
  await page
    .locator('ion-footer')
    .getByRole('button', { name: 'Overview', exact: true })
    .click();
  await expect(page.locator('.home-hero')).toBeVisible();
  expect(workers, 'local navigation and Clone do not construct an engine').toBe(
    0,
  );
  await page.getByRole('button', { name: /^Run/ }).click();
  await expect(page.locator('.result-summary')).toContainText('sqlite', {
    timeout: 65000,
  });
  await expect(page.locator('.message.error')).toHaveCount(0);
  for (const text of ['Bristol', '205', 'Portsmouth', '140'])
    await expect(page.locator('.grid-pane')).toContainText(text);
  // The dedicated Run card adds a row; results remain reachable below it.
  await page.locator('.grid-pane').scrollIntoViewIfNeeded();
  const lastRow = await page
    .locator('.grid-pane [role="gridcell"]')
    .filter({ hasText: 'Portsmouth' })
    .boundingBox();
  expect(lastRow, 'real second result row is rendered').not.toBeNull();
  if (lastRow === null)
    throw new Error('The second result row was not rendered');
  expect(
    lastRow.y + lastRow.height,
    'both result rows are above the desktop footer',
  ).toBeLessThan(970);
  await shot(page, 'home-1440-sqlite-results');
  await page.locator('.title-field input').fill('');
  await expect(page.getByRole('button', { name: /^Run/ })).toBeDisabled();
  await expect(page.locator('.title-field input')).toHaveValue('');
  await page.locator('.title-field input').fill(clone.title);
  await expect(page.getByRole('button', { name: /^Run/ })).toBeEnabled();
  const schemaEditor = page.getByRole('textbox', {
    name: 'Schema',
    exact: true,
  });
  await schemaEditor.fill('/*' + 'x'.repeat(512 * 1024) + '*/');
  await expect(page.getByRole('button', { name: /^Run/ })).toBeDisabled();
  await schemaEditor.fill(original.schemaSql);
  await expect(page.getByRole('button', { name: /^Run/ })).toBeEnabled();
  expect(errors).toEqual([]);
  await page.locator('.parameters-disclosure summary').click();
  await page.locator('.parameters ion-input input').fill('');
  await page
    .locator('.home-hero')
    .getByRole('button', { name: 'See examples', exact: true })
    .click();
  await expect(page).toHaveURL(/\/en\/examples\/$/);
  await page
    .locator('[data-example="monthly"]')
    .getByRole('button', { name: 'Open example', exact: true })
    .click();
  await expect(page.getByRole('alert')).toContainText(/not saved|Fix it/);
  await page.goBack();
  await expect(page.locator('.parameters ion-input input')).toHaveValue('');
  await expect(page.getByRole('button', { name: /^Run/ })).toBeDisabled();
  await page.locator('.parameters ion-input input').fill('0');
  await page.setViewportSize({ width: 1280, height: 720 });
  await shot(page, 'home-1280-workspace');
  await page.setViewportSize({ width: 390, height: 844 });
  const menu = page.getByRole('button', {
    name: 'Toggle sidebar',
    exact: true,
  });
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await menu.click();
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('.home-sidebar')).toBeVisible();
  await expect(
    page.getByTestId('footer-snippet-actions').getByRole('button').first(),
  ).toHaveAttribute('aria-label', 'Focus');
  await page
    .locator('ion-footer')
    .getByRole('button', { name: 'Focus', exact: true })
    .click();
  await expect(page.locator('.home-sidebar')).toBeHidden();
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await page
    .locator('ion-footer')
    .getByRole('button', { name: 'Overview', exact: true })
    .click();
  await shot(page, 'home-mobile-390');
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(
    requests.every(
      (r) =>
        r.method === 'GET' &&
        new URL(r.url).origin === new URL(page.url()).origin,
    ),
  ).toBe(true);
  await page.reload();
  await expect(page.locator('.title-field input')).toHaveValue(clone.title);
});
for (const id of ['monthly', 'quiet-ports', 'csv-cargo'])
  test(`homepage: ${id} executes complete native example`, async ({ page }) => {
    await ready(page);
    await example(page, id);
    await page.getByRole('button', { name: /^Run/ }).click();
    await expect(page.locator('.result-summary')).toBeVisible({
      timeout: 65000,
    });
    await expect(page.locator('.message.error')).toHaveCount(0);
    await expect(page.locator('.grid-pane')).toContainText(
      id === 'monthly' ? '200' : id === 'quiet-ports' ? 'Dover' : '205',
    );
  });
test('homepage: RU documents, examples refresh, exact engine entries and no autorun', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1024 });
  await ready(page, '/ru/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  await expect(page.locator('.home-hero')).toContainText('Смотреть примеры');
  await shot(page, 'home-ru-1440');
  await page
    .locator('.home-hero')
    .getByRole('button', { name: 'Смотреть примеры', exact: true })
    .click();
  await expect(page).toHaveURL(/\/ru\/examples\/$/);
  await shot(page, 'examples-ru');
  await page.reload();
  await expect(page.locator('[data-example]')).toHaveCount(4);
  await page
    .locator('[data-example="harbour"]')
    .getByRole('button', { name: 'Открыть пример', exact: true })
    .click();
  await expect(page).toHaveURL(/\/ru\/$/);
  await expect(page.locator('.result-summary')).toHaveCount(0);
  await expect(page.locator('ion-footer')).toContainText(
    'Сохранено только в этом браузере',
  );
  await page
    .locator('.sidebar-bottom')
    .getByRole('button', { name: 'EN', exact: true })
    .click();
  expect(new URL(page.url()).pathname).toBe('/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.goBack();
  await expect(page).toHaveURL(/\/ru\/$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  for (const engine of ['postgres', 'sqlite', 'duckdb']) {
    await ready(page, `/en/sql/${engine}/run/`);
    const data = await exported(page);
    expect(data.engine).toBe(engine);
    expect(data.schemaSql).toBe('');
    await expect(page.locator('.result-summary')).toHaveCount(0);
    await expect(page.locator('ion-footer')).toContainText(
      'Saved only in this browser',
    );
  }
  expect(await page.locator('[data-draft-id]').count()).toBeGreaterThanOrEqual(
    5,
  );
});

test('homepage: editor layouts preserve SQL, width and Focus order', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await ready(page);
  const schema = page.getByRole('textbox', { name: 'Schema', exact: true });
  const seed = page.getByRole('textbox', { name: 'Seed', exact: true });
  const query = page.getByRole('textbox', { name: 'Query', exact: true });
  await expect(schema).toBeVisible();
  const schemaSql = (await schema.innerText()) + '\n-- preserve schema';
  await schema.fill(schemaSql);
  await page.locator('#seed-editor-tab').click();
  const seedSql = (await seed.innerText()) + '\n-- preserve seed';
  await seed.fill(seedSql);
  const querySql = (await query.innerText()) + '\n-- preserve query';
  await query.fill(querySql);
  await query.press('ControlOrMeta+End');
  await query.press('Backspace');
  const editedQuerySql = querySql.slice(0, -1);
  const inputBox = await page.locator('.input-card').boundingBox();
  const queryBox = await page.locator('.query-card').boundingBox();
  const resultsBox = await page.locator('.results-card').boundingBox();
  const columnsBox = await page.locator('.editor-columns').boundingBox();
  if (!inputBox || !queryBox || !resultsBox || !columnsBox)
    throw new Error('Editor geometry unavailable');
  expect(Math.abs(inputBox.height - queryBox.height)).toBeLessThanOrEqual(2);
  expect(resultsBox.width).toBeGreaterThan(1440);
  expect(Math.abs(resultsBox.width - columnsBox.width)).toBeLessThanOrEqual(2);
  await page
    .getByRole('button', { name: 'Move Query into tabs', exact: true })
    .click();
  await expect(page.locator('.query-card')).toHaveCount(1);
  await expect(page.locator('.query-card ion-item-divider')).toBeHidden();
  await expect.poll(() => query.innerText()).toBe(editedQuerySql);
  const tabbedBox = await page.locator('.input-card').boundingBox();
  if (!tabbedBox) throw new Error('Tabbed editor geometry unavailable');
  expect(Math.abs(tabbedBox.width - columnsBox.width)).toBeLessThanOrEqual(2);
  await page.locator('#schema-editor-tab').click();
  await expect.poll(() => schema.innerText()).toBe(schemaSql);
  await page.locator('#seed-editor-tab').click();
  await expect.poll(() => seed.innerText()).toBe(seedSql);
  await page
    .getByRole('button', { name: 'Move Query to right column', exact: true })
    .click();
  await expect.poll(() => query.innerText()).toBe(editedQuerySql);
  await query.press('ControlOrMeta+z');
  await expect.poll(() => query.innerText()).toBe(querySql);
  await expect(page.locator('.query-card .query-card-footer')).toBeVisible();
  await page
    .locator('ion-footer')
    .getByRole('button', { name: 'Focus', exact: true })
    .click();
  const titleBox = await page.locator('.snippet-header').boundingBox();
  const engineBox = await page.locator('.workspace-controls').boundingBox();
  const focusedColumns = await page.locator('.editor-columns').boundingBox();
  if (!titleBox || !engineBox || !focusedColumns)
    throw new Error('Focused workspace geometry unavailable');
  expect(titleBox.y).toBeLessThan(engineBox.y);
  expect(engineBox.y).toBeLessThan(focusedColumns.y);
  await page
    .locator('.query-card-footer')
    .getByRole('button', { name: /^Run/ })
    .click();
  await expect(page.locator('.result-summary')).toContainText('2 rows', {
    timeout: 65_000,
  });
});

for (const pane of ['Schema', 'Seed']) {
  test(`homepage: tabbed ${pane} retains status and Cancel`, async ({
    page,
    context,
  }) => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let held = false;
    await context.route('**/*.wasm', async (route) => {
      if (!held) {
        held = true;
        await gate;
      }
      try {
        await route.continue();
      } catch {
        /* The cancelled worker owns this request. */
      }
    });
    try {
      await ready(page);
      await expect(
        page.getByRole('textbox', { name: 'Query', exact: true }),
      ).toBeVisible();
      await page
        .getByRole('button', { name: 'Move Query into tabs', exact: true })
        .click();
      await page.locator(`#${pane.toLowerCase()}-editor-tab`).click();
      await page
        .locator('ion-footer')
        .getByRole('button', { name: 'Quick Run', exact: true })
        .click();
      await expect.poll(() => held).toBe(true);
      const controls = page.locator('.input-card .query-card-footer');
      await expect(controls.locator('.engine-status')).toBeVisible();
      const cancel = controls.getByRole('button', {
        name: 'Cancel',
        exact: true,
      });
      await expect(cancel).toBeEnabled();
      await cancel.click();
      await expect(cancel).toBeDisabled();
      await expect(controls.locator('.engine-status')).toHaveCount(0);
      await expect(
        page.getByRole('tab', { name: pane, exact: true }),
      ).toHaveAttribute('aria-selected', 'true');
    } finally {
      release();
      await context.unrouteAll({ behavior: 'wait' });
    }
  });
}
