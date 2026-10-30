import { waitForAngularRoot } from './helpers/app-readiness';
import { expect, test } from './helpers/demodb-guard';

test('home composition introduces DataTug, the public demo, and two other entry points', async ({
  page,
}) => {
  await page.goto('/');
  await waitForAngularRoot(page);

  const hero = page.getByTestId('home-hero');
  await expect(hero).toBeVisible();
  await expect(
    hero.getByRole('heading', { name: 'Ask better questions of your data.' }),
  ).toBeVisible();
  await expect(hero.locator('img.hero-visual')).toBeVisible();
  await expect(hero.locator('img.hero-visual')).toHaveAttribute(
    'alt',
    /ship named DATA/,
  );
  await expect(hero.locator('ion-item[color="light"]')).toHaveCount(0);
  await expect(hero.locator('ion-list')).toHaveCount(0);

  // The My projects rows keep their ion-list (only the header moved out), so
  // the card-scoped rule must still strip Ionic's md 8px list padding.
  const rowsList = page.locator('sneat-datatug-my-projects ion-list').first();
  const rowsPaddingTop = await rowsList.evaluate(
    (list) => getComputedStyle(list).paddingTop,
  );
  expect(rowsPaddingTop).toBe('0px');

  const demo = page.locator('[data-demo-slot="GitHub"]');
  await expect(demo.locator('.demo-visual')).toHaveAttribute('alt', '');
  await expect(demo).toContainText('Browse the project');
  await expect(demo).toContainText('three saved Chinook SQL examples');
  await expect(
    demo.getByRole('button', { name: 'Open public demo' }),
  ).toBeVisible();
  await expect(page.locator('[data-demo-slot="Cloud"]')).toHaveCount(0);

  const stores = page.locator('sneat-datatug-my-stores');
  await expect(stores).toContainText('Fastest setup');
  await expect(stores).toContainText('version history and branches');
  await expect(stores).toContainText('offline use where supported');

  const block = page.getByTestId('platform-block');
  await expect(
    block.getByRole('heading', { name: 'Other ways to use DataTug' }),
  ).toBeVisible();
  await expect(block.locator('.part')).toHaveCount(2);
  await expect(block.locator('ion-card ion-card')).toHaveCount(0);
  await expect(
    block.locator('ion-card > ion-item-divider[color="light"]'),
  ).toHaveCount(2);
  await expect(
    block.getByRole('heading', { name: 'AI Agents', exact: true }),
  ).toBeVisible();
  const incident = page.getByTestId('home-incident');
  await expect(incident.locator('img')).toHaveAttribute(
    'src',
    'assets/home/demo-detective-pencil.webp',
  );
  const terminalBounds = await block
    .locator('[data-part="terminal"]')
    .boundingBox();
  const agentBounds = await block.locator('[data-part="agent"]').boundingBox();
  const incidentBounds = await incident.boundingBox();
  expect(terminalBounds).toBeTruthy();
  expect(agentBounds).toBeTruthy();
  expect(incidentBounds).toBeTruthy();
  if (!incidentBounds || !terminalBounds || !agentBounds) throw new Error('Expected visible home cards');
  expect(Math.abs(incidentBounds.x - terminalBounds.x)).toBeLessThanOrEqual(
    1,
  );
  expect(
    Math.abs(
      incidentBounds.x +
        incidentBounds.width -
        agentBounds.x -
        agentBounds.width,
    ),
  ).toBeLessThanOrEqual(1);

  await expect(block.locator('[data-part="terminal"]')).toContainText('TugQL');
  await expect(block.locator('[data-part="terminal"]')).toContainText(
    'datatug CLI',
  );
  await expect(block.locator('[data-part="agent"]')).toContainText(
    'CLI skills',
  );
  await expect(block.locator('[data-part="agent"]')).toContainText(
    'Claude Code',
  );
  await expect(
    block.locator('[data-part="agent"] [data-status="available"]'),
  ).toHaveCount(1);
  await expect(
    block.locator('[data-part="agent"] [data-status="planned"]'),
  ).toHaveCount(2);
});

