// node --test tools/serve-datatug-preview.test.mjs
//
// Exercises the real foreground preview server: ephemeral loopback ports, a temporary built-app directory, SPA
// fallback, JS/WASM MIME, HEAD, real Brotli/gzip negotiation and Vary, missing assets (never HTML),
// traversal/symlink containment, the exact public OVDB refusal markers, unknown namespaces, and connection
// shutdown.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { brotliCompress, brotliDecompressSync, gzip, gunzipSync } from 'node:zlib';
import {
  closePreviewServer,
  createCompressionCache,
  createPreviewServer,
} from './serve-datatug-preview.mjs';

const JS = 'console.log("fixture");';
const BIG_JS = `${'console.log("compressible fixture line");\n'.repeat(120)}`;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]);
const WASM = Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]);
const PROJECT_MANIFEST = new URL('../apps/datatug-app/project.json', import.meta.url);

test('keeps generic e2e scripts unoptimized while production stays fully optimized', async () => {
  const manifest = JSON.parse(await readFile(PROJECT_MANIFEST, 'utf8'));
  const build = manifest.targets.build;
  const e2e = build.configurations['e2e-optimized'];

  // Angular's application builder forces ngDevMode=false after user defines whenever scripts optimization is
  // on; ng.getComponent and other dev metadata would disappear from every generic e2e spec.
  assert.deepEqual(
    e2e.optimization,
    { scripts: false, styles: false, fonts: false },
    'generic e2e must preserve Angular development metadata and styles/fonts behavior',
  );
  assert.equal(e2e.extractLicenses, false);
  assert.deepEqual(
    e2e.sourceMap,
    { scripts: true, hidden: true },
    'generic e2e hidden source maps must stay external',
  );

  const replacements = new Map(
    e2e.fileReplacements.map(({ replace, with: replacement }) => [replace, replacement]),
  );
  assert.equal(
    replacements.get('apps/datatug-app/src/build-info.ts'),
    'apps/datatug-app/src/build-info.generated.ts',
  );
  assert.equal(
    replacements.get('apps/datatug-app/src/ag-grid-license.ts'),
    'apps/datatug-app/src/ag-grid-license.generated.ts',
  );
  assert.equal(
    replacements.has('apps/datatug-app/src/environments/environment.ts'),
    false,
    'generic e2e must keep the development environment',
  );

  const production = build.configurations.production;
  const productionOptimization = production.optimization;
  if (typeof productionOptimization === 'object' && productionOptimization !== null) {
    for (const key of ['scripts', 'styles', 'fonts']) {
      assert.notEqual(
        productionOptimization[key],
        false,
        `production must keep ${key} optimization for the public payload budget`,
      );
    }
  } else {
    assert.notEqual(
      productionOptimization,
      false,
      'production must keep Angular full optimization for the public payload budget',
    );
  }
  assert.equal(production.outputHashing, 'all');
  assert.deepEqual(
    production.sourceMap,
    { scripts: true, hidden: true },
    'production hidden source maps must stay external',
  );
});

async function fixtureRoot(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'datatug-preview-'));
  await mkdir(path.join(root, 'assets'));
  await writeFile(path.join(root, 'index.html'), '<!doctype html><title>preview-fixture</title>');
  await writeFile(path.join(root, 'main.js'), JS);
  await writeFile(path.join(root, 'big.js'), BIG_JS);
  await writeFile(path.join(root, 'assets', 'image.png'), PNG);
  await writeFile(path.join(root, 'assets', 'sqlite3.wasm'), WASM);
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

/** A raw HTTP exchange: unlike fetch(), this never decodes the body, so encoded bytes are observable. */
function raw(base, pathname, { method = 'GET', headers = {} } = {}) {
  const url = new URL(pathname, base);
  return new Promise((resolve, reject) => {
    const request = httpRequest(url, { method, headers }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () =>
        resolve({
          status: response.statusCode,
          headers: response.headers,
          body: Buffer.concat(chunks),
        }),
      );
    });
    request.on('error', reject);
    request.end();
  });
}

