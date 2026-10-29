import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  cloudRefusalOf,
  errorReport,
  friendlyError,
  isCloudApiAddress,
  isExpectedError,
  isPageLevelError,
  markReported,
  redactErrorText,
  referenceFor,
  registerCloudApiBases,
  reportLevelOf,
} from './friendly-error';

// The bases the app registers at bootstrap (the production API, the dev tunnel host and the Cloud Run preview).
beforeEach(() =>
  registerCloudApiBases([
    'https://api.example-cloud.test/v0/',
    '//tunnel.example-cloud.test/v0/',
    'https://preview-abc-ew.a.run.app/v0/',
  ]),
);
afterEach(() => registerCloudApiBases([]));

const LEAKS = [
  /https?:\/\//i,
  /\/\/github/i,
  /undefined/i,
  /127\.0\.0\.1/,
  /localhost/i,
  /ghp_/,
  /token=/i,
];

function expectNoLeak(text: string): void {
  for (const leak of LEAKS) expect(text).not.toMatch(leak);
}

describe('redactErrorText', () => {
  it('removes a URL together with its query and token', () => {
    const out = redactErrorText(
      'Failed https://api.example.com/v1/x?token=ghp_abcdefghijklmnop1234&id=7 now',
    );
    expect(out).toBe('Failed [address] now');
    expectNoLeak(out);
  });

  it('removes protocol-relative addresses and the word undefined', () => {
    const out = redactErrorText(
      'Http failure response for //github.com:undefined/datatug/x.json: 0 Unknown Error',
    );
    expectNoLeak(out);
    expect(out).toContain('[address]');
  });

  it('removes loopback, localhost, private and IPv6 addresses', () => {
    for (const text of [
      'connect ECONNREFUSED 127.0.0.1:50501',
      'GET localhost:6832 failed',
      'host 10.0.3.14 down',
      'host [::1] down',
      'my-box.internal:8080 refused',
    ]) {
      const out = redactErrorText(text);
      expect(out).toContain('[address]');
      expect(out).not.toMatch(/127\.0|localhost|10\.0|::1|internal/);
    }
  });

  it('hides tokens and long secret-looking runs, and drops stack lines', () => {
    const out = redactErrorText(
      'Bearer abc123 secret=hunter2 ' +
        'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8\n    at foo (bar.js:1:2)',
    );
    expect(out).not.toMatch(/abc123|hunter2|A1b2C3|bar\.js/);
  });

  it('keeps the text short', () => {
    expect(redactErrorText('x '.repeat(500)).length).toBeLessThanOrEqual(140);
  });
});

describe('redactErrorText: private text', () => {
  it.each([
    [
      'an email address',
      'user someone.name@example.com is not allowed',
      /someone|example\.com/,
    ],
    [
      'a Unix path',
      "ENOENT: no such file or directory, open '/Users/alex/.acme/projects/x.json'",
      /alex|\.acme|x\.json/,
    ],
    [
      'a Windows path',
      'C:\\Users\\alex\\AppData\\acme\\secret.json not found',
      /alex|AppData|secret\.json/,
    ],
    [
      'a host with a path and query',
      'failed at api.github.com/repos/acme/demo/contents?ref=main',
      /repos|acme|ref=main/,
    ],
    [
      'access_token, api_key and client_secret',
      'access_token=shortsecret123 api_key=abc123 client_secret=xyz',
      /shortsecret|abc123|xyz/,
    ],
    ['a JSON token', '{"token":"abcd1234","message":"bad"}', /abcd1234/],
    ['a short password', 'password: hunter2', /hunter2/],
    [
      'an Authorization token',
      'Authorization: token ghp_abcdefghijklmnop1234567890',
      /ghp_|abcdefghij/,
    ],
    [
      'a JWT',
      'jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c',
      /eyJ|SflKx/,
    ],
    [
      'a fine-grained GitHub token',
      'github_pat_11ABCDEFG0123456789_abcdef',
      /github_pat/,
    ],
    ['a Firebase API key', 'key AIzaSyA-1234567890abcdef', /AIza/],
    [
      'loopback, IPv6 and private addresses',
      'ECONNREFUSED 0.0.0.0:8989 and [::1]:8989 and fe80::1%en0 and 10.0.0.5',
      /0\.0\.0\.0|::1|fe80|10\.0\.0/,
    ],
    [
      'a cluster host in full',
      'connect to mydb.svc.cluster.local failed',
      /mydb|svc|cluster|local/,
    ],
    [
      'a corp host in full',
      'connect to prod-db.corp.example.com failed',
      /prod-db|corp|example/,
    ],
    ['a host:port', 'connect to db.internal:5432', /db\.|5432/],
    [
      'a stack frame in Firefox form',
      'Error: boom\nfoo@https://acme.app/main.js:1:2',
      /acme|main\.js/,
    ],
  ])('hides %s', (_name, input, leak) => {
    const out = redactErrorText(input);
    expect(out).not.toMatch(leak);
  });

  it('keeps a clock time and a date', () => {
    expect(redactErrorText('started at 12:30:45 on 2026-10-22')).toBe(
      'started at 12:30:45 on 2026-10-22',
    );
  });

  it('keeps the readable words around what it hides', () => {
    expect(
      redactErrorText('user someone.name@example.com is not allowed'),
    ).toBe('user [email] is not allowed');
  });

  it.each([
    "TypeError: Cannot read properties of undefined (reading 'id')",
    'Error: [object Object]',
    'Cannot destructure property x of null',
  ])('returns nothing, not a broken sentence, for %s', (input) => {
    expect(redactErrorText(input)).toBe('');
  });
});

