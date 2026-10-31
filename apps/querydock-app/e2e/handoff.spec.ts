import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { snapshotDigest } from '@datatug/querydock/snapshot-codec';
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
async function proxy(context: BrowserContext) {
  const target = process.env['DATATUG_HANDOFF_WORKER_ORIGIN'];
  if (!target)
    throw new Error('Run querydock-app:e2e-handoff for two owned Workers');
  const requests: {
    url: string;
    method: string;
    headers: Record<string, string>;
  }[] = [];
  context.on('request', (r) =>
    requests.push({ url: r.url(), method: r.method(), headers: r.headers() }),
  );
  // Preserve the real destination origin in Chromium. Only transport is routed
  // to the owned DataTug Worker; its document/bootstrap/runtime execute unchanged.
  await context.route('https://datatug.app/**', async (route) => {
    const url = new URL(route.request().url());
    const response = await route.fetch({
      url: target + url.pathname + url.search,
    });
    await route.fulfill({ response });
  });
  return requests;
}
async function openHarbour(page: Page) {
  await page.goto('/en/examples/');
  await expect(
    page.locator('[data-example="harbour"] ion-button'),
  ).toBeEnabled();
  await page.locator('[data-example="harbour"] ion-button').click();
  await expect(
    page.getByTestId('snippet-actions').getByRole('button', { name: 'Open in DataTug', exact: true }),
  ).toBeEnabled();
}
test('handoff: unsaved complete snapshot crosses origins privately, creates a fresh DataTug draft and runs only explicitly', async ({
  page,
  context,
}) => {
  const requests = await proxy(context);
  await openHarbour(page);
  const original = await exported(page);
  const popupPending = context.waitForEvent('page');
  await page
    .getByTestId('snippet-actions')
    .getByRole('button', { name: 'Open in DataTug', exact: true })
    .click();
  const popup = await popupPending;
  await popup.emulateMedia({ colorScheme: 'dark' });
  await expect(
    popup.getByRole('status').filter({ hasText: 'Ready to run ·' }),
  ).toBeVisible();
  const editors = popup.locator('sneat-datatug-sql .cm-editor');
  await expect(editors).toHaveCount(3);
  for (const editor of await editors.all()) {
    await expect(editor).toHaveCSS('background-color', 'rgb(17, 24, 39)');
    await expect(editor).toHaveCSS('color', 'rgb(249, 250, 251)');
  }
  await popup.getByTestId('theme-light').click();
  for (const editor of await editors.all()) {
    await expect(editor).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    await expect(editor).toHaveCSS('color', 'rgb(31, 41, 55)');
  }
  expect(await exported(popup)).toEqual(original);
  await expect(popup.locator('.result-summary')).toHaveCount(0);
  const received = requests.filter((r) =>
    r.url.startsWith('https://datatug.app/'),
  );
  expect(received.length).toBeGreaterThan(0);
  expect(
    received.every(
      (r) =>
        r.method === 'GET' && !new URL(r.url).search && !r.headers['referer'],
    ),
  ).toBe(true);
  expect(
    requests.some((r) =>
      /firebase|firestore|analytics|sentry|\/api\//.test(r.url),
    ),
  ).toBe(false);
  await popup.getByRole('button', { name: /^Run/ }).click();
  await expect(popup.locator('.result-summary')).toContainText('2 rows');
  await expect(popup.locator('.grid-pane')).toContainText('205');
  expect(await exported(page)).toEqual(original);
});
test('handoff: validated exact saved digest uses only pinned reference; edited source falls back to local fragment', async ({
  page,
  context,
}) => {
  const requests = await proxy(context);
  await openHarbour(page);
  const snapshot = await exported(page),
    digest = await snapshotDigest(snapshot),
    id = 'abcdefghijklmnop';
  await page.evaluate(
    async ({ digest, id }) => {
      const draft = await new Promise<{
        workspace: { activeFiddleId: string };
      }>((yes, no) => {
        const o = indexedDB.open('querydock-local-drafts');
        o.onerror = () => no(o.error);
        o.onsuccess = () => {
          const db = o.result,
            r = db
              .transaction('workspace')
              .objectStore('workspace')
              .get('current');
          r.onsuccess = () => {
            db.close();
            yes(r.result);
          };
        };
      });
      await new Promise<void>((yes, no) => {
        const o = indexedDB.open('querydock-publications');
        o.onerror = () => no(o.error);
        o.onsuccess = () => {
          const db = o.result,
            tx = db.transaction('metadata', 'readwrite');
          tx.objectStore('metadata').put(
            {
              receipts: {},
              attempts: [],
              deletions: [],
              source: {
                id,
                revision: 3,
                digest,
                canonicalUrl: `https://querydock.run/sql/${id}/3`,
              },
            },
            draft.workspace.activeFiddleId,
          );
          tx.oncomplete = () => {
            db.close();
            yes();
          };
          tx.onerror = () => no(tx.error);
        };
      });
    },
    { digest, id },
  );
  await page.route(`**/api/querydock/fiddles/${id}/revisions/3`, (route) =>
    route.fulfill({
      status: 200,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, revision: 3, digest, snapshot }),
    }),
  );
  await page.goto(`/sql/${id}/3`);
  await expect(page.locator('.title-field input')).toHaveValue(snapshot.title);
  await expect(
    page.getByTestId('snippet-actions').getByRole('button', { name: 'Open in DataTug', exact: true }),
  ).toBeEnabled();
  await context.route(
    `https://querydock.run/api/querydock/fiddles/${id}/revisions/3`,
    (route) =>
      route.fulfill({
        status: 404,
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Content-Type': 'application/json',
        },
        body: '{}',
      }),
  );
  const pending = context.waitForEvent('page');
  await page
    .getByTestId('snippet-actions')
    .getByRole('button', { name: 'Open in DataTug', exact: true })
    .click();
  const target = await pending;
  await expect(target).toHaveURL(
    `https://datatug.app/fiddle/querydock/${id}/3?sha256=${digest}`,
  );
  await expect(target.getByRole('alert')).toContainText(/not found|deleted/i);
  await page.locator('.title-field input').fill('Edited local cargo');
  const second = context.waitForEvent('page');
  await page
    .getByTestId('snippet-actions')
    .getByRole('button', { name: 'Open in DataTug', exact: true })
    .click();
  const local = await second;
  await expect(
    local.getByRole('status').filter({ hasText: 'Ready to run ·' }),
  ).toBeVisible();
  expect((await exported(local)).title).toBe('Edited local cargo');
  expect(
    requests
      .filter((r) => r.url.startsWith('https://querydock.run/api/'))
      .every(
        (r) =>
          !r.headers['referer'] &&
          !r.headers['authorization'] &&
          !r.headers['cookie'],
      ),
  ).toBe(true);
});
test('handoff: edits and local navigation fence pending compression before target navigation', async ({
  page,
  context,
}) => {
  await proxy(context);
  await page.addInitScript(() => {
    const Native = CompressionStream;
    Object.defineProperty(window, 'CompressionStream', {
      value: class extends Native {
        constructor(format: CompressionFormat) {
          super(format);
          const writer = this.writable.getWriter();
          writer.releaseLock();
          const original = this.readable;
          Object.defineProperty(this, 'readable', {
            value: original.pipeThrough(
              new TransformStream({
                async transform(chunk, controller) {
                  await new Promise((yes) => setTimeout(yes, 800));
                  controller.enqueue(chunk);
                },
              }),
            ),
          });
        }
      },
    });
  });
  await openHarbour(page);
  const opened = context.waitForEvent('page');
  await page
    .getByTestId('snippet-actions')
    .getByRole('button', { name: 'Open in DataTug', exact: true })
    .click();
  const popup = await opened;
  await page.locator('.title-field input').fill('Changed during compression');
  await expect.poll(() => popup.isClosed()).toBe(true);
  expect(
    context.pages().filter((p) => p.url().startsWith('https://datatug.app/')),
  ).toHaveLength(0);
  await expect(page.locator('.title-field input')).toHaveValue(
    'Changed during compression',
  );
  const next = context.waitForEvent('page');
  await page
    .getByTestId('snippet-actions')
    .getByRole('button', { name: 'Open in DataTug', exact: true })
    .click();
  const stale = await next;
  await page
    .locator('.home-hero')
    .getByRole('button', { name: 'See examples', exact: true })
    .click();
  await expect.poll(() => stale.isClosed()).toBe(true);
});

