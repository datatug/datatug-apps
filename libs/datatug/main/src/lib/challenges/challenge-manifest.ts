import type { ResultColumn, TypedValue } from '@sneat/datatug-semantic';
import type {
  ChallengeAllowedOperation,
  ChallengeAnswerKind,
  ChallengeBinding,
  ChallengeCheckCase,
  ChallengeCheckDefinitionAnswer,
  ChallengeCheckDefinitionPart,
  ChallengeDifficulty,
  ChallengeEngine,
  ChallengeFinalStateOracle,
  ChallengeFixture,
  ChallengeFixtureSuite,
  ChallengeHint,
  ChallengeInvariant,
  ChallengeManifest,
  ChallengeOracle,
  ChallengePart,
  ChallengeReferenceAnswer,
  ChallengeReferenceSolution,
  ChallengeResultOracle,
  ChallengeSqlCase,
  ChallengeSqlPart,
  ChallengeStructuredAnswer,
  ChallengeStructuredField,
  ChallengeStructuredOption,
  ChallengeStructuredPart,
  ChallengeTableExpectation,
  ChallengeTiming,
  ChallengeValidator,
  ChallengeVisibleColumn,
  ChallengeVisibleSchema,
  ChallengeVisibleTable,
} from './challenge-contract';
import {
  CHALLENGE_GRADING_VERSION,
  CHALLENGE_INVARIANT_GROUP_MIN,
  CHALLENGE_SCHEMA_VERSION,
} from './challenge-contract';
import { refuseChallenge } from './challenge-contract-error';
import { CHALLENGE_ENGINE, CHALLENGE_MANIFEST_LIMITS } from './challenge-limits';
import { parseChallengeTolerance } from './challenge-numeric';
import {
  assertNoDuplicateJsonKeys,
  decodeUtf8,
  exactKeys,
  hasOwn,
  isBoundedText,
  isKnownColumnType,
  isValidChallengeId,
  isValidFixtureHash,
  isValidQueryRef,
  isValidSqlName,
  normalizeJsonStrings,
  optionalArray,
  optionalBoolean,
  optionalInteger,
  optionalString,
  requiredArray,
  requiredInteger,
  requiredString,
  strictObject,
  trimCoreSpace,
  typedGroupKey,
  typedValueProblem,
  utf8Length,
  validateColumnShape,
  validateRows,
} from './challenge-strict-json';
import {
  deepEqual,
  sameExpectationSemantics,
  supportedCheckExpectation,
} from './challenge-validator';
import {
  canonicalManifestWireJson,
  recordCanonicalManifestJson,
} from './challenge-wire';

/**
 * Strict, bounded loader for an immutable published challenge revision. It
 * mirrors `datatug-core/pkg/challenge/manifest.go` and `bundle.go`:
 * unknown fields, duplicate JSON keys, unsupported versions/dialects/engines,
 * range violations and broken internal references are refused before any
 * fixture bytes are read or any worker starts.
 */

/** The exact manifest engine pin supported by this browser runtime. */
export const CHALLENGE_SUPPORTED_ENGINE: ChallengeEngine = Object.freeze({
  package: CHALLENGE_ENGINE.package,
  version: CHALLENGE_ENGINE.packageVersion,
  sqliteVersion: CHALLENGE_ENGINE.sqliteVersion,
});

/** Project-relative path of a published revision (Core `AssetPath`). */
export function challengeAssetPath(
  challengeId: string,
  revision: number,
): string {
  requireChallengeRevision(challengeId, revision);
  return `challenges/${challengeId}/${String(revision)}.json`;
}

/** Generic project-scoped guided route suffix (Core `GuidedRouteSuffix`). */
export function challengeGuidedRouteSuffix(
  challengeId: string,
  revision: number,
): string {
  requireChallengeRevision(challengeId, revision);
  return `challenge/${challengeId}/v/${String(revision)}`;
}

/** Project-relative fixture path (Core `FixtureAssetPath`). */
export function challengeFixtureAssetPath(
  challengeId: string,
  fixtureId: string,
): string {
  if (!isValidChallengeId(challengeId)) {
    refuseChallenge(
      'invalid_manifest',
      'challengeId',
      `must be a lowercase slug of at most ${String(CHALLENGE_MANIFEST_LIMITS.maxChallengeIdLength)} characters`,
    );
  }
  if (!isValidChallengeId(fixtureId)) {
    refuseChallenge('invalid_manifest', 'fixture', 'invalid fixture id');
  }
  return `challenges/${challengeId}/fixtures/${fixtureId}.db`;
}

function requireChallengeRevision(
  challengeId: string,
  revision: number,
): void {
  if (!isValidChallengeId(challengeId)) {
    refuseChallenge(
      'invalid_manifest',
      'challengeId',
      `must be a lowercase slug of at most ${String(CHALLENGE_MANIFEST_LIMITS.maxChallengeIdLength)} characters`,
    );
  }
  if (
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    revision > CHALLENGE_MANIFEST_LIMITS.maxRevision
  ) {
    refuseChallenge(
      'invalid_manifest',
      'revision',
      `must be between 1 and ${String(CHALLENGE_MANIFEST_LIMITS.maxRevision)}`,
    );
  }
}

/**
 * Strictly decodes and validates manifest bytes. This is the browser equivalent
 * of Core's `LoadManifest`; it does not read fixture bytes.
 */
export function loadChallengeManifest(bytes: Uint8Array): ChallengeManifest {
  if (!(bytes instanceof Uint8Array)) {
    return refuseChallenge(
      'invalid_manifest',
      'manifest',
      'must be a byte array',
    );
  }
  if (
    bytes.byteLength === 0 ||
    bytes.byteLength > CHALLENGE_MANIFEST_LIMITS.definitionBytes
  ) {
    return refuseChallenge(
      'invalid_manifest',
      'manifest',
      `must be between 1 and ${String(CHALLENGE_MANIFEST_LIMITS.definitionBytes)} bytes`,
    );
  }
  const text = decodeUtf8(bytes);
  assertNoDuplicateJsonKeys(text);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return refuseChallenge(
      'invalid_manifest',
      'manifest',
      `cannot decode: ${message}`,
    );
  }
  const root = strictObject(normalizeJsonStrings(parsed), 'manifest');
  if (!hasOwn(root, 'schemaVersion') || !hasOwn(root, 'gradingVersion')) {
    return refuseChallenge(
      'invalid_manifest',
      'manifest',
      'schemaVersion and gradingVersion are required',
    );
  }
  const schemaVersion = root['schemaVersion'];
  if (
    typeof schemaVersion !== 'number' ||
    !Number.isSafeInteger(schemaVersion)
  ) {
    return refuseChallenge(
      'invalid_manifest',
      'manifest.schemaVersion',
      'must be a safe integer',
    );
  }
  const gradingVersion = root['gradingVersion'];
  if (typeof gradingVersion !== 'string') {
    return refuseChallenge(
      'invalid_manifest',
      'manifest.gradingVersion',
      'must be a string',
    );
  }
  // Check the pinned versions before full strict decoding, so a future schema
  // with fields this client cannot know is reported as unsupported rather than
  // as a generic unknown-field failure (Core does the same).
  if (schemaVersion !== CHALLENGE_SCHEMA_VERSION) {
    refuseChallenge(
      'unsupported_schema',
      'schemaVersion',
      `supported version is ${String(CHALLENGE_SCHEMA_VERSION)}`,
    );
  }
  if (gradingVersion !== CHALLENGE_GRADING_VERSION) {
    refuseChallenge(
      'unsupported_grading_version',
      'gradingVersion',
      `supported semantics are "${CHALLENGE_GRADING_VERSION}"`,
    );
  }
  const manifest = decodeManifest(root);
  validateChallengeManifest(manifest);
  recordCanonicalManifestJson(manifest, canonicalManifestWireJson(root));
  return manifest;
}

