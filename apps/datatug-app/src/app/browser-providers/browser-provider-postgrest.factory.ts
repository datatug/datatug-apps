import {
  PostgrestDatabase,
  type PostgrestConnectionStatus,
  type PostgrestDiscovery,
  type PostgrestRelationDiscovery,
} from '@dal-go/dalgo2postgrest';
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

const PROVIDER_ID = 'postgrest';
/** This batch supports only the explicitly shown default id column. */
const ID_COLUMN = 'id';
const MAX_QUERY_LIMIT = 100;

const SAFE_MESSAGES = {
  unauthorized:
    'PostgREST rejected the API key or user token (HTTP 401). Check the publishable key and the signed-in user token.',
  forbidden:
    'This PostgREST role is not allowed to read the database metadata (HTTP 403). Ask the database owner for access.',
  metadataDisabled:
    'This PostgREST server has its OpenAPI metadata disabled, so this page cannot discover and verify tables safely.',
  metadataMalformed:
    'PostgREST returned metadata this page cannot use. Check the server version and the endpoint.',
  noRelations:
    'This user role sees no exposed PostgREST relations. That is not evidence that the database is empty.',
  truncated:
    'PostgREST metadata exceeded this page’s discovery bound, so every relation cannot be listed. This page refuses a partial list.',
  unreachable:
    'The PostgREST server could not be reached from this browser. Check the HTTPS address, the local service, and the server CORS allowlist for this exact origin.',
  invalidCredentials:
    'Enter the publishable (anon) API key and the signed-in user’s bearer token.',
  elevatedKey:
    'Use a publishable (anon) API key and a signed-in user token. Service-role and admin keys are refused by this browser provider.',
  invalidSchema:
    'This PostgREST connection must expose exactly one relation whose name matches the saved resource, and must include the id column.',
  unknownField:
    'The selected PostgREST columns are not all declared for this relation. Run discovery again and select from the declared columns.',
  notQueryable:
    'This PostgREST relation is not safely queryable: it needs a declared field list and a single-column id that the server reports as the primary key or as the configured contract.',
  noUsableRelations:
    'No exposed PostgREST relation has the declared, readable field list and single-column id this browser provider needs.',
} as const;

interface PostgrestCredentials {
  readonly apiKey: string;
  readonly bearer: string;
}

interface PostgrestSession {
  readonly database: PostgrestDatabase;
  readonly release: () => void;
}

interface RetainedHeaders {
  current: Readonly<Record<string, string>>;
}

const ELEVATED_ROLES = new Set([
  'service_role',
  'supabase_admin',
  'authenticator',
  'postgres',
]);

const trim = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

function credentialsOf(
  credentials: Readonly<Record<string, string>>,
): PostgrestCredentials {
  const bearer = trim(credentials['bearer']).replace(/^bearer\s+/iu, '');
  return {
    apiKey: trim(credentials['apiKey']),
    bearer,
  };
}

/**
 * Best-effort refusal of an obviously elevated key. It reads only the JWT
 * payload's `role` claim without verifying or retaining the token: a
 * service-role key must never be encouraged or silently accepted here.
 */
function elevatedRole(token: string): string | undefined {
  const parts = token.split('.');
  if (parts.length !== 3) return undefined;
  const encoded = parts[1] ?? '';
  if (!encoded) return undefined;
  try {
    const padded = encoded.replaceAll('-', '+').replaceAll('_', '/')
      .padEnd(Math.ceil(encoded.length / 4) * 4, '=');
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const payload: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!payload || typeof payload !== 'object' || Array.isArray(payload))
      return undefined;
    const role = (payload as Record<string, unknown>)['role'];
    return typeof role === 'string' && ELEVATED_ROLES.has(role) ? role : undefined;
  } catch {
    // An opaque/non-JWT key has no readable role claim; the server still decides.
    return undefined;
  }
}

function assertNotElevated(credentials: PostgrestCredentials): void {
  if (
    elevatedRole(credentials.apiKey) !== undefined ||
    elevatedRole(credentials.bearer) !== undefined
  )
    throw new BrowserProviderFailure('invalid', SAFE_MESSAGES.elevatedKey);
}

function headersOf(credentials: PostgrestCredentials): Readonly<Record<string, string>> {
  if (!credentials.apiKey || !credentials.bearer)
    throw new BrowserProviderFailure('invalid', SAFE_MESSAGES.invalidCredentials);
  assertNotElevated(credentials);
  return Object.freeze({
    apikey: credentials.apiKey,
    authorization: `Bearer ${credentials.bearer}`,
  });
}

