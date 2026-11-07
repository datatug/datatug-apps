import { expect, test } from '@playwright/test';
import { attachGraphCandidates } from './artifacts';

test('DataTug actual query editor: SQLite and TugQL text/YAML share the receiver without execution', async ({
  page,
  context,
}) => {
  await attachGraphCandidates(context, true);
  const base =
    'https://datatug.app/project/github.com/datatug/datatug-demo-project/demo-project-1/-/query';
  await page.goto(
    `${base}?${new URLSearchParams({ q: 'SELECT ArtistId FROM Artist WHERE ArtistId >= :minimum', queryType: 'sql', connection: 'chinook-sqlite', run: '0' })}`,
  );
  await page
    .locator('ion-segment-button[value=sql]')
    .filter({ visible: true })
    .click();
  const editor = page
    .getByTestId('query-body-text')
    .locator('.cm-content')
    .filter({ visible: true });
  await expect(editor).toBeVisible();
  const source =
    "SELECT ArtistId FROM Artist WHERE ArtistId >= :minimum AND Name != 'graph-private-datatug'";
  await editor.fill(source);
  const panel = page.getByTestId('query-graph-panel').filter({ visible: true });
  await panel.getByRole('button', { name: 'Graph', exact: true }).click();
  await expect(
    page
      .frameLocator('iframe[title="Query relationship graph"]')
      .locator('.db-list'),
  ).toContainText('Artist');
  await expect(
    page
      .frameLocator('iframe[title="Query relationship graph"]')
      .locator('.db-canvas canvas')
      .first(),
  ).toBeVisible();
  const opened = context.waitForEvent('page');
  await panel
    .getByRole('button', { name: 'Open in CodeGrapher', exact: true })
    .click();
  const popup = await opened;
  await expect(popup.locator('.db-list')).toContainText('Artist');
  await expect(popup.locator('.db-canvas canvas').first()).toBeVisible();
  await editor.fill(source + ' AND ArtistId < 10');
  await expect(panel).toContainText('query or source context changed');
  await expect(popup.locator('.db-canvas')).toHaveCount(0);
  await expect(editor).toHaveText(source + ' AND ArtistId < 10');
  const observed = await page.evaluate(
    () =>
      (
        window as unknown as {
          __queryGraphObservation: {
            engineRequests: number;
            graphTexts: string[];
          };
        }
      ).__queryGraphObservation,
  );
  expect(observed.engineRequests).toBe(0);
  expect(observed.graphTexts.join('\n')).not.toMatch(
    /graph-private-datatug|minimum|SELECT/,
  );
  await popup.close();

  for (const fixture of [
    {
      path: '/chinook-invoice-author?id=chinook-invoice-author&editor=text&env=local',
      tab: 'tugql',
    },
    {
      path: '/customers%2Fcustomer-invoices?id=customers%2Fcustomer-invoices&editor=text&env=local',
      tab: 'tugql-yaml',
    },
  ]) {
    await page.goto(base + fixture.path);
    await page
      .locator(`ion-segment-button[value="${fixture.tab}"]`)
      .filter({ visible: true })
      .click();
    const currentPanel = page
      .getByTestId('query-graph-panel')
      .filter({ visible: true });
    await currentPanel
      .getByRole('button', { name: 'Graph', exact: true })
      .click();
    const frame = page.frameLocator('iframe[title="Query relationship graph"]');
    await expect(frame.locator('.db-list')).toContainText('Invoice');
    await expect(frame.locator('.db-canvas canvas').first()).toBeVisible();
    const requests = await page.evaluate(
      () =>
        (
          window as unknown as {
            __queryGraphObservation: { engineRequests: number };
          }
        ).__queryGraphObservation.engineRequests,
    );
    expect(requests).toBe(0);
  }
});
