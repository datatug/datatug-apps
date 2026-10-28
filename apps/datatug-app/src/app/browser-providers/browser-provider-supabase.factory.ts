import {
  PostgrestHttpError,
  PostgrestRequestError,
} from '@dal-go/dalgo2postgrest';
import { isQueryCancelledError } from '@dalgo/adapter-runtime';
import type { TugQLSchema } from '@dalgo/core';
import {
  BrowserProviderFailure,
  type BrowserProviderCandidate,
  type BrowserProviderConfiguredMetadata,
  type BrowserProviderConnectRequest,
  type BrowserProviderConnectionRequest,
  type BrowserProviderFactory,
} from '@datatug/browser-provider';
import { browserProviderAdapterExecutor, projectBrowserProviderAdapterPage } from './browser-provider-adapter-executor';
import {
  createPostgrestSession,
  postgrestCredentialHeaders,
  postgrestCredentialsOf,
  type PostgrestCredentials,
} from './browser-provider-postgrest-auth';

const PROVIDER_ID = 'supabase';
const MAX_QUERY_LIMIT = 1000;
/** The adapter enforces the same simple-identifier rule. */
const SQL_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/u;
/** Mirrors the profile normalizer's bound for this one selected table. */
const MAX_FIELDS = 256;

const SAFE_MESSAGES = {
  unauthorized:
    'Supabase PostgREST rejected the API key or user token (HTTP 401). Check the publishable key and the signed-in user token.',
  forbidden:
    'This Supabase role is not allowed to read the configured table (HTTP 403). Ask the database owner for read access or a policy that permits this user.',
  relationMissing:
    'This Supabase endpoint does not expose the configured table at this address (HTTP 404). Check the table name and the /rest/v1 endpoint.',
  requestRejected:
    'Supabase rejected the configured table or column names (HTTP 400). Check the table and the selected columns.',
  unreachable:
    'The Supabase endpoint could not be reached from this browser. Check the HTTPS address and the server CORS allowlist for this exact origin. If the request did reach the database, a returned row may contain a number or identity this page cannot represent losslessly; nothing was rounded, coerced or dropped.',
  missingConfiguration:
    'Enter one known table, its selected columns and the database owner’s UNIQUE and NOT NULL identity guarantee before testing or connecting.',
  invalidTable:
    'The configured Supabase table must be one simple table name, and the selected table must match it.',
  invalidIdentity:
    'The guaranteed identity must be one selected column with a simple column name, marked UNIQUE and NOT NULL by the database owner.',
  invalidColumn:
    'Every selected Supabase column must be a simple column name.',
  tooManyColumns:
    'A configured Supabase table can select at most 256 columns.',
  duplicateColumn:
    'A selected Supabase column is declared twice. Remove the duplicate.',
  qualifiedTable:
    'This Supabase provider reads the endpoint’s default PostgREST profile. Remove the table’s schema or database qualifier, which this configured mode cannot address.',
  invalidMetadataSource:
    'The Supabase identity contract must be recorded as the database owner’s explicit guarantee, not as discovered or verified metadata.',
  unsafeIdentityRow:
    'Supabase returned a row whose identity is missing or cannot be represented losslessly (NULL, an unsafe number or a non-text/non-number value). This page refuses to round, coerce or drop that row.',
  unsafeNumber:
    'Supabase returned a number that JavaScript cannot round-trip without losing precision. This page refuses to round, coerce or drop that row.',
  malformedRow:
    'Supabase returned a row this page cannot use. Check the selected columns and try again.',
} as const;

interface ConfiguredRelation {
  readonly table: string;
  readonly fields: readonly string[];
  readonly identity: string;
}

const trim = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

function invalid(message: string): BrowserProviderFailure {
  return new BrowserProviderFailure('invalid', message);
}

function abortIfNeeded(signal: AbortSignal): void {
  if (signal.aborted) throw abortError();
}