describe('redactErrorText: database messages and false positives', () => {
  it.each([
    'NOT NULL constraint failed: orders.customer_id',
    'null value in column "email" violates not-null constraint',
    'IS NULL comparison not supported',
    'Cannot divide by NaN rows',
    'no such column: session_id',
    'FOREIGN KEY constraint failed',
    'near "SELEC": syntax error',
  ])('keeps the database cause "%s"', (message) => {
    expect(redactErrorText(message, { database: true })).toBe(message);
    expect(redactErrorText(message)).toBe(message);
  });

  it('never empties a database message, even one that mentions undefined', () => {
    expect(
      redactErrorText('column "undefined" does not exist', { database: true }),
    ).toBe('column "undefined" does not exist');
  });

  it('keeps ordinary words that contain a secret word, but hides real secret pairs', () => {
    expect(redactErrorText('Primary key: id must be unique')).toBe(
      'Primary key: id must be unique',
    );
    expect(redactErrorText('Error in session: expired')).toBe(
      'Error in session: expired',
    );
    expect(redactErrorText('password: hunter2')).not.toMatch(/hunter2/);
    expect(redactErrorText('{"api_key": "abc123"}')).not.toMatch(/abc123/);
  });

  it('hides a public host with a port in full', () => {
    expect(redactErrorText('connect example.com:443 failed')).toBe(
      'connect [address] failed',
    );
  });
});

