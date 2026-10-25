import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { ResultColumn, TypedValue } from '@sneat/datatug-semantic';
import type {
  ChallengeCheckDefinitionPart,
  ChallengeFinalStateOracle,
  ChallengeManifest,
  ChallengePart,
  ChallengeSqlPart,
  ChallengeStructuredPart,
  ChallengeValidator,
} from './challenge-contract';
import { ChallengeContractError } from './challenge-contract-error';
import {
  ChallengeCompareProblem,
  compareTypedRows,
} from './challenge-compare';
import {
  ChallengeGradeProblem,
  evaluateCheckDefinition,
  evaluateFinalState,
  evaluateStructured,
  gradeAttempt,
  gradeSqlPart,
  type ChallengeCheckDefinitionResult,
  type ChallengeObservation,
  type ChallengePartOutcome,
  type ChallengeSqlPartResult,
} from './challenge-grade';
import { loadChallengeManifest } from './challenge-manifest';
import {
  CHALLENGE_FEEDBACK_CORE_COMMIT,
  CHALLENGE_FEEDBACK_FIXTURE_PATH,
  CHALLENGE_FEEDBACK_FIXTURE_SHA256,
  goldenAnswer,
  goldenObservations,
  readChallengeGolden,
  readChallengeFeedbackVectors,
  readChallengeGradingVectors,
  readChallengeManifestBytes,
} from './challenge-parity.spec-helper';

const DEDUPLICATE = 'deduplicate-customers';
const RETRY = 'retry-evidence';

const column = (name: string, type: string): ResultColumn => ({ name, type });
const integer = (value: string): TypedValue => ({ type: 'integer', value });
const number = (value: number): TypedValue => ({ type: 'number', value });
const text = (value: string): TypedValue => ({ type: 'string', value });
const decimal = (value: string): TypedValue => ({ type: 'decimal', value });
const nil = (): TypedValue => ({ type: 'null', value: null });

function manifestOf(challengeId: string): ChallengeManifest {
  return loadChallengeManifest(readChallengeManifestBytes(challengeId));
}

function findPart(manifest: ChallengeManifest, id: string): ChallengePart {
  const part = manifest.parts.find((entry) => entry.id === id);
  if (part === undefined) throw new Error(`part "${id}" is missing`);
  return part;
}

function requireSqlPart(part: ChallengePart): ChallengeSqlPart {
  if (part.sql === undefined) throw new Error(`part "${part.id}" is not SQL`);
  return part.sql;
}

function requireStructuredPart(part: ChallengePart): ChallengeStructuredPart {
  if (part.structured === undefined) {
    throw new Error(`part "${part.id}" is not structured`);
  }
  return part.structured;
}

function requireCheckPart(part: ChallengePart): ChallengeCheckDefinitionPart {
  if (part.checkDefinition === undefined) {
    throw new Error(`part "${part.id}" is not a Check definition`);
  }
  return part.checkDefinition;
}

function integerExpectation(value: string): ChallengeValidator {
  return {
    id: 'no-duplicates',
    scope: 'set',
    kind: 'row-count',
    severity: 'critical',
    expected: integer(value),
  };
}

function sqlCaseResult(
  result: ChallengeSqlPartResult,
  fixture: string,
): {
  readonly outcome: string;
  readonly problem?: string;
  readonly invariantId?: string;
  readonly message?: string;
} {
  const item = result.cases.find((entry) => entry.fixture === fixture);
  if (item === undefined) throw new Error(`case "${fixture}" is missing`);
  return item;
}

function finalStateOracle(
  part: ChallengeSqlPart,
  fixture: string,
): ChallengeFinalStateOracle {
  const item = part.cases.find((entry) => entry.fixture === fixture);
  if (item === undefined || item.oracle.kind !== 'final-state') {
    throw new Error(`final-state case "${fixture}" is missing`);
  }
  return item.oracle;
}

function printRows(rows: readonly (readonly TypedValue[])[]): readonly string[] {
  return rows.map((row) =>
    row
      .map((value) => (value.type === 'null' ? '<null>' : String(value.value)))
      .join('|'),
  );
}