test('the home sections keep the landing, other ways, and project cards in order', async ({
  page,
}) => {
  await page.goto('/');
  await waitForAngularRoot(page);
  const content = page.locator('sneat-datatug-home ion-content');
  const hero = content.getByTestId('home-hero');
  const platform = content.getByTestId('platform-block');
  const detective = content.getByRole('heading', {
    name: 'Record an Incident in a private project',
  });
  const projects = content.locator('.home-cards-grid');
  for (const section of [hero, projects, platform, detective]) {
    await expect(section).toBeVisible();
  }
  const order = await content.evaluate((element) => {
    const hero = element.querySelector('[data-testid="home-hero"]');
    const platform = element.querySelector('sneat-datatug-platform-block');
    const detective = element
      .querySelector(':scope > ion-card sneat-datatug-detective-demo-starter')
      ?.closest('ion-card');
    const projects = element.querySelector('.home-cards-grid');
    const precedes = (
      before: Element | null | undefined,
      after: Element | null | undefined,
    ) =>
      !!before &&
      !!after &&
      !!(
        before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING
      );
    return {
      heroBeforeProjects: precedes(hero, projects),
      projectsBeforePlatform: precedes(projects, platform),
      platformBeforeDetective: precedes(platform, detective),
    };
  });
  expect(order).toEqual({
    heroBeforeProjects: true,
    projectsBeforePlatform: true,
    platformBeforeDetective: true,
  });
});

for (const width of [360, 390, 768, 1280]) {
  test(`home composition does not overflow horizontally at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await waitForAngularRoot(page);
    await expect(page.getByTestId('home-hero')).toBeVisible();
    const overflow = await page.evaluate(() => {
      const scroller = document
        .querySelector('sneat-datatug-home ion-content')
        ?.shadowRoot?.querySelector('[part="scroll"]');
      const parts = Array.from(
        document.querySelectorAll('[data-testid="platform-block"] .part'),
      );
      return {
        page: document.documentElement.scrollWidth - window.innerWidth,
        scroller: scroller ? scroller.scrollWidth - scroller.clientWidth : -1,
        parts: parts.map((part) => {
          const rect = part.getBoundingClientRect();
          return Math.max(
            part.scrollWidth - part.clientWidth,
            rect.right - window.innerWidth,
            -rect.left,
          );
        }),
      };
    });
    expect(overflow.page).toBeLessThanOrEqual(0);
    expect(overflow.scroller).not.toBe(-1);
    expect(overflow.scroller).toBeLessThanOrEqual(0);
    expect(overflow.parts).toHaveLength(2);
    for (const amount of overflow.parts) expect(amount).toBeLessThanOrEqual(0);
  });
}

test('the home footer credits DALgo next to the build info, as a keyboard-focusable link', async ({
  page,
}) => {
  await page.goto('/');
  await waitForAngularRoot(page);
  const credit = page.getByTestId('powered-by-dalgo');
  await expect(credit).toBeVisible();
  await expect(credit).toHaveText(/Powered by DALgo/);
  await expect(credit).toHaveAttribute('href', 'https://dalgo.io');
  await expect(credit).toHaveAttribute('target', '_blank');
  await expect(credit).toHaveAttribute('rel', 'noopener');
  await expect(credit).toHaveAttribute(
    'aria-label',
    'Powered by DALgo, the database abstraction layer for Go',
  );
  await expect(page.locator('sneat-app-version')).toBeVisible();
  await credit.focus();
  await expect(credit).toBeFocused();
});

test('the incidentius profile shows no DALgo credit', async ({ page }) => {
  await page.goto('/?profile=incidentius');
  await waitForAngularRoot(page);
  await expect(page).toHaveURL('/incidents');
  await expect(page.locator('sneat-app-version')).toBeVisible();
  await expect(page.getByTestId('powered-by-dalgo')).toHaveCount(0);
});

for (const mode of ['md', 'ios']) {
  for (const width of [390, 1280]) {
    test(`home card edges align in ${mode} mode at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/?ionic:mode=${mode}`);
      await waitForAngularRoot(page);
      const hero = page.getByTestId('home-hero');
      await expect(hero).toBeVisible();
      await page
        .locator('sneat-datatug-home ion-card')
        .evaluateAll((cards, mode) => {
          for (const card of cards) {
            card.classList.remove('md', 'ios');
            card.classList.add(mode);
          }
        }, mode);
      const cards = [
        hero,
        page.locator('[data-part="terminal"]'),
        page.locator('[data-part="agent"]'),
        page.getByTestId('home-incident'),
      ];
      const bounds = await Promise.all(cards.map((card) => card.boundingBox()));
      const [heroBounds, terminal, agent, incident] = bounds;
      expect(bounds.every(Boolean)).toBe(true);
      if (!incident || !heroBounds || !terminal || !agent) throw new Error('Expected visible home cards');
      expect(Math.abs(incident.x - heroBounds.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(terminal.x - incident.x)).toBeLessThanOrEqual(1);
      expect(
        Math.abs(agent.x + agent.width - incident.x - incident.width),
      ).toBeLessThanOrEqual(1);
    });
  }
}
