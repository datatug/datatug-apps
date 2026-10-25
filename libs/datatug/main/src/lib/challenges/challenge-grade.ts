import type {
  ResultColumn,
  TypedValue,
} from '@sneat/datatug-semantic';
import type {
  ChallengeCheckCase,
  ChallengeCheckDefinitionAnswer,
  ChallengeCheckDefinitionPart,
  ChallengeFinalStateOracle,
  ChallengeInvariant,
  ChallengeManifest,
  ChallengeOracle,
  ChallengePart,
  ChallengeSqlPart,
  ChallengeStructuredAnswer,
  ChallengeStructuredField,
  ChallengeStructuredPart,
  ChallengeTableExpectation,
  ChallengeTableState,
} from './challenge-contract';
import {
  ChallengeExecutionStatus,
  ChallengeOutcome,
} from './challenge-contract';
import { refuseChallenge } from './challenge-contract-error';
import {
  ChallengeCompareProblem,
  compareTypedRows,
} from './challenge-compare';
import { CHALLENGE_MANIFEST_LIMITS } from './challenge-limits';
import {
  rationalFromTypedValue,
  type ChallengeRational,
} from './challenge-numeric';
import {
  oracleProblem,
  structuredSelectionProblem,
  validateChallengeManifest,
} from './challenge-manifest';
import {
  safeValueAt,
  typedGroupKey,
  utf8Length,
  validateRecordset,
  validateRows,
} from './challenge-strict-json';
import {
  sameExpectationSemantics,
  supportedCheckExpectation,
} from './challenge-validator';

/**
 * Pure, deterministic challenge grading. It mirrors
 * `datatug-core/pkg/challenge/{grade,finalstate,structured,checkdef}.go` and
 * never executes SQL: the disposable runtime supplies typed observations, and
 * every result is derived here. A caller cannot supply completion.
 */

export const ChallengeGradeProblem = Object.freeze({
  ...ChallengeCompareProblem,
  sqlBytes: 'sql-bytes',
  sqlEmpty: 'sql-empty',
  executionError: 'execution-error',
  observationMissing: 'observation-missing',
  oracleInvalid: 'invalid-oracle',
  finalState: 'final-state',
  invariant: 'invariant',
  idempotency: 'idempotency',
  unknownQuery: 'unknown-query',
  unsupportedExpectation: 'unsupported-expectation',
  expectationMismatch: 'expectation-mismatch',
  caseOutcome: 'case-outcome',
  unknownField: 'unknown-field',
  unknownOption: 'unknown-option',
  duplicateOption: 'duplicate-option',
  missingSelection: 'missing-selection',
  singleCardinality: 'single-cardinality',
  selectionCardinality: 'selection-cardinality',
  selectionMismatch: 'selection-mismatch',
  missingAnswer: 'missing-answer',
  invalidAnswer: 'invalid-answer',
} as const);

export interface ChallengeRecordset {
  readonly columns: readonly ResultColumn[];
  readonly rows: readonly (readonly TypedValue[])[];
}

/** One pristine-fixture run supplied by the disposable runtime. */
export interface ChallengeObservation {
  readonly rows?: ChallengeRecordset;
  readonly tables?: readonly ChallengeTableState[];
  /** Captured after the first application when the fixture declares 2+ runs. */
  readonly onceTables?: readonly ChallengeTableState[];
  readonly errorCode?: string;
  readonly runs?: number;
}

export interface ChallengeSqlCaseResult {
  readonly fixture: string;
  readonly outcome: string;
  readonly executionStatus: string;
  readonly problem?: string;
  readonly invariantId?: string;
  readonly message?: string;
  /** Bounded same-count wrong-value examples (missing/unexpected rows). */
  readonly missing?: number;
  readonly unexpected?: number;
  readonly examples?: readonly string[];
}

export interface ChallengeSqlPartResult {
  readonly outcome: string;
  readonly executionStatus: string;
  readonly problem?: string;
  readonly message?: string;
  readonly cases: readonly ChallengeSqlCaseResult[];
}

export interface ChallengePartOutcome {
  readonly partId: string;
  readonly answerKind: string;
  readonly required: boolean;
  readonly outcome: string;
  readonly executionStatus: string;
  readonly problem?: string;
  readonly message?: string;
}

export interface ChallengeAttemptOutcome {
  readonly complete: boolean;
  readonly parts: readonly ChallengePartOutcome[];
  readonly blockingParts: readonly string[];
}

export interface ChallengeTableResult {
  readonly table: string;
  readonly pass: boolean;
  readonly problem?: string;
  readonly message?: string;
  readonly examples?: readonly string[];
}

export interface ChallengeInvariantResult {
  readonly id: string;
  readonly pass: boolean;
  readonly problem?: string;
  readonly message?: string;
}

