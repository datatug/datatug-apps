import { execFileSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareGithubPins } from '../helpers/github-pins-setup';
import { cleanupOwned } from './cleanup';
import { startOwnedProxy } from './fixture-process';
import { assertNoRetainedOwnership } from './ownership';
import {
  libsqlKeyMaterial,
  libsqlStatement,
  seedLibsql,
  verifyPinnedLibsqlImage,
  LIBSQL_IMAGE,
} from './libsql-fixture';
import {
  APP_ORIGIN,
  OWNED_PREFIX,
  PROXY_DELAY_MS,
  freePort,
  readFixtureState,
  runtimeDir,
  statePath,
  writeFixtureState,
  type BrowserProviderFixtureState,
  type ComposeOwnership,
} from './state';

const COUCH_IMAGE =
  'apache/couchdb@sha256:d6bc2568f38d9f568afdc09cb33b871608db861201d885e34769878049da43f2';
const COUCH_DATABASE = 'browser_provider_orders';
const POSTGREST_API_KEY = 'sb_publishable_datatug_e2e_browser_provider';
const SUPABASE_RELATION = 'browser_provider_records';
/**
 * The public fixture key the browser sends as `apikey`. It selects Kong's
 * `anon` consumer (ACL group `anon`); it is deliberately not the user JWT and
 * not any Supabase service/admin key. Only this public value appears in the
 * generated Kong declarative file.
 */
const SUPABASE_PUBLIC_KEY = 'sb_publishable_datatug_e2e_kong_fixture';
const SUPABASE_USER_SUB = 'fixture-user';
const SUPABASE_EMPTY_SUB = 'nobody';

/**
 * One finite bound for a setup probe that talks to the owned loopback
 * fixtures. It is deliberately far below Playwright's global timeout so a
 * stalled gateway fails setup and reaches exact-owned cleanup promptly.
 */
const RAW_REQUEST_DEADLINE_MS = 10_000;

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(
  what: string,
  deadlineMs: number,
  probe: () => Promise<boolean>,
): Promise<void> {
  const deadline = Date.now() + deadlineMs;
  let last: unknown;
  while (Date.now() < deadline) {
    try {
      if (await probe()) return;
    } catch (error) {
      last = error;
    }
    await sleep(250);
  }
  throw new Error(`${what} did not become ready${last ? `: ${String(last)}` : ''}`);
}

function base64Url(value: Buffer | string): string {
  return Buffer.from(value)
    .toString('base64')
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/u, '');
}

function mintJwt(
  secret: string,
  role: string,
  expiresInSeconds: number,
  sub?: string,
): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64Url(
    JSON.stringify({
      role,
      iat: now - 60,
      exp: now + expiresInSeconds,
      ...(sub === undefined ? {} : { sub }),
    }),
  );
  const signature = base64Url(
    createHmac('sha256', secret).update(`${header}.${payload}`).digest(),
  );
  return `${header}.${payload}.${signature}`;
}

/**
 * The minimal Supabase-style DB-less declarative gateway. It mirrors the
 * official Supabase pattern (an exact expression route for the OpenAPI root
 * restricted to the admin ACL group, and a prefix route for relations allowed
 * to the anon consumer) without importing the full stack, its dummy keys or
 * its request-termiination blocks. No request-transformer is installed, so the
 * browser's user bearer reaches PostgREST unchanged and PostgREST verifies its
 * signature, role and expiry.
 */
function kongDeclarativeConfig(origin: string): string {
  // A single literal Kong origin is advertised unconditionally (Kong's
  // one-entry shortcut). An anchored regex keeps the native plugin on its
  // request-origin matching path, so another browser origin gets no ACAO at
  // all instead of being handed this lane's origin.
  const originPattern = `^${origin.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}$`;
  const cors = `      - name: cors
        config:
          origins: [${JSON.stringify(originPattern)}]
          methods: [GET, OPTIONS]
          headers: [Accept, Authorization, Content-Type, apikey]
          exposed_headers: [Content-Range]
          credentials: false
          max_age: 600`;
  return `_format_version: '2.1'
_transform: true
consumers:
  - username: anon
    keyauth_credentials:
      - key: ${JSON.stringify(SUPABASE_PUBLIC_KEY)}
acls:
  - consumer: anon
    group: anon
services:
  # The exact metadata root is admin-only. A valid public anon key reaches the
  # real key-auth + ACL plugins and is refused with 403 by Kong itself.
  - name: supabase-rest-openapi
    url: http://supabase-rest:3000/
    routes:
      - name: supabase-rest-openapi-root
        strip_path: true
        expression: 'http.path == "/rest/v1/"'
    plugins:
${cors}
      - name: key-auth
        config:
          hide_credentials: false
      - name: acl
        config:
          hide_groups_header: true
          allow: [admin]
  # Every relation request keeps the user bearer; PostgREST decides the role.
  - name: supabase-rest
    url: http://supabase-rest:3000/
    routes:
      - name: supabase-rest-all
        strip_path: true
        paths:
          - /rest/v1/
    plugins:
${cors}
      - name: key-auth
        config:
          hide_credentials: false
      - name: acl
        config:
          hide_groups_header: true
          allow: [anon]
`;
}

/** Secrets this run must never print, in any message, on any path. */
const secrets = new Set<string>();

