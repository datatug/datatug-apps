/** Real workerd, owned ephemeral loopback listener. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localWorker } from './local.mjs';
test('document CSP admits the widget and exact graph receiver while embeds stay isolated', async () => {
  const { createHandler } = await import('./serve.mjs');
  const handler = createHandler();
  const env = { ASSETS: { fetch: async () => new Response('<html></html>') } };
  for (const path of ['/', '/en/', '/ru/', '/sql/']) {
    const response = await handler.fetch(
      new Request('https://querydock.run' + path),
      env,
    );
    const policy = response.headers.get('Content-Security-Policy');
    assert.match(policy, /script-src [^;]*https:\/\/improveit.now/);
    assert.match(
      policy,
      /frame-src 'self' https:\/\/auth.sneat.co https:\/\/improveit.now/,
    );
    assert.doesNotMatch(policy, /connect-src [^;]*improveit/);
    assert.match(policy, /frame-src [^;]* https:\/\/codegrapher\.dev;/);
    assert.doesNotMatch(policy, /https:\/\/\*|['"]unsafe-eval['"]/);
  }
  const embed = await handler.fetch(
    new Request('https://querydock.run/sql/abcdefghijklmnop/3/embed'),
    env,
  );
  assert.doesNotMatch(
    embed.headers.get('Content-Security-Policy'),
    /improveit|codegrapher/,
  );
  assert.match(
    embed.headers.get('Content-Security-Policy'),
    /frame-src 'none'/,
  );
});
test('deployment serves SPA and first-party assets; missing CDN fixture stays 404', async () => {
  const worker = localWorker('dist/apps/querydock-deploy');
  try {
    const origin = (await worker.ready).origin;
    for (const path of ['/sql/', '/sql/duckdb']) {
      const response = await fetch(origin + path);
      assert.equal(response.status, 200);
      assert.match(
        response.headers.get('content-security-policy'),
        /connect-src 'self' https:\/\/identitytoolkit.googleapis.com https:\/\/securetoken.googleapis.com; worker-src 'self'/,
      );
      const policy = response.headers.get('content-security-policy');
      assert.match(
        policy,
        /script-src 'self' 'wasm-unsafe-eval' https:\/\/apis.google.com/,
      );
      assert.match(
        policy,
        /frame-src 'self' https:\/\/auth.sneat.co https:\/\/improveit.now/,
      );
      assert.match(policy, /script-src [^;]*https:\/\/improveit.now/);
      assert.doesNotMatch(policy, /\*|['"]unsafe-eval['"]/);
      assert.match(await response.text(), /<html/);
    }
    const embed = await fetch(origin + '/sql/abcdefghijklmnop/3/embed');
    assert.equal(embed.status, 200);
    const embedPolicy = embed.headers.get('content-security-policy');
    assert.match(
      embedPolicy,
      /connect-src 'self'; worker-src 'self'; frame-src 'none'/,
    );
    assert.doesNotMatch(
      embedPolicy,
      /improveit|apis.google|auth.sneat|identitytoolkit|securetoken|\*|['"]unsafe-eval['"]/,
    );
    assert.equal(embed.headers.get('x-robots-tag'), null);
    for (const path of ['/sql/embed', '/sql/embed/']) {
      const hashEmbed = await fetch(origin + path);
      assert.equal(hashEmbed.status, 200, path);
      assert.equal(
        hashEmbed.headers.get('content-security-policy'),
        embedPolicy,
        path,
      );
      assert.equal(hashEmbed.headers.get('x-robots-tag'), 'noindex', path);
      assert.match(await hashEmbed.text(), /<html/);
    }
    for (const path of ['/sql/embed/x', '/sql/embeds'])
      assert.equal((await fetch(origin + path)).status, 404, path);
    const asset =
      '/_querydock/engines/duckdb/1.33.1-dev57.0/duckdb-blocking.mjs';
    const workerAsset = await fetch(origin + asset);
    assert.equal(workerAsset.status, 200);
    assert.match(
      workerAsset.headers.get('content-security-policy'),
      /https:\/\/cdn\.jsdelivr\.net/,
    );
    assert.equal(
      workerAsset.headers.get('content-security-policy'),
      "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' https://cdn.jsdelivr.net; worker-src 'self'",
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

test('document authentication additions preserve existing intersecting and report-only policies', async () => {
  const { createHandler } = await import('./serve.mjs');
  const before = "script-src 'self'; object-src 'none', frame-ancestors 'none'";
  const handler = createHandler(['sha256-' + 'a'.repeat(43) + '=']);
  const response = await handler.fetch(
    new Request('https://querydock.run/sql/'),
    {
      ASSETS: {
        fetch: async () =>
          new Response('app', {
            headers: {
              'Content-Security-Policy': before,
              'Content-Security-Policy-Report-Only': "default-src 'none'",
            },
          }),
      },
    },
  );
  assert.ok(
    response.headers.get('Content-Security-Policy').startsWith(before + ', '),
  );
  assert.ok(
    response.headers
      .get('Content-Security-Policy')
      .includes("'sha256-" + 'a'.repeat(43) + "='"),
  );
  assert.equal(
    response.headers.get('Content-Security-Policy-Report-Only'),
    "default-src 'none'",
  );
});

test('localized homepage, examples and deliberate engine entries have exact server documents and reject unknown routes', async () => {
  const worker = localWorker('dist/apps/querydock-deploy');
  try {
    const origin = (await worker.ready).origin;
    const root = await fetch(origin + '/');
    assert.equal(root.status, 200);
    const rootHtml = await root.text();
    assert.match(rootHtml, /rel="canonical" href="https:\/\/querydock.run\/"/);
    assert.match(
      rootHtml,
      /hreflang="ru" href="https:\/\/querydock.run\/ru\/"/,
    );
    assert.match(
      rootHtml,
      /hreflang="x-default" href="https:\/\/querydock.run\/"/,
    );
    assert.match(rootHtml, /data-testid="preboot-home"/);
    assert.match(rootHtml, /Free SQL playground/);
    for (const locale of ['en', 'ru']) {
      for (const suffix of [
        '',
        'examples/',
        ...['postgres', 'sqlite', 'duckdb'].map(
          (engine) => `sql/${engine}/run/`,
        ),
      ]) {
        const path = `/${locale}/${suffix}`,
          response = await fetch(origin + path),
          html = await response.text();
        assert.equal(response.status, 200, path);
        assert.match(html, new RegExp(`<html lang="${locale}">`));
        assert.ok(
          html.includes(
            `<link rel="canonical" href="https://querydock.run${path === '/en/' ? '/' : path}">`,
          ),
        );
        assert.ok(html.includes('hreflang="en"'));
        assert.ok(html.includes('hreflang="ru"'));
        assert.ok(
          html.includes(
            `hreflang="x-default" href="https://querydock.run${suffix ? '/en/' + suffix : '/'}"`,
          ),
        );
        assert.match(html, /<noscript>/);
        if (!suffix) {
          assert.match(html, /id="querydock-first-paint"/);
          assert.match(html, /data-testid="preboot-home"/);
          assert.doesNotMatch(html, /max-width:1440px/);
        } else assert.match(html, /<querydock-root><main><h1>/);
        assert.match(html, /PostgreSQL · SQLite · DuckDB/);
        assert.match(html, /href="https:\/\/datatug.app"/);
        for (const engine of ['postgres', 'sqlite', 'duckdb'])
          assert.ok(html.includes(`href="/${locale}/sql/${engine}/"`));
        assert.doesNotMatch(html, /name="robots"[^>]*noindex/);
        assert.equal(response.headers.get('x-robots-tag'), null);
        assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
      }
    }
    for (const path of [
      '/en',
      '/ru/examples',
      '/fr/',
      '/en/unknown/',
      '/en/sql/mysql/run/',
      '/en/sql/sqlite/run/extra',
      '/sql/bogus',
      '/sql/abcdefghijklmnop/9007199254740992',
      '/sql/abcdefghijklmnop/embed',
      '/sql/abcdefghijklmnop/2/extra',
    ])
      assert.equal((await fetch(origin + path)).status, 404, path);
  } finally {
    await worker.dispose();
  }
});
