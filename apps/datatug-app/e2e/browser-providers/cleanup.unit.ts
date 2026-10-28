import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cleanupOwned, stopOwnedProxy, type CleanupDependencies } from './cleanup.ts';
import { teardownOwnedFixture } from './global-teardown.ts';
import { assertNoRetainedOwnership } from './ownership.ts';
import {
  loadFixtureState,
  type BrowserProviderFixtureState,
  type ComposeOwnership,
  type OwnedProcess,
} from './state.ts';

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
  KONG_PROXY_PORT: '54330',
  KONG_CONFIG_FILE: '/tmp/private-runtime/kong.yml',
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
    supabase: {
      directUrl: 'http://127.0.0.1:54328/rest/v1/',
      proxyUrl: 'http://127.0.0.1:54329/rest/v1/',
      apiKey: 'sb_publishable_test_kong',
      bearer: 'run-only-supabase-bearer',
      expiredBearer: 'run-only-supabase-expired-bearer',
      emptyBearer: 'run-only-supabase-empty-bearer',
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
  // The new Supabase gateway ownership is retained with the same exact record:
  // its Kong proxy URL and user tokens are never silently dropped.
  assert.deepEqual(retained.supabase, state.supabase);
  assert.deepEqual(
    retained.postgrest.compose.env['KONG_PROXY_PORT'],
    state.postgrest.compose.env['KONG_PROXY_PORT'],
  );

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

test('a next run refuses to start while a failed cleanup still owns the previous run', () => {
  const { runtimeDir, statePath, state } = fixture();
  const retainedState: BrowserProviderFixtureState = {
    ...state,
    proxies: [proxy()],
  };
  writeFileSync(statePath, `${JSON.stringify(retainedState, null, 2)}\n`, {
    mode: 0o600,
  });

  let started = false;
  assert.throws(
    () => {
      assertNoRetainedOwnership({
        path: statePath,
        load: loadFixtureState,
        // The previous run's Compose project survived, so reconciliation fails.
        cleanup: () => [`owned Compose project ${PROJECT} still has containers: abc`],
      });
      started = true;
    },
    (error: Error) => {
      assert.match(error.message, new RegExp(statePath.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u'));
      assert.match(error.message, /Refusing to start a new run/u);
      assert.equal(error.message.includes(JWT_SECRET), false, 'no run secret in the refusal');
      assert.equal(error.message.includes(BEARER), false, 'no bearer token in the refusal');
      return true;
    },
  );
  assert.equal(started, false, 'no new run starts before the old ownership is reconciled');

  // The exact old per-run environment and proxy identity are still recoverable.
  const retained = JSON.parse(readFileSync(statePath, 'utf8')) as BrowserProviderFixtureState;
  assert.equal(retained.postgrest.compose.env['BROWSER_PROVIDER_JWT_SECRET'], JWT_SECRET);
  assert.equal(retained.postgrest.compose.project, PROJECT);
  assert.deepEqual(retained.proxies, [proxy()]);
  assert.ok(existsSync(runtimeDir));
});

test('the ownership gate refuses a malformed prior record instead of overwriting it', () => {
  const { statePath } = fixture();
  const raw = '{"runId": "truncated"';
  writeFileSync(statePath, raw);

  assert.throws(
    () =>
      assertNoRetainedOwnership({
        path: statePath,
        load: loadFixtureState,
        cleanup: () => {
          throw new Error('cleanup must not run for an unreadable record');
        },
      }),
    /not a valid ownership record \(json\)/u,
  );
  assert.equal(readFileSync(statePath, 'utf8'), raw, 'the prior file is preserved');
});

test('the ownership gate proceeds only after that exact old run is fully removed', () => {
  const { runtimeDir, statePath } = fixture();
  let reconciled: BrowserProviderFixtureState | undefined;
  assert.doesNotThrow(() =>
    assertNoRetainedOwnership({
      path: statePath,
      load: loadFixtureState,
      cleanup: (old) => {
        reconciled = old;
        rmSync(runtimeDir, { recursive: true, force: true });
        return [];
      },
    }),
  );
  assert.equal(reconciled?.postgrest.compose.project, PROJECT);
  assert.equal(reconciled?.postgrest.compose.env['BROWSER_PROVIDER_JWT_SECRET'], JWT_SECRET);
  assert.equal(existsSync(statePath), false, 'a reconciled record is gone before the new run starts');
});

function composeWithVolume(
  volume: string,
  inspectMounts: () => string,
): { readonly docker: CleanupDependencies['docker']; readonly calls: string[][] } {
  const calls: string[][] = [];
  const docker = (args: string[]): string => {
    calls.push(args);
    if (args[0] === 'compose' && args.includes('ps')) return 'compose-container-1';
    if (args[0] === 'inspect' && args.includes('{{json .Mounts}}')) return inspectMounts();
    if (args[0] === 'volume' && args[1] === 'inspect') return '';
    return volume;
  };
  return { docker, calls };
}

test('an unknown docker error inspecting an owned volume fails cleanup and retains ownership', () => {
  const { runtimeDir, statePath, state } = fixture();
  const daemon = Object.assign(new Error('docker volume inspect failed'), {
    stderr: 'Cannot connect to the Docker daemon at unix:///var/run/docker.sock',
  });
  const docker: CleanupDependencies['docker'] = (args) => {
    if (args[0] === 'compose' && args.includes('ps')) return 'compose-container-1';
    if (args[0] === 'inspect' && args.includes('{{json .Mounts}}'))
      return JSON.stringify([{ Type: 'volume', Name: 'datatug-browser-provider-volume' }]);
    if (args[0] === 'volume' && args[1] === 'inspect') throw daemon;
    return '';
  };
  let removed: string | undefined;
  const failures = cleanupOwned(
    state,
    dependencies(docker, {
      remove: (path) => {
        removed = path;
      },
    }),
  );

  assert.match(failures.join('\n'), /could not verify owned volume datatug-browser-provider-volume is gone/u);
  assert.equal(removed, undefined, 'state is not discarded when absence is unproven');
  assert.ok(existsSync(statePath));
  assert.ok(existsSync(runtimeDir));
});

test('an unknown docker error inspecting owned container mounts fails cleanup', () => {
  const { statePath, state } = fixture();
  const { docker } = composeWithVolume('', () => {
    throw Object.assign(new Error('permission denied'), {
      stderr: 'permission denied while trying to connect to the Docker daemon',
    });
  });
  const failures = cleanupOwned(state, dependencies(docker));
  assert.match(failures.join('\n'), /could not inspect volumes of owned container compose-container-1/u);
  assert.ok(existsSync(statePath));
});

test('docker not-found is authoritative volume absence and lets cleanup finish', () => {
  const { runtimeDir, statePath, state } = fixture();
  const docker: CleanupDependencies['docker'] = (args) => {
    if (args[0] === 'compose' && args.includes('ps')) return 'compose-container-1';
    if (args[0] === 'inspect' && args.includes('{{json .Mounts}}'))
      return JSON.stringify([{ Type: 'volume', Name: 'datatug-browser-provider-volume' }]);
    if (args[0] === 'volume' && args[1] === 'inspect')
      throw Object.assign(new Error('no such volume'), {
        stderr: 'Error: No such volume: datatug-browser-provider-volume',
      });
    return '';
  };
  let removed: string | undefined;
  const failures = cleanupOwned(
    state,
    dependencies(docker, {
      remove: (path) => {
        removed = path;
      },
    }),
  );

  assert.deepEqual(failures, []);
  assert.equal(removed, runtimeDir, 'verified absence deletes the retained state');
  assert.ok(existsSync(statePath), 'the test double does not actually delete the file');
});

test('teardown ignores only an absent state file', () => {
  let cleaned = false;
  teardownOwnedFixture({
    path: join(tmpdir(), `datatug-browser-provider-absent-${process.pid}.json`),
    load: loadFixtureState,
    cleanup: () => {
      cleaned = true;
      return [];
    },
  });
  assert.equal(cleaned, false);
});

test('teardown fails on malformed ownership and preserves the file', () => {
  const { statePath } = fixture();
  for (const [raw, reason] of [
    ['{"runId": "truncated"', 'json'],
    ['{"runId":"x"}', 'schema'],
  ] as const) {
    writeFileSync(statePath, raw);
    assert.throws(
      () =>
        teardownOwnedFixture({
          path: statePath,
          load: loadFixtureState,
          cleanup: () => {
            throw new Error('cleanup must not run for a malformed record');
          },
        }),
      new RegExp(`not a valid ownership record \\(${reason}\\)`, 'u'),
    );
    assert.equal(readFileSync(statePath, 'utf8'), raw, 'malformed ownership is never discarded');
  }
});

test('teardown fails on unreadable ownership and preserves the file', () => {
  const { statePath } = fixture();
  const before = readFileSync(statePath, 'utf8');
  assert.throws(
    () =>
      teardownOwnedFixture({
        path: statePath,
        load: () => ({ kind: 'unreadable', code: 'EACCES' }),
        cleanup: () => {
          throw new Error('cleanup must not run for an unreadable record');
        },
      }),
    /cannot be read \(EACCES\).*preserved for recovery/u,
  );
  assert.equal(readFileSync(statePath, 'utf8'), before, 'unreadable ownership is never discarded');
});

test('the owned libSQL container is removed by exact id, its anonymous volume verified, and its key directory deleted', () => {
  const { runtimeDir, statePath, state } = fixture();
  const keyDir = join(runtimeDir, 'libsql-keys');
  mkdirSync(keyDir);
  const container = `${PROJECT}-libsql`;
  const volume = 'a'.repeat(64);
  const withLibsql: BrowserProviderFixtureState = {
    ...state,
    libsql: {
      container,
      containerId: 'libsql-container-id',
      directUrl: 'http://127.0.0.1:54331',
      proxyUrl: 'http://127.0.0.1:54332',
      keyDir,
      readerToken: 'run-only-libsql-reader',
      expiredToken: 'run-only-libsql-expired',
    },
  };
  writeFileSync(statePath, `${JSON.stringify(withLibsql, null, 2)}\n`, { mode: 0o600 });
  const calls: string[][] = [];
  const docker = (args: string[]): string => {
    calls.push(args);
    if (args[0] === 'ps' && args.includes(`name=^/${container}$`)) return 'libsql-container-id\n';
    if (args[0] === 'inspect' && args.includes('{{.Id}}')) return 'libsql-container-id\n';
    if (args[0] === 'inspect') return JSON.stringify([{ Type: 'volume', Name: volume }]);
    if (args[0] === 'ps' && args.includes('id=libsql-container-id')) return '';
    if (args[0] === 'volume' && args[1] === 'inspect')
      throw Object.assign(new Error('no such volume'), { stderr: 'no such volume' });
    return '';
  };
  const failures = cleanupOwned(
    withLibsql,
    dependencies(docker, {
      remove: (path) => rmSync(path, { recursive: true, force: true }),
      pause: () => undefined,
    }),
  );
  assert.deepEqual(failures, []);
  assert.ok(calls.some((args) => args[0] === 'rm' && args.includes('libsql-container-id')));
  assert.equal(existsSync(keyDir), false, 'the public-key directory is removed');
  assert.equal(existsSync(runtimeDir), false);
  assert.equal(existsSync(statePath), false, 'verified removal deletes the retained state');
  assert.ok(
    calls.some((args) => args[0] === 'volume' && args[1] === 'inspect'),
    'the recorded anonymous volume is verified gone',
  );
});

test('a refused libSQL container removal retains the key directory and the ownership record', () => {
  const { runtimeDir, statePath, state } = fixture();
  const keyDir = join(runtimeDir, 'libsql-keys');
  mkdirSync(keyDir);
  const container = `${PROJECT}-libsql`;
  const withLibsql: BrowserProviderFixtureState = {
    ...state,
    libsql: {
      container,
      containerId: 'libsql-container-id',
      directUrl: 'http://127.0.0.1:54331',
      proxyUrl: 'http://127.0.0.1:54332',
      keyDir,
      readerToken: 'run-only-libsql-reader',
      expiredToken: 'run-only-libsql-expired',
    },
  };
  const docker = (args: string[]): string => {
    if (args[0] === 'ps' && args.includes(`name=^/${container}$`)) return 'libsql-container-id\n';
    if (args[0] === 'inspect' && args.includes('{{.Id}}')) return 'libsql-container-id\n';
    if (args[0] === 'rm')
      throw Object.assign(new Error('daemon error'), { stderr: 'cannot remove container' });
    return '';
  };
  const failures = cleanupOwned(
    withLibsql,
    dependencies(docker, {
      remove: (path) => rmSync(path, { recursive: true, force: true }),
    }),
  );
  assert.match(failures.join('\n'), /could not remove owned libSQL container/u);
  assert.ok(existsSync(keyDir), 'the key directory survives while the container is not verified gone');
  assert.ok(existsSync(statePath), 'the exact ownership record is retained for a retry');
});
