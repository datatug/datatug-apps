import { readFile } from 'node:fs/promises';
import { expect, test, type Route } from '@playwright/test';
import { attachGraphCandidates } from './artifacts';

test('QueryDock mobile: actual inline/popup renderer, retained edits, offline recovery and unattended lease expiry', async ({
  page,
  context,
}) => {
  const candidates = await attachGraphCandidates(context);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('https://querydock.run/ru/sql/sqlite/run/');
  const editor = page.getByRole('textbox', { name: 'Запрос', exact: true });
  await expect(editor).toBeVisible();
  const sql =
    "SELECT a.id FROM alpha a JOIN beta b ON a.id = b.id WHERE a.id >= :unbound AND a.note != 'graph-private-canary'";
  await editor.fill(sql);
  const panel = page.getByTestId('query-graph-panel');
  let held = false,
    heldURL = '',
    heldID: number | undefined,
    release!: () => void,
    finishHeld!: () => void;
  const heldFinished = new Promise<void>((resolve) => {
    finishHeld = resolve;
  });
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const holdWorker = async (route: Route) => {
    try {
      if (held) throw new Error('More than one held graph worker request');
      heldURL = route.request().url();
      held = true;
      await gate;
      const dead = await page.evaluate(
        ({ url, id }) => {
          const records = (
            window as unknown as {
              __queryGraphObservation: {
                workers: { id: number; url: string; terminated: boolean }[];
              };
            }
          ).__queryGraphObservation.workers.filter(
            (worker) => worker.url === url,
          );
          return (
            records.length === 1 &&
            records[0]?.id === id &&
            records[0]?.terminated === true
          );
        },
        { url: heldURL, id: heldID },
      );
      if (!dead)
        throw new Error('Exact held native graph worker was not terminated');
      try {
        await route.abort('aborted');
      } catch {
        /* This exact native-terminated worker may already have aborted its request. */
      }
    } finally {
      finishHeld();
    }
  };
  const workerPath = '**/_querydock/worker-*.js';
  await page.route(workerPath, holdWorker);
  try {
    await panel.getByRole('button', { name: 'Граф', exact: true }).click();
    await expect.poll(() => held).toBe(true);
    const owners = await page.evaluate(
      (url) =>
        (
          window as unknown as {
            __queryGraphObservation: {
              workers: { id: number; url: string; terminated: boolean }[];
            };
          }
        ).__queryGraphObservation.workers.filter(
          (worker) => worker.url === url,
        ),
      heldURL,
    );
    const [owner] = owners;
    if (owners.length !== 1 || !owner || owner.terminated)
      throw new Error(
        'Exactly one live native worker must own the held request',
      );
    heldID = owner.id;
    await panel
      .getByRole('button', { name: 'Отменить анализ графа', exact: true })
      .click();
    await expect(panel).toContainText('Анализ отменён');
    expect(
      await page.evaluate(
        () =>
          (
            window as unknown as {
              __queryGraphObservation: { terminatedWorkers: number };
            }
          ).__queryGraphObservation.terminatedWorkers,
      ),
    ).toBeGreaterThan(0);
    await expect(editor).toHaveText(sql);
    await expect(panel.locator('iframe')).toHaveCount(0);
  } finally {
    release();
    await heldFinished;
    await page.unroute(workerPath, holdWorker);
  }
  await panel.getByRole('button', { name: 'Граф', exact: true }).focus();
  await page.keyboard.press('Enter');
  const inline = page.frameLocator('iframe[title="Граф связей запроса"]');
  await expect(inline.locator('.db-list')).toContainText('alpha');
  await expect(inline.locator('.db-list')).toContainText('beta');
  await expect(inline.locator('.db-canvas canvas').first()).toBeVisible();
  await expect(inline.locator('lib-query-graph')).toHaveAttribute('lang', 'ru');
  await expect(inline.locator('lib-query-graph')).toHaveAttribute(
    'data-theme',
    'dark',
  );
  await inline.locator('.db-list button').first().click();
  await expect(inline.locator('.db-details')).toContainText('alpha');
  const popupPromise = context.waitForEvent('page');
  await panel
    .getByRole('button', { name: 'Открыть в CodeGrapher', exact: true })
    .click();
  const popup = await popupPromise;
  await expect(popup.locator('.db-list')).toContainText('alpha');
  await expect(popup.locator('.db-canvas canvas').first()).toBeVisible();
  expect(popup.url()).not.toContain('graph-private-canary');
  const downloadPromise = page.waitForEvent('download');
  await panel
    .getByRole('button', { name: 'Скачать граф', exact: true })
    .click();
  const download = await downloadPromise,
    file = await download.path();
  if (!file) throw new Error('Graph snapshot download was unavailable.');
  const text = await readFile(file, 'utf8');
  expect(text).not.toMatch(/graph-private-canary|unbound|SELECT/);
  expect(JSON.parse(text)).not.toHaveProperty('source');
  expect(JSON.parse(text)).not.toHaveProperty('parameters');
  await popup.locator('input[type=file]').setInputFiles(file);
  await expect(popup.locator('.db-canvas canvas').first()).toBeVisible();
  await expect(panel).toContainText('Отдельное окно отключилось');
  await editor.fill(sql + ' AND a.id < 10');
  await expect(panel).toContainText('Запрос или контекст источника изменился');
  await expect(page.locator('iframe[title="Граф связей запроса"]')).toHaveCount(
    0,
  );
  await expect(popup.locator('.db-list')).toContainText('alpha');
  const cold = await context.newPage();
  await cold.goto('https://codegrapher.dev/query-graph/open');
  await cold.locator('input[type=file]').setInputFiles(file);
  await expect(cold.locator('.db-canvas canvas').first()).toBeVisible();
  expect(new URL(cold.url()).hash).toBe('');
  await cold.close();

  candidates.breakEmbed(true);
  await panel
    .getByRole('button', { name: 'Повторить анализ', exact: true })
    .click();
  await expect(panel).toContainText('Не удалось открыть встроенный граф', {
    timeout: 35_000,
  });
  expect(candidates.brokenHits()).toBeGreaterThan(0);
  candidates.breakEmbed(false);
  await panel
    .getByRole('button', { name: 'Повторить анализ', exact: true })
    .click();
  await expect(
    page
      .frameLocator('iframe[title="Граф связей запроса"]')
      .locator('.db-canvas canvas')
      .first(),
  ).toBeVisible();
  const leasePromise = context.waitForEvent('page');
  await panel
    .getByRole('button', { name: 'Открыть в CodeGrapher', exact: true })
    .click();
  const leased = await leasePromise;
  await expect(leased.locator('.db-canvas canvas').first()).toBeVisible();
  await expect(editor).toHaveText(sql + ' AND a.id < 10');
  const observed = await page.evaluate(
    () =>
      (
        window as unknown as {
          __queryGraphObservation: {
            engineRequests: number;
            graphTexts: string[];
            dropLifecycle: boolean;
          };
        }
      ).__queryGraphObservation,
  );
  expect(observed.engineRequests).toBe(0);
  expect(observed.graphTexts.length).toBeGreaterThan(0);
  expect(observed.graphTexts.join('\n')).not.toMatch(
    /graph-private-canary|unbound|SELECT/,
  );
  // Fault injection proves lease expiry when the producer's final revoke is
  // lost. No click/reload in the receiver is allowed to cause its clearing.
  await page.evaluate(() => {
    (
      window as unknown as {
        __queryGraphObservation: { dropLifecycle: boolean };
      }
    ).__queryGraphObservation.dropLifecycle = true;
  });
  await page.close();
  await expect(leased.locator('.db-canvas')).toHaveCount(0, {
    timeout: 16_000,
  });
  await expect(leased.getByRole('alert')).toBeVisible();
  await popup.close();
  await leased.close();
});
