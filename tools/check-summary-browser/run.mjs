import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { browserConfig, readyConfig, readyFile } from './config.mjs';
if (process.env.DATATUG_SUMMARY_HARNESS_START !== '1')
  throw new Error(
    'Build/audit only: root must explicitly authorize frontend startup with DATATUG_SUMMARY_HARNESS_START=1 after backend readiness and ownership are established.',
  );
const ready = await readyConfig();
const health = await fetch(new URL('/healthz', ready.apiBase), {
  signal: AbortSignal.timeout(5000),
});
if (!health.ok) throw new Error('The root-owned real backend is not ready');
const output = path.resolve('dist/tools/check-summary-browser');
const audit = JSON.parse(
  await readFile(path.join(output, 'ag-free-audit.json'), 'utf8'),
);
if (
  audit.schemaVersion !== 1 ||
  !audit.modules?.length ||
  !audit.files?.length ||
  audit.modules.some((id) => /ag[-_](grid|charts)/i.test(id))
)
  throw new Error('Missing complete AG-free build audit');
const assets = new Map();
for (const file of audit.files) {
  const absolute = path.resolve(output, file.path);
  if (!absolute.startsWith(output + path.sep))
    throw new Error('Invalid audited asset path');
  const bytes = await readFile(absolute);
  if (createHash('sha256').update(bytes).digest('hex') !== file.sha256)
    throw new Error('Asset changed after dependency audit');
  assets.set('/' + file.path.replaceAll(path.sep, '/'), bytes);
}
const owner =
  'DataTug Everywhere root Codex session wb-20261025T130736.597785000Z';
await mkdir('coverage/check-summary-browser', { recursive: true });
const resourcePath = `coverage/check-summary-browser/resources-${process.pid}.json`;
const latestResourcePath = 'coverage/check-summary-browser/resources.json';
const resource = {
  owner,
  frontendOrigin: ready.frontendOrigin,
  pid: process.pid,
  readyFile,
  teardown: `Verify PID ${process.pid} owns 127.0.0.1:18491, then kill -TERM ${process.pid}; runner forwards SIGINT to Playwright and closes its listener in finally. Outer WB interruption alone is not a teardown receipt.`,
  started: false,
};
await writeFile(resourcePath, JSON.stringify(resource, null, 2));
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
};
const server = createServer((req, res) => {
  if (req.method !== 'GET') {
    res.writeHead(405).end();
    return;
  }
  let pathname;
  try {
    pathname = decodeURIComponent(
      new URL(req.url, ready.frontendOrigin).pathname,
    );
  } catch {
    res.writeHead(400).end();
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (pathname === '/harness-config.json') {
    res
      .writeHead(200, { 'Content-Type': 'application/json' })
      .end(JSON.stringify(browserConfig(ready)));
    return;
  }
  const asset = assets.get(pathname);
  if (asset) {
    res
      .writeHead(200, {
        'Content-Type':
          types[path.extname(pathname)] || 'application/octet-stream',
      })
      .end(asset);
    return;
  }
  if (path.extname(pathname)) {
    res.writeHead(404).end();
    return;
  }
  res
    .writeHead(200, { 'Content-Type': 'text/html' })
    .end(assets.get('/index.html'));
});
let child;
const stop = () => child?.kill('SIGINT');
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
try {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(18491, '127.0.0.1', resolve);
  });
  resource.started = true;
  await writeFile(resourcePath, JSON.stringify(resource, null, 2));
  await writeFile(latestResourcePath, JSON.stringify(resource, null, 2));
  child = spawn(
    process.execPath,
    [
      path.resolve('node_modules/@playwright/test/cli.js'),
      'test',
      '-c',
      'tools/check-summary-browser/playwright.config.ts',
    ],
    { stdio: 'inherit', env: process.env },
  );
  const code = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => resolve(signal ? 130 : (code ?? 1)));
  });
  process.exitCode = code;
} finally {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  const stopped = JSON.stringify(
    { ...resource, stoppedAt: new Date().toISOString(), running: false },
    null,
    2,
  );
  await writeFile(resourcePath, stopped);
  if (resource.started) await writeFile(latestResourcePath, stopped);
  process.removeListener('SIGINT', stop);
  process.removeListener('SIGTERM', stop);
}
