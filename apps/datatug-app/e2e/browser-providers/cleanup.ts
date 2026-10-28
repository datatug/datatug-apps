import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { OWNED_PREFIX, type BrowserProviderFixtureState, type ComposeOwnership, type OwnedProcess } from './state';

export interface DockerInvocation {
  readonly cwd?: string;
  readonly env?: NodeJS.ProcessEnv;
}

/**
 * The small surface teardown needs, injectable so its failure and retention
 * behaviour is exercised by a real regression test (cleanup.unit.ts) without
 * Docker or a real child process.
 */
export interface CleanupDependencies {
  docker(args: string[], options?: DockerInvocation): string;
  /** The exact command line of a live PID, or undefined when that PID is gone. */
  processCommand(pid: number): string | undefined;
  signal(pid: number, signal: NodeJS.Signals): void;
  pause(ms: number): void;
  remove(path: string): void;
}

const defaultDependencies: CleanupDependencies = {
  docker: (args, options) =>
    execFileSync('docker', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      ...options,
    }),
  processCommand: (pid) => {
    try {
      const command = execFileSync('ps', ['-p', String(pid), '-o', 'command='], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
      return command || undefined;
    } catch {
      // No such process (ESRCH, or ps exited for a PID it cannot see).
      return undefined;
    }
  },
  signal: (pid, signal) => process.kill(pid, signal),
  pause: (ms) =>
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
  remove: (path) => rmSync(path, { recursive: true, force: true }),
};

/** A failure message with the run's own interpolation secrets scrubbed out. */
function scrubCompose(text: string, compose: ComposeOwnership): string {
  let sanitized = text;
  for (const value of Object.values(compose.env ?? {}))
    if (value && value.length >= 8)
      sanitized = sanitized.split(value).join('[redacted]');
  return sanitized;
}

function safeMessage(error: unknown): string {
  const failure = error as {
    stderr?: Buffer | string;
    message?: string;
  };
  const stderr =
    typeof failure?.stderr === 'string'
      ? failure.stderr
      : failure?.stderr?.toString?.();
  const detail = (stderr ?? failure?.message ?? String(error))
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join(' ');
  return detail || 'the command failed without a message';
}

function composeArguments(compose: ComposeOwnership): string[] {
  return [
    'compose',
    '--project-name',
    compose.project,
    ...compose.configFiles.flatMap((file) => ['--file', file]),
    '--project-directory',
    compose.workingDir,
  ];
}

function invocation(compose: ComposeOwnership): DockerInvocation {
  return { cwd: compose.workingDir, env: { ...process.env, ...compose.env } };
}

/**
 * Docker's explicit "this object does not exist" answer. Anything else — a
 * stopped daemon, a permission error, an unknown response — is NOT proof of
 * absence and must fail cleanup instead of discarding ownership.
 */
function isDockerNotFound(error: unknown): boolean {
  const failure = error as { stderr?: Buffer | string; message?: string };
  const text = (
    typeof failure?.stderr === 'string'
      ? failure.stderr
      : (failure?.stderr?.toString?.() ?? failure?.message ?? '')
  ).toLowerCase();
  return (
    text.includes('no such object') ||
    text.includes('no such container') ||
    text.includes('no such volume') ||
    text.includes('no such network')
  );
}

/** Compose volumes attached to the containers this run still owns. */
function attachedVolumes(
  docker: CleanupDependencies['docker'],
  containerIds: readonly string[],
  failures: string[],
): string[] {
  const volumes: string[] = [];
  for (const id of containerIds) {
    try {
      const mounts = JSON.parse(
        docker(['inspect', '--format', '{{json .Mounts}}', id]),
      ) as { readonly Type?: string; readonly Name?: string }[];
      for (const mount of mounts)
        if (mount.Type === 'volume' && mount.Name) volumes.push(mount.Name);
    } catch (error) {
      // Only Docker's explicit not-found is proof the container (and any
      // volume it held) is gone. A daemon/permission/unknown error leaves the
      // volume's fate unproven, so it must be reported and state retained.
      if (!isDockerNotFound(error))
        failures.push(
          `could not inspect volumes of owned container ${id}: ${safeMessage(error)}`,
        );
    }
  }
  return volumes;
}