async function fixture(t) {
  const root = await fixtureRoot(t);
  const server = await createPreviewServer({ root });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => closePreviewServer(server));
  const { port } = server.address();
  return { server, root, base: `http://127.0.0.1:${port}` };
}

test('createPreviewServer builds a server without binding it', async (t) => {
  const root = await fixtureRoot(t);
  const server = await createPreviewServer({ root });
  assert.equal(server.listening, false);
  assert.equal(server.address(), null);
  await closePreviewServer(server);
});

test('serves the app shell, JS and WASM with the right MIME, and HEAD sends no body', async (t) => {
  const { base } = await fixture(t);

  const home = await fetch(`${base}/`);
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-type') ?? '', /^text\/html; charset=utf-8$/);
  assert.match(await home.text(), /preview-fixture/);

  const js = await fetch(`${base}/main.js`);
  assert.equal(js.status, 200);
  assert.equal(js.headers.get('content-type'), 'text/javascript; charset=utf-8');
  assert.equal(await js.text(), JS);

  const wasm = await fetch(`${base}/assets/sqlite3.wasm`);
  assert.equal(wasm.status, 200);
  assert.equal(wasm.headers.get('content-type'), 'application/wasm');
  assert.deepEqual(Buffer.from(await wasm.arrayBuffer()), WASM);

  const head = await fetch(`${base}/main.js`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-type'), 'text/javascript; charset=utf-8');
  assert.equal(head.headers.get('content-length'), String(Buffer.byteLength(JS)));
  assert.equal(await head.text(), '');
});

test('answers a cold SPA route with the shell and a missing asset with a non-HTML 404', async (t) => {
  const { base } = await fixture(t);

  const route = await fetch(`${base}/project/github.com/acme/repo/chat`);
  assert.equal(route.status, 200);
  assert.match(route.headers.get('content-type') ?? '', /^text\/html/);
  assert.match(await route.text(), /preview-fixture/);

  for (const missing of ['/missing.js', '/assets/nope.wasm', '/missing.json']) {
    const response = await fetch(`${base}${missing}`);
    assert.equal(response.status, 404, missing);
    assert.match(response.headers.get('content-type') ?? '', /^text\/plain/, missing);
    assert.doesNotMatch(await response.text(), /<html|preview-fixture/i, missing);
  }
});

test('serves dotted store and table documents without turning missing assets into HTML', async (t) => {
  const { base } = await fixture(t);
  const headers = { Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8', 'Sec-Fetch-Dest': 'document' };
  for (const route of [
    '/store/http-127.0.0.1:42049/project/datatug-demo-project/env/local/db/chinook-local/table/main.Customer',
    '/store/http-127.0.0.1:43649/project/datatug-demo-project/env/local/db/chinook-local/table/main.Customer',
    '/store/http-127.0.0.1:42775',
  ]) {
    const response = await raw(base, route, { headers });
    assert.equal(response.status, 200, route);
    assert.match(response.headers['content-type'], /^text\/html/);
    assert.match(response.body.toString(), /preview-fixture/);
    const head = await raw(base, route, { method: 'HEAD', headers });
    assert.equal(head.status, 200, route);
    assert.equal(head.headers['content-length'], response.headers['content-length']);
    assert.equal(head.body.byteLength, 0);
    for (const nonDocument of [
      {},
      { Accept: 'application/json', 'Sec-Fetch-Dest': 'document' },
      { Accept: 'text/html;q=0', 'Sec-Fetch-Dest': 'document' },
      { Accept: 'text/html', 'Sec-Fetch-Dest': 'script' },
    ]) {
      const missing = await raw(base, route, { headers: nonDocument });
      assert.equal(missing.status, 404, route);
      assert.match(missing.headers['content-type'], /^text\/plain/);
      assert.doesNotMatch(missing.body.toString(), /preview-fixture/);
    }
  }
  for (const asset of ['/missing.js', '/assets/nope.wasm', '/missing.json', '/store/http-127.0.0.1:42775/missing.js']) {
    const response = await raw(base, asset, { headers });
    assert.equal(response.status, 404, asset);
    assert.match(response.headers['content-type'], /^text\/plain/);
    assert.doesNotMatch(response.body.toString(), /preview-fixture/);
  }
});

test('refuses encoded traversal and a symlink that reaches outside the root', async (t) => {
  const { base, root } = await fixture(t);
  const outside = path.join(path.dirname(root), `datatug-preview-outside-${process.pid}.txt`);
  await writeFile(outside, 'not part of the app');
  t.after(() => rm(outside, { force: true }));
  await symlink(outside, path.join(root, 'escape.txt'));

  const traversal = await fetch(`${base}/..%2Foutside.txt`);
  assert.equal(traversal.status, 403);

  const escapedLink = await fetch(`${base}/escape.txt`);
  assert.equal(escapedLink.status, 403);
});

test('refuses public OVDB cloud/demodb with the exact target marker and unknown namespaces', async (t) => {
  const { base } = await fixture(t);
  const targets = {
    cloud: 'https://cloud.openvaultdb.com',
    demodb: 'https://ovdb.demodb.dev',
  };

  for (const [namespace, target] of Object.entries(targets)) {
    for (const suffix of ['', '/v1/databases/chinook-postgresql', '/v1/tugql']) {
      const response = await fetch(`${base}/__datatug_public_ovdb/${namespace}${suffix}`);
      assert.equal(response.status, 403, `${namespace}${suffix}`);
      assert.equal(response.headers.get('x-datatug-ovdb-refused'), target, `${namespace}${suffix}`);
      assert.match(await response.text(), /refused/i);
    }
  }

  // The app's TugQL calls are POSTs; they must still carry the refusal marker, not a bare 405.
  const post = await fetch(`${base}/__datatug_public_ovdb/cloud/v1/tugql`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(post.status, 403);
  assert.equal(post.headers.get('x-datatug-ovdb-refused'), targets.cloud);

  for (const unknown of [
    '/__datatug_public_ovdb',
    '/__datatug_public_ovdb/',
    '/__datatug_public_ovdb/other/v1/databases/x',
    '/__datatug_public_ovdb/cloudish/v1/databases/x',
    '/__datatug_public_ovdb/constructor',
    '/__datatug_public_ovdb/toString',
    '/__datatug_public_ovdb/__proto__',
  ]) {
    const response = await fetch(`${base}${unknown}`);
    assert.equal(response.status, 403, unknown);
    assert.equal(response.headers.get('x-datatug-ovdb-refused'), null, unknown);
    assert.match(await response.text(), /unknown/i);
  }
});

test('refuses a SPA index symlink outside the built app before binding', async (t) => {
  const root = await fixtureRoot(t);
  const outside = await mkdtemp(path.join(tmpdir(), 'datatug-preview-index-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await writeFile(path.join(outside, 'index.html'), 'outside the preview root');
  await rm(path.join(root, 'index.html'));
  await symlink(path.join(outside, 'index.html'), path.join(root, 'index.html'));
  await assert.rejects(createPreviewServer({ root }), /index must stay inside/);
});

test('negotiates real Brotli/gzip transfer, keeps Content-Length and HEAD in step', async (t) => {
  const { base } = await fixture(t);
  const source = Buffer.from(BIG_JS);

  const brotli = await raw(base, '/big.js', { headers: { 'accept-encoding': 'br, gzip' } });
  assert.equal(brotli.status, 200);
  assert.equal(brotli.headers['content-encoding'], 'br');
  assert.equal(brotli.headers.vary, 'Accept-Encoding');
  assert.equal(brotli.headers['content-type'], 'text/javascript; charset=utf-8');
  assert.equal(brotli.headers['content-length'], String(brotli.body.byteLength));
  assert.ok(brotli.body.byteLength < source.byteLength, 'Brotli must reduce the real transfer');
  assert.equal(brotliDecompressSync(brotli.body).toString(), BIG_JS);

  const gzip = await raw(base, '/big.js', { headers: { 'accept-encoding': 'gzip' } });
  assert.equal(gzip.status, 200);
  assert.equal(gzip.headers['content-encoding'], 'gzip');
  assert.equal(gzip.headers.vary, 'Accept-Encoding');
  assert.equal(gzip.headers['content-length'], String(gzip.body.byteLength));
  assert.ok(gzip.body.byteLength < source.byteLength, 'gzip must reduce the real transfer');
  assert.equal(gunzipSync(gzip.body).toString(), BIG_JS);

  const head = await raw(base, '/big.js', {
    method: 'HEAD',
    headers: { 'accept-encoding': 'gzip' },
  });
  assert.equal(head.status, 200);
  assert.equal(head.headers['content-encoding'], 'gzip');
  assert.equal(head.headers['content-length'], gzip.headers['content-length']);
  assert.equal(head.body.byteLength, 0);

  const identity = await raw(base, '/big.js', { headers: { 'accept-encoding': 'br;q=0, gzip;q=0' } });
  assert.equal(identity.status, 200);
  assert.equal(identity.headers['content-encoding'], undefined);
  assert.equal(identity.headers.vary, 'Accept-Encoding');
  assert.equal(identity.headers['content-length'], String(source.byteLength));
  assert.deepEqual(identity.body, source);
});

test('leaves non-compressible assets uncompressed and does not invent a Vary', async (t) => {
  const { base } = await fixture(t);
  const image = await raw(base, '/assets/image.png', { headers: { 'accept-encoding': 'br, gzip' } });
  assert.equal(image.status, 200);
  assert.equal(image.headers['content-encoding'], undefined);
  assert.equal(image.headers.vary, undefined);
  assert.equal(image.headers['content-length'], String(PNG.byteLength));
  assert.deepEqual(image.body, PNG);
});

test('accepts only GET and HEAD', async (t) => {
  const { base } = await fixture(t);
  const response = await fetch(`${base}/main.js`, { method: 'POST' });
  assert.equal(response.status, 405);
  assert.match(response.headers.get('allow') ?? '', /GET/);
  assert.match(response.headers.get('allow') ?? '', /HEAD/);
});

test('shutdown closes the listening server and active connections', async (t) => {
  const { base, server } = await fixture(t);
  assert.equal((await fetch(`${base}/`)).status, 200);

  await closePreviewServer(server);
  assert.equal(server.listening, false);
  await assert.rejects(fetch(`${base}/`), /fetch failed|ECONNREFUSED/i);
});


for (const scriptCount of [163, 206, 242]) {
  test(`reuses both encoded variants of a ${scriptCount}-script graph across cold navigations`, async () => {
    let calls = 0;
    const encode = { br: promisify(brotliCompress), gzip: promisify(gzip) };
    const cache = createCompressionCache({ compress: async (body, encoding) => {
      calls++;
      return encode[encoding](body);
    } });
    for (let navigation = 0; navigation < 2; navigation++) {
      for (let file = 0; file < scriptCount; file++) {
        const body = Buffer.from(`/* script-${file} */\n${'x'.repeat(1_024)}`);
        for (const encoding of ['br', 'gzip']) {
          const compressed = await cache(`/graph/${file}.js`, { mtimeMs: 1, size: body.byteLength }, body, encoding);
          const decoded = encoding === 'br' ? brotliDecompressSync(compressed) : gunzipSync(compressed);
          assert.deepEqual(decoded, body);
        }
      }
      assert.equal(calls, scriptCount * 2, 'unchanged variants must not be recompressed on the second walk');
    }
  });
}

test('default entry cap still evicts after 512 distinct variants', async () => {
  let calls = 0;
  const cache = createCompressionCache({ compress: async () => { calls++; return Buffer.from('x'); } });
  const info = { mtimeMs: 1, size: 1 }, body = Buffer.from('x');
  for (let file = 0; file < 512; file++) await cache(String(file), info, body, 'br');
  await cache('0', info, body, 'br');
  assert.equal(calls, 512);
  await cache('512', info, body, 'br');
  await cache('1', info, body, 'br');
  assert.equal(calls, 514, 'the oldest unrefreshed entry must be evicted at the real default bound');
});

test('cache refreshes LRU hits, separates file revisions and encodings, and enforces byte eviction', async () => {
  let calls = 0;
  const cache = createCompressionCache({ maxEntries: 2, maxBytes: 6,
    compress: async () => { calls++; return Buffer.from('abc'); } });
  const info = { mtimeMs: 1, size: 3 }, body = Buffer.from('abc');
  await cache('a', info, body, 'br');
  await cache('b', info, body, 'br');
  await cache('a', info, body, 'br');
  await cache('c', info, body, 'br');
  await cache('a', info, body, 'br');
  assert.equal(calls, 3);
  await cache('b', info, body, 'br');
  assert.equal(calls, 4, 'refreshed a survives while b was evicted');
  await cache('b', info, body, 'gzip');
  await cache('b', { ...info, mtimeMs: 2 }, body, 'gzip');
  await cache('b', { ...info, mtimeMs: 2, size: 4 }, Buffer.from('abcd'), 'gzip');
  assert.equal(calls, 7, 'encoding, modification and size are independent cache identities');

  let byteCalls = 0;
  const bytes = createCompressionCache({ maxEntries: 20, maxBytes: 5,
    compress: async (value) => { byteCalls++; return value; } });
  await bytes('a', info, body, 'br');
  await bytes('b', info, body, 'br');
  await bytes('b', info, body, 'br');
  assert.equal(byteCalls, 2);
  await bytes('a', info, body, 'br');
  assert.equal(byteCalls, 3, 'byte bound evicts even far below the entry bound');
  const oversized = Buffer.from('123456');
  await bytes('large', { mtimeMs: 1, size: 6 }, oversized, 'br');
  await bytes('large', { mtimeMs: 1, size: 6 }, oversized, 'br');
  assert.equal(byteCalls, 5, 'an oversized encoded body is never retained');
  await bytes('a', info, body, 'br');
  assert.equal(byteCalls, 5, 'oversized bypass does not displace a retained variant');
});

test('cache coalesces actual pending compressor calls and retries after rejection', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let calls = 0;
  const cache = createCompressionCache({ compress: async (body) => { calls++; await gate; return body; } });
  const body = Buffer.from('x'), info = { mtimeMs: 1, size: 1 };
  const first = cache('a', info, body, 'br'), second = cache('a', info, body, 'br');
  const pendingCalls = calls;
  release();
  const results = await Promise.all([first, second]);
  assert.equal(pendingCalls, 1);
  assert.strictEqual(results[0], body);
  assert.strictEqual(results[1], body);
  await cache('a', info, body, 'br');
  assert.equal(calls, 1);

  const failure = new Error('controlled compression failure');
  let attempts = 0;
  const retry = createCompressionCache({ compress: async () => { if (++attempts === 1) throw failure; return body; } });
  await assert.rejects(retry('a', info, body, 'br'), (error) => error === failure);
  assert.strictEqual(await retry('a', info, body, 'br'), body);
  assert.equal(attempts, 2);
});

test('compression cache rejects invalid limits rather than disabling its bounds', () => {
  for (const limit of [0, -1, Infinity, NaN, 1.5]) {
    assert.throws(() => createCompressionCache({ maxEntries: limit }), RangeError);
    assert.throws(() => createCompressionCache({ maxBytes: limit }), RangeError);
  }
});
