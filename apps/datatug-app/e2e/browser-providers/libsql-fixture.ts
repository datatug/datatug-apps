import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The one pinned, account-free libSQL server this lane owns.
 *
 * The image is pinned by digest (never `latest`), the source commit is recorded,
 * and the Ed25519 key pair plus every JWT are generated per run. The public key
 * is the only key material ever written to disk; the private key stays in this
 * process's memory.
 */
export const LIBSQL_IMAGE =
  'ghcr.io/tursodatabase/libsql-server@sha256:6dd3eb276d9d3604e4a48ac4a999a2e267814732d57d7e94c04ba71482333a67';
export const LIBSQL_SOURCE_COMMIT = 'd6c75af6353bb1c34985399608e37cd272a35aa1';
export const LIBSQL_ARM64_MANIFEST =
  'sha256:f5fef78e7e927dcad04da5a95cd07b589c1bc6ef174ece71f02582cfbcbbe2a0';
/** libSQL server 0.24.33 — the commit-pinned build, not the latest release tag. */
export const LIBSQL_SERVER_VERSION = '0.24.33';

const TOKEN_TTL_SECONDS = 3_600;

export interface LibsqlKeyMaterial {
  readonly publicKeyPath: string;
  readonly readerToken: string;
  readonly writerToken: string;
  readonly expiredReaderToken: string;
}

function base64url(value: string): string {
  return Buffer.from(value).toString('base64url');
}

/**
 * Writes only the *public* verification key, and widens exactly that directory
 * and file so the unprivileged container user can read it on Linux through a
 * bind mount (`mkdtemp` is 0700 and writes are masked by the caller's umask).
 * The private key never leaves this process.
 */
export function writeLibsqlPublicKey(
  work: string,
  publicKeyPem: string,
): string {
  const file = join(work, 'public.pem');
  writeFileSync(file, publicKeyPem);
  chmodSync(work, 0o755);
  chmodSync(file, 0o644);
  return file;
}

export function mintLibsqlToken(
  privateKey: ReturnType<typeof generateKeyPairSync>['privateKey'],
  permission: 'ro' | 'rw',
  expiresInSeconds = TOKEN_TTL_SECONDS,
): string {
  const header = base64url(JSON.stringify({ alg: 'EdDSA', typ: 'JWT' }));
  const payload = base64url(
    JSON.stringify({
      // The pinned server treats an omitted `a` as *write*; always state it.
      a: permission,
      exp: Math.floor(Date.now() / 1000) + expiresInSeconds,
    }),
  );
  const signature = sign(
    null,
    Buffer.from(`${header}.${payload}`),
    privateKey,
  ).toString('base64url');
  return `${header}.${payload}.${signature}`;
}

/** Generates the ephemeral key pair and both short-lived tokens for one run. */
export function libsqlKeyMaterial(work: string): LibsqlKeyMaterial {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const publicKeyPath = writeLibsqlPublicKey(
    work,
    publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  );
  return {
    publicKeyPath,
    readerToken: mintLibsqlToken(privateKey, 'ro'),
    writerToken: mintLibsqlToken(privateKey, 'rw'),
    expiredReaderToken: mintLibsqlToken(privateKey, 'ro', -3_600),
  };
}

interface HranaStatementResult {
  readonly cols?: readonly { readonly name?: string }[];
  readonly rows?: readonly (readonly unknown[])[];
}

export interface LibsqlFetchResult {
  readonly status: number;
  readonly result?: HranaStatementResult;
}

/**
 * The fixed diagnostic class of a failed statement exchange. Every message is a
 * constant; the original transport/decode error is never rethrown or attached
 * as a `cause`, because a malformed vendor reply can echo its own body (and a
 * transport failure its URL or headers) through a JS engine message and a
 * printable cause/inspection chain.
 */
export type LibsqlStatementFailure =
  | 'deadline'
  | 'caller-abort'
  | 'transport'
  | 'refusal';

const LIBSQL_STATEMENT_FAILURE_MESSAGES: Readonly<
  Record<LibsqlStatementFailure, string>
> = {
  deadline: 'the owned libSQL statement did not complete within its deadline',
  'caller-abort': 'the owned libSQL statement was aborted by its caller',
  transport: 'the owned libSQL statement exchange failed',
  refusal: 'the owned libSQL statement was refused in-band',
};

/**
 * The only error this fixture ever raises for a failed exchange. Its message is
 * fixed (plus the numeric deadline for a timeout), so a caller can log or
 * inspect it without ever exposing a vendor body, header, URL, credential,
 * query or SQL text.
 */
export class LibsqlStatementError extends Error {
  readonly failure: LibsqlStatementFailure;

  constructor(failure: LibsqlStatementFailure, message?: string) {
    super(message ?? LIBSQL_STATEMENT_FAILURE_MESSAGES[failure]);
    this.name = 'LibsqlStatementError';
    this.failure = failure;
  }
}

