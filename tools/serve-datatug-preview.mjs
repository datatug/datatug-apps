// Foreground static preview for the generic offline datatug-app e2e lanes.
//
// `playwright.config.ts` builds `datatug-app:build:e2e-optimized` and then runs this file from the workspace
// root, so the browser gets one bundled, compressed app instead of the dev server's cold, unbundled module graph.
// Scripts stay unoptimized so Angular dev metadata (including `ng.getComponent`) matches development behavior.
// The build keeps the development environment and the generated build-info/license replacements, and its hidden
// script maps stay external (no inline source-map payload). This preview serves only GET/HEAD from 127.0.0.1 and
// negotiates real Brotli/gzip transfer for compressible assets, so byte measurements match production delivery.
//
// The public OVDB transport is not implemented here: the two namespaces are answered 403 with the same exact
// `x-datatug-ovdb-refused` target marker as tools/public-ovdb-proxy.cjs in offline mode, and every unknown
// namespace is refused. Nothing is ever forwarded, so a static preview can never become a live egress path.
// Explicit live lanes keep using the developer server (playwright.config.ts).
//
// Reuse mechanics from tools/serve-challenges-preview.mjs: cold SPA routes answer index.html, a missing asset
// keeps a non-HTML 404, path escapes (including symlinks) are refused, and SIGTERM/SIGINT close all connections
// so Playwright's owned foreground child settles promptly. `createPreviewServer` only builds the server; the
// CLI entry point below is the only code that binds a port.
import { createServer } from 'node:http';
import { readFile, realpath, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { brotliCompress, constants as zlibConstants, gzip } from 'node:zlib';

const require = createRequire(import.meta.url);
const publicOvdbProxy = require('./public-ovdb-proxy.cjs');

const DEFAULT_ROOT = path.resolve('dist/apps/datatug-app/browser');
const DEFAULT_PORT = 4200;
const OVDB_PREFIX = '/__datatug_public_ovdb';
const OVDB_TARGETS = publicOvdbProxy.targets ?? {
  cloud: 'https://cloud.openvaultdb.com',
  demodb: 'https://ovdb.demodb.dev',
};
const OVDB_REFUSED_MESSAGE =
  'Public OVDB upstream refused: this static e2e preview never forwards to a public OVDB host.';

const brotli = promisify(brotliCompress);
const gzipCompress = promisify(gzip);

// Standard HTTP negotiation, matching what the production CDN sends: Brotli when the client accepts it,
// gzip otherwise. Tiny bodies stay identity, and only compressible types are considered.
const COMPRESSIBLE_TYPES = new Set([
  'text/html',
  'text/plain',
  'text/css',
  'text/javascript',
  'application/javascript',
  'application/json',
  'image/svg+xml',
  'application/wasm',
]);
const COMPRESSION_MIN_BYTES = 1024;
// Compressed variants are reused across requests of a run, bounded in both entries and bytes.
const COMPRESSION_CACHE_MAX_ENTRIES = 512;
const COMPRESSION_CACHE_MAX_BYTES = 64 * 1024 * 1024;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
};

// Store ids (http-127.0.0.1:port) and table types (main.Customer) contain dots.
// Admit these actual SPA document routes without treating every absent dotted file as HTML.
function isDottedStoreDocument(req, pathname) {
  const html = String(req.headers.accept ?? '').split(',').some((part) => {
    const [type, ...parameters] = part.trim().toLowerCase().split(';');
    return type === 'text/html' && !parameters.some((p) => /^\s*q=0(?:\.0*)?\s*$/.test(p));
  });
  return req.headers['sec-fetch-dest'] === 'document' && html &&
    /^\/store\/[^/]+(?:\/project\/[^/]+\/env\/[^/]+\/db\/[^/]+\/table\/[^/]+)?\/?$/.test(pathname);
}

function isWithin(root, file) {
  return file === root || file.startsWith(`${root}${path.sep}`);
}

function send(req, res, status, body, headers = {}) {
  const bytes = Buffer.isBuffer(body) ? body : Buffer.from(body ?? '');
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': String(bytes.byteLength),
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(req.method === 'HEAD' ? undefined : bytes);
}

function ovdbNamespace(pathname) {
  if (pathname !== OVDB_PREFIX && !pathname.startsWith(`${OVDB_PREFIX}/`)) return undefined;
  const rest = pathname.slice(OVDB_PREFIX.length).replace(/^\/+/, '');
  return rest.split('/')[0];
}