function verifyVolumesGone(
  docker: CleanupDependencies['docker'],
  volumes: readonly string[],
  failures: string[],
): void {
  for (const volume of volumes) {
    try {
      docker(['volume', 'inspect', volume]);
      failures.push(`owned volume ${volume} still exists`);
    } catch (error) {
      // Explicit not-found is authoritative absence. Every other error means
      // absence was not proven, so cleanup fails and keeps the ownership.
      if (!isDockerNotFound(error))
        failures.push(
          `could not verify owned volume ${volume} is gone: ${safeMessage(error)}`,
        );
    }
  }
}

/**
 * Stops one recorded proxy only after proving the live PID is still the process
 * this run spawned. The recorded token is in the child's own argv, so a PID
 * reused by an unrelated process is refused, never signalled.
 */
export function stopOwnedProxy(
  proxy: OwnedProcess,
  deps: CleanupDependencies = defaultDependencies,
): string[] {
  if (!proxy.token.startsWith(OWNED_PREFIX))
    return [`refusing to signal unowned proxy process ${proxy.pid}`];
  const command = deps.processCommand(proxy.pid);
  if (command === undefined) return [];
  if (!command.includes(proxy.token))
    return [
      `refusing to signal pid ${proxy.pid}: it is not this run's proxy (pid reuse)`,
    ];
  const stillOwned = (): boolean =>
    (deps.processCommand(proxy.pid) ?? '').includes(proxy.token);
  try {
    deps.signal(proxy.pid, 'SIGTERM');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH')
      return [`could not signal owned proxy ${proxy.pid}: ${safeMessage(error)}`];
    return [];
  }
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (!stillOwned()) return [];
    deps.pause(50);
  }
  try {
    deps.signal(proxy.pid, 'SIGKILL');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH')
      return [`could not kill owned proxy ${proxy.pid}: ${safeMessage(error)}`];
    return [];
  }
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (!stillOwned()) return [];
    deps.pause(50);
  }
  return [`owned proxy ${proxy.pid} survived SIGKILL`];
}

function removeCompose(
  state: BrowserProviderFixtureState,
  deps: CleanupDependencies,
  failures: string[],
): void {
  const compose = state.postgrest?.compose as ComposeOwnership | undefined;
  if (!compose) {
    failures.push(
      'retained ownership is incomplete: no exact Compose configuration and environment were recorded',
    );
    return;
  }
  if (!compose.project.startsWith(OWNED_PREFIX)) {
    failures.push(`refusing to remove unowned Compose project ${compose.project}`);
    return;
  }
  if (
    !compose.configFiles?.length ||
    !compose.workingDir ||
    !compose.env ||
    Object.keys(compose.env).length === 0
  ) {
    // Never substitute dummy values: compose.yml uses ${VAR:?}, and a guessed
    // environment would either fail or target the wrong run.
    failures.push(
      `refusing to run Compose down for ${compose.project} without its exact per-run environment`,
    );
    return;
  }
  const args = composeArguments(compose);
  const options = invocation(compose);
  let containers: string[] = [];
  try {
    containers = deps
      .docker([...args, 'ps', '-q'], options)
      .split(/\s+/u)
      .filter(Boolean);
  } catch (error) {
    failures.push(
      `could not list owned Compose project ${compose.project}: ${scrubCompose(safeMessage(error), compose)}`,
    );
  }
  const volumes = attachedVolumes(deps.docker, containers, failures);
  try {
    deps.docker([...args, 'down', '-v', '--remove-orphans'], options);
  } catch (error) {
    failures.push(
      `could not remove owned Compose project ${compose.project}: ${scrubCompose(safeMessage(error), compose)}`,
    );
  }
  try {
    const remaining = deps
      .docker([
        'ps',
        '-a',
        '--filter',
        `label=com.docker.compose.project=${compose.project}`,
        '--format',
        '{{.ID}}',
      ])
      .trim();
    if (remaining)
      failures.push(
        `owned Compose project ${compose.project} still has containers: ${remaining}`,
      );
    const networks = deps
      .docker([
        'network',
        'ls',
        '--filter',
        `label=com.docker.compose.project=${compose.project}`,
        '--format',
        '{{.ID}}',
      ])
      .trim();
    if (networks)
      failures.push(
        `owned Compose project ${compose.project} still has networks: ${networks}`,
      );
    verifyVolumesGone(deps.docker, volumes, failures);
  } catch (error) {
    failures.push(
      `could not verify removal of owned Compose project ${compose.project}: ${scrubCompose(safeMessage(error), compose)}`,
    );
  }
}