describe('friendlyError', () => {
  it('says "Sign in to see this" for a 401, without the address', () => {
    const e = friendlyError(
      {
        status: 401,
        url: 'https://api.datatug.app/p?token=ghp_abcdefghijklmnop1234',
      },
      'this board',
      'ref12345',
    );
    expect(e.title).toBe('Sign in to see this');
    expect(e.kind).toBe('unauthenticated');
    expect(e.code).toBe('HTTP-401');
    expect(e.reference).toBe('ref12345');
    expect(e.expected).toBe(true);
    expect(e.retryable).toBe(false);
    expectNoLeak(`${e.title} ${e.hint} ${e.detail} ${errorReport(e)}`);
  });

  it('names the service, and says to run `datatug serve`, for a loopback failure', () => {
    const e = friendlyError({
      status: 0,
      url: 'http://127.0.0.1:50501/v1/databases/countries/tugql?key=abc',
      message:
        'Http failure response for http://127.0.0.1:50501/v1: 0 Unknown Error',
    });
    expect(e.title).toBe("Can't reach the local DataTug agent");
    expect(e.hint).toContain('datatug serve');
    expect(e.retryable).toBe(true);
    expectNoLeak(`${e.title} ${e.hint} ${e.detail}`);
  });

  it('names DataTug Cloud, not the local agent, for the emulator build API on a loopback address', () => {
    const e = friendlyError({
      status: 0,
      url: 'http://127.0.0.1:8090/v0/datatug/projects/archive_project',
      message:
        'Http failure response for http://127.0.0.1:8090/v0/datatug/projects/archive_project: 0 Unknown Error',
    });
    expect(e.title).toBe("Can't reach DataTug Cloud");
    expect(e.hint).not.toContain('datatug serve');
    expect(`${e.title} ${e.hint}`).not.toMatch(/local DataTug agent/);
    expectNoLeak(`${e.title} ${e.hint} ${e.detail}`);
  });

  it('names DataTug Cloud and its refusal (status and code) for a DataTug Cloud 503', () => {
    const e = friendlyError({
      status: 503,
      url: 'http://127.0.0.1:8090/v0/datatug/projects/project_access',
      error: { error: { code: 'shared_query_unavailable' } },
    });
    expect(e.title).toBe('DataTug Cloud had a problem');
    expect(e.hint).toContain(
      'DataTug Cloud answered HTTP 503 shared_query_unavailable.',
    );
    expect(`${e.title} ${e.hint}`).not.toMatch(/local DataTug agent/);
    expectNoLeak(`${e.title} ${e.hint} ${e.detail}`);
  });

  it('names a DataTug Cloud 403 refusal with its code on the production host too', () => {
    const e = friendlyError({
      status: 403,
      url: 'https://api.example-cloud.test/v0/datatug/boards/all_boards',
      error: { error: { code: 'project_denied' } },
    });
    expect(e.kind).toBe('forbidden');
    expect(e.hint).toContain('DataTug Cloud answered HTTP 403 project_denied.');
  });

  it('keeps the local agent words for a local agent 503', () => {
    const e = friendlyError({
      status: 503,
      url: 'http://localhost:8989/datatug/projects/project_summary',
    });
    expect(e.title).toBe('The local DataTug agent had a problem');
    expect(e.hint).not.toContain('DataTug Cloud');
  });

  it('reads a DataTug Cloud refusal: status, safe code only, nothing for no answer', () => {
    expect(
      cloudRefusalOf({ status: 403, error: { error: { code: 'project_denied' } } }),
    ).toBe('HTTP 403 project_denied');
    expect(cloudRefusalOf({ status: 409, error: { code: 'conflict' } })).toBe(
      'HTTP 409 conflict',
    );
    expect(
      cloudRefusalOf({ status: 500, error: { error: { code: 'see https://x.io' } } }),
    ).toBe('HTTP 500');
    expect(cloudRefusalOf({ status: 0 })).toBeUndefined();
    expect(cloudRefusalOf(new Error('x'))).toBeUndefined();
  });

  it('recognises the DataTug Cloud API by its /v0/ base path', () => {
    expect(isCloudApiAddress('http://127.0.0.1:8090/v0/datatug/x')).toBe(true);
    expect(isCloudApiAddress('//api.example-cloud.test/v0/space/join_info')).toBe(true);
    expect(isCloudApiAddress('http://localhost:8989/datatug/agent-info')).toBe(
      false,
    );
    expect(isCloudApiAddress('')).toBe(false);
  });

  it('does not take a /v0/ path on another service for DataTug Cloud', () => {
    for (const url of [
      'https://github.com/v0/archive.zip',
      'https://raw.githubusercontent.com/v0/main/file.json',
      'https://hacker-news.firebaseio.com/v0/topstories.json',
      'https://example.com/localhost/v0/x',
      // A host that is not registered, even on the Cloud Run suffix or a look-alike domain.
      'https://other-service-xyz-ew.a.run.app/v0/x',
      'https://api.example-cloud.test.evil.example/v0/x',
      // A registered host, outside its API path.
      'https://api.example-cloud.test/other/x',
    ])
      expect(isCloudApiAddress(url), url).toBe(false);
  });

  it('recognises loopback and every registered base, protocol-relative ones included', () => {
    expect(isCloudApiAddress('http://localhost:8090/v0/datatug/x')).toBe(true);
    expect(isCloudApiAddress('https://api.example-cloud.test/v0/datatug/x')).toBe(
      true,
    );
    expect(isCloudApiAddress('https://tunnel.example-cloud.test/v0/x')).toBe(
      true,
    );
    expect(isCloudApiAddress('https://preview-abc-ew.a.run.app/v0/x')).toBe(
      true,
    );
  });

  it('knows no hosted base until the app registers one, and ignores invalid ones', () => {
    registerCloudApiBases([]);
    expect(isCloudApiAddress('https://api.example-cloud.test/v0/x')).toBe(false);
    expect(isCloudApiAddress('http://127.0.0.1:8090/v0/x')).toBe(true);
    registerCloudApiBases(['http://[bad', 'https://api.example-cloud.test/v0']);
    expect(isCloudApiAddress('https://api.example-cloud.test/v0/x')).toBe(true);
  });

  it('names the real service, not DataTug Cloud, for a /v0/ URL on GitHub or Firebase', () => {
    const github = friendlyError({
      status: 503,
      url: 'https://raw.githubusercontent.com/v0/main/file.json',
    });
    expect(github.title).not.toContain('DataTug Cloud');
    expect(github.hint).not.toContain('DataTug Cloud');
    const fromText = friendlyError(
      new Error('Failed to fetch https://hacker-news.firebaseio.com/v0/item/1.json'),
    );
    expect(`${fromText.title} ${fromText.hint}`).not.toContain('DataTug Cloud');
  });

  it('words the raw GitHub toast plainly', () => {
    const e = friendlyError({
      status: 0,
      url: '//github.com:undefined/datatug/x',
      message:
        'Http failure response for //github.com:undefined/datatug/x: 0 Unknown Error',
    });
    expect(e.title).toBe("Can't reach GitHub");
    expectNoLeak(`${e.title} ${e.hint} ${e.detail}`);
  });

  it('recognises the anonymous GitHub rate limit', () => {
    const e = friendlyError(
      new Error('GitHub API rate limit reached for this browser — please wait'),
    );
    expect(e.kind).toBe('rate-limit');
    expect(e.code).toBe('RATE-LIMIT');
    expect(e.retryable).toBe(true);
  });

  it('maps 403, 404, timeout and 5xx', () => {
    expect(friendlyError({ status: 403 }).title).toBe("You don't have access");
    expect(friendlyError({ status: 404 }, 'this board').title).toBe(
      'Not found',
    );
    expect(friendlyError(new Error('Request timed out')).kind).toBe('timeout');
    expect(friendlyError({ status: 503 }).code).toBe('HTTP-503');
  });

  it('treats a routing miss as expected and an unknown error as a crash', () => {
    expect(
      isExpectedError(
        new Error("NG04002: Cannot match any routes. URL Segment: 'nope'"),
      ),
    ).toBe(true);
    const unknown = friendlyError(
      new TypeError('x is not a function at https://datatug.app/main.js?v=1'),
    );
    expect(unknown.kind).toBe('unknown');
    expect(unknown.expected).toBe(false);
    expect(unknown.title).toBe('Something went wrong');
    expect(unknown.detail).not.toMatch(/https?:|main\.js/);
    expect(unknown.hint).not.toMatch(/reference/i);
    expect(isExpectedError(new TypeError('boom'))).toBe(false);
  });

  it('gives each occurrence a short reference', () => {
    expect(friendlyError(new Error('a')).reference).toMatch(/^[0-9a-f]{8}$/);
  });

  it('treats a missing sign-in token as "sign in", not an unknown failure', () => {
    const f = friendlyError(
      'User is not authenticated yet - no Firebase ID token',
      'the environments',
    );
    expect(f.kind).toBe('unauthenticated');
    expect(f.title).toBe('Sign in to see this');
  });

  it('classifies by the error code as well as the message', () => {
    const code = (c: string, message = 'x') =>
      friendlyError(Object.assign(new Error(message), { code: c }));
    expect(code('auth/network-request-failed', 'Firebase: Error').kind).toBe(
      'offline',
    );
    expect(code('permission-denied').kind).toBe('forbidden');
    expect(code('unauthenticated').kind).toBe('unauthenticated');
    expect(code('unavailable').kind).toBe('offline');
    expect(code('deadline-exceeded').kind).toBe('timeout');
    expect(code('resource-exhausted').kind).toBe('rate-limit');
    expect(code('auth/network-request-failed').expected).toBe(true);
  });

  it('treats a 4xx status as expected and not retryable', () => {
    for (const status of [400, 409, 422]) {
      const e = friendlyError({ status });
      expect(e.kind).toBe('invalid');
      expect(e.expected).toBe(true);
      expect(e.retryable).toBe(false);
      expect(e.report).toBe('warning');
    }
  });

  it('words a refused load by what was being loaded, never as a mistake the visitor typed', () => {
    const e = friendlyError(
      { status: 400, url: 'https://api.example-cloud.test/v0/datatug/boards/all_boards' },
      'this project',
    );
    expect(e.title).toBe(
      'DataTug Cloud did not accept the request for this project',
    );
    expect(e.hint).not.toMatch(/what was entered|go back/i);
    expect(e.hint).toMatch(/support/);
  });

  it('keeps the check-your-input words for a refused submission (409, 422)', () => {
    for (const status of [409, 422]) {
      expect(friendlyError({ status }).hint).toBe(
        'Go back and check what was entered, then try again.',
      );
    }
  });

  it('copies the words shown on screen with the code', () => {
    const e = friendlyError({ status: 400 }, 'this project');
    const report = errorReport(e).split('\n');
    expect(report[0]).toBe(e.title);
    expect(report[1]).toBe(e.hint);
    expect(report).toContain('Code: HTTP-400');
    expect(
      errorReport(e, { title: 'Boards failed', hint: 'Shown hint' })
        .split('\n')
        .slice(0, 2),
    ).toEqual(['Boards failed', 'Shown hint']);
  });

  it('reports outages as warnings, a crash as an error, a visitor situation not at all', () => {
    expect(reportLevelOf({ status: 503 })).toBe('warning');
    expect(reportLevelOf(new Error('Request timed out'))).toBe('warning');
    expect(reportLevelOf({ status: 0 })).toBe('warning');
    expect(reportLevelOf(new TypeError('boom'))).toBe('error');
    expect(reportLevelOf({ status: 404 })).toBe('none');
    expect(reportLevelOf({ status: 401 })).toBe('none');
  });

  it('names page-level failures that belong on the page, not in a toast', () => {
    expect(isPageLevelError({ status: 404 })).toBe(true);
    expect(isPageLevelError({ status: 401 })).toBe(true);
    expect(isPageLevelError(new Error('GitHub API rate limit reached'))).toBe(
      true,
    );
    expect(isPageLevelError({ status: 503 })).toBe(false);
  });

  it('gives one reference per error, and shows it only once reported', () => {
    const error = new TypeError('boom');
    const first = friendlyError(error);
    const second = friendlyError(error);
    expect(second.reference).toBe(first.reference);
    expect(referenceFor(error)).toBe(first.reference);
    expect(first.reported).toBe(false);
    expect(first.hint).not.toMatch(/reference/i);
    expect(errorReport(first)).not.toMatch(/Reference/);
    markReported(error);
    const shown = friendlyError(error);
    expect(shown.reported).toBe(true);
    expect(shown.hint).toMatch(/reference/i);
    expect(errorReport(shown)).toContain(`Reference: ${first.reference}`);
  });
});