describe('typed row comparison', () => {
  it('matches unordered multisets including duplicate multiplicity and NULL', () => {
    const columns = [column('id', 'integer')];
    const expected = [[integer('1')], [integer('1')], [nil()]];
    const pass = compareTypedRows(columns, columns, expected, [
      [nil()],
      [integer('1')],
      [integer('1')],
    ], { ordering: 'unordered' });
    expect(pass.match).toBe(true);

    const missing = compareTypedRows(
      columns,
      columns,
      expected,
      [[integer('1')], [nil()]],
      { ordering: 'unordered' },
    );
    expect(missing.match).toBe(false);
    expect(missing.problem).toBe(ChallengeCompareProblem.rowContent);
    expect(missing.missing).toBe(1);

    const stringColumns = [column('value', 'string')];
    const nullMismatch = compareTypedRows(
      stringColumns,
      stringColumns,
      [[nil()]],
      [[text('')]],
      { ordering: 'unordered' },
    );
    expect(nullMismatch.match).toBe(false);
  });

  it('asserts ordering only when declared', () => {
    const columns = [column('id', 'integer')];
    const expected = [[integer('1')], [integer('2')]];
    const actual = [[integer('2')], [integer('1')]];
    expect(
      compareTypedRows(columns, columns, expected, actual, {
        ordering: 'unordered',
      }).match,
    ).toBe(true);
    const ordered = compareTypedRows(columns, columns, expected, actual, {
      ordering: 'ordered',
    });
    expect(ordered.match).toBe(false);
    expect(ordered.problem).toBe(ChallengeCompareProblem.rowOrder);
  });

  it('keeps SQLite storage classes distinct without a declared tolerance', () => {
    const expectedColumns = [column('value', 'integer')];
    const actualColumns = [column('value', 'number')];
    const expected = [[integer('2')]];
    const actual = [[number(2)]];

    const strict = compareTypedRows(
      expectedColumns,
      actualColumns,
      expected,
      actual,
      { ordering: 'unordered' },
    );
    expect(strict.match).toBe(false);
    expect(strict.problem).toBe(ChallengeCompareProblem.rowContent);

    // An explicit zero tolerance is declared semantics, not an omitted value.
    const zero = compareTypedRows(
      expectedColumns,
      actualColumns,
      expected,
      actual,
      { ordering: 'unordered', numericTolerance: '0' },
    );
    expect(zero.match).toBe(true);
  });

  it('matches every shared Core grading vector', () => {
    const vectors = readChallengeGradingVectors();
    expect(vectors.gradingVersion).toBe('challenge-grading-v1');
    expect(vectors.vectors).toHaveLength(20);
    for (const vector of vectors.vectors) {
      const diff = compareTypedRows(
        vector.expected.columns,
        vector.observed.columns,
        vector.expected.rows as readonly (readonly TypedValue[])[],
        vector.observed.rows as readonly (readonly TypedValue[])[],
        {
          ordering: vector.options.ordering,
          ...(vector.options.requireColumnNames === undefined
            ? {}
            : { requireColumnNames: vector.options.requireColumnNames }),
          ...(vector.options.numericTolerance === undefined
            ? {}
            : { numericTolerance: vector.options.numericTolerance }),
        },
      );
      expect(diff.match, vector.id).toBe(vector.want.match);
      expect(diff.problem, vector.id).toBe(vector.want.problem);
      if (vector.want.missing !== undefined) {
        expect(diff.missing, vector.id).toBe(vector.want.missing);
      }
      if (vector.want.unexpected !== undefined) {
        expect(diff.unexpected, vector.id).toBe(vector.want.unexpected);
      }
    }
  });

  it('matches every shared Core bounded-feedback vector and JSON shape', () => {
    // The copied fixture is pinned to the authoritative Core commit byte-for-byte.
    expect(CHALLENGE_FEEDBACK_CORE_COMMIT).toBe(
      '8238a2aacdf837500f9da69f89204051b6cbe8db',
    );
    expect(
      createHash('sha256')
        .update(readFileSync(CHALLENGE_FEEDBACK_FIXTURE_PATH))
        .digest('hex'),
    ).toBe(CHALLENGE_FEEDBACK_FIXTURE_SHA256);
    const vectors = readChallengeFeedbackVectors();
    expect(vectors.gradingVersion).toBe('challenge-grading-v1');
    expect(vectors.vectors.map((vector) => vector.id)).toEqual([
      'same-row-count-wrong-value',
      'duplicate-multiplicity',
      'null-versus-empty-string',
      'examples-capped-at-three',
      'long-ascii-cell-bounded',
      'astral-cell-bounded',
      'ordered-first-mismatch',
    ]);
    for (const vector of vectors.vectors) {
      const diff = compareTypedRows(
        vector.expected.columns,
        vector.observed.columns,
        vector.expected.rows as readonly (readonly TypedValue[])[],
        vector.observed.rows as readonly (readonly TypedValue[])[],
        {
          ordering: vector.options.ordering,
          ...(vector.options.requireColumnNames === undefined
            ? {}
            : { requireColumnNames: vector.options.requireColumnNames }),
          ...(vector.options.numericTolerance === undefined
            ? {}
            : { numericTolerance: vector.options.numericTolerance }),
        },
      );
      // Core's wire shape omits zero counts and empty examples: a JSON shape
      // with `unexpected: 0` or `examples: []` would diverge from the golden.
      const shape = {
        match: diff.match,
        ...(diff.problem === undefined ? {} : { problem: diff.problem }),
        ...(diff.missing === undefined || diff.missing === 0
          ? {}
          : { missing: diff.missing }),
        ...(diff.unexpected === undefined || diff.unexpected === 0
          ? {}
          : { unexpected: diff.unexpected }),
        ...(diff.examples === undefined || diff.examples.length === 0
          ? {}
          : { examples: diff.examples }),
      };
      expect(shape, vector.id).toEqual(vector.want);
    }
  });

  it('compares declared decimals exactly without float coercion loss', () => {
    const columns = [column('value', 'decimal')];
    const expected = [[decimal('9007199254740993')]];
    const actual = [[decimal('9007199254740992')]];

    const exact = compareTypedRows(columns, columns, expected, actual, {
      ordering: 'unordered',
      numericTolerance: '0',
    });
    expect(exact.match).toBe(false);

    expect(
      compareTypedRows(columns, columns, expected, actual, {
        ordering: 'unordered',
        numericTolerance: '1',
      }).match,
    ).toBe(true);

    expect(
      compareTypedRows(
        columns,
        columns,
        [[decimal('0.1')]],
        [[decimal('0.10000000000000001')]],
        { ordering: 'unordered', numericTolerance: '0.00000000000000002' },
      ).match,
    ).toBe(true);

    // Canonical decimals with different spellings are string-distinct without
    // a tolerance and numerically equal with an explicit zero tolerance.
    expect(
      compareTypedRows(
        columns,
        columns,
        [[decimal('-0.1')]],
        [[decimal('-0.100')]],
        { ordering: 'unordered' },
      ).match,
    ).toBe(false);
    expect(
      compareTypedRows(
        columns,
        columns,
        [[decimal('-0.1')]],
        [[decimal('-0.100')]],
        { ordering: 'unordered', numericTolerance: '0' },
      ).match,
    ).toBe(true);
  });

  it('matches column aliases only when declared and validates shapes', () => {
    const expectedColumns = [column('id', 'integer')];
    const actualColumns = [column('other', 'integer')];
    const rows = [[integer('1')]];
    expect(
      compareTypedRows(expectedColumns, actualColumns, rows, rows, {
        ordering: 'unordered',
      }).match,
    ).toBe(true);
    const named = compareTypedRows(expectedColumns, actualColumns, rows, rows, {
      ordering: 'unordered',
      requireColumnNames: true,
    });
    expect(named.match).toBe(false);
    expect(named.problem).toBe(ChallengeCompareProblem.columnName);

    const wrongCount = compareTypedRows(
      [column('a', 'integer'), column('b', 'integer')],
      expectedColumns,
      [[integer('1'), integer('2')]],
      rows,
      { ordering: 'unordered' },
    );
    expect(wrongCount.problem).toBe(ChallengeCompareProblem.columnCount);

    const invalidOrdering = compareTypedRows(
      expectedColumns,
      expectedColumns,
      rows,
      rows,
      { ordering: 'sideways' },
    );
    expect(invalidOrdering.problem).toBe(
      ChallengeCompareProblem.invalidOptions,
    );

    const invalidTolerance = compareTypedRows(
      expectedColumns,
      expectedColumns,
      rows,
      rows,
      { ordering: 'unordered', numericTolerance: '-1' },
    );
    expect(invalidTolerance.problem).toBe(
      ChallengeCompareProblem.invalidOptions,
    );

    const malformed = compareTypedRows(
      [column('a', 'integer'), column('b', 'integer')],
      [column('a', 'integer'), column('b', 'integer')],
      [[integer('1'), integer('2')]],
      [[integer('1')]],
      { ordering: 'unordered' },
    );
    expect(malformed.problem).toBe(ChallengeCompareProblem.rowShape);
  });
});

