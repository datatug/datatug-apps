import {
  LibSQLCursorError,
  LibSQLHttpError,
  LibSQLPipelineError,
} from '@dal-go/dalgo2libsql';
import { isQueryCancelledError } from '@dalgo/adapter-runtime';
import { DOCUMENT_ID, type TugQLSchema } from '@dalgo/core';
import {
  BrowserProviderFailure,
  type BrowserProviderCandidate,
  type BrowserProviderConfiguredMetadata,
  type BrowserProviderConnectRequest,
  type BrowserProviderConnectionRequest,
  type BrowserProviderFactory,
} from '@datatug/browser-provider';
import {
  browserProviderAdapterExecutor,
  projectBrowserProviderAdapterPage,
} from './browser-provider-adapter-executor';
import {
  LIBSQL_MESSAGES,
  createLibsqlSession,
  libsqlCredentialHeaders,
  libsqlCredentialsOf,
  libsqlNativeSource,
  libsqlOrigin,
  type LibsqlCredentials,
  type LibsqlKeyType,
  type LibsqlRelation,
} from './browser-provider-libsql-session';

const PROVIDER_ID = 'libsql';
/**
 * The browser runtime asks for at most its own 100-row logical page, but the
 * adapter's native default is 100 as well. Ask for the same declared bound the
 * capability row advertises so a future page size cannot be silently rejected
 * by a lower adapter limit; the physical/logical budget stays the runtime's.
 */
const MAX_QUERY_LIMIT = 1000;
/** The adapter enforces the same simple-identifier rule. */
const SQL_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/u;
/** Mirrors the profile normalizer's bound for this one selected table. */
const MAX_FIELDS = 256;
const KEY_TYPES = new Set<string>(['text', 'integer', 'real']);
/** A valid SQL identifier that is never a safe object key. */
const PROTO_KEY = '__proto__';

const SAFE_MESSAGES = {
  unauthorized:
    'libSQL rejected the read-only token (HTTP 401). Check the token, its expiry and the server address.',
  forbidden:
    'This libSQL token may not read the configured table (HTTP 403). Ask the database owner for read-only access to this relation.',
  notFound:
    'This libSQL server did not answer the Hrana pipeline route (HTTP 404). Check the server address; it must implement JSON Hrana HTTP v3.',
  unreachable:
    'The libSQL server could not be reached from this browser. Check the address and that the server allows this exact page origin. If the request did reach the database, a returned value may be one this page cannot represent losslessly; nothing was rounded, coerced or dropped.',
  missingConfiguration:
    'Enter one known table, its ordered columns, the identity column, its native storage class and the database owner’s UNIQUE and NOT NULL guarantee before testing or connecting.',
  invalidMetadataSource:
    'The libSQL identity contract must be recorded as the database owner’s explicit guarantee, not as discovered or verified metadata.',
  invalidIdentity:
    'The guaranteed identity must be one selected column with a simple name and its native storage class: text, integer or real.',
  invalidKeyType:
    'The identity’s native storage class must be exactly text, integer or real, as the database owner states it.',
  invalidTable:
    'The configured libSQL table must be one simple table name, without a schema or database qualifier, and must match the selected table.',
  invalidColumn:
    'Every selected libSQL column must be one simple column name.',
  reservedColumn:
    'libSQL cannot map __proto__ as a table or column name. Rename it before selecting it.',
  tooManyColumns:
    'A configured libSQL table can select at most 256 columns.',
  duplicateColumn:
    'A selected libSQL column is declared twice. Remove the duplicate.',
  relationRejected:
    'libSQL refused this table or one of the selected columns. Check that the table and every selected column exist and are readable by this token.',
  duplicateIdentity:
    'libSQL returned the same identity value twice, which the owner’s UNIQUE guarantee says cannot happen. This page refuses the page instead of dropping or merging a row; recheck the guarantee before querying.',
  nullIdentity:
    'libSQL returned a row without a usable identity (NULL or an unsupported value). This page refuses the page instead of inventing, coercing or dropping a key.',
  unsafeNumber:
    'libSQL returned a 64-bit integer that JavaScript cannot represent exactly. This page refuses the page instead of rounding it.',
  blobValue:
    'libSQL returned a BLOB value. This browser result cannot show binary data losslessly, so the page is refused instead of truncating or re-encoding it.',
  malformedRow:
    'libSQL returned a row this page cannot use losslessly. Check the selected columns and the identity storage class.',
  cursorRetired:
    'This libSQL page cursor is no longer valid for this connection. Run the query again; no stale cursor or credential is reused.',
  boundsExceeded:
    'The libSQL response exceeded this page’s bounded adapter limits. Narrow the query or select fewer columns.',
} as const;

const trim = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

