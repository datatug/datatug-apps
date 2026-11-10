import {
  RECONCILE_FIXTURES,
  RECONCILE_FIXTURE_NAMES,
} from './reconcile-fixtures';
import type { ReconcileDevHarness } from './reconcile-dev-harness.types';
import type { ReconcileCandidate, ReconcileResponse } from './reconcile.models';

const factory = (
  letter: string,
  kind: 'production' | 'test',
): ReconcileCandidate => ({
  environment: `factory-${letter}-${kind === 'production' ? 'prod' : 'test'}`,
  catalog: `factory_${letter}`,
  family: 'factory',
  kind,
  tenants: [`factory-${letter}`],
});

/** See {@link ReconcileDevHarness}. Replaced by `reconcile-dev-harness.prod.ts` in production builds. */
export const RECONCILE_DEV_HARNESS: ReconcileDevHarness | undefined = {
  fixtureNames: RECONCILE_FIXTURE_NAMES,
  candidates: [
    {
      environment: 'central-prod',
      catalog: 'central',
      family: 'factory',
      kind: 'production',
      tenants: ['central'],
    },
    ...['a', 'b', 'c', 'd', 'e'].map((letter) => factory(letter, 'production')),
    factory('a', 'test'),
    factory('b', 'test'),
    {
      environment: 'analytics',
      catalog: 'warehouse',
      family: 'warehouse',
      kind: 'production',
    },
  ],
  queryIds: ['reference/countries', 'master/products', 'orders/recent'],
  response: (name) =>
    (
      RECONCILE_FIXTURES as Readonly<
        Record<string, ReconcileResponse | undefined>
      >
    )[name],
};
