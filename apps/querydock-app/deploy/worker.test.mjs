/** Owned ephemeral loopback workerd instances. Every test disposes in finally. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { localWorker, Miniflare, convertV4MiniflareOptions } from './local.mjs';
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const served = resolve('apps/querydock-app/deploy/serve.mjs');
const payload = Buffer.alloc(1024 * 1024, 42);
const chunk = {
  path: `/_querydock/_chunks/${sha(payload)}.bin`,
  length: payload.length,
  sha256: sha(payload),
};
const manifest = {
  version: 1,
  assets: [
    {
      url: '/_querydock/engine.wasm',
      length: payload.length * 64,
      sha256: sha(Buffer.alloc(payload.length * 64, 42)),
      chunks: Array(64).fill(chunk),
    },
  ],
};
async function fixture() {
  return new Miniflare(
    convertV4MiniflareOptions({
      host: '127.0.0.1',
      port: 0,
      compatibilityDate: '2026-10-26',
      compatibilityFlags: ['enable_request_signal'],
      modules: [
        {
          type: 'ESModule',
          path: resolve('apps/querydock-app/deploy/fixture.mjs'),
          contents: `
      import {createHandler} from './serve.mjs';
      const base=${JSON.stringify(manifest)}; const counts={};
      export default {async fetch(req,env,ctx){
        const url=new URL(req.url), mode=url.searchParams.get('mode')||'normal';
        if(url.pathname==='/stats')return Response.json(counts);
        const entry=structuredClone(base);
        if(mode==='reorder')entry.assets[0].sha256='0'.repeat(64);
        let n=0; const state=counts[mode]={read:0,fetch:0,cancel:0,aborts:0};
        req.signal.addEventListener('abort',()=>{state.aborts++},{once:true});
        const assets={async fetch(r){
          state.fetch++; n++;
          if(mode==='missing'&&n===2)return new Response(null,{status:404});
          let length=${payload.length};
          if(mode==='short'&&n===2)length--;
          if(mode==='extra'&&n===2)length++;
          let offset=0;
          return new Response(new ReadableStream({
            pull(controller){
              if(offset===length){controller.close();return;}
              const size=Math.min(65536,length-offset); const b=new Uint8Array(size).fill(mode==='corrupt'&&n===2?43:42);
              offset+=size;state.read+=size;controller.enqueue(b);
            },cancel(){state.cancel++}
          }),{headers:{'X-Chunk-Private':'must-not-leak','Content-Type':'wrong/type'}});
        }};
        return createHandler(entry).fetch(req,{ASSETS:assets},ctx);
      }};`,
        },
        {
          type: 'ESModule',
          path: served,
          contents: await readFile(served, 'utf8'),
        },
      ],
    }),
  );
}
test('actual workerd: full stream, strong ETag, GET/HEAD/conditions/range/method and no chunk header leak', async () => {
  const mf = await fixture();
  try {
    const url = new URL('/_querydock/engine.wasm', await mf.ready);
    const response = await fetch(url, {
      headers: { 'Accept-Encoding': 'identity' },
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/wasm');
    assert.equal(response.headers.get('x-chunk-private'), null);
    assert.equal(response.headers.get('accept-ranges'), null);
    assert.equal(
      response.headers.get('content-length'),
      String(payload.length * 64),
    );
    assert.equal(
      sha(Buffer.from(await response.arrayBuffer())),
      manifest.assets[0].sha256,
    );
    const etag = response.headers.get('etag');
    assert.match(etag, /^"sha256-[a-f0-9]{64}"$/);
    assert.match(response.headers.get('cache-control'), /immutable/);
    for (const method of ['GET', 'HEAD']) {
      const unchanged = await fetch(url, {
        method,
        headers: { 'If-None-Match': `"other", W/${etag}` },
      });
      assert.equal(unchanged.status, 304);
      assert.equal((await unchanged.arrayBuffer()).byteLength, 0);
    }
    const head = await fetch(url, { method: 'HEAD' });
    assert.equal(
      head.headers.get('content-length'),
      String(payload.length * 64),
    );
    assert.equal((await head.arrayBuffer()).byteLength, 0);
    assert.equal(
      (await fetch(url, { headers: { 'If-Match': '"wrong"' } })).status,
      412,
    );
    assert.equal((await fetch(url, { method: 'POST' })).status, 405);
    const range = await fetch(url, { headers: { Range: 'bytes=0-1' } });
    assert.equal(range.status, 200);
    assert.equal((await range.arrayBuffer()).byteLength, payload.length * 64);
    assert.equal((await fetch(new URL(chunk.path, url))).status, 404);
  } finally {
    await mf.dispose();
  }
});
test('actual workerd: missing, corrupt, short, extra and whole-digest mismatch cannot complete', async () => {
  const mf = await fixture();
  try {
    for (const mode of ['missing', 'corrupt', 'short', 'extra', 'reorder']) {
      let received = 0;
      await assert.rejects(
        async () => {
          const res = await fetch(
            new URL(`/_querydock/engine.wasm?mode=${mode}`, await mf.ready),
          );
          for await (const bytes of res.body) received += bytes.length;
        },
        undefined,
        mode,
      );
      assert.ok(
        received < manifest.assets[0].length,
        `${mode} must withhold final byte`,
      );
    }
  } finally {
    await mf.dispose();
  }
});
test('actual workerd: concurrent streams have isolated hashes; backpressure and cancellation stop upstream', async () => {
  const mf = await fixture();
  try {
    const origin = await mf.ready;
    const results = await Promise.all(
      ['one', 'two'].map(async (mode) =>
        sha(
          Buffer.from(
            await (
              await fetch(
                new URL(`/_querydock/engine.wasm?mode=${mode}`, origin),
              )
            ).arrayBuffer(),
          ),
        ),
      ),
    );
    assert.deepEqual(results, [
      manifest.assets[0].sha256,
      manifest.assets[0].sha256,
    ]);
    const response = await fetch(
      new URL('/_querydock/engine.wasm?mode=cancel', origin),
    );
    const stats = () => fetch(new URL('/stats', origin)).then((r) => r.json());
    const before = (await stats()).cancel;
    assert.ok(
      before.fetch < 64,
      'unconsumed response must not prefetch all chunks',
    );
    await response.body.cancel();
    let after;
    for (let n = 0; n < 50; n++) {
      after = (await stats()).cancel;
      if (after.cancel > 0) break;
      await new Promise((done) => setTimeout(done, 10));
    }
    assert.ok(
      after.cancel > 0,
      'reader cancellation must reach current upstream',
    );
    assert.ok(
      after.fetch < 64,
      'cancelled response must not fetch remaining chunks',
    );
  } finally {
    await mf.dispose();
  }
});
test('actual full-size pinned DuckDB asset and app/SPA are served by ASSETS in workerd', async () => {
  const directory = 'dist/apps/querydock-deploy';
  const manifest = JSON.parse(
    await readFile(resolve(directory, 'manifest.json'), 'utf8'),
  );
  const asset = manifest.assets.find((a) => a.url.endsWith('duckdb-eh.wasm'));
  assert.ok(asset);
  assert.equal(asset.length, 35913747);
  const mf = localWorker(directory);
  try {
    const response = await fetch(new URL(asset.url, await mf.ready));
    const hash = createHash('sha256');
    let length = 0;
    for await (const bytes of response.body) {
      hash.update(bytes);
      length += bytes.length;
    }
    assert.equal(length, asset.length);
    assert.equal(hash.digest('hex'), asset.sha256);
    for (const path of ['/sql/', '/sql/saved/example']) {
      const app = await fetch(new URL(path, await mf.ready));
      assert.equal(app.status, 200);
      assert.match(await app.text(), /<querydock-root/);
    }
    assert.equal(
      (await fetch(new URL('/_querydock/missing.wasm', await mf.ready))).status,
      404,
    );
  } finally {
    await mf.dispose();
  }
});

test('actual workerd: incoming request abort fires native signal and cancels upstream', async () => {
  const mf = await fixture();
  const controller = new AbortController();
  try {
    const origin = await mf.ready;
    const response = await fetch(
      new URL('/_querydock/engine.wasm?mode=incoming-abort', origin),
      {
        signal: controller.signal,
        headers: { 'Accept-Encoding': 'identity' },
      },
    );
    assert.equal(response.status, 200);
    controller.abort();
    await assert.rejects(response.arrayBuffer(), { name: 'AbortError' });
    let state;
    for (let n = 0; n < 100; n++) {
      state = (await (await fetch(new URL('/stats', origin))).json())[
        'incoming-abort'
      ];
      if (state.aborts === 1 && state.cancel > 0) break;
      await new Promise((done) => setTimeout(done, 10));
    }
    assert.equal(
      state.aborts,
      1,
      'real incoming Request.signal must fire; body cancellation alone is insufficient',
    );
    assert.ok(
      state.cancel > 0,
      'incoming abort must cancel the current upstream reader',
    );
    assert.ok(
      state.fetch < 64,
      'incoming abort must stop remaining chunk fetches',
    );
  } finally {
    controller.abort();
    await mf.dispose();
  }
});
