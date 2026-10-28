import { execFileSync, spawn } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { mkdirSync, openSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareGithubPins } from '../helpers/github-pins-setup';
import { cleanupOwned } from './cleanup';
import {
  APP_ORIGIN,
  freePort,
  readFixtureState,
  runtimeDir,
  statePath,
  type BrowserProviderFixtureState,
} from './state';

const COUCH_IMAGE =
  'apache/couchdb@sha256:d6bc2568f38d9f568afdc09cb33b871608db861201d885e34769878049da43f2';
const COUCH_DATABASE = 'browser_provider_orders';
const POSTGREST_API_KEY = 'sb_publishable_datatug_e2e_browser_provider';
const DELAY_MS = 1200;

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

function run(args: string[], env?: NodeJS.ProcessEnv): string {
  return execFileSync('docker', args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ...env },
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

async function startProxy(
  port: number,
  target: string,
  method: string,
  pathPattern: string,
  log: string,
): Promise<{ pid: number; log: string }> {
  const fd = openSync(log, 'a');
  const child = spawn(
    process.execPath,
    [
      join(__dirname, 'delay-proxy.mjs'),
      String(port),
      target,
      String(DELAY_MS),
      method,
      pathPattern,
    ],
    { stdio: ['ignore', fd, fd] },
  );
  if (!child.pid) throw new Error('The owned delay proxy did not start.');
  await waitFor(`delay proxy on ${port}`, 10_000, async () => {
    const response = await fetch(`http://127.0.0.1:${port}/__health`);
    return response.ok;
  });
  return { pid: child.pid, log };
}

async function setup(): Promise<void> {
  prepareGithubPins();
  const runId = `${Date.now()}-${process.pid}`;
  const owned = `datatug-browser-provider-${runId}`;
  const couchContainer = owned;
  const composeProject = owned;
  const runtime = runtimeDir();
  mkdirSync(runtime, { recursive: true });

  // This lane's app/emulator ports are its own (see playwright config); the
  // Playwright webServer owns them and fails rather than reusing another owner.

  const [couchPort, postgresPort, postgrestPort, couchProxyPort, postgrestProxyPort] =
    await Promise.all([freePort(), freePort(), freePort(), freePort(), freePort()]);

  const adminPassword = `admin-${randomBytes(12).toString('hex')}`;
  const reader = `reader_${randomBytes(6).toString('hex')}`;
  const readerPassword = `reader-${randomBytes(12).toString('hex')}`;
  const jwtSecret = randomBytes(32).toString('hex');

  const couchDirect = `http://127.0.0.1:${couchPort}`;
  const couchProxy = `http://127.0.0.1:${couchProxyPort}`;
  const postgrestDirect = `http://127.0.0.1:${postgrestPort}`;
  const postgrestProxy = `http://127.0.0.1:${postgrestProxyPort}`;

  const state: BrowserProviderFixtureState = {
    runId,
    appOrigin: APP_ORIGIN,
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
      composeProject,
      directUrl: `${postgrestDirect}/`,
      proxyUrl: `${postgrestProxy}/`,
      bearer: '',
      expiredBearer: '',
      apiKey: POSTGREST_API_KEY,
    },
    proxies: [],
    logs: [],
  };
  writeFileSync(statePath(), `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });

  const fail = (message: string): never => {
    const cleanupFailures = cleanupOwned(state);
    throw new Error(
      cleanupFailures.length
        ? `${message}\nOwned fixture cleanup also failed: ${cleanupFailures.join('; ')}`
        : message,
    );
  };

  try {
    run(['version', '--format', '{{.Server.Version}}']);
    run(['compose', 'version']);
  } catch {
    fail('Docker with Compose is required by the browser-provider acceptance lane.');
  }

  // --- CouchDB 3.5.3 -------------------------------------------------------
  try {
    run([
      'run', '-d', '--name', couchContainer,
      '-e', 'COUCHDB_USER=admin',
      '-e', `COUCHDB_PASSWORD=${adminPassword}`,
      '-p', `127.0.0.1:${couchPort}:5984`,
      COUCH_IMAGE,
    ]);
  } catch (error) {
    fail(`could not start the owned CouchDB fixture: ${(error as Error).message}`);
  }
  await waitFor('CouchDB _up', 120_000, async () => {
    const response = await fetch(`${couchDirect}/_up`);
    return response.ok;
  }).catch((error) => fail(String(error)));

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
    fail(`CouchDB reader write probe exited HTTP ${couchWriterProbe.status}, want 403`);

  // --- PostgreSQL 17 + PostgREST 16.5 -------------------------------------
  try {
    run(
      [
        'compose', '-p', composeProject, '-f', join(__dirname, 'compose.yml'),
        'up', '-d',
      ],
      {
        POSTGRES_PORT: String(postgresPort),
        POSTGREST_PORT: String(postgrestPort),
        BROWSER_PROVIDER_JWT_SECRET: jwtSecret,
        BROWSER_PROVIDER_CORS_ORIGIN: APP_ORIGIN,
      },
    );
  } catch (error) {
    fail(`could not start the owned PostgreSQL/PostgREST fixture: ${(error as Error).message}`);
  }
  await waitFor('PostgREST', 120_000, async () => {
    const response = await fetch(`${postgrestDirect}/`);
    return response.headers.get('server')?.startsWith('postgrest/16.5') === true;
  }).catch((error) => fail(String(error)));

  const bearer = mintJwt(jwtSecret, 'app_reader', 3600);
  const expiredBearer = mintJwt(jwtSecret, 'app_reader', -3600);
  const stateWithToken: BrowserProviderFixtureState = {
    ...state,
    postgrest: { ...state.postgrest, bearer, expiredBearer },
  };
  const ordersProbe = await fetch(`${postgrestDirect}/orders?select=id&limit=1`, {
    headers: { authorization: `Bearer ${bearer}`, apikey: POSTGREST_API_KEY },
  });
  if (!ordersProbe.ok)
    fail(`the seeded PostgREST relation is not readable by app_reader: HTTP ${ordersProbe.status}`);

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
    fail(`CouchDB CORS does not allow ${APP_ORIGIN}`);
  const postgrestPreflight = await fetch(`${postgrestDirect}/orders`, {
    method: 'OPTIONS',
    headers: {
      origin: APP_ORIGIN,
      'access-control-request-method': 'GET',
      'access-control-request-headers': 'authorization,apikey',
    },
  });
  if (postgrestPreflight.headers.get('access-control-allow-origin') !== APP_ORIGIN)
    fail(`PostgREST CORS does not allow ${APP_ORIGIN}`);

  // --- Owned delay proxies: real vendor bytes, bounded delay ----------------
  const couchLog = join(runtime, 'couch-proxy.log');
  const postgrestLog = join(runtime, 'postgrest-proxy.log');
  const proxies = [
    await startProxy(couchProxyPort, couchDirect, 'POST', '/_find$', couchLog),
    await startProxy(postgrestProxyPort, postgrestDirect, 'GET', '^/orders$', postgrestLog),
  ];
  const finalState: BrowserProviderFixtureState = {
    ...stateWithToken,
    proxies,
    logs: [couchLog, postgrestLog],
  };
  writeFileSync(statePath(), `${JSON.stringify(finalState, null, 2)}\n`, { mode: 0o600 });
  process.stdout.write(
    `browser-provider fixtures ready: CouchDB ${couchDirect}/${COUCH_DATABASE}, PostgREST ${postgrestDirect}, app ${APP_ORIGIN}\n`,
  );
}

/** Cleans this run's own resources when setup fails before Playwright's teardown. */
export default async function globalSetup(): Promise<void> {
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
      cleanupFailures.length
        ? `${(error as Error).message}\nOwned fixture cleanup also failed: ${cleanupFailures.join('; ')}`
        : (error as Error).message,
      { cause: error },
    );
  }
}