function decodeManifest(root: Record<string, unknown>): ChallengeManifest {
  exactKeys(
    root,
    [
      'schemaVersion',
      'gradingVersion',
      'challengeId',
      'revision',
      'title',
      'objective',
      'difficulty',
      'dialect',
      'allowedOperation',
      'timing',
      'engine',
      'fixtureSuite',
      'visibleSchema',
      'parts',
      'hints',
      'referenceSolutions',
    ],
    'manifest',
  );
  return {
    schemaVersion: requiredInteger(root, 'schemaVersion', 'manifest'),
    gradingVersion: requiredString(root, 'gradingVersion', 'manifest'),
    challengeId: requiredString(root, 'challengeId', 'manifest'),
    revision: requiredInteger(root, 'revision', 'manifest'),
    title: requiredString(root, 'title', 'manifest'),
    objective: requiredString(root, 'objective', 'manifest'),
    difficulty: requiredString(
      root,
      'difficulty',
      'manifest',
    ) as ChallengeDifficulty,
    dialect: requiredString(root, 'dialect', 'manifest') as 'sqlite',
    allowedOperation: requiredString(
      root,
      'allowedOperation',
      'manifest',
    ) as ChallengeAllowedOperation,
    timing: requiredString(root, 'timing', 'manifest') as ChallengeTiming,
    engine: decodeEngine(root['engine'], 'manifest.engine'),
    fixtureSuite: decodeFixtureSuite(
      root['fixtureSuite'],
      'manifest.fixtureSuite',
    ),
    visibleSchema: decodeVisibleSchema(
      root['visibleSchema'],
      'manifest.visibleSchema',
    ),
    parts: requiredArray(
      root['parts'],
      'manifest.parts',
      CHALLENGE_MANIFEST_LIMITS.maxParts,
    ).map((value, index) =>
      decodePart(value, `manifest.parts[${String(index)}]`),
    ),
    hints: optionalArray(
      root,
      'hints',
      'manifest',
      CHALLENGE_MANIFEST_LIMITS.maxHints,
    ).map((value, index) => decodeHint(value, `manifest.hints[${String(index)}]`)),
    referenceSolutions: optionalArray(
      root,
      'referenceSolutions',
      'manifest',
      CHALLENGE_MANIFEST_LIMITS.maxReferenceSolutions,
    ).map((value, index) =>
      decodeReferenceSolution(
        value,
        `manifest.referenceSolutions[${String(index)}]`,
      ),
    ),
  };
}

function decodeEngine(value: unknown, path: string): ChallengeEngine {
  const obj = strictObject(value, path);
  exactKeys(obj, ['package', 'version', 'sqliteVersion'], path);
  return {
    package: requiredString(obj, 'package', path, { min: 1 }),
    version: requiredString(obj, 'version', path, { min: 1 }),
    sqliteVersion: requiredString(obj, 'sqliteVersion', path, { min: 1 }),
  };
}

function decodeFixtureSuite(
  value: unknown,
  path: string,
): ChallengeFixtureSuite {
  const obj = strictObject(value, path);
  exactKeys(obj, ['id', 'fixtures'], path);
  return {
    id: requiredString(obj, 'id', path),
    fixtures: requiredArray(
      obj['fixtures'],
      `${path}.fixtures`,
      CHALLENGE_MANIFEST_LIMITS.maxCases,
    ).map((item, index) =>
      decodeFixture(item, `${path}.fixtures[${String(index)}]`),
    ),
  };
}

function decodeFixture(value: unknown, path: string): ChallengeFixture {
  const obj = strictObject(value, path);
  exactKeys(obj, ['id', 'label', 'sha256', 'bytes', 'runs'], path);
  return {
    id: requiredString(obj, 'id', path),
    label: requiredString(obj, 'label', path),
    sha256: requiredString(obj, 'sha256', path),
    bytes: requiredInteger(obj, 'bytes', path),
    runs: requiredInteger(obj, 'runs', path),
  };
}

function decodeVisibleSchema(
  value: unknown,
  path: string,
): ChallengeVisibleSchema {
  const obj = strictObject(value, path);
  exactKeys(obj, ['tables'], path);
  return {
    tables: requiredArray(
      obj['tables'],
      `${path}.tables`,
      CHALLENGE_MANIFEST_LIMITS.maxTables,
    ).map((item, index) =>
      decodeVisibleTable(item, `${path}.tables[${String(index)}]`),
    ),
  };
}

function decodeVisibleTable(
  value: unknown,
  path: string,
): ChallengeVisibleTable {
  const obj = strictObject(value, path);
  exactKeys(obj, ['name', 'columns'], path);
  return {
    name: requiredString(obj, 'name', path),
    columns: requiredArray(
      obj['columns'],
      `${path}.columns`,
      CHALLENGE_MANIFEST_LIMITS.maxColumns,
    ).map((item, index) =>
      decodeVisibleColumn(item, `${path}.columns[${String(index)}]`),
    ),
  };
}

function decodeVisibleColumn(
  value: unknown,
  path: string,
): ChallengeVisibleColumn {
  const obj = strictObject(value, path);
  exactKeys(
    obj,
    ['name', 'type', 'primaryKey', 'notNull', 'collation'],
    path,
  );
  return {
    name: requiredString(obj, 'name', path),
    type: requiredString(obj, 'type', path),
    ...optionalBooleanField(obj, 'primaryKey', path),
    ...optionalBooleanField(obj, 'notNull', path),
    ...optionalStringField(obj, 'collation', path),
  };
}

function decodePart(value: unknown, path: string): ChallengePart {
  const obj = strictObject(value, path);
  exactKeys(
    obj,
    ['id', 'title', 'required', 'answerKind', 'sql', 'structured', 'checkDefinition'],
    path,
  );
  return {
    id: requiredString(obj, 'id', path),
    title: requiredString(obj, 'title', path),
    required: optionalBoolean(obj, 'required', path) ?? false,
    answerKind: requiredString(obj, 'answerKind', path) as ChallengeAnswerKind,
    ...(hasOwn(obj, 'sql')
      ? { sql: decodeSqlPart(obj['sql'], `${path}.sql`) }
      : {}),
    ...(hasOwn(obj, 'structured')
      ? {
          structured: decodeStructuredPart(
            obj['structured'],
            `${path}.structured`,
          ),
        }
      : {}),
    ...(hasOwn(obj, 'checkDefinition')
      ? {
          checkDefinition: decodeCheckDefinitionPart(
            obj['checkDefinition'],
            `${path}.checkDefinition`,
          ),
        }
      : {}),
  };
}

