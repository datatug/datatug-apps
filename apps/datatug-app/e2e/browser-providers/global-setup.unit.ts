import assert from 'node:assert/strict';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { test } from 'node:test';
import { rawRequest } from './global-setup.ts';

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

type Handler = (request: IncomingMessage, response: ServerResponse) => void;

async function start(handler: Handler): Promise<{ url: string; server: Server }> {
  const server = createServer(handler);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string', 'the probe server has a port');
  return { url: `http://127.0.0.1:${address.port}/probe`, server };
}

async function stop(server: Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

type Outcome =
  | { readonly kind: 'resolved'; readonly value: unknown }
  | { readonly kind: 'rejected'; readonly error: unknown }
  | { readonly kind: 'unsettled' };

/**
 * A bounded race, so the regression fails promptly against an implementation
 * that never settles instead of hanging the whole unit suite. It observes the
 * promise the product really settles; it does not reimplement the request.
 */
async function settleWithin(
  request: Promise<unknown>,
  boundMs: number,
): Promise<Outcome> {
  const settled: Promise<Outcome> = request.then(
    (value) => ({ kind: 'resolved', value }),
    (error) => ({ kind: 'rejected', error }),
  );
  return Promise.race([
    settled,
    sleep(boundMs).then((): Outcome => ({ kind: 'unsettled' })),
  ]);
}

test('rawRequest rejects a response that stalls after complete headers within its deadline', async () => {
  const { url, server } = await start((_request, response) => {
    response.writeHead(200, {
      'content-length': '64',
      'content-type': 'text/plain',
    });
    response.write('partial');
  });
  try {
    let settlements = 0;
    const request = rawRequest(
      url,
      'GET',
      { origin: 'http://127.0.0.1:19200' },
      250,
    );
    request.then(
      () => (settlements += 1),
      () => (settlements += 1),
    );
    const outcome = await settleWithin(request, 2_000);
    assert.equal(
      outcome.kind,
      'rejected',
      'a body that stalls after its headers must fail, not hang',
    );
    assert.ok(
      outcome.kind !== 'rejected' || outcome.error instanceof Error,
      'the failure is a real Error',
    );
    await sleep(200);
    assert.equal(settlements, 1, 'the request settles exactly once');
  } finally {
    await stop(server);
  }
});

test('rawRequest rejects a response whose headers never arrive within its deadline', async () => {
  const { url, server } = await start(() => {
    // Accept the connection and never write a status line or headers.
  });
  try {
    let settlements = 0;
    const request = rawRequest(url, 'GET', {}, 250);
    request.then(
      () => (settlements += 1),
      () => (settlements += 1),
    );
    const outcome = await settleWithin(request, 2_000);
    assert.equal(
      outcome.kind,
      'rejected',
      'a response that never starts must fail within the deadline',
    );
    await sleep(200);
    assert.equal(settlements, 1, 'the request settles exactly once');
  } finally {
    await stop(server);
  }
});

test('rawRequest rejects a body truncated mid-flight instead of waiting for its deadline', async () => {
  const { url, server } = await start((request, response) => {
    response.writeHead(200, {
      'content-length': '64',
      'content-type': 'text/plain',
    });
    response.write('partial', () => request.socket.destroy());
  });
  try {
    let settlements = 0;
    // The deadline is deliberately long: a truncated body must be reported
    // from the aborted response itself, not merely time out later.
    const request = rawRequest(url, 'GET', {}, 10_000);
    request.then(
      () => (settlements += 1),
      () => (settlements += 1),
    );
    const outcome = await settleWithin(request, 3_000);
    assert.equal(
      outcome.kind,
      'rejected',
      'a truncated response must fail before the long deadline',
    );
    await sleep(200);
    assert.equal(settlements, 1, 'the request settles exactly once');
  } finally {
    await stop(server);
  }
});

test('rawRequest still resolves a complete response', async () => {
  const { url, server } = await start((_request, response) => {
    response.writeHead(200, {
      'content-length': '2',
      'content-type': 'text/plain',
      'x-probe': 'complete',
    });
    response.end('ok');
  });
  try {
    const response = await rawRequest(url, 'GET', {}, 2_000);
    assert.equal(response.status, 200);
    assert.equal(response.headers['x-probe'], 'complete');
  } finally {
    await stop(server);
  }
});
