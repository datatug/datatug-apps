import { cleanupOwned } from './cleanup';
import {
  loadFixtureState,
  statePath,
  type BrowserProviderFixtureState,
  type FixtureStateSnapshot,
} from './state';

export interface TeardownDependencies {
  readonly path: string;
  readonly load: (path: string) => FixtureStateSnapshot;
  readonly cleanup: (state: BrowserProviderFixtureState) => string[];
}

function defaultDependencies(): TeardownDependencies {
  return {
    path: statePath(),
    load: loadFixtureState,
    cleanup: (state) => cleanupOwned(state),
  };
}

/**
 * Removes only this run's own CouchDB container, Compose project/volume/network
 * and delay proxies. Only a genuinely absent state file (ENOENT) means there is
 * nothing to clean. An unreadable or malformed file may still describe owned
 * resources, so it fails teardown with a credential-free diagnostic and is left
 * untouched for recovery instead of being discarded as "no owner".
 *
 * A cleanup failure fails an otherwise successful run; it never masks the run's
 * own failure because Playwright keeps both exit reasons. Cleanup retains the
 * exact ownership record (including the private Compose environment) whenever
 * any owned resource is not verified gone, so a retry can finish the same run
 * instead of orphaning it.
 */
export function teardownOwnedFixture(
  deps: TeardownDependencies = defaultDependencies(),
): void {
  const snapshot = deps.load(deps.path);
  if (snapshot.kind === 'absent') return;
  if (snapshot.kind === 'unreadable')
    throw new Error(
      `Browser-provider fixture ownership at ${deps.path} cannot be read${snapshot.code ? ` (${snapshot.code})` : ''}. Refusing to assume there is nothing to clean; the file is preserved for recovery.`,
    );
  if (snapshot.kind === 'invalid')
    throw new Error(
      `Browser-provider fixture ownership at ${deps.path} is not a valid ownership record (${snapshot.reason}). Refusing to assume there is nothing to clean; the file is preserved for recovery.`,
    );
  const failures = deps.cleanup(snapshot.state);
  if (failures.length)
    throw new Error(
      `Owned browser-provider fixture teardown failed; exact ownership was retained at ${deps.path}: ${failures.join('; ')}`,
    );
}

export default function globalTeardown(): void {
  teardownOwnedFixture();
}
