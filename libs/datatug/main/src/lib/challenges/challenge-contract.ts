import type { ResultColumn, TypedValue } from '@sneat/datatug-semantic';

/**
 * Browser half of the immutable challenge wire contract. The Go authority is
 * `datatug-core/pkg/challenge` at commit 0f250aa (manifest.go, oracle.go,
 * structured.go, checkdef.go, limits.go). Field names and shapes must stay in
 * sync; runtime validation lives in `challenge-manifest.ts`.
 */

export const CHALLENGE_SCHEMA_VERSION = 1;
export const CHALLENGE_GRADING_VERSION = 'challenge-grading-v1';

export type ChallengeTiming = 'off' | 'optional' | 'required';
export type ChallengeAnswerKind = 'sql' | 'structured' | 'check-definition';
export type ChallengeCardinality = 'single' | 'multi';
export type ChallengeDifficulty = 'intro' | 'intermediate' | 'advanced';
export type ChallengeAllowedOperation = 'read' | 'write';

export interface ChallengeEngine {
  readonly package: string;
  readonly version: string;
  readonly sqliteVersion: string;
}

/** One immutable published challenge revision. */
export interface ChallengeManifest {
  readonly schemaVersion: number;
  readonly gradingVersion: string;
  readonly challengeId: string;
  readonly revision: number;
  readonly title: string;
  readonly objective: string;
  readonly difficulty: ChallengeDifficulty;
  readonly dialect: 'sqlite';
  readonly allowedOperation: ChallengeAllowedOperation;
  readonly timing: ChallengeTiming;
  readonly engine: ChallengeEngine;
  readonly fixtureSuite: ChallengeFixtureSuite;
  readonly visibleSchema: ChallengeVisibleSchema;
  readonly parts: readonly ChallengePart[];
  readonly hints: readonly ChallengeHint[];
  readonly referenceSolutions: readonly ChallengeReferenceSolution[];
}

export interface ChallengeFixtureSuite {
  readonly id: string;
  readonly fixtures: readonly ChallengeFixture[];
}

/**
 * One immutable SHA-256/byte-length pin. `runs` is the number of times the
 * submitted SQL is applied; 2 proves idempotency.
 */
export interface ChallengeFixture {
  readonly id: string;
  readonly label: string;
  readonly sha256: string;
  readonly bytes: number;
  readonly runs: number;
}

export interface ChallengeVisibleSchema {
  readonly tables: readonly ChallengeVisibleTable[];
}

export interface ChallengeVisibleTable {
  readonly name: string;
  readonly columns: readonly ChallengeVisibleColumn[];
}

export interface ChallengeVisibleColumn {
  readonly name: string;
  readonly type: string;
  readonly primaryKey?: boolean;
  readonly notNull?: boolean;
  readonly collation?: string;
}

/** One named answer required to complete a challenge. */
export interface ChallengePart {
  readonly id: string;
  readonly title: string;
  readonly required: boolean;
  readonly answerKind: ChallengeAnswerKind;
  readonly sql?: ChallengeSqlPart;
  readonly structured?: ChallengeStructuredPart;
  readonly checkDefinition?: ChallengeCheckDefinitionPart;
}

export interface ChallengeSqlPart {
  readonly cases: readonly ChallengeSqlCase[];
}

/** One pristine fixture pinned to one typed oracle. */
export interface ChallengeSqlCase {
  readonly fixture: string;
  readonly oracle: ChallengeOracle;
}

export type ChallengeOracle =
  | ({ readonly kind: 'result' } & ChallengeResultOracle)
  | ({ readonly kind: 'final-state' } & ChallengeFinalStateOracle);

/** The typed recordset a read answer must produce. */
export interface ChallengeResultOracle {
  readonly columns: readonly ResultColumn[];
  readonly rows: readonly (readonly TypedValue[])[];
  readonly ordering: ChallengeOrdering;
  readonly requireColumnNames?: boolean;
  readonly numericTolerance?: string;
}

export type ChallengeOrdering = 'unordered' | 'ordered';