const invalid = (message: string): BrowserProviderFailure =>
  new BrowserProviderFailure('invalid', message);

function abortIfNeeded(signal: AbortSignal): void {
  if (signal.aborted) throw abortError();
}

function abortError(): Error {
  const error = new Error('The libSQL operation was cancelled.');
  error.name = 'AbortError';
  return error;
}

function cancelled(error: unknown, signal: AbortSignal | undefined): boolean {
  return (
    !!signal?.aborted ||
    isQueryCancelledError(error) ||
    (error instanceof Error && error.name === 'AbortError')
  );
}

/**
 * Validates the whole non-secret contract before any provider I/O, including
 * when `connect` is called directly. The coordinator normalizes the same shape;
 * this repeats the bounds at the vendor boundary and never infers a missing
 * storage class or uniqueness claim.
 */
export function libsqlConfiguredRelation(
  request: BrowserProviderConnectionRequest | BrowserProviderConnectRequest,
): LibsqlRelation {
  const configured: BrowserProviderConfiguredMetadata | undefined =
    request.configuredMetadata;
  if (!configured) throw invalid(SAFE_MESSAGES.missingConfiguration);
  if (configured.kind !== 'libsql-known-relation')
    throw invalid(SAFE_MESSAGES.missingConfiguration);
  for (const key of Object.keys(configured))
    if (key !== 'kind' && key !== 'identity')
      throw invalid(SAFE_MESSAGES.missingConfiguration);
  const identity = configured.identity;
  if (!identity || typeof identity !== 'object' || Array.isArray(identity))
    throw invalid(SAFE_MESSAGES.invalidMetadataSource);
  for (const key of Object.keys(identity))
    if (
      key !== 'column' &&
      key !== 'type' &&
      key !== 'unique' &&
      key !== 'nonNull' &&
      key !== 'source'
    )
      throw invalid(SAFE_MESSAGES.missingConfiguration);
  if (
    identity.unique !== true ||
    identity.nonNull !== true ||
    identity.source !== 'user-guarantee'
  )
    throw invalid(SAFE_MESSAGES.invalidMetadataSource);
  const type = identity.type;
  if (typeof type !== 'string' || !KEY_TYPES.has(type))
    throw invalid(SAFE_MESSAGES.invalidKeyType);
  const column = trim(identity.column);
  if (!SQL_IDENTIFIER.test(column) || column === PROTO_KEY)
    throw invalid(SAFE_MESSAGES.invalidIdentity);
  const table = trim(request.resource);
  if (!SQL_IDENTIFIER.test(table) || table === PROTO_KEY)
    throw invalid(SAFE_MESSAGES.invalidTable);
  const schema = request.schema;
  if (!schema || !Array.isArray(schema.tables) || schema.tables.length !== 1)
    throw invalid(SAFE_MESSAGES.invalidTable);
  const declared = schema.tables[0];
  if (!declared || declared.name !== table)
    throw invalid(SAFE_MESSAGES.invalidTable);
  // This configured mode addresses one unqualified native table. A schema or
  // database qualifier belongs to another provider's model and must be refused
  // before I/O instead of being dropped.
  if (declared.schema !== undefined || declared.database !== undefined)
    throw invalid(SAFE_MESSAGES.invalidTable);
  const rawFields: readonly unknown[] = Array.isArray(declared.fields)
    ? declared.fields
    : [];
  const fields = rawFields.filter(
    (field): field is string => typeof field === 'string',
  );
  if (
    !fields.length ||
    fields.length !== rawFields.length ||
    fields.some((field) => !SQL_IDENTIFIER.test(field))
  )
    throw invalid(SAFE_MESSAGES.invalidColumn);
  if (fields.some((field) => field === PROTO_KEY))
    throw invalid(SAFE_MESSAGES.reservedColumn);
  if (fields.length > MAX_FIELDS) throw invalid(SAFE_MESSAGES.tooManyColumns);
  const seen = new Set<string>();
  for (const field of fields) {
    if (seen.has(field)) throw invalid(SAFE_MESSAGES.duplicateColumn);
    seen.add(field);
  }
  if (!fields.includes(column)) throw invalid(SAFE_MESSAGES.invalidIdentity);
  // Preserve the person's selected column order exactly; the executor maps by
  // that order and never by the vendor's response property order.
  return Object.freeze({
    table,
    fields: Object.freeze([...fields]),
    identity: column,
    keyType: type as LibsqlKeyType,
  });
}

/**
 * Stable, non-secret cursor scope. It binds a cursor family to this exact
 * endpoint and relation; a reconnect creates a fresh adapter instance whose
 * opaque cursor registry cannot accept the previous one anyway.
 */