export interface ChallengeFinalStateResult {
  readonly pass: boolean;
  readonly problem?: string;
  readonly message?: string;
  readonly tables: readonly ChallengeTableResult[];
  readonly invariants: readonly ChallengeInvariantResult[];
}

export interface ChallengeFieldOutcome {
  readonly fieldId: string;
  readonly outcome: string;
  readonly problem?: string;
  readonly message?: string;
}

export interface ChallengeStructuredResult {
  readonly outcome: string;
  readonly executionStatus: string;
  readonly problem?: string;
  readonly message?: string;
  readonly fields: readonly ChallengeFieldOutcome[];
}

export interface ChallengeCheckCaseResult {
  readonly fixture: string;
  readonly expectedOutcome: string;
  readonly observedOutcome?: string;
  readonly outcome: string;
  readonly problem?: string;
  readonly message?: string;
}

export interface ChallengeCheckDefinitionResult {
  readonly outcome: string;
  readonly executionStatus: string;
  readonly problem?: string;
  readonly message?: string;
  readonly cases: readonly ChallengeCheckCaseResult[];
}

export function sqlResultAsOutcome(
  result: ChallengeSqlPartResult,
  part: ChallengePart,
): ChallengePartOutcome {
  return {
    partId: part.id,
    answerKind: part.answerKind,
    required: part.required,
    outcome: result.outcome,
    executionStatus: result.executionStatus,
    ...(result.problem === undefined ? {} : { problem: result.problem }),
    ...(result.message === undefined ? {} : { message: result.message }),
  };
}

export function structuredResultAsOutcome(
  result: ChallengeStructuredResult,
  part: ChallengePart,
): ChallengePartOutcome {
  return {
    partId: part.id,
    answerKind: part.answerKind,
    required: part.required,
    outcome: result.outcome,
    executionStatus: result.executionStatus,
    ...(result.problem === undefined ? {} : { problem: result.problem }),
    ...(result.message === undefined ? {} : { message: result.message }),
  };
}

export function checkResultAsOutcome(
  result: ChallengeCheckDefinitionResult,
  part: ChallengePart,
): ChallengePartOutcome {
  return {
    partId: part.id,
    answerKind: part.answerKind,
    required: part.required,
    outcome: result.outcome,
    executionStatus: result.executionStatus,
    ...(result.problem === undefined ? {} : { problem: result.problem }),
    ...(result.message === undefined ? {} : { message: result.message }),
  };
}

/**
 * Grades one SQL text against every declared case. The runtime must execute it
 * on an independent pristine fixture copy for each case.
 */
export function gradeSqlPart(
  part: ChallengeSqlPart,
  sql: string,
  observations: Readonly<Record<string, ChallengeObservation>>,
): ChallengeSqlPartResult {
  if (sql.length === 0) {
    return {
      outcome: ChallengeOutcome.unknown,
      executionStatus: ChallengeExecutionStatus.error,
      problem: ChallengeGradeProblem.sqlEmpty,
      message: 'SQL answer is empty',
      cases: [],
    };
  }
  if (utf8Length(sql) > CHALLENGE_MANIFEST_LIMITS.sqlBytes) {
    return {
      outcome: ChallengeOutcome.unknown,
      executionStatus: ChallengeExecutionStatus.error,
      problem: ChallengeGradeProblem.sqlBytes,
      message: `SQL answer exceeds ${String(CHALLENGE_MANIFEST_LIMITS.sqlBytes)} bytes`,
      cases: [],
    };
  }
  const result: ChallengeSqlPartResult = {
    outcome: ChallengeOutcome.pass,
    executionStatus: ChallengeExecutionStatus.completed,
    cases: [],
  };
  let outcome = result.outcome;
  let executionStatus = result.executionStatus;
  let problem: string | undefined;
  let message: string | undefined;
  const cases: ChallengeSqlCaseResult[] = [];
  for (const item of part.cases) {
    const caseResult = gradeSqlCase(item.fixture, item.oracle, observations);
    cases.push(caseResult);
    if (caseResult.outcome === ChallengeOutcome.fail && outcome !== ChallengeOutcome.fail) {
      outcome = ChallengeOutcome.fail;
    }
    if (
      caseResult.outcome === ChallengeOutcome.unknown &&
      outcome === ChallengeOutcome.pass
    ) {
      outcome = ChallengeOutcome.unknown;
    }
    if (caseResult.executionStatus === ChallengeExecutionStatus.error) {
      executionStatus = ChallengeExecutionStatus.error;
    }
    if (
      (caseResult.outcome !== ChallengeOutcome.pass ||
        caseResult.executionStatus !== ChallengeExecutionStatus.completed) &&
      problem === undefined
    ) {
      problem = caseResult.problem;
      message = `fixture "${caseResult.fixture}": ${caseResult.message ?? ''}`;
    }
  }
  return {
    outcome,
    executionStatus,
    ...(problem === undefined ? {} : { problem }),
    ...(message === undefined ? {} : { message }),
    cases,
  };
}

