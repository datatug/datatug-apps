export interface OfflineResource {
  readonly url: string;
  readonly sha256: string;
  readonly bytes: number;
}
export interface OfflineAssets {
  readonly format: 'querydock-offline-assets/1';
  readonly version: string;
  readonly resources: readonly OfflineResource[];
}
export const OFFLINE_MANIFEST = '/_querydock/offline-assets.json';
const MAX_BYTES = 64 * 1024 ** 2;
const EMPTY_SHA256 =
  'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
export function offlineAssets(value: unknown, version: string): OfflineAssets {
  const object = value as Partial<OfflineAssets> | null;
  if (
    !object ||
    Object.keys(object).sort().join(',') !== 'format,resources,version' ||
    object.format !== 'querydock-offline-assets/1' ||
    object.version !== version ||
    !/^[a-f0-9]{64}$/.test(version) ||
    !Array.isArray(object.resources) ||
    !object.resources.length ||
    object.resources.length > 256
  )
    throw new Error('Offline asset inventory is unavailable.');
  let bytes = 0;
  const urls = new Set<string>();
  for (const item of object.resources) {
    if (
      !item ||
      Object.keys(item).sort().join(',') !== 'bytes,sha256,url' ||
      typeof item.url !== 'string' ||
      !(
        /^\/_querydock\/(?:[A-Za-z0-9_.-]+\.(?:js|css)|sqlite3\.wasm|favicon\.ico|mark\.svg|harbour\.svg|manifest\.webmanifest|icons\/icon-(?:180|192|512|maskable-512)\.png)$/.test(
          item.url,
        ) ||
        [
          '/',
          '/ru/',
          '/sql/',
          '/sql',
          '/sql/sqlite/',
          '/sql/sqlite',
          '/en/sql/sqlite/run/',
          '/ru/sql/sqlite/run/',
        ].includes(item.url)
      ) ||
      item.url.includes('..') ||
      urls.has(item.url) ||
      !/^[a-f0-9]{64}$/.test(item.sha256) ||
      !Number.isSafeInteger(item.bytes) ||
      item.bytes < 0 ||
      item.bytes > MAX_BYTES ||
      (item.bytes === 0 &&
        (!/^\/_querydock\/(?:worker-)?chunk-[A-Za-z0-9_-]+\.js$/.test(
          item.url,
        ) ||
          item.sha256 !== EMPTY_SHA256))
    )
      throw new Error('Offline asset inventory is unavailable.');
    urls.add(item.url);
    bytes += item.bytes;
  }
  if (
    bytes > MAX_BYTES ||
    !urls.has('/_querydock/sqlite3.wasm') ||
    ![...urls].some((url) => /\/main-[^/]+\.js$/.test(url))
  )
    throw new Error('Offline asset inventory is incomplete.');
  return object as OfflineAssets;
}
export async function sha256(bytes: BufferSource): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('');
}
/** Cache names are opaque. One cache must contain the exact manifest and every versioned resource.
 * Navigation/disposal may invalidate a check between awaits; never start another native call then.
 */
export async function verifyOfflineCache(
  storage: CacheStorage,
  origin: string,
  version: string,
  current: () => boolean = () => true,
): Promise<boolean> {
  if (!current()) return false;
  const names = await storage.keys();
  if (!current()) return false;
  for (const name of names) {
    if (!current()) return false;
    const cache = await storage.open(name);
    if (!current()) return false;
    const response = await cache.match(origin + OFFLINE_MANIFEST, {
      ignoreSearch: false,
    });
    if (!current()) return false;
    if (!response?.ok) continue;
    let inventory: OfflineAssets;
    try {
      const text = await response.text();
      if (!current()) return false;
      if (text.length > 128 * 1024) continue;
      inventory = offlineAssets(JSON.parse(text), version);
    } catch {
      continue;
    }
    let valid = true;
    for (const item of inventory.resources) {
      if (!current()) return false;
      const resource = await cache.match(origin + item.url, {
        ignoreSearch: false,
      });
      if (!current()) return false;
      if (!resource?.ok || resource.type === 'opaque') {
        valid = false;
        break;
      }
      const bytes = await resource.arrayBuffer();
      if (!current()) return false;
      const digest = await sha256(bytes);
      if (!current()) return false;
      if (bytes.byteLength !== item.bytes || digest !== item.sha256) {
        valid = false;
        break;
      }
    }
    if (valid) return true;
  }
  return false;
}
