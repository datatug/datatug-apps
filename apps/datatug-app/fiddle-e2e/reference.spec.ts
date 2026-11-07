import { test, expect, type Page, type Route } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { snapshotDigest } from '@datatug/querydock/snapshot-codec';
import { snapshot } from './fiddle-fixtures';
const id = 'published_abcdefghijklmnop',
  revision = 2;
const api = `https://querydock.run/api/querydock/fiddles/${id}/revisions/${revision}`;
const apiPattern = 'https://querydock.run/api/querydock/**';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Content-Type': 'application/json',
};
async function value(title = 'Pinned private_marker_6859') {
  const fiddle = { ...snapshot('sqlite'), title };
  const digest = await snapshotDigest(fiddle);
  return {
    fiddle,
    digest,
    url: `/fiddle/querydock/${id}/${revision}?sha256=${digest}`,
    body: { id, revision, digest, snapshot: fiddle },
  };
}
async function originalDraft(page: Page) {
  await page.goto('/fiddle/import');
  const original = { ...snapshot('sqlite'), title: 'Existing local draft' };
  await page.getByLabel('Fiddle JSON file').setInputFiles({
    name: 'existing.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(original)),
  });
  await expect(page.locator('ion-footer')).toContainText(
    'Saved only in this browser',
  );
  return original;
}
async function stored(page: Page) {
  return page.evaluate(
    async () =>
      new Promise<unknown>((resolve, reject) => {
        const open = indexedDB.open('datatug-local-fiddles');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const request = db
            .transaction('workspace', 'readonly')
            .objectStore('workspace')
            .get('current');
          request.onsuccess = () => {
            db.close();
            resolve(request.result);
          };
          request.onerror = () => {
            db.close();
            reject(request.error);
          };
        };
      }),
  );
}
async function exported(page: Page) {
  const pending = page.waitForEvent('download');
  await page
    .getByRole('button', { name: 'Download snippet JSON', exact: true })
    .click();
  const download = await pending,
    path = await download.path();
  if (!path) throw new Error('Missing snapshot download');
  return JSON.parse(await readFile(path, 'utf8'));
}
const fulfill = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, headers: cors, body: JSON.stringify(body) });
test('pinned public API fixture opens exact complete revision without credentials, preserves old drafts and runs real SQLite explicitly', async ({
  page,
  context,
}, info) => {
  const original = await originalDraft(page),
    example = await value();
  const workers: string[] = [],
    requests: string[] = [];
  let reads = 0;
  await context.addCookies([
    {
      name: 'private_auth_cookie',
      value: 'must_not_send',
      domain: 'querydock.run',
      path: '/',
    },
  ]);
  context.on('request', (request) => {
    requests.push(request.url());
    expect(request.postData()).toBeNull();
  });
  page.on('worker', (worker) => workers.push(worker.url()));
  await page.route(apiPattern, async (route) => {
    reads++;
    expect(route.request().url()).toBe(api);
    const headers = await route.request().allHeaders();
    expect(headers['authorization'] ?? '').toBe('');
    expect(headers['cookie'] ?? '').toBe('');
    expect(headers['referer'] ?? '').toBe('');
    await fulfill(route, example.body);
  });
  await page.goto(example.url + '#s=keep-until-task3');
  await expect(
    page.getByRole('status').filter({ hasText: 'Ready to run ·' }),
  ).toBeVisible();
  expect(await exported(page)).toEqual(example.fiddle);
  expect(workers).toEqual([]);
  expect(reads).toBe(1);
  await expect(page.locator('ion-footer')).toContainText(
    'Saved only in this browser',
  );
  expect(
    await page
      .locator('.workspace-controls ion-select')
      .first()
      .locator('ion-select-option')
      .allTextContents(),
  ).toEqual([original.title, example.fiddle.title]);
  await expect(
    page.getByRole('link', { name: 'Open pinned QueryDock source' }),
  ).toHaveAttribute('href', `https://querydock.run/sql/${id}/2`);
  expect(await page.evaluate(() => location.hash)).toBe('#s=keep-until-task3');
  await page.getByRole('button', { name: /^Run/ }).click();
  await expect(page.locator('.result-summary')).toContainText('1 rows');
  await expect(page.locator('.grid-pane')).toContainText('東京');
  expect(workers.length).toBe(1);
  expect(
    requests.some((url) =>
      /private_marker_6859|private_value_6859|firestore|google-analytics|sentry/i.test(
        url,
      ),
    ),
  ).toBe(false);
  await page.locator('.results-card').scrollIntoViewIfNeeded();
  await page.screenshot({
    path: info.outputPath('pinned-sqlite-results.png'),
    fullPage: true,
  });
});
for (const kind of [
  'missing',
  'outage',
  'corrupt',
  'identity',
  'revision',
  'unsupported',
  'oversized',
  'malformed',
] as const) {
  test(`pinned ${kind} response leaves the exact existing workspace unchanged with recovery`, async ({
    page,
  }) => {
    await originalDraft(page);
    const before = await stored(page),
      example = await value();
    let body: unknown = example.body,
      status = 200,
      expected = 'corrupt';
    const workers: string[] = [];
    page.on('worker', (worker) => workers.push(worker.url()));
    if (kind === 'missing') {
      status = 404;
      body = { error: { code: 'not_found' } };
      expected = 'not found or was deleted';
    }
    if (kind === 'outage') {
      status = 503;
      body = { error: { code: 'unavailable', action: 'private_marker_6859' } };
      expected = 'QueryDock is unavailable';
    }
    if (kind === 'corrupt')
      body = {
        ...example.body,
        snapshot: { ...example.fiddle, title: 'Corrupt later content' },
      };
    if (kind === 'identity')
      body = { ...example.body, id: 'different_abcdefghijklmnop' };
    if (kind === 'revision') body = { ...example.body, revision: 3 };
    if (kind === 'unsupported') {
      const unsupported = { ...example.fiddle, engineVersion: 'unsupported' };
      const digest = await snapshotDigest(unsupported);
      example.digest = digest;
      example.url = `/fiddle/querydock/${id}/2?sha256=${digest}`;
      body = { ...example.body, digest, snapshot: unsupported };
      expected = 'unsupported engine version';
    }
    await page.route(apiPattern, (route) =>
      kind === 'oversized'
        ? route.fulfill({ headers: cors, body: ' '.repeat(512 * 1024 + 8193) })
        : kind === 'malformed'
          ? route.fulfill({ headers: cors, body: '{"private_marker_6859":' })
          : fulfill(route, body, status),
    );
    await page.goto(example.url + '#preserved');
    await expect(page.getByRole('alert')).toContainText(expected);
    await expect(
      page.getByRole('button', { name: 'Retry pinned revision' }),
    ).toBeEnabled();
    await expect(
      page.getByRole('link', { name: 'Open pinned QueryDock source' }),
    ).toHaveAttribute('href', `https://querydock.run/sql/${id}/2`);
    expect(await stored(page)).toEqual(before);
    expect(workers).toEqual([]);
    expect(await page.evaluate(() => location.hash)).toBe('#preserved');
    expect(await page.locator('datatug-local-workspace').count()).toBe(0);
  });
}
test('Retry re-reads the same immutable revision rather than latest', async ({
  page,
}) => {
  const example = await value();
  const reads: string[] = [];
  await page.route(apiPattern, (route) => {
    reads.push(route.request().url());
    return fulfill(
      route,
      reads.length === 1 ? { error: { code: 'unavailable' } } : example.body,
      reads.length === 1 ? 503 : 200,
    );
  });
  await page.goto(example.url);
  await expect(page.getByRole('alert')).toContainText('unavailable');
  await page.getByRole('button', { name: 'Retry pinned revision' }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Ready to run ·' }),
  ).toBeVisible();
  expect(await exported(page)).toEqual(example.fiddle);
  expect(reads).toEqual([api, api]);
});
test('strict sha256 route rejects aliases, duplicates, credentials and unsafe revisions without API reads', async ({
  page,
}) => {
  const example = await value();
  let reads = 0;
  await page.route(apiPattern, (route) => {
    reads++;
    return fulfill(route, example.body);
  });
  for (const query of [
    `digest=${example.digest}`,
    `sha256=${example.digest}&sha256=${example.digest}`,
    `sha256=${example.digest}&url=https://evil.test`,
    `sha256=${example.digest}&token=private_marker_6859`,
    `sha256=${example.digest.toUpperCase()}`,
    '',
  ]) {
    await page.goto(`/fiddle/querydock/${id}/2?${query}`);
    await expect(page.getByRole('alert')).toContainText(
      'Invalid pinned reference',
    );
  }
  await page.goto(
    `/fiddle/querydock/${id}/9007199254740992?sha256=${example.digest}`,
  );
  await expect(page.getByRole('alert')).toContainText(
    'Invalid pinned reference',
  );
  expect(reads).toBe(0);
});
for (const navigation of ['same-document', 'unmount'] as const) {
  test(`pending reference is aborted on ${navigation} navigation and never mutates drafts`, async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const original = window.fetch;
      window.fetch = (input, init) => {
        const url =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.href
              : input.url;
        if (url.startsWith('https://querydock.run/api/querydock/'))
          init?.signal?.addEventListener(
            'abort',
            () => sessionStorage.setItem('reference-aborted', 'yes'),
            { once: true },
          );
        return original.call(window, input, init);
      };
    });
    await originalDraft(page);
    const before = await stored(page),
      example = await value();
    let release!: () => void, seen!: () => void, finished!: () => void;
    const gate = new Promise<void>((resolve) => {
        release = resolve;
      }),
      started = new Promise<void>((resolve) => {
        seen = resolve;
      }),
      handled = new Promise<void>((resolve) => {
        finished = resolve;
      });
    await page.route(apiPattern, async (route) => {
      seen();
      await gate;
      try {
        await fulfill(route, example.body);
      } catch {
        /* expected aborted browser request */
      } finally {
        finished();
      }
    });
    const go = page.goto(example.url);
    await started;
    await go;
    if (navigation === 'same-document')
      await page.evaluate(() => {
        history.pushState(null, '', '/fiddle/import#navigated');
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
    else await page.goto('/fiddle/import#navigated');
    expect(
      await page.evaluate(() => sessionStorage.getItem('reference-aborted')),
    ).toBe('yes');
    release();
    await handled;
    await expect(page.getByLabel('Fiddle JSON file')).toBeEnabled();
    expect(await page.locator('datatug-local-workspace').count()).toBe(0);
    expect(await stored(page)).toEqual(before);
  });
}
test('navigation while a real IndexedDB restore is queued fences persistence before a new draft', async ({
  page,
}) => {
  await originalDraft(page);
  const before = await stored(page),
    example = await value();
  await page.route(apiPattern, (route) => fulfill(route, example.body));
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('datatug-local-fiddles');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const scope = window as Window & {
      __releaseFiddleLock?: () => void;
      __fiddleReads?: number;
    };
    scope.__fiddleReads = 0;
    const original = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (
      this: IDBDatabase,
      ...args: Parameters<IDBDatabase['transaction']>
    ) {
      if (this.name === 'datatug-local-fiddles' && args[1] === 'readonly')
        scope.__fiddleReads = (scope.__fiddleReads ?? 0) + 1;
      return original.apply(this, args);
    };
    const transaction = original.call(db, 'workspace', 'readwrite');
    const store = transaction.objectStore('workspace');
    let hold = true;
    const keepAlive = () => {
      const request = store.get('current');
      request.onsuccess = () => {
        if (hold) keepAlive();
      };
    };
    keepAlive();
    scope.__releaseFiddleLock = () => {
      hold = false;
      IDBDatabase.prototype.transaction = original;
      db.close();
    };
  });
  try {
    await page.evaluate((url) => {
      history.pushState(null, '', url);
      window.dispatchEvent(new PopStateEvent('popstate'));
    }, example.url);
    await page.waitForFunction(
      () =>
        ((window as Window & { __fiddleReads?: number }).__fiddleReads ?? 0) >
        0,
    );
    await page.evaluate(() => {
      history.pushState(null, '', '/fiddle/import#after-storage-wait');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
  } finally {
    await page.evaluate(() =>
      (
        window as Window & { __releaseFiddleLock?: () => void }
      ).__releaseFiddleLock?.(),
    );
  }
  await expect(page.getByLabel('Fiddle JSON file')).toBeEnabled();
  expect(await stored(page)).toEqual(before);
  expect(await page.locator('datatug-local-workspace').count()).toBe(0);
});

test('pinned content remains downloadable with blocked storage and the fragment intact', async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, 'indexedDB', {
      configurable: true,
      get() {
        throw new Error('Storage blocked');
      },
    }),
  );
  const example = await value();
  const workers: string[] = [];
  page.on('worker', (worker) => workers.push(worker.url()));
  await page.route(apiPattern, (route) => fulfill(route, example.body));
  await page.goto(example.url + '#s=recoverable');
  await expect(
    page.getByRole('status').filter({ hasText: 'Ready to run ·' }),
  ).toBeVisible();
  await expect(page.locator('ion-footer')).toContainText('Not saved.');
  expect(await exported(page)).toEqual(example.fiddle);
  expect(await page.evaluate(() => location.hash)).toBe('#s=recoverable');
  expect(workers).toEqual([]);
});