describe('result grading diffs', () => {
  const columns = [column('id', 'integer')];

  it('keeps bounded missing/unexpected examples for a same-row-count wrong value', () => {
    const part: ChallengeSqlPart = {
      cases: [
        {
          fixture: 'f',
          oracle: {
            kind: 'result',
            columns,
            rows: [[integer('1')]],
            ordering: 'unordered',
          },
        },
      ],
    };
    const result = gradeSqlPart(part, 'SELECT id FROM t', {
      f: {
        rows: { columns, rows: [[integer('2')]] },
        runs: 1,
      },
    });
    expect(result.outcome).toBe('fail');
    expect(result.problem).toBe(ChallengeCompareProblem.rowContent);
    const row = result.cases[0];
    expect(row.missing).toBe(1);
    expect(row.unexpected).toBe(1);
    expect(row.examples?.length).toBe(2);
    expect(row.examples?.[0]).toContain('missing');
    expect(row.examples?.[1]).toContain('unexpected');
    for (const example of row.examples ?? []) {
      expect(example.length).toBeLessThanOrEqual(241);
    }
  });

  it('bounds a hostile long cell in a rendered example', () => {
    const long = 'x'.repeat(5_000);
    const result = gradeSqlPart(
      {
        cases: [
          {
            fixture: 'f',
            oracle: {
              kind: 'result',
              columns: [column('payload', 'string')],
              rows: [[{ type: 'string', value: long }]],
              ordering: 'unordered',
            },
          },
        ],
      },
      'SELECT payload FROM t',
      {
        f: {
          rows: { columns: [column('payload', 'string')], rows: [[{ type: 'string', value: 'y' }]] },
          runs: 1,
        },
      },
    );
    expect(result.cases[0].examples?.[0].length).toBeLessThanOrEqual(241);
  });
});