/**
 * One finite bound for a setup/seed statement exchange. It is deliberately far
 * below Playwright's global timeout so a stalled or truncated loopback response
 * fails setup and reaches exact-owned cleanup promptly. It bounds the whole
 * exchange — connect, headers and body decoding — rather than each phase.
 */
const LIBSQL_STATEMENT_DEADLINE_MS = 10_000;

export interface LibsqlStatementOptions {
  /** A caller-owned abort, combined with the finite deadline below. */
  readonly signal?: AbortSignal;
  /** Overrides the finite whole-exchange bound (tests use a short one). */
  readonly deadlineMs?: number;
}

/**
 * One real Hrana v3 statement against the owned server. It sends the real
 * writer/reader token and interprets the real JSON reply; nothing is routed or
 * fabricated. Only the status and the first result are exposed, so a caller
 * cannot accidentally log a provider body.
 *
 * The whole exchange has one finite deadline and also honours the caller's own
 * abort. The same AbortSignal covers the body read (`response.json()`), so a
 * stalled header set, a stalled body or a truncated exchange settles promptly
 * and releases its socket instead of holding setup before owned cleanup.
 * Failures never repeat the token, request headers, URL, query text or a vendor
 * body: each one is reported as a fixed `LibsqlStatementError` class with no
 * original error attached as a cause.
 */
export async function libsqlStatement(
  origin: string,
  token: string,
  sql: string,
  args: readonly unknown[] = [],
  wantRows = false,
  options: LibsqlStatementOptions = {},
): Promise<LibsqlFetchResult> {
  const deadlineMs = options.deadlineMs ?? LIBSQL_STATEMENT_DEADLINE_MS;
  if (!Number.isFinite(deadlineMs) || deadlineMs <= 0)
    throw new Error(
      'the owned libSQL statement deadline must be a positive finite number of milliseconds',
    );
  const controller = new AbortController();
  const state: { timedOut: boolean } = { timedOut: false };
  const timer = setTimeout(() => {
    state.timedOut = true;
    controller.abort();
  }, deadlineMs);
  const forwardAbort = (): void => controller.abort();
  options.signal?.addEventListener('abort', forwardAbort, { once: true });
  if (options.signal?.aborted) controller.abort();
  try {
    const response = await fetch(`${origin}/v3/pipeline`, {
      method: 'POST',
      redirect: 'error',
      signal: controller.signal,
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        baton: null,
        requests: [
          { type: 'execute', stmt: { sql, args, want_rows: wantRows } },
          { type: 'close' },
        ],
      }),
    });
    if (!response.ok) {
      // Consume or cancel the unread body so the owned connection is released.
      await response.body?.cancel().catch(() => undefined);
      return { status: response.status };
    }
    const body = (await response.json()) as {
      readonly results?: readonly {
        readonly type?: string;
        readonly response?: { readonly result?: HranaStatementResult };
      }[];
    };
    const first = body.results?.[0];
    if (first?.type === 'error')
      throw new LibsqlStatementError('refusal');
    return { status: response.status, result: first?.response?.result };
  } catch (error) {
    // Fixed, safe diagnostics only. The original transport/decode error is
    // deliberately never rethrown or attached as a cause: a malformed reply
    // can echo its own body, and a transport failure its URL or headers,
    // through a printable message or cause/inspection chain.
    if (error instanceof LibsqlStatementError) throw error;
    if (state.timedOut)
      throw new LibsqlStatementError(
        'deadline',
        `${LIBSQL_STATEMENT_FAILURE_MESSAGES.deadline} (${deadlineMs}ms)`,
      );
    if (options.signal?.aborted)
      throw new LibsqlStatementError('caller-abort');
    throw new LibsqlStatementError('transport');
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', forwardAbort);
  }
}

/** The native column vector a Hrana row carries, in projection order. */
export function libsqlRowValues(
  result: HranaStatementResult | undefined,
): readonly (readonly unknown[])[] {
  return result?.rows ?? [];
}

/**
 * Seeds real native application data for the browser journey: 250 ordered rows
 * plus the negative relations the production admission must refuse, and one
 * table with no rows for the honest-empty result.
 */
