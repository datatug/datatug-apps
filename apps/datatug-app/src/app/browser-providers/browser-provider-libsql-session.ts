import { NativeLibSQLDatabase } from '@dal-go/dalgo2libsql';
import {
  DOCUMENT_ID,
  type QueryPage,
  type StructuredQuery,
} from '@dalgo/core';
import { BrowserProviderFailure } from '@datatug/browser-provider';

/**
 * Credential, endpoint and session helpers for the configured libSQL browser
 * provider. The token is only ever handed to the adapter through an in-memory
 * header cell that this module clears on release, so a later accidental request
 * carries no stale credential.
 */

export interface LibsqlCredentials {
  readonly token: string;
}

export type LibsqlKeyType = 'text' | 'integer' | 'real';

/** One explicitly configured native table and its ordered selected columns. */
export interface LibsqlRelation {
  readonly table: string;
  /** The person's selected columns, in their order; includes the identity. */
  readonly fields: readonly string[];
  readonly identity: string;
  readonly keyType: LibsqlKeyType;
}

export interface LibsqlSession {
  readonly database: NativeLibSQLDatabase;
  readonly release: () => void;
}

export const LIBSQL_MESSAGES = {
  missingToken:
    'Enter the read-only bearer token for this libSQL server.',
  invalidToken:
    'The libSQL token must be one line of at most 8192 characters with no header separators.',
  writeCapableToken:
    'This browser provider reads with a read-only libSQL token. Token permissions other than read-only are refused before any request.',
  notAUrl: 'The libSQL address must be an absolute URL.',
  httpsRequired:
    'The libSQL address must use HTTPS. Plain HTTP is accepted only for the exact loopback hosts localhost, 127.0.0.1 or [::1].',
  userInfo: 'The libSQL address must not contain user information.',
  originOnly:
    'The libSQL address must be a bare origin: no path, query or fragment. The adapter always calls /v3/pipeline itself.',
} as const;

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const BEARER_PREFIX = /^bearer\s+/iu;

const invalid = (message: string): BrowserProviderFailure =>
  new BrowserProviderFailure('invalid', message);

const trim = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

export function libsqlCredentialsOf(
  credentials: Readonly<Record<string, string>>,
): LibsqlCredentials {
  return { token: trim(credentials['token']).replace(BEARER_PREFIX, '') };
}

/**
 * Decodes only the permission claim of a JWT-shaped token, for a best-effort
 * refusal of an obviously write-capable credential. It never verifies,
 * retains or echoes the token; an opaque/non-JWT token has no readable claim,
 * so the server still decides and the native facade remains read-only.
 *
 * The pinned server treats an omitted `a` claim as write access, but another
 * libSQL/Turso issuer may use a different claim layout, so only an explicit
 * non-`ro` permission is refused here.
 */
export function libsqlPermission(token: string): string | undefined {
  const parts = token.split('.');
  if (parts.length !== 3) return undefined;
  const encoded = parts[1] ?? '';
  if (!encoded) return undefined;
  try {
    const padded = encoded
      .replaceAll('-', '+')
      .replaceAll('_', '/')
      .padEnd(Math.ceil(encoded.length / 4) * 4, '=');
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (character) =>
      character.charCodeAt(0),
    );
    const payload: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (!payload || typeof payload !== 'object' || Array.isArray(payload))
      return undefined;
    const permission = (payload as Record<string, unknown>)['a'];
    return typeof permission === 'string' ? permission : undefined;
  } catch {
    return undefined;
  }
}

/** Validates the exact-origin address and returns its normalized origin. */
export function libsqlOrigin(endpoint: unknown): string {
  const raw = trim(endpoint);
  if (!raw) throw invalid(LIBSQL_MESSAGES.notAUrl);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw invalid(LIBSQL_MESSAGES.notAUrl);
  }
  if (url.username || url.password) throw invalid(LIBSQL_MESSAGES.userInfo);
  if (url.pathname !== '' && url.pathname !== '/')
    throw invalid(LIBSQL_MESSAGES.originOnly);
  if (url.search || url.hash) throw invalid(LIBSQL_MESSAGES.originOnly);
  if (!url.hostname) throw invalid(LIBSQL_MESSAGES.notAUrl);
  if (url.protocol !== 'https:') {
    // Loopback HTTP is the explicit local-development opt-in the adapter also
    // requires; every other plain-HTTP origin is refused.
    const loopback =
      url.protocol === 'http:' &&
      LOOPBACK_HOSTS.has(url.hostname.toLowerCase());
    if (!loopback) throw invalid(LIBSQL_MESSAGES.httpsRequired);
  }
  return url.origin;
}

/** Validates credentials and returns the one header a request may carry. */
export function libsqlCredentialHeaders(
  credentials: LibsqlCredentials,
): Readonly<Record<string, string>> {
  if (!credentials.token) throw invalid(LIBSQL_MESSAGES.missingToken);
  if (
    credentials.token.length > 8192 ||
    /[\r\n]/u.test(credentials.token) ||
    !/^[\x21-\x7e]+$/u.test(credentials.token)
  )
    throw invalid(LIBSQL_MESSAGES.invalidToken);
  const permission = libsqlPermission(credentials.token);
  if (permission !== undefined && permission !== 'ro')
    throw invalid(LIBSQL_MESSAGES.writeCapableToken);
  return Object.freeze({ authorization: `Bearer ${credentials.token}` });
}