function mediaType(contentType) {
  return (contentType ?? '').split(';')[0].trim().toLowerCase();
}

/** Pick Brotli when both are acceptable (the CDN default), otherwise gzip; honour q=0. */
function preferredEncoding(acceptEncoding) {
  if (!acceptEncoding) return undefined;
  const accepted = new Map();
  let wildcard;
  for (const entry of String(acceptEncoding).split(',')) {
    const [rawName, ...params] = entry.trim().toLowerCase().split(';');
    const name = rawName.trim();
    if (!name) continue;
    let quality = 1;
    for (const param of params) {
      const match = /^\s*q\s*=\s*(0(?:\.\d+)?|1(?:\.0+)?)\s*$/.exec(param);
      if (match) quality = Number(match[1]);
    }
    if (name === '*') wildcard = quality;
    else if (name === 'br' || name === 'gzip') accepted.set(name, quality);
  }
  const br = accepted.has('br') ? accepted.get('br') : (wildcard ?? 0);
  const gz = accepted.has('gzip') ? accepted.get('gzip') : (wildcard ?? 0);
  if (!(br > 0) && !(gz > 0)) return undefined;
  return br > 0 && br >= gz ? 'br' : 'gzip';
}

async function compressAsset(body, encoding) {
  return encoding === 'br'
    ? brotli(body, {
        params: {
          [zlibConstants.BROTLI_PARAM_QUALITY]: 9,
          [zlibConstants.BROTLI_PARAM_SIZE_HINT]: body.byteLength,
        },
      })
    : gzipCompress(body, { level: 9 });
}

// A local test seam for deterministic call/eviction checks, not an HTTP/CLI option.
export function createCompressionCache({
  compress = compressAsset,
  maxEntries = COMPRESSION_CACHE_MAX_ENTRIES,
  maxBytes = COMPRESSION_CACHE_MAX_BYTES,
} = {}) {
  if (!Number.isSafeInteger(maxEntries) || maxEntries < 1 ||
      !Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new RangeError('Compression cache limits must be positive safe integers');
  }
  const compressionCache = new Map();
  const compressionInFlight = new Map();
  let compressionCacheBytes = 0;
  return async function compressedBody(file, info, body, encoding) {
    const key = `${encoding}:${file}:${info.mtimeMs}:${info.size}`;
    const cached = compressionCache.get(key);
    if (cached) {
      // Refresh insertion order so the bounded map evicts the least recently used variant.
      compressionCache.delete(key);
      compressionCache.set(key, cached);
      return cached;
    }
    const pending = compressionInFlight.get(key);
    if (pending) return pending;
    const task = (async () => {
      const compressed = await compress(body, encoding);
      if (compressed.byteLength > maxBytes) return compressed;
      compressionCache.set(key, compressed);
      compressionCacheBytes += compressed.byteLength;
      while (
        compressionCache.size > 1 &&
        (compressionCache.size > maxEntries ||
          compressionCacheBytes > maxBytes)
      ) {
        const [oldKey, oldBody] = compressionCache.entries().next().value;
        compressionCache.delete(oldKey);
        compressionCacheBytes -= oldBody.byteLength;
      }
      return compressed;
    })();
    compressionInFlight.set(key, task);
    try {
      return await task;
    } finally {
      compressionInFlight.delete(key);
    }
  };
}

const compressedBody = createCompressionCache();

/**
 * Build the preview HTTP server without binding it. Tests import this and listen on an ephemeral loopback
 * port; the CLI entry point below owns the foreground process. A missing built app fails here, not on the
 * first browser navigation.
 */
