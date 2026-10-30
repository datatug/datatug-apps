import { createServer } from 'node:net';
import { join } from 'node:path';
import { readFileSync, writeFileSync } from 'node:fs';

/** This lane's own app origin. Never the shared local-stack ports. */
export const APP_ORIGIN = `http://127.0.0.1:${process.env['DATATUG_E2E_PORT'] || '19200'}`;

/** Every resource this lane creates is named with this prefix; it never removes anything else. */
export const OWNED_PREFIX = 'datatug-browser-provider-';

/**
 * The owned proxies hold a matching vendor request this long before forwarding
 * it. Shared by setup (startProxy) and the cancellation journey, which proves
 * no cancelled request is forwarded during that same window.
 */
export const PROXY_DELAY_MS = 1500;

export const runtimeDir = (): string =>
  join(__dirname, '../../../../tmp/browser-providers');

export const statePath = (): string => join(runtimeDir(), 'state.json');

/**
 * An owned delay proxy, recorded at spawn time so teardown can find it even if
 * setup fails while the proxy is still starting. `token` is passed in the
 * child's own argv (`--owner`), so a recycled PID that is no longer this proxy
 * can never be signalled by mistake.
 */
export interface OwnedProcess {
  readonly pid: number;
  readonly token: string;
  readonly port: number;
  readonly method: string;
  readonly pathPattern: string;
  readonly log: string;
}

/**
 * The exact Compose invocation this run used. `down` must interpolate the same
 * `${VAR:?}` values as `up`, so the concrete per-run environment (including its
 * run secrets) is retained privately in the state file, mode 0600, and never
 * written to a log. Without it, teardown refuses to run `down` rather than
 * guessing or substituting dummy credentials.
 */
export interface ComposeOwnership {
  readonly project: string;
  readonly configFiles: readonly string[];
  readonly workingDir: string;
  readonly env: Readonly<Record<string, string>>;
}

/**
 * The Supabase-style gateway fixture. `directUrl` is the Kong proxy and
 * `proxyUrl` is this lane's owned delay proxy in front of it; both already end
 * at the `/rest/v1/` prefix Kong strips before forwarding to PostgREST.
 */
export interface SupabaseFixture {
  readonly directUrl: string;
  readonly proxyUrl: string;
  readonly apiKey: string;
  readonly bearer: string;
  readonly expiredBearer: string;
  readonly emptyBearer: string;
}

/**
 * The owned account-free libSQL server. `directUrl` is its exact Hrana origin,
 * `proxyUrl` this lane's owned delay proxy in front of it, and the tokens are
 * per-run ephemeral Ed25519 JWTs. Only the public key is ever written to disk
 * (inside the private runtime directory) so the unprivileged container can
 * verify tokens; the private key stays in the setup process's memory.
 */
export interface LibsqlFixture {
  readonly container: string;
  /** Recorded from `docker inspect` straight after the container was started. */
  readonly containerId?: string;
  readonly directUrl: string;
  readonly proxyUrl: string;
  readonly keyDir: string;
  readonly readerToken: string;
  readonly expiredToken: string;
}

export interface BrowserProviderFixtureState {
  readonly runId: string;
  readonly appOrigin: string;
  /** Where this run keeps its private state and proxy logs. */
  readonly runtimeDir: string;
  readonly statePath: string;
  readonly couch: {
    readonly container: string;
    /** Recorded from `docker inspect` straight after the container was started. */
    readonly containerId?: string;
    readonly adminPassword: string;
    readonly user: string;
    readonly password: string;
    readonly database: string;
    readonly proxyUrl: string;
    readonly directUrl: string;
  };
  readonly postgrest: {
    readonly compose: ComposeOwnership;
    readonly proxyUrl: string;
    readonly directUrl: string;
    readonly bearer: string;
    readonly expiredBearer: string;
    readonly apiKey: string;
  };
  /** Present for runs that own the Kong/PostgREST Supabase fixture. */
  readonly supabase?: SupabaseFixture;
  /** Present for runs that own the pinned libSQL server. */
  readonly libsql?: LibsqlFixture;
  readonly proxies: readonly OwnedProcess[];
  readonly logs: readonly string[];
}

export function readFixtureState(): BrowserProviderFixtureState {
  return JSON.parse(readFileSync(statePath(), 'utf8')) as BrowserProviderFixtureState;
}

/**
 * The outcome of looking for retained ownership. Only `absent` means there is
 * nothing to clean: a file that exists but cannot be parsed, read or understood
 * must fail closed. Failure reasons never carry file bytes, because the state
 * file holds per-run credentials.
 */
export type FixtureStateSnapshot =
  | { readonly kind: 'absent' }
  | { readonly kind: 'unreadable'; readonly code: string | undefined }
  | { readonly kind: 'invalid'; readonly reason: 'json' | 'schema' }
  | { readonly kind: 'owned'; readonly state: BrowserProviderFixtureState };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Minimal shape the cleanup path depends on; never rejects extra fields. */
function isOwnershipShape(value: unknown): value is BrowserProviderFixtureState {
  if (!isRecord(value)) return false;
  const couch = value['couch'];
  const postgrest = value['postgrest'];
  const compose = isRecord(postgrest) ? postgrest['compose'] : undefined;
  return (
    typeof value['runId'] === 'string' &&
    typeof value['runtimeDir'] === 'string' &&
    typeof value['statePath'] === 'string' &&
    isRecord(couch) &&
    typeof couch['container'] === 'string' &&
    isRecord(postgrest) &&
    isRecord(compose) &&
    typeof compose['project'] === 'string' &&
    typeof compose['workingDir'] === 'string' &&
    Array.isArray(compose['configFiles']) &&
    isRecord(compose['env']) &&
    Array.isArray(value['proxies'])
  );
}

/**
 * Reads retained ownership without ever treating an unreadable file as empty.
 * `readFileSync` failures are classified: ENOENT alone means absent; every
 * other code (EACCES, EISDIR, EIO, ...) is unreadable. Invalid JSON or a record
 * that cannot describe a Compose project is invalid. The parse error is not
 * surfaced because V8 quotes the offending bytes, which may be credentials.
 */
export function loadFixtureState(
  path: string = statePath(),
): FixtureStateSnapshot {
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === 'ENOENT' ? { kind: 'absent' } : { kind: 'unreadable', code };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { kind: 'invalid', reason: 'json' };
  }
  return isOwnershipShape(parsed)
    ? { kind: 'owned', state: parsed }
    : { kind: 'invalid', reason: 'schema' };
}

/**
 * Persists ownership, including the private Compose environment, with owner-only
 * permissions. Callers persist after every spawn, before awaiting readiness, so
 * a failure in the middle of setup still leaves an exact, retryable record.
 */
export function writeFixtureState(state: BrowserProviderFixtureState): void {
  writeFileSync(state.statePath, `${JSON.stringify(state, null, 2)}\n`, {
    mode: 0o600,
  });
}

/** Reserves a currently free loopback port; the caller starts the owner immediately. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('No loopback port was assigned.')));
        return;
      }
      server.close((error) => (error ? reject(error) : resolve(address.port)));
    });
  });
}

/** Refuses to use a port another process already owns; never takes it over. */
export function assertFreePort(port: number, what: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', () =>
      reject(new Error(`${what} port ${port} is already in use; this lane never reuses another owner's server.`)),
    );
    server.listen(port, '127.0.0.1', () => server.close(() => resolve()));
  });
}
