import {
  NativeCouchDbDatabase,
  type NativeCouchDbDatabaseOptions,
  type NativeCouchDbDescribe,
  type NativeCouchDbDiscoveredIndex,
  type NativeCouchDbIndex,
} from '@dal-go/dalgo2couchdb';
import { isQueryCancelledError } from '@dalgo/adapter-runtime';
import type { TugQLSchema } from '@dalgo/core';
import {
  BrowserProviderFailure,
  type BrowserProviderCandidate,
  type BrowserProviderConnectRequest,
  type BrowserProviderConnectionRequest,
  type BrowserProviderDiscoveredResource,
  type BrowserProviderFactory,
} from '@datatug/browser-provider';
import { browserProviderAdapterExecutor } from './browser-provider-adapter-executor';

const PROVIDER_ID = 'couchdb';
const IDENTITY_FIELD = '_id';
/** The adapter's honest default; the browser runtime may only tighten it. */
const MAX_QUERY_LIMIT = 1000;

const SAFE_MESSAGES = {
  unauthorized:
    'CouchDB rejected the username and password or the bearer token (HTTP 401). Check the credentials and try again.',
  forbidden:
    'This CouchDB user is not allowed to read this database (HTTP 403). Ask the database owner for read access.',
  notFound:
    'The CouchDB address does not name an existing database. Include the database name in the address, for example https://host/mydb.',
  unreachable:
    'The CouchDB server could not be reached from this browser. Check the HTTPS address, the local service, and the database CORS settings.',
  malformed:
    'CouchDB returned database metadata this page cannot use. Check the database address and try again.',
  fieldsUnavailable:
    'CouchDB did not allow this user to sample document fields. Enter the collection and its fields yourself.',
  noDocuments:
    'This CouchDB database has no documents to sample, so its fields are unknown. Enter the collection and fields yourself.',
  invalidCredentials:
    'Enter a CouchDB username and password, or a bearer token. A bearer token takes precedence over a username and password.',
  invalidSchema:
    'This CouchDB connection must expose exactly one collection whose name matches the saved resource.',
  noIdentity:
    'Select the _id field so each CouchDB document keeps its native identity.',
} as const;

interface CouchDbCredentials {
  readonly username: string;
  readonly password: string;
  readonly bearer: string;
}

interface CouchDbSession {
  readonly database: NativeCouchDbDatabase;
  readonly release: () => void;
}

interface RetainedHeaders {
  current: Readonly<Record<string, string>>;
}

const trim = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

function credentialsOf(
  credentials: Readonly<Record<string, string>>,
): CouchDbCredentials {
  return {
    username: trim(credentials['username']),
    password: typeof credentials['password'] === 'string' ? credentials['password'] : '',
    bearer: trim(credentials['bearer']),
  };
}

function authorization(credentials: CouchDbCredentials): string {
  if (credentials.bearer) return `Bearer ${credentials.bearer}`;
  if (credentials.username && credentials.password)
    return `Basic ${base64Utf8(`${credentials.username}:${credentials.password}`)}`;
  throw new BrowserProviderFailure('invalid', SAFE_MESSAGES.invalidCredentials);
}

/** Base64 for UTF-8 text without relying on a Latin-1-only `btoa` input. */
function base64Utf8(value: string): string {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/**
 * Derives the one existing database the endpoint names. The adapter enforces
 * the same rule again; this mapping exists only to turn a malformed address
 * into a safe, plain-language failure before any vendor I/O.
 */
export function couchDatabaseName(endpoint: string): string {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new BrowserProviderFailure('invalid', SAFE_MESSAGES.notFound);
  }
  const segments = url.pathname.split('/').filter((segment) => segment.length > 0);
  if (segments.length !== 1)
    throw new BrowserProviderFailure('invalid', SAFE_MESSAGES.notFound);
  const name = decodeURIComponent(segments[0] ?? '');
  if (!name || name.startsWith('_'))
    throw new BrowserProviderFailure('invalid', SAFE_MESSAGES.notFound);
  return name;
}

function createSession(
  endpoint: string,
  credentials: CouchDbCredentials,
  collection: string,
  options: {
    readonly permittedIndexes?: readonly NativeCouchDbIndex[];
  } = {},
): CouchDbSession {
  const retained: RetainedHeaders = {
    current: Object.freeze({ authorization: authorization(credentials) }),
  };
  let released = false;
  const databaseOptions: NativeCouchDbDatabaseOptions = {
    databaseUrl: endpoint,
    collection,
    maxQueryLimit: MAX_QUERY_LIMIT,
    // Re-evaluated for every request; clearing the cell on dispose leaves a
    // later accidental request unauthenticated instead of sending a stale token.
    headers: () => retained.current,
    ...(options.permittedIndexes !== undefined
      ? { permittedIndexes: options.permittedIndexes }
      : {}),
  };
  return {
    database: new NativeCouchDbDatabase(databaseOptions),
    release: () => {
      if (released) return;
      released = true;
      retained.current = Object.freeze({});
    },
  };
}

function abortIfNeeded(signal: AbortSignal): void {
  if (signal.aborted) throw abortError();
}