function gradeSqlCase(
  fixture: string,
  oracle: ChallengeOracle,
  observations: Readonly<Record<string, ChallengeObservation>>,
): ChallengeSqlCaseResult {
  const observation = observations[fixture];
  if (observation === undefined) {
    return caseUnknown(
      fixture,
      ChallengeGradeProblem.observationMissing,
      `no observation for fixture "${fixture}"`,
    );
  }
  if (
    observation.errorCode !== undefined &&
    observation.errorCode !== ''
  ) {
    return caseUnknown(
      fixture,
      ChallengeGradeProblem.executionError,
      `fixture "${fixture}" execution failed with "${observation.errorCode}"`,
    );
  }
  const invalidOracle = oracleProblem(oracle);
  if (invalidOracle !== undefined) {
    return caseUnknown(fixture, ChallengeGradeProblem.oracleInvalid, invalidOracle);
  }
  if (oracle.kind === 'result') {
    if (observation.rows === undefined) {
      return caseUnknown(
        fixture,
        ChallengeGradeProblem.observationMissing,
        `fixture "${fixture}" returned no recordset`,
      );
    }
    const diff = compareTypedRows(
      oracle.columns,
      observation.rows.columns,
      oracle.rows,
      observation.rows.rows,
      {
        ordering: oracle.ordering,
        requireColumnNames: oracle.requireColumnNames,
        numericTolerance: oracle.numericTolerance,
      },
    );
    if (!diff.match) {
      return {
        fixture,
        outcome: ChallengeOutcome.fail,
        executionStatus: ChallengeExecutionStatus.completed,
        ...(diff.problem === undefined ? {} : { problem: diff.problem }),
        ...(diff.message === undefined ? {} : { message: diff.message }),
        ...(diff.missing === undefined ? {} : { missing: diff.missing }),
        ...(diff.unexpected === undefined ? {} : { unexpected: diff.unexpected }),
        ...(diff.examples === undefined ? {} : { examples: diff.examples }),
      };
    }
    return casePass(fixture);
  }
  if (oracle.kind !== 'final-state') {
    return caseUnknown(
      fixture,
      ChallengeGradeProblem.oracleInvalid,
      'unknown oracle kind',
    );
  }
  if (observation.tables === undefined || observation.tables.length === 0) {
    return caseUnknown(
      fixture,
      ChallengeGradeProblem.observationMissing,
      `fixture "${fixture}" returned no final-state tables`,
    );
  }
  const final = evaluateFinalState(oracle, observation.tables);
  if (!final.pass) {
    const problem =
      final.problem === ChallengeCompareProblem.rowShape
        ? final.problem
        : final.problem === ChallengeGradeProblem.invariant
          ? ChallengeGradeProblem.invariant
          : ChallengeGradeProblem.finalState;
    const invariantId = violatedInvariant(final);
    const examples = final.tables
      .flatMap((table) => table.examples ?? [])
      .slice(0, 3);
    return {
      fixture,
      outcome: ChallengeOutcome.fail,
      executionStatus: ChallengeExecutionStatus.completed,
      problem,
      ...(invariantId === undefined ? {} : { invariantId }),
      ...(final.message === undefined
        ? {}
        : {
            message:
              examples.length === 0
                ? final.message
                : `${final.message}; ${examples.join(' | ')}`,
          }),
      ...(examples.length === 0 ? {} : { examples }),
    };
  }
  if ((observation.runs ?? 1) > 1) {
    if (observation.onceTables === undefined) {
      return caseUnknown(
        fixture,
        ChallengeGradeProblem.observationMissing,
        `fixture "${fixture}" declares two runs but no once-state was captured`,
      );
    }
    const idempotency = idempotencyProblem(
      oracle,
      observation.tables,
      observation.onceTables,
    );
    if (idempotency !== undefined) {
      return {
        fixture,
        outcome: ChallengeOutcome.fail,
        executionStatus: ChallengeExecutionStatus.completed,
        problem: idempotency.problem,
        message: idempotency.message,
      };
    }
  }
  return casePass(fixture);
}

function casePass(fixture: string): ChallengeSqlCaseResult {
  return {
    fixture,
    outcome: ChallengeOutcome.pass,
    executionStatus: ChallengeExecutionStatus.completed,
  };
}

function caseUnknown(
  fixture: string,
  problem: string,
  message: string,
): ChallengeSqlCaseResult {
  return {
    fixture,
    outcome: ChallengeOutcome.unknown,
    executionStatus: ChallengeExecutionStatus.error,
    problem,
    message,
  };
}

interface IdempotencyFailure {
  readonly problem: string;
  readonly message: string;
}