describe('final-state grading', () => {  const columns = [column('id', 'integer'), column('email', 'string')];
  const oracle: ChallengeFinalStateOracle = {
    tables: [
      {
        name: 'customers',
        columns,
        rows: [
          [integer('1'), text('a@x.com')],
          [integer('2'), text('b@x.com')],
        ],
      },
    ],
    invariants: [
      {
        id: 'keep-lowest-id',
        kind: 'group-min',
        table: 'customers',
        groupBy: ['email'],
        column: 'id',
        description: 'Keep the lowest id per exact email value.',
      },
    ],
  };

  function state(
    rows: readonly (readonly TypedValue[])[],
    name = 'customers',
  ): {
    readonly name: string;
    readonly columns: readonly ResultColumn[];
    readonly rows: readonly (readonly TypedValue[])[];
  } {
    return { name, columns, rows };
  }

  it('passes exact survivors and unrelated rows', () => {
    const result = evaluateFinalState(oracle, [state(oracle.tables[0].rows)]);
    expect(result.pass).toBe(true);
    expect(result.invariants).toHaveLength(1);
    expect(result.invariants[0].pass).toBe(true);
  });

  it('identifies a violated retention invariant', () => {
    const result = evaluateFinalState(oracle, [
      state([
        [integer('3'), text('a@x.com')],
        [integer('2'), text('b@x.com')],
      ]),
    ]);
    expect(result.pass).toBe(false);
    expect(result.problem).toBe(ChallengeGradeProblem.invariant);
    expect(result.invariants[0].id).toBe('keep-lowest-id');
    expect(result.invariants[0].pass).toBe(false);
  });

  it('rejects missing, extra and unrelated rows', () => {
    expect(evaluateFinalState(oracle, [state([[integer('1'), text('a@x.com')]])]).pass).toBe(false);
    expect(
      evaluateFinalState(oracle, [
        state([
          [integer('1'), text('a@x.com')],
          [integer('2'), text('b@x.com')],
          [integer('99'), text('solo@x.com')],
        ]),
      ]).pass,
    ).toBe(false);
  });

  it('rejects undeclared and duplicate observed tables', () => {
    const extra = evaluateFinalState(oracle, [
      state(oracle.tables[0].rows),
      state([[integer('9'), text('z@x.com')]], 'extra'),
    ]);
    expect(extra.pass).toBe(false);
    const duplicate = evaluateFinalState(oracle, [
      state(oracle.tables[0].rows),
      state(oracle.tables[0].rows),
    ]);
    expect(duplicate.pass).toBe(false);
  });

  it('never panics or passes on malformed observed rows', () => {
    for (const rows of [
      [[]],
      [[integer('1')]],
      [[text('a@x.com')]],
      [[integer('1'), text('a@x.com'), text('extra')]],
    ]) {
      const result = evaluateFinalState(oracle, [state(rows)]);
      expect(result.pass).toBe(false);
      expect(result.problem).toBe(ChallengeCompareProblem.rowShape);
      expect(result.tables[0].pass).toBe(false);
      expect(result.invariants[0].pass).toBe(false);
      expect(result.invariants[0].problem).toBe(
        ChallengeCompareProblem.rowShape,
      );
    }

    const malformedOracle: ChallengeFinalStateOracle = {
      ...oracle,
      tables: [{ ...oracle.tables[0], rows: [[integer('1')]] }],
    };
    const result = evaluateFinalState(malformedOracle, [
      state(oracle.tables[0].rows),
    ]);
    expect(result.pass).toBe(false);
    expect(result.problem).toBe(ChallengeCompareProblem.rowShape);
  });

  it('fails a non-idempotent two-run answer and rejects missing once-state', () => {
    const part: ChallengeSqlPart = {
      cases: [
        {
          fixture: 'customers',
          oracle: { kind: 'final-state', ...oracle },
        },
      ],
    };
    const correct = gradeSqlPart(part, 'DELETE FROM customers WHERE 0', {
      customers: { tables: [state(oracle.tables[0].rows)], runs: 1 },
    });
    expect(correct.cases[0].outcome).toBe('pass');

    const idempotent = gradeSqlPart(part, 'DELETE FROM customers WHERE 0', {
      customers: {
        tables: [state(oracle.tables[0].rows)],
        onceTables: [state(oracle.tables[0].rows)],
        runs: 2,
      },
    });
    expect(idempotent.cases[0].outcome).toBe('pass');

    const changed = gradeSqlPart(part, 'DELETE FROM customers WHERE 0', {
      customers: {
        tables: [state(oracle.tables[0].rows)],
        onceTables: [
          state([
            [integer('1'), text('a@x.com')],
            [integer('2'), text('b@x.com')],
            [integer('99'), text('solo@x.com')],
          ]),
        ],
        runs: 2,
      },
    });
    expect(changed.cases[0].outcome).toBe('fail');
    expect(changed.cases[0].problem).toBe(ChallengeGradeProblem.idempotency);

    const missingOnce = gradeSqlPart(part, 'DELETE FROM customers WHERE 0', {
      customers: { tables: [state(oracle.tables[0].rows)], runs: 2 },
    });
    expect(missingOnce.cases[0].outcome).toBe('unknown');
    expect(missingOnce.cases[0].problem).toBe(
      ChallengeGradeProblem.observationMissing,
    );
  });

  it('maps a malformed final-state observation to a failure, not a panic', () => {
    const part: ChallengeSqlPart = {
      cases: [
        {
          fixture: 'customers',
          oracle: { kind: 'final-state', ...oracle },
        },
      ],
    };
    const result = gradeSqlPart(part, 'DELETE FROM customers WHERE 0', {
      customers: {
        tables: [state([[integer('1')]])],
        runs: 1,
      },
    });
    expect(result.cases[0].outcome).toBe('fail');
    expect(result.cases[0].problem).toBe(ChallengeCompareProblem.rowShape);
    expect(result.executionStatus).toBe('completed');
  });
});