export async function createPreviewServer({ root = DEFAULT_ROOT } = {}) {
  const realRoot = await realpath(path.resolve(root));
  const indexPath = await realpath(path.join(realRoot, 'index.html'));
  if (!isWithin(realRoot, indexPath)) {
    throw new Error('The preview index must stay inside the built app root');
  }
  const index = await stat(indexPath).catch(() => undefined);
  if (!index?.isFile()) {
    throw new Error(`no built app at ${realRoot}; run datatug-app:build:e2e-optimized first`);
  }

  const server = createServer(async (req, res) => {
    try {
      let pathname;
      try {
        pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://127.0.0.1').pathname);
      } catch {
        send(req, res, 400, 'Bad request');
        return;
      }

      const namespace = ovdbNamespace(pathname);
      if (namespace !== undefined) {
        // Refuse before the method check: the app's OVDB calls are POSTs too, and every method on a known
        // namespace must be counted by the guard rather than becoming a 405 without the marker.
        const target = Object.hasOwn(OVDB_TARGETS, namespace) ? OVDB_TARGETS[namespace] : undefined;
        if (target) {
          // Match tools/public-ovdb-proxy.cjs's offline refusal exactly: the e2e guard counts this header
          // as an attempted escape, and no outbound socket is opened.
          send(req, res, 403, OVDB_REFUSED_MESSAGE, { 'x-datatug-ovdb-refused': target });
        } else {
          send(req, res, 403, 'Unknown public OVDB static-preview route.');
        }
        return;
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { Allow: 'GET, HEAD', 'Content-Length': '0' }).end();
        return;
      }

      let file = path.resolve(realRoot, `.${pathname}`);
      if (!isWithin(realRoot, file)) {
        send(req, res, 403, 'Path outside the preview root');
        return;
      }

      let info = await stat(file).catch(() => undefined);
      if (!info?.isFile()) {
        // Most SPA routes have no extension. Known store/table document routes also contain dotted ids.
        // Requests for missing assets and non-document requests keep their non-HTML 404.
        if (path.extname(pathname) !== '' && !isDottedStoreDocument(req, pathname)) {
          send(req, res, 404, 'Not found', { 'X-Content-Type-Options': 'nosniff' });
          return;
        }
        file = indexPath;
        info = index;
      } else {
        // Resolve symlinks before reading: a link inside the root must not reach outside it.
        const realFile = await realpath(file).catch(() => undefined);
        if (!realFile || !isWithin(realRoot, realFile)) {
          send(req, res, 403, 'Path outside the preview root');
          return;
        }
        file = realFile;
      }

      let body;
      try {
        body = await readFile(file);
      } catch {
        send(req, res, 404, 'Not found', { 'X-Content-Type-Options': 'nosniff' });
        return;
      }
      const contentType = TYPES[path.extname(file)] ?? 'application/octet-stream';
      const compressible = COMPRESSIBLE_TYPES.has(mediaType(contentType));
      const encoding =
        compressible && body.byteLength >= COMPRESSION_MIN_BYTES
          ? preferredEncoding(req.headers['accept-encoding'])
          : undefined;
      const headers = {
        'Content-Type': contentType,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      };
      // Even an identity answer varies on Accept-Encoding for a compressible type.
      if (compressible) headers.Vary = 'Accept-Encoding';
      let payload = body;
      if (encoding) {
        payload = await compressedBody(file, info, body, encoding);
        headers['Content-Encoding'] = encoding;
      }
      headers['Content-Length'] = String(payload.byteLength);
      res.writeHead(200, headers);
      res.end(req.method === 'HEAD' ? undefined : payload);
    } catch (error) {
      if (!res.headersSent) send(req, res, 500, 'Static preview failed');
      else res.destroy();
      console.error(`datatug-preview: ${error instanceof Error ? error.message : String(error)}`);
    }
  });

  return server;
}

/** Close a preview server (and any keep-alive connections) without failing when it was never listening. */
export function closePreviewServer(server) {
  return new Promise((resolve) => {
    if (!server.listening) {
      resolve();
      return;
    }
    server.close(() => resolve());
    server.closeAllConnections?.();
  });
}

async function main() {
  const port = Number(process.env['DATATUG_E2E_PORT'] || DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error(`datatug-preview: invalid DATATUG_E2E_PORT ${String(process.env['DATATUG_E2E_PORT'])}`);
    process.exit(1);
  }
  const root = process.env['DATATUG_E2E_PREVIEW_ROOT']
    ? path.resolve(process.env['DATATUG_E2E_PREVIEW_ROOT'])
    : DEFAULT_ROOT;

  let server;
  try {
    server = await createPreviewServer({ root });
  } catch (error) {
    console.error(`datatug-preview: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }

  server.on('error', (error) => {
    console.error(`datatug-preview: ${error.message}`);
    process.exit(1);
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`datatug-preview listening on http://127.0.0.1:${String(port)} (root ${root})`);
  });

  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    server.close(() => process.exit(0));
    // Do not let a lingering keep-alive socket delay the owner's teardown.
    server.closeAllConnections?.();
    setTimeout(() => process.exit(0), 5_000).unref();
  };
  for (const event of ['SIGTERM', 'SIGINT']) process.on(event, stop);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