/** The exact final table contents a write answer must leave behind. */
export interface ChallengeFinalStateOracle {
  readonly tables: readonly ChallengeTableExpectation[];
  readonly invariants?: readonly ChallengeInvariant[];
}

export interface ChallengeTableExpectation {
  readonly name: string;
  readonly columns: readonly ResultColumn[];
  readonly rows: readonly (readonly TypedValue[])[];
}

/** Observed final table supplied by the disposable runtime. */
export interface ChallengeTableState {
  readonly name: string;
  readonly columns: readonly ResultColumn[];
  readonly rows: readonly (readonly TypedValue[])[];
}

export const CHALLENGE_INVARIANT_GROUP_MIN = 'group-min';

export interface ChallengeInvariant {
  readonly id: string;
  readonly kind: typeof CHALLENGE_INVARIANT_GROUP_MIN;
  readonly table: string;
  readonly groupBy: readonly string[];
  readonly column: string;
  readonly description: string;
}

/** A closed selection answer; every field and option is declared. */
export interface ChallengeStructuredPart {
  readonly fields: readonly ChallengeStructuredField[];
  readonly expected: ChallengeStructuredAnswer;
}

export interface ChallengeStructuredField {
  readonly id: string;
  readonly label: string;
  readonly cardinality: ChallengeCardinality;
  readonly required: boolean;
  readonly minSelections?: number;
  readonly maxSelections?: number;
  readonly options: readonly ChallengeStructuredOption[];
}

export interface ChallengeStructuredOption {
  readonly id: string;
  readonly label: string;
}

/** Both the expected answer and a learner submission. */
export interface ChallengeStructuredAnswer {
  readonly selections: Readonly<Record<string, readonly string[]>>;
}

/**
 * The shared Detective Validator wire shape. A Check-definition part supports
 * only a set-scoped integer `row-count` expectation; every other valid shared
 * kind is refused before execution.
 */
export interface ChallengeValidator {
  readonly id: string;
  readonly validatorId?: string;
  readonly scope: string;
  readonly kind: string;
  readonly severity: string;
  readonly field?: string;
  readonly otherField?: string;
  readonly expected?: TypedValue;
  readonly checkId?: string;
  readonly bindings?: readonly ChallengeBinding[];
  readonly onUnavailable?: string;
}

export interface ChallengeBinding {
  readonly input: string;
  readonly fromInput?: string;
  readonly part?: string;
  readonly fromColumn?: string;
}

export interface ChallengeCheckDefinitionPart {
  readonly queryIds: readonly string[];
  readonly expectation: ChallengeValidator;
  readonly cases: readonly ChallengeCheckCase[];
}

export interface ChallengeCheckCase {
  readonly fixture: string;
  readonly expectedOutcome: 'pass' | 'fail';
}

/** A learner's saved-query selection plus expectation. */
export interface ChallengeCheckDefinitionAnswer {
  readonly queryId: string;
  readonly expectation: ChallengeValidator;
}

export interface ChallengeHint {
  readonly id: string;
  readonly text: string;
}

/** An assisted answer; consuming UI must tag it as assistance. */
export interface ChallengeReferenceSolution {
  readonly partId: string;
  readonly answer: ChallengeReferenceAnswer;
}

export interface ChallengeReferenceAnswer {
  readonly sql?: string;
  readonly structured?: ChallengeStructuredAnswer;
  readonly checkDefinition?: ChallengeCheckDefinitionAnswer;
}

/**
 * Browser grading vocabulary. Outcomes and execution statuses mirror Core;
 * `idempotency`, `missing-answer` and `invalid-answer` are browser-only
 * problems that can never award completion.
 */
export const ChallengeOutcome = Object.freeze({
  pass: 'pass',
  fail: 'fail',
  unknown: 'unknown',
} as const);

export type ChallengeOutcomeValue =
  (typeof ChallengeOutcome)[keyof typeof ChallengeOutcome];

export const ChallengeExecutionStatus = Object.freeze({
  completed: 'completed',
  error: 'error',
} as const);

export type ChallengeExecutionStatusValue =
  (typeof ChallengeExecutionStatus)[keyof typeof ChallengeExecutionStatus];
