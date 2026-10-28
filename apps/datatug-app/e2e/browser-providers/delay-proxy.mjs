#!/usr/bin/env node
/**
 * Owned loopback delay proxy for the browser-provider cancellation checks.
 *
 * It forwards the real vendor request and response byte for byte; it never
 * inspects, rewrites or fabricates a vendor result body. Only a matching method
 * and path is held for a bounded delay so the browser has an in-flight request
 * to cancel. CORS preflight (OPTIONS) is never delayed.
 *
 * argv: listenPort targetOrigin delayMs matchMethod pathRegExp
 */
import { createServer, request as httpRequest } from 'node:http';

const [port, target, delayMs, matchMethod, pathRegExp] = process.argv.slice(2);
if (!port || !target) {
  console.error('usage: delay-proxy.mjs <port> <targetOrigin> <delayMs> <method> <pathRegex>');
  process.exit(2);
}
const targetUrl = new URL(target);
const pattern = pathRegExp ? new RegExp(pathRegExp) : undefined;
const delay = Number(delayMs || 0);

const server = createServer((request, response) => {
  if (request.url === '/__health') {
    response.writeHead(200, { 'content-type': 'text/plain' });
    response.end('ok');
    return;
  }
  const pathname = new URL(request.url || '/', 'http://proxy.invalid').pathname;
  const delayed =
    !!pattern && request.method === matchMethod && pattern.test(pathname);

  const forward = () => {
    const upstream = httpRequest(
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
        response.writeHead(
          upstreamResponse.statusCode || 502,
          upstreamResponse.headers,
        );
        upstreamResponse.pipe(response);
      },
    );
    upstream.on('error', (error) => {
      if (!response.headersSent)
        response.writeHead(502, { 'content-type': 'text/plain' });
      if (!response.writableEnded) response.end(`proxy upstream error: ${error.message}`);
    });
    request.on('aborted', () => upstream.destroy());
    response.on('close', () => {
      if (!response.writableEnded) upstream.destroy();
    });
    request.pipe(upstream);
  };

  if (delayed) setTimeout(forward, delay);
  else forward();
});

server.on('error', (error) => {
  console.error(`delay proxy failed: ${error.message}`);
  process.exit(1);
});
server.listen(Number(port), '127.0.0.1', () => {
  process.stdout.write(
    `delay proxy listening on ${port} -> ${target} (delay ${delay}ms for ${matchMethod} ${pathRegExp})\n`,
  );
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(() => process.exit(0)));
}
