// Foreground static preview owned by the Challenge Execution Task 4 Playwright lane.
//
// The suite runs the real built SPA (dist/apps/datatug-app/browser) so the browser gets the bundled
// challenge worker and @sqlite.org/sqlite-wasm bytes, never a dev-server transform. It serves only
// GET/HEAD from 127.0.0.1, answers a cold SPA route with index.html, and refuses an unknown asset
// (a missing .js/.wasm file must not become HTML). The owner (Playwright's webServer) stops it with
// SIGTERM/SIGINT; reuseExistingServer is false in the lane config.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve('dist/apps/datatug-app/browser');
const port = Number(process.env['DATATUG_CHALLENGE_E2E_PORT'] || 19377);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(`challenges-preview: invalid DATATUG_CHALLENGE_E2E_PORT ${String(process.env['DATATUG_CHALLENGE_E2E_PORT'])}`);
  process.exit(1);
}

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

try {
  const index = await stat(path.join(root, 'index.html'));
  if (!index.isFile()) throw new Error('index.html is not a file');
} catch {
  console.error(`challenges-preview: no built app at ${root}; run the production build first`);
  process.exit(1);
}

const server = createServer(async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' }).end();
    return;
  }
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://127.0.0.1').pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  let file = path.resolve(root, `.${pathname}`);
  if (file !== root && !file.startsWith(`${root}${path.sep}`)) {
    res.writeHead(403).end();
    return;
  }
  try {
    if (!(await stat(file)).isFile()) throw new Error('not a file');
  } catch {
    // A cold SPA route has no extension: answer the app shell. An absent asset keeps its 404.
    if (path.extname(file) !== '') {
      res.writeHead(404, { 'cache-control': 'no-store' }).end();
      return;
    }
    file = path.join(root, 'index.html');
  }
  try {
    const body = await readFile(file);
    res
      .writeHead(200, {
        'Content-Type': types[path.extname(file)] ?? 'application/octet-stream',
        'Content-Length': String(body.byteLength),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      })
      .end(req.method === 'HEAD' ? undefined : body);
  } catch {
    res.writeHead(404, { 'cache-control': 'no-store' }).end();
  }
});

server.on('error', (error) => {
  console.error(`challenges-preview: ${error.message}`);
  process.exit(1);
});
server.listen(port, '127.0.0.1', () => {
  console.log(`challenges-preview listening on http://127.0.0.1:${String(port)} (root ${root})`);
});
for (const event of ['SIGTERM', 'SIGINT']) {
  process.on(event, () => {
    server.close(() => process.exit(0));
    // Do not let a lingering keep-alive socket delay the owner's teardown.
    server.closeAllConnections?.();
  });
}
