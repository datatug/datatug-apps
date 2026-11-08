import type { ReconcileCandidate, ReconcileResponse } from './reconcile.models';

/**
 * A development-only stand-in for the local agent, so the Reconcile screen can be seen
 * with recorded engine output before `POST /datatug/reconcile` ships in the CLI. Opened
 * with `?fixture=<name>` on the Reconcile route. Production and distribution builds
 * replace `reconcile-dev-harness.ts` with `reconcile-dev-harness.prod.ts`, which exports
 * `undefined`, so neither the harness nor its fixtures reach a deployed bundle.
 */
export interface ReconcileDevHarness {
  readonly fixtureNames: readonly string[];
  readonly candidates: readonly ReconcileCandidate[];
  readonly queryIds: readonly string[];
  response(name: string): ReconcileResponse | undefined;
}