function abortError(): Error {
  const error = new Error('The CouchDB operation was cancelled.');
  error.name = 'AbortError';
  return error;
}

function cancelled(
  error: unknown,
  signal: AbortSignal | undefined,
): boolean {
  return !!signal?.aborted ||
    isQueryCancelledError(error) ||
    (error instanceof Error && error.name === 'AbortError');
}

function couchFailure(reason: string | undefined, httpStatus?: number): BrowserProviderFailure {
  switch (reason) {
    case 'unauthorized':
      return new BrowserProviderFailure('auth', SAFE_MESSAGES.unauthorized);
    case 'forbidden':
      return new BrowserProviderFailure('auth', SAFE_MESSAGES.forbidden);
    case 'not-found':
      return new BrowserProviderFailure('invalid', SAFE_MESSAGES.notFound);
    case 'malformed':
      return new BrowserProviderFailure('discovery', SAFE_MESSAGES.malformed);
    case 'unavailable':
    default:
      return new BrowserProviderFailure(
        'network',
        httpStatus === undefined
          ? SAFE_MESSAGES.unreachable
          : `${SAFE_MESSAGES.unreachable} (HTTP ${httpStatus})`,
      );
  }
}

/**
 * Only a complete, non-partial JSON Mango index that ends with `_id` can make
 * an ordered DALgo query deterministic. A partitioned index, a text index, an
 * incomplete direction list or a special index is refused rather than guessed.
 */
export function couchPermittedIndexes(
  discovery: NativeCouchDbDescribe['indexes'],
): readonly NativeCouchDbIndex[] {
  if (discovery.status !== 'available') return Object.freeze([]);
  const permitted: NativeCouchDbIndex[] = [];
  const seen = new Set<string>();
  for (const index of discovery.indexes) {
    const candidate = permittedIndex(index);
    if (!candidate) continue;
    const key = `${candidate.ddoc}\u0000${candidate.name}\u0000${candidate.fields
      .map((field) => `${field.field}:${field.direction}`)
      .join(',')}`;
    if (seen.has(key)) continue;
    seen.add(key);
    permitted.push(candidate);
    if (permitted.length >= 100) break;
  }
  return Object.freeze(permitted);
}

function permittedIndex(index: NativeCouchDbDiscoveredIndex): NativeCouchDbIndex | undefined {
  if (index.type !== 'json' || index.partial || index.partitioned === true) return undefined;
  if (!index.ddoc || !index.ddoc.startsWith('_design/')) return undefined;
  if (!index.name || index.name.length > 256) return undefined;
  if (index.fields.length < 1 || index.fields.length > 10) return undefined;
  const fields = index.fields.flatMap((field) =>
    field.field && (field.direction === 'asc' || field.direction === 'desc')
      ? [{ field: field.field, direction: field.direction }]
      : [],
  );
  if (fields.length !== index.fields.length) return undefined;
  if (new Set(fields.map((field) => field.field)).size !== fields.length) return undefined;
  if (fields[fields.length - 1]?.field !== IDENTITY_FIELD) return undefined;
  return Object.freeze({
    ddoc: index.ddoc,
    name: index.name,
    fields: Object.freeze(fields.map((field) => Object.freeze(field))),
  });
}

function validateConnectRequest(request: BrowserProviderConnectRequest): {
  readonly collection: string;
  readonly fields: readonly string[];
} {
  const table = singleTable(request.schema);
  if (table.name !== request.resource)
    throw new BrowserProviderFailure('invalid', SAFE_MESSAGES.invalidSchema);
  if (!table.fields.includes(IDENTITY_FIELD))
    throw new BrowserProviderFailure('invalid', SAFE_MESSAGES.noIdentity);
  return { collection: table.name, fields: table.fields };
}

function singleTable(schema: TugQLSchema): TugQLSchema['tables'][number] {
  if (schema.tables.length !== 1)
    throw new BrowserProviderFailure('invalid', SAFE_MESSAGES.invalidSchema);
  const table = schema.tables[0];
  if (!table)
    throw new BrowserProviderFailure('invalid', SAFE_MESSAGES.invalidSchema);
  return table;
}

async function describe(
  endpoint: string,
  credentials: CouchDbCredentials,
  collection: string,
  signal: AbortSignal,
): Promise<NativeCouchDbDescribe> {
  abortIfNeeded(signal);
  const session = createSession(endpoint, credentials, collection);
  try {
    const description = await session.database.describe(signal);
    if (!description.database.ok)
      throw couchFailure(
        description.database.reason,
        description.database.httpStatus,
      );
    return description;
  } catch (error) {
    if (cancelled(error, signal)) throw abortError();
    if (error instanceof BrowserProviderFailure) throw error;
    throw new BrowserProviderFailure('network', SAFE_MESSAGES.unreachable);
  } finally {
    session.release();
  }
}