function idempotencyProblem(
  oracle: ChallengeFinalStateOracle,
  finalTables: readonly ChallengeTableState[],
  onceTables: readonly ChallengeTableState[],
): IdempotencyFailure | undefined {
  const finalByName = new Map<string, ChallengeTableState>();
  for (const table of finalTables) {
    if (finalByName.has(table.name)) {
      return {
        problem: ChallengeCompareProblem.rowContent,
        message: `duplicate observed table "${table.name}"`,
      };
    }
    finalByName.set(table.name, table);
  }
  const onceByName = new Map<string, ChallengeTableState>();
  for (const table of onceTables) {
    if (onceByName.has(table.name)) {
      return {
        problem: ChallengeCompareProblem.rowContent,
        message: `duplicate once-state table "${table.name}"`,
      };
    }
    onceByName.set(table.name, table);
  }
  for (const expected of oracle.tables) {
    const repeated = finalByName.get(expected.name);
    const once = onceByName.get(expected.name);
    if (repeated === undefined || once === undefined) {
      return {
        problem: ChallengeGradeProblem.observationMissing,
        message: `table "${expected.name}" is unavailable in the two-run observation`,
      };
    }
    const diff = compareTypedRows(
      repeated.columns,
      once.columns,
      repeated.rows,
      once.rows,
      { ordering: 'unordered', requireColumnNames: true },
    );
    if (!diff.match) {
      const problem =
        diff.problem === ChallengeCompareProblem.rowShape ||
        diff.problem === ChallengeCompareProblem.rowValueType
          ? diff.problem
          : ChallengeGradeProblem.idempotency;
      return {
        problem,
        message: `applying the answer twice changed table "${expected.name}" (${diff.problem ?? 'row-content'}): ${diff.message ?? ''}`,
      };
    }
  }
  return undefined;
}

export function evaluateFinalState(
  oracle: ChallengeFinalStateOracle,
  actual: readonly ChallengeTableState[],
): ChallengeFinalStateResult {
  const result: {
    pass: boolean;
    problem?: string;
    message?: string;
    tables: ChallengeTableResult[];
    invariants: ChallengeInvariantResult[];
  } = { pass: true, tables: [], invariants: [] };
  const observed = new Map<string, ChallengeTableState>();
  for (const table of actual) {
    if (observed.has(table.name)) {
      result.tables.push({
        table: table.name,
        pass: false,
        problem: ChallengeCompareProblem.rowContent,
        message: 'duplicate observed table',
      });
      result.pass = false;
      continue;
    }
    observed.set(table.name, table);
  }

  const expectedByTable = new Map<string, ChallengeTableExpectation>();
  for (const expected of oracle.tables) {
    expectedByTable.set(expected.name, expected);
    const table = observed.get(expected.name);
    if (table === undefined) {
      result.tables.push({
        table: expected.name,
        pass: false,
        problem: ChallengeCompareProblem.rowContent,
        message: 'expected final-state table is unavailable',
      });
      result.pass = false;
      continue;
    }
    const diff = compareTypedRows(
      expected.columns,
      table.columns,
      expected.rows,
      table.rows,
      { ordering: 'unordered', requireColumnNames: true },
    );
    result.tables.push({
      table: expected.name,
      pass: diff.match,
      ...(diff.problem === undefined ? {} : { problem: diff.problem }),
      ...(diff.message === undefined ? {} : { message: diff.message }),
      ...(diff.examples === undefined ? {} : { examples: diff.examples }),
    });
    if (!diff.match) {
      result.pass = false;
      if (result.problem === undefined) {
        result.problem = diff.problem;
        result.message = `table ${expected.name}: ${diff.message ?? ''}`;
      }
    }
  }
  for (const table of actual) {
    if (!expectedByTable.has(table.name)) {
      result.tables.push({
        table: table.name,
        pass: false,
        problem: ChallengeCompareProblem.rowContent,
        message: 'observed table is not declared by the final-state oracle',
      });
      result.pass = false;
      if (result.problem === undefined) {
        result.problem = ChallengeCompareProblem.rowContent;
        result.message = `unexpected observed table "${table.name}"`;
      }
    }
  }

  for (const invariant of oracle.invariants ?? []) {
    const table = expectedByTable.get(invariant.table);
    const invariantResult = evaluateInvariant(
      invariant,
      table,
      observed.get(invariant.table),
    );
    result.invariants.push(invariantResult);
    if (!invariantResult.pass) {
      result.pass = false;
      if (invariantResult.problem === ChallengeGradeProblem.invariant) {
        if (result.problem !== ChallengeGradeProblem.invariant) {
          result.problem = ChallengeGradeProblem.invariant;
          result.message = invariantResult.message;
        }
      } else if (result.problem === undefined) {
        // A malformed observation keeps its structural problem rather than
        // being reported as a violated retention rule.
        result.problem = invariantResult.problem;
        result.message = invariantResult.message;
      }
    }
  }
  return result;
}

function violatedInvariant(result: ChallengeFinalStateResult): string | undefined {
  for (const invariant of result.invariants) {
    if (!invariant.pass) return invariant.id;
  }
  return undefined;
}

