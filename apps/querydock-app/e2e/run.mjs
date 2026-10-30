/** Owner: QueryDock Playwright runner. Teardown: runner finally closes server; SIGINT/SIGTERM close it too. */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
import { spawn } from 'node:child_process';
const root = resolve('dist/apps/querydock-app/browser');
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
};
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const relative =
      url.pathname === '/sql/' ||
      url.pathname === '/sql' ||
      /^\/sql\/example(?:\/.*)?$/.test(url.pathname) ||
      /^\/sql\/[A-Za-z0-9_-]{16,128}(?:\/[1-9][0-9]*)?\/?$/.test(url.pathname)
        ? 'index.html'
        : decodeURIComponent(
            url.pathname.replace(/^\/(?:_querydock|sql)\//, ''),
          );
    const path = resolve(root, relative);
    if (!path.startsWith(root + '/') || req.method !== 'GET') {
      res.writeHead(403).end();
      return;
    }
    const data = await readFile(path);
    res
      .writeHead(200, {
        'Content-Type': types[extname(path)] ?? 'application/octet-stream',
        'Cache-Control': 'no-store',
      })
      .end(data);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
console.log(
  `QueryDock test server owner=Playwright runner pid=${process.pid} origin=${origin}; teardown=runner finally/server.close`,
);
const child = spawn(
  process.execPath,
  [
    'node_modules/@playwright/test/cli.js',
    'test',
    '-c',
    'apps/querydock-app/playwright.config.ts',
    ...process.argv.slice(2),
    '--workers=1', // Keep the heavy engine matrix serial even when a fleet CI caller forwards --workers.
  ],
  { stdio: 'inherit', env: { ...process.env, QUERYDOCK_E2E_ORIGIN: origin } },
);
const stop = () => child.kill('SIGTERM');
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
try {
  process.exitCode = await new Promise((done, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => done(code ?? 1));
  });
} finally {
  server.closeAllConnections();
  await new Promise((done) => server.close(done));
  console.log(
    `QueryDock test server closed pid=${process.pid} origin=${origin}`,
  );
}