function removeCouch(
  state: BrowserProviderFixtureState,
  deps: CleanupDependencies,
  failures: string[],
): void {
  const couch = state.couch;
  if (!couch?.container?.startsWith(OWNED_PREFIX)) {
    failures.push(`refusing to remove unowned CouchDB container ${couch?.container}`);
    return;
  }
  let containerId: string;
  try {
    const existing = deps
      .docker([
        'ps',
        '-a',
        '--filter',
        `name=^/${couch.container}$`,
        '--format',
        '{{.ID}}',
      ])
      .trim()
      .split(/\s+/u)
      .filter(Boolean);
    // An empty answer is proof there is nothing to remove. A Docker error
    // throws instead, so it is reported and the state is retained.
    if (!existing.length) return;
    if (existing.length > 1) {
      failures.push(
        `refusing to remove ${existing.length} containers named ${couch.container}`,
      );
      return;
    }
    containerId = deps
      .docker(['inspect', '--format', '{{.Id}}', existing[0]])
      .trim();
    if (couch.containerId && containerId !== couch.containerId) {
      failures.push(
        `refusing to remove CouchDB container ${couch.container}: its id ${containerId} is not the recorded ${couch.containerId}`,
      );
      return;
    }
  } catch (error) {
    failures.push(
      `could not verify owned CouchDB container ${couch.container}: ${safeMessage(error)}`,
    );
    return;
  }
  const volumes = attachedVolumes(deps.docker, [containerId], failures);
  try {
    deps.docker(['rm', '-f', '-v', containerId]);
  } catch (error) {
    failures.push(
      `could not remove owned CouchDB container ${couch.container}: ${safeMessage(error)}`,
    );
    return;
  }
  try {
    const remaining = deps
      .docker([
        'ps',
        '-a',
        '--filter',
        `id=${containerId}`,
        '--format',
        '{{.ID}}',
      ])
      .trim();
    if (remaining)
      failures.push(
        `owned CouchDB container ${couch.container} still exists: ${remaining}`,
      );
    verifyVolumesGone(deps.docker, volumes, failures);
  } catch (error) {
    failures.push(
      `could not verify removal of owned CouchDB container ${couch.container}: ${safeMessage(error)}`,
    );
  }
}

/**
 * Removes the owned published-key directory only when it is the exact private
 * path this run recorded and the container that mounts it is gone. The
 * directory lives inside the run's runtime directory, so treating it as owned
 * is not a guess: it must be that directory's child, not any other path.
 */
function removeLibsqlKeyDir(
  state: BrowserProviderFixtureState,
  deps: CleanupDependencies,
  failures: string[],
): void {
  const libsql = state.libsql;
  if (!libsql) return;
  if (
    !libsql.keyDir ||
    !state.runtimeDir ||
    !libsql.keyDir.startsWith(`${state.runtimeDir}/`)
  ) {
    failures.push(
      'refusing to remove a libSQL key directory outside this run’s private runtime directory',
    );
    return;
  }
  try {
    deps.remove(libsql.keyDir);
  } catch (error) {
    failures.push(
      `could not remove the owned libSQL key directory: ${safeMessage(error)}`,
    );
  }
}