describe('structured grading', () => {
  const retry = manifestOf(RETRY);
  const part = requireStructuredPart(findPart(retry, 'evidence-pairs'));
  const field = part.fields[0];

  it('uses exact set equality, independent of selection order', () => {
    const correct = evaluateStructured(part, {
      selections: {
        [field.id]: ['r4-a6-a7-trace', 'r2-a2-a3-trace'],
      },
    });
    expect(correct.outcome).toBe('pass');
    expect(correct.fields[0].outcome).toBe('pass');

    const wrong = evaluateStructured(part, {
      selections: {
        [field.id]: ['r2-a2-a3-trace', 'r3-a4-a5-trace'],
      },
    });
    expect(wrong.outcome).toBe('fail');
    expect(wrong.fields[0].problem).toBe(
      ChallengeGradeProblem.selectionMismatch,
    );
    expect(wrong.fields[0].fieldId).toBe(field.id);
  });

  it('refuses unknown fields, unknown options, duplicates and cardinality', () => {
    const unknownField = evaluateStructured(part, {
      selections: {
        [field.id]: ['r2-a2-a3-trace', 'r4-a6-a7-trace'],
        'free-text': ['anything'],
      },
    });
    expect(unknownField.outcome).toBe('unknown');
    expect(unknownField.problem).toBe(ChallengeGradeProblem.unknownField);

    const unknownOption = evaluateStructured(part, {
      selections: { [field.id]: ['r2-a2-a3-trace', 'free-text'] },
    });
    expect(unknownOption.problem).toBe(ChallengeGradeProblem.unknownOption);

    const duplicate = evaluateStructured(part, {
      selections: { [field.id]: ['r2-a2-a3-trace', 'r2-a2-a3-trace'] },
    });
    expect(duplicate.problem).toBe(ChallengeGradeProblem.duplicateOption);

    const tooFew = evaluateStructured(part, {
      selections: { [field.id]: ['r2-a2-a3-trace'] },
    });
    expect(tooFew.problem).toBe(
      ChallengeGradeProblem.selectionCardinality,
    );

    const malformed = evaluateStructured(part, {
      selections: { [field.id]: 'r2-a2-a3-trace' as unknown as string[] },
    });
    expect(malformed.problem).toBe(ChallengeGradeProblem.invalidAnswer);
  });

  it('enforces single-select cardinality and optional fields', () => {
    const single: ChallengeStructuredPart = {
      fields: [
        {
          id: 'cause',
          label: 'Cause',
          cardinality: 'single',
          required: true,
          options: [
            { id: 'missing-idempotency', label: 'Missing idempotency' },
            { id: 'provider-double-send', label: 'Provider double send' },
          ],
        },
      ],
      expected: { selections: { cause: ['missing-idempotency'] } },
    };
    expect(
      evaluateStructured(single, {
        selections: { cause: ['missing-idempotency'] },
      }).outcome,
    ).toBe('pass');
    expect(
      evaluateStructured(single, {
        selections: { cause: ['missing-idempotency', 'provider-double-send'] },
      }).problem,
    ).toBe(ChallengeGradeProblem.singleCardinality);

    const optional: ChallengeStructuredPart = {
      fields: [
        {
          id: 'note',
          label: 'Note',
          cardinality: 'multi',
          required: false,
          minSelections: 0,
          maxSelections: 2,
          options: [{ id: 'a', label: 'A' }],
        },
      ],
      expected: { selections: {} },
    };
    expect(evaluateStructured(optional, { selections: {} }).outcome).toBe(
      'pass',
    );
  });
});

