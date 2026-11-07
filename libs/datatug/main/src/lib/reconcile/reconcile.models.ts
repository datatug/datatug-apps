/**
 * Wire types of DataTug Reconcile, mirrored field for field from
 * `datatug-core/pkg/reconcile` (`model.go`, `profile.go`): the JSON tags there are the
 * property names here. A Go `omitempty` field is optional; a Go slice may arrive as
 * `null`, which {@link normalizeReconcileResult} turns into an empty list.
 *
 * Spec: datatug/backstage `spec/features/reconcile/README.md` (REQ:structured-result,
 * REQ:agent-endpoint, REQ:profiles) and decision 0008.
 */

/** `apicontract.TypedValue` JSON (`investigation/typed_value.go` MarshalJSON). */
export type ReconcileTypedValue =
  | {
      readonly type: 'string' | 'integer' | 'decimal' | 'date' | 'datetime';
      readonly value: string;
    }
  | { readonly type: 'number'; readonly value: number }
  | { readonly type: 'boolean'; readonly value: boolean }
  | { readonly type: 'null'; readonly value: null };

export type ReconcileMode = 'baseline' | 'consensus';
export type FieldPolicy =
  'identical' | 'normalized' | 'instance-specific' | 'ignored';
export type Presence = 'required' | 'subset' | 'superset' | 'any';
export type ValueDisclosure = 'values' | 'groups-only';
export type ReconcileStatus =
  'consistent' | 'discrepancies' | 'partial' | 'inconclusive';
export type UnavailableReason =
  'permission_denied' | 'execution_failed' | 'not_examined';

/** The closed set of `datatug.EnvironmentKind` (semantic discovery). */
export const ENVIRONMENT_KINDS = [
  'development',
  'test',
  'uat',
  'staging',
  'production',
  'demo',
  'custom',
] as const;
export type EnvironmentKind = (typeof ENVIRONMENT_KINDS)[number];

export const FIELD_POLICIES: readonly FieldPolicy[] = [
  'identical',
  'normalized',
  'instance-specific',
  'ignored',
];
export const PRESENCES: readonly Presence[] = [
  'required',
  'subset',
  'superset',
  'any',
];

export interface ReconcileInstance {
  readonly id: string;
  readonly tenant?: string;
  readonly environment?: string;
  readonly family?: string;
  readonly tenantScope?: string;
  readonly labels?: Readonly<Record<string, string>>;
}

export interface Unavailable {
  readonly reason: UnavailableReason;
  readonly message?: string;
}

export interface ReconcileRules {
  readonly key: readonly string[];
  readonly mode: ReconcileMode;
  readonly baseline?: string;
  readonly presence?: Presence;
  readonly defaultField?: FieldPolicy;
  readonly fields?: Readonly<Record<string, FieldPolicy>>;
  readonly disclosure?: ValueDisclosure;
  readonly limit?: number;
}

export interface InstanceResult {
  readonly instance: ReconcileInstance;
  readonly status: ReconcileStatus;
  readonly authoritative?: boolean;
  readonly unavailable?: Unavailable;
  readonly readAt?: string;
  readonly rowCount: number;
  readonly rowsFiltered?: boolean;
  readonly hiddenColumns?: readonly string[];
  /** Columns this instance could not be fully compared on (schema drift). */
  readonly driftColumns?: readonly string[];
  readonly missing: number;
  readonly extra: number;
  readonly conflicts: number;
  readonly expected: number;
  readonly inconclusive: number;
}

export interface ColumnStatus {
  readonly column: string;
  readonly policy: FieldPolicy;
  readonly missingIn?: readonly string[];
  readonly hiddenIn?: readonly string[];
  readonly types?: Readonly<Record<string, string>>;
  readonly compared: boolean;
}

export interface ReconcileSummary {
  readonly instances: number;
  readonly comparedInstances: number;
  readonly records: number;
  readonly consistent: number;
  readonly withUnexpected: number;
  readonly withExpectedOnly: number;
  readonly withInconclusive: number;
  readonly missingRecords: number;
  readonly extraRecords: number;
  readonly conflictingRecords: number;
  readonly expectedDifferences: number;
}