function removeLibsql(
  state: BrowserProviderFixtureState,
  deps: CleanupDependencies,
  failures: string[],
): void {
  const libsql = state.libsql;
  // Older retained states (before this fixture existed) simply have none.
  if (!libsql) return;
  if (!libsql.container?.startsWith(OWNED_PREFIX)) {
    failures.push(
      `refusing to remove unowned libSQL container ${libsql.container}`,
    );
    return;
  }
  let containerId: string;
  try {
    const existing = deps
      .docker([
        'ps',
        '-a',
        '--filter',
        `name=^/${libsql.container}$`,
        '--format',
        '{{.ID}}',
      ])
      .trim()
      .split(/\s+/u)
      .filter(Boolean);
    // An empty answer is proof there is nothing to remove. A Docker error
    // throws instead, so it is reported and the state is retained.
    if (!existing.length) {
      removeLibsqlKeyDir(state, deps, failures);
      return;
    }
    if (existing.length > 1) {
      failures.push(
        `refusing to remove ${existing.length} containers named ${libsql.container}`,
      );
      return;
    }
    containerId = deps
      .docker(['inspect', '--format', '{{.Id}}', existing[0]])
      .trim();
    if (libsql.containerId && containerId !== libsql.containerId) {
      failures.push(
        `refusing to remove libSQL container ${libsql.container}: its id ${containerId} is not the recorded ${libsql.containerId}`,
      );
      return;
    }
  } catch (error) {
    failures.push(
      `could not verify owned libSQL container ${libsql.container}: ${safeMessage(error)}`,
    );
    return;
  }
  const volumes = attachedVolumes(deps.docker, [containerId], failures);
  try {
    deps.docker(['rm', '-f', '-v', containerId]);
  } catch (error) {
    failures.push(
      `could not remove owned libSQL container ${libsql.container}: ${safeMessage(error)}`,
    );
    return;
  }
  try {
    const remaining = deps
      .docker(['ps', '-a', '--filter', `id=${containerId}`, '--format', '{{.ID}}'])
      .trim();
    if (remaining)
      failures.push(
        `owned libSQL container ${libsql.container} still exists: ${remaining}`,
      );
    verifyVolumesGone(deps.docker, volumes, failures);
  } catch (error) {
    failures.push(
      `could not verify removal of owned libSQL container ${libsql.container}: ${safeMessage(error)}`,
    );
  }
  removeLibsqlKeyDir(state, deps, failures);
}

/**
 * Removes only this run's own containers, volumes, networks and proxies.
 *
 * Every failure is reported instead of hidden, and the private state file is
 * deleted only once **all** owned resources are verified gone. A partial
 * removal therefore keeps the exact Compose project, config files, working
 * directory and interpolation environment (mode 0600) so the next attempt can
 * retry `down` verbatim. The original test failure keeps its own exit status
 * because this never throws over it.
 */
export function cleanupOwned(
  state: BrowserProviderFixtureState | undefined,
  deps: CleanupDependencies = defaultDependencies,
): string[] {
  const failures: string[] = [];
  if (!state) return failures;
  for (const proxy of state.proxies ?? []) failures.push(...stopOwnedProxy(proxy, deps));
  removeLibsql(state, deps, failures);
  if (state.postgrest) removeCompose(state, deps, failures);
  else failures.push('retained ownership is incomplete: no PostgREST fixture was recorded');
  removeCouch(state, deps, failures);
  if (failures.length) return failures;
  if (!state.runtimeDir) {
    failures.push(
      'owned resources are gone but no runtime directory was recorded; retained state cannot be deleted',
    );
    return failures;
  }
  try {
    deps.remove(state.runtimeDir);
  } catch (error) {
    failures.push(`could not remove ${state.runtimeDir}: ${safeMessage(error)}`);
  }
  return failures;
}