describe('Check-definition grading', () => {
  const manifest = manifestOf(DEDUPLICATE);
  const part = requireCheckPart(findPart(manifest, 'prevention-check'));
  const answer = {
    queryId: part.queryIds[0],
    expectation: part.expectation,
  };
  const golden = readChallengeGolden(DEDUPLICATE);
  const observations = goldenObservations(
    manifest,
    goldenAnswer(golden, 'check-duplicate-groups'),
  );

  function checkCase(
    result: ChallengeCheckDefinitionResult,
    fixture: string,
  ): {
    readonly outcome: string;
    readonly problem?: string;
    readonly observedOutcome?: string;
    readonly message?: string;
  } {
    const item = result.cases.find((entry) => entry.fixture === fixture);
    if (item === undefined) throw new Error(`check case "${fixture}" missing`);
    return item;
  }

  it('validates broken, repaired and mutated fixtures deterministically', () => {
    const result = evaluateCheckDefinition(part, answer, observations);
    expect(result.outcome).toBe('pass');
    expect(result.cases).toHaveLength(part.cases.length);
    expect(checkCase(result, 'nonsequential').observedOutcome).toBe('fail');
    expect(checkCase(result, 'repaired').observedOutcome).toBe('pass');
    expect(checkCase(result, 'repaired-mutated').observedOutcome).toBe('fail');
  });

  it('refuses wrong, unknown and unsupported expectations', () => {
    const wrong = evaluateCheckDefinition(
      part,
      { ...answer, expectation: integerExpectation('100') },
      observations,
    );
    expect(wrong.outcome).toBe('fail');
    expect(wrong.problem).toBe(ChallengeGradeProblem.expectationMismatch);

    const missing = evaluateCheckDefinition(
      part,
      {
        ...answer,
        expectation: { id: 'blank-check', scope: '', kind: '', severity: '' },
      },
      observations,
    );
    expect(missing.outcome).not.toBe('pass');
    expect(missing.problem).toBe(
      ChallengeGradeProblem.unsupportedExpectation,
    );

    const unknownQuery = evaluateCheckDefinition(
      part,
      { ...answer, queryId: 'queries/elsewhere' },
      observations,
    );
    expect(unknownQuery.problem).toBe(ChallengeGradeProblem.unknownQuery);

    const unsupported = evaluateCheckDefinition(
      part,
      {
        ...answer,
        expectation: {
          id: 'unique-email',
          scope: 'set',
          kind: 'unique',
          severity: 'critical',
          field: 'email',
        },
      },
      observations,
    );
    expect(unsupported.problem).toBe(
      ChallengeGradeProblem.unsupportedExpectation,
    );

    const unknownExpectationField = evaluateCheckDefinition(
      part,
      {
        ...answer,
        expectation: {
          ...part.expectation,
          extra: true,
        } as unknown as ChallengeValidator,
      },
      observations,
    );
    expect(unknownExpectationField.problem).toBe(
      ChallengeGradeProblem.unsupportedExpectation,
    );
  });

  it('treats execution errors with partial rows as unknown, never pass', () => {
    const failed: Record<string, ChallengeObservation> = {
      ...observations,
      repaired: {
        rows: {
          columns: [column('email', 'string')],
          rows: [[text('a@x.com')]],
        },
        errorCode: 'SQLITE_IOERR',
      },
    };
    const result = evaluateCheckDefinition(part, answer, failed);
    expect(result.outcome).toBe('unknown');
    expect(result.executionStatus).toBe('error');
    expect(result.problem).toBe(ChallengeGradeProblem.executionError);
    const repaired = checkCase(result, 'repaired');
    expect(repaired.outcome).toBe('unknown');
    expect(repaired.problem).toBe(ChallengeGradeProblem.executionError);
    expect(repaired.observedOutcome).toBeUndefined();
  });

  it('treats malformed rows and missing observations as unknown', () => {
    const malformed: Record<string, ChallengeObservation> = {
      ...observations,
      repaired: {
        rows: {
          columns: [column('email', 'string')],
          rows: [[text('a@x.com'), text('extra')]],
        },
      },
    };
    const result = evaluateCheckDefinition(part, answer, malformed);
    expect(result.outcome).toBe('unknown');
    expect(result.problem).toBe(ChallengeGradeProblem.observationMissing);

    const missing: Record<string, ChallengeObservation> = { ...observations };
    delete missing['repaired'];
    const missingResult = evaluateCheckDefinition(part, answer, missing);
    expect(missingResult.outcome).toBe('unknown');
    expect(missingResult.problem).toBe(
      ChallengeGradeProblem.observationMissing,
    );
  });

  it('reports a Check that always returns the same outcome', () => {
    const zero = {
      columns: [column('email', 'string')],
      rows: [] as readonly (readonly TypedValue[])[],
    };
    const allZero: Record<string, ChallengeObservation> = {};
    for (const item of part.cases) {
      allZero[item.fixture] = { rows: zero };
    }
    const result = evaluateCheckDefinition(part, answer, allZero);
    expect(result.outcome).toBe('fail');
    expect(result.problem).toBe(ChallengeGradeProblem.caseOutcome);
    expect(result.cases[0].fixture).toBe(part.cases[0].fixture);
  });
});