function evaluateInvariant(
  invariant: ChallengeInvariant,
  expected: ChallengeTableExpectation | undefined,
  actual: ChallengeTableState | undefined,
): ChallengeInvariantResult {
  const fail = (
    problem: string,
    message: string,
  ): ChallengeInvariantResult => ({
    id: invariant.id,
    pass: false,
    problem,
    message: `${invariant.id}: ${message}`,
  });
  if (expected === undefined) {
    return fail(
      ChallengeGradeProblem.invariant,
      `table "${invariant.table}" is unavailable; expected the lowest ${invariant.column} per ${invariant.groupBy.join(', ')}`,
    );
  }
  if (actual === undefined || actual.name === '') {
    return fail(
      ChallengeGradeProblem.invariant,
      `table "${invariant.table}" is unavailable; expected the lowest ${invariant.column} per ${invariant.groupBy.join(', ')}`,
    );
  }
  // A row narrower or wider than its declared columns cannot be indexed by
  // position. Stop before grouping so a malformed observation is a recoverable
  // failure, never a panic or a silent pass.
  const expectedRows = validateRows(expected.columns, expected.rows);
  if (expectedRows !== undefined) {
    return fail(
      expectedRows.problem,
      `expected table "${invariant.table}" is malformed: ${expectedRows.message}`,
    );
  }
  const actualRows = validateRows(actual.columns, actual.rows);
  if (actualRows !== undefined) {
    return fail(
      actualRows.problem,
      `observed table "${invariant.table}" is malformed: ${actualRows.message}`,
    );
  }
  const expectedIndex = new Map<string, number>();
  for (let index = 0; index < expected.columns.length; index += 1) {
    expectedIndex.set(expected.columns[index].name, index);
  }
  const actualIndex = new Map<string, number>();
  for (let index = 0; index < actual.columns.length; index += 1) {
    actualIndex.set(actual.columns[index].name, index);
  }
  const retentionExpected = expectedIndex.get(invariant.column);
  if (retentionExpected === undefined) {
    return fail(
      ChallengeGradeProblem.invariant,
      `expected table lacks retention column "${invariant.column}"`,
    );
  }
  const retentionActual = actualIndex.get(invariant.column);
  if (retentionActual === undefined) {
    return fail(
      ChallengeGradeProblem.invariant,
      `observed table lacks retention column "${invariant.column}"`,
    );
  }

  const expectedGroups = new Map<string, ChallengeRational>();
  for (const row of expected.rows) {
    const key = typedGroupKey(row, invariant.groupBy, expectedIndex);
    if (key === undefined) {
      return fail(
        ChallengeGradeProblem.invariant,
        'expected table has a row narrower than its declared columns',
      );
    }
    const retention = safeValueAt(row, retentionExpected);
    if (!retention.found) {
      return fail(
        ChallengeCompareProblem.rowShape,
        `expected table "${invariant.table}" has a row narrower than its declared columns`,
      );
    }
    const value = rationalFromTypedValue(retention.value);
    if (value === undefined) {
      return fail(
        ChallengeGradeProblem.invariant,
        'expected retention value is not numeric',
      );
    }
    const existing = expectedGroups.get(key);
    if (
      existing === undefined ||
      compareRational(value, existing) < 0
    ) {
      expectedGroups.set(key, value);
    }
  }

  const actualGroups = new Map<string, (readonly TypedValue[])[]>();
  for (const row of actual.rows) {
    const key = typedGroupKey(row, invariant.groupBy, actualIndex);
    if (key === undefined) {
      return fail(
        ChallengeGradeProblem.invariant,
        'observed table has a row narrower than its declared columns',
      );
    }
    const rows = actualGroups.get(key);
    if (rows === undefined) actualGroups.set(key, [row]);
    else rows.push(row);
  }

  for (const [key, expectedMin] of expectedGroups) {
    const rows = actualGroups.get(key);
    if (rows === undefined) {
      return fail(
        ChallengeGradeProblem.invariant,
        `expected surviving group is missing; the lowest ${invariant.column} must be preserved`,
      );
    }
    if (rows.length !== 1) {
      return fail(
        ChallengeGradeProblem.invariant,
        `group has ${String(rows.length)} surviving rows; exactly one lowest-${invariant.column} row is required`,
      );
    }
    const retention = safeValueAt(rows[0], retentionActual);
    if (!retention.found) {
      return fail(
        ChallengeCompareProblem.rowShape,
        `observed table "${invariant.table}" has a row narrower than its declared columns`,
      );
    }
    const actualValue = rationalFromTypedValue(retention.value);
    if (actualValue === undefined) {
      return fail(
        ChallengeGradeProblem.invariant,
        'observed retention value is not numeric',
      );
    }
    if (compareRational(actualValue, expectedMin) !== 0) {
      const expectedText =
        expectedMin.denominator === 1n
          ? String(expectedMin.numerator)
          : `${String(expectedMin.numerator)}/${String(expectedMin.denominator)}`;
      return fail(
        ChallengeGradeProblem.invariant,
        `group keeps ${invariant.column} ${String(retention.value.value)} but the lowest is ${expectedText}; ${invariant.description}`,
      );
    }
  }
  if (actualGroups.size !== expectedGroups.size) {
    return fail(
      ChallengeGradeProblem.invariant,
      `observed ${String(actualGroups.size)} retention groups but expected ${String(expectedGroups.size)}; unrelated or extra rows must be preserved`,
    );
  }
  return { id: invariant.id, pass: true };
}