function decodeSqlPart(value: unknown, path: string): ChallengeSqlPart {
  const obj = strictObject(value, path);
  exactKeys(obj, ['cases'], path);
  return {
    cases: requiredArray(
      obj['cases'],
      `${path}.cases`,
      CHALLENGE_MANIFEST_LIMITS.maxCases,
    ).map((item, index) =>
      decodeSqlCase(item, `${path}.cases[${String(index)}]`),
    ),
  };
}

function decodeSqlCase(value: unknown, path: string): ChallengeSqlCase {
  const obj = strictObject(value, path);
  exactKeys(obj, ['fixture', 'oracle'], path);
  return {
    fixture: requiredString(obj, 'fixture', path),
    oracle: decodeOracle(obj['oracle'], `${path}.oracle`),
  };
}

function decodeOracle(value: unknown, path: string): ChallengeOracle {
  const obj = strictObject(value, path);
  const kind = requiredString(obj, 'kind', path);
  if (kind === 'result') {
    exactKeys(
      obj,
      [
        'kind',
        'columns',
        'rows',
        'ordering',
        'requireColumnNames',
        'numericTolerance',
      ],
      path,
    );
    return { kind: 'result', ...decodeResultOracle(obj, path) };
  }
  if (kind === 'final-state') {
    exactKeys(obj, ['kind', 'tables', 'invariants'], path);
    return { kind: 'final-state', ...decodeFinalStateOracle(obj, path) };
  }
  return refuseChallenge(
    'invalid_manifest',
    `${path}.kind`,
    'oracle kind must be "result" or "final-state"',
  );
}

function decodeResultOracle(
  obj: Record<string, unknown>,
  path: string,
): ChallengeResultOracle {
  return {
    columns: requiredArray(
      obj['columns'],
      `${path}.columns`,
      CHALLENGE_MANIFEST_LIMITS.maxColumns,
    ).map((value, index) =>
      decodeColumn(value, `${path}.columns[${String(index)}]`),
    ),
    rows: decodeRows(obj['rows'], `${path}.rows`),
    ordering: requiredString(obj, 'ordering', path) as ChallengeResultOracle['ordering'],
    ...(optionalBoolean(obj, 'requireColumnNames', path) !== undefined
      ? {
          requireColumnNames: optionalBoolean(
            obj,
            'requireColumnNames',
            path,
          ),
        }
      : {}),
    ...(optionalString(obj, 'numericTolerance', path) !== undefined
      ? { numericTolerance: optionalString(obj, 'numericTolerance', path) }
      : {}),
  };
}

function decodeFinalStateOracle(
  obj: Record<string, unknown>,
  path: string,
): ChallengeFinalStateOracle {
  return {
    tables: requiredArray(
      obj['tables'],
      `${path}.tables`,
      CHALLENGE_MANIFEST_LIMITS.maxTables,
    ).map((value, index) =>
      decodeTableExpectation(value, `${path}.tables[${String(index)}]`),
    ),
    invariants: optionalArray(
      obj,
      'invariants',
      path,
      CHALLENGE_MANIFEST_LIMITS.maxParts,
    ).map((value, index) =>
      decodeInvariant(value, `${path}.invariants[${String(index)}]`),
    ),
  };
}

function decodeTableExpectation(
  value: unknown,
  path: string,
): ChallengeTableExpectation {
  const obj = strictObject(value, path);
  exactKeys(obj, ['name', 'columns', 'rows'], path);
  return {
    name: requiredString(obj, 'name', path),
    columns: requiredArray(
      obj['columns'],
      `${path}.columns`,
      CHALLENGE_MANIFEST_LIMITS.maxColumns,
    ).map((item, index) =>
      decodeColumn(item, `${path}.columns[${String(index)}]`),
    ),
    rows: decodeRows(obj['rows'], `${path}.rows`),
  };
}

function decodeInvariant(value: unknown, path: string): ChallengeInvariant {
  const obj = strictObject(value, path);
  exactKeys(
    obj,
    ['id', 'kind', 'table', 'groupBy', 'column', 'description'],
    path,
  );
  return {
    id: requiredString(obj, 'id', path),
    kind: requiredString(
      obj,
      'kind',
      path,
    ) as typeof CHALLENGE_INVARIANT_GROUP_MIN,
    table: requiredString(obj, 'table', path),
    groupBy: requiredArray(
      obj['groupBy'],
      `${path}.groupBy`,
      CHALLENGE_MANIFEST_LIMITS.maxColumns,
    ).map((item, index) => {
      if (typeof item !== 'string') {
        return refuseChallenge(
          'invalid_manifest',
          `${path}.groupBy[${String(index)}]`,
          'must be a string',
        );
      }
      return item;
    }),
    column: requiredString(obj, 'column', path),
    description: requiredString(obj, 'description', path),
  };
}

function decodeStructuredPart(
  value: unknown,
  path: string,
): ChallengeStructuredPart {
  const obj = strictObject(value, path);
  exactKeys(obj, ['fields', 'expected'], path);
  return {
    fields: requiredArray(
      obj['fields'],
      `${path}.fields`,
      CHALLENGE_MANIFEST_LIMITS.maxStructuredFields,
    ).map((item, index) =>
      decodeStructuredField(item, `${path}.fields[${String(index)}]`),
    ),
    expected: hasOwn(obj, 'expected')
      ? decodeStructuredAnswer(obj['expected'], `${path}.expected`)
      : { selections: {} },
  };
}

function decodeStructuredField(
  value: unknown,
  path: string,
): ChallengeStructuredField {
  const obj = strictObject(value, path);
  exactKeys(
    obj,
    ['id', 'label', 'cardinality', 'required', 'minSelections', 'maxSelections', 'options'],
    path,
  );
  return {
    id: requiredString(obj, 'id', path),
    label: requiredString(obj, 'label', path),
    cardinality: requiredString(
      obj,
      'cardinality',
      path,
    ) as ChallengeStructuredField['cardinality'],
    required: optionalBoolean(obj, 'required', path) ?? false,
    minSelections: optionalInteger(obj, 'minSelections', path) ?? 0,
    maxSelections: optionalInteger(obj, 'maxSelections', path) ?? 0,
    options: requiredArray(
      obj['options'],
      `${path}.options`,
      CHALLENGE_MANIFEST_LIMITS.maxStructuredOptions,
    ).map((item, index) =>
      decodeStructuredOption(item, `${path}.options[${String(index)}]`),
    ),
  };
}

function decodeStructuredOption(
  value: unknown,
  path: string,
): ChallengeStructuredOption {
  const obj = strictObject(value, path);
  exactKeys(obj, ['id', 'label'], path);
  return {
    id: requiredString(obj, 'id', path),
    label: requiredString(obj, 'label', path),
  };
}