function abortError(): Error {
  const error = new Error('The Supabase operation was cancelled.');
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
 * when `connect` is called directly. The coordinator already normalizes the
 * same shape; this repeats the bounds at the vendor boundary.
 */
export function supabaseConfiguredRelation(
  request: BrowserProviderConnectionRequest | BrowserProviderConnectRequest,
): ConfiguredRelation {
  const configured: BrowserProviderConfiguredMetadata | undefined =
    request.configuredMetadata;
  if (!configured)
    throw invalid(SAFE_MESSAGES.missingConfiguration);
  if (configured.kind !== 'postgrest-known-relation')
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
      key !== 'unique' &&
      key !== 'nonNull' &&
      key !== 'source'
    )
      throw invalid(SAFE_MESSAGES.missingConfiguration);
  if (
    !identity ||
    identity.unique !== true ||
    identity.nonNull !== true ||
    identity.source !== 'user-guarantee'
  )
    throw invalid(SAFE_MESSAGES.invalidMetadataSource);
  const column = trim(identity.column);
  if (!SQL_IDENTIFIER.test(column))
    throw invalid(SAFE_MESSAGES.invalidIdentity);
  const table = trim(request.resource);
  if (!SQL_IDENTIFIER.test(table))
    throw invalid(SAFE_MESSAGES.invalidTable);
  const schema = request.schema;
  if (!schema || !Array.isArray(schema.tables) || schema.tables.length !== 1)
    throw invalid(SAFE_MESSAGES.invalidTable);
  const declared = schema.tables[0];
  if (!declared || declared.name !== table)
    throw invalid(SAFE_MESSAGES.invalidTable);
  // This mode has no schema or database selector and builds the adapter with
  // the default PostgREST profile. A qualified declaration must be refused
  // before I/O instead of testing the default table and then dropping it.
  if (declared.schema !== undefined || declared.database !== undefined)
    throw invalid(SAFE_MESSAGES.qualifiedTable);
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
  if (fields.length > MAX_FIELDS)
    throw invalid(SAFE_MESSAGES.tooManyColumns);
  const seen = new Set<string>();
  for (const field of fields) {
    if (seen.has(field)) throw invalid(SAFE_MESSAGES.duplicateColumn);
    seen.add(field);
  }
  if (!fields.includes(column))
    throw invalid(SAFE_MESSAGES.invalidIdentity);
  // Preserve the person's selected column order exactly; the executor maps by
  // that order and never by the vendor's response property order.
  return Object.freeze({
    table,
    fields: Object.freeze([...fields]),
    identity: column,
  });
}

function configuredFailure(
  error: unknown,
  signal: AbortSignal | undefined,
): BrowserProviderFailure | Error {
  if (cancelled(error, signal)) return abortError();
  if (error instanceof BrowserProviderFailure) return error;
  if (error instanceof PostgrestHttpError) {
    switch (error.status) {
      case 401:
        return new BrowserProviderFailure('auth', SAFE_MESSAGES.unauthorized);
      case 403:
        return new BrowserProviderFailure('auth', SAFE_MESSAGES.forbidden);
      case 404:
        return new BrowserProviderFailure('invalid', SAFE_MESSAGES.relationMissing);
      case 400:
        return new BrowserProviderFailure('invalid', SAFE_MESSAGES.requestRejected);
      default:
        // The adapter deliberately carries no vendor body; only the status is
        // safe to repeat, and no header or token ever reaches this message.
        return new BrowserProviderFailure(
          'network',
          `${SAFE_MESSAGES.unreachable} (HTTP ${error.status})`,
        );
    }
  }
  if (error instanceof PostgrestRequestError)
    return new BrowserProviderFailure('network', SAFE_MESSAGES.unreachable);
  if (error instanceof TypeError) {
    // The merged adapter raises TypeError for a row missing its identity or
    // carrying an unsafe/-0 numerical identity. Never turn that into a value.
    const message = error.message;
    if (/precision|round-trip/iu.test(message))
      return new BrowserProviderFailure('invalid', SAFE_MESSAGES.unsafeNumber);
    if (/identity|id column|lossless/iu.test(message))
      return new BrowserProviderFailure('invalid', SAFE_MESSAGES.unsafeIdentityRow);
    return new BrowserProviderFailure('invalid', SAFE_MESSAGES.malformedRow);
  }
  // A query-bounds/unsupported failure is a configuration problem in this path.
  return new BrowserProviderFailure('invalid', SAFE_MESSAGES.malformedRow);
}

/**
 * Exactly one bounded known-relation read. It uses the merged adapter's
 * cancellable query (the same transport, response and deadline bounds), never
 * OpenAPI, the API root, an administration endpoint or a discovery scan.
 *
 * An empty page proves only that no rows are visible to this role. It does not
 * prove the table is empty, that every selected column exists, or that the
 * owner's identity guarantee is true.
 */