describe('attempt completion', () => {
  const manifest = manifestOf(RETRY);
  const sqlPart = findPart(manifest, 'requests');
  const structuredPart = findPart(manifest, 'evidence-pairs');

  function pass(part: ChallengePart): ChallengePartOutcome {
    return {
      partId: part.id,
      answerKind: part.answerKind,
      required: part.required,
      outcome: 'pass',
      executionStatus: 'completed',
    };
  }

  function fail(part: ChallengePart): ChallengePartOutcome {
    return {
      partId: part.id,
      answerKind: part.answerKind,
      required: part.required,
      outcome: 'fail',
      executionStatus: 'completed',
    };
  }

  it('completes only when every required part passes', () => {
    const complete = gradeAttempt(manifest, [
      pass(sqlPart),
      pass(structuredPart),
    ]);
    expect(complete.complete).toBe(true);
    expect(complete.blockingParts).toEqual([]);

    const incomplete = gradeAttempt(manifest, [
      pass(sqlPart),
      fail(structuredPart),
    ]);
    expect(incomplete.complete).toBe(false);
    expect(incomplete.blockingParts).toEqual(['evidence-pairs']);

    const optional = {
      ...manifest,
      parts: manifest.parts.map((part) =>
        part.id === 'evidence-pairs' ? { ...part, required: false } : part,
      ),
    };
    const optionalResult = gradeAttempt(optional, [
      pass(sqlPart),
      fail(structuredPart),
    ]);
    expect(optionalResult.complete).toBe(true);
  });

  it('rejects missing, duplicate, unknown and spoofed outcomes', () => {
    const expectInvalidAnswer = (run: () => unknown): void => {
      try {
        run();
      } catch (error) {
        expect(error).toBeInstanceOf(ChallengeContractError);
        expect((error as ChallengeContractError).code).toBe('invalid_answer');
        return;
      }
      throw new Error('expected GradeAttempt to refuse the outcomes');
    };
    expectInvalidAnswer(() => gradeAttempt(manifest, [pass(sqlPart)]));
    expectInvalidAnswer(() =>
      gradeAttempt(manifest, [
        pass(sqlPart),
        pass(structuredPart),
        pass(structuredPart),
      ]),
    );
    expectInvalidAnswer(() =>
      gradeAttempt(manifest, [
        pass(sqlPart),
        { ...pass(structuredPart), partId: 'missing' },
      ]),
    );
    expectInvalidAnswer(() =>
      gradeAttempt(manifest, [
        pass(sqlPart),
        { ...pass(structuredPart), answerKind: 'sql' },
      ]),
    );
    expectInvalidAnswer(() =>
      gradeAttempt(manifest, [
        pass(sqlPart),
        { ...pass(structuredPart), outcome: 'complete' },
      ]),
    );
  });
});

