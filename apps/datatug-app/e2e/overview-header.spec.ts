import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from './helpers/demodb-guard';
import { demoProjectPin } from './helpers/github-pins';

const overview =
  '/project/github.com/datatug/datatug-demo-project/demo-project-1/-/overview';
const longTitle =
  'International research collaboration project with a deliberately long readable project title';

// md is Android's look; ios lays the title out differently (absolutely, across the toolbar, by default).
for (const mode of ['md', 'ios'] as const)
  for (const width of [390, 1280]) {
    for (const controlledTitle of [false, true]) {
      test(`overview header ${mode} ${width}px ${controlledTitle ? 'controlled long-title provider fixture' : 'real public demo'}`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 844 });
        if (controlledTitle) {
          const summary = JSON.parse(
            readFileSync(
              join(demoProjectPin().dir, 'demo-project-1/datatug-project.json'),
              'utf8',
            ),
          );
          await page.route(
            (url) =>
              url.hostname === 'raw.githubusercontent.com' &&
              url.pathname.endsWith('/demo-project-1/datatug-project.json'),
            (route) =>
              route.fulfill({
                status: 200,
                contentType: 'application/json',
                headers: { 'access-control-allow-origin': '*' },
                body: JSON.stringify({ ...summary, title: longTitle }),
              }),
          );
        }
        await page.goto(`${overview}?ionic:mode=${mode}`);
        await expect(page.locator('html')).toHaveClass(
          new RegExp(`\\b${mode}\\b`),
        );
        const title = page.locator('h1.project-title');
        await expect(title).toHaveText(
          controlledTitle ? longTitle : /DataTug Demo Project/i,
          { timeout: 20_000 },
        );
        const toolbar = title.locator('xpath=ancestor::ion-toolbar');
        const fork = toolbar.getByRole('button', {
          name: 'Fork project',
          exact: true,
        });
        await expect(fork).toBeVisible();
        const geometry = await title.evaluate((node) => {
          // The toolbar, not ion-header: on narrow screens the header also holds the Quick Search row.
          const headerElement = node.closest('ion-toolbar');
          if (!headerElement) throw new Error('Expected the project toolbar.');
          const title = node.getBoundingClientRect(),
            header = headerElement.getBoundingClientRect();
          return {
            titleWidth: title.width,
            titleHeight: title.height,
            headerHeight: header.height,
            viewport: innerWidth,
            right: title.right,
            left: title.left,
            startButtons: headerElement
              .querySelector('ion-buttons[slot="start"]')
              ?.getBoundingClientRect().right,
            endButtons: headerElement
              .querySelector('ion-buttons[slot="end"]')
              ?.getBoundingClientRect().left,
          };
        });
        expect(geometry.titleWidth).toBeGreaterThanOrEqual(80);
        expect(geometry.titleHeight).toBeLessThanOrEqual(36);
        expect(geometry.headerHeight).toBeLessThanOrEqual(96);
        expect(geometry.left).toBeGreaterThanOrEqual(0);
        expect(geometry.right).toBeLessThanOrEqual(width);
        // The title sits between the toolbar's buttons, never under them.
        expect(geometry.left).toBeGreaterThanOrEqual(
          geometry.startButtons ?? 0,
        );
        expect(geometry.right).toBeLessThanOrEqual(
          geometry.endButtons ?? width,
        );
        if (controlledTitle)
          await expect(title).toHaveAttribute('title', longTitle);
        const forkBox = await fork.boundingBox();
        expect(forkBox?.width).toBeGreaterThanOrEqual(44);
        expect(forkBox?.height).toBeGreaterThanOrEqual(44);
        await expect(
          toolbar.getByRole('button', { name: /sign in/i }),
        ).toBeVisible();
        const menu = toolbar
          .locator('ion-menu-button')
          .filter({ visible: true });
        if (width === 390) await expect(menu.first()).toBeVisible();
        await page.reload();
        await expect(title).toHaveText(
          controlledTitle ? longTitle : /DataTug Demo Project/i,
          { timeout: 20_000 },
        );
        await expect(fork).toBeVisible();
      });
    }
  }
