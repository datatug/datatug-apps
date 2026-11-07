/** Owned acceptance-only HTTP proxy: switches between two genuine generated packages.
 * No engine response substitution; entity bytes and security headers come from the real package.
 */
import { createServer } from 'node:http';
import { cp, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { once } from 'node:events';
import { packageApp } from './package.mjs';
import { verifyPwaFrontDoor } from './pwa-probe.mjs';
import {
  localWorkerOptions,
  Miniflare,
  convertV4MiniflareOptions,
} from './local.mjs';
export async function pwaVersions() {
  let runtime,
    origin,
    active = 0,
    closed = false;
  let failures = 0;
  const artifact = resolve(
    'apps/querydock-app/e2e/fixtures/querydock-edge.mjs',
  );
  const provenance = JSON.parse(await readFile(artifact + '.json', 'utf8'));
  if (
    createHash('sha256')
      .update(await readFile(artifact))
      .digest('hex') !== provenance.sha256
  )
    throw new Error('Pinned PWA edge artifact mismatch');
  const directory = await mkdtemp(join(tmpdir(), 'querydock-pwa-'));
  const packages = ['dist/apps/querydock-deploy', join(directory, 'version-b')];
  const source = join(directory, 'build-b');
  let server;
  try {
    await cp('dist/apps/querydock-app/browser', source, { recursive: true });
    const index = join(source, 'index.html');
    await writeFile(
      index,
      (await readFile(index, 'utf8')).replace(
        '</head>',
        '<!-- offline update acceptance version B --></head>',
      ),
    );
    await packageApp(source, packages[1]);
    const options = convertV4MiniflareOptions({
      name: 'pwa-edge',
      modules: [{ type: 'ESModule', path: artifact }],
      compatibilityDate: '2026-10-26',
      host: '127.0.0.1',
      port: 0,
      serviceBindings: {
        // Request classes from Node and Miniflare's bundled undici differ. Pass
        // public API URL/init data across both boundaries, never a foreign Request.
        QUERYDOCK_APP: async (request) => {
          const app = await runtime.getWorker(`pwa-app-${active}`);
          return app.fetch(request.url, {
            method: request.method,
            headers: Object.fromEntries(request.headers),
            redirect: request.redirect,
            ...(request.body ? { body: request.body, duplex: 'half' } : {}),
          });
        },
        ASSETS: () => new Response(null, { status: 404 }),
      },
    });
    options.workers.push(
      ...packages.flatMap(
        (directory, index) =>
          localWorkerOptions(directory, `pwa-app-${index}`).workers,
      ),
    );
    // Named workers and both real asset directories share one workerd process.
    // Changing the selected version never tears down an in-flight App request.
    runtime = new Miniflare(options);
    await runtime.ready;
    server = createServer(async (request, response) => {
      let stage = 'request-bridge';
      try {
        if (
          request.method === 'POST' &&
          request.url === '/__pwa_test__/switch-version'
        ) {
          stage = 'version-switch';
          active = 1 - active;
          response.writeHead(204, { 'Cache-Control': 'no-store' });
          response.end();
          return;
        }
        // Explicit non-engine fixture: proves the official SW does not retain
        // private no-store response bodies. No SQL execution uses this.
        if (
          request.method === 'GET' &&
          [
            '/api/querydock/__pwa_private_canary',
            '/api/querydock/fiddles/pwa_private_canary01/revisions/1',
          ].includes(request.url)
        ) {
          response.writeHead(200, {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store, must-revalidate',
          });
          response.end(
            JSON.stringify({ private: 'qd_pwa_private_response_canary' }),
          );
          return;
        }
        if (!['GET', 'HEAD'].includes(request.method)) {
          response.writeHead(405);
          response.end();
          return;
        }
        const headers = new Headers();
        for (const [key, value] of Object.entries(request.headers))
          if (value !== undefined && !['host', 'connection'].includes(key))
            headers.set(key, Array.isArray(value) ? value.join(', ') : value);
        headers.delete('accept-encoding');
        const result = await runtime.dispatchFetch(
          new URL(request.url, origin).href,
          {
            method: request.method,
            headers: Object.fromEntries(headers),
            redirect: 'manual',
          },
        );
        stage = 'response-bridge';
        const outgoing = new Headers(result.headers);
        // Transport framing belongs to this owned local listener.
        for (const header of [
          'content-encoding',
          'content-length',
          'transfer-encoding',
          'connection',
        ])
          outgoing.delete(header);
        response.writeHead(result.status, Object.fromEntries(outgoing));
        if (result.body && request.method !== 'HEAD')
          Readable.fromWeb(result.body)
            .once('error', () => response.destroy())
            .pipe(response);
        else response.end();
      } catch (error) {
        // Never print exception messages/stacks or request material: they can
        // contain source text, addresses or credential-bearing headers.
        if (++failures <= 8)
          console.error(
            'PWA_PROXY_FAILURE',
            JSON.stringify({
              stage,
              category:
                error?.name === 'TypeError'
                  ? 'type-error'
                  : error?.name === 'AbortError'
                    ? 'aborted'
                    : 'unexpected-error',
              code: [
                'ERR_INVALID_URL',
                'ERR_INVALID_ARG_TYPE',
                'UND_ERR_REQ_CONTENT_LENGTH_MISMATCH',
              ].includes(error?.code)
                ? error.code
                : 'unclassified',
            }),
          );
        if (response.headersSent) response.destroy();
        else {
          response.writeHead(503, { 'Cache-Control': 'no-store' });
          response.end();
        }
      }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('Owned offline server unavailable');
    origin = `http://127.0.0.1:${address.port}`;
    const readiness = await verifyPwaFrontDoor(origin, packages[active]);
    console.log('PWA_FRONT_DOOR_READY', JSON.stringify(readiness));
    return {
      origin,
      async dispose() {
        if (closed) return;
        closed = true;
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
        try {
          await runtime?.dispose();
        } finally {
          await rm(directory, { recursive: true, force: true });
        }
      },
    };
  } catch (error) {
    server?.closeAllConnections();
    server?.close();
    try {
      await runtime?.dispose();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
    throw error;
  }
}