export async function seedLibsql(
  origin: string,
  writerToken: string,
  options: LibsqlStatementOptions = {},
): Promise<void> {
  // One bounded insert per 50 rows keeps every statement well inside the
  // server's request bound while still producing real, ordinary rows.
  const insertRows = (from: number, to: number): string => {
    const values: string[] = [];
    for (let sequence = from; sequence <= to; sequence += 1) {
      const title = `Record ${sequence}`;
      const amount = (sequence % 40) / 4;
      const nullable =
        sequence % 5 === 0
          ? 'NULL'
          : sequence % 7 === 0
            ? "''"
            : `'note-${sequence}'`;
      // Real JSON text in a TEXT column, including an own `__proto__` key: a
      // plain object literal would silently set the prototype instead.
      const payload = `{"sequence":${sequence},"parity":"${sequence % 2 === 0 ? 'even' : 'odd'}","__proto__":"own-proto-${sequence}"}`;
      values.push(
        `(${sequence}, '${title}', ${amount}, ${nullable}, '${payload}', '2026-10-28T00:00:00Z')`,
      );
    }
    return `INSERT INTO browser_provider_records (record_id, title, amount, nullable, payload, created_at) VALUES ${values.join(', ')}`;
  };
  const statements: string[] = [
    `CREATE TABLE browser_provider_records (record_id INTEGER PRIMARY KEY, title TEXT NOT NULL, amount REAL, nullable TEXT, payload TEXT, created_at TEXT)`,
    insertRows(1, 50),
    insertRows(51, 100),
    insertRows(101, 150),
    insertRows(151, 200),
    insertRows(201, 250),
    // A selected column that does not exist: the server itself refuses it.
    `CREATE TABLE negative_missing_column (record_id INTEGER PRIMARY KEY, title TEXT)`,
    `INSERT INTO negative_missing_column (record_id, title) VALUES (1, 'present')`,
    // Real duplicate identities in a view: the bounded Test row is safe, a
    // page with both rows contradicts the owner's guarantee.
    `CREATE TABLE negative_duplicate_source (record_id INTEGER, title TEXT)`,
    `INSERT INTO negative_duplicate_source (record_id, title) VALUES (1, 'first'), (1, 'duplicate'), (2, 'third')`,
    `CREATE VIEW negative_duplicate_identity AS SELECT record_id, title FROM negative_duplicate_source`,
    // A real NULL identity. SQLite sorts it first ascending, so the bounded
    // Test read itself refuses it.
    `CREATE TABLE negative_null_source (record_id INTEGER, title TEXT)`,
    `INSERT INTO negative_null_source (record_id, title) VALUES (NULL, 'null-identity'), (2, 'safe')`,
    `CREATE VIEW negative_null_identity AS SELECT record_id, title FROM negative_null_source`,
    // A safe first identity and a real 2^53+1 key that JavaScript cannot keep.
    `CREATE TABLE negative_unsafe_identity (record_id INTEGER PRIMARY KEY, title TEXT)`,
    `INSERT INTO negative_unsafe_identity (record_id, title) VALUES (1, 'safe'), (9007199254740993, 'unsafe')`,
    // A real BLOB in a selected column.
    `CREATE TABLE negative_blob (record_id INTEGER PRIMARY KEY, payload BLOB)`,
    `INSERT INTO negative_blob (record_id, payload) VALUES (1, x'00ff10')`,
    // A real unsafe 64-bit integer in a non-key column.
    `CREATE TABLE negative_unsafe_value (record_id INTEGER PRIMARY KEY, amount INTEGER)`,
    `INSERT INTO negative_unsafe_value (record_id, amount) VALUES (1, 9223372036854775807)`,
    `CREATE TABLE empty_items (record_id INTEGER PRIMARY KEY, title TEXT, amount REAL, nullable TEXT, payload TEXT, created_at TEXT)`,
    // A relation whose identity is text, to prove a text key stays a string.
    `CREATE TABLE text_key_items (code TEXT PRIMARY KEY, title TEXT)`,
    `INSERT INTO text_key_items (code, title) VALUES ('a-1', 'Alpha'), ('b-2', 'Beta')`,
  ];
  for (const sql of statements)
    await libsqlStatement(origin, writerToken, sql, [], false, options);
}

/** Verifies the pinned multi-arch image metadata before anything is started. */
export function verifyPinnedLibsqlImage(): {
  readonly image: string;
  readonly sourceCommit: string;
  readonly arm64: string;
  readonly amd64: string;
} {
  if (LIBSQL_IMAGE.includes(':latest'))
    throw new Error('the libSQL fixture must not use a latest tag');
  const raw = execFileSync('docker', ['manifest', 'inspect', LIBSQL_IMAGE], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const index = JSON.parse(raw) as {
    readonly schemaVersion?: number;
    readonly manifests?: readonly {
      readonly platform?: { readonly architecture?: string; readonly os?: string };
      readonly digest?: string;
    }[];
  };
  if (index.schemaVersion !== 2 || !Array.isArray(index.manifests))
    throw new Error('unexpected libSQL image index');
  const arm = index.manifests.find(
    (entry) =>
      entry.platform?.architecture === 'arm64' &&
      entry.platform?.os === 'linux',
  );
  const amd = index.manifests.find(
    (entry) =>
      entry.platform?.architecture === 'amd64' &&
      entry.platform?.os === 'linux',
  );
  if (arm?.digest !== LIBSQL_ARM64_MANIFEST)
    throw new Error(`unexpected libSQL ARM64 manifest ${String(arm?.digest)}`);
  if (!amd?.digest) throw new Error('the libSQL image has no amd64 manifest');
  return {
    image: LIBSQL_IMAGE,
    sourceCommit: LIBSQL_SOURCE_COMMIT,
    arm64: arm.digest,
    amd64: amd.digest,
  };
}