describe('Core golden parity', () => {
  it('grades the deduplication suite with the same cases and expected results', () => {
    const manifest = manifestOf(DEDUPLICATE);
    const part = requireSqlPart(findPart(manifest, 'delete-duplicates'));
    const golden = readChallengeGolden(DEDUPLICATE);
    for (const answer of golden.answers) {
      for (const fixture of answer.fixtures) {
        const pin = manifest.fixtureSuite.fixtures.find(
          (entry) => entry.id === fixture.fixture,
        );
        expect(pin?.sha256).toBe(fixture.fixtureSha256);
        if (answer.kind === 'sql') expect(fixture.runs).toBe(pin?.runs);
      }
    }

    for (const id of ['reference', 'alternative']) {
      const answer = goldenAnswer(golden, id);
      const result = gradeSqlPart(
        part,
        answer.sql ?? '',
        goldenObservations(manifest, answer),
      );
      expect(result.outcome, `${id}: ${result.message ?? ''}`).toBe('pass');
    }

    const earliest = goldenAnswer(golden, 'wrong-earliest-created-at');
    const earliestResult = gradeSqlPart(
      part,
      earliest.sql ?? '',
      goldenObservations(manifest, earliest),
    );
    expect(earliestResult.outcome).toBe('fail');
    const nonsequential = sqlCaseResult(earliestResult, 'nonsequential');
    expect(nonsequential.problem).toBe(ChallengeGradeProblem.invariant);
    expect(nonsequential.invariantId).toBe('keep-lowest-id');
    expect(nonsequential.message).toContain('keep-lowest-id');

    const expectedRows = finalStateOracle(part, 'nonsequential').tables[0].rows;
    const earliestRows =
      goldenObservations(manifest, earliest)['nonsequential']?.tables?.[0]
        ?.rows ?? [];
    expect(printRows(expectedRows)).toContain(
      '2|alice@example.com|2026-01-12T10:00:00Z',
    );
    expect(printRows(earliestRows)).toContain(
      '5|alice@example.com|2026-01-12T09:00:00Z',
    );
    expect(printRows(expectedRows)).toContain(
      '20|<null>|2026-01-12T10:00:00Z',
    );
    expect(printRows(earliestRows)).toContain(
      '21|<null>|2026-01-12T09:00:00Z',
    );

    const maxId = goldenAnswer(golden, 'wrong-max-id');
    expect(
      gradeSqlPart(part, maxId.sql ?? '', goldenObservations(manifest, maxId))
        .outcome,
    ).toBe('fail');

    const nocase = goldenAnswer(golden, 'wrong-nocase');
    const nocaseResult = gradeSqlPart(
      part,
      nocase.sql ?? '',
      goldenObservations(manifest, nocase),
    );
    expect(nocaseResult.outcome).toBe('fail');
    expect(sqlCaseResult(nocaseResult, 'null-text').outcome).toBe('fail');
    expect(
      printRows(
        goldenObservations(manifest, nocase)['null-text']?.tables?.[0]?.rows ??
          [],
      ),
    ).not.toContain('6|a@x.com|2026-01-12T10:00:00Z');

    const hardcoded = goldenAnswer(golden, 'wrong-hardcoded');
    const hardcodedResult = gradeSqlPart(
      part,
      hardcoded.sql ?? '',
      goldenObservations(manifest, hardcoded),
    );
    expect(hardcodedResult.outcome).toBe('fail');
    expect(
      (
        goldenObservations(manifest, hardcoded)['nonsequential']?.tables?.[0]
          ?.rows ?? []
      ).length,
    ).toBe(expectedRows.length);

    const check = requireCheckPart(findPart(manifest, 'prevention-check'));
    const checkResult = evaluateCheckDefinition(
      check,
      {
        queryId: check.queryIds[0],
        expectation: check.expectation,
      },
      goldenObservations(
        manifest,
        goldenAnswer(golden, 'check-duplicate-groups'),
      ),
    );
    expect(checkResult.outcome).toBe('pass');
  });

  it('grades the retry-evidence golden with the same rows and structure', () => {
    const manifest = manifestOf(RETRY);
    const sqlPart = requireSqlPart(findPart(manifest, 'requests'));
    const structuredPart = requireStructuredPart(
      findPart(manifest, 'evidence-pairs'),
    );
    const golden = readChallengeGolden(RETRY);
    for (const answer of golden.answers) {
      for (const fixture of answer.fixtures) {
        const pin = manifest.fixtureSuite.fixtures.find(
          (entry) => entry.id === fixture.fixture,
        );
        expect(pin?.sha256).toBe(fixture.fixtureSha256);
        if (answer.kind === 'sql') expect(fixture.runs).toBe(pin?.runs);
      }
    }

    const reference = goldenAnswer(golden, 'reference');
    const alternative = goldenAnswer(golden, 'alternative');
    const wrong = goldenAnswer(golden, 'wrong-same-row-count');
    const referenceResult = gradeSqlPart(
      sqlPart,
      reference.sql ?? '',
      goldenObservations(manifest, reference),
    );
    const alternativeResult = gradeSqlPart(
      sqlPart,
      alternative.sql ?? '',
      goldenObservations(manifest, alternative),
    );
    const wrongResult = gradeSqlPart(
      sqlPart,
      wrong.sql ?? '',
      goldenObservations(manifest, wrong),
    );
    expect(referenceResult.outcome).toBe('pass');
    expect(alternativeResult.outcome).toBe('pass');
    expect(wrongResult.outcome).toBe('fail');
    expect(sqlCaseResult(wrongResult, 'retry-evidence').problem).toBe(
      ChallengeCompareProblem.rowContent,
    );
    expect(
      goldenObservations(manifest, wrong)['retry-evidence']?.rows?.rows.length,
    ).toBe(
      goldenObservations(manifest, reference)['retry-evidence']?.rows?.rows
        .length,
    );

    const field = structuredPart.fields[0];
    expect(
      evaluateStructured(structuredPart, {
        selections: {
          [field.id]: ['r2-a2-a3-trace', 'r4-a6-a7-trace'],
        },
      }).outcome,
    ).toBe('pass');
    expect(
      evaluateStructured(structuredPart, {
        selections: {
          [field.id]: ['r2-a2-a3-trace', 'r3-a4-a5-trace'],
        },
      }).outcome,
    ).toBe('fail');
    expect(
      evaluateStructured(structuredPart, {
        selections: {
          [field.id]: ['r2-a2-a3-trace', 'r4-a6-a7-trace'],
          'free-text': ['anything'],
        },
      }).problem,
    ).toBe(ChallengeGradeProblem.unknownField);
  });
});
