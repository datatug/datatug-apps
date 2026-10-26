/** Real workerd, owned ephemeral loopback listener. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localWorker } from './local.mjs';
test('deployment serves SPA and first-party assets; missing CDN fixture stays 404', async () => {
  const worker = localWorker('dist/apps/querydock-deploy');
  try {
    const origin = (await worker.ready).origin;
    for (const path of ['/sql/', '/sql/duckdb', '/sql/example/1/embed']) {
      const response = await fetch(origin + path);
      assert.equal(response.status, 200);
      assert.match(
        response.headers.get('content-security-policy'),
        /connect-src 'self'; worker-src 'self'/,
      );
      assert.match(await response.text(), /<html/);
    }
    const asset =
      '/_querydock/engines/duckdb/1.33.1-dev57.0/duckdb-blocking.mjs';
    const workerAsset = await fetch(origin + asset);
    assert.equal(workerAsset.status, 200);
    assert.match(
      workerAsset.headers.get('content-security-policy'),
      /https:\/\/cdn.jsdelivr.net/,
    );
    const head = await fetch(origin + asset, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
    for (const path of [
      '/_querydock/engines/duckdb/1.33.1-dev57.0/duckdb-eh.wasm',
      '/_querydock/missing.wasm',
      '/other',
    ])
      assert.equal((await fetch(origin + path)).status, 404);
    assert.equal(
      (await fetch(origin + '/sql/', { method: 'POST' })).status,
      405,
    );
  } finally {
    await worker.dispose();
  }
});
