/** Owns two actual Workers, cross-origin parent and Playwright. No live API/auth. */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { localWorker, Miniflare, convertV4MiniflareOptions } from './local.mjs';
const artifact = resolve('apps/querydock-app/e2e/fixtures/querydock-edge.mjs');
const provenance = JSON.parse(await readFile(artifact + '.json', 'utf8'));
if (
  createHash('sha256')
    .update(await readFile(artifact))
    .digest('hex') !== provenance.sha256
)
  throw new Error('Pinned edge artifact mismatch');
const app = localWorker('dist/apps/querydock-deploy');
let edge, child, parent;
let stopped = false;
const stop = () => {
  stopped = true;
  child?.kill('SIGTERM');
};
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
try {
  await app.ready;
  edge = new Miniflare(
    convertV4MiniflareOptions({
      modules: [{ type: 'ESModule', path: artifact }],
      compatibilityDate: '2026-10-26',
      host: '127.0.0.1',
      port: 0,
      serviceBindings: {
        QUERYDOCK_APP: (request) => app.dispatchFetch(request),
        ASSETS: () => new Response(null, { status: 404 }),
      },
    }),
  );
  const origin = (await edge.ready).origin;
  parent = createServer((request, response) => {
    const path =
      new URL(request.url, 'http://localhost').searchParams.get('path') ??
      '/sql/abcdefghijklmnop/3/embed';
    const src = new URL(path, origin);
    if (src.origin !== origin) {
      response.writeHead(400).end();
      return;
    }
    const escaped = src.href
      .replaceAll('&', '&amp;')
      .replaceAll('"', '&quot;')
      .replaceAll('<', '&lt;');
    response
      .writeHead(200, {
        'Content-Type': 'text/html',
        'Cache-Control': 'no-store',
      })
      .end(
        `<html><head><style>body{margin:0}iframe{width:min(100%,390px);border:0}</style></head><body><h1>Cross-origin host</h1><iframe title="QueryDock fixture" src="${escaped}" width="390" height="800"></iframe></body></html>`,
      );
  });
  await new Promise((done) => parent.listen(0, '127.0.0.1', done));
  const parentOrigin = `http://localhost:${parent.address().port}`;
  if (stopped) throw new Error('Interrupted');
  console.log(
    `Embed owner=${process.pid} app+edge Workers; parent=${parentOrigin} edge=${origin}`,
  );
  child = spawn(
    process.execPath,
    [
      'node_modules/@playwright/test/cli.js',
      'test',
      '-c',
      'apps/querydock-app/playwright.config.ts',
      'embed.spec.ts',
      '--workers=1',
      ...process.argv.slice(2),
    ],
    {
      stdio: 'inherit',
      env: {
        ...process.env,
        QUERYDOCK_E2E_ORIGIN: origin,
        QUERYDOCK_EMBED_PARENT: parentOrigin,
        QUERYDOCK_WORKER_PREVIEW: '1',
        QUERYDOCK_E2E_ARTIFACTS: resolve(
          'coverage/apps/querydock-embed/results',
        ),
      },
    },
  );
  process.exitCode = await new Promise((done, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => done(code ?? 1));
  });
} finally {
  process.removeListener('SIGINT', stop);
  process.removeListener('SIGTERM', stop);
  if (parent)
    await new Promise((done) => {
      parent.close(done);
      parent.closeAllConnections();
    });
  await edge?.dispose();
  await app.dispose();
  console.log(`Embed owner=${process.pid}: parent and both Workers disposed`);
}
