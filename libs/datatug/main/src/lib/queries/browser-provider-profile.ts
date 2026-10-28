import type { TugQLSchema } from '@dalgo/core';
import type { BrowserProviderConfiguredMetadata } from '@datatug/browser-provider';
import type { IProjectRef } from '../core/project-context';
import { QueryDispatchError } from './query-dispatch';

/**
 * A device-local browser provider profile is scoped to one signed-in principal,
 * project revision and environment. It never carries credentials: the secret is
 * supplied to the adapter factory for this page lifetime only.
 */
export interface BrowserProviderScope {
  readonly principal: string;
  readonly projectRef: IProjectRef;
  readonly environment: string;
}

/** Non-secret configuration a user may reopen on this device. */
export interface BrowserProviderProfileDefinition {
  readonly id: string;
  readonly providerId: string;
  /** Public HTTPS endpoint (loopback HTTP is allowed for local services). */
  readonly endpoint: string;
  /** One database/namespace/resource identifier, never a URL or credential. */
  readonly resource: string;
  /** Allowlisted tables and fields the adapter may query. */
  readonly schema: TugQLSchema;
  /**
   * The owner-guaranteed identity contract for a provider that has no readable
   * metadata document. It is one fixed, non-secret shape (never free-form
   * options, headers or credential references) and is required by its provider.
   */
  readonly configuredMetadata?: BrowserProviderConfiguredMetadata;
}

export interface BrowserProviderProfile extends BrowserProviderProfileDefinition {
  /** Device-local creation instant; preserved across edits and reopen. */
  readonly createdAt: string;
}

const PROFILE_ID = /^browser-provider-[a-f0-9-]{36}$/u;
const PROVIDER_ID = /^[a-z][a-z0-9-]{0,39}$/u;
const RESOURCE = /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}$/u;
/** PostgreSQL's simple identifier shape; the adapter enforces the same rule. */
const SQL_IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/u;
const PROFILE_KEYS = new Set([
  'id',
  'providerId',
  'endpoint',
  'resource',
  'schema',
  'configuredMetadata',
  'createdAt',
]);
const CONFIGURED_METADATA_KEYS = new Set(['kind', 'identity']);
const CONFIGURED_IDENTITY_KEYS = new Set([
  'column',
  'unique',
  'nonNull',
  'source',
]);
const CONFIGURED_IDENTITY_TYPE_KEY = 'type';
const IDENTITY_KEY_TYPES = new Set(['text', 'integer', 'real']);
/**
 * The providers whose Test/Connect is defined by one known relation and an
 * owner guarantee rather than a metadata document, and the exact configured
 * shape each accepts. A property of the adapter seam, not of any project or
 * saved query: a foreign kind is refused rather than reinterpreted.
 */
const CONFIGURED_METADATA_PROVIDERS: Readonly<
  Record<string, BrowserProviderConfiguredMetadata['kind']>
> = Object.freeze({
  supabase: 'postgrest-known-relation',
  libsql: 'libsql-known-relation',
});
const SAFE_CONFIGURE_SOURCE_MESSAGE =
  'The configured browser provider identity must be an explicit database-owner guarantee, not described as discovered or verified.';
const CONFIGURED_REQUIRED_MESSAGE =
  'This browser provider requires one known table, its selected columns and the owner’s UNIQUE and NOT NULL identity guarantee.';
const NATIVE_CONFIGURED_REQUIRED_MESSAGE =
  'This browser provider requires one known table, its selected columns, the identity’s native storage class and the owner’s UNIQUE and NOT NULL identity guarantee.';
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export const isBrowserProviderProfileId = (id: string): boolean =>
  PROFILE_ID.test(id);

const isLoopbackHost = (host: string): boolean =>
  LOOPBACK_HOSTS.has(host) || host.endsWith('.localhost');

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * Identity of everything a persisted profile and a live runtime binding must
 * agree on. Two principals never share an entry even in the same project.
 */