function decodeStructuredAnswer(
  value: unknown,
  path: string,
): ChallengeStructuredAnswer {
  const obj = strictObject(value, path);
  exactKeys(obj, ['selections'], path);
  if (!hasOwn(obj, 'selections')) return { selections: {} };
  const raw = strictObject(obj['selections'], `${path}.selections`);
  const keys = Object.keys(raw);
  if (keys.length > CHALLENGE_MANIFEST_LIMITS.maxStructuredFields) {
    refuseChallenge(
      'invalid_manifest',
      `${path}.selections`,
      `must contain at most ${String(CHALLENGE_MANIFEST_LIMITS.maxStructuredFields)} fields`,
    );
  }
  const selections: Record<string, readonly string[]> = Object.create(
    null,
  ) as Record<string, readonly string[]>;
  for (const key of keys) {
    const values = requiredArray(
      raw[key],
      `${path}.selections.${key}`,
      CHALLENGE_MANIFEST_LIMITS.maxStructuredOptions,
    ).map((item, index) => {
      if (typeof item !== 'string') {
        return refuseChallenge(
          'invalid_manifest',
          `${path}.selections.${key}[${String(index)}]`,
          'must be a string',
        );
      }
      return item;
    });
    selections[key] = values;
  }
  return { selections };
}

function decodeCheckDefinitionPart(
  value: unknown,
  path: string,
): ChallengeCheckDefinitionPart {
  const obj = strictObject(value, path);
  exactKeys(obj, ['queryIds', 'expectation', 'cases'], path);
  return {
    queryIds: requiredArray(
      obj['queryIds'],
      `${path}.queryIds`,
      CHALLENGE_MANIFEST_LIMITS.maxQueryIds,
    ).map((item, index) => {
      if (typeof item !== 'string') {
        return refuseChallenge(
          'invalid_manifest',
          `${path}.queryIds[${String(index)}]`,
          'must be a string',
        );
      }
      return item;
    }),
    expectation: decodeValidator(obj['expectation'], `${path}.expectation`),
    cases: requiredArray(
      obj['cases'],
      `${path}.cases`,
      CHALLENGE_MANIFEST_LIMITS.maxCases,
    ).map((item, index) =>
      decodeCheckCase(item, `${path}.cases[${String(index)}]`),
    ),
  };
}

function decodeCheckCase(value: unknown, path: string): ChallengeCheckCase {
  const obj = strictObject(value, path);
  exactKeys(obj, ['fixture', 'expectedOutcome'], path);
  return {
    fixture: requiredString(obj, 'fixture', path),
    expectedOutcome: requiredString(
      obj,
      'expectedOutcome',
      path,
    ) as ChallengeCheckCase['expectedOutcome'],
  };
}

function decodeCheckDefinitionAnswer(
  value: unknown,
  path: string,
): ChallengeCheckDefinitionAnswer {
  const obj = strictObject(value, path);
  exactKeys(obj, ['queryId', 'expectation'], path);
  return {
    queryId: requiredString(obj, 'queryId', path),
    expectation: decodeValidator(obj['expectation'], `${path}.expectation`),
  };
}

function decodeValidator(value: unknown, path: string): ChallengeValidator {
  const obj = strictObject(value, path);
  exactKeys(
    obj,
    [
      'id',
      'validatorId',
      'scope',
      'kind',
      'severity',
      'field',
      'otherField',
      'expected',
      'checkId',
      'bindings',
      'onUnavailable',
    ],
    path,
  );
  return {
    id: requiredString(obj, 'id', path),
    ...optionalStringField(obj, 'validatorId', path),
    scope: requiredString(obj, 'scope', path),
    kind: requiredString(obj, 'kind', path),
    severity: requiredString(obj, 'severity', path),
    ...optionalStringField(obj, 'field', path),
    ...optionalStringField(obj, 'otherField', path),
    ...(hasOwn(obj, 'expected')
      ? { expected: decodeTypedValue(obj['expected'], `${path}.expected`) }
      : {}),
    ...optionalStringField(obj, 'checkId', path),
    bindings: optionalArray(obj, 'bindings', path, 1024).map((item, index) =>
      decodeBinding(item, `${path}.bindings[${String(index)}]`),
    ),
    ...optionalStringField(obj, 'onUnavailable', path),
  };
}

function decodeBinding(value: unknown, path: string): ChallengeBinding {
  const obj = strictObject(value, path);
  exactKeys(obj, ['input', 'fromInput', 'part', 'fromColumn'], path);
  return {
    input: requiredString(obj, 'input', path),
    ...optionalStringField(obj, 'fromInput', path),
    ...optionalStringField(obj, 'part', path),
    ...optionalStringField(obj, 'fromColumn', path),
  };
}

function decodeReferenceSolution(
  value: unknown,
  path: string,
): ChallengeReferenceSolution {
  const obj = strictObject(value, path);
  exactKeys(obj, ['partId', 'answer'], path);
  return {
    partId: requiredString(obj, 'partId', path),
    answer: decodeReferenceAnswer(obj['answer'], `${path}.answer`),
  };
}

function decodeReferenceAnswer(
  value: unknown,
  path: string,
): ChallengeReferenceAnswer {
  const obj = strictObject(value, path);
  exactKeys(obj, ['sql', 'structured', 'checkDefinition'], path);
  return {
    ...optionalStringField(obj, 'sql', path),
    ...(hasOwn(obj, 'structured')
      ? {
          structured: decodeStructuredAnswer(
            obj['structured'],
            `${path}.structured`,
          ),
        }
      : {}),
    ...(hasOwn(obj, 'checkDefinition')
      ? {
          checkDefinition: decodeCheckDefinitionAnswer(
            obj['checkDefinition'],
            `${path}.checkDefinition`,
          ),
        }
      : {}),
  };
}

function decodeHint(value: unknown, path: string): ChallengeHint {
  const obj = strictObject(value, path);
  exactKeys(obj, ['id', 'text'], path);
  return {
    id: requiredString(obj, 'id', path),
    text: requiredString(obj, 'text', path),
  };
}

function decodeColumn(value: unknown, path: string): ResultColumn {
  const obj = strictObject(value, path);
  exactKeys(obj, ['name', 'type'], path);
  return {
    name: requiredString(obj, 'name', path, { min: 1 }),
    type: requiredString(obj, 'type', path, { min: 1 }),
  };
}

function decodeRows(
  value: unknown,
  path: string,
): readonly (readonly TypedValue[])[] {
  return requiredArray(
    value,
    path,
    CHALLENGE_MANIFEST_LIMITS.resultRows,
  ).map((row, rowIndex) =>
    requiredArray(
      row,
      `${path}[${String(rowIndex)}]`,
      CHALLENGE_MANIFEST_LIMITS.resultColumns,
    ).map((cell, columnIndex) =>
      decodeTypedValue(
        cell,
        `${path}[${String(rowIndex)}][${String(columnIndex)}]`,
      ),
    ),
  );
}