function createSession(
  endpoint: string,
  credentials: PostgrestCredentials,
): PostgrestSession {
  const retained: RetainedHeaders = { current: headersOf(credentials) };
  let released = false;
  const database = new PostgrestDatabase({
    baseUrl: endpoint,
    // The profile normalizer admits plain HTTP only for an explicit loopback
    // development service; the adapter repeats that rule.
    allowInsecureLoopbackHttp: new URL(endpoint).protocol === 'http:',
    idColumn: ID_COLUMN,
    headers: () => retained.current,
  });
  return {
    database,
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
  const error = new Error('The PostgREST operation was cancelled.');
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

function connectionFailure(status: PostgrestConnectionStatus): BrowserProviderFailure {
  switch (status.status) {
    case 'unauthorized':
      return new BrowserProviderFailure('auth', SAFE_MESSAGES.unauthorized);
    case 'forbidden':
      return new BrowserProviderFailure('auth', SAFE_MESSAGES.forbidden);
    case 'metadata-disabled':
      return new BrowserProviderFailure('discovery', SAFE_MESSAGES.metadataDisabled);
    case 'metadata-malformed':
      return new BrowserProviderFailure('discovery', SAFE_MESSAGES.metadataMalformed);
    case 'unreachable':
    default:
      return new BrowserProviderFailure(
        'network',
        status.httpStatus === undefined
          ? SAFE_MESSAGES.unreachable
          : `${SAFE_MESSAGES.unreachable} (HTTP ${status.httpStatus})`,
      );
  }
}

function discoveryFailure(discovery: PostgrestDiscovery): BrowserProviderFailure {
  switch (discovery.reason) {
    case 'unauthorized':
      return new BrowserProviderFailure('auth', SAFE_MESSAGES.unauthorized);
    case 'forbidden':
      return new BrowserProviderFailure('auth', SAFE_MESSAGES.forbidden);
    case 'metadata-disabled':
      return new BrowserProviderFailure('discovery', SAFE_MESSAGES.metadataDisabled);
    case 'no-relations':
      return new BrowserProviderFailure('discovery', SAFE_MESSAGES.noRelations);
    case 'malformed-metadata':
      return new BrowserProviderFailure('discovery', SAFE_MESSAGES.metadataMalformed);
    case 'request-failed':
    default:
      return new BrowserProviderFailure(
        'network',
        discovery.httpStatus === undefined
          ? SAFE_MESSAGES.unreachable
          : `${SAFE_MESSAGES.unreachable} (HTTP ${discovery.httpStatus})`,
      );
  }
}

function queryable(relation: PostgrestRelationDiscovery): boolean {
  return relation.readable &&
    relation.adapterQueryable &&
    relation.fieldsStatus === 'declared' &&
    relation.idColumn.present &&
    relation.idColumn.uniqueStatus !== 'not-unique' &&
    relation.fields.some((field) => field.name === ID_COLUMN);
}

function relationLabel(relation: PostgrestRelationDiscovery): string {
  const identity = relation.idColumn.uniqueStatus === 'declared-primary-key'
    ? `id is the declared primary key`
    : `id is the configured identity contract (server declares no primary key)`;
  return `${relation.name} — ${identity}`.slice(0, 200);
}

function resourceOf(
  relation: PostgrestRelationDiscovery,
): BrowserProviderDiscoveredResource {
  const fields = relation.fields.map((field) => field.name);
  if (!fields.includes(ID_COLUMN))
    throw new BrowserProviderFailure('discovery', SAFE_MESSAGES.notQueryable);
  return Object.freeze({
    resource: relation.name,
    label: relationLabel(relation),
    schema: Object.freeze({
      tables: Object.freeze([
        Object.freeze({
          name: relation.name,
          fields: Object.freeze(fields),
        }),
      ]),
    }),
  });
}

async function loadDiscovery(
  endpoint: string,
  credentials: PostgrestCredentials,
  signal: AbortSignal,
): Promise<PostgrestDiscovery> {
  abortIfNeeded(signal);
  const session = createSession(endpoint, credentials);
  try {
    const discovery = await session.database.discover(signal);
    abortIfNeeded(signal);
    if (discovery.status !== 'available') throw discoveryFailure(discovery);
    if (discovery.truncated)
      throw new BrowserProviderFailure('discovery', SAFE_MESSAGES.truncated);
    return discovery;
  } catch (error) {
    if (cancelled(error, signal)) throw abortError();
    if (error instanceof BrowserProviderFailure) throw error;
    throw new BrowserProviderFailure('network', SAFE_MESSAGES.unreachable);
  } finally {
    session.release();
  }
}

async function testPostgrestConnection(
  request: BrowserProviderConnectionRequest,
): Promise<void> {
  abortIfNeeded(request.signal);
  const session = createSession(request.endpoint, credentialsOf(request.credentials));
  try {
    const status = await session.database.testConnection(request.signal);
    abortIfNeeded(request.signal);
    if (!status.ok) throw connectionFailure(status);
  } catch (error) {
    if (cancelled(error, request.signal)) throw abortError();
    if (error instanceof BrowserProviderFailure) throw error;
    throw new BrowserProviderFailure('network', SAFE_MESSAGES.unreachable);
  } finally {
    session.release();
  }
}

async function discoverPostgrest(
  request: BrowserProviderConnectionRequest,
): Promise<readonly BrowserProviderDiscoveredResource[]> {
  const discovery = await loadDiscovery(
    request.endpoint,
    credentialsOf(request.credentials),
    request.signal,
  );
  const resources = discovery.relations.filter(queryable).map(resourceOf);
  if (!resources.length)
    throw new BrowserProviderFailure('discovery', SAFE_MESSAGES.noUsableRelations);
  return Object.freeze(resources);
}

function validateSchema(
  discovery: PostgrestDiscovery,
  request: BrowserProviderConnectRequest,
): { readonly fields: readonly string[] } {
  const table = singleTable(request.schema);
  if (table.name !== request.resource)
    throw new BrowserProviderFailure('invalid', SAFE_MESSAGES.invalidSchema);
  const relation = discovery.relations.find((candidate) => candidate.name === table.name);
  if (!relation || !queryable(relation))
    throw new BrowserProviderFailure('invalid', SAFE_MESSAGES.notQueryable);
  const declared = new Set(relation.fields.map((field) => field.name));
  if (
    !table.fields.includes(ID_COLUMN) ||
    table.fields.some((field) => !declared.has(field))
  )
    throw new BrowserProviderFailure('invalid', SAFE_MESSAGES.unknownField);
  return { fields: table.fields };
}

function singleTable(schema: TugQLSchema): TugQLSchema['tables'][number] {
  if (schema.tables.length !== 1)
    throw new BrowserProviderFailure('invalid', SAFE_MESSAGES.invalidSchema);
  const table = schema.tables[0];
  if (!table)
    throw new BrowserProviderFailure('invalid', SAFE_MESSAGES.invalidSchema);
  return table;
}

async function connectPostgrest(
  request: BrowserProviderConnectRequest,
): Promise<BrowserProviderCandidate> {
  abortIfNeeded(request.signal);
  const credentials = credentialsOf(request.credentials);
  headersOf(credentials);
  // Connect re-reads metadata instead of trusting a manually typed relation:
  // identity uniqueness and every selected column must be declared by the
  // request role, or the browser would silently produce a lossy result.
  const discovery = await loadDiscovery(
    request.endpoint,
    credentials,
    request.signal,
  );
  const { fields } = validateSchema(discovery, request);
  const session = createSession(request.endpoint, credentials);
  const executor = browserProviderAdapterExecutor({
    source: session.database,
    schema: Object.freeze({
      tables: Object.freeze([
        Object.freeze({
          name: singleTable(request.schema).name,
          fields: Object.freeze([...fields]),
        }),
      ]),
    }),
    identity: { kind: 'key', field: ID_COLUMN },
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
 * Real PostgREST / Supabase relations through the merged PostgREST adapter.
 *
 * Discovery is the request role's bounded OpenAPI metadata, not an
 * administration API. Only relations with a declared or explicitly configured
 * single-column `id`, a declared field list and a readable relation become
 * selectable. The server default PostgREST profile and the endpoint's subpath
 * are used unchanged; this batch does not pretend to offer a schema selector.
 */
export const postgrestBrowserProviderFactory: BrowserProviderFactory = Object.freeze({
  id: PROVIDER_ID,
  title: 'PostgREST / Supabase',
  summary:
    'Read exposed PostgREST or Supabase tables in this browser. The server default PostgREST profile and the endpoint subpath are used; discovery lists only relations with a declared field list and a usable single-column id. Use a publishable (anon) API key and the signed-in user token, never a service-role or admin key. Credentials stay in this page session.',
  credentials: Object.freeze([
    Object.freeze({
      id: 'apiKey',
      label: 'Publishable (anon) API key',
      secret: false,
      required: true,
      placeholder: 'sb_publishable_… or the anon JWT',
    }),
    Object.freeze({
      id: 'bearer',
      label: 'User access token (bearer)',
      secret: true,
      required: true,
      placeholder: 'The signed-in user’s token',
    }),
  ]),
  resource: Object.freeze({
    resourceLabel: 'Table',
    tableLabel: 'Table',
    fieldLabel: 'Column',
    resourcePlaceholder: 'The relation name, for example orders',
  }),
  discovery: 'resources',
  capabilities: Object.freeze({
    structuredTugQL: true,
    pagination: 'cursor',
    maxLimit: MAX_QUERY_LIMIT,
  }),
  testConnection: testPostgrestConnection,
  discover: discoverPostgrest,
  connect: connectPostgrest,
});

/** Exported for the unit contract that pins the safe credential mapping. */
export const postgrestBrowserProviderInternals = Object.freeze({
  elevatedRole,
  safeMessages: SAFE_MESSAGES,
  providerId: PROVIDER_ID,
  idColumn: ID_COLUMN,
});
