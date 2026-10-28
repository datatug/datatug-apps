import { execFileSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { prepareGithubPins } from '../helpers/github-pins-setup';
import { cleanupOwned } from './cleanup';
import { startOwnedProxy } from './fixture-process';
import { assertNoRetainedOwnership } from './ownership';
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

function mintJwt(secret: string, role: string, expiresInSeconds: number): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64Url(
    JSON.stringify({ role, iat: now - 60, exp: now + expiresInSeconds }),
  );
  const signature = base64Url(
    createHmac('sha256', secret).update(`${header}.${payload}`).digest(),
  );
  return `${header}.${payload}.${signature}`;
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

  const [couchPort, postgresPort, postgrestPort, couchProxyPort, postgrestProxyPort] =
    await Promise.all([freePort(), freePort(), freePort(), freePort(), freePort()]);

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

  const composeConfig = join(__dirname, 'compose.yml');
  const composeEnv = Object.freeze({
    POSTGRES_PORT: String(postgresPort),
    POSTGREST_PORT: String(postgrestPort),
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

  await couchAdmin(couchDirect, adminPassword, 'PUT', '/_users').catch(() => undefined);
  await couchAdmin(couchDirect, adminPassword, 'PUT', `/_users/org.couchdb.user:${reader}`, {
    name: reader,
    password: readerPassword,
    roles: [],
    type: 'user',
  });
  await couchAdmin(couchDirect, adminPassword, 'PUT', `/${COUCH_DATABASE}`);
  await couchAdmin(couchDirect, adminPassword, 'PUT', `/${COUCH_DATABASE}/_security`, {
    admins: { names: [], roles: [] },
    members: { names: [reader], roles: [] },
  });
  // The reader is a member, which CouchDB alone would let write. Make the
  // fixture server-enforced read-only: only the admin may write.
  await couchAdmin(couchDirect, adminPassword, 'PUT', `/${COUCH_DATABASE}/_design/datatug_readonly`, {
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
  const seeded = await couchAdmin(
    couchDirect,
    adminPassword,
    'POST',
    `/${COUCH_DATABASE}/_bulk_docs`,
    { docs },
  );
  if (!seeded.ok) throw new Error(`CouchDB seed failed with HTTP ${seeded.status}`);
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

  // --- PostgreSQL 17 + PostgREST 16.5 -------------------------------------
  run([...composeArgs, 'up', '-d'], composeEnv);
  const postgresId = run([...composeArgs, 'ps', '-q', 'postgres'], composeEnv).trim();
  const postgrestId = run([...composeArgs, 'ps', '-q', 'postgrest'], composeEnv).trim();
  if (!postgresId || !postgrestId)
    throw new Error('The owned Compose project did not start both fixture services.');
  assertLoopbackBindings('owned PostgreSQL', postgresId, '5432/tcp', postgresPort);
  assertLoopbackBindings('owned PostgREST', postgrestId, '3000/tcp', postgrestPort);

  await waitFor('PostgREST', 120_000, async () => {
    const response = await fetch(`${postgrestDirect}/`);
    return response.headers.get('server')?.startsWith('postgrest/16.5') === true;
  });

  const bearer = mintJwt(jwtSecret, 'app_reader', 3600);
  const expiredBearer = mintJwt(jwtSecret, 'app_reader', -3600);
  secrets.add(bearer);
  secrets.add(expiredBearer);
  persist({
    ...state,
    postgrest: { ...state.postgrest, bearer, expiredBearer },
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
  await startProxy(couchProxyPort, couchDirect, 'POST', '/_find$', couchLog);
  await startProxy(postgrestProxyPort, postgrestDirect, 'GET', '^/orders$', postgrestLog);

  process.stdout.write(
    `browser-provider fixtures ready: CouchDB ${couchDirect}/${COUCH_DATABASE}, PostgREST ${postgrestDirect}, app ${APP_ORIGIN}\n`,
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
