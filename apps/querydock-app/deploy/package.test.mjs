import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtemp,
  rm,
  stat,
  readFile,
  mkdir,
  writeFile,
  copyFile,
} from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { packageApp, verifyApp, files, CAP } from './package.mjs';
test('separate deployment preserves local fixture and excludes only exact pinned CDN WASM', async () => {
  const root = await mkdtemp(join(tmpdir(), 'querydock-cdn-package-'));
  const source = 'dist/apps/querydock-app/browser';
  const wasm = join(source, 'engines/duckdb/1.33.1-dev57.0/duckdb-eh.wasm');
  const before = await readFile(wasm);
  try {
    const a = await packageApp(source, join(root, 'a')),
      b = await packageApp(source, join(root, 'b'));
    assert.deepEqual(a, b);
    assert.deepEqual(await readFile(wasm), before);
    await verifyApp(source, join(root, 'a'));
    for await (const path of files(join(root, 'a/assets'))) {
      assert.ok((await stat(join(root, 'a/assets', path))).size < CAP);
      assert.deepEqual(
        await readFile(join(root, 'a/assets', path)),
        await readFile(join(root, 'b/assets', path)),
      );
    }
    await assert.rejects(packageApp(source, source), /separate/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('unexpected local WASM bytes fail closed before replacing deployment output', async () => {
  const root = await mkdtemp(join(tmpdir(), 'querydock-cdn-pin-'));
  try {
    const { mkdir, writeFile } = await import('node:fs/promises');
    const source = join(root, 'source');
    await mkdir(join(source, 'engines/duckdb/1.33.1-dev57.0'), {
      recursive: true,
    });
    await writeFile(
      join(source, 'engines/duckdb/1.33.1-dev57.0/duckdb-eh.wasm'),
      'wrong',
    );
    await mkdir(join(root, 'deploy'));
    await writeFile(join(root, 'deploy/receipt'), 'retained');
    await assert.rejects(
      packageApp(source, join(root, 'deploy')),
      /fixture mismatch/,
    );
    assert.equal(
      await readFile(join(root, 'deploy/receipt'), 'utf8'),
      'retained',
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('inline CSP hashes use browser-parsed script text across HTML edge cases', async () => {
  const root = await mkdtemp(join(tmpdir(), 'querydock-script-whitespace-'));
  try {
    const source = join(root, 'source'),
      output = join(root, 'deploy');
    const wasm = 'engines/duckdb/1.33.1-dev57.0/duckdb-eh.wasm';
    await mkdir(join(source, 'engines/duckdb/1.33.1-dev57.0'), {
      recursive: true,
    });
    await copyFile(
      join('dist/apps/querydock-app/browser', wasm),
      join(source, wasm),
    );
    const endings = [' ', '\t', '\r\n', '\f', '', '\t\n bar', '/'];
    const bodies = endings.map(
      (_, index) =>
        `window.fixture${index} = ${index};${index === 1 ? '\r\n' : '\n'}`,
    );
    const scripts = bodies
      .map(
        (body, index) =>
          `<script${index === 0 ? ' data-note="literal src= and >"' : ''}>${body}</ScRiPt${endings[index]}>`,
      )
      .join('');
    const html = `<!doctype html><html lang="en"><head><title>Fixture</title></head><body><querydock-root></querydock-root><!-- <script>excludedCommentBody()</script> --><script SRC="/external.js">excludedExternalBody()</script >${scripts}</body></html>`;
    await writeFile(join(source, 'index.html'), html);
    await writeFile(join(source, 'main-fixture.js'), '// Packaging fixture');
    await copyFile(
      'dist/apps/querydock-app/browser/sqlite3.wasm',
      join(source, 'sqlite3.wasm'),
    );
    await packageApp(source, output);
    const hashes = bodies.map(
      (body) =>
        `sha256-${createHash('sha256').update(body.replace(/\r\n?/g, '\n')).digest('base64')}`,
    );
    const workerSource = await readFile(join(output, 'worker.mjs'), 'utf8');
    const listed = JSON.parse(
      workerSource.match(/createHandler\((\[.*])\)/)[1],
    );
    assert.deepEqual(listed.slice(0, hashes.length), hashes);
    assert.equal(listed.length, hashes.length + 2);
    const { parse } = await import('parse5');
    const { inlineScriptBodies } = await import('./package.mjs');
    for (const file of ['assets/index.html', 'assets/ru/index.html']) {
      const ld = [
        ...inlineScriptBodies(
          parse(await readFile(join(output, file), 'utf8')),
        ),
      ].find((body) => body.includes('"@type":"SoftwareApplication"'));
      assert.ok(ld, file);
      assert.ok(
        listed.includes(
          `sha256-${createHash('sha256').update(ld).digest('base64')}`,
        ),
        file,
      );
    }
    assert.equal(
      await readFile(join(output, 'assets/sql/index.html'), 'utf8'),
      html.replace(
        '<head>',
        `<head><meta name="querydock-offline-version" content="${JSON.parse(await readFile(join(output, 'assets/_querydock/offline-assets.json'), 'utf8')).version}">`,
      ),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('official offline manifest binds canonical final HTML and complete first-party SQLite bytes only', async () => {
  const root = await mkdtemp(join(tmpdir(), 'querydock-offline-package-'));
  try {
    await packageApp('dist/apps/querydock-app/browser', root + '/deploy');
    const directory = root + '/deploy/assets';
    const offline = JSON.parse(
      await readFile(join(directory, '_querydock/offline-assets.json'), 'utf8'),
    );
    const ngsw = JSON.parse(
      await readFile(join(directory, 'ngsw.json'), 'utf8'),
    );
    assert.equal(ngsw.configVersion, 1);
    assert.deepEqual(ngsw.dataGroups, []);
    assert.deepEqual(ngsw.navigationUrls, []);
    assert.equal(ngsw.assetGroups.length, 1);
    assert.equal(ngsw.assetGroups[0].installMode, 'prefetch');
    assert.ok(
      offline.resources.some((item) => item.url === '/_querydock/sqlite3.wasm'),
    );
    for (const { url, sha256, bytes } of offline.resources) {
      assert.doesNotMatch(
        url,
        /\/en\/$|\/api\/|embed|example|engines\/|https:|\?/,
      );
      const physical =
        url === '/'
          ? 'index.html'
          : url === '/ru/'
            ? 'ru/index.html'
            : /^\/(en|ru)\/sql\//.test(url)
              ? url.slice(1) + 'index.html'
              : url.startsWith('/sql')
                ? 'sql/index.html'
                : url.slice(1);
      const content = await readFile(join(directory, physical));
      assert.equal(content.length, bytes, url);
      assert.equal(
        createHash('sha256').update(content).digest('hex'),
        sha256,
        url,
      );
      assert.equal(
        createHash('sha1').update(content).digest('hex'),
        ngsw.hashTable[url],
        url,
      );
      if (!url.startsWith('/_querydock/'))
        assert.match(
          content.toString(),
          new RegExp(
            `name="querydock-offline-version" content="${offline.version}"`,
          ),
        );
    }
    assert.equal(ngsw.appData.querydockOfflineVersion, offline.version);
    assert.equal(
      ngsw.hashTable['/en/'],
      undefined,
      'English canonical redirect must not become a cached 200',
    );
    assert.equal(ngsw.hashTable['/sql/embed'], undefined);
    const { createRequire } = await import('node:module');
    assert.deepEqual(
      await readFile(join(directory, 'ngsw-worker.js')),
      await readFile(
        createRequire(import.meta.url).resolve(
          '@angular/service-worker/ngsw-worker.js',
        ),
      ),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
