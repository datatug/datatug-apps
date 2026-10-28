import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cleanupOwned, stopOwnedProxy, type CleanupDependencies } from './cleanup.ts';
import type { BrowserProviderFixtureState, ComposeOwnership, OwnedProcess } from './state.ts';

const PROJECT = 'datatug-browser-provider-1793000000000-4242';
const JWT_SECRET = 'run-only-jwt-secret-that-must-never-be-logged';
const BEARER = 'run-only-bearer-token-that-must-never-be-logged';

interface Fixture {
  readonly runtimeDir: string;
  readonly statePath: string;
  readonly state: BrowserProviderFixtureState;
}

function fixture(composeEnv: Record<string, string> = {
  POSTGRES_PORT: '54321',
  POSTGREST_PORT: '54322',
  BROWSER_PROVIDER_JWT_SECRET: JWT_SECRET,
  BROWSER_PROVIDER_CORS_ORIGIN: 'http://127.0.0.1:19200',
}): Fixture {
  const root = mkdtempSync(join(tmpdir(), 'datatug-browser-provider-lifecycle-'));
  const runtimeDir = join(root, 'runtime');
  mkdirSync(runtimeDir);
  const statePath = join(runtimeDir, 'state.json');
  const compose: ComposeOwnership = {
    project: PROJECT,
    configFiles: [join(runtimeDir, 'compose.yml')],
    workingDir: runtimeDir,
    env: composeEnv,
  };
  const state: BrowserProviderFixtureState = {
    runId: '1793000000000-4242',
    appOrigin: 'http://127.0.0.1:19200',
    runtimeDir,
    statePath,
    couch: {
      container: PROJECT,
      containerId: 'couch-container-id',
      adminPassword: 'run-only-couch-admin-password',
      user: 'reader',
      password: 'run-only-couch-reader-password',
      database: 'browser_provider_orders',
      proxyUrl: 'http://127.0.0.1:54323/browser_provider_orders',
      directUrl: 'http://127.0.0.1:54324/browser_provider_orders',
    },
    postgrest: {
      compose,
      proxyUrl: 'http://127.0.0.1:54325/',
      directUrl: 'http://127.0.0.1:54326/',
      bearer: BEARER,
      expiredBearer: 'run-only-expired-bearer',
      apiKey: 'sb_publishable_test',
    },
    proxies: [],
    logs: [],
  };
  writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  return { runtimeDir, statePath, state };
}

/** Docker double: answers `ps`/network queries as empty unless a call is scripted to fail. */
function dockerDouble(options: { failDown?: Error } = {}) {
  const calls: string[][] = [];
  const docker = (args: string[]): string => {
    calls.push(args);
    if (args.includes('down') && options.failDown) throw options.failDown;
    return '';
  };
  return { calls, docker };
}

function dependencies(
  docker: CleanupDependencies['docker'],
  extras: Partial<CleanupDependencies> = {},
): CleanupDependencies {
  return {
    docker,
    processCommand: () => undefined,
    signal: () => undefined,
    pause: () => undefined,
    remove: (path) => {
      throw new Error(`unexpected remove of ${path}`);
    },
    ...extras,
  };
}

test('a missing exact Compose environment never runs down with guessed values, and retains state', () => {
  const { runtimeDir, statePath, state } = fixture({});
  const { calls, docker } = dockerDouble();
  let removed: string | undefined;
  const failures = cleanupOwned(
    state,
    dependencies(docker, {
      remove: (path) => {
        removed = path;
      },
    }),
  );

  assert.match(failures.join('\n'), /without its exact per-run environment/u);
  assert.equal(calls.some((args) => args.includes('down')), false);
  assert.equal(removed, undefined);
  assert.ok(existsSync(statePath), 'the exact ownership record is retained');
  assert.deepEqual(JSON.parse(readFileSync(statePath, 'utf8')).postgrest.compose, state.postgrest.compose);
  assert.ok(existsSync(runtimeDir));
});

test('a failed teardown retains exact ownership and a retry removes the run without printing its secrets', () => {
  const { runtimeDir, statePath, state } = fixture();
  const failDown = Object.assign(
    new Error(`Command failed: docker compose --project-name ${PROJECT} down`),
    { stderr: `compose down rejected ${JWT_SECRET}` },
  );
  const first = dockerDouble({ failDown });
  const firstFailures = cleanupOwned(state, dependencies(first.docker));

  assert.match(firstFailures.join('\n'), new RegExp(PROJECT, 'u'));
  assert.equal(firstFailures.join('\n').includes(JWT_SECRET), false, 'a run secret is never logged');
  assert.ok(existsSync(statePath), 'state survives a partial teardown');
  const retained = JSON.parse(readFileSync(statePath, 'utf8')) as BrowserProviderFixtureState;
  assert.equal(retained.postgrest.compose.project, PROJECT);
  assert.equal(retained.postgrest.compose.env['BROWSER_PROVIDER_JWT_SECRET'], JWT_SECRET);
  assert.deepEqual(retained.postgrest.compose.configFiles, state.postgrest.compose.configFiles);

  // The retry uses the SAME recorded project, files, working directory and
  // environment; nothing is substituted.
  const retry = dockerDouble();
  const retryFailures = cleanupOwned(
    retained,
    dependencies(retry.docker, {
      remove: (path) => rmSync(path, { recursive: true, force: true }),
    }),
  );
  assert.deepEqual(retryFailures, []);
  const down = retry.calls.find((args) => args.includes('down'));
  assert.ok(down, 'the retry ran down');
  assert.ok(down.includes(PROJECT));
  assert.ok(down.includes(state.postgrest.compose.configFiles[0]));
  assert.equal(existsSync(runtimeDir), false, 'verified removal deletes the retained state');
});

test('partial removal (CouchDB refused) still retains the whole retryable ownership record', () => {
  const { runtimeDir, statePath, state } = fixture();
  const docker: CleanupDependencies['docker'] = (args) => {
    if (args[0] === 'ps' && args.includes('name=^/datatug-browser-provider-1793000000000-4242$'))
      throw Object.assign(new Error('daemon error'), { stderr: 'cannot connect to Docker' });
    return '';
  };
  const failures = cleanupOwned(state, dependencies(docker));
  assert.match(failures.join('\n'), /could not verify owned CouchDB container/u);
  assert.ok(existsSync(statePath));
  assert.ok(existsSync(runtimeDir));
});

function proxy(overrides: Partial<OwnedProcess> = {}): OwnedProcess {
  return {
    pid: 4242,
    token: `${PROJECT}-proxy-54327`,
    port: 54327,
    method: 'GET',
    pathPattern: '^/orders$',
    log: '/tmp/owned-proxy.log',
    ...overrides,
  };
}

test('a proxy is stopped only when the live PID still carries this run token', () => {
  const signals: string[] = [];
  const refused = stopOwnedProxy(
    proxy(),
    dependencies(() => '', {
      processCommand: () => '/usr/bin/some-other-process --port 54327',
      signal: (_pid: number, signal: NodeJS.Signals) => signals.push(String(signal)),
    }),
  );
  assert.match(refused.join('\n'), /pid reuse/u);
  assert.equal(signals.length, 0, 'an unrelated process is never signalled');

  const calls = ['/usr/bin/node delay-proxy.mjs --owner ' + proxy().token, undefined];
  const stopped = stopOwnedProxy(
    proxy(),
    dependencies(() => '', {
      processCommand: () => calls.shift(),
      signal: (_pid: number, signal: NodeJS.Signals) => signals.push(String(signal)),
    }),
  );
  assert.deepEqual(stopped, []);
  assert.deepEqual(signals, ['SIGTERM']);
});
