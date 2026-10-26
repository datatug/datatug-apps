import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  rm,
  stat,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { packageApp, verifyApp, files, CAP } from './package.mjs';
import { validateManifest } from './serve.mjs';
test('separate deterministic copies, <=8MiB addressed chunks and exact full reconstruction', async () => {
  const root = await mkdtemp(join(tmpdir(), 'querydock-package-'));
  try {
    const src = join(root, 'original');
    await mkdir(src);
    const bytes = Buffer.alloc(CAP + 137);
    for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
    await writeFile(join(src, 'engine.wasm'), bytes);
    await writeFile(join(src, 'index.html'), '<html>QueryDock</html>');
    await writeFile(join(src, 'small.js'), 'immutable source');
    const a = await packageApp(src, join(root, 'a')),
      b = await packageApp(src, join(root, 'b'));
    assert.deepEqual(a, b);
    assert.equal(a.assets.length, 1);
    assert.equal(a.assets[0].chunks.length, 4);
    assert.deepEqual(await readFile(join(src, 'engine.wasm')), bytes);
    for await (const path of files(join(root, 'a'))) {
      assert.ok((await stat(join(root, 'a', path))).size < CAP);
      assert.deepEqual(
        await readFile(join(root, 'a', path)),
        await readFile(join(root, 'b', path)),
      );
    }
    const reversed = structuredClone(a);
    reversed.assets[0].chunks.reverse();
    await writeFile(join(root, 'a/manifest.json'), JSON.stringify(reversed));
    await assert.rejects(
      verifyApp(src, join(root, 'a')),
      /Reconstruction mismatch/,
    );
    await writeFile(join(root, 'a/manifest.json'), JSON.stringify(a));
    const chunk = join(root, 'a/assets', a.assets[0].chunks[0].path);
    await writeFile(chunk, 'corrupt');
    await assert.rejects(verifyApp(src, join(root, 'a')), /Chunk mismatch/);
    await assert.rejects(packageApp(src, src), /separate/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
test('manifest bounds exclude arbitrary upstreams, traversal, wrong totals and excessive entries', () => {
  for (const value of [
    null,
    { version: 2, assets: [] },
    { version: 1, assets: Array(17).fill({}) },
  ])
    assert.throws(() => validateManifest(value));
  const sha256 = 'a'.repeat(64),
    chunk = { path: `/_querydock/_chunks/${sha256}.bin`, length: 1, sha256 };
  const valid = {
    version: 1,
    assets: [
      { url: '/_querydock/engine.wasm', length: 1, sha256, chunks: [chunk] },
    ],
  };
  assert.equal(validateManifest(valid), valid);
  for (const patch of [
    { url: 'https://other.test/a' },
    { url: '/_querydock/../secret' },
    { length: 2 },
    { chunks: [{ ...chunk, path: '/secret' }] },
    { chunks: [{ ...chunk, length: 9 * 1024 ** 2 }] },
  ])
    assert.throws(() =>
      validateManifest({
        version: 1,
        assets: [{ ...valid.assets[0], ...patch }],
      }),
    );
});