export interface ValueGroup {
  /** Absent under `groups-only` disclosure: only which instances agree is reported. */
  readonly value?: ReconcileTypedValue;
  readonly instances: readonly string[];
  readonly authoritative?: boolean;
}

export interface FieldDifference {
  readonly column: string;
  readonly policy: FieldPolicy;
  readonly expected: boolean;
  readonly groups: readonly ValueGroup[];
  readonly deviating?: readonly string[];
  readonly noConsensus?: boolean;
}

export interface RecordDiscrepancy {
  /** 1-based position in key order; identifies the record when the key is omitted. */
  readonly ordinal: number;
  /** Omitted under groups-only disclosure. */
  readonly key?: readonly ReconcileTypedValue[];
  readonly present: readonly string[];
  readonly missing?: readonly string[];
  readonly missingExpected?: boolean;
  readonly extra?: readonly string[];
  readonly extraExpected?: boolean;
  /** Consensus mode: as many instances hold the record as lack it. */
  readonly presenceNoConsensus?: boolean;
  readonly inconclusive?: readonly string[];
  readonly fields?: readonly FieldDifference[];
}

export interface ReconcileResult {
  readonly mode: ReconcileMode;
  readonly baseline?: string;
  readonly key: readonly string[];
  readonly presence: Presence;
  readonly disclosure: ValueDisclosure;
  readonly status: ReconcileStatus;
  readonly instances: readonly InstanceResult[];
  readonly columns: readonly ColumnStatus[];
  readonly summary: ReconcileSummary;
  readonly unexpected: readonly RecordDiscrepancy[];
  readonly expected: readonly RecordDiscrepancy[];
  readonly inconclusive: readonly RecordDiscrepancy[];
  readonly truncated: boolean;
  readonly caveats: readonly string[];
}

/** `apicontract.Limitation`. */
export interface ReconcileLimitation {
  readonly policy: string;
  readonly rowsFiltered: boolean;
  readonly hiddenColumns: readonly string[];
}

/** `apicontract.CompareSideReceipt`: one execution receipt per instance. */
export interface CompareSideReceipt {
  readonly execution: {
    readonly storeId: string;
    readonly projectId: string;
    readonly executionId: string;
  };
  readonly executedAt: string;
  readonly rowCount: number;
  readonly limitations: readonly ReconcileLimitation[];
  readonly reproducible: boolean;
}

/** `POST /datatug/reconcile` response (REQ:agent-endpoint). */
export interface ReconcileResponse {
  readonly result: ReconcileResult;
  /** Keyed by environment id (the instance id). */
  readonly receipts: Readonly<Record<string, CompareSideReceipt>>;
}

/** `reconcile.InstanceSelector`. */
export interface InstanceSelector {
  readonly family?: string;
  readonly kind?: EnvironmentKind;
  readonly tenants?: readonly string[];
  readonly environments?: readonly string[];
}

/** `reconcile.Profile`: `reconciliations/<id>.json`. */
export interface ReconcileProfile {
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  readonly queryId: string;
  readonly instances: InstanceSelector;
  readonly rules: ReconcileRules;
}

/**
 * `POST /datatug/reconcile` request (REQ:agent-endpoint): a saved query or a saved
 * profile, the explicit instances, and the rule. With `profileId` the agent resolves the
 * profile's own query, instances and rule.
 */
export interface ReconcileRequest {
  readonly securityContextId: string;
  readonly project: string;
  readonly storeId: string;
  readonly queryId?: string;
  readonly profileId?: string;
  readonly instances?: readonly { readonly environment: string }[];
  readonly rules?: ReconcileRules;
}

/** `reconcile.Candidate`: one catalog in one environment, as the project records it. */
export interface ReconcileCandidate {
  readonly environment: string;
  readonly environmentTitle?: string;
  readonly catalog: string;
  readonly family: string;
  readonly kind?: EnvironmentKind;
  readonly tenants?: readonly string[];
}