function decodeTypedValue(value: unknown, path: string): TypedValue {
  const obj = strictObject(value, path);
  exactKeys(obj, ['type', 'value'], path);
  const type = requiredString(obj, 'type', path, { min: 1 });
  if (!hasOwn(obj, 'value')) {
    return refuseChallenge(
      'invalid_manifest',
      `${path}.value`,
      'is required',
    );
  }
  const raw = obj['value'];
  let typed: TypedValue;
  switch (type) {
    case 'string':
      if (typeof raw !== 'string') {
        return refuseChallenge(
          'invalid_manifest',
          `${path}.value`,
          'must be a string',
        );
      }
      typed = { type: 'string', value: raw };
      break;
    case 'number':
      if (typeof raw !== 'number' || !Number.isFinite(raw)) {
        return refuseChallenge(
          'invalid_manifest',
          `${path}.value`,
          'must be a finite number',
        );
      }
      typed = { type: 'number', value: raw };
      break;
    case 'integer':
      if (typeof raw !== 'string') {
        return refuseChallenge(
          'invalid_manifest',
          `${path}.value`,
          'must be a string',
        );
      }
      typed = { type: 'integer', value: raw };
      break;
    case 'decimal':
      if (typeof raw !== 'string') {
        return refuseChallenge(
          'invalid_manifest',
          `${path}.value`,
          'must be a string',
        );
      }
      typed = { type: 'decimal', value: raw };
      break;
    case 'boolean':
      if (typeof raw !== 'boolean') {
        return refuseChallenge(
          'invalid_manifest',
          `${path}.value`,
          'must be a boolean',
        );
      }
      typed = { type: 'boolean', value: raw };
      break;
    case 'date':
      if (typeof raw !== 'string') {
        return refuseChallenge(
          'invalid_manifest',
          `${path}.value`,
          'must be a string',
        );
      }
      typed = { type: 'date', value: raw };
      break;
    case 'datetime':
      if (typeof raw !== 'string') {
        return refuseChallenge(
          'invalid_manifest',
          `${path}.value`,
          'must be a string',
        );
      }
      typed = { type: 'datetime', value: raw };
      break;
    case 'null':
      if (raw !== null) {
        return refuseChallenge(
          'invalid_manifest',
          `${path}.value`,
          'must be JSON null',
        );
      }
      typed = { type: 'null', value: null };
      break;
    default:
      return refuseChallenge(
        'invalid_manifest',
        `${path}.type`,
        `unknown TypedValue type "${type}"`,
      );
  }
  const problem = typedValueProblem(typed);
  if (problem !== undefined) {
    return refuseChallenge('invalid_manifest', path, problem);
  }
  return typed;
}

function optionalStringField(
  obj: Record<string, unknown>,
  key: string,
  path: string,
): Record<string, string> {
  const value = optionalString(obj, key, path);
  return value === undefined ? {} : { [key]: value };
}

function optionalBooleanField(
  obj: Record<string, unknown>,
  key: string,
  path: string,
): Record<string, boolean> {
  const value = optionalBoolean(obj, key, path);
  return value === undefined ? {} : { [key]: value };
}

/** Validates an already-decoded manifest; `loadChallengeManifest` calls it. */
export function validateChallengeManifest(manifest: ChallengeManifest): void {
  if (manifest.schemaVersion !== CHALLENGE_SCHEMA_VERSION) {
    refuseChallenge(
      'unsupported_schema',
      'schemaVersion',
      `supported version is ${String(CHALLENGE_SCHEMA_VERSION)}`,
    );
  }
  if (manifest.gradingVersion !== CHALLENGE_GRADING_VERSION) {
    refuseChallenge(
      'unsupported_grading_version',
      'gradingVersion',
      `supported semantics are "${CHALLENGE_GRADING_VERSION}"`,
    );
  }
  if (!isValidChallengeId(manifest.challengeId)) {
    refuseChallenge(
      'invalid_manifest',
      'challengeId',
      `must be a lowercase slug of at most ${String(CHALLENGE_MANIFEST_LIMITS.maxChallengeIdLength)} characters`,
    );
  }
  if (
    !Number.isSafeInteger(manifest.revision) ||
    manifest.revision < 1 ||
    manifest.revision > CHALLENGE_MANIFEST_LIMITS.maxRevision
  ) {
    refuseChallenge(
      'invalid_manifest',
      'revision',
      `must be between 1 and ${String(CHALLENGE_MANIFEST_LIMITS.maxRevision)}`,
    );
  }
  if (
    !isBoundedText(manifest.title, 1, 200) ||
    manifest.title !== trimCoreSpace(manifest.title)
  ) {
    refuseChallenge(
      'invalid_manifest',
      'title',
      'must be 1..200 characters without surrounding whitespace',
    );
  }
  if (!isBoundedText(manifest.objective, 1, 4000)) {
    refuseChallenge('invalid_manifest', 'objective', 'must be 1..4000 characters');
  }
  if (
    manifest.difficulty !== 'intro' &&
    manifest.difficulty !== 'intermediate' &&
    manifest.difficulty !== 'advanced'
  ) {
    refuseChallenge(
      'invalid_manifest',
      'difficulty',
      'must be intro, intermediate or advanced',
    );
  }
  if (manifest.dialect !== 'sqlite') {
    refuseChallenge(
      'unsupported_dialect',
      'dialect',
      'only sqlite is supported by the browser runtime',
    );
  }
  if (
    manifest.allowedOperation !== 'read' &&
    manifest.allowedOperation !== 'write'
  ) {
    refuseChallenge(
      'invalid_manifest',
      'allowedOperation',
      'must be read or write',
    );
  }
  if (
    manifest.timing !== 'off' &&
    manifest.timing !== 'optional' &&
    manifest.timing !== 'required'
  ) {
    refuseChallenge('invalid_manifest', 'timing', 'must be off, optional or required');
  }
  if (
    manifest.engine.package !== CHALLENGE_SUPPORTED_ENGINE.package ||
    manifest.engine.version !== CHALLENGE_SUPPORTED_ENGINE.version ||
    manifest.engine.sqliteVersion !== CHALLENGE_SUPPORTED_ENGINE.sqliteVersion
  ) {
    refuseChallenge(
      'unsupported_engine',
      'engine',
      'revision is pinned to an unsupported engine',
    );
  }
  validateFixtureSuite(manifest.fixtureSuite);
  validateVisibleSchema(manifest.visibleSchema);
  if (
    manifest.parts.length === 0 ||
    manifest.parts.length > CHALLENGE_MANIFEST_LIMITS.maxParts
  ) {
    refuseChallenge(
      'invalid_manifest',
      'parts',
      `must contain between 1 and ${String(CHALLENGE_MANIFEST_LIMITS.maxParts)} parts`,
    );
  }
  const fixtureIDs = new Set(
    manifest.fixtureSuite.fixtures.map((fixture) => fixture.id),
  );
  const partIDs = new Set<string>();
  let required = 0;
  for (const part of manifest.parts) {
    validateChallengePart(part, fixtureIDs);
    if (partIDs.has(part.id)) {
      refuseChallenge('invalid_manifest', 'parts', `duplicate part id "${part.id}"`);
    }
    partIDs.add(part.id);
    if (part.required) required += 1;
  }
  if (required === 0) {
    refuseChallenge('invalid_manifest', 'parts', 'at least one part must be required');
  }
  if (manifest.hints.length > CHALLENGE_MANIFEST_LIMITS.maxHints) {
    refuseChallenge(
      'invalid_manifest',
      'hints',
      `at most ${String(CHALLENGE_MANIFEST_LIMITS.maxHints)} hints are allowed`,
    );
  }
  const hintIDs = new Set<string>();
  for (const hint of manifest.hints) {
    if (
      !isValidChallengeId(hint.id) ||
      hintIDs.has(hint.id) ||
      !isBoundedText(hint.text, 1, 1000)
    ) {
      refuseChallenge(
        'invalid_manifest',
        'hints',
        'hints must have unique ids and 1..1000 characters',
      );
    }
    hintIDs.add(hint.id);
  }
  if (
    manifest.referenceSolutions.length >
    CHALLENGE_MANIFEST_LIMITS.maxReferenceSolutions
  ) {
    refuseChallenge(
      'invalid_manifest',
      'referenceSolutions',
      `at most ${String(CHALLENGE_MANIFEST_LIMITS.maxReferenceSolutions)} reference solutions are allowed`,
    );
  }
  const partsByID = new Map(manifest.parts.map((part) => [part.id, part]));
  const referenced = new Set<string>();
  for (const reference of manifest.referenceSolutions) {
    const part = partsByID.get(reference.partId);
    if (part === undefined || referenced.has(reference.partId)) {
      refuseChallenge(
        'invalid_manifest',
        'referenceSolutions',
        'reference must name one existing part exactly once',
      );
    }
    referenced.add(reference.partId);
    const problem = referenceAnswerProblem(part, reference.answer);
    if (problem !== undefined) {
      refuseChallenge(
        'invalid_manifest',
        `referenceSolutions.${reference.partId}`,
        problem,
      );
    }
  }
}

