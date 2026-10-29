#!/usr/bin/env node
/**
 * Owned loopback delay proxy for the browser-provider cancellation checks.
 *
 * It forwards the real vendor request and response byte for byte; it never
 * inspects, rewrites or fabricates a vendor result body. Only a matching method
 * and path is held for a bounded delay so the browser has an in-flight request
 * to cancel. CORS preflight (OPTIONS) is never delayed.
 *
 * Cancellation is handled from the moment a request arrives: close/abort
 * listeners are installed BEFORE the hold, the hold timer is cleared, and a
 * request whose client went away is never forwarded at all. It therefore
 * cannot produce a vendor result after the browser cancelled the request.
 *
 * argv: listenPort targetOrigin delayMs matchMethod fixtureSelector --owner <token>
 * (the owner token is only an identity marker for teardown; it is never used
 * to route or alter traffic).
 *
 * fixtureSelector is one of the known fixture selectors in FIXTURE_SELECTORS
 * below, never a user-supplied regular expression; an unknown or missing
 * selector is refused before the server binds.
 */
import { createServer, request as httpRequest } from 'node:http';

const [, , port, target, delayMs, matchMethod, fixtureSelector] = process.argv;
const ownerAt = process.argv.indexOf('--owner');
const owner = ownerAt > 0 ? process.argv[ownerAt + 1] : '';

/**
 * The finite set of fixture selectors the browser-provider journeys use.
 * Each maps to a static matcher; nothing here compiles a dynamic expression.
 */
const FIXTURE_SELECTORS = new Map([
  ['/_find$', (pathname) => pathname.endsWith('/_find')],
  ['^/orders$', (pathname) => pathname === '/orders'],
  [
    '^/rest/v1/browser_provider_records$',
    (pathname) => pathname === '/rest/v1/browser_provider_records',
  ],
  ['^/v3/pipeline$', (pathname) => pathname === '/v3/pipeline'],
]);

if (!port || !target) {
  console.error('usage: delay-proxy.mjs <port> <targetOrigin> <delayMs> <method> <fixtureSelector> [--owner <token>]');
  process.exit(2);
}
const matchesPath = fixtureSelector
  ? FIXTURE_SELECTORS.get(fixtureSelector)
  : undefined;
if (!matchesPath) {
  // Fixed diagnostic: never echo the rejected selector back.
  console.error('delay proxy refuses an unknown fixture selector');
  process.exit(2);
}
const targetUrl = new URL(target);
const delay = Number(delayMs || 0);

/** Scoped, non-secret event line: the cancellation check reads these instead of a mock. */
function record(event, method, url) {
  const path = (() => {
    try {
      return new URL(url || '/', 'http://proxy.invalid').pathname;
    } catch {
      return String(url);
    }
  })();
  process.stdout.write(`${event} ${method} ${path} owner=${owner || 'none'}\n`);
}

const server = createServer((request, response) => {
  if (request.url === '/__health') {
    response.writeHead(200, { 'content-type': 'text/plain' });
    response.end('ok');
    return;
  }
  const pathname = new URL(request.url || '/', 'http://proxy.invalid').pathname;
  const delayed = request.method === matchMethod && matchesPath(pathname);

  let upstream;
  let timer;
  let cancelled = false;

  const cancel = (reason) => {
    if (cancelled) return;
    cancelled = true;
    if (timer) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (upstream) {
      upstream.destroy();
      upstream = undefined;
    }
    if (!response.writableEnded) {
      record(`${reason}-before-forward`, request.method || '?', request.url);
      try {
        response.destroy();
      } catch {
        // The socket is already gone; nothing to close.
      }
    }
  };

  // Installed before the hold: a browser abort during the delay must cancel
  // the timer, never let a cancelled request through afterwards.
  request.on('aborted', () => cancel('cancel'));
  request.on('error', () => cancel('cancel'));
  response.on('close', () => {
    if (!response.writableEnded) cancel('cancel');
  });

  const forward = () => {
    timer = undefined;
    if (cancelled) return;
    const outgoing = httpRequest(
      {
        hostname: targetUrl.hostname,
        port: targetUrl.port,
        method: request.method,
        path: request.url,
        headers: {
          ...request.headers,
          host: `${targetUrl.hostname}:${targetUrl.port}`,
        },
      },
      (upstreamResponse) => {
        if (cancelled) {
          upstreamResponse.destroy();
          return;
        }
        record('forward', request.method || '?', request.url);
        response.writeHead(
          upstreamResponse.statusCode || 502,
          upstreamResponse.headers,
        );
        upstreamResponse.pipe(response);
      },
    );
    upstream = outgoing;
    outgoing.on('error', (error) => {
      if (!response.headersSent)
        response.writeHead(502, { 'content-type': 'text/plain' });
      if (!response.writableEnded) response.end(`proxy upstream error: ${error.message}`);
    });
    request.pipe(outgoing);
  };

  if (delayed) timer = setTimeout(forward, delay);
  else forward();
});

server.on('error', (error) => {
  console.error(`delay proxy failed: ${error.message}`);
  process.exit(1);
});
server.listen(Number(port), '127.0.0.1', () => {
  process.stdout.write(
    `delay proxy listening on 127.0.0.1:${port} -> ${target} (delay ${delay}ms for ${matchMethod} ${fixtureSelector})\n`,
  );
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(() => process.exit(0)));
}
