import { describe, expect, it } from 'vitest';
import {
  offlineAssets,
  sha256,
  verifyOfflineCache,
  OFFLINE_MANIFEST,
} from './cache';
const version = 'a'.repeat(64),
  origin = 'https://querydock.run';
async function fixture() {
  const entries = new Map<string, Response>();
  const resources = await Promise.all(
    ['/sql/', '/_querydock/main-real.js', '/_querydock/sqlite3.wasm'].map(
      async (url) => {
        const bytes = new TextEncoder().encode(url);
        entries.set(origin + url, new Response(bytes));
        return { url, sha256: await sha256(bytes), bytes: bytes.length };
      },
    ),
  );
  const inventory = {
    format: 'querydock-offline-assets/1',
    version,
    resources,
  };
  entries.set(
    origin + OFFLINE_MANIFEST,
    new Response(JSON.stringify(inventory)),
  );
  const cache = {
    match: async (url: string) => entries.get(url)?.clone(),
  } as Cache;
  const storage = {
    keys: async () => ['opaque-versioned-assets'],
    open: async () => cache,
  } as unknown as CacheStorage;
  return { entries, inventory, storage };
}
describe('offline readiness uses actual same-version cache bytes', () => {
  it.each(['keys', 'manifest-match', 'resource-match'] as const)(
    'stops after a held %s settles when its document is suspended',
    async (stage) => {
      const { storage } = await fixture();
      let release = () => {
        /* Assigned by the held operation. */
      };
      let reached = () => {
        /* Assigned by the entry observation. */
      };
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      const entered = new Promise<void>((resolve) => {
        reached = resolve;
      });
      let active = true;
      const calls: string[] = [];
      const originalCache = await storage.open('opaque-versioned-assets');
      const cache = {
        async match(url: string) {
          calls.push(url);
          const response = await originalCache.match(url);
          if (
            (stage === 'manifest-match' && url === origin + OFFLINE_MANIFEST) ||
            (stage === 'resource-match' && url === origin + '/sql/')
          ) {
            reached();
            await held;
          }
          return response;
        },
      } as Cache;
      const guardedStorage = {
        async keys() {
          calls.push('keys');
          if (stage === 'keys') {
            reached();
            await held;
          }
          return ['opaque-versioned-assets'];
        },
        async open() {
          calls.push('open');
          return cache;
        },
      } as unknown as CacheStorage;
      const checking = verifyOfflineCache(
        guardedStorage,
        origin,
        version,
        () => active,
      );
      await entered;
      active = false;
      const beforeRelease = [...calls];
      release();
      expect(await checking).toBe(false);
      expect(calls).toEqual(beforeRelease);
      // A fresh active generation still performs the complete byte verification.
      expect(await verifyOfflineCache(storage, origin, version)).toBe(true);
    },
  );
  it('accepts complete assets and rejects eviction, corruption and a different document version', async () => {
    const { storage, entries } = await fixture();
    expect(await verifyOfflineCache(storage, origin, version)).toBe(true);
    expect(await verifyOfflineCache(storage, origin, 'b'.repeat(64))).toBe(
      false,
    );
    entries.set(origin + '/_querydock/sqlite3.wasm', new Response('corrupt'));
    expect(await verifyOfflineCache(storage, origin, version)).toBe(false);
    entries.delete(origin + '/_querydock/sqlite3.wasm');
    expect(await verifyOfflineCache(storage, origin, version)).toBe(false);
  });
  it('rejects unbounded, cross-origin, query-bearing, private and unknown inventory fields', async () => {
    const { inventory } = await fixture();
    for (const url of [
      'https://cdn.jsdelivr.net/x.wasm',
      '/api/private',
      '/_querydock/engines/duckdb/runtime.wasm',
      '/sql/private-revision',
      '/_querydock/main.js?secret=1',
      '/_querydock/../private',
    ]) {
      expect(() =>
        offlineAssets(
          {
            ...inventory,
            resources: [
              { ...inventory.resources[0], url },
              ...inventory.resources.slice(1),
            ],
          },
          version,
        ),
      ).toThrow();
    }
    expect(() =>
      offlineAssets({ ...inventory, sql: 'unexpected' }, version),
    ).toThrow();
    expect(() =>
      offlineAssets(
        { ...inventory, resources: Array(257).fill(inventory.resources[0]) },
        version,
      ),
    ).toThrow();
  });
});

const emptySha256 =
  'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
// Actual r5 Chromium trace eb02c9269ed64bc5a51febc28756293f:
// 63 resources / 9,079,738 bytes, with exactly these six empty emitted chunks.
// All other inventory guards passed; the positive-byte minimum rejected them.
const observedEmptyChunks = [
  '6X56YA46',
  'BUHG44EM',
  'HAQDIEIZ',
  'LM4Z2UPQ',
  'ZQ4HKGFH',
  'ZX4E7VKR',
].map((id) => '/_querydock/worker-chunk-' + id + '.js');

describe('byte-verified empty emitted chunks', () => {
  it('accepts the observed empty chunks and verifies real empty cached Responses', async () => {
    const { inventory, entries, storage } = await fixture();
    const paths = [...observedEmptyChunks, '/_querydock/chunk-Ab_1.js'];
    for (const url of paths) {
      inventory.resources.push({ url, sha256: emptySha256, bytes: 0 });
      entries.set(origin + url, new Response(new Uint8Array(0)));
    }
    entries.set(
      origin + OFFLINE_MANIFEST,
      new Response(JSON.stringify(inventory)),
    );
    expect(offlineAssets(inventory, version).resources).toHaveLength(10);
    expect(await verifyOfflineCache(storage, origin, version)).toBe(true);
    entries.set(origin + observedEmptyChunks[0], new Response('unexpected'));
    expect(await verifyOfflineCache(storage, origin, version)).toBe(false);
    entries.delete(origin + observedEmptyChunks[0]);
    expect(await verifyOfflineCache(storage, origin, version)).toBe(false);
  });
  it('keeps required main, SQLite WASM and documents nonempty', async () => {
    const { inventory } = await fixture();
    for (const url of [
      '/sql/',
      '/_querydock/main-real.js',
      '/_querydock/sqlite3.wasm',
    ]) {
      expect(() =>
        offlineAssets(
          {
            ...inventory,
            resources: inventory.resources.map((item) =>
              item.url === url
                ? { ...item, sha256: emptySha256, bytes: 0 }
                : item,
            ),
          },
          version,
        ),
      ).toThrow();
    }
  });
  it('rejects wrong empty hashes, non-chunk zero-byte resources and negative sizes', async () => {
    const { inventory } = await fixture();
    const invalid = [
      { url: observedEmptyChunks[0], sha256: 'f'.repeat(64), bytes: 0 },
      { url: observedEmptyChunks[0], sha256: emptySha256, bytes: -1 },
      ...[
        '/_querydock/worker-J3LOXDFZ.js',
        '/_querydock/worker-chunk-.js',
        '/_querydock/unexpected.js',
        '/_querydock/styles-real.css',
        '/_querydock/icons/icon-192.png',
        '/_querydock/manifest.webmanifest',
      ].map((url) => ({ url, sha256: emptySha256, bytes: 0 })),
    ];
    for (const resource of invalid) {
      expect(() =>
        offlineAssets(
          { ...inventory, resources: [...inventory.resources, resource] },
          version,
        ),
      ).toThrow();
    }
  });
});
