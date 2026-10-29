// Development-only Angular/Vite transport. No arbitrary target or credentials.
const loopbacks = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const hosts = new Set(['127.0.0.1', 'localhost', 'datatug.localhost', '[::1]']);
const prefix = '/__datatug_public_ovdb/';
// The only two public targets this transport ever names. The static e2e preview
// reuses them for its exact `x-datatug-ovdb-refused` marker (and never forwards).
const targets = Object.freeze({
  cloud: 'https://cloud.openvaultdb.com',
  demodb: 'https://ovdb.demodb.dev',
});

function admitted(req, route) {
  if (!loopbacks.has(req.socket.remoteAddress)) return false;
  const host = req.headers.host;
  if (typeof host !== 'string') return false;
  let local;
  try {
    local = new URL(`http://${host}`);
  } catch {
    return false;
  }
  if (
    !hosts.has(local.hostname) ||
    local.username ||
    local.password ||
    local.pathname !== '/' ||
    local.search ||
    local.hash ||
    local.port !== String(req.socket.localPort)
  )
    return false;
  const origin = req.headers.origin;
  if (origin !== undefined && origin !== local.origin) return false;
  if (
    req.headers['sec-fetch-site'] === 'cross-site' ||
    req.headers.authorization !== undefined ||
    req.headers.cookie !== undefined
  )
    return false;
  const path = req.url;
  if (typeof path !== 'string' || !path.startsWith(route)) return false;
  const relative = path.slice(route.length);
  if (req.method === 'GET')
    return /^\/v1\/databases\/[A-Za-z0-9_-]+$/.test(relative);
  if (
    req.method !== 'POST' ||
    origin === undefined ||
    !/^\/v1\/(?:tugql|databases\/[A-Za-z0-9_-]+\/tugql)$/.test(relative)
  )
    return false;
  return /^(?:application\/(?:json|yaml)|text\/yaml)(?:\s*;.*)?$/i.test(
    req.headers['content-type'] ?? '',
  );
}

/**
 * Offline mode (DATATUG_PUBLIC_OVDB_UPSTREAM=refuse, set by the e2e configs in fixture mode, see
 * apps/datatug-app/e2e/helpers/demodb-config.ts): nothing is ever forwarded to a public OVDB host. The request is answered
 * 403 with x-datatug-ovdb-refused, which the e2e guard counts as an escape and fails the test on. Development use is unchanged.
 */
const refuseUpstream = () => process.env.DATATUG_PUBLIC_OVDB_UPSTREAM === 'refuse';
const refusedMessage = 'Public OVDB upstream refused: this server runs in offline e2e mode (DATATUG_PUBLIC_OVDB_UPSTREAM=refuse).';

function publicProxy(route, target) {
  return {
    target,
    secure: true,
    changeOrigin: true,
    ws: false,
    followRedirects: false,
    proxyTimeout: 30_000,
    timeout: 30_000,
    bypass(req, res) {
      if (refuseUpstream()) {
        res.statusCode = 403;
        res.setHeader('x-datatug-ovdb-refused', target);
        res.end(refusedMessage);
        return req.url; // answered here: Vite never forwards it
      }
      if (admitted(req, route)) return undefined;
      res.statusCode = 403;
      res.end('Public OVDB development transport refused this request.');
      return req.url; // Vite exits here because the response is already complete.
    },
    rewrite(path) {
      return path.slice(route.length);
    },
    configure(proxy) {
      proxy.on('proxyReq', (upstream, req, res) => {
        const allowed = new Set([
          'host',
          'accept',
          'content-type',
          'content-length',
          'origin',
          'ovdb-page-snapshot',
          'ovdb-page-offset',
          'ovdb-page-limit',
          'ovdb-page-close',
        ]);
        for (const name of upstream.getHeaderNames()) {
          if (!allowed.has(name.toLowerCase())) upstream.removeHeader(name);
        }
        // IncomingMessage.close also fires for normal POST completion. Only a
        // body abort or an unfinished outgoing response signals cancellation.
        const abort = () => {
          cleanup();
          upstream.destroy();
        };
        const responseClosed = () => {
          if (!res.writableFinished) abort();
          else cleanup();
        };
        const cleanup = () => {
          req.off('aborted', abort);
          res.off('close', responseClosed);
          res.off('finish', cleanup);
        };
        req.once('aborted', abort);
        res.once('close', responseClosed);
        res.once('finish', cleanup);
      });
      proxy.on('proxyRes', (response) => {
        delete response.headers['set-cookie'];
      });
    },
  };
}

module.exports = {
  [`^${prefix}cloud(?:/|$)`]: publicProxy(
    `${prefix}cloud`,
    targets.cloud,
  ),
  [`^${prefix}demodb(?:/|$)`]: publicProxy(
    `${prefix}demodb`,
    targets.demodb,
  ),
  // Reserve the namespace: unknown target enums never fall through to the SPA.
  [`^${prefix.slice(0, -1)}(?:/|$)`]: {
    target: targets.cloud, ws: false,
    bypass(req, res) {
      res.statusCode = 403;
      res.end('Unknown public OVDB development route.');
      return req.url;
    },
  },
};

// Non-enumerable so Vite's proxy-config loader (which iterates the route keys)
// never mistakes this metadata for a third proxy route.
Object.defineProperty(module.exports, 'targets', {
  value: targets,
  enumerable: false,
});