export function libsqlIdentityScope(
  origin: string,
  relation: LibsqlRelation,
): string {
  return `datatug-libsql:${origin}:${relation.table}:${relation.identity}:${relation.keyType}`;
}

function adapterMessage(error: unknown): string {
  return error instanceof Error ? error.message : '';
}

function configuredFailure(
  error: unknown,
  signal: AbortSignal | undefined,
): BrowserProviderFailure | Error {
  if (cancelled(error, signal)) return abortError();
  if (error instanceof BrowserProviderFailure) return error;
  if (error instanceof LibSQLHttpError) {
    switch (error.status) {
      case 401:
        return new BrowserProviderFailure('auth', SAFE_MESSAGES.unauthorized);
      case 403:
        return new BrowserProviderFailure('auth', SAFE_MESSAGES.forbidden);
      case 404:
        return invalid(SAFE_MESSAGES.notFound);
      default:
        // The adapter deliberately carries no vendor body; only the status is
        // safe to repeat, and no header or token ever reaches this message.
        return new BrowserProviderFailure(
          'network',
          `${SAFE_MESSAGES.unreachable} (HTTP ${error.status})`,
        );
    }
  }
  if (error instanceof LibSQLCursorError)
    return invalid(SAFE_MESSAGES.cursorRetired);
  if (error instanceof LibSQLPipelineError)
    return invalid(SAFE_MESSAGES.relationRejected);
  // Adapter-authored messages are fixed text about the value class or bound,
  // never vendor data. They select a safe diagnosis; the message itself is not
  // repeated.
  const message = adapterMessage(error);
  if (/blob/iu.test(message)) return invalid(SAFE_MESSAGES.blobValue);
  if (/safe.integer|safe-integer|safe integer/iu.test(message))
    return invalid(SAFE_MESSAGES.unsafeNumber);
  if (/duplicate record keys/iu.test(message))
    return invalid(SAFE_MESSAGES.duplicateIdentity);
  if (/maxResponseBytes|maxRequestBytes|more rows than its limit|byte budget/iu.test(message))
    return invalid(SAFE_MESSAGES.boundsExceeded);
  if (/key column|keys must be|identity/iu.test(message))
    return invalid(SAFE_MESSAGES.nullIdentity);
  if (
    error instanceof RangeError ||
    error instanceof TypeError ||
    (error instanceof Error && error.name === 'UnsupportedError')
  )
    return invalid(SAFE_MESSAGES.malformedRow);
  return new BrowserProviderFailure('network', SAFE_MESSAGES.unreachable);
}

/**
 * Exactly one bounded known-relation read. It uses the adapter's cancellable
 * query (the same transport, response and deadline bounds), never metadata
 * discovery, `sqlite_master` or PRAGMA as an authorization or allowlist check.
 *
 * An empty page proves only that no rows are visible to this token. It does not
 * prove the table is empty, that every selected column exists, or that the
 * owner's identity guarantee is true.
 */
async function readConfiguredRelation(
  endpoint: string,
  credentials: LibsqlCredentials,
  relation: LibsqlRelation,
  signal: AbortSignal,
): Promise<void> {
  abortIfNeeded(signal);
  const origin = libsqlOrigin(endpoint);
  const session = createLibsqlSession({
    endpoint: origin,
    credentials,
    relation,
    maxQueryLimit: MAX_QUERY_LIMIT,
    identityScope: libsqlIdentityScope(origin, relation),
  });
  try {
    const page = await session.database.queryWithSignal(
      {
        source: { kind: 'collection', name: relation.table },
        filters: [],
        // The identity is the native key, so it is addressed as DOCUMENT_ID:
        // ordering by a mapped field can never name the key column.
        orders: [{ field: DOCUMENT_ID, direction: 'asc' as const }],
        limit: 1,
      },
      signal,
    );
    abortIfNeeded(signal);
    // The same strict projection the connected executor applies. A visible row
    // that omits a selected column fails this read before Test or Connect
    // reports success, and no second request is made. A present NULL passes,
    // the key-owned identity is restored from record.key.id, and an empty page
    // stays an honest access success.
    projectBrowserProviderAdapterPage(page, {
      schema: {
        tables: [{ name: relation.table, fields: relation.fields }],
      },
      identity: { kind: 'key', field: relation.identity },
      missingFields: 'fail',
    });
  } catch (error) {
    throw configuredFailure(error, signal);
  } finally {
    // Memory-only credentials and headers never outlive this bounded probe.
    session.release();
  }
}

async function testLibsqlConnection(
  request: BrowserProviderConnectionRequest,
): Promise<void> {
  abortIfNeeded(request.signal);
  const credentials = libsqlCredentialsOf(request.credentials);
  // Refuses missing, multi-line and obviously write-capable tokens before I/O.
  libsqlCredentialHeaders(credentials);
  const relation = libsqlConfiguredRelation(request);
  await readConfiguredRelation(
    request.endpoint,
    credentials,
    relation,
    request.signal,
  );
}

