import { cleanupOwned } from './cleanup';
import { readFixtureState } from './state';

/**
 * Removes only this run's own CouchDB container, Compose project/volume/network
 * and delay proxies. A cleanup failure fails an otherwise successful run; it
 * never masks the run's own failure because Playwright keeps both exit reasons.
 * Cleanup retains the exact ownership record (including the private Compose
 * environment) whenever any owned resource is not verified gone, so a retry can
 * finish the same run instead of orphaning it.
 */
export default function globalTeardown(): void {
  let state;
  try {
    state = readFixtureState();
  } catch {
    // Nothing was started (or setup already cleaned it); there is no owner to remove.
    return;
  }
  const failures = cleanupOwned(state);
  if (failures.length)
    throw new Error(
      `Owned browser-provider fixture teardown failed; exact ownership was retained at ${state.statePath}: ${failures.join('; ')}`,
    );
}
