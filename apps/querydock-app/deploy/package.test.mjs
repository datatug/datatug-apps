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
      (_, index) => `window.fixture${index} = ${index};${index === 1 ? '\r\n' : '\n'}`,
    );
    const scripts = bodies
      .map(
        (body, index) =>
          `<script${index === 0 ? ' data-note="literal src= and >"' : ''}>${body}</ScRiPt${endings[index]}>`,
      )
      .join('');
    const html = `<!doctype html><html lang="en"><head><title>Fixture</title></head><body><querydock-root></querydock-root><!-- <script>excludedCommentBody()</script> --><script SRC="/external.js">excludedExternalBody()</script >${scripts}</body></html>`;
    await writeFile(join(source, 'index.html'), html);
    await packageApp(source, output);
    const hashes = bodies.map(
      (body) =>
        `sha256-${createHash('sha256').update(body.replace(/\r\n?/g, '\n')).digest('base64')}`,
    );
    assert.equal(
      await readFile(join(output, 'worker.mjs'), 'utf8'),
      `import { createHandler } from './serve.mjs';\nexport default createHandler(${JSON.stringify(hashes)});\n`,
    );
    assert.equal(
      await readFile(join(output, 'assets/sql/index.html'), 'utf8'),
      html,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