async function connectLibsql(
  request: BrowserProviderConnectRequest,
): Promise<BrowserProviderCandidate> {
  abortIfNeeded(request.signal);
  const credentials = libsqlCredentialsOf(request.credentials);
  libsqlCredentialHeaders(credentials);
  const relation = libsqlConfiguredRelation(request);
  // Connect repeats the same bounded known-relation access instead of trusting
  // a form that was never tested (and instead of discovering metadata).
  await readConfiguredRelation(
    request.endpoint,
    credentials,
    relation,
    request.signal,
  );
  abortIfNeeded(request.signal);
  const origin = libsqlOrigin(request.endpoint);
  const session = createLibsqlSession({
    endpoint: origin,
    credentials,
    relation,
    maxQueryLimit: MAX_QUERY_LIMIT,
    identityScope: libsqlIdentityScope(origin, relation),
  });
  const schema: TugQLSchema = Object.freeze({
    tables: Object.freeze([
      Object.freeze({
        name: relation.table,
        fields: Object.freeze([...relation.fields]),
      }),
    ]),
  });
  try {
    const executor = browserProviderAdapterExecutor({
      // The executor forwards the person's structured query unchanged; this
      // source remaps only the configured identity to the adapter's native key
      // in filters/orders, preserving the captured query, other fields, cursor
      // handles, the adapter receiver and the caller's AbortSignal.
      source: libsqlNativeSource(session.database, relation.identity),
      schema,
      // The adapter owns the identity in record.key.id and removes it from the
      // row body; the executor restores it into the selected column with its
      // native string or safe-number type.
      identity: { kind: 'key', field: relation.identity },
      // A configured SQL relation returns every selected column, so a missing
      // non-identity field proves the contract is wrong. NULL is present and
      // stays a NULL; absence must fail instead of fabricating one.
      missingFields: 'fail',
      capabilities: Object.freeze({
        structuredTugQL: true,
        pagination: 'cursor',
        maxLimit: MAX_QUERY_LIMIT,
      }),
      release: session.release,
    });
    return Object.freeze({ executor, dispose: session.release });
  } catch (error) {
    // Never leave a credential-bearing adapter alive when construction fails.
    session.release();
    throw configuredFailure(error, request.signal);
  }
}

/**
 * Configured native libSQL tables through the read-only `NativeLibSQLDatabase`.
 *
 * The managed `LibSQLDatabase` write facade is deliberately not used: this
 * browser provider only executes a bounded, allowlisted native projection and
 * never writes. The person names one existing table, its ordered columns, the
 * identity column and that identity's real SQLite storage class, and states the
 * owner's UNIQUE + NOT NULL guarantee. Test and Connect each perform one
 * bounded ordered read of that relation; a sample is never treated as proof.
 */
export const libsqlBrowserProviderFactory: BrowserProviderFactory = Object.freeze({
  id: PROVIDER_ID,
  title: 'libSQL / Turso protocol (native table)',
  summary:
    'Read one known existing SQLite/libSQL table through the Hrana v3 HTTP protocol. Name the table, ordered columns, identity and its real storage class, and confirm the owner guarantees UNIQUE and NOT NULL. Read-only; no discovery, no SQL editor.',
  credentials: Object.freeze([
    Object.freeze({
      id: 'token',
      label: 'Read-only bearer token',
      secret: true,
      required: true,
      placeholder: 'A short-lived reader token (a: "ro")',
    }),
  ]),
  resource: Object.freeze({
    resourceLabel: 'Table',
    tableLabel: 'Table',
    fieldLabel: 'Column',
    resourcePlaceholder: 'The existing table or view name, for example items',
  }),
  configuredMetadata: 'libsql-known-relation',
  capabilities: Object.freeze({
    structuredTugQL: true,
    pagination: 'cursor',
    maxLimit: MAX_QUERY_LIMIT,
  }),
  testConnection: testLibsqlConnection,
  connect: connectLibsql,
});

/** Exported for the unit contract that pins the safe configuration mapping. */
export const libsqlBrowserProviderInternals = Object.freeze({
  safeMessages: SAFE_MESSAGES,
  providerId: PROVIDER_ID,
  configuredRelation: libsqlConfiguredRelation,
  identityScope: libsqlIdentityScope,
  maxQueryLimit: MAX_QUERY_LIMIT,
  credentials: libsqlCredentialsOf,
  headers: libsqlCredentialHeaders,
  messages: LIBSQL_MESSAGES,
  origin: libsqlOrigin,
});