function validateFixtureSuite(suite: ChallengeFixtureSuite): void {
  if (!isValidChallengeId(suite.id)) {
    refuseChallenge('invalid_manifest', 'fixtureSuite.id', 'must be a lowercase slug');
  }
  if (
    suite.fixtures.length === 0 ||
    suite.fixtures.length > CHALLENGE_MANIFEST_LIMITS.maxCases
  ) {
    refuseChallenge(
      'invalid_manifest',
      'fixtureSuite.fixtures',
      `must contain between 1 and ${String(CHALLENGE_MANIFEST_LIMITS.maxCases)} fixtures`,
    );
  }
  const seen = new Set<string>();
  for (const fixture of suite.fixtures) {
    if (!isValidChallengeId(fixture.id) || seen.has(fixture.id)) {
      refuseChallenge(
        'invalid_manifest',
        'fixtureSuite.fixtures',
        'fixture ids must be valid and unique',
      );
    }
    seen.add(fixture.id);
    if (!isBoundedText(fixture.label, 1, 200)) {
      refuseChallenge(
        'invalid_manifest',
        'fixtureSuite.fixtures.label',
        'fixture labels must be 1..200 characters',
      );
    }
    if (!isValidFixtureHash(fixture.sha256)) {
      refuseChallenge(
        'invalid_manifest',
        'fixtureSuite.fixtures.sha256',
        'must be 64 lowercase hexadecimal characters',
      );
    }
    if (
      !Number.isSafeInteger(fixture.bytes) ||
      fixture.bytes < 1 ||
      fixture.bytes > CHALLENGE_MANIFEST_LIMITS.fixtureBytes
    ) {
      refuseChallenge(
        'invalid_manifest',
        'fixtureSuite.fixtures.bytes',
        `must be between 1 and ${String(CHALLENGE_MANIFEST_LIMITS.fixtureBytes)} bytes`,
      );
    }
    if (
      !Number.isSafeInteger(fixture.runs) ||
      fixture.runs < 1 ||
      fixture.runs > CHALLENGE_MANIFEST_LIMITS.maxFixtureRuns
    ) {
      refuseChallenge(
        'invalid_manifest',
        'fixtureSuite.fixtures.runs',
        `must be between 1 and ${String(CHALLENGE_MANIFEST_LIMITS.maxFixtureRuns)}`,
      );
    }
  }
}

function validateVisibleSchema(schema: ChallengeVisibleSchema): void {
  if (
    schema.tables.length === 0 ||
    schema.tables.length > CHALLENGE_MANIFEST_LIMITS.maxTables
  ) {
    refuseChallenge(
      'invalid_manifest',
      'visibleSchema.tables',
      `must contain between 1 and ${String(CHALLENGE_MANIFEST_LIMITS.maxTables)} tables`,
    );
  }
  const seenTables = new Set<string>();
  for (const table of schema.tables) {
    if (!isValidSqlName(table.name) || seenTables.has(table.name)) {
      refuseChallenge(
        'invalid_manifest',
        'visibleSchema.tables',
        'table names must be valid and unique',
      );
    }
    seenTables.add(table.name);
    if (
      table.columns.length === 0 ||
      table.columns.length > CHALLENGE_MANIFEST_LIMITS.maxColumns
    ) {
      refuseChallenge(
        'invalid_manifest',
        'visibleSchema.tables.columns',
        `tables require 1..${String(CHALLENGE_MANIFEST_LIMITS.maxColumns)} columns`,
      );
    }
    const seenColumns = new Set<string>();
    for (const column of table.columns) {
      if (
        !isValidSqlName(column.name) ||
        seenColumns.has(column.name) ||
        !isKnownColumnType(column.type) ||
        (column.collation !== undefined &&
          column.collation !== '' &&
          column.collation !== 'BINARY' &&
          column.collation !== 'NOCASE' &&
          column.collation !== 'RTRIM')
      ) {
        refuseChallenge(
          'invalid_manifest',
          'visibleSchema.tables.columns',
          'invalid column declaration',
        );
      }
      seenColumns.add(column.name);
    }
  }
}

/** Validates one part; `fixtureIDs` must be the suite's pinned fixture ids. */
export function validateChallengePart(
  part: ChallengePart,
  fixtureIDs?: ReadonlySet<string>,
): void {
  const knownFixtures =
    fixtureIDs ?? new Set(collectPartFixtureIDs(part));
  if (!isValidChallengeId(part.id) || !isBoundedText(part.title, 1, 200)) {
    refuseChallenge(
      'invalid_manifest',
      'parts',
      'parts require a valid id and a 1..200 character title',
    );
  }
  if (
    part.answerKind !== 'sql' &&
    part.answerKind !== 'structured' &&
    part.answerKind !== 'check-definition'
  ) {
    refuseChallenge(
      'invalid_manifest',
      `parts.${part.id}.answerKind`,
      'must be sql, structured or check-definition',
    );
  }
  const bodies = [part.sql, part.structured, part.checkDefinition].filter(
    (body) => body !== undefined,
  ).length;
  if (bodies !== 1) {
    refuseChallenge(
      'invalid_manifest',
      `parts.${part.id}`,
      'exactly one answer body is required',
    );
  }
  if (part.answerKind === 'sql') {
    if (part.sql === undefined || part.structured !== undefined || part.checkDefinition !== undefined) {
      refuseChallenge(
        'invalid_manifest',
        `parts.${part.id}`,
        'answerKind sql requires only the sql body',
      );
    }
    const problem = sqlPartProblem(part.sql, knownFixtures);
    if (problem !== undefined) {
      refuseChallenge('invalid_manifest', `parts.${part.id}.sql`, problem);
    }
    return;
  }
  if (part.answerKind === 'structured') {
    if (part.structured === undefined || part.sql !== undefined || part.checkDefinition !== undefined) {
      refuseChallenge(
        'invalid_manifest',
        `parts.${part.id}`,
        'answerKind structured requires only the structured body',
      );
    }
    const problem = structuredPartProblem(part.structured);
    if (problem !== undefined) {
      refuseChallenge(
        'invalid_manifest',
        `parts.${part.id}.structured`,
        problem,
      );
    }
    return;
  }
  if (part.checkDefinition === undefined || part.sql !== undefined || part.structured !== undefined) {
    refuseChallenge(
      'invalid_manifest',
      `parts.${part.id}`,
      'answerKind check-definition requires only the checkDefinition body',
    );
  }
  const problem = checkDefinitionPartProblem(
    part.checkDefinition,
    knownFixtures,
  );
  if (problem !== undefined) {
    refuseChallenge(
      'invalid_manifest',
      `parts.${part.id}.checkDefinition`,
      problem,
    );
  }
}

