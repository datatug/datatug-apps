import assert from 'node:assert/strict';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { test } from 'node:test';
import { inspect } from 'node:util';
import {
  LibsqlStatementError,
  libsqlRowValues,
  libsqlStatement,
} from './libsql-fixture.ts';

const TOKEN = 'run-only-libsql-token-that-must-never-leak';
const PRIVATE_BODY_TEXT = 'SYNTH-PRIV-9f3a2b';
const PRIVATE_SQL_TEXT = 'PRIVATE-SQL-7c1d9e';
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
  return { url: `http://127.0.0.1:${address.port}`, server };
}

async function stop(server: Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

/** A complete Hrana v3 pipeline reply carrying one native row. */
function pipelineBody(): unknown {
  return {
    baton: null,
    results: [
      {
        type: 'ok',
        response: {
          type: 'execute',
          result: {
            cols: [{ name: '__dalgo_key' }, { name: 'title' }],
            rows: [
              [
                { type: 'integer', value: '7' },
                { type: 'text', value: 'Seven' },
              ],
            ],
            affected_row_count: 0,
          },
        },
      },
      { type: 'ok', response: { type: 'close' } },
    ],
  };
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

/**
 * Every printable representation of a rejection: Node's inspection output, the
 * message, and the whole `cause` chain. A safe fixture diagnostic must not
 * contain private synthetic text in any of them.
 */
function printableDiagnostics(error: unknown): string {
  const parts: string[] = [
    inspect(error, { depth: Infinity, showHidden: true }),
  ];
  if (error instanceof Error)
    parts.push(error.message, String(error.stack ?? ''));
  let cause: unknown = error instanceof Error ? error.cause : undefined;
  for (let depth = 0; depth < 8 && cause !== undefined; depth += 1) {
    parts.push(inspect(cause, { depth: Infinity, showHidden: true }));
    if (cause instanceof Error)
      parts.push(cause.message, String(cause.stack ?? ''));
    cause = cause instanceof Error ? cause.cause : undefined;
  }
  return parts.join('\n');
}

for (const reply of ['malformed', 'in-band'] as const) {
  test(`libsqlStatement keeps private diagnostics out of a ${reply} reply failure`, async () => {
    const privateText = `${PRIVATE_BODY_TEXT} ${PRIVATE_SQL_TEXT} ${TOKEN}`;
    const { url, server } = await start((_request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(reply === 'malformed'
        ? `${JSON.stringify(privateText)} broken JSON`
        : JSON.stringify({ results: [{ type: 'error', error: { message: privateText } }] }));
    });
    try {
      await assert.rejects(libsqlStatement(url, TOKEN, PRIVATE_SQL_TEXT, [], true), (error: unknown) => {
        assert.ok(error instanceof LibsqlStatementError);
        const diagnostic = printableDiagnostics(error);
        for (const secret of [TOKEN, PRIVATE_BODY_TEXT, PRIVATE_SQL_TEXT, url])
          assert.equal(diagnostic.includes(secret), false);
        return true;
      });
    } finally {
      await stop(server);
    }
  });
}

test('libsqlStatement rejects a response whose headers never arrive within its deadline', async () => {
  const { url, server } = await start(() => {
    // Accept the connection and never write a status line or headers.
  });
  try {
    let settlements = 0;
    const statement = libsqlStatement(url, TOKEN, 'SELECT 1', [], true, {
      deadlineMs: 250,
    });
    statement.then(
      () => (settlements += 1),
      () => (settlements += 1),
    );
    const outcome = await settleWithin(statement, 2_000);
    assert.equal(
      outcome.kind,
      'rejected',
      'a stalled header exchange must fail within the deadline, not hang',
    );
    assert.ok(outcome.kind !== 'rejected' || outcome.error instanceof Error);
    assert.ok(
      outcome.kind !== 'rejected' ||
        outcome.error instanceof LibsqlStatementError,
      'the timeout is reported as a fixed fixture diagnostic',
    );
    assert.ok(
      outcome.kind !== 'rejected' ||
        (outcome.error as LibsqlStatementError).failure === 'deadline',
      'the failure is classified as a deadline',
    );
    assert.ok(
      outcome.kind !== 'rejected' ||
        (outcome.error instanceof Error && outcome.error.cause === undefined),
      'no arbitrary abort error is attached as a cause',
    );
    assert.ok(
      outcome.kind !== 'rejected' ||
        !String((outcome.error as Error).message).includes(TOKEN),
      'a failure never repeats the token',
    );
    await sleep(200);
    assert.equal(settlements, 1, 'the statement settles exactly once');
  } finally {
    await stop(server);
  }
});

test('libsqlStatement rejects a body that stalls after complete headers within its deadline', async () => {
  const { url, server } = await start((_request, response) => {
    response.writeHead(200, {
      'content-length': '64',
      'content-type': 'application/json',
    });
    response.write('{"results":');
  });
  try {
    let settlements = 0;
    const statement = libsqlStatement(url, TOKEN, 'SELECT 1', [], true, {
      deadlineMs: 250,
    });
    statement.then(
      () => (settlements += 1),
      () => (settlements += 1),
    );
    const outcome = await settleWithin(statement, 2_000);
    assert.equal(
      outcome.kind,
      'rejected',
      'a body that stalls after its headers must fail, not hang setup',
    );
    await sleep(200);
    assert.equal(settlements, 1, 'the statement settles exactly once');
  } finally {
    await stop(server);
  }
});

test('libsqlStatement rejects a body truncated mid-flight instead of waiting for its long deadline', async () => {
  const { url, server } = await start((request, response) => {
    response.writeHead(200, {
      'content-length': '64',
      'content-type': 'application/json',
    });
    response.write('{"results":', () => request.socket.destroy());
  });
  try {
    let settlements = 0;
    // The deadline is deliberately long: a truncated body must be reported
    // from the failed exchange itself, not merely time out later.
    const statement = libsqlStatement(url, TOKEN, 'SELECT 1', [], true, {
      deadlineMs: 10_000,
    });
    statement.then(
      () => (settlements += 1),
      () => (settlements += 1),
    );
    const outcome = await settleWithin(statement, 3_000);
    assert.equal(
      outcome.kind,
      'rejected',
      'a truncated response must fail before the long deadline',
    );
    await sleep(200);
    assert.equal(settlements, 1, 'the statement settles exactly once');
  } finally {
    await stop(server);
  }
});

test('libsqlStatement honours the caller abort signal on a stalled exchange', async () => {
  let abortCaller = (): void => undefined;
  const { url, server } = await start(() => {
    abortCaller();
  });
  try {
    const controller = new AbortController();
    abortCaller = () => controller.abort();
    let settlements = 0;
    const statement = libsqlStatement(url, TOKEN, 'SELECT 1', [], true, {
      signal: controller.signal,
      deadlineMs: 10_000,
    });
    statement.then(
      () => (settlements += 1),
      () => (settlements += 1),
    );
    const outcome = await settleWithin(statement, 3_000);
    assert.equal(
      outcome.kind,
      'rejected',
      'a caller abort must fail a stalled exchange promptly',
    );
    assert.ok(
      outcome.kind !== 'rejected' ||
        (outcome.error instanceof LibsqlStatementError &&
          outcome.error.failure === 'caller-abort'),
      'the abort is reported as the fixed caller-abort class',
    );
    assert.ok(
      outcome.kind !== 'rejected' ||
        (outcome.error instanceof Error && outcome.error.cause === undefined),
      'no arbitrary transport error is attached as a cause',
    );
    assert.ok(
      outcome.kind !== 'rejected' ||
        /aborted by its caller/u.test(String((outcome.error as Error).message)),
      'the failure names the caller abort, not an unrelated vendor error',
    );
    await sleep(200);
    assert.equal(settlements, 1, 'the statement settles exactly once');
  } finally {
    await stop(server);
  }
});

test('libsqlStatement reads a complete Hrana reply and exposes its typed rows', async () => {
  const { url, server } = await start((_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify(pipelineBody()));
  });
  try {
    const result = await libsqlStatement(url, TOKEN, 'SELECT 1', [], true, {
      deadlineMs: 2_000,
    });
    assert.equal(result.status, 200);
    assert.deepEqual(libsqlRowValues(result.result), [
      [
        { type: 'integer', value: '7' },
        { type: 'text', value: 'Seven' },
      ],
    ]);
  } finally {
    await stop(server);
  }
});