describe('adversarial input is handled in linear time', () => {
  const adversarial = [
    '@'.repeat(60_000),
    'a'.repeat(60_000) + '@',
    ('a@'.repeat(30_000)),
    'invalid '.repeat(60_000),
    ('x@' + ':'.repeat(40_000) + '\n').repeat(3),
    '\n'.repeat(60_000) + '@'.repeat(5_000),
  ];

  it.each(adversarial.map((text, i) => [i, text] as const))(
    'redactErrorText and friendlyError finish quickly on adversarial input %i',
    (_i, text) => {
      const started = performance.now();
      redactErrorText(text);
      friendlyError(new Error(text), 'this page');
      expect(performance.now() - started).toBeLessThan(1000);
    },
  );

  it.each([
    ['a bearer token', 'Bearer ghp_abcdefghijklmnopqrstuvwxyz0123456789ABCD', 'ghp_'],
    ['a secret-named value', 'password=hunter2hunter2hunter2', 'hunter2'],
    ['an api token', 'sk-abcdefghijklmnopqrstuvwxyz0123456789', 'sk-abcdef'],
  ])('leaves no fragment of %s that straddles the 4096 limit', (_name, secret, fragment) => {
    for (let cut = 1; cut < secret.length; cut++) {
      const text = 'x '.repeat((4096 - cut) / 2 | 0) + ' '.repeat((4096 - cut) % 2) + secret + ' tail';
      const placed = text.indexOf(secret);
      const out = redactErrorText(text.slice(0, placed) + secret + ' tail');
      expect(out, `cut ${cut}`).not.toContain(fragment);
      expect(out, `cut ${cut}`).not.toMatch(/hunter2|ghp_|sk-abc/);
    }
  });

  it('still redacts an e-mail address and still words an invalid chart definition', () => {
    expect(redactErrorText('failed for ann.lee+x@example.co.uk now')).toBe(
      'failed for [email] now',
    );
    expect(friendlyError(new Error('Invalid chart setting'), 'this page').kind).toBe('invalid');
    expect(friendlyError(new Error('invalid input'), 'this page').kind).not.toBe('invalid');
  });
});
