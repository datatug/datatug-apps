import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { verifyPwaFrontDoor } from './pwa-probe.mjs';
const origin = 'http://127.0.0.1:4173';
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'pwa-readiness-contract-'));
  await mkdir(join(directory, 'assets/sql'), { recursive: true });
  const html = `<html><head><meta name="querydock-offline-version" content="${'a'.repeat(64)}"></head><querydock-root></querydock-root></html>`;
  await writeFile(join(directory, 'assets/sql/index.html'), html);
  const controls = new Map([
    ['/ngsw.json', ['application/json', '{"configVersion":1}']],
    ['/ngsw-worker.js', ['text/javascript', '// official fixture bytes']],
    ['/safety-worker.js', ['text/javascript', '// safety fixture bytes']],
  ]);
  for (const [path, [, bytes]] of controls)
    await writeFile(join(directory, 'assets', path.slice(1)), bytes);
  const fetcher = async (url, init) => {
    assert.equal(typeof url, 'string');
    assert.equal(init.redirect, 'manual');
    const path = new URL(url).pathname;
    if (path === '/en/')
      return new Response(null, {
        status: 308,
        headers: { Location: origin + '/' },
      });
    if (path === '/sql/')
      return new Response(html, {
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    const control = controls.get(path);
    assert.ok(control);
    return new Response(control[1], {
      headers: {
        'Content-Type': control[0],
        'Cache-Control': 'no-cache',
        'Content-Security-Policy': "script-src 'self'; worker-src 'none'",
      },
    });
  };
  return {
    directory,
    fetcher,
    controls,
    dispose: () => rm(directory, { recursive: true, force: true }),
  };
}
test('readiness requires the canonical redirect, real app HTML and every exact control before browsers', async () => {
  const setup = await fixture();
  try {
    assert.deepEqual(
      await verifyPwaFrontDoor(origin, setup.directory, setup.fetcher),
      { canonicalAlias: 308, appDocument: 200, exactControls: 3 },
    );
  } finally {
    await setup.dispose();
  }
});
test('a swallowed proxy503 fails immediately at the alias with no browser or later requests', async () => {
  const setup = await fixture();
  let requests = 0;
  try {
    await assert.rejects(
      verifyPwaFrontDoor(origin, setup.directory, async () => {
        requests++;
        return new Response(null, { status: 503 });
      }),
      /canonical-alias; status=503/,
    );
    assert.equal(requests, 1);
  } finally {
    await setup.dispose();
  }
});
test('HTML fallback or altered control bytes cannot satisfy readiness despite successful status', async () => {
  const setup = await fixture();
  try {
    for (const bad of [
      new Response('<html>fallback</html>', {
        headers: { 'Content-Type': 'text/html' },
      }),
      new Response('// different bytes', {
        headers: { 'Content-Type': 'text/javascript' },
      }),
    ]) {
      await assert.rejects(
        verifyPwaFrontDoor(origin, setup.directory, (url, init) =>
          new URL(url).pathname === '/ngsw-worker.js'
            ? bad.clone()
            : setup.fetcher(url, init),
        ),
        /official-control/,
      );
    }
  } finally {
    await setup.dispose();
  }
});
