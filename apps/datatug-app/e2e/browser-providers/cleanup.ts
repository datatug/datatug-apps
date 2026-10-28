import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { runtimeDir, type BrowserProviderFixtureState } from './state';

const OWNED_PREFIX = 'datatug-browser-provider-';

function docker(args: string[]): string {
  return execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function stopProxy(pid: number): string | undefined {
  try {
    process.kill(pid, 'SIGTERM');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH')
      return `could not signal owned proxy ${pid}: ${(error as Error).message}`;
    return undefined;
  }
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      process.kill(pid, 0);
    } catch {
      return undefined;
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  }
  try {
    process.kill(pid, 'SIGKILL');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH')
      return `could not kill owned proxy ${pid}: ${(error as Error).message}`;
  }
  return undefined;
}

/**
 * Removes only this run's own containers/volumes and proxies. Callers report a
 * cleanup failure instead of hiding it, and the original test failure keeps its
 * own exit status because this never throws over it.
 */
export function cleanupOwned(state: BrowserProviderFixtureState | undefined): string[] {
  const failures: string[] = [];
  if (!state) return failures;
  for (const proxy of state.proxies) {
    const failure = stopProxy(proxy.pid);
    if (failure) failures.push(failure);
  }
  const project = state.postgrest.composeProject;
  if (!project.startsWith(OWNED_PREFIX))
    failures.push(`refusing to remove unowned Compose project ${project}`);
  else {
    try {
      docker(['compose', '-p', project, '-f', join(__dirname, 'compose.yml'), 'down', '-v', '--remove-orphans']);
      const remaining = docker([
        'ps', '-a', '--filter', `label=com.docker.compose.project=${project}`, '--format', '{{.ID}}',
      ]).trim();
      if (remaining) failures.push(`owned Compose project ${project} still has containers: ${remaining}`);
    } catch (error) {
      failures.push(`could not remove owned Compose project ${project}: ${(error as Error).message}`);
    }
  }
  const couch = state.couch.container;
  if (!couch.startsWith(OWNED_PREFIX))
    failures.push(`refusing to remove unowned CouchDB container ${couch}`);
  else {
    try {
      const existing = docker(['ps', '-a', '--filter', `name=^/${couch}$`, '--format', '{{.ID}}']).trim();
      if (existing) docker(['rm', '-f', '-v', couch]);
      const remaining = docker(['ps', '-a', '--filter', `name=^/${couch}$`, '--format', '{{.ID}}']).trim();
      if (remaining) failures.push(`owned CouchDB container ${couch} still exists`);
    } catch (error) {
      failures.push(`could not remove owned CouchDB container ${couch}: ${(error as Error).message}`);
    }
  }
  try {
    rmSync(runtimeDir(), { recursive: true, force: true });
  } catch (error) {
    failures.push(`could not remove ${runtimeDir()}: ${(error as Error).message}`);
  }
  return failures;
}