export function browserProviderScopeKey(scope: BrowserProviderScope): string {
  const ref = scope.projectRef;
  return JSON.stringify([
    ref.storeId,
    ref.projectId,
    ref.spaceID ?? '',
    ref.branch ?? '',
    ref.projectApi ?? '',
    scope.principal,
    scope.environment,
  ]);
}

export function validateBrowserProviderScope(scope: BrowserProviderScope): void {
  if (!scope || typeof scope !== 'object')
    throw new QueryDispatchError('A browser provider scope is required.');
  if (typeof scope.principal !== 'string' || !scope.principal.trim() || scope.principal.length > 256)
    throw new QueryDispatchError('Browser provider profiles require a signed-in principal.');
  if (typeof scope.environment !== 'string' || !scope.environment.trim() || scope.environment.length > 128)
    throw new QueryDispatchError('Browser provider profiles require a selected environment.');
  const ref = scope.projectRef;
  if (!ref || typeof ref.storeId !== 'string' || !ref.storeId || typeof ref.projectId !== 'string' || !ref.projectId)
    throw new QueryDispatchError('Browser provider profiles require a project.');
}

export function sameBrowserProviderProject(
  left: IProjectRef,
  right: IProjectRef,
): boolean {
  return left.storeId === right.storeId &&
    left.projectId === right.projectId &&
    (left.spaceID ?? '') === (right.spaceID ?? '') &&
    (left.branch ?? '') === (right.branch ?? '') &&
    (left.projectApi ?? '') === (right.projectApi ?? '');
}

export function browserProviderScopeMatches(
  scope: BrowserProviderScope,
  request: { readonly principal?: string; readonly projectRef: IProjectRef; readonly environment?: string },
): boolean {
  return scope.principal === (request.principal ?? '') &&
    scope.environment === (request.environment ?? '') &&
    sameBrowserProviderProject(scope.projectRef, request.projectRef);
}

/**
 * Browser code cannot resolve DNS or prove a public address the way a server
 * can, so this only rejects what a URL proves: non-HTTPS remote endpoints,
 * embedded user information and credential-bearing query/fragment parts.
 */
export function normalizeBrowserProviderEndpoint(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 2048)
    throw new QueryDispatchError('The browser provider endpoint must be a valid URL.');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new QueryDispatchError('The browser provider endpoint must be a valid URL.');
  }
  const loopback = isLoopbackHost(url.hostname.toLowerCase());
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))
    throw new QueryDispatchError('The browser provider endpoint must use HTTPS unless it is a loopback local service.');
  if (!url.hostname || url.username || url.password)
    throw new QueryDispatchError('The browser provider endpoint must not contain user information.');
  if (url.search || url.hash)
    throw new QueryDispatchError('The browser provider endpoint must not contain query or fragment secrets.');
  return url.href;
}

export function normalizeBrowserProviderResource(raw: unknown): string {
  if (typeof raw !== 'string' || !RESOURCE.test(raw) || raw.includes('..'))
    throw new QueryDispatchError('Invalid browser provider resource identifier.');
  return raw;
}

export function normalizeBrowserProviderSchema(schema: TugQLSchema): TugQLSchema {
  if (!isPlainObject(schema) || !Array.isArray(schema.tables) || schema.tables.length < 1 || schema.tables.length > 64)
    throw new QueryDispatchError('A browser provider profile requires 1 to 64 allowlisted tables.');
  const tables = schema.tables.map((table) => {
    if (!isPlainObject(table)) throw new QueryDispatchError('A browser provider profile table name is invalid.');
    const name = table['name'];
    const rawFields = table['fields'];
    if (typeof name !== 'string' || !name.trim() || name.length > 128)
      throw new QueryDispatchError('A browser provider profile table name is invalid.');
    if (!Array.isArray(rawFields) || rawFields.length < 1 || rawFields.length > 256)
      throw new QueryDispatchError('A browser provider profile table requires 1 to 256 fields.');
    const seen = new Set<string>();
    const fields = rawFields.map((field) => {
      if (typeof field !== 'string' || !field.trim() || field.length > 128)
        throw new QueryDispatchError('A browser provider profile field name is invalid.');
      if (seen.has(field))
        throw new QueryDispatchError('A browser provider profile field is declared twice.');
      seen.add(field);
      return field;
    });
    const database = table['database'];
    const schemaName = table['schema'];
    if (database !== undefined && (typeof database !== 'string' || !database.trim() || database.length > 128))
      throw new QueryDispatchError('A browser provider profile database name is invalid.');
    if (schemaName !== undefined && (typeof schemaName !== 'string' || !schemaName.trim() || schemaName.length > 128))
      throw new QueryDispatchError('A browser provider profile schema name is invalid.');
    return Object.freeze({
      name,
      ...(database !== undefined ? { database } : {}),
      ...(schemaName !== undefined ? { schema: schemaName } : {}),
      fields: Object.freeze(fields),
    });
  });
  return Object.freeze({ tables: Object.freeze(tables) });
}

