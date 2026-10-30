import { cleanupOwned } from './cleanup';
import {
  loadFixtureState,
  statePath,
  type BrowserProviderFixtureState,
  type FixtureStateSnapshot,
} from './state';

/**
 * Everything the pre-run ownership gate needs, injectable so the regression
 * test can prove the gate refuses to start a second run while a failed cleanup
 * still owns the first one.
 */
export interface RetainedOwnershipDependencies {
  readonly path: string;
  readonly load: (path: string) => FixtureStateSnapshot;
  readonly cleanup: (state: BrowserProviderFixtureState) => string[];
}

function defaultDependencies(): RetainedOwnershipDependencies {
  return {
    path: statePath(),
    load: loadFixtureState,
    cleanup: (state) => cleanupOwned(state),
  };
}

function describeFailure(
  path: string,
  snapshot: Extract<FixtureStateSnapshot, { kind: 'unreadable' | 'invalid' }>,
): string {
  const why =
    snapshot.kind === 'unreadable'
      ? `it cannot be read${snapshot.code ? ` (${snapshot.code})` : ''}`
      : `it is not a valid ownership record (${snapshot.reason})`;
  return `A previous browser-provider run left ${path}, but ${why}. Refusing to start a new run before that ownership is recovered; the file is preserved, and no new resource will be started.`;
}

/**
 * Fails closed before this run starts any state file, port, container or proxy.
 *
 * A clean state directory starts fresh. Retained ownership from a previous run
 * is reconciled only by successfully removing that exact old run (the cleanup
 * itself deletes the state file). If the old ownership cannot be read or its
 * resources cannot be verified gone, this throws with the private state path
 * and the accumulated failures, and leaves the old record untouched so the
 * exact Compose environment and proxy PIDs stay recoverable. It never
 * overwrites a previous run's record.
 */
export function assertNoRetainedOwnership(
  deps: RetainedOwnershipDependencies = defaultDependencies(),
): void {
  const snapshot = deps.load(deps.path);
  if (snapshot.kind === 'absent') return;
  if (snapshot.kind !== 'owned')
    throw new Error(describeFailure(deps.path, snapshot));
  const failures = deps.cleanup(snapshot.state);
  if (failures.length)
    throw new Error(
      `A previous browser-provider run still owns resources recorded at ${deps.path}; its cleanup failed and the exact ownership was retained. Refusing to start a new run: ${failures.join('; ')}`,
    );
}
