import type { ResultColumn, TypedValue } from '@sneat/datatug-semantic';
import type { ChallengeOrdering } from './challenge-contract';
import {
  absoluteDifference,
  parseChallengeTolerance,
  rationalFromTypedValue,
  rationalLessThanOrEqual,
  type ChallengeRational,
} from './challenge-numeric';
import {
  ChallengeTypedProblem,
  renderTypedRow,
  renderTypedValue,
  validateColumnShape,
  validateObservedColumns,
  validateRows,
} from './challenge-strict-json';

/**
 * Pure typed row comparison. It mirrors
 * `datatug-core/pkg/challenge/compare.go`: values match by declared column
 * position, column count is exact, aliases are ignored unless declared,
 * SQLite storage classes stay distinct unless a declared non-negative decimal
 * tolerance enables numeric comparison, and duplicate multiplicity and NULL are
 * significant. Callers never supply a result: this function derives it.
 */

export const ChallengeCompareProblem = Object.freeze({
  ...ChallengeTypedProblem,
  rowOrder: 'row-order',
  rowContent: 'row-content',
} as const);

export interface ChallengeRowOptions {
  readonly ordering: ChallengeOrdering | string;
  readonly requireColumnNames?: boolean;
  readonly numericTolerance?: string;
}

export interface ChallengeRowDiff {
  readonly match: boolean;
  readonly problem?: string;
  readonly message?: string;
  readonly missing?: number;
  readonly unexpected?: number;
  readonly examples?: readonly string[];
}

export function compareTypedRows(
  expectedColumns: readonly ResultColumn[],
  actualColumns: readonly ResultColumn[],
  expectedRows: readonly (readonly TypedValue[])[],
  actualRows: readonly (readonly TypedValue[])[],
  options: ChallengeRowOptions,
): ChallengeRowDiff {
  if (options.ordering !== 'unordered' && options.ordering !== 'ordered') {
    return {
      match: false,
      problem: ChallengeCompareProblem.invalidOptions,
      message: 'ordering must be "unordered" or "ordered"',
    };
  }
  const tolerance = parseChallengeTolerance(options.numericTolerance ?? '');
  if (tolerance.error !== undefined) {
    return {
      match: false,
      problem: ChallengeCompareProblem.invalidOptions,
      message: tolerance.error,
    };
  }
  const expectedShape = validateColumnShape(expectedColumns);
  if (expectedShape !== undefined) {
    return {
      match: false,
      problem: expectedShape.problem,
      message: expectedShape.message,
    };
  }
  const actualShape = validateObservedColumns(actualColumns);
  if (actualShape !== undefined) {
    return {
      match: false,
      problem: actualShape.problem,
      message: actualShape.message,
    };
  }
  if (expectedColumns.length !== actualColumns.length) {
    return {
      match: false,
      problem: ChallengeCompareProblem.columnCount,
      message: `expected ${String(expectedColumns.length)} columns, observed ${String(actualColumns.length)}`,
    };
  }
  for (let index = 0; index < expectedColumns.length; index += 1) {
    if (
      options.requireColumnNames === true &&
      expectedColumns[index].name !== actualColumns[index].name
    ) {
      return {
        match: false,
        problem: ChallengeCompareProblem.columnName,
        message: `column ${String(index + 1)} expected name "${expectedColumns[index].name}", observed "${actualColumns[index].name}"`,
      };
    }
    // Column metadata types are descriptive. SQLite storage class is carried by
    // each typed cell, so the declared type is never compared with observed
    // metadata (Core ProblemColumnType is reserved).
  }
  const expectedTypes = validateRows(expectedColumns, expectedRows);
  if (expectedTypes !== undefined) {
    return {
      match: false,
      problem: expectedTypes.problem,
      message: expectedTypes.message,
    };
  }
  const actualTypes = validateRows(actualColumns, actualRows);
  if (actualTypes !== undefined) {
    return {
      match: false,
      problem: actualTypes.problem,
      message: actualTypes.message,
    };
  }

  if (options.ordering === 'ordered') {
    if (expectedRows.length !== actualRows.length) {
      return {
        match: false,
        problem: ChallengeCompareProblem.rowContent,
        message: `expected ${String(expectedRows.length)} rows, observed ${String(actualRows.length)}`,
      };
    }
    for (let rowIndex = 0; rowIndex < expectedRows.length; rowIndex += 1) {
      for (
        let columnIndex = 0;
        columnIndex < expectedRows[rowIndex].length;
        columnIndex += 1
      ) {
        if (
          !typedValueEqual(
            expectedRows[rowIndex][columnIndex],
            actualRows[rowIndex][columnIndex],
            tolerance.tolerance,
          )
        ) {
          return {
            match: false,
            problem: ChallengeCompareProblem.rowOrder,
            message: `row ${String(rowIndex + 1)} column ${String(columnIndex + 1)} differs: expected ${renderTypedValue(expectedRows[rowIndex][columnIndex])}, observed ${renderTypedValue(actualRows[rowIndex][columnIndex])}`,
          };
        }
      }
    }
    return { match: true };
  }

  const matched = matchRows(expectedRows, actualRows, tolerance.tolerance);
  const examples: string[] = [];
  let missing = 0;
  let unexpected = 0;
  for (let index = 0; index < expectedRows.length; index += 1) {
    if (!matched.expected[index]) {
      missing += 1;
      if (examples.length < 3) {
        examples.push(boundedExample(`missing: ${renderTypedRow(expectedRows[index])}`));
      }
    }
  }
  for (let index = 0; index < actualRows.length; index += 1) {
    if (!matched.actual[index]) {
      unexpected += 1;
      if (examples.length < 3) {
        examples.push(boundedExample(`unexpected: ${renderTypedRow(actualRows[index])}`));
      }
    }
  }
  if (missing === 0 && unexpected === 0) return { match: true };
  return {
    match: false,
    problem: ChallengeCompareProblem.rowContent,
    message: `${String(missing)} expected row(s) missing, ${String(unexpected)} unexpected row(s); duplicate multiplicity and NULL are significant`,
    // Zero counts and an empty example list are omitted, matching Core's
    // JSON shape (`omitempty`) and the shared feedback goldens.
    ...(missing === 0 ? {} : { missing }),
    ...(unexpected === 0 ? {} : { unexpected }),
    ...(examples.length === 0 ? {} : { examples }),
  };
}