function compareRational(
  left: ChallengeRational,
  right: ChallengeRational,
): number {
  const difference =
    left.numerator * right.denominator - right.numerator * left.denominator;
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}

export function evaluateStructured(
  part: ChallengeStructuredPart,
  answer: ChallengeStructuredAnswer,
): ChallengeStructuredResult {
  const fields = new Map<string, ChallengeStructuredField>(
    part.fields.map((field) => [field.id, field]),
  );
  if (
    typeof answer !== 'object' ||
    answer === null ||
    typeof answer.selections !== 'object' ||
    answer.selections === null
  ) {
    return {
      outcome: ChallengeOutcome.unknown,
      executionStatus: ChallengeExecutionStatus.error,
      problem: ChallengeGradeProblem.invalidAnswer,
      message: 'structured answer must provide a selections object',
      fields: [],
    };
  }
  for (const fieldID of Object.keys(answer.selections)) {
    if (!fields.has(fieldID)) {
      return {
        outcome: ChallengeOutcome.unknown,
        executionStatus: ChallengeExecutionStatus.error,
        problem: ChallengeGradeProblem.unknownField,
        message: `unknown structured field "${fieldID}"`,
        fields: [],
      };
    }
  }

  const result: {
    outcome: string;
    executionStatus: string;
    problem?: string;
    message?: string;
    fields: ChallengeFieldOutcome[];
  } = {
    outcome: ChallengeOutcome.pass,
    executionStatus: ChallengeExecutionStatus.completed,
    fields: [],
  };
  for (const field of part.fields) {
    const raw = answer.selections[field.id];
    let selections: readonly string[] | undefined;
    if (raw !== undefined) {
      if (!Array.isArray(raw) || raw.some((value) => typeof value !== 'string')) {
        result.fields.push({
          fieldId: field.id,
          outcome: ChallengeOutcome.unknown,
          problem: ChallengeGradeProblem.invalidAnswer,
          message: `field "${field.id}" selections must be an array of option ids`,
        });
        result.executionStatus = ChallengeExecutionStatus.error;
        result.outcome = ChallengeOutcome.unknown;
        result.problem = ChallengeGradeProblem.invalidAnswer;
        result.message = `field "${field.id}" selections must be an array of option ids`;
        return result;
      }
      selections = raw;
    }
    const expected = part.expected.selections[field.id] ?? [];
    if (selections === undefined || selections.length === 0) {
      if (!field.required && expected.length === 0) {
        result.fields.push({ fieldId: field.id, outcome: ChallengeOutcome.pass });
        continue;
      }
      const outcome: ChallengeFieldOutcome = {
        fieldId: field.id,
        outcome: ChallengeOutcome.fail,
        problem: ChallengeGradeProblem.missingSelection,
        message: `field "${field.id}" requires a selection`,
      };
      result.fields.push(outcome);
      if (result.outcome === ChallengeOutcome.pass) {
        result.outcome = ChallengeOutcome.fail;
      }
      if (result.problem === undefined) {
        result.problem = outcome.problem;
        result.message = outcome.message;
      }
      continue;
    }
    const selectionProblem = structuredSelectionProblem(field, selections);
    if (selectionProblem !== undefined) {
      const problem = containsUnknownOption(field, selections)
        ? ChallengeGradeProblem.unknownOption
        : hasDuplicate(selections)
          ? ChallengeGradeProblem.duplicateOption
          : field.cardinality === 'single' && selections.length !== 1
            ? ChallengeGradeProblem.singleCardinality
            : ChallengeGradeProblem.selectionCardinality;
      result.fields.push({
        fieldId: field.id,
        outcome: ChallengeOutcome.unknown,
        problem,
        message: selectionProblem,
      });
      result.executionStatus = ChallengeExecutionStatus.error;
      result.outcome = ChallengeOutcome.unknown;
      result.problem = problem;
      result.message = `field "${field.id}": ${selectionProblem}`;
      return result;
    }
    if (!sameSet(selections, expected)) {
      const outcome: ChallengeFieldOutcome = {
        fieldId: field.id,
        outcome: ChallengeOutcome.fail,
        problem: ChallengeGradeProblem.selectionMismatch,
        message: `field "${field.id}" expected ${JSON.stringify(sortedCopy(expected))}, selected ${JSON.stringify(sortedCopy(selections))}`,
      };
      result.fields.push(outcome);
      if (result.outcome === ChallengeOutcome.pass) {
        result.outcome = ChallengeOutcome.fail;
      }
      if (result.problem === undefined) {
        result.problem = outcome.problem;
        result.message = outcome.message;
      }
      continue;
    }
    result.fields.push({ fieldId: field.id, outcome: ChallengeOutcome.pass });
  }
  return result;
}