test('handoff: oversized complete snapshot downloads losslessly without upload and reimports in DataTug', async ({
  page,
  context,
}) => {
  const requests = await proxy(context);
  await openHarbour(page);
  const value = await exported(page);
  const { randomBytes } = await import('node:crypto');
  value.schemaSql =
    '/*' + randomBytes(180000).toString('base64') + '*/\n' + value.schemaSql;
  await page.locator('.import-export input[type=file]').setInputFiles({
    name: 'complete.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(value)),
  });
  await expect(page.locator('.title-field input')).toHaveValue(value.title);
  const opened = context.waitForEvent('page');
  await page
    .getByTestId('snippet-actions')
    .getByRole('button', { name: 'Open in DataTug', exact: true })
    .click();
  const reserved = await opened;
  await expect(
    page.getByRole('button', { name: 'Download complete JSON', exact: true }),
  ).toBeVisible();
  await expect.poll(() => reserved.isClosed()).toBe(true);
  expect(
    requests.some((r) => new URL(r.url).origin === 'https://datatug.app'),
  ).toBe(false);
  const pending = page.waitForEvent('download');
  await page
    .getByRole('button', { name: 'Download complete JSON', exact: true })
    .click();
  const path = await (await pending).path();
  if (!path) throw new Error('Missing recovery file');
  const { readFile } = await import('node:fs/promises');
  const bytes = await readFile(path);
  expect(bytes.length).toBeLessThanOrEqual(512 * 1024);
  expect(JSON.parse(bytes.toString('utf8'))).toEqual(value);
  const target = await context.newPage();
  await target.goto('https://datatug.app/fiddle/import');
  await target.getByLabel('Fiddle JSON file').setInputFiles({
    name: 'recovery.json',
    mimeType: 'application/json',
    buffer: bytes,
  });
  await expect(
    target.getByRole('status').filter({ hasText: 'Ready to run ·' }),
  ).toBeVisible();
  expect(await exported(target)).toEqual(value);
  await expect(target.locator('.result-summary')).toHaveCount(0);
});