function collectPartFixtureIDs(part: ChallengePart): readonly string[] {
  const ids: string[] = [];
  for (const sqlCase of part.sql?.cases ?? []) ids.push(sqlCase.fixture);
  for (const checkCase of part.checkDefinition?.cases ?? []) {
    ids.push(checkCase.fixture);
  }
  return ids;
}

function sqlPartProblem(
  part: ChallengeSqlPart,
  fixtureIDs: ReadonlySet<string>,
): string | undefined {
  if (
    part.cases.length === 0 ||
    part.cases.length > CHALLENGE_MANIFEST_LIMITS.maxCases
  ) {
    return `must contain between 1 and ${String(CHALLENGE_MANIFEST_LIMITS.maxCases)} cases`;
  }
  const seen = new Set<string>();
  for (const item of part.cases) {
    if (!fixtureIDs.has(item.fixture) || seen.has(item.fixture)) {
      return 'case fixtures must exist and appear once';
    }
    seen.add(item.fixture);
    const problem = oracleProblem(item.oracle);
    if (problem !== undefined) return problem;
  }
  return undefined;
}

export function oracleProblem(oracle: ChallengeOracle): string | undefined {
  if (oracle.kind === 'result') {
    const shape = validateColumnShape(oracle.columns);
    if (shape !== undefined) return `${shape.problem}: ${shape.message}`;
    const rows = validateRows(oracle.columns, oracle.rows);
    if (rows !== undefined) return `${rows.problem}: ${rows.message}`;
    if (oracle.ordering !== 'unordered' && oracle.ordering !== 'ordered') {
      return 'ordering must be "unordered" or "ordered"';
    }
    const tolerance = parseChallengeTolerance(oracle.numericTolerance ?? '');
    if (tolerance.error !== undefined) return tolerance.error;
    return undefined;
  }
  if (oracle.kind !== 'final-state') return 'unknown oracle kind';
  if (
    oracle.tables.length === 0 ||
    oracle.tables.length > CHALLENGE_MANIFEST_LIMITS.maxTables
  ) {
    return `final state requires between 1 and ${String(CHALLENGE_MANIFEST_LIMITS.maxTables)} tables`;
  }
  const tables = new Map<string, ChallengeTableExpectation>();
  for (const table of oracle.tables) {
    if (!isValidSqlName(table.name) || tables.has(table.name)) {
      return 'final-state table names must be valid and unique';
    }
    const problem = tableExpectationProblem(table);
    if (problem !== undefined) return `table "${table.name}": ${problem}`;
    tables.set(table.name, table);
  }
  if (
    (oracle.invariants?.length ?? 0) > CHALLENGE_MANIFEST_LIMITS.maxParts
  ) {
    return 'too many final-state invariants';
  }
  const seen = new Set<string>();
  for (const invariant of oracle.invariants ?? []) {
    const problem = invariantProblem(invariant, tables);
    if (problem !== undefined) return problem;
    if (seen.has(invariant.id)) return `duplicate invariant id "${invariant.id}"`;
    seen.add(invariant.id);
  }
  return undefined;
}

function tableExpectationProblem(
  table: ChallengeTableExpectation,
): string | undefined {
  if (!isValidSqlName(table.name)) return 'invalid table name';
  const shape = validateColumnShape(table.columns);
  if (shape !== undefined) return `${shape.problem}: ${shape.message}`;
  const rows = validateRows(table.columns, table.rows);
  if (rows !== undefined) return `${rows.problem}: ${rows.message}`;
  return undefined;
}

