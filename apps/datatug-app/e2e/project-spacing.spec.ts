import { expect, test } from './helpers/demodb-guard';

const project = '/project/github.com/datatug/datatug-demo-project/demo-project-1';
const screens = [
  ['overview', ''],
  ['queries', '/-/queries'],
  ['boards', '/-/boards'],
  ['servers', '/-/servers'],
  ['cards', '/-/cards'],
  ['environments', '/-/environments'],
  ['board', '/-/board/northwind'],
  ['editor', '/-/query/reference%2Fchinook-customers-per-million?id=reference%2Fchinook-customers-per-million&editor=text&env=local'],
] as const;

for (const width of [390, 1440]) {
  test(`project content has consistent insets at ${width}px`, async ({page}, testInfo) => {
    test.setTimeout(120_000);
    await page.setViewportSize({width, height: 1000});
    for (const [name, path] of screens) {
      await page.goto(`${project}${path}`);
      const content = page.locator('ion-content:visible').last();
      await expect(content).toBeVisible({timeout: 25_000});
      const card = content.locator('ion-card:visible').first();
      await expect(card).toBeVisible({timeout: 25_000});
      await page.evaluate(async () => { await document.fonts.ready; });
      if (['boards', 'servers', 'cards', 'environments'].includes(name)) {
        const inset = await card.evaluate(element => {
          const parent = element.closest('ion-content');
          if (!parent) throw new Error('Card has no page content');
          const card = element.getBoundingClientRect(), content = parent.getBoundingClientRect();
          return {left: card.left - content.left, right: content.right - card.right};
        });
        expect(inset.left, `${name} left inset`).toBeGreaterThanOrEqual(8);
        expect(inset.left, `${name} doubled left inset`).toBeLessThanOrEqual(24);
        expect(inset.right, `${name} right inset`).toBeGreaterThanOrEqual(8);
        expect(inset.right, `${name} doubled right inset`).toBeLessThanOrEqual(24);
      }
      if (width === 390 && ['boards', 'queries', 'servers', 'cards', 'environments'].includes(name)) {
        const title = page.locator('ion-header:visible sneat-datatug-page-title strong').last();
        await expect(title).toBeVisible();
        const fits = await title.evaluate(element => {
          const title = element.closest('ion-title');
          if (!title) return false;
          const text = element.getBoundingClientRect(), bounds = title.getBoundingClientRect();
          return text.left >= bounds.left && text.right <= bounds.right;
        });
        expect(fits, `${name} mobile page name is not clipped`).toBe(true);
      }
      if (name === 'boards') {
        const chip = content.locator('.board-tags ion-chip').first();
        await expect(chip).toBeVisible();
        const inset = await chip.evaluate(element => {
          const card = element.closest('ion-card');
          if (!card) throw new Error('Tag cloud has no card');
          return element.getBoundingClientRect().left - card.getBoundingClientRect().left;
        });
        expect(inset).toBeGreaterThanOrEqual(12);
        expect(inset).toBeLessThanOrEqual(20);
      }
      if (name === 'overview') {
        await expect(page.getByRole('heading', {name: 'Source actions', exact: true})).toHaveCount(0);
        if (width === 1440) {
          await expect(page.getByText('Private DemoDB sandbox', {exact: true})).toBeVisible();
          const tops = await content.locator('.overview-notices ion-card').evaluateAll(cards =>
            cards.map(card => card.getBoundingClientRect().top));
          expect(tops.length).toBeGreaterThanOrEqual(2);
          expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1);
        }
      }
      if (name === 'environments') {
        const filter = content.getByPlaceholder('Filter environments');
        await filter.fill('no-such-environment');
        await expect(content.getByTestId('list-card-no-matches')).toBeVisible();
        await expect(content.getByTestId('environment-list-item')).toHaveCount(0);
        await filter.fill('');
        await expect(content.getByTestId('environment-list-item')).toHaveCount(5);
      }
      if (name === 'editor' && width === 390) {
        const title = page.locator('.query-mobile-title');
        await expect(title).toBeVisible();
        expect((await title.boundingBox())?.width).toBeGreaterThanOrEqual(80);
      }
      const image = await page.screenshot({path: `coverage/apps/datatug-app-e2e/spacing-${name}-${width}.png`});
      await testInfo.attach(`${name}-${width}`, {body: image, contentType: 'image/png'});
    }
  });
}