async function testCouchConnection(
  request: BrowserProviderConnectionRequest,
): Promise<void> {
  abortIfNeeded(request.signal);
  const credentials = credentialsOf(request.credentials);
  authorization(credentials);
  const collection = couchDatabaseName(request.endpoint);
  const session = createSession(request.endpoint, credentials, collection);
  try {
    const result = await session.database.testConnection(request.signal);
    abortIfNeeded(request.signal);
    if (result.ok) return;
    throw couchFailure(result.reason, result.httpStatus);
  } catch (error) {
    if (cancelled(error, request.signal)) throw abortError();
    if (error instanceof BrowserProviderFailure) throw error;
    throw new BrowserProviderFailure('network', SAFE_MESSAGES.unreachable);
  } finally {
    session.release();
  }
}

async function discoverCouch(
  request: BrowserProviderConnectionRequest,
): Promise<readonly BrowserProviderDiscoveredResource[]> {
  abortIfNeeded(request.signal);
  const credentials = credentialsOf(request.credentials);
  authorization(credentials);
  const database = couchDatabaseName(request.endpoint);
  const description = await describe(
    request.endpoint,
    credentials,
    database,
    request.signal,
  );
  const fields = description.fields;
  if (fields.status === 'unavailable')
    throw new BrowserProviderFailure('discovery', SAFE_MESSAGES.fieldsUnavailable);
  if (!fields.fields.length)
    throw new BrowserProviderFailure('discovery', SAFE_MESSAGES.noDocuments);
  const sample = fields.status === 'sampled'
    ? `fields sampled from ${fields.sampleSize} document${fields.sampleSize === 1 ? '' : 's'}${
        fields.truncated ? ' (sample limit reached; more fields may exist)' : ''
      }`
    : 'configured fields';
  return Object.freeze([
    Object.freeze({
      resource: database,
      label: `${database} — ${sample}; no other CouchDB database is listed`.slice(0, 200),
      schema: Object.freeze({
        tables: Object.freeze([
          Object.freeze({
            name: database,
            fields: Object.freeze([...fields.fields]),
          }),
        ]),
      }),
    }),
  ]);
}

async function connectCouch(
  request: BrowserProviderConnectRequest,
): Promise<BrowserProviderCandidate> {
  abortIfNeeded(request.signal);
  const credentials = credentialsOf(request.credentials);
  authorization(credentials);
  const { collection, fields } = validateConnectRequest(request);
  // Index metadata is read at connect time so ordered queries are admitted
  // only from the indexes this database really has.
  const description = await describe(
    request.endpoint,
    credentials,
    collection,
    request.signal,
  );
  abortIfNeeded(request.signal);
  const permittedIndexes = couchPermittedIndexes(description.indexes);
  const session = createSession(request.endpoint, credentials, collection, {
    permittedIndexes,
  });
  const executor = browserProviderAdapterExecutor({
    source: session.database,
    schema: Object.freeze({
      tables: Object.freeze([
        Object.freeze({ name: collection, fields: Object.freeze([...fields]) }),
      ]),
    }),
    identity: { kind: 'native', field: IDENTITY_FIELD },
    capabilities: Object.freeze({
      structuredTugQL: true,
      pagination: 'cursor',
      maxLimit: MAX_QUERY_LIMIT,
    }),
    release: session.release,
  });
  return Object.freeze({ executor, dispose: session.release });
}

/**
 * Real Apache CouchDB application documents through the merged native adapter.
 *
 * One address names one existing database and one configured logical
 * collection. Ordered queries are admitted only through complete, non-partial
 * JSON indexes discovered from that database. The factory never lists other
 * databases and never rewrites documents into a DALgo envelope.
 */
export const couchDbBrowserProviderFactory: BrowserProviderFactory = Object.freeze({
  id: PROVIDER_ID,
  title: 'CouchDB',
  summary:
    'Read existing Apache CouchDB documents in this browser. Enter the address of one database; only that database and its one collection are read, and ordered queries use an existing complete JSON index. Credentials stay in this page session.',
  credentials: Object.freeze([
    Object.freeze({
      id: 'username',
      label: 'Username',
      secret: false,
      required: false,
      placeholder: 'Optional with a bearer token',
    }),
    Object.freeze({
      id: 'password',
      label: 'Password',
      secret: true,
      required: false,
    }),
    Object.freeze({
      id: 'bearer',
      label: 'Bearer token',
      secret: true,
      required: false,
      placeholder: 'Takes precedence over username and password',
    }),
  ]),
  resource: Object.freeze({
    resourceLabel: 'Collection',
    tableLabel: 'Collection',
    fieldLabel: 'Field',
    resourcePlaceholder: 'The database name, for example app',
  }),
  discovery: 'resources',
  capabilities: Object.freeze({
    structuredTugQL: true,
    pagination: 'cursor',
    maxLimit: MAX_QUERY_LIMIT,
  }),
  testConnection: testCouchConnection,
  discover: discoverCouch,
  connect: connectCouch,
});

/** Exported for the unit contract that pins the safe credential mapping. */
export const couchDbBrowserProviderInternals = Object.freeze({
  couchDatabaseName,
  couchPermittedIndexes,
  safeMessages: SAFE_MESSAGES,
  providerId: PROVIDER_ID,
  identityField: IDENTITY_FIELD,
});
