import { test, expect } from '@playwright/test';

test('Safari: mobile Editors and Results retain mounted editor state and real results across navigation', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await page.goto('/sql/');
  const query = page.getByRole('textbox', { name: 'Query', exact: true });
  const navigation = page.locator('.mobile-workspace-navigation');
  await query.fill('SELECT 9 AS retained WHERE :minimum >= 0;');
  await query.evaluate((node) =>
    node.setAttribute('data-retained-editor', 'original'),
  );
  await page.getByRole('button', { name: 'Quick Run', exact: true }).click();
  await expect(page.locator('.result-summary')).toContainText('1 rows', {
    timeout: 65_000,
  });
  await expect(page.locator('.workbench')).not.toBeVisible();
  await expect(
    navigation.getByRole('tab', { name: 'Results', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  const cell = page.locator('.ag-cell[col-id=c0]').filter({ hasText: /^9$/ });
  await expect(cell).toBeInViewport();
  await navigation.locator('ion-segment-button[value=editors]').click();
  await expect(
    navigation.getByRole('tab', { name: 'Editors', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await expect(query).toHaveText('SELECT 9 AS retained WHERE :minimum >= 0;');
  await expect(query).toHaveAttribute('data-retained-editor', 'original');
  await expect(page.locator('.results-card')).not.toBeVisible();
  await navigation.locator('ion-segment-button[value=results]').click();
  await expect(
    navigation.getByRole('tab', { name: 'Results', exact: true }),
  ).toHaveAttribute('aria-selected', 'true');
  await expect(cell).toBeInViewport();
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator('.workbench')).toBeVisible();
  await expect(page.locator('.results-card')).toBeVisible();
  await expect(query).toHaveAttribute('data-retained-editor', 'original');
});

for (const route of ['/en/', '/sql/']) {
  for (const dark of [false, true]) {
    test(`Safari: editor palette matches its workspace on ${route} (${dark ? 'dark' : 'light'})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
      await page.goto(route);
      await expect(
        page.getByRole('textbox', { name: 'Query', exact: true }),
      ).toBeVisible();
      const editors = page.locator('sneat-datatug-sql .cm-editor');
      await expect(editors).toHaveCount(3);
      for (const editor of await editors.all()) {
        await expect(editor).toHaveCSS(
          'background-color',
          dark ? 'rgb(17, 24, 39)' : 'rgb(255, 255, 255)',
        );
        await expect(editor).toHaveCSS(
          'color',
          dark ? 'rgb(249, 250, 251)' : 'rgb(31, 41, 55)',
        );
        await expect(editor.locator('.cm-gutters')).toHaveCSS(
          'background-color',
          dark ? 'rgb(31, 41, 55)' : 'rgb(243, 244, 246)',
        );
        await expect(editor.locator('.sql-token-keyword').first()).toHaveCSS(
          'color',
          dark ? 'rgb(147, 197, 253)' : 'rgb(23, 79, 145)',
        );
      }
    });
  }
}

test('Safari: nested worker spawning stays denied while same-origin modules load', async ({
  page,
  context,
}) => {
  const childRequests: string[] = [];
  context.on('request', (request) => {
    if (new URL(request.url()).pathname.endsWith('/__browser_test__/child.mjs'))
      childRequests.push(request.url());
  });
  await page.goto('/en/');
  const control = await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const worker = new Worker('/_querydock/__browser_test__/control.mjs', {
          type: 'module',
        });
        worker.onerror = () => {
          worker.terminate();
          reject(new Error('Positive worker control failed'));
        };
        worker.onmessage = (event) => {
          worker.terminate();
          resolve(event.data);
        };
        worker.postMessage('start');
      }),
  );
  expect(control).toBe('child-ready');
  expect(childRequests).toHaveLength(1);
  const sealed = await page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const worker = new Worker('/_querydock/__browser_test__/sealed.mjs', {
          type: 'module',
        });
        worker.onerror = () => {
          worker.terminate();
          reject(new Error('Sealed worker failed'));
        };
        worker.onmessage = (event) => {
          worker.terminate();
          resolve(event.data);
        };
        worker.postMessage('start');
      }),
  );
  expect(sealed).toEqual({
    Worker: { blocked: true, immutable: true, assignable: false },
    SharedWorker: { blocked: true, immutable: true, assignable: false },
  });
  expect(childRequests).toHaveLength(1);
});

test('Safari: homepage prose and editor text are selectable', async ({
  page,
  isMobile,
}) => {
  await page.goto('/en/');
  const query = page.getByRole('textbox', { name: 'Query', exact: true });
  await expect(query).toBeVisible();
  const heading = page.locator('.home-hero h1');
  if (isMobile) await expect(heading).toHaveCSS('-webkit-user-select', 'text');
  else await expect(heading).not.toHaveCSS('user-select', 'none');
  await heading.scrollIntoViewIfNeeded();
  const box = await heading.boundingBox();
  if (!box) throw new Error('Missing visible heading');
  await page.mouse.move(box.x + 5, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 5, box.y + box.height / 2, {
    steps: 10,
  });
  await page.mouse.up();
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString().trim()))
    .not.toBe('');
  await query.click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+End');
  await expect
    .poll(() => page.evaluate(() => window.getSelection()?.toString().trim()))
    .not.toBe('');
  await expect(page.locator('.cm-gutters').first()).toHaveCSS(
    'user-select',
    'none',
  );
});

test('Safari: query-card footer exposes execution and compact page footer exposes details and quick Run', async ({
  page,
}) => {
  await page.goto('/en/');
  const run = page.locator('.query-card .query-card-footer');
  await expect(run.getByRole('button', { name: /^Run/ })).toBeEnabled();
  await expect(
    page.locator('ion-header').getByRole('button', { name: /^Run/ }),
  ).toHaveCount(0);
  const order = await page
    .locator('.query-card, .results-card')
    .evaluateAll((nodes) => nodes.map((node) => node.className));
  expect(order[0]).toContain('query-card');
  expect(order[1]).toContain('results-card');
  await expect(page.locator('.run-card')).toHaveCount(0);
  const footer = page.locator('.save-footer');
  expect(
    await footer.evaluate((node) =>
      parseFloat(getComputedStyle(node).paddingTop),
    ),
  ).toBeGreaterThanOrEqual(4);
  const box = await footer.boundingBox();
  expect(box?.height).toBeLessThanOrEqual(60);
  await expect(
    footer.getByRole('button', { name: 'Quick Run', exact: true }),
  ).toBeEnabled();
  await expect(
    footer.getByText(
      'Browser cleanup and private browsing may remove drafts.',
      { exact: false },
    ),
  ).not.toBeVisible();
  await footer
    .getByRole('button', { name: 'Local only', exact: false })
    .click();
  await expect(
    footer.getByText(
      'Browser cleanup and private browsing may remove drafts.',
      { exact: false },
    ),
  ).toBeVisible();
  await footer
    .getByRole('button', { name: 'Close storage details', exact: true })
    .click();
  await expect(
    footer.getByText(
      'Browser cleanup and private browsing may remove drafts.',
      { exact: false },
    ),
  ).not.toBeVisible();
  await footer.getByRole('button', { name: 'Quick Run', exact: true }).click();
  await expect(page.locator('.result-summary')).toContainText('2 rows', {
    timeout: 65000,
  });
});

for (const engine of ['postgres', 'sqlite', 'duckdb'] as const) {
  test(`Safari: ${engine} packaged worker initializes and executes without blocked module imports`, async ({
    page,
  }) => {
    const failures: string[] = [];
    page.on('pageerror', (error) => failures.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') failures.push(message.text());
    });
    await page.goto(`/en/sql/${engine}/run/`);
    await expect(
      page.getByRole('textbox', { name: 'Query', exact: true }),
    ).toBeVisible();
    await page
      .getByRole('textbox', { name: 'Query', exact: true })
      .fill('SELECT 7 AS answer;');
    await page.getByRole('button', { name: /^Run/ }).click();
    await expect(page.locator('.result-summary')).toContainText('1 rows', {
      timeout: 65000,
    });
    await expect(
      page.locator('.ag-cell[col-id=c0]').filter({ hasText: /^7$/ }),
    ).toBeVisible();
    expect(failures).toEqual([]);
  });
}

for (const locale of ['en', 'ru'] as const) {
  test(`Safari: ${locale} examples header fits and the last example is reachable by scrolling`, async ({
    page,
    isMobile,
    baseURL,
  }) => {
    if (!isMobile) await page.setViewportSize({ width: 1280, height: 500 });
    // Exercise the real production-only analytics settings in the header,
    // with all QueryDock requests served by the owned local Worker.
    await page.route('https://querydock.run/**', async (route) => {
      const url = new URL(route.request().url());
      await route.fulfill({
        response: await route.fetch({
          url: baseURL + url.pathname + url.search,
        }),
      });
    });
    await page.addInitScript(() =>
      localStorage.setItem('querydock.analytics-consent.v1', 'denied'),
    );
    await page.goto(`https://querydock.run/${locale}/examples/`);
    const main = page.locator('.examples-page');
    await expect(main.locator('h1')).toHaveText(
      locale === 'en' ? 'SQL examples' : 'Примеры SQL',
    );
    const header = main.locator('header');
    await expect(
      header.getByRole('button', {
        name: locale === 'en' ? 'Analytics settings' : 'Настройки аналитики',
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      header.getByRole('link', { name: '← QueryDock' }),
    ).toBeVisible();
    for (const control of await header.locator('a, ion-button').all()) {
      await expect(control).toBeVisible();
      const box = await control.boundingBox();
      const viewport = page.viewportSize();
      if (!box || !viewport)
        throw new Error('Missing visible header control or viewport');
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width);
    }
    await expect(main).toHaveCSS('overflow-y', 'auto');
    if (!isMobile) {
      await page.mouse.move(100, 350);
      await page.mouse.wheel(0, 1000);
      await expect
        .poll(() => main.evaluate((node) => node.scrollTop))
        .toBeGreaterThan(0);
    }
    const last = main.locator('[data-example="csv-cargo"]');
    await last.scrollIntoViewIfNeeded();
    await expect
      .poll(() => main.evaluate((node) => node.scrollTop))
      .toBeGreaterThan(0);
    await expect(last.getByRole('button')).toBeInViewport();
    expect(
      await main.evaluate((node) => node.scrollWidth <= node.clientWidth),
    ).toBe(true);
  });
}

test('Safari: query tabs survive reload, numeric links and history without executing', async ({
  page,
}) => {
  let workers = 0;
  page.on('worker', () => workers++);
  await page.goto('/en/#keep=a%20b');
  const tabs = page.locator('.query-tabs');
  await expect(
    tabs.getByRole('button', { name: 'Vessels', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await tabs.getByRole('button', { name: 'Count', exact: true }).click();
  await expect(page).toHaveURL(/#keep=a%20b&q=count$/);
  await page.reload();
  await expect(
    tabs.getByRole('button', { name: 'Count', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => {
    location.hash = 'keep=a%20b&q=1';
  });
  await expect(
    tabs.getByRole('button', { name: 'Vessels', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.goBack();
  await expect(
    tabs.getByRole('button', { name: 'Count', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.goForward();
  await expect(
    tabs.getByRole('button', { name: 'Vessels', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(
    tabs.getByRole('button', { name: 'Vessels', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
  const selected = page.locator('[data-draft-id][aria-current="true"]');
  const originalId = await selected.getAttribute('data-draft-id');
  await page
    .getByTestId('snippet-actions')
    .getByRole('button', { name: 'Clone', exact: true })
    .click();
  await expect(selected).not.toHaveAttribute('data-draft-id', originalId ?? '');
  const cloneId = await selected.getAttribute('data-draft-id');
  await page.reload();
  await expect(selected).toHaveAttribute('data-draft-id', cloneId ?? '');
  expect(workers).toBe(0);
  await expect(page.locator('.result-summary')).toHaveCount(0);
});

for (const route of ['/en/', '/sql/'])
  test(`Safari: footer Run reveals completed result cells on ${route}`, async ({
    page,
    isMobile,
  }) => {
    if (!isMobile) await page.setViewportSize({ width: 1280, height: 600 });
    await page.goto(route);
    await expect(
      page.getByRole('textbox', { name: 'Query', exact: true }),
    ).toBeVisible();
    const results = page.locator('.results-card');
    await expect(results).not.toBeInViewport();
    await page.getByRole('button', { name: 'Quick Run', exact: true }).click();
    await expect(results.locator('ion-item-divider').first()).toBeInViewport();
    await expect(page.locator('.result-summary')).toContainText('2 rows', {
      timeout: 65000,
    });
    const cell = page
      .locator('.grid-pane .ag-cell')
      .filter({ hasText: /^Aurora$/ })
      .first();
    await expect(cell).toBeInViewport();
    await expect
      .poll(() =>
        cell.evaluate((node) => {
          const bounds = node.getBoundingClientRect();
          const content = node.closest('ion-content')?.getBoundingClientRect();
          const footer = document
            .querySelector('ion-footer')
            ?.getBoundingClientRect();
          return (
            !!content &&
            !!footer &&
            bounds.top >= content.top &&
            bounds.bottom <= footer.top
          );
        }),
      )
      .toBe(true);
  });

test('Safari: completed footer Run respects deliberate query focus', async ({
  page,
  context,
  isMobile,
}) => {
  if (!isMobile) await page.setViewportSize({ width: 1280, height: 600 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  let release!: () => void,
    requested!: () => void,
    held = false;
  const gate = new Promise<void>((yes) => {
    release = yes;
  });
  const seen = new Promise<void>((yes) => {
    requested = yes;
  });
  await context.route('**/*.wasm', async (route) => {
    if (!held) {
      held = true;
      requested();
      await gate;
    }
    await route.continue();
  });
  try {
    await page.goto('/sql/');
    const query = page.getByRole('textbox', { name: 'Query', exact: true });
    await expect(query).toBeVisible();
    await page.getByRole('button', { name: 'Quick Run', exact: true }).click();
    await seen;
    await expect(page.locator('.footer-run ion-spinner')).toBeVisible();
    if (isMobile) {
      const navigation = page.locator('.mobile-workspace-navigation');
      await navigation.locator('ion-segment-button[value=editors]').click();
      await expect(
        navigation.getByRole('tab', { name: 'Editors', exact: true }),
      ).toHaveAttribute('aria-selected', 'true');
    }
    await query.click();
    await expect(query).toBeFocused();
    release();
    await expect(page.locator('.result-summary')).toContainText('2 rows', {
      timeout: 65000,
    });
    const cell = page
      .locator('.grid-pane .ag-cell')
      .filter({ hasText: /^Aurora$/ })
      .first();
    if (isMobile) await expect(page.locator('.results-card')).not.toBeVisible();
    else await expect(cell).toBeVisible();
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    await expect(query).toBeInViewport();
    await expect(cell).not.toBeInViewport();
  } finally {
    release();
  }
});