function invariantProblem(
  invariant: ChallengeInvariant,
  tables: ReadonlyMap<string, ChallengeTableExpectation>,
): string | undefined {
  if (!isValidChallengeId(invariant.id)) return 'invalid invariant id';
  if (invariant.kind !== CHALLENGE_INVARIANT_GROUP_MIN) {
    return `unsupported invariant kind "${String(invariant.kind)}"`;
  }
  if (!isBoundedText(invariant.description, 1, 500)) {
    return `invariant "${invariant.id}" requires a bounded description`;
  }
  const table = tables.get(invariant.table);
  if (table === undefined) {
    return `invariant "${invariant.id}" references missing table "${invariant.table}"`;
  }
  if (
    invariant.groupBy.length === 0 ||
    invariant.groupBy.length > CHALLENGE_MANIFEST_LIMITS.maxColumns
  ) {
    return `invariant "${invariant.id}" requires group columns`;
  }
  const columnIndex = new Map<string, number>();
  for (let index = 0; index < table.columns.length; index += 1) {
    columnIndex.set(table.columns[index].name, index);
  }
  const seen = new Set<string>();
  for (const name of invariant.groupBy) {
    if (!columnIndex.has(name) || seen.has(name)) {
      return `invariant "${invariant.id}" has an unknown or duplicate group column "${name}"`;
    }
    if (name === invariant.column) {
      return `invariant "${invariant.id}" cannot group by its retention column`;
    }
    seen.add(name);
  }
  const retentionIndex = columnIndex.get(invariant.column);
  if (retentionIndex === undefined) {
    return `invariant "${invariant.id}" has an unknown retention column "${invariant.column}"`;
  }
  const groups = new Map<string, number>();
  for (const row of table.rows) {
    const key = typedGroupKey(row, invariant.groupBy, columnIndex);
    if (key === undefined) {
      return `invariant "${invariant.id}" has a row narrower than its declared columns`;
    }
    const retention = row[retentionIndex];
    if (
      retention === undefined ||
      retention.type === 'null' ||
      (retention.type !== 'integer' &&
        retention.type !== 'decimal' &&
        retention.type !== 'number')
    ) {
      return `invariant "${invariant.id}" requires a numeric, non-null retention value in every expected row`;
    }
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  for (const count of groups.values()) {
    if (count !== 1) {
      return `invariant "${invariant.id}" expects exactly one surviving row per group`;
    }
  }
  return undefined;
}

function structuredPartProblem(
  part: ChallengeStructuredPart,
): string | undefined {
  if (
    part.fields.length === 0 ||
    part.fields.length > CHALLENGE_MANIFEST_LIMITS.maxStructuredFields
  ) {
    return `structured parts require 1..${String(CHALLENGE_MANIFEST_LIMITS.maxStructuredFields)} fields`;
  }
  const fields = new Map<string, ChallengeStructuredField>();
  for (const field of part.fields) {
    if (
      !isValidChallengeId(field.id) ||
      !isBoundedText(field.label, 1, 200) ||
      fields.has(field.id)
    ) {
      return 'structured fields require valid unique ids and 1..200 character labels';
    }
    fields.set(field.id, field);
    if (field.cardinality !== 'single' && field.cardinality !== 'multi') {
      return `field "${field.id}" cardinality must be single or multi`;
    }
    if (
      field.options.length === 0 ||
      field.options.length > CHALLENGE_MANIFEST_LIMITS.maxStructuredOptions
    ) {
      return `field "${field.id}" requires 1..${String(CHALLENGE_MANIFEST_LIMITS.maxStructuredOptions)} options`;
    }
    const options = new Set<string>();
    for (const option of field.options) {
      if (
        !isValidChallengeId(option.id) ||
        !isBoundedText(option.label, 1, 200) ||
        options.has(option.id)
      ) {
        return `field "${field.id}" options require valid unique ids and 1..200 character labels`;
      }
      options.add(option.id);
    }
    const min = field.minSelections ?? 0;
    const max = field.maxSelections ?? 0;
    if (field.cardinality === 'single') {
      if (min !== 0 || max !== 0) {
        return `single field "${field.id}" must not declare minSelections/maxSelections`;
      }
    } else if (min < 0 || max < 1 || min > max || max > field.options.length) {
      return `multi field "${field.id}" requires 0 <= minSelections <= maxSelections <= options`;
    }
  }
  for (const fieldID of Object.keys(part.expected.selections)) {
    const field = fields.get(fieldID);
    if (field === undefined) {
      return `expected answer names unknown field "${fieldID}"`;
    }
    const problem = structuredSelectionProblem(
      field,
      part.expected.selections[fieldID],
    );
    if (problem !== undefined) {
      return `expected answer field "${fieldID}": ${problem}`;
    }
  }
  for (const field of part.fields) {
    if (
      field.required &&
      (part.expected.selections[field.id]?.length ?? 0) === 0
    ) {
      return `required field "${field.id}" has no expected selection`;
    }
  }
  return undefined;
}

export function structuredSelectionProblem(
  field: ChallengeStructuredField,
  selections: readonly string[],
): string | undefined {
  const options = new Set(field.options.map((option) => option.id));
  const seen = new Set<string>();
  for (const selection of selections) {
    if (!options.has(selection)) return `unknown option "${selection}"`;
    if (seen.has(selection)) return `duplicate option "${selection}"`;
    seen.add(selection);
  }
  if (field.cardinality === 'single') {
    if (selections.length !== 1) {
      return 'single field requires exactly one option';
    }
    return undefined;
  }
  const min = field.minSelections ?? 0;
  const max = field.maxSelections ?? 0;
  if (selections.length < min || selections.length > max) {
    return `multi field requires ${String(min)}..${String(max)} options`;
  }
  return undefined;
}

function checkDefinitionPartProblem(
  part: ChallengeCheckDefinitionPart,
  fixtureIDs: ReadonlySet<string>,
): string | undefined {
  if (
    part.queryIds.length === 0 ||
    part.queryIds.length > CHALLENGE_MANIFEST_LIMITS.maxQueryIds
  ) {
    return `must contain 1..${String(CHALLENGE_MANIFEST_LIMITS.maxQueryIds)} saved-query references`;
  }
  const seenQueries = new Set<string>();
  for (const queryID of part.queryIds) {
    if (!isValidQueryRef(queryID) || seenQueries.has(queryID)) {
      return 'saved-query references must be valid and unique';
    }
    seenQueries.add(queryID);
  }
  const expectation = supportedCheckExpectation(part.expectation);
  if (!expectation.ok) return expectation.message;
  if (
    part.cases.length === 0 ||
    part.cases.length > CHALLENGE_MANIFEST_LIMITS.maxCases
  ) {
    return `must contain 1..${String(CHALLENGE_MANIFEST_LIMITS.maxCases)} cases`;
  }
  const seenFixtures = new Set<string>();
  for (const item of part.cases) {
    if (
      !isValidChallengeId(item.fixture) ||
      seenFixtures.has(item.fixture) ||
      !fixtureIDs.has(item.fixture)
    ) {
      return 'case fixtures must be valid, pinned and appear once';
    }
    seenFixtures.add(item.fixture);
    if (item.expectedOutcome !== 'pass' && item.expectedOutcome !== 'fail') {
      return 'expectedOutcome must be pass or fail';
    }
  }
  return undefined;
}

export function checkDefinitionAnswerProblem(
  part: ChallengeCheckDefinitionPart,
  answer: ChallengeCheckDefinitionAnswer,
): string | undefined {
  if (!part.queryIds.includes(answer.queryId)) {
    return 'query selection must be one of the declared saved queries';
  }
  const expectation = supportedCheckExpectation(answer.expectation);
  if (!expectation.ok) return expectation.message;
  if (!sameExpectationSemantics(part.expectation, answer.expectation)) {
    return 'expectation must equal the declared expected expectation';
  }
  return undefined;
}

function referenceAnswerProblem(
  part: ChallengePart,
  answer: ChallengeReferenceAnswer,
): string | undefined {
  let answers = 0;
  if (answer.sql !== undefined && answer.sql !== '') answers += 1;
  if (answer.structured !== undefined) answers += 1;
  if (answer.checkDefinition !== undefined) answers += 1;
  if (answers !== 1) return 'exactly one reference answer is required';
  if (part.answerKind === 'sql') {
    if (
      answer.sql === undefined ||
      answer.sql === '' ||
      answer.structured !== undefined ||
      answer.checkDefinition !== undefined
    ) {
      return 'reference answer must be SQL';
    }
    if (
      utf8Length(answer.sql) === 0 ||
      utf8Length(answer.sql) > CHALLENGE_MANIFEST_LIMITS.sqlBytes
    ) {
      return `reference SQL must be 1..${String(CHALLENGE_MANIFEST_LIMITS.sqlBytes)} bytes`;
    }
    return undefined;
  }
  if (part.answerKind === 'structured') {
    if (
      answer.structured === undefined ||
      answer.sql !== undefined ||
      answer.checkDefinition !== undefined
    ) {
      return 'reference answer must be structured';
    }
    if (
      part.structured === undefined ||
      !deepEqual(
        answer.structured.selections,
        part.structured.expected.selections,
      )
    ) {
      return 'reference structured answer must equal the declared expected selection';
    }
    return undefined;
  }
  if (
    answer.checkDefinition === undefined ||
    answer.sql !== undefined ||
    answer.structured !== undefined
  ) {
    return 'reference answer must be a Check definition';
  }
  if (part.checkDefinition === undefined) {
    return 'reference answer must be a Check definition';
  }
  return checkDefinitionAnswerProblem(part.checkDefinition, answer.checkDefinition);
}