/**
 * The explicit read-only allowlist one session addresses: the named table, its
 * declared native key class and the selected non-key columns. Every non-key
 * column is declared nullable because a sample cannot prove NOT NULL; the
 * identity's UNIQUE + NOT NULL guarantee stays the owner's separate statement.
 */
export function libsqlTables(
  relation: LibsqlRelation,
): Readonly<Record<string, { readonly table: string; readonly uniqueKey: true; readonly key: { readonly column: string; readonly type: LibsqlKeyType }; readonly columns: Readonly<Record<string, { readonly column: string; readonly nullable: boolean }>> }>> {
  const columns = Object.fromEntries(
    relation.fields
      .filter((field) => field !== relation.identity)
      .map((field) => [field, Object.freeze({ column: field, nullable: true })]),
  );
  return Object.freeze({
    [relation.table]: Object.freeze({
      table: relation.table,
      uniqueKey: true as const,
      key: Object.freeze({
        column: relation.identity,
        type: relation.keyType,
      }),
      columns: Object.freeze(columns),
    }),
  });
}

/**
 * The adapter's own cancellable page-source contract, minus provider specifics.
 * The generic browser executor reads through this shape.
 */
export interface LibsqlNativeQuerySource {
  queryWithSignal(
    query: StructuredQuery<Record<string, unknown>>,
    signal: AbortSignal,
  ): Promise<QueryPage<Record<string, unknown>>>;
}

/**
 * Rewrites exact references to the person's configured identity column as the
 * adapter's documented native key field (`DOCUMENT_ID`) in a query's filters
 * and orders.
 *
 * The native libSQL mapping deliberately owns the key column in `record.key.id`
 * and removes it from the non-key `columns` map, so a filter or order naming the
 * selected identity reaches the adapter as a field outside its allowlist. Only
 * exact identity references are rewritten: every other field, operator, value,
 * limit, cursor handle and policy is passed through unchanged, and the caller's
 * query object is never mutated. The person's saved YAML keeps naming the real
 * column; this remap happens only at the vendor boundary.
 */
export function libsqlNativeQuery(
  query: StructuredQuery<Record<string, unknown>>,
  identity: string,
): StructuredQuery<Record<string, unknown>> {
  const filters = query.filters.some((filter) => filter.field === identity)
    ? query.filters.map((filter) =>
        filter.field === identity
          ? Object.freeze({ ...filter, field: DOCUMENT_ID })
          : filter,
      )
    : query.filters;
  const orders = query.orders.some((order) => order.field === identity)
    ? query.orders.map((order) =>
        order.field === identity
          ? Object.freeze({ ...order, field: DOCUMENT_ID })
          : order,
      )
    : query.orders;
  if (filters === query.filters && orders === query.orders) return query;
  return Object.freeze({ ...query, filters, orders });
}

/**
 * The source the generic browser executor reads through. It keeps the real
 * `NativeLibSQLDatabase` receiver and the caller's own AbortSignal, and applies
 * only the native-key remap above before delegating.
 */
export function libsqlNativeSource(
  database: NativeLibSQLDatabase,
  identity: string,
): LibsqlNativeQuerySource {
  return Object.freeze({
    queryWithSignal: (
      query: StructuredQuery<Record<string, unknown>>,
      signal: AbortSignal,
    ) => database.queryWithSignal(libsqlNativeQuery(query, identity), signal),
  });
}

export interface LibsqlSessionOptions {
  readonly endpoint: string;
  readonly credentials: LibsqlCredentials;
  readonly relation: LibsqlRelation;
  /** The adapter page bound; the browser runtime pages inside it. */
  readonly maxQueryLimit: number;
  /** Stable, non-secret identity bound into the adapter's opaque cursors. */
  readonly identityScope: string;
}

export function createLibsqlSession(
  options: LibsqlSessionOptions,
): LibsqlSession {
  const origin = libsqlOrigin(options.endpoint);
  const retained: { current: Readonly<Record<string, string>> } = {
    current: libsqlCredentialHeaders(options.credentials),
  };
  let released = false;
  const database = new NativeLibSQLDatabase({
    serverUrl: origin,
    // The origin above already proved that any plain HTTP address is exactly
    // one of the loopback hosts.
    allowInsecureLoopbackHttp: new URL(origin).protocol === 'http:',
    headers: () => {
      if (released)
        throw new Error('The libSQL session was released.');
      return retained.current;
    },
    tables: libsqlTables(options.relation),
    identityScope: options.identityScope,
    maxQueryLimit: options.maxQueryLimit,
    // The adapter stores this reference and calls it with the transport as
    // `this`; an unbound `window.fetch` then throws Chromium's Illegal
    // invocation before any request leaves the page.
    fetch: (input, init) => globalThis.fetch(input, init),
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
