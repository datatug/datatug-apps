import { test, expect } from '@playwright/test';

for (const route of ['/', '/sql/']) {
  test(`Safari: native header keyboard selection keeps Dark focused and visible on ${route}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(route);
    const system = page.getByRole('tab', { name: 'System', exact: true });
    const dark = page.getByRole('tab', { name: 'Dark', exact: true });
    await expect(system).toHaveAttribute('aria-selected', 'true');
    for (
      let tabs = 0;
      tabs < 32 && !(await system.and(page.locator(':focus')).count());
      tabs++
    )
      await page.keyboard.press('Tab');
    await expect(system).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(dark).toBeFocused();
    await expect(system).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Enter');
    await expect(dark).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('html')).toHaveClass(/ion-palette-dark/);
    await expect(dark).toBeFocused();
    await expect(dark).toBeInViewport();
    const heading = await page.locator('.workspace-heading').boundingBox();
    const theme = await page.locator('.workspace-appearance').boundingBox();
    if (!heading || !theme)
      throw new Error('Visible header rectangles required');
    expect(
      Math.abs(theme.x + theme.width / 2 - (heading.x + heading.width / 2)),
    ).toBeLessThanOrEqual(2);
    await expect(page.locator('.result-summary')).toHaveCount(0);
  });
}

for (const route of ['/en/', '/sql/']) {
  test(`Safari: theme follows System and remembers explicit choice on ${route}`, async ({
    page,
  }, testInfo) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto(route);
    const root = page.locator('html');
    await expect(root).toHaveClass(/ion-palette-dark/);
    const query = page.getByRole('textbox', { name: 'Query', exact: true });
    await expect(query).toBeVisible();
    const sql = await query.textContent();
    await page.getByTestId('theme-light').click();
    await expect(root).not.toHaveClass(/ion-palette-dark/);
    await expect(page.locator('.cm-editor').first()).toHaveCSS(
      'background-color',
      'rgb(255, 255, 255)',
    );
    await page.emulateMedia({ colorScheme: 'light' });
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(root).not.toHaveClass(/ion-palette-dark/);
    await expect(query).toHaveText(sql ?? '');
    await page.reload();
    await expect(root).not.toHaveClass(/ion-palette-dark/);
    await page.getByTestId('theme-auto').click();
    await expect(root).toHaveClass(/ion-palette-dark/);
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(root).not.toHaveClass(/ion-palette-dark/);
    await page.getByTestId('theme-dark').click();
    await expect(root).toHaveClass(/ion-palette-dark/);
    await page.goto('/en/examples/');
    await expect(root).toHaveClass(/ion-palette-dark/);
    await expect(
      page.getByRole('tab', { name: 'Dark', exact: true }),
    ).toHaveAttribute('aria-selected', 'true');
    await page.goto('/sql/');
    const brand = await page.locator('.workspace-brand').boundingBox();
    const actions = await page.locator('.workspace-appearance').boundingBox();
    expect(brand).not.toBeNull();
    expect(actions).not.toBeNull();
    if (!brand || !actions)
      throw new Error('Workspace heading bounds are unavailable');
    expect(
      brand.y + brand.height <= actions.y || brand.x + brand.width <= actions.x,
    ).toBe(true);
    await page.getByRole('button', { name: 'Quick Run', exact: true }).click();
    await expect(page.locator('.result-summary')).toContainText('2 rows', {
      timeout: 65_000,
    });
    await expect(page.locator('.ag-root-wrapper')).toHaveCSS(
      'background-color',
      'rgb(15, 23, 36)',
    );
    await expect(
      page.getByRole('tab', { name: 'Dark', exact: true }),
    ).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('theme-dark')).toHaveCSS(
      'color',
      testInfo.project.name === 'webkit-mobile'
        ? 'rgb(32, 18, 7)'
        : 'rgb(255, 154, 77)',
    );
    await expect(page.locator('.workspace-appearance')).toHaveCSS(
      'background-color',
      'rgba(0, 0, 0, 0)',
    );
    await expect(page.getByTestId('theme-switcher')).toHaveCSS(
      'background-color',
      'rgba(0, 0, 0, 0)',
    );
    await page.screenshot({
      path: testInfo.outputPath('theme-dark.png'),
      animations: 'disabled',
    });
    await page.getByTestId('theme-light').click();
    await expect(page.locator('.ag-root-wrapper')).toHaveCSS(
      'background-color',
      'rgb(255, 255, 255)',
    );
    await expect(page.locator('.result-summary')).toContainText('2 rows');
    await expect(
      page.getByRole('tab', { name: 'Light', exact: true }),
    ).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('theme-light')).toHaveCSS(
      'color',
      testInfo.project.name === 'webkit-mobile'
        ? 'rgb(255, 255, 255)'
        : 'rgb(23, 104, 102)',
    );
    await expect(page.locator('.workspace-appearance')).toHaveCSS(
      'background-color',
      'rgba(0, 0, 0, 0)',
    );
    await expect(page.getByTestId('theme-switcher')).toHaveCSS(
      'background-color',
      'rgba(0, 0, 0, 0)',
    );
    await page.screenshot({
      path: testInfo.outputPath('theme-light.png'),
      animations: 'disabled',
    });
    await page.goto('/ru/examples/');
    await expect(
      page.getByRole('tab', { name: 'Светлая', exact: true }),
    ).toHaveAttribute('aria-selected', 'true');
  });
}

test('Safari: a blocked preference store still permits theme changes', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'datatug.theme.v1')
        throw new DOMException('blocked', 'SecurityError');
      return original.call(this, key, value);
    };
  });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/sql/');
  await page.getByTestId('theme-dark').click();
  await expect(page.locator('html')).toHaveClass(/ion-palette-dark/);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveClass(/ion-palette-dark/);
});
