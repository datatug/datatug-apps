import { Generator } from '@angular/service-worker/config';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFile, writeFile, copyFile } from 'node:fs/promises';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const digest = (bytes, algorithm = 'sha256') =>
  createHash(algorithm).update(bytes).digest('hex');
/** Public URLs, not filesystem URLs: /en/ is a canonical redirect at the front door. */
export const OFFLINE_DOCUMENTS = [
  '/',
  '/ru/',
  '/sql/',
  '/sql',
  '/sql/sqlite/',
  '/sql/sqlite',
  '/en/sql/sqlite/run/',
  '/ru/sql/sqlite/run/',
];
export const OFFLINE_MANIFEST = '/_querydock/offline-assets.json';

/** Uses Angular's public virtual Filesystem API over the finished deployment. */
export async function packageOffline(output, assetFiles) {
  const root = join(output, 'assets');
  const urls = new Map();
  for (const relative of assetFiles) {
    if (
      /^_querydock\/[^/]+\.(?:js|css)$/.test(relative) ||
      /^_querydock\/(?:sqlite3\.wasm|favicon\.ico|mark\.svg|harbour\.svg|manifest\.webmanifest|icons\/[^/]+\.png)$/.test(
        relative,
      )
    )
      urls.set('/' + relative, join(root, relative));
  }
  if (
    !urls.has('/_querydock/sqlite3.wasm') ||
    ![...urls.keys()].some((url) => /\/main-[^/]+\.js$/.test(url))
  )
    throw new Error(
      'Offline SQLite requires the production main bundle and sqlite3.wasm.',
    );
  for (const url of OFFLINE_DOCUMENTS) {
    const relative =
      url === '/'
        ? 'index.html'
        : url === '/ru/'
          ? 'ru/index.html'
          : url.startsWith('/en/') || url.startsWith('/ru/sql/')
            ? url.slice(1) + 'index.html'
            : 'sql/index.html';
    urls.set(url, join(root, relative));
  }
  const entries = await Promise.all(
    [...urls]
      .sort(([a], [b]) => a.localeCompare(b, 'en'))
      .map(async ([url, path]) => ({ url, path, bytes: await readFile(path) })),
  );
  if (
    entries.length > 256 ||
    entries.reduce((n, item) => n + item.bytes.length, 0) > 64 * 1024 ** 2
  )
    throw new Error(
      'Offline asset closure exceeds its finite preparation bound.',
    );
  // Identity includes final document content before adding the identity meta tag.
  const version = digest(
    JSON.stringify(entries.map((item) => [item.url, digest(item.bytes)])),
  );
  const changed = new Set();
  for (const item of entries) {
    if (OFFLINE_DOCUMENTS.includes(item.url)) {
      if (!changed.has(item.path)) {
        const html = item.bytes.toString('utf8');
        if (!/<head>/i.test(html))
          throw new Error('Offline document needs a real head.');
        await writeFile(
          item.path,
          html.replace(
            /<head>/i,
            `<head><meta name="querydock-offline-version" content="${version}">`,
          ),
        );
        changed.add(item.path);
      }
      item.bytes = await readFile(item.path);
    }
  }
  const resources = entries.map((item) => ({
    url: item.url,
    sha256: digest(item.bytes),
    bytes: item.bytes.length,
  }));
  const offline = { format: 'querydock-offline-assets/1', version, resources };
  const manifestPath = join(root, '_querydock/offline-assets.json');
  await writeFile(manifestPath, JSON.stringify(offline) + '\n');
  urls.set(OFFLINE_MANIFEST, manifestPath);
  const fs = {
    list: async () => [...urls.keys()],
    read: async (file) => readFile(urls.get(file), 'utf8'),
    hash: async (file) => digest(await readFile(urls.get(file)), 'sha1'),
    write: async () => {
      throw new Error(
        'The manifest generator must not mutate deployment inputs.',
      );
    },
  };
  const generated = await new Generator(fs, '/').process({
    index: '/sql/',
    appData: { querydockOfflineVersion: version },
    assetGroups: [
      {
        name: 'sqlite-offline',
        installMode: 'prefetch',
        updateMode: 'prefetch',
        resources: { files: [...urls.keys()] },
        cacheQueryOptions: { ignoreSearch: false },
      },
    ],
    dataGroups: [],
    navigationUrls: [],
  });
  // Reproducible package output; version identity comes from actual final bytes.
  generated.timestamp = 0;
  await writeFile(join(root, 'ngsw.json'), JSON.stringify(generated) + '\n');
  for (const name of ['ngsw-worker.js', 'safety-worker.js'])
    await copyFile(
      require.resolve('@angular/service-worker/' + name),
      join(root, name),
    );
  return offline;
}