function scrub(text: string): string {
  let sanitized = text;
  for (const secret of secrets)
    if (secret) sanitized = sanitized.split(secret).join('[redacted]');
  return sanitized;
}

function run(args: string[], env?: NodeJS.ProcessEnv): string {
  try {
    return execFileSync('docker', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...env },
    });
  } catch (error) {
    // Never rethrow execFileSync's message: it contains the full command line,
    // and `docker run` carries a container password in it.
    const failure = error as { stderr?: Buffer | string };
    const stderr = (
      typeof failure.stderr === 'string'
        ? failure.stderr
        : (failure.stderr?.toString?.() ?? '')
    ).trim();
    throw new Error(
      scrub(stderr || `docker ${args[0] ?? ''} exited unsuccessfully`)
        .split('\n')
        .slice(0, 3)
        .join(' '),
      { cause: error },
    );
  }
}

/**
 * Sends a request with headers Node's `fetch` may treat as forbidden (notably
 * `Origin`, which a browser really sends). It never logs or retains a body.
 *
 * The whole exchange — connect, status line, headers and body — has one finite
 * deadline. A response that stalls, aborts or closes before its declared body
 * is complete rejects the promise at that moment (or at the deadline) instead
 * of leaving global setup hanging past Playwright's own timeout. The promise
 * settles exactly once, so the caller's exact-owned cleanup always runs.
 */
export function rawRequest(
  url: string,
  method: string,
  headers: Readonly<Record<string, string>>,
  deadlineMs: number = RAW_REQUEST_DEADLINE_MS,
): Promise<{ readonly status: number; readonly headers: Readonly<Record<string, string | string[] | undefined>> }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timeout: { timer?: NodeJS.Timeout } = {};
    const settle = (complete: () => void): void => {
      if (settled) return;
      settled = true;
      if (timeout.timer) clearTimeout(timeout.timer);
      complete();
    };
    const failed = (reason: string): Error =>
      new Error(`providers request did not complete: ${reason}`);
    const request = httpRequest(url, { method, headers }, (response) => {
      response.once('end', () =>
        settle(() =>
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
          }),
        ),
      );
      // `aborted` covers a truncated body; `close` covers a socket that went
      // away without ever delivering the declared bytes.
      response.once('aborted', () =>
        settle(() => reject(failed('the response was aborted'))),
      );
      response.once('error', (error) => settle(() => reject(error)));
      response.once('close', () => {
        if (!response.complete)
          settle(() => reject(failed('the response closed before it was complete')));
      });
      response.resume();
    });
    timeout.timer = setTimeout(() => {
      settle(() => reject(failed(`no complete response within ${deadlineMs}ms`)));
      // Release the socket and any pending body read; the settled guard above
      // absorbs the error this destroy may raise.
      request.destroy();
    }, deadlineMs);
    request.once('error', (error) => settle(() => reject(error)));
    request.end();
  });
}

