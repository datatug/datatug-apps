import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import {
  encodeSnapshotFragment,
  SNAPSHOT_FRAGMENT_MAX_CHARS,
} from '@datatug/querydock/snapshot-transfer';
import { exportSnapshot } from '@datatug/querydock/snapshot-codec';
import { snapshot } from './fiddle-fixtures';
const maximum = 512 * 1024;
async function transfer(value: unknown) {
  const result = await encodeSnapshotFragment(value);
  if (result.kind !== 'fragment') throw new Error('Expected fragment fixture');
  return result.fragment;
}
async function stored(page: Page) {
  return page.evaluate(
    async () =>
      new Promise<unknown>((resolve, reject) => {
        const open = indexedDB.open('datatug-local-fiddles');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result,
            read = db
              .transaction('workspace', 'readonly')
              .objectStore('workspace')
              .get('current');
          read.onsuccess = () => {
            db.close();
            resolve(read.result);
          };
          read.onerror = () => {
            db.close();
            reject(read.error);
          };
        };
      }),
  );
}
async function original(page: Page) {
  const value = { ...snapshot('sqlite'), title: 'Existing before fragment' };
  await page.goto('/fiddle/import');
  await page.getByLabel('Fiddle JSON file').setInputFiles({
    name: 'old.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(value)),
  });
  await expect(page.locator('ion-footer')).toContainText(
    'Saved only in this browser',
  );
  return value;
}
async function downloaded(page: Page, imported = false) {
  const pending = page.waitForEvent('download');
  await page
    .getByRole('button', {
      name: imported ? 'Download imported fiddle JSON' : 'Download snippet JSON',
      exact: true,
    })
    .click();
  const download = await pending,
    path = await download.path();
  if (!path) throw new Error('Missing download');
  return readFile(path);
}
async function move(page: Page, url: string) {
  await page.evaluate((value) => {
    history.pushState(null, '', value);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, url);
}
async function holdNextWrite(page: Page) {
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('datatug-local-fiddles');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const scope = window as Window & {
      __writeStarted?: boolean;
      __releaseWrite?: () => void;
      __clears?: string[];
    };
    scope.__writeStarted = false;
    scope.__clears = [];
    const replace = history.replaceState.bind(history);
    history.replaceState = (...args: Parameters<History['replaceState']>) => {
      scope.__clears?.push(String(args[2]));
      return replace(...args);
    };
    const original = IDBDatabase.prototype.transaction;
    let once = true,
      hold = true;
    IDBDatabase.prototype.transaction = function (
      this: IDBDatabase,
      ...args: Parameters<IDBDatabase['transaction']>
    ) {
      if (
        once &&
        this.name === 'datatug-local-fiddles' &&
        args[1] === 'readwrite'
      ) {
        once = false;
        const block = original.call(db, 'workspace', 'readwrite'),
          store = block.objectStore('workspace');
        const keep = () => {
          const request = store.get('current');
          request.onsuccess = () => {
            if (hold) keep();
          };
        };
        keep();
        scope.__writeStarted = true;
      }
      return original.apply(this, args);
    };
    scope.__releaseWrite = () => {
      hold = false;
      IDBDatabase.prototype.transaction = original;
      db.close();
    };
  });
}
async function waitForWrite(page: Page) {
  await page.waitForFunction(
    () =>
      (window as Window & { __writeStarted?: boolean }).__writeStarted === true,
  );
}
async function releaseWrite(page: Page) {
  await page.evaluate(() =>
    (window as Window & { __releaseWrite?: () => void }).__releaseWrite?.(),
  );
}
test('complete fragment waits for exact committed snapshot, clears itself and keeps future edits savable before explicit real Run', async ({
  page,
  context,
}, info) => {
  const previous = await original(page),
    value = { ...snapshot('sqlite'), title: 'Imported fragment 港' },
    hash = await transfer(value);
  const workers: string[] = [],
    requests: string[] = [];
  page.on('worker', (worker) => workers.push(worker.url()));
  context.on('request', (request) => {
    requests.push(request.url());
    expect(request.postData()).toBeNull();
  });
  await holdNextWrite(page);
  try {
    await move(page, '/fiddle/import' + hash);
    await waitForWrite(page);
    await expect(
      page.getByRole('status').filter({ hasText: 'Ready to run ·' }),
    ).toBeVisible();
    expect(await page.evaluate(() => location.hash)).toBe(hash);
    expect(workers).toEqual([]);
    expect(JSON.parse((await downloaded(page)).toString())).toEqual(value);
  } finally {
    await releaseWrite(page);
  }
  await expect.poll(() => page.evaluate(() => location.hash)).toBe('');
  expect(
    await page.evaluate(
      () => (window as Window & { __clears?: string[] }).__clears,
    ),
  ).toEqual(['/fiddle/import']);
  expect(
    await page
      .locator('.workspace-controls ion-select')
      .first()
      .locator('ion-select-option')
      .allTextContents(),
  ).toEqual([previous.title, value.title]);
  await page
    .getByRole('textbox', { name: 'Snippet title', exact: true })
    .fill('Edited after confirmed import');
  await expect
    .poll(async () => JSON.stringify(await stored(page)))
    .toContain('Edited after confirmed import');
  await page.getByRole('button', { name: /^Run/ }).click();
  await expect(page.locator('.grid-pane')).toContainText('東京');
  await expect(page.locator('.result-summary')).toContainText('1 rows');
  expect(workers.length).toBe(1);
  expect(
    requests.some((url) =>
      /api\/querydock|private_marker|private_value|google-analytics|firestore|sentry/i.test(
        url,
      ),
    ),
  ).toBe(false);
  await page.locator('.results-card').scrollIntoViewIfNeeded();
  await page.screenshot({
    path: info.outputPath('confirmed-fragment-real-sqlite.png'),
    fullPage: true,
  });
});
test('a failed write whose flush resolves retains fragment and complete recovery, then losslessly reimports JSON', async ({
  page,
}, info) => {
  const value = await original(page);
  // A matching old snapshot under a different ID must never count as this import's receipt.
  const before = await stored(page),
    hash = await transfer(value);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    (window as Window & { __restorePut?: () => void }).__restorePut = () => {
      IDBObjectStore.prototype.put = put;
    };
    IDBObjectStore.prototype.put = function (
      this: IDBObjectStore,
      ...args: Parameters<IDBObjectStore['put']>
    ) {
      if (this.name === 'workspace')
        throw new DOMException('Write blocked', 'QuotaExceededError');
      return put.apply(this, args);
    };
  });
  await move(page, '/fiddle/import' + hash);
  await expect(page.locator('ion-footer')).toContainText('Not saved.');
  expect(await page.evaluate(() => location.hash)).toBe(hash);
  expect(await stored(page)).toEqual(before);
  await expect(
    page.getByRole('status').filter({ hasText: 'The import link is retained' }),
  ).toBeVisible();
  const json = await downloaded(page, true);
  expect(JSON.parse(json.toString())).toEqual(value);
  expect(json.byteLength).toBeLessThanOrEqual(maximum);
  await page.screenshot({
    path: info.outputPath('failed-write-retained-fragment-download.png'),
    fullPage: true,
  });
  await page.evaluate(() =>
    (window as Window & { __restorePut?: () => void }).__restorePut?.(),
  );
  await page.getByRole('button', { name: 'Retry save', exact: true }).click();
  await expect.poll(() => page.evaluate(() => location.hash)).toBe('');
  await page.goto('/fiddle/import');
  await page.getByLabel('Fiddle JSON file').setInputFiles({
    name: 'recovered.json',
    mimeType: 'application/json',
    buffer: json,
  });
  await expect(page.locator('ion-footer')).toContainText(
    'Saved only in this browser',
  );
  expect(JSON.parse((await downloaded(page)).toString())).toEqual(value);
});
test('blocked storage downloads an exactly 512 KiB snapshot without pretty-print inflation and reimports every field', async ({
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
  const base = { ...snapshot('sqlite'), schemaSql: '' };
  const overhead = new TextEncoder().encode(exportSnapshot(base)).byteLength;
  const value = {
      ...base,
      schemaSql: '--' + 'x'.repeat(maximum - overhead - 2),
    },
    hash = await transfer(value);
  const workers: string[] = [];
  page.on('worker', (worker) => workers.push(worker.url()));
  await page.goto('/fiddle/import' + hash);
  await expect(page.locator('ion-footer')).toContainText('Not saved.');
  expect(await page.evaluate(() => location.hash)).toBe(hash);
  const json = await downloaded(page, true);
  expect(json.byteLength).toBe(maximum);
  expect(JSON.parse(json.toString())).toEqual(value);
  expect(workers).toEqual([]);
  await page.goto('/fiddle/import');
  await page.getByLabel('Fiddle JSON file').setInputFiles({
    name: 'maximum.json',
    mimeType: 'application/json',
    buffer: json,
  });
  await expect(
    page.getByRole('status').filter({ hasText: 'Ready to run ·' }),
  ).toBeVisible();
  expect(JSON.parse((await downloaded(page)).toString())).toEqual(value);
  expect(workers).toEqual([]);
});
test('invalid raw parameter buffers survive a pending save and prevent fragment cleanup', async ({
  page,
}) => {
  await original(page);
  const hash = await transfer(snapshot('sqlite'));
  await holdNextWrite(page);
  try {
    await move(page, '/fiddle/import' + hash);
    await waitForWrite(page);
    await page
      .locator('.parameter-row')
      .filter({ hasText: ':minimum' })
      .getByRole('textbox', { name: 'Value', exact: true })
      .fill('not-a-number');
  } finally {
    await releaseWrite(page);
  }
  await expect(page.locator('ion-footer')).toContainText('Not saved.');
  expect(await page.evaluate(() => location.hash)).toBe(hash);
  await expect(
    page
      .locator('.parameter-row')
      .filter({ hasText: ':minimum' })
      .getByRole('textbox', { name: 'Value', exact: true }),
  ).toHaveValue('not-a-number');
  await expect(page.getByRole('button', { name: /^Run/ })).toBeDisabled();
  expect(JSON.parse((await downloaded(page, true)).toString())).toEqual(
    snapshot('sqlite'),
  );
});
test('navigation while persistence is queued never clears the old fragment or mutates stored drafts', async ({
  page,
}) => {
  await original(page);
  const before = await stored(page),
    hash = await transfer(snapshot('sqlite'));
  await holdNextWrite(page);
  try {
    await move(page, '/fiddle/import' + hash);
    await waitForWrite(page);
    expect(await page.evaluate(() => location.hash)).toBe(hash);
    await move(page, '/fiddle/import');
  } finally {
    await releaseWrite(page);
  }
  await expect(page.getByLabel('Fiddle JSON file')).toBeEnabled();
  expect(await stored(page)).toEqual(before);
  expect(
    await page.evaluate(
      () => (window as Window & { __clears?: string[] }).__clears,
    ),
  ).toEqual([]);
});
for (const kind of [
  'encoded-limit',
  'extra-fields',
  'query-url',
  'truncated',
  'concatenated',
  'corrupt-gzip',
  'invalid-utf8',
  'bomb',
  'unknown-snapshot-field',
  'unsupported',
] as const) {
  test(`invalid ${kind} fragment creates no draft, engine or API read`, async ({
    page,
  }) => {
    await original(page);
    const before = await stored(page),
      value = snapshot('sqlite');
    let bytes = gzipSync(exportSnapshot(value)),
      hash = '';
    let apiReads = 0;
    const workers: string[] = [];
    page.on('worker', (worker) => workers.push(worker.url()));
    await page.route('**/api/querydock/**', (route) => {
      apiReads++;
      return route.abort();
    });
    if (kind === 'encoded-limit')
      hash = '#s=' + 'A'.repeat(SNAPSHOT_FRAGMENT_MAX_CHARS);
    if (kind === 'truncated') bytes = bytes.subarray(0, -3);
    if (kind === 'concatenated') bytes = Buffer.concat([gzipSync(''), bytes]);
    if (kind === 'corrupt-gzip') {
      bytes = Buffer.from(bytes);
      bytes[bytes.length - 8] ^= 1;
    }
    if (kind === 'invalid-utf8')
      bytes = gzipSync(Uint8Array.from([0xc3, 0x28]));
    if (kind === 'bomb') bytes = gzipSync(new Uint8Array(maximum + 1).fill(65));
    if (kind === 'unknown-snapshot-field')
      bytes = gzipSync(JSON.stringify({ ...value, url: 'https://evil.test' }));
    if (kind === 'unsupported')
      bytes = gzipSync(
        JSON.stringify({ ...value, engineVersion: 'unsupported' }),
      );
    if (!hash) hash = '#s=' + bytes.toString('base64url');
    if (kind === 'extra-fields') hash += '&url=https://evil.test';
    await page.goto(
      '/fiddle/import' +
        (kind === 'query-url' ? '?url=https://evil.test' : '') +
        hash,
    );
    await expect(page.getByRole('alert')).toBeVisible();
    expect(await stored(page)).toEqual(before);
    expect(workers).toEqual([]);
    expect(apiReads).toBe(0);
    expect(await page.evaluate(() => location.hash)).toBe(hash);
    expect(await page.locator('datatug-local-workspace').count()).toBe(0);
  });
}
test('late native decompression is aborted and cannot create a draft after navigation', async ({
  page,
}) => {
  await original(page);
  const before = await stored(page),
    hash = await transfer(snapshot('sqlite'));
  await page.evaluate(() => {
    const scope = window as Window & {
      __decodeStarted?: boolean;
      __decodeAborted?: boolean;
      __decodeFinished?: boolean;
      __releaseDecode?: () => void;
    };
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    scope.__releaseDecode = release;
    const NativeAbort = AbortController;
    let first = true;
    window.AbortController = new Proxy(NativeAbort, {
      construct(target, args) {
        const controller = Reflect.construct(target, args) as AbortController;
        if (first) {
          first = false;
          controller.signal.addEventListener('abort', () => {
            scope.__decodeAborted = true;
          });
        }
        return controller;
      },
    });
    const Native = DecompressionStream;
    window.DecompressionStream = new Proxy(Native, {
      construct(target, args) {
        const native = Reflect.construct(target, args) as DecompressionStream;
        return {
          writable: native.writable,
          readable: native.readable.pipeThrough(
            new TransformStream<Uint8Array, Uint8Array>({
              async transform(chunk, controller) {
                scope.__decodeStarted = true;
                await gate;
                scope.__decodeFinished = true;
                controller.enqueue(chunk);
              },
            }),
          ),
        };
      },
    });
  });
  try {
    await move(page, '/fiddle/import' + hash);
    await page.waitForFunction(
      () =>
        (window as Window & { __decodeStarted?: boolean }).__decodeStarted ===
        true,
    );
    await move(page, '/fiddle/import');
    expect(
      await page.evaluate(
        () =>
          (window as Window & { __decodeAborted?: boolean }).__decodeAborted,
      ),
    ).toBe(true);
  } finally {
    await page.evaluate(() =>
      (window as Window & { __releaseDecode?: () => void }).__releaseDecode?.(),
    );
  }
  await page.waitForFunction(
    () =>
      (window as Window & { __decodeFinished?: boolean }).__decodeFinished ===
      true,
  );
  await expect(page.getByLabel('Fiddle JSON file')).toBeEnabled();
  expect(await stored(page)).toEqual(before);
  expect(await page.locator('datatug-local-workspace').count()).toBe(0);
});