/**
 * Validates the one bounded configured-metadata shape. Every nested key is
 * allowlisted, so a token, arbitrary header, vendor option or free-form JSON
 * cannot be persisted or sent to a provider. The resource, the single schema
 * table, the selected field list and the guaranteed identity must all agree.
 */
export function normalizeBrowserProviderConfiguredMetadata(
  raw: unknown,
  context: {
    readonly providerId: string;
    readonly resource: string;
    readonly schema: TugQLSchema;
  },
): BrowserProviderConfiguredMetadata | undefined {
  const expectedKind = CONFIGURED_METADATA_PROVIDERS[context.providerId];
  const supported = expectedKind !== undefined;
  const native = expectedKind === 'libsql-known-relation';
  if (raw === undefined) {
    // The configured provider cannot run a lossy query without this contract;
    // every other provider keeps its metadata/legacy behavior unchanged.
    if (supported)
      throw new QueryDispatchError(
        native
          ? NATIVE_CONFIGURED_REQUIRED_MESSAGE
          : CONFIGURED_REQUIRED_MESSAGE,
      );
    return undefined;
  }
  if (!supported)
    throw new QueryDispatchError(
      'Configured metadata is not supported by this browser provider.',
    );
  if (!isPlainObject(raw))
    throw new QueryDispatchError('The configured browser provider metadata is invalid.');
  const kind = raw['kind'];
  // The kind is part of the provider contract: another configured provider's
  // shape (or an invented one) must never be reinterpreted here.
  if (kind !== expectedKind)
    throw new QueryDispatchError('The configured browser provider metadata kind is invalid.');
  for (const key of Object.keys(raw))
    if (!CONFIGURED_METADATA_KEYS.has(key))
      throw new QueryDispatchError(
        'Configured browser provider metadata cannot store unknown settings.',
      );
  const identity = raw['identity'];
  if (!isPlainObject(identity))
    throw new QueryDispatchError('The configured browser provider identity is invalid.');
  for (const key of Object.keys(identity))
    if (
      !CONFIGURED_IDENTITY_KEYS.has(key) &&
      !(native && key === CONFIGURED_IDENTITY_TYPE_KEY)
    )
      throw new QueryDispatchError(
        'The configured browser provider identity cannot store unknown settings.',
      );
  const column = identity['column'];
  if (typeof column !== 'string' || !SQL_IDENTIFIER.test(column))
    throw new QueryDispatchError(
      'The configured browser provider identity column must be a simple column name.',
    );
  // Exact booleans, not truthy values: this is the owner's explicit guarantee.
  if (identity['unique'] !== true || identity['nonNull'] !== true)
    throw new QueryDispatchError(
      'The configured browser provider identity requires the owner’s UNIQUE and NOT NULL guarantee.',
    );
  if (identity['source'] !== 'user-guarantee')
    throw new QueryDispatchError(SAFE_CONFIGURE_SOURCE_MESSAGE);
  const type = identity[CONFIGURED_IDENTITY_TYPE_KEY];
  if (native) {
    // A native SQLite identity keeps a real storage class. It is the owner's
    // statement, never inferred from a sampled row; text/integer/real only.
    if (typeof type !== 'string' || !IDENTITY_KEY_TYPES.has(type))
      throw new QueryDispatchError(
        'The configured browser provider identity requires its native storage class: text, integer or real.',
      );
  } else if (Object.hasOwn(identity, CONFIGURED_IDENTITY_TYPE_KEY)) {
    // PostgREST reports one JSON number type, so a storage class would be a
    // foreign setting that this kind must not silently retain.
    throw new QueryDispatchError(
      'The configured browser provider identity cannot store unknown settings.',
    );
  }
  const tables = context.schema.tables;
  if (tables.length !== 1)
    throw new QueryDispatchError(
      'A configured browser provider connection uses exactly one known table.',
    );
  if (!SQL_IDENTIFIER.test(context.resource))
    throw new QueryDispatchError(
      'A configured browser provider table must be a simple table name.',
    );
  const table = tables[0];
  if (!table || table.name !== context.resource)
    throw new QueryDispatchError(
      'The configured browser provider table must match the selected resource.',
    );
  // Configured mode has no schema/database selector: the factory addresses the
  // one table the person named. Refuse the qualifier rather than persist it and
  // silently test or connect to a different binding.
  if (table.schema !== undefined || table.database !== undefined)
    throw new QueryDispatchError(
      native
        ? 'A configured browser provider addresses one table without a schema or database qualifier; remove the table’s qualifier.'
        : 'A configured browser provider reads the endpoint’s default PostgREST profile; remove the table’s schema or database qualifier.',
    );
  if (table.fields.some((field) => !SQL_IDENTIFIER.test(field)))
    throw new QueryDispatchError(
      'Configured browser provider columns must be simple column names.',
    );
  if (!table.fields.includes(column))
    throw new QueryDispatchError(
      'Select the identity column among the table columns so every row keeps its identity.',
    );
  if (native)
    return Object.freeze({
      kind: 'libsql-known-relation',
      identity: Object.freeze({
        column,
        type: type as 'text' | 'integer' | 'real',
        unique: true,
        nonNull: true,
        source: 'user-guarantee',
      }),
    });
  return Object.freeze({
    kind: 'postgrest-known-relation',
    identity: Object.freeze({
      column,
      unique: true,
      nonNull: true,
      source: 'user-guarantee',
    }),
  });
}

