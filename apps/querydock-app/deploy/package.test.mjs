import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat, readFile } from 'node:fs/promises';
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