function containsUnknownOption(
  field: ChallengeStructuredField,
  selections: readonly string[],
): boolean {
  const known = new Set(field.options.map((option) => option.id));
  return selections.some((selection) => !known.has(selection));
}

function hasDuplicate(values: readonly string[]): boolean {
  const seen = new Set<string>();
  for (const value of values) {
    if (seen.has(value)) return true;
    seen.add(value);
  }
  return false;
}

function sameSet(
  left: readonly string[],
  right: readonly string[],
): boolean {
  if (left.length !== right.length) return false;
  const counts = new Map<string, number>();
  for (const value of left) counts.set(value, (counts.get(value) ?? 0) + 1);
  for (const value of right) {
    const count = (counts.get(value) ?? 0) - 1;
    if (count < 0) return false;
    counts.set(value, count);
  }
  return true;
}

function sortedCopy(values: readonly string[]): readonly string[] {
  return [...values].sort();
}

export function evaluateCheckDefinition(
  part: ChallengeCheckDefinitionPart,
  answer: ChallengeCheckDefinitionAnswer,
  observations: Readonly<Record<string, ChallengeObservation>>,
): ChallengeCheckDefinitionResult {
  if (typeof answer !== 'object' || answer === null) {
    return {
      outcome: ChallengeOutcome.unknown,
      executionStatus: ChallengeExecutionStatus.error,
      problem: ChallengeGradeProblem.invalidAnswer,
      message: 'Check definition answer must be an object',
      cases: [],
    };
  }
  if (!part.queryIds.includes(answer.queryId)) {
    return {
      outcome: ChallengeOutcome.unknown,
      executionStatus: ChallengeExecutionStatus.error,
      problem: ChallengeGradeProblem.unknownQuery,
      message: `query "${String(answer.queryId)}" is not one of the declared saved queries`,
      cases: [],
    };
  }
  const expectation = supportedCheckExpectation(answer.expectation);
  if (!expectation.ok) {
    return {
      outcome: ChallengeOutcome.unknown,
      executionStatus: ChallengeExecutionStatus.error,
      problem: ChallengeGradeProblem.unsupportedExpectation,
      message: expectation.message,
      cases: [],
    };
  }
  if (!sameExpectationSemantics(part.expectation, answer.expectation)) {
    return {
      outcome: ChallengeOutcome.fail,
      executionStatus: ChallengeExecutionStatus.completed,
      problem: ChallengeGradeProblem.expectationMismatch,
      message:
        'the submitted expectation does not equal the declared expected expectation',
      cases: [],
    };
  }
  const partExpectation = supportedCheckExpectation(part.expectation);
  const expectedCount = partExpectation.ok ? partExpectation.count : 0;

  const result: {
    outcome: string;
    executionStatus: string;
    problem?: string;
    message?: string;
    cases: ChallengeCheckCaseResult[];
  } = {
    outcome: ChallengeOutcome.pass,
    executionStatus: ChallengeExecutionStatus.completed,
    cases: [],
  };
  for (const item of part.cases) {
    const caseResult = gradeCheckCase(
      item,
      observations[item.fixture],
      observations[item.fixture] !== undefined,
      expectedCount,
    );
    result.cases.push(caseResult);
    if (caseResult.outcome === ChallengeOutcome.unknown) {
      result.executionStatus = ChallengeExecutionStatus.error;
      result.outcome = ChallengeOutcome.unknown;
      if (result.problem === undefined) {
        result.problem = caseResult.problem;
        result.message = caseResult.message;
      }
    } else if (caseResult.outcome === ChallengeOutcome.fail) {
      if (result.outcome === ChallengeOutcome.pass) {
        result.outcome = ChallengeOutcome.fail;
        result.problem = caseResult.problem;
        result.message = caseResult.message;
      }
    }
  }
  return result;
}