async function readConfiguredRelation(
  endpoint: string,
  credentials: PostgrestCredentials,
  relation: ConfiguredRelation,
  signal: AbortSignal,
): Promise<void> {
  abortIfNeeded(signal);
  // A fresh non-secret identity scope means a cursor from another session (or
  // another principal's tab) cannot be replayed here.
  const session = createPostgrestSession({
    endpoint,
    credentials,
    idColumn: relation.identity,
    identityScope: `supabase-configured-${crypto.randomUUID()}`,
    maxQueryLimit: MAX_QUERY_LIMIT,
  });
  try {
    const page = await session.database.queryWithSignal(
      {
        source: { kind: 'collection', name: relation.table },
        filters: [],
        orders: [{ field: relation.identity, direction: 'asc' as const }],
        limit: 1,
      },
      signal,
    );
    abortIfNeeded(signal);
    // The same strict projection the connected executor applies. A visible row
    // that omits a selected non-identity column fails this read before Test or
    // Connect reports success, and no second request is made. A present NULL
    // passes, the key-owned identity is restored from record.key.id, and an
    // empty page stays an honest access success.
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

async function testSupabaseConnection(
  request: BrowserProviderConnectionRequest,
): Promise<void> {
  abortIfNeeded(request.signal);
  const credentials = postgrestCredentialsOf(request.credentials);
  // Refuses missing credentials and any elevated/server key before I/O.
  postgrestCredentialHeaders(credentials);
  const relation = supabaseConfiguredRelation(request);
  await readConfiguredRelation(
    request.endpoint,
    credentials,
    relation,
    request.signal,
  );
}

async function connectSupabase(
  request: BrowserProviderConnectRequest,
): Promise<BrowserProviderCandidate> {
  abortIfNeeded(request.signal);
  const credentials = postgrestCredentialsOf(request.credentials);
  postgrestCredentialHeaders(credentials);
  const relation = supabaseConfiguredRelation(request);
  // Connect repeats the same bounded known-relation access instead of trusting
  // a form that was never tested (and instead of discovering metadata).
  await readConfiguredRelation(
    request.endpoint,
    credentials,
    relation,
    request.signal,
  );
  abortIfNeeded(request.signal);
  const session = createPostgrestSession({
    endpoint: request.endpoint,
    credentials,
    idColumn: relation.identity,
    identityScope: `supabase-configured-${crypto.randomUUID()}`,
    maxQueryLimit: MAX_QUERY_LIMIT,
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
      source: session.database,
      schema,
      // The adapter owns the identity in record.key.id and removes it from the
      // row body; the executor restores it into the selected column.
      identity: { kind: 'key', field: relation.identity },
      // A configured SQL relation was told to return every selected column, so
      // a missing non-identity field proves the contract is wrong. NULL is
      // present and stays a NULL; absence must fail instead of fabricating one.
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
 * Configured Supabase relations through the merged PostgREST adapter.
 *
 * Supabase's Kong gateway commonly refuses the API-root OpenAPI document to a
 * publishable key, so this distinct provider never reads metadata: the person
 * names one known table, selects its columns and guarantees a single UNIQUE,
 * NOT NULL identity column. Test and Connect each perform one bounded ordered
 * read of that relation. The guarantee is the owner's, not something a sample
 * can prove, and a false guarantee can still hide duplicates at keyset
 * boundaries; observed duplicates within this query's result are refused.
 */
export const supabaseBrowserProviderFactory: BrowserProviderFactory = Object.freeze({
  id: PROVIDER_ID,
  title: 'Supabase (configured table)',
  summary:
    'Read one known Supabase/PostgREST table when the gateway hides API metadata. Name the table and columns, and confirm the owner guarantees a UNIQUE, NOT NULL identity. No discovery; use a publishable key and user token, never a server key.',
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
    resourcePlaceholder: 'The exposed relation name, for example orders',
  }),
  configuredMetadata: 'postgrest-known-relation',
  capabilities: Object.freeze({
    structuredTugQL: true,
    pagination: 'cursor',
    maxLimit: MAX_QUERY_LIMIT,
  }),
  testConnection: testSupabaseConnection,
  connect: connectSupabase,
});

/** Exported for the unit contract that pins the safe configuration mapping. */
export const supabaseBrowserProviderInternals = Object.freeze({
  safeMessages: SAFE_MESSAGES,
  providerId: PROVIDER_ID,
  configuredRelation: supabaseConfiguredRelation,
});