const MAX_EXAMPLE_CHARS = 240;

/**
 * A rendered row is bounded so a hostile value cannot inflate feedback or
 * memory. The limit counts Unicode code points, not UTF-16 code units, so
 * truncation never splits an astral character (a surrogate pair).
 */
function boundedExample(value: string): string {
  const points = Array.from(value);
  return points.length <= MAX_EXAMPLE_CHARS
    ? value
    : `${points.slice(0, MAX_EXAMPLE_CHARS).join('')}…`;
}

function matchRows(
  expectedRows: readonly (readonly TypedValue[])[],
  actualRows: readonly (readonly TypedValue[])[],
  tolerance: ChallengeRational | undefined,
): { readonly expected: readonly boolean[]; readonly actual: readonly boolean[] } {
  const matchedExpected = new Array<boolean>(expectedRows.length).fill(false);
  const matchedActual = new Array<boolean>(actualRows.length).fill(false);
  if (tolerance === undefined) {
    for (let expectedIndex = 0; expectedIndex < expectedRows.length; expectedIndex += 1) {
      for (let actualIndex = 0; actualIndex < actualRows.length; actualIndex += 1) {
        if (
          !matchedActual[actualIndex] &&
          typedRowsEqual(expectedRows[expectedIndex], actualRows[actualIndex], tolerance)
        ) {
          matchedExpected[expectedIndex] = true;
          matchedActual[actualIndex] = true;
          break;
        }
      }
    }
    return { expected: matchedExpected, actual: matchedActual };
  }

  const adjacency: number[][] = expectedRows.map((expected) => {
    const matches: number[] = [];
    for (let actualIndex = 0; actualIndex < actualRows.length; actualIndex += 1) {
      if (typedRowsEqual(expected, actualRows[actualIndex], tolerance)) {
        matches.push(actualIndex);
      }
    }
    return matches;
  });
  const owner = new Array<number>(actualRows.length).fill(-1);
  const assign = (expectedIndex: number, seen: boolean[]): boolean => {
    for (const actualIndex of adjacency[expectedIndex]) {
      if (seen[actualIndex]) continue;
      seen[actualIndex] = true;
      const ownerIndex = owner[actualIndex];
      if (ownerIndex === -1 || assign(ownerIndex, seen)) {
        owner[actualIndex] = expectedIndex;
        return true;
      }
    }
    return false;
  };
  for (let expectedIndex = 0; expectedIndex < expectedRows.length; expectedIndex += 1) {
    if (assign(expectedIndex, new Array<boolean>(actualRows.length).fill(false))) {
      matchedExpected[expectedIndex] = true;
    }
  }
  for (let actualIndex = 0; actualIndex < actualRows.length; actualIndex += 1) {
    if (owner[actualIndex] >= 0) matchedActual[actualIndex] = true;
  }
  return { expected: matchedExpected, actual: matchedActual };
}

function typedRowsEqual(
  expected: readonly TypedValue[],
  actual: readonly TypedValue[],
  tolerance: ChallengeRational | undefined,
): boolean {
  if (expected.length !== actual.length) return false;
  for (let index = 0; index < expected.length; index += 1) {
    if (!typedValueEqual(expected[index], actual[index], tolerance)) return false;
  }
  return true;
}

function typedValueEqual(
  expected: TypedValue,
  actual: TypedValue,
  tolerance: ChallengeRational | undefined,
): boolean {
  if (expected.type === 'null' || actual.type === 'null') {
    return expected.type === 'null' && actual.type === 'null';
  }
  if (expected.type !== actual.type) {
    if (
      tolerance === undefined ||
      !isNumericType(expected.type) ||
      !isNumericType(actual.type)
    ) {
      return false;
    }
    return numericValuesWithin(expected, actual, tolerance);
  }
  switch (expected.type) {
    case 'number':
      if (tolerance !== undefined) {
        return numericValuesWithin(expected, actual, tolerance);
      }
      return expected.value === (actual as { readonly value: number }).value;
    case 'integer':
    case 'decimal':
      if (tolerance !== undefined) {
        return numericValuesWithin(expected, actual, tolerance);
      }
      return expected.value === (actual as { readonly value: string }).value;
    case 'boolean':
      return expected.value === (actual as { readonly value: boolean }).value;
    case 'string':
    case 'date':
    case 'datetime':
      return expected.value === (actual as { readonly value: string }).value;
    default:
      return false;
  }
}

function numericValuesWithin(
  left: TypedValue,
  right: TypedValue,
  tolerance: ChallengeRational,
): boolean {
  const leftValue = rationalFromTypedValue(left);
  const rightValue = rationalFromTypedValue(right);
  if (leftValue === undefined || rightValue === undefined) return false;
  return rationalLessThanOrEqual(
    absoluteDifference(leftValue, rightValue),
    tolerance,
  );
}

export function isNumericType(type: string): boolean {
  return type === 'integer' || type === 'decimal' || type === 'number';
}