function gradeCheckCase(
  item: ChallengeCheckCase,
  observation: ChallengeObservation | undefined,
  found: boolean,
  expectedCount: number,
): ChallengeCheckCaseResult {
  if (!found || observation === undefined) {
    return {
      fixture: item.fixture,
      expectedOutcome: item.expectedOutcome,
      outcome: ChallengeOutcome.unknown,
      problem: ChallengeGradeProblem.observationMissing,
      message: `fixture "${item.fixture}" has no observed result`,
    };
  }
  // A runtime execution error is checked before rows: a partially populated or
  // coincidentally matching recordset from a failed run must never pass.
  if (
    observation.errorCode !== undefined &&
    observation.errorCode !== ''
  ) {
    return {
      fixture: item.fixture,
      expectedOutcome: item.expectedOutcome,
      outcome: ChallengeOutcome.unknown,
      problem: ChallengeGradeProblem.executionError,
      message: `fixture "${item.fixture}" execution failed with "${observation.errorCode}"`,
    };
  }
  if (observation.rows === undefined) {
    return {
      fixture: item.fixture,
      expectedOutcome: item.expectedOutcome,
      outcome: ChallengeOutcome.unknown,
      problem: ChallengeGradeProblem.observationMissing,
      message: `fixture "${item.fixture}" returned no result rows`,
    };
  }
  const malformed = validateRecordset(observation.rows);
  if (malformed !== undefined) {
    return {
      fixture: item.fixture,
      expectedOutcome: item.expectedOutcome,
      outcome: ChallengeOutcome.unknown,
      problem: ChallengeGradeProblem.observationMissing,
      message: `fixture "${item.fixture}" returned malformed rows`,
    };
  }
  const observed =
    observation.rows.rows.length === expectedCount
      ? ChallengeOutcome.pass
      : ChallengeOutcome.fail;
  const result: ChallengeCheckCaseResult = {
    fixture: item.fixture,
    expectedOutcome: item.expectedOutcome,
    observedOutcome: observed,
    outcome: ChallengeOutcome.pass,
  };
  if (observed !== item.expectedOutcome) {
    return {
      ...result,
      outcome: ChallengeOutcome.fail,
      problem: ChallengeGradeProblem.caseOutcome,
      message: `fixture "${item.fixture}" expected ${item.expectedOutcome}, observed ${observed}`,
    };
  }
  return result;
}

/**
 * Derives completion. It validates that outcomes correspond exactly to the
 * manifest's parts and is true only when every required part passed with a
 * completed execution. A caller-supplied completion boolean is never accepted.
 */
export function gradeAttempt(
  manifest: ChallengeManifest,
  outcomes: readonly ChallengePartOutcome[],
): ChallengeAttemptOutcome {
  validateChallengeManifest(manifest);
  const parts = new Map(manifest.parts.map((part) => [part.id, part]));
  const byID = new Map<string, ChallengePartOutcome>();
  for (const outcome of outcomes) {
    const part = parts.get(outcome.partId);
    if (part === undefined) {
      refuseChallenge(
        'invalid_answer',
        'partId',
        `outcome names unknown part "${outcome.partId}"`,
      );
    }
    if (byID.has(outcome.partId)) {
      refuseChallenge(
        'invalid_answer',
        'partId',
        `duplicate outcome for part "${outcome.partId}"`,
      );
    }
    if (outcome.answerKind !== part.answerKind) {
      refuseChallenge(
        'invalid_answer',
        'answerKind',
        `outcome for part "${outcome.partId}" has answer kind "${outcome.answerKind}", expected "${part.answerKind}"`,
      );
    }
    if (
      outcome.outcome !== ChallengeOutcome.pass &&
      outcome.outcome !== ChallengeOutcome.fail &&
      outcome.outcome !== ChallengeOutcome.unknown
    ) {
      refuseChallenge(
        'invalid_answer',
        'outcome',
        `part "${outcome.partId}" has unsupported outcome "${outcome.outcome}"`,
      );
    }
    if (
      outcome.executionStatus !== ChallengeExecutionStatus.completed &&
      outcome.executionStatus !== ChallengeExecutionStatus.error
    ) {
      refuseChallenge(
        'invalid_answer',
        'executionStatus',
        `part "${outcome.partId}" has unsupported execution status "${outcome.executionStatus}"`,
      );
    }
    byID.set(outcome.partId, { ...outcome, required: part.required });
  }
  if (byID.size !== manifest.parts.length) {
    const missing = manifest.parts
      .filter((part) => !byID.has(part.id))
      .map((part) => part.id)
      .sort();
    refuseChallenge(
      'invalid_answer',
      'parts',
      `missing outcomes for parts ${JSON.stringify(missing)}`,
    );
  }
  const result: {
    complete: boolean;
    parts: ChallengePartOutcome[];
    blockingParts: string[];
  } = { complete: true, parts: [], blockingParts: [] };
  for (const part of manifest.parts) {
    const outcome = byID.get(part.id);
    if (outcome === undefined) {
      return refuseChallenge(
        'invalid_answer',
        'parts',
        `missing outcome for part "${part.id}"`,
      );
    }
    result.parts.push(outcome);
    if (
      part.required &&
      (outcome.outcome !== ChallengeOutcome.pass ||
        outcome.executionStatus !== ChallengeExecutionStatus.completed)
    ) {
      result.complete = false;
      result.blockingParts.push(part.id);
    }
  }
  return result;
}