async function couchAdmin(
  base: string,
  password: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<Response> {
  return fetch(`${base}${path}`, {
    method,
    headers: {
      authorization: `Basic ${Buffer.from(`admin:${password}`).toString('base64')}`,
      'content-type': 'application/json',
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

/**
 * Sends one CouchDB admin request until the admin is accepted, and fails with the step's name and the server's answer
 * otherwise. `_up` says nothing about the admin, and a 401 changed nothing, so sending it again is safe.
 */
export async function couchAdminStep(
  step: string,
  send: () => Promise<Response>,
  options: { readonly accept?: readonly number[]; readonly deadlineMs?: number; readonly pauseMs?: number } = {},
): Promise<Response> {
  const deadline = Date.now() + (options.deadlineMs ?? 60_000);
  let response = await send();
  while (response.status === 401 && Date.now() < deadline) {
    await sleep(options.pauseMs ?? 500);
    response = await send();
  }
  if (response.ok || options.accept?.includes(response.status)) return response;
  const body = await response.text().catch(() => '');
  throw new Error(`CouchDB ${step} failed with HTTP ${response.status}: ${body.slice(0, 300)}`);
}

interface PortBinding {
  readonly HostIp?: string;
  readonly HostPort?: string;
}

function portBindings(container: string): Record<string, readonly PortBinding[]> {
  const raw = run([
    'inspect',
    '--format',
    '{{json .HostConfig.PortBindings}}',
    container,
  ]).trim();
  return JSON.parse(raw || '{}') as Record<string, readonly PortBinding[]>;
}

/**
 * Proves the host publish really is loopback-only: a comment in compose.yml is
 * not evidence, the daemon's own PortBindings is.
 */
function assertLoopbackBindings(
  what: string,
  container: string,
  containerPort: string,
  hostPort: number,
): void {
  const entries = portBindings(container)[containerPort] ?? [];
  if (entries.length !== 1)
    throw new Error(
      `${what} must publish exactly one host port for ${containerPort}, saw ${entries.length}`,
    );
  const [binding] = entries;
  if (binding.HostIp !== '127.0.0.1' || binding.HostPort !== String(hostPort))
    throw new Error(
      `${what} binds ${binding.HostIp ?? '*'}:${binding.HostPort ?? '?'}, want 127.0.0.1:${hostPort}`,
    );
}

async function setup(): Promise<void> {
  prepareGithubPins();
  if (new URL(APP_ORIGIN).hostname !== '127.0.0.1')
    throw new Error(`${APP_ORIGIN} is not this lane's owned loopback app origin.`);
  const runId = `${Date.now()}-${process.pid}`;
  const owned = `${OWNED_PREFIX}${runId}`;
  const couchContainer = owned;
  const composeProject = owned;
  const runtime = runtimeDir();
  mkdirSync(runtime, { recursive: true });

  const [
    couchPort,
    postgresPort,
    postgrestPort,
    kongPort,
    couchProxyPort,
    postgrestProxyPort,
    supabaseProxyPort,
    libsqlPort,
    libsqlProxyPort,
  ] = await Promise.all([
    freePort(),
    freePort(),
    freePort(),
    freePort(),
    freePort(),
    freePort(),
    freePort(),
    freePort(),
    freePort(),
  ]);

  const adminPassword = `admin-${randomBytes(12).toString('hex')}`;
  const reader = `reader_${randomBytes(6).toString('hex')}`;
  const readerPassword = `reader-${randomBytes(12).toString('hex')}`;
  const jwtSecret = randomBytes(32).toString('hex');
  for (const secret of [adminPassword, readerPassword, jwtSecret])
    secrets.add(secret);

  const couchDirect = `http://127.0.0.1:${couchPort}`;
  const couchProxy = `http://127.0.0.1:${couchProxyPort}`;
  const postgrestDirect = `http://127.0.0.1:${postgrestPort}`;
  const postgrestProxy = `http://127.0.0.1:${postgrestProxyPort}`;
  const kongDirect = `http://127.0.0.1:${kongPort}`;
  const supabaseProxy = `http://127.0.0.1:${supabaseProxyPort}`;
  const libsqlDirect = `http://127.0.0.1:${libsqlPort}`;
  const libsqlProxy = `http://127.0.0.1:${libsqlProxyPort}`;

  // Generated before `compose up`, so a failed start still records the exact
  // path and environment the teardown must interpolate. The file is world-
  // readable only so the unprivileged Kong container can mount it; it carries
  // the public fixture key and no signing secret or admin token.
  const kongConfigPath = join(runtime, 'kong.yml');
  writeFileSync(kongConfigPath, kongDeclarativeConfig(APP_ORIGIN), {
    mode: 0o644,
  });

  const composeConfig = join(__dirname, 'compose.yml');
  const composeEnv = Object.freeze({
    POSTGRES_PORT: String(postgresPort),
    POSTGREST_PORT: String(postgrestPort),
    KONG_PROXY_PORT: String(kongPort),
    KONG_CONFIG_FILE: kongConfigPath,
    BROWSER_PROVIDER_JWT_SECRET: jwtSecret,
    BROWSER_PROVIDER_CORS_ORIGIN: APP_ORIGIN,
  });
  const compose: ComposeOwnership = Object.freeze({
    project: composeProject,
    configFiles: Object.freeze([composeConfig]),
    workingDir: __dirname,
    env: composeEnv,
  });
  const composeArgs = [
    'compose',
    '--project-name',
    composeProject,
    '--file',
    composeConfig,
    '--project-directory',
    __dirname,
  ];

  /**
   * The initial record already holds the exact Compose invocation, so even a
   * failure during `up` leaves enough to retry `down` with the same
   * interpolation values.
   */
  let state: BrowserProviderFixtureState = {
    runId,
    appOrigin: APP_ORIGIN,
    runtimeDir: runtime,
    statePath: statePath(),
    couch: {
      container: couchContainer,
      adminPassword,
      user: reader,
      password: readerPassword,
      database: COUCH_DATABASE,
      directUrl: `${couchDirect}/${COUCH_DATABASE}`,
      proxyUrl: `${couchProxy}/${COUCH_DATABASE}`,
    },
    postgrest: {
      compose,
      directUrl: `${postgrestDirect}/`,
      proxyUrl: `${postgrestProxy}/`,
      bearer: '',
      expiredBearer: '',
      apiKey: POSTGREST_API_KEY,
    },
    supabase: {
      directUrl: `${kongDirect}/rest/v1/`,
      proxyUrl: `${supabaseProxy}/rest/v1/`,
      apiKey: SUPABASE_PUBLIC_KEY,
      bearer: '',
      expiredBearer: '',
      emptyBearer: '',
    },
    proxies: [],
    logs: [],
  };
  const persist = (next: BrowserProviderFixtureState): void => {
    state = next;
    writeFixtureState(next);
  };
  persist(state);

  try {
    run(['version', '--format', '{{.Server.Version}}']);
    run(['compose', 'version']);
  } catch {
    throw new Error('Docker with Compose is required by the browser-provider acceptance lane.');
  }

  // --- CouchDB 3.5.3 -------------------------------------------------------
  run([
    'run', '-d', '--name', couchContainer,
    '-e', 'COUCHDB_USER=admin',
    '-e', `COUCHDB_PASSWORD=${adminPassword}`,
    '-p', `127.0.0.1:${couchPort}:5984`,
    COUCH_IMAGE,
  ]);
  // Record the exact container identity before awaiting readiness, so teardown
  // can verify it later even if this setup dies right here.
  const couchContainerId = run(['inspect', '--format', '{{.Id}}', couchContainer]).trim();
  persist({ ...state, couch: { ...state.couch, containerId: couchContainerId } });
  assertLoopbackBindings('owned CouchDB', couchContainerId, '5984/tcp', couchPort);

  await waitFor('CouchDB _up', 120_000, async () => {
    const response = await fetch(`${couchDirect}/_up`);
    return response.ok;
  });

  const couchStep = (
    step: string,
    method: string,
    path: string,
    body?: unknown,
    accept?: readonly number[],
  ): Promise<Response> =>
    couchAdminStep(step, () => couchAdmin(couchDirect, adminPassword, method, path, body), { accept });
  // 412: the system database already exists.
  await couchStep('_users database', 'PUT', '/_users', undefined, [412]);
  await couchStep('reader user', 'PUT', `/_users/org.couchdb.user:${reader}`, {
    name: reader,
    password: readerPassword,
    roles: [],
    type: 'user',
  });
  await couchStep('database', 'PUT', `/${COUCH_DATABASE}`);
  await couchStep('security', 'PUT', `/${COUCH_DATABASE}/_security`, {
    admins: { names: [], roles: [] },
    members: { names: [reader], roles: [] },
  });
  // The reader is a member, which CouchDB alone would let write. Make the
  // fixture server-enforced read-only: only the admin may write.
  await couchStep('read-only design document', 'PUT', `/${COUCH_DATABASE}/_design/datatug_readonly`, {
    validate_doc_update:
      'function(newDoc, oldDoc, userCtx) { if (userCtx.roles.indexOf("_admin") !== -1) { return; } throw({forbidden: "datatug browser fixture is read-only"}); }',
  });
  const docs = Array.from({ length: 250 }, (_, index) => {
    const sequence = index + 1;
    return {
      _id: `order-${String(sequence).padStart(3, '0')}`,
      name: `Order ${sequence}`,
      score: (sequence % 40) / 4,
      nullable: sequence % 5 === 0 ? null : `note-${sequence}`,
      payload: { sequence, parity: sequence % 2 === 0 ? 'even' : 'odd' },
    };
  });
  const seeded = await couchStep('seed', 'POST', `/${COUCH_DATABASE}/_bulk_docs`, { docs });
  const seedBody = (await seeded.json()) as { errors?: unknown[] };
  if (seedBody.errors?.length) throw new Error('CouchDB seed reported document errors.');

  for (const [key, value] of [
    ['httpd/enable_cors', 'true'],
    ['cors/origins', APP_ORIGIN],
    ['cors/credentials', 'true'],
    ['cors/methods', 'GET, POST, HEAD, OPTIONS'],
    ['cors/headers', 'accept, authorization, content-type, origin, referer, x-requested-with'],
  ] as const) {
    const response = await couchAdmin(
      couchDirect,
      adminPassword,
      'PUT',
      `/_node/_local/_config/${key}`,
      value,
    );
    if (!response.ok)
      throw new Error(`CouchDB CORS config ${key} failed with HTTP ${response.status}`);
  }
  const couchWriterProbe = await fetch(`${couchDirect}/${COUCH_DATABASE}/write-probe`, {
    method: 'PUT',
    headers: {
      authorization: `Basic ${Buffer.from(`${reader}:${readerPassword}`).toString('base64')}`,
      'content-type': 'application/json',
    },
    body: '{"probe":true}',
  });
  if (couchWriterProbe.status !== 403)
    throw new Error(
      `CouchDB reader write probe exited HTTP ${couchWriterProbe.status}, want 403`,
    );

  // --- Pinned account-free libSQL server (JSON Hrana HTTP v3) --------------
  //
  // The image is digest-pinned to the SDK's own fixture build. The ephemeral
  // Ed25519 key pair is generated here: only the public verification key is
  // written to disk (inside this run's private runtime directory) because the
  // unprivileged container user must read it; the private key and every JWT
  // stay in this process's memory and in the private 0600 state file.
  const libsqlContainer = `${owned}-libsql`;
  const libsqlKeys = join(runtime, 'libsql-keys');
  mkdirSync(libsqlKeys, { recursive: true, mode: 0o700 });
  const libsqlImage = verifyPinnedLibsqlImage();
  const libsqlKeysMaterial = libsqlKeyMaterial(libsqlKeys);
  for (const token of [
    libsqlKeysMaterial.readerToken,
    libsqlKeysMaterial.expiredReaderToken,
    libsqlKeysMaterial.writerToken,
  ])
    secrets.add(token);

  run([
    'run', '-d', '--name', libsqlContainer,
    '-p', `127.0.0.1:${libsqlPort}:8080`,
    '-v', `${libsqlKeys}:/keys:ro`,
    '-e', 'SQLD_DB_PATH=/data/browser-provider',
    '-e', 'SQLD_HTTP_LISTEN_ADDR=0.0.0.0:8080',
    '-e', 'SQLD_AUTH_JWT_KEY_FILE=/keys/public.pem',
    LIBSQL_IMAGE,
  ]);
  const libsqlContainerId = run([
    'inspect', '--format', '{{.Id}}', libsqlContainer,
  ]).trim();
  persist({
    ...state,
    libsql: {
      container: libsqlContainer,
      containerId: libsqlContainerId,
      directUrl: libsqlDirect,
      proxyUrl: libsqlProxy,
      keyDir: libsqlKeys,
      // The writer token is deliberately not retained: only the seeded reader
      // view of this fixture is needed after setup.
      readerToken: libsqlKeysMaterial.readerToken,
      expiredToken: libsqlKeysMaterial.expiredReaderToken,
    },
  });
  assertLoopbackBindings('owned libSQL', libsqlContainerId, '8080/tcp', libsqlPort);

  await waitFor('libSQL /health', 120_000, async () => {
    const response = await fetch(`${libsqlDirect}/health`, {
      redirect: 'error',
    });
    return response.ok;
  });
  await seedLibsql(libsqlDirect, libsqlKeysMaterial.writerToken);

  // The real reader write probe is HTTP 403, asserted separately from the
  // native facade's own no-I/O mutation refusal (which the unit contract owns).
  const libsqlWriteProbe = await libsqlStatement(
    libsqlDirect,
    libsqlKeysMaterial.readerToken,
    "INSERT INTO browser_provider_records (record_id, title) VALUES (990001, 'reader write probe')",
  );
  if (libsqlWriteProbe.status !== 403)
    throw new Error(
      `the libSQL reader write probe exited HTTP ${libsqlWriteProbe.status}, want 403`,
    );
  const libsqlProbeCount = await libsqlStatement(
    libsqlDirect,
    libsqlKeysMaterial.writerToken,
    'SELECT count(*) FROM browser_provider_records',
    [],
    true,
  );
  const probeCount = libsqlProbeCount.result?.rows?.[0]?.[0] as
    | { readonly type?: string; readonly value?: string }
    | undefined;
  if (probeCount?.value !== '250')
    throw new Error(
      'the libSQL reader write probe changed the seeded row count',
    );
  const libsqlRows = await libsqlStatement(
    libsqlDirect,
    libsqlKeysMaterial.readerToken,
    'SELECT count(*) FROM browser_provider_records',
    [],
    true,
  );
  const readerCount = libsqlRows.result?.rows?.[0]?.[0] as
    | { readonly type?: string; readonly value?: string }
    | undefined;
  if (readerCount?.value !== '250')
    throw new Error('the libSQL reader cannot read the seeded 250 rows');
  const libsqlExpired = await libsqlStatement(
    libsqlDirect,
    libsqlKeysMaterial.expiredReaderToken,
    'SELECT 1',
    [],
    true,
  );
  if (libsqlExpired.status !== 401 && libsqlExpired.status !== 403)
    throw new Error(
      `the expired libSQL reader token exited HTTP ${libsqlExpired.status}, want 401 or 403`,
    );
  // The pinned server's own source configures `cors::Any` for origin, methods
  // and headers. This proves a real browser can send Authorization across
  // origins; it deliberately does NOT claim an exact-origin libSQL policy.
  const libsqlPreflight = await rawRequest(
    `${libsqlDirect}/v3/pipeline`,
    'OPTIONS',
    {
      origin: APP_ORIGIN,
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'authorization,content-type',
    },
  );
  if (libsqlPreflight.headers['access-control-allow-origin'] !== '*')
    throw new Error(
      `the pinned libSQL server did not answer with its documented any-origin CORS (allow-origin ${JSON.stringify(libsqlPreflight.headers['access-control-allow-origin'])})`,
    );
  process.stdout.write(
    `libSQL fixture: ${libsqlImage.image} (server ${libsqlImage.sourceCommit.slice(0, 7)}) at ${libsqlDirect}, 250 native rows\n`,
  );

  // --- PostgreSQL 17 + PostgREST 16.5 -------------------------------------
  run([...composeArgs, 'up', '-d'], composeEnv);
  const postgresId = run([...composeArgs, 'ps', '-q', 'postgres'], composeEnv).trim();
  const postgrestId = run([...composeArgs, 'ps', '-q', 'postgrest'], composeEnv).trim();
  const supabaseRestId = run([...composeArgs, 'ps', '-q', 'supabase-rest'], composeEnv).trim();
  const kongId = run([...composeArgs, 'ps', '-q', 'kong'], composeEnv).trim();
  if (!postgresId || !postgrestId || !supabaseRestId || !kongId)
    throw new Error('The owned Compose project did not start every fixture service.');
  assertLoopbackBindings('owned PostgreSQL', postgresId, '5432/tcp', postgresPort);
  assertLoopbackBindings('owned PostgREST', postgrestId, '3000/tcp', postgrestPort);
  assertLoopbackBindings('owned Kong', kongId, '8000/tcp', kongPort);
  // The Supabase REST instance is reachable only over the owned Compose
  // network through Kong; it publishes no host port at all. Kong publishes only
  // its proxy, never its admin listener.
  if (Object.keys(portBindings(supabaseRestId)).length)
    throw new Error('owned Supabase PostgREST must not publish a host port');
  if (Object.keys(portBindings(kongId)).join(',') !== '8000/tcp')
    throw new Error('owned Kong must publish only its loopback proxy port');

  const bearer = mintJwt(jwtSecret, 'app_reader', 3600);
  const expiredBearer = mintJwt(jwtSecret, 'app_reader', -3600);
  secrets.add(bearer);
  secrets.add(expiredBearer);
  persist({
    ...state,
    postgrest: { ...state.postgrest, bearer, expiredBearer },
  });
  // PostgREST answers the root with its version before its database pool and
  // schema cache can serve a relation; a first relation read in that window is
  // a real 503 (observed setup failure 2026-10-28). Wait for the exact read
  // this fixture depends on, still bounded and still fatal after the bound.
  await waitFor('PostgREST seeded relation', 120_000, async () => {
    const root = await fetch(`${postgrestDirect}/`);
    if (root.headers.get('server')?.startsWith('postgrest/16.6') !== true)
      return false;
    const response = await fetch(
      `${postgrestDirect}/orders?select=id&limit=1`,
      { headers: { authorization: `Bearer ${bearer}`, apikey: POSTGREST_API_KEY } },
    );
    return response.ok;
  });
  const ordersProbe = await fetch(`${postgrestDirect}/orders?select=id&limit=1`, {
    headers: { authorization: `Bearer ${bearer}`, apikey: POSTGREST_API_KEY },
  });
  if (!ordersProbe.ok)
    throw new Error(
      `the seeded PostgREST relation is not readable by app_reader: HTTP ${ordersProbe.status}`,
    );

  // A real negative write: the grants and RLS in seed.sql are only a claim
  // until the reader role is actually refused by PostgREST.
  const writeProbe = await fetch(`${postgrestDirect}/orders`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${bearer}`,
      apikey: POSTGREST_API_KEY,
      'content-type': 'application/json',
      prefer: 'return=minimal',
    },
    body: JSON.stringify({
      id: 900001,
      title: 'browser-provider write probe',
      amount: 1,
      nullable: null,
      payload: { probe: true },
      created_at: new Date().toISOString(),
    }),
  });
  if (writeProbe.status !== 401 && writeProbe.status !== 403)
    throw new Error(
      `PostgREST reader write probe exited HTTP ${writeProbe.status}, want 401 or 403`,
    );
  const writeLeak = (await (
    await fetch(`${postgrestDirect}/orders?id=eq.900001&select=id`, {
      headers: { authorization: `Bearer ${bearer}`, apikey: POSTGREST_API_KEY },
    })
  ).json()) as unknown[];
  if (writeLeak.length)
    throw new Error('PostgREST accepted a reader write: the probe row is readable.');

  // --- Supabase-style Kong gateway and capped PostgREST --------------------
  const supabaseBearer = mintJwt(
    jwtSecret,
    'authenticated',
    3600,
    SUPABASE_USER_SUB,
  );
  const supabaseExpiredBearer = mintJwt(
    jwtSecret,
    'authenticated',
    -3600,
    SUPABASE_USER_SUB,
  );
  const supabaseEmptyBearer = mintJwt(
    jwtSecret,
    'authenticated',
    3600,
    SUPABASE_EMPTY_SUB,
  );
  for (const token of [
    supabaseBearer,
    supabaseExpiredBearer,
    supabaseEmptyBearer,
  ])
    secrets.add(token);
  persist({
    ...state,
    supabase: {
      directUrl: `${kongDirect}/rest/v1/`,
      proxyUrl: `${supabaseProxy}/rest/v1/`,
      apiKey: SUPABASE_PUBLIC_KEY,
      bearer: supabaseBearer,
      expiredBearer: supabaseExpiredBearer,
      emptyBearer: supabaseEmptyBearer,
    },
  });

  const supabaseHeaders = (
    token: string,
  ): Readonly<Record<string, string>> => ({
    apikey: SUPABASE_PUBLIC_KEY,
    authorization: `Bearer ${token}`,
  });
  const supabaseRelation = `${kongDirect}/rest/v1/${SUPABASE_RELATION}`;

  // Kong is ready when the exact metadata root answers 403 for the valid public
  // key: that refusal is produced by the real key-auth + admin-only ACL route,
  // not by a request-termination plugin or an injected body.
  await waitFor('Supabase Kong metadata root', 120_000, async () => {
    const response = await fetch(`${kongDirect}/rest/v1/`, {
      headers: { apikey: SUPABASE_PUBLIC_KEY },
    });
    return response.status === 403;
  });
  const openApiRoot = await fetch(`${kongDirect}/rest/v1/`, {
    headers: { apikey: SUPABASE_PUBLIC_KEY },
  });
  if (openApiRoot.status !== 403)
    throw new Error(
      `the configured Supabase metadata root exited HTTP ${openApiRoot.status} for the public key, want 403`,
    );

  await waitFor('Supabase Kong relation', 120_000, async () => {
    const response = await fetch(
      `${supabaseRelation}?select=record_id&limit=1`,
      { headers: supabaseHeaders(supabaseBearer) },
    );
    return response.status === 200;
  });

  // The user JWT (not the public key alone) is what PostgREST verifies. The
  // dedicated instance caps every response at 37 rows, which is the real
  // short-page behavior the journey continues through.
  const cappedPage = await fetch(
    `${supabaseRelation}?select=record_id&order=record_id.asc&limit=100`,
    { headers: supabaseHeaders(supabaseBearer) },
  );
  if (!cappedPage.ok)
    throw new Error(
      `the configured Supabase relation is not readable by the fixture user: HTTP ${cappedPage.status}`,
    );
  const cappedRows = (await cappedPage.json()) as { readonly record_id?: unknown }[];
  if (cappedRows.length !== 37)
    throw new Error(
      `the Supabase PostgREST cap returned ${cappedRows.length} rows for limit 100, want the fixed server cap 37`,
    );

  const countRows = (where: string): string =>
    run([
      ...composeArgs,
      'exec',
      '-T',
      'postgres',
      'psql',
      '-U',
      'postgres',
      '-d',
      'appdb',
      '-tAc',
      `select count(*) from app.${SUPABASE_RELATION} where ${where}`,
    ]).trim();
  const visibleCount = countRows("owner_sub = 'fixture-user'");
  const hiddenCount = countRows("owner_sub = 'other-user'");
  if (visibleCount !== '250' || hiddenCount !== '20')
    throw new Error(
      `the Supabase seed has ${visibleCount} visible and ${hiddenCount} hidden rows, want 250 and 20`,
    );
  // The other owner's rows really exist, and the user token really cannot see
  // them: this is RLS, not a table that happens to be short.
  const hiddenVisible = (await (
    await fetch(`${supabaseRelation}?select=record_id&record_id=eq.9001`, {
      headers: supabaseHeaders(supabaseBearer),
    })
  ).json()) as unknown[];
  if (hiddenVisible.length)
    throw new Error('RLS leaked another owner’s Supabase row to the fixture user.');
  const ownVisible = (await (
    await fetch(`${supabaseRelation}?select=record_id&record_id=eq.1`, {
      headers: supabaseHeaders(supabaseBearer),
    })
  ).json()) as unknown[];
  if (ownVisible.length !== 1)
    throw new Error('the fixture user cannot read its own seeded Supabase row.');

  // A real empty RLS-visible result for another subject, not a fabricated [].
  const emptyRead = await fetch(
    `${supabaseRelation}?select=record_id&limit=10`,
    { headers: supabaseHeaders(supabaseEmptyBearer) },
  );
  if (!emptyRead.ok)
    throw new Error(
      `the empty-subject Supabase read exited HTTP ${emptyRead.status}, want 200`,
    );
  const emptyRows = (await emptyRead.json()) as unknown[];
  if (emptyRows.length)
    throw new Error('the empty subject unexpectedly saw Supabase rows.');

  // A real negative write by the least-privilege role, then a row-absence
  // check so a 401/403 alone cannot hide a silent insert.
  const supabaseWrite = await fetch(supabaseRelation, {
    method: 'POST',
    headers: {
      ...supabaseHeaders(supabaseBearer),
      'content-type': 'application/json',
      prefer: 'return=minimal',
    },
    body: JSON.stringify({
      record_id: 990001,
      title: 'supabase write probe',
      amount: 1,
      nullable: null,
      payload: { probe: true },
      owner_sub: SUPABASE_USER_SUB,
      created_at: new Date().toISOString(),
    }),
  });
  if (supabaseWrite.status !== 401 && supabaseWrite.status !== 403)
    throw new Error(
      `Supabase user write probe exited HTTP ${supabaseWrite.status}, want 401 or 403`,
    );
  const supabaseWriteLeak = (await (
    await fetch(`${supabaseRelation}?select=record_id&record_id=eq.990001`, {
      headers: supabaseHeaders(supabaseBearer),
    })
  ).json()) as unknown[];
  if (supabaseWriteLeak.length)
    throw new Error('Supabase accepted a user write: the probe row is readable.');

  // Bounded real negative relations: a native 400 for a missing selected
  // column, and real duplicate/NULL/unsafe identity values the provider must
  // refuse rather than round, coerce or drop.
  const missingColumn = await fetch(
    `${kongDirect}/rest/v1/negative_missing_column?select=record_id,absent_column&limit=1`,
    { headers: supabaseHeaders(supabaseBearer) },
  );
  if (missingColumn.status !== 400)
    throw new Error(
      `the missing selected column probe exited HTTP ${missingColumn.status}, want 400`,
    );
  const duplicateRows = (await (
    await fetch(
      `${kongDirect}/rest/v1/negative_duplicate_identity?select=record_id&order=record_id.asc&limit=100`,
      { headers: supabaseHeaders(supabaseBearer) },
    )
  ).json()) as { readonly record_id?: unknown }[];
  if (
    new Set(duplicateRows.map((row) => String(row.record_id))).size ===
    duplicateRows.length
  )
    throw new Error('the duplicate-identity fixture did not return a real duplicate.');
  const nullRows = (await (
    await fetch(
      `${kongDirect}/rest/v1/negative_null_identity?select=record_id&order=record_id.asc&limit=100`,
      { headers: supabaseHeaders(supabaseBearer) },
    )
  ).json()) as { readonly record_id?: unknown }[];
  if (!nullRows.some((row) => row.record_id === null))
    throw new Error('the null-identity fixture did not return a real NULL identity.');
  const unsafeResponse = await fetch(
    `${kongDirect}/rest/v1/negative_unsafe_identity?select=record_id&order=record_id.asc&limit=100`,
    { headers: supabaseHeaders(supabaseBearer) },
  );
  const unsafeText = await unsafeResponse.text();
  if (!unsafeResponse.ok || !unsafeText.includes('9007199254740993'))
    throw new Error(
      'the unsafe-identity fixture did not return the real 2^53+1 identity.',
    );

  // Exact-origin native Kong CORS: the app origin is allowed, another origin
  // is not. Nothing here disables browser policy or injects a response.
  const supabasePreflight = await rawRequest(supabaseRelation, 'OPTIONS', {
    origin: APP_ORIGIN,
    'access-control-request-method': 'GET',
    'access-control-request-headers': 'authorization,apikey',
  });
  const allowedOrigin = supabasePreflight.headers['access-control-allow-origin'];
  if (allowedOrigin !== APP_ORIGIN)
    throw new Error(
      `Kong CORS does not allow ${APP_ORIGIN} (allow-origin ${JSON.stringify(allowedOrigin)})`,
    );
  const deniedPreflight = await rawRequest(supabaseRelation, 'OPTIONS', {
    origin: 'http://127.0.0.1:19201',
    'access-control-request-method': 'GET',
    'access-control-request-headers': 'authorization,apikey',
  });
  const deniedOrigin = deniedPreflight.headers['access-control-allow-origin'];
  if (deniedOrigin !== undefined)
    throw new Error(
      `Kong CORS authorized an origin that is not this lane’s app (allow-origin ${JSON.stringify(deniedOrigin)}, server ${JSON.stringify(deniedPreflight.headers['server'])}).`,
    );

  // --- Exact-origin CORS, checked before a browser is opened ---------------
  const couchPreflight = await fetch(`${couchDirect}/${COUCH_DATABASE}/_find`, {
    method: 'OPTIONS',
    headers: {
      origin: APP_ORIGIN,
      'access-control-request-method': 'POST',
      'access-control-request-headers': 'authorization,content-type',
    },
  });
  if (couchPreflight.headers.get('access-control-allow-origin') !== APP_ORIGIN)
    throw new Error(`CouchDB CORS does not allow ${APP_ORIGIN}`);
  const postgrestPreflight = await fetch(`${postgrestDirect}/orders`, {
    method: 'OPTIONS',
    headers: {
      origin: APP_ORIGIN,
      'access-control-request-method': 'GET',
      'access-control-request-headers': 'authorization,apikey',
    },
  });
  if (postgrestPreflight.headers.get('access-control-allow-origin') !== APP_ORIGIN)
    throw new Error(`PostgREST CORS does not allow ${APP_ORIGIN}`);

  // --- Owned delay proxies: real vendor bytes, bounded delay ----------------
  const startProxy = (
    port: number,
    target: string,
    method: string,
    pathPattern: string,
    log: string,
  ) =>
    startOwnedProxy(
      {
        script: join(__dirname, 'delay-proxy.mjs'),
        port,
        target,
        delayMs: PROXY_DELAY_MS,
        method,
        pathPattern,
        log,
        token: `${owned}-proxy-${port}`,
      },
      {
        spawned: (proxy) =>
          persist({
            ...state,
            proxies: [...state.proxies, proxy],
            logs: [...state.logs, log],
          }),
        stopped: (proxy) =>
          persist({
            ...state,
            proxies: state.proxies.filter((ownedProxy) => ownedProxy.pid !== proxy.pid),
            logs: state.logs.filter((ownedLog) => ownedLog !== proxy.log),
          }),
      },
    );

  const couchLog = join(runtime, 'couch-proxy.log');
  const postgrestLog = join(runtime, 'postgrest-proxy.log');
  const supabaseLog = join(runtime, 'supabase-proxy.log');
  const libsqlLog = join(runtime, 'libsql-proxy.log');
  await startProxy(couchProxyPort, couchDirect, 'POST', '/_find$', couchLog);
  await startProxy(postgrestProxyPort, postgrestDirect, 'GET', '^/orders$', postgrestLog);
  await startProxy(
    supabaseProxyPort,
    kongDirect,
    'GET',
    `^/rest/v1/${SUPABASE_RELATION}$`,
    supabaseLog,
  );
  await startProxy(
    libsqlProxyPort,
    libsqlDirect,
    'POST',
    '^/v3/pipeline$',
    libsqlLog,
  );

  process.stdout.write(
    `browser-provider fixtures ready: CouchDB ${couchDirect}/${COUCH_DATABASE}, PostgREST ${postgrestDirect}, Supabase Kong ${kongDirect}, libSQL ${libsqlDirect}, app ${APP_ORIGIN}\n`,
  );
}

/**
 * Cleans this run's own resources when setup fails before Playwright's
 * teardown. Cleanup never discards a partial removal: the exact ownership
 * record survives so the next attempt can retry with the same environment.
 */
export default async function globalSetup(): Promise<void> {
  // Gate first: never write a fresh state file (or start a port, container or
  // proxy) while a previous run's ownership is still retained or unreadable.
  assertNoRetainedOwnership();
  try {
    await setup();
  } catch (error) {
    let state: BrowserProviderFixtureState | undefined;
    try {
      state = readFixtureState();
    } catch {
      state = undefined;
    }
    const cleanupFailures = cleanupOwned(state);
    throw new Error(
      scrub(
        cleanupFailures.length
          ? `${(error as Error).message}\nOwned fixture cleanup also failed: ${cleanupFailures.join('; ')}`
          : (error as Error).message,
      ),
      { cause: error },
    );
  }
}
