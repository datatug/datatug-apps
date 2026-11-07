/**
 * Recorded `POST /datatug/reconcile` responses. Each `fixtures/*.json` is the JSON the
 * datatug-core engine (`pkg/reconcile.Reconcile`, commit b01ddb4) produced for the named
 * scenario, wrapped in the agent's `{result, receipts}` envelope, so the UI is tested
 * against engine output rather than hand-typed shapes. Used by unit tests and by the
 * development-only preview (`reconcile-dev-harness.ts`); production builds never import it.
 */
import consistent from './fixtures/consistent.json';
import deniedInstance from './fixtures/denied-instance.json';
import expectedPrice from './fixtures/expected-price.json';
import fiveFactories from './fixtures/five-factories.json';
import groupsOnly from './fixtures/groups-only.json';
import noConsensus from './fixtures/no-consensus.json';
import schemaDrift from './fixtures/schema-drift.json';
import type { ReconcileResponse } from './reconcile.models';

export const RECONCILE_FIXTURES = {
  /** Three instances that agree on every country. */
  consistent,
  /** Five production instances: four name IE "Ireland", one "Eire" (AC:five-factories-outlier). */
  'five-factories': fiveFactories,
  /** The same run under `groups-only` disclosure: groups carry instances, never values. */
  'groups-only': groupsOnly,
  /** `price` instance-specific, `description` identical (AC:expected-local-price). */
  'expected-price': expectedPrice,
  /** Two groups of two: consensus reports no consensus and singles out no one. */
  'no-consensus': noConsensus,
  /** One instance refused by Perimeter (AC:denied-instance-inconclusive). */
  'denied-instance': deniedInstance,
  /** Baseline mode, presence subset, a missing, a hidden and a type-conflicting column. */
  'schema-drift': schemaDrift,
} as unknown as Readonly<Record<ReconcileFixtureName, ReconcileResponse>>;

export type ReconcileFixtureName =
  | 'consistent'
  | 'five-factories'
  | 'groups-only'
  | 'expected-price'
  | 'no-consensus'
  | 'denied-instance'
  | 'schema-drift';

export const RECONCILE_FIXTURE_NAMES = Object.keys(
  RECONCILE_FIXTURES,
) as readonly ReconcileFixtureName[];