/**
 * Validates and normalizes non-secret configuration. Unknown properties are
 * refused so a token, password or credential reference cannot be persisted by
 * accident, and only allowlisted schema fields survive.
 */
export function normalizeBrowserProviderProfile(
  definition: BrowserProviderProfileDefinition,
  createdAt?: string,
): BrowserProviderProfile {
  if (!isPlainObject(definition))
    throw new QueryDispatchError('A browser provider profile is required.');
  const unknown = Object.keys(definition).filter((key) => !PROFILE_KEYS.has(key));
  if (unknown.length)
    throw new QueryDispatchError('Browser provider profiles cannot store credentials or unknown settings.');
  if (typeof definition.id !== 'string' || !isBrowserProviderProfileId(definition.id))
    throw new QueryDispatchError('Invalid browser provider profile identity.');
  if (typeof definition.providerId !== 'string' || !PROVIDER_ID.test(definition.providerId))
    throw new QueryDispatchError('Invalid browser provider identity.');
  const endpoint = normalizeBrowserProviderEndpoint(definition.endpoint);
  const resource = normalizeBrowserProviderResource(definition.resource);
  const schema = normalizeBrowserProviderSchema(definition.schema);
  const configuredMetadata = normalizeBrowserProviderConfiguredMetadata(
    definition.configuredMetadata,
    { providerId: definition.providerId, resource, schema },
  );
  const declaredCreatedAt = definition['createdAt'];
  const chosenCreatedAt = createdAt ?? declaredCreatedAt ?? new Date().toISOString();
  if (typeof chosenCreatedAt !== 'string' || !Number.isFinite(Date.parse(chosenCreatedAt)))
    throw new QueryDispatchError('Browser provider profiles require a valid creation instant.');
  return Object.freeze({
    id: definition.id,
    providerId: definition.providerId,
    endpoint,
    resource,
    schema,
    ...(configuredMetadata ? { configuredMetadata } : {}),
    createdAt: chosenCreatedAt,
  });
}
