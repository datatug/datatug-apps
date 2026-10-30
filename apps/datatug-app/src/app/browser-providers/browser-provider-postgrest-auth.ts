import { PostgrestDatabase } from '@dal-go/dalgo2postgrest';
import { BrowserProviderFailure } from '@datatug/browser-provider';

/**
 * Credential and session helpers shared by the metadata-discovering PostgREST
 * provider and the configured Supabase provider. Both use the same publishable
 * key + signed-in user token and both refuse an elevated server key before any
 * network I/O; only their metadata strategy differs.
 */

export interface PostgrestCredentials {
  readonly apiKey: string;
  readonly bearer: string;
}

export interface PostgrestSession {
  readonly database: PostgrestDatabase;
  readonly release: () => void;
}

/** Kept identical in both providers so one login fixes both. */
export const POSTGREST_CREDENTIAL_MESSAGES = {
  invalidCredentials:
    'Enter the publishable (anon) API key and the signed-in user’s bearer token.',
  elevatedKey:
    'Use a publishable (anon) API key and a signed-in user token. Service-role and admin keys are refused by this browser provider.',
  opaqueSecretKey:
    'The sb_secret_… key is an elevated server key. This browser provider accepts only the publishable (sb_publishable_…) key and the signed-in user token.',
} as const;

const ELEVATED_ROLES = new Set([
  'service_role',
  'supabase_admin',
  'authenticator',
  'postgres',
]);

const trim = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

export function postgrestCredentialsOf(
  credentials: Readonly<Record<string, string>>,
): PostgrestCredentials {
  const bearer = trim(credentials['bearer']).replace(/^bearer\s+/iu, '');
  return {
    apiKey: trim(credentials['apiKey']),
    bearer,
  };
}

export function postgrestTokenRole(token: string): string | undefined {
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
    return typeof role === 'string' ? role : undefined;
  } catch {
    // An opaque/non-JWT key has no readable role claim; the server still decides.
    return undefined;
  }
}

/**
 * Best-effort refusal of an obviously elevated key. It reads only the JWT
 * payload's `role` claim without verifying or retaining the token: a
 * service-role key must never be encouraged or silently accepted here.
 */
export function postgrestElevatedRole(token: string): string | undefined {
  const role = postgrestTokenRole(token);
  return role !== undefined && ELEVATED_ROLES.has(role) ? role : undefined;
}

export function postgrestIsAnonymousKey(credentials: PostgrestCredentials): boolean {
  return (
    credentials.apiKey.startsWith('sb_publishable_') ||
    postgrestTokenRole(credentials.apiKey) === 'anon'
  );
}

function assertNotElevated(credentials: PostgrestCredentials): void {
  // Supabase's modern opaque server key is not a JWT, so the role-decode check
  // below cannot see it. Refuse the known `sb_secret_` prefix in both inputs
  // before any network I/O: this browser provider never uses a server key.
  if (
    credentials.apiKey.startsWith('sb_secret_') ||
    credentials.bearer.startsWith('sb_secret_')
  )
    throw new BrowserProviderFailure(
      'invalid',
      POSTGREST_CREDENTIAL_MESSAGES.opaqueSecretKey,
    );
  if (
    postgrestElevatedRole(credentials.apiKey) !== undefined ||
    postgrestElevatedRole(credentials.bearer) !== undefined
  )
    throw new BrowserProviderFailure(
      'invalid',
      POSTGREST_CREDENTIAL_MESSAGES.elevatedKey,
    );
}

/** Validates credentials and returns the exact headers a request may carry. */
export function postgrestCredentialHeaders(
  credentials: PostgrestCredentials,
): Readonly<Record<string, string>> {
  if (!credentials.apiKey || !credentials.bearer)
    throw new BrowserProviderFailure(
      'invalid',
      POSTGREST_CREDENTIAL_MESSAGES.invalidCredentials,
    );
  assertNotElevated(credentials);
  return Object.freeze({
    apikey: credentials.apiKey,
    authorization: `Bearer ${credentials.bearer}`,
  });
}

export interface PostgrestSessionOptions {
  readonly endpoint: string;
  readonly credentials: PostgrestCredentials;
  readonly idColumn: string;
  /** Bound into opaque cursors; must stay non-secret and per-session fresh. */
  readonly identityScope?: string;
  readonly maxQueryLimit: number;
}

/**
 * One memory-only adapter session. The retained header cell is cleared exactly
 * once on release, so a later accidental request carries no stale token.
 */
export function createPostgrestSession(
  options: PostgrestSessionOptions,
): PostgrestSession {
  const retained: { current: Readonly<Record<string, string>> } = {
    current: postgrestCredentialHeaders(options.credentials),
  };
  let released = false;
  const database = new PostgrestDatabase({
    baseUrl: options.endpoint,
    // The profile normalizer admits plain HTTP only for an explicit loopback
    // development service; the adapter repeats that rule.
    allowInsecureLoopbackHttp: new URL(options.endpoint).protocol === 'http:',
    idColumn: options.idColumn,
    maxQueryLimit: options.maxQueryLimit,
    headers: () => retained.current,
    ...(options.identityScope !== undefined
      ? { identityScope: options.identityScope }
      : {}),
    // The adapter keeps this reference and invokes it as a method
    // (`this.#fetch(...)`). An unbound `window.fetch` then throws Chromium's
    // "Illegal invocation" before any request leaves the page, so hand it a
    // wrapper that always calls the real global fetch with the global `this`.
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
