/**
 * The nine owner codecs of the training package inventory, mirrored from Core
 * `pkg/walkthrough/training_package_codecs.go`
 * (`3c9740899ab7d721ddb569c5173e3d9bba1be8e8`).
 *
 * Every parser runs only after the asset bytes have been verified against their
 * pin, so a codec never sees unverified or over-budget bytes. Native Check,
 * TypedValue, InputValue and query validation come from
 * `walkthrough-package-native.ts`; the challenge manifest is decoded and
 * validated by the accepted browser port of the execution owner's codec.
 */
import {
  loadChallengeManifest,
} from '../challenges/challenge-manifest';
import type { ChallengeManifest } from '../challenges/challenge-contract';
import { WalkthroughIssueCode } from './walkthrough-error';
import {
  jsonMember,
  parseWalkthroughJson,
  type WalkthroughJson,
} from './walkthrough-json';
import {
  EVIDENCE_KINDS,
  PACKAGE_LIMITS,
  PackageChecker,
  jsonPointerChild as pointerChild,
  jsonPointerIndex as pointerIndex,
  oneOfTraining,
  parseInputValue,
  parseTypedValue,
  suffixPointer,
  validFictionalTimestamp,
  type TrainingLogEntry,
  type TrainingPackageAsset,
  type TrainingParameter,
  type TrainingParameterDefault,
  type TrainingQueryMetadata,
  type TrainingRecordColumn,
  type TrainingRecords,
  type TrainingWatchRecommendation,
} from './walkthrough-package-contract';
import {
  parseRfc3339,
  runeCount,
  validNativeCheck,
  validParameterName,
  type NativeBinding,
  type NativeCheck,
  type NativeInput,
  type NativeInputValue,
  type NativeStep,
  type NativeTypedValue,
  type NativeValidator,
  type Rfc3339Instant,
} from './walkthrough-package-native';

/** Core `evidenceRecordsFields`. */
const EVIDENCE_RECORDS_FIELDS = new Set(['columns', 'rows']);
const RECORD_COLUMN_FIELDS = new Set(['name', 'type']);
const QUERY_METADATA_FIELDS = new Set([
  'id',
  'title',
  'type',
  'connectionId',
  'parameters',
]);
const TRAINING_PARAMETER_FIELDS = new Set([
  'id',
  'type',
  'title',
  'isRequired',
  'defaultValue',
]);
const EVIDENCE_LOG_FIELDS = new Set([
  'id',
  'at',
  'actorId',
  'kind',
  'message',
]);
const CHECK_DEFINITION_FIELDS = new Set([
  'id',
  'title',
  'description',
  'version',
  'inputs',
  'steps',
  'updatedAt',
  'updatedBy',
  'createdAt',
]);
const CHECK_INPUT_FIELDS = new Set(['name', 'type', 'cardinality', 'required']);
const CHECK_STEP_FIELDS = new Set([
  'id',
  'kind',
  'queryId',
  'checkId',
  'bindings',
  'validators',
  'onUnavailable',
]);
const CHECK_BINDING_FIELDS = new Set(['input', 'fromInput', 'part', 'fromColumn']);
const CHECK_VALIDATOR_FIELDS = new Set([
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
]);
const WATCH_RECOMMENDATION_FIELDS = new Set([
  'title',
  'checkId',
  'checkVersion',
  'inputs',
  'schedule',
  'trigger',
  'initialObservation',
  'mode',
  'notificationPolicy',
]);
const WATCH_SCHEDULE_FIELDS = new Set(['intervalSeconds']);
const WATCH_NOTIFICATION_FIELDS = new Set(['cooldownSeconds', 'recovery']);

/* Challenge manifest wire fields, mirroring `pkg/challenge/manifest.go`. */
const MANIFEST_ROOT_FIELDS = new Set([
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
]);
const MANIFEST_ENGINE_FIELDS = new Set([
  'package',
  'version',
  'sqliteVersion',
]);
const MANIFEST_FIXTURE_SUITE_FIELDS = new Set(['id', 'fixtures']);
const MANIFEST_FIXTURE_FIELDS = new Set([
  'id',
  'label',
  'sha256',
  'bytes',
  'runs',
]);
const MANIFEST_VISIBLE_SCHEMA_FIELDS = new Set(['tables']);
const MANIFEST_VISIBLE_TABLE_FIELDS = new Set(['name', 'columns']);
const MANIFEST_VISIBLE_COLUMN_FIELDS = new Set([
  'name',
  'type',
  'primaryKey',
  'notNull',
  'collation',
]);
const MANIFEST_PART_FIELDS = new Set([
  'id',
  'title',
  'required',
  'answerKind',
  'sql',
  'structured',
  'checkDefinition',
]);
const MANIFEST_SQL_PART_FIELDS = new Set(['cases']);
const MANIFEST_SQL_CASE_FIELDS = new Set(['fixture', 'oracle']);
const MANIFEST_RESULT_ORACLE_FIELDS = new Set([
  'kind',
  'columns',
  'rows',
  'ordering',
  'requireColumnNames',
  'numericTolerance',
]);
const MANIFEST_FINAL_STATE_FIELDS = new Set(['kind', 'tables', 'invariants']);
const MANIFEST_TABLE_FIELDS = new Set(['name', 'columns', 'rows']);
const MANIFEST_INVARIANT_FIELDS = new Set([
  'id',
  'kind',
  'table',
  'groupBy',
  'column',
  'description',
]);
const MANIFEST_RESULT_COLUMN_FIELDS = new Set(['name', 'type']);
const MANIFEST_STRUCTURED_FIELDS = new Set(['fields', 'expected']);
const MANIFEST_STRUCTURED_FIELD_FIELDS = new Set([
  'id',
  'label',
  'cardinality',
  'required',
  'minSelections',
  'maxSelections',
  'options',
]);
const MANIFEST_STRUCTURED_OPTION_FIELDS = new Set(['id', 'label']);
const MANIFEST_STRUCTURED_ANSWER_FIELDS = new Set(['selections']);
const MANIFEST_CHECK_DEFINITION_FIELDS = new Set([
  'queryIds',
  'expectation',
  'cases',
]);
const MANIFEST_CHECK_CASE_FIELDS = new Set(['fixture', 'expectedOutcome']);
const MANIFEST_HINT_FIELDS = new Set(['id', 'text']);
const MANIFEST_REFERENCE_SOLUTION_FIELDS = new Set(['partId', 'answer']);
const MANIFEST_REFERENCE_ANSWER_FIELDS = new Set([
  'sql',
  'structured',
  'checkDefinition',
]);
const MANIFEST_CHECK_DEFINITION_ANSWER_FIELDS = new Set([
  'queryId',
  'expectation',
]);

const EVIDENCE_RECORD_TYPES: ReadonlySet<string> = new Set([
  'string',
  'number',
  'integer',
  'decimal',
  'boolean',
  'date',
  'datetime',
  'null',
]);

/** Core `parseRFC3339`. */
export function parseFictionalRfc3339(text: string): Rfc3339Instant | undefined {
  return parseRfc3339(text);
}

const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** True when the bytes are one valid UTF-8 sequence, like `utf8.Valid`. */
export function utf8BytesValid(bytes: Uint8Array): boolean {
  try {
    UTF8.decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/** Decodes verified UTF-8 bytes without stripping a leading BOM. */
export function utf8Decode(bytes: Uint8Array): string {
  return UTF8.decode(bytes);
}

/** Core `childJSON`: one closed child object after UTF-8 validation. */
export function childJson(
  checker: PackageChecker,
  bytes: Uint8Array,
  path: string,
): WalkthroughJson | undefined {
  if (!utf8BytesValid(bytes)) {
    checker.report(
      WalkthroughIssueCode.invalidUtf8,
      path,
      'asset bytes must be valid UTF-8',
    );
    return undefined;
  }
  let root: WalkthroughJson;
  try {
    root = parseWalkthroughJson(utf8Decode(bytes));
  } catch (error) {
    if (error instanceof Error && 'issue' in error) {
      checker.adopt(
        (error as { issue: Parameters<PackageChecker['adopt']>[0] }).issue,
        path,
      );
      return undefined;
    }
    throw error;
  }
  if (root.kind !== 'object') {
    checker.report(
      WalkthroughIssueCode.notObject,
      path,
      'asset must be a JSON object',
    );
    return undefined;
  }
  return root;
}

/**
 * Core `parsePackageCodecs`: parses every verified child asset by its owner
 * codec, after byte verification and text/binary accounting.
 */
export function parsePackageCodecs(
  checker: PackageChecker,
  assets: readonly TrainingPackageAsset[],
  bytesByPath: ReadonlyMap<string, Uint8Array>,
  actors: ReadonlySet<string>,
): TrainingPackageAsset[] {
  const parsed: TrainingPackageAsset[] = [];
  assets.forEach((original, index) => {
    const path = pointerIndex('/assets', index);
    const data = bytesByPath.get(original.reference.path) ?? new Uint8Array();
    let asset: TrainingPackageAsset = original;
    switch (asset.kind) {
      case 'evidence-text': {
        if (!utf8BytesValid(data)) {
          checker.report(
            WalkthroughIssueCode.invalidUtf8,
            path,
            'evidence text must be valid UTF-8',
          );
          parsed.push(asset);
          return;
        }
        asset = { ...asset, text: utf8Decode(data) };
        break;
      }
      case 'evidence-records':
        asset = { ...asset, records: parseEvidenceRecords(checker, data, path) };
        break;
      case 'evidence-log':
        asset = { ...asset, log: parseEvidenceLog(checker, data, path, actors) };
        break;
      case 'query-metadata':
        asset = {
          ...asset,
          metadata: parseQueryMetadata(checker, data, path),
        };
        break;
      case 'query-body-sql': {
        if (!utf8BytesValid(data)) {
          checker.report(
            WalkthroughIssueCode.invalidUtf8,
            path,
            'SQL body must be valid UTF-8',
          );
          parsed.push(asset);
          return;
        }
        asset = { ...asset, text: utf8Decode(data) };
        break;
      }
      case 'check-definition': {
        const check = parseCheckDefinition(checker, data, path);
        if (check !== undefined) {
          asset = { ...asset, check };
          if (!validNativeCheck(check)) {
            checker.report(
              WalkthroughIssueCode.invalidValue,
              path,
              'native Check validation refused the definition',
            );
          }
        }
        break;
      }
      case 'challenge-manifest': {
        const manifestRoot = childJson(checker, data, path);
        if (manifestRoot === undefined) {
          parsed.push(asset);
          return;
        }
        validateChallengeManifestShape(checker, manifestRoot, path);
        if (checker.issues.length > 0) {
          parsed.push(asset);
          return;
        }
        const manifest = loadManifestOrUndefined(data);
        if (manifest === undefined) {
          checker.report(
            WalkthroughIssueCode.invalidValue,
            path,
            'native challenge validation refused the manifest',
          );
          parsed.push(asset);
          return;
        }
        asset = { ...asset, manifest };
        break;
      }
      case 'challenge-fixture':
        asset = { ...asset, binary: true };
        break;
      case 'watch-recommendation':
        asset = {
          ...asset,
          watch: parseWatchRecommendation(checker, data, path),
        };
        break;
      default:
        break;
    }
    parsed.push(asset);
  });
  return parsed;
}

function loadManifestOrUndefined(bytes: Uint8Array): ChallengeManifest | undefined {
  try {
    return loadChallengeManifest(bytes);
  } catch {
    return undefined;
  }
}

function parseEvidenceRecords(
  checker: PackageChecker,
  data: Uint8Array,
  path: string,
): TrainingRecords | undefined {
  const root = childJson(checker, data, path);
  if (root === undefined) return undefined;
  checker.rejectUnknown(root, path, EVIDENCE_RECORDS_FIELDS);
  const columns: TrainingRecordColumn[] = [];
  const names = new Set<string>();
  const typeOk: boolean[] = [];
  const values = checker.arrayField(root, path, 'columns', true, 1, 100);
  values.forEach((value, index) => {
    const columnPath = pointerIndex(pointerChild(path, 'columns'), index);
    if (!checker.requireObject(value, columnPath)) {
      typeOk.push(false);
      return;
    }
    checker.rejectUnknown(value, columnPath, RECORD_COLUMN_FIELDS);
    const name = checker.textValue(value, columnPath, 'name', true);
    if (name === '') {
      checker.report(
        WalkthroughIssueCode.invalidValue,
        pointerChild(columnPath, 'name'),
        'must be nonempty',
      );
    } else if (names.has(name)) {
      checker.report(
        WalkthroughIssueCode.duplicateId,
        pointerChild(columnPath, 'name'),
        `column name "${name}" is repeated`,
      );
    }
    names.add(name);
    const type = checker.textValue(value, columnPath, 'type', true);
    const known = EVIDENCE_RECORD_TYPES.has(type);
    if (!known) {
      checker.report(
        WalkthroughIssueCode.invalidValue,
        pointerChild(columnPath, 'type'),
        'must be a native scalar TypedValue discriminator',
      );
    }
    typeOk.push(known);
    columns.push({ name, type });
  });
  const rows: NativeTypedValue[][] = [];
  const rowValues = checker.arrayField(root, path, 'rows', true, 0, 1000);
  rowValues.forEach((row, rowIndex) => {
    const rowPath = pointerIndex(pointerChild(path, 'rows'), rowIndex);
    if (row.kind !== 'array') {
      checker.report(
        WalkthroughIssueCode.invalidType,
        rowPath,
        'must be an array',
      );
      return;
    }
    if (row.items.length !== columns.length) {
      checker.report(
        WalkthroughIssueCode.invalidValue,
        rowPath,
        'row must have exactly the declared column count',
      );
      return;
    }
    const cells: NativeTypedValue[] = [];
    row.items.forEach((cell, cellIndex) => {
      const cellPath = pointerIndex(rowPath, cellIndex);
      const before = checker.issues.length;
      const typed = parseTypedValue(checker, cell, cellPath);
      const column = columns[cellIndex];
      if (
        checker.issues.length === before &&
        typeOk[cellIndex] === true &&
        column !== undefined &&
        typed.type !== 'null' &&
        typed.type !== column.type
      ) {
        checker.report(
          WalkthroughIssueCode.invalidValue,
          cellPath,
          "value type must equal its column's declared type or be null",
        );
      }
      cells.push(typed);
    });
    rows.push(cells);
  });
  return { columns, rows };
}

function parseEvidenceLog(
  checker: PackageChecker,
  data: Uint8Array,
  path: string,
  actors: ReadonlySet<string>,
): TrainingLogEntry[] | undefined {
  if (!utf8BytesValid(data)) {
    checker.report(
      WalkthroughIssueCode.invalidUtf8,
      path,
      'evidence log must be valid UTF-8',
    );
    return undefined;
  }
  const entries: TrainingLogEntry[] = [];
  const ids = new Set<string>();
  const lines = utf8Decode(data).split('\n');
  lines.forEach((rawLine, lineIndex) => {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (line === '') return;
    const linePath = pointerIndex(path, lineIndex);
    let root: WalkthroughJson;
    try {
      root = parseWalkthroughJson(line);
    } catch (error) {
      if (error instanceof Error && 'issue' in error) {
        checker.adopt(
          (error as { issue: Parameters<PackageChecker['adopt']>[0] }).issue,
          linePath,
        );
        return;
      }
      throw error;
    }
    if (root.kind !== 'object') {
      checker.report(
        WalkthroughIssueCode.notObject,
        linePath,
        'log line must be a JSON object',
      );
      return;
    }
    checker.rejectUnknown(root, linePath, EVIDENCE_LOG_FIELDS);
    const entry: TrainingLogEntry = {
      id: checker.textValue(root, linePath, 'id', true),
      at: checker.textValue(root, linePath, 'at', true),
      actorId: checker.requiredId(root, linePath, 'actorId'),
      kind: checker.textValue(root, linePath, 'kind', true),
      message: checker.textValue(root, linePath, 'message', true),
    };
    if (entry.id === '') {
      checker.report(
        WalkthroughIssueCode.invalidValue,
        pointerChild(linePath, 'id'),
        'must be nonempty',
      );
    } else if (ids.has(entry.id)) {
      checker.report(
        WalkthroughIssueCode.duplicateId,
        pointerChild(linePath, 'id'),
        `log entry id "${entry.id}" is repeated`,
      );
    }
    ids.add(entry.id);
    if (!validFictionalTimestamp(entry.at)) {
      checker.report(
        WalkthroughIssueCode.invalidValue,
        pointerChild(linePath, 'at'),
        'at must be a fictional RFC3339 UTC timestamp',
      );
    }
    if (!actors.has(entry.actorId)) {
      checker.report(
        WalkthroughIssueCode.invalidReference,
        pointerChild(linePath, 'actorId'),
        'actorId must resolve a declared fictional actor',
      );
    }
    if (entry.kind === '') {
      checker.report(
        WalkthroughIssueCode.invalidValue,
        pointerChild(linePath, 'kind'),
        'must be nonempty',
      );
    }
    if (entry.message === '') {
      checker.report(
        WalkthroughIssueCode.invalidValue,
        pointerChild(linePath, 'message'),
        'must be nonempty',
      );
    }
    entries.push(entry);
  });
  return entries;
}

function parseQueryMetadata(
  checker: PackageChecker,
  data: Uint8Array,
  path: string,
): TrainingQueryMetadata | undefined {
  const root = childJson(checker, data, path);
  if (root === undefined) return undefined;
  checker.rejectUnknown(root, path, QUERY_METADATA_FIELDS);
  const metadataId = checker.textValue(root, path, 'id', true);
  const title = checker.textLimited(
    root,
    path,
    'title',
    PACKAGE_LIMITS.maxTitleChars,
    true,
  );
  const type = checker.textValue(root, path, 'type', true);
  const connectionId = checker.textValue(root, path, 'connectionId', true);
  if (metadataId === '') {
    checker.report(
      WalkthroughIssueCode.invalidValue,
      pointerChild(path, 'id'),
      'must be nonempty',
    );
  }
  if (type !== 'SQL') {
    checker.report(
      WalkthroughIssueCode.invalidValue,
      pointerChild(path, 'type'),
      'type must be "SQL"',
    );
  }
  if (connectionId === '') {
    checker.report(
      WalkthroughIssueCode.invalidValue,
      pointerChild(path, 'connectionId'),
      'must be nonempty',
    );
  }
  const parameters: TrainingParameter[] = [];
  const parameterIds = new Set<string>();
  checker
    .arrayField(root, path, 'parameters', true, 0, 0)
    .forEach((value, index) => {
      const parameterPath = pointerIndex(pointerChild(path, 'parameters'), index);
      const parameter = parseTrainingParameter(checker, value, parameterPath);
      if (parameter.id !== '') {
        if (parameterIds.has(parameter.id)) {
          checker.report(
            WalkthroughIssueCode.duplicateId,
            pointerChild(parameterPath, 'id'),
            `parameter id "${parameter.id}" is repeated`,
          );
        }
        parameterIds.add(parameter.id);
      }
      parameters.push(parameter);
    });
  return { id: metadataId, title, type, connectionId, parameters };
}

function parseTrainingParameter(
  checker: PackageChecker,
  value: WalkthroughJson,
  path: string,
): TrainingParameter {
  if (!checker.requireObject(value, path)) {
    return { id: '', type: '' };
  }
  // The allowlist is checked on the raw shape before native validation, so a
  // forbidden key refuses even when it is false, null or empty.
  checker.rejectUnknown(value, path, TRAINING_PARAMETER_FIELDS);
  const id = checker.textValue(value, path, 'id', true);
  const type = checker.textValue(value, path, 'type', true);
  if (id === '') {
    checker.report(
      WalkthroughIssueCode.invalidValue,
      pointerChild(path, 'id'),
      'must be nonempty',
    );
  }
  if (
    !oneOfTraining(type, ['string', 'integer', 'number', 'boolean'])
  ) {
    checker.report(
      WalkthroughIssueCode.invalidValue,
      pointerChild(path, 'type'),
      'type must be string, integer, number or boolean',
    );
  }
  const title = checker.optionalTextField(value, path, 'title');
  if (title !== undefined && runeCount(title) > PACKAGE_LIMITS.maxTitleChars) {
    checker.report(
      WalkthroughIssueCode.tooLong,
      pointerChild(path, 'title'),
      `must be at most ${PACKAGE_LIMITS.maxTitleChars} characters`,
    );
  }
  const isRequired = checker.optionalBoolField(value, path, 'isRequired');
  const defaultValue = parseParameterDefault(checker, value, path, type);
  return {
    id,
    type,
    ...(title === undefined ? {} : { title }),
    ...(isRequired === undefined ? {} : { isRequired }),
    ...(defaultValue === undefined ? {} : { defaultValue }),
  };
}

function parseParameterDefault(
  checker: PackageChecker,
  object: WalkthroughJson,
  path: string,
  parameterType: string,
): TrainingParameterDefault | undefined {
  const value = jsonMember(object, 'defaultValue');
  if (value === undefined) return undefined;
  const defaultPath = pointerChild(path, 'defaultValue');
  if (!oneOfTraining(parameterType, ['string', 'integer', 'number', 'boolean'])) {
    // The declared type was already refused; do not invent a second reading.
    return undefined;
  }
  switch (parameterType) {
    case 'string':
      if (value.kind !== 'string') {
        checker.report(
          WalkthroughIssueCode.invalidType,
          defaultPath,
          'must be a JSON string',
        );
        return undefined;
      }
      return { kind: parameterType, text: value.value, bool: false, number: '', float: 0 };
    case 'boolean':
      if (value.kind !== 'boolean') {
        checker.report(
          WalkthroughIssueCode.invalidType,
          defaultPath,
          'must be a JSON boolean',
        );
        return undefined;
      }
      return { kind: parameterType, text: '', bool: value.value, number: '', float: 0 };
    case 'integer': {
      if (value.kind !== 'number' || !/^(0|-?[1-9][0-9]*)$/u.test(value.lexeme)) {
        checker.report(
          WalkthroughIssueCode.invalidType,
          defaultPath,
          'must be an exact JSON integer',
        );
        return undefined;
      }
      const parsed = BigInt(value.lexeme);
      if (
        parsed < -9007199254740991n ||
        parsed > 9007199254740991n
      ) {
        checker.report(
          WalkthroughIssueCode.invalidValue,
          defaultPath,
          'integer default must be within the native safe range',
        );
        return undefined;
      }
      return {
        kind: parameterType,
        text: '',
        bool: false,
        number: value.lexeme,
        float: 0,
      };
    }
    default: {
      if (value.kind !== 'number') {
        checker.report(
          WalkthroughIssueCode.invalidType,
          defaultPath,
          'must be a JSON number',
        );
        return undefined;
      }
      const parsed = Number(value.lexeme);
      if (!Number.isFinite(parsed)) {
        checker.report(
          WalkthroughIssueCode.invalidValue,
          defaultPath,
          'number default must be a finite binary64',
        );
        return undefined;
      }
      return {
        kind: parameterType,
        text: '',
        bool: false,
        number: value.lexeme,
        float: parsed,
      };
    }
  }
}

function parseCheckDefinition(
  checker: PackageChecker,
  data: Uint8Array,
  path: string,
): NativeCheck | undefined {
  const root = childJson(checker, data, path);
  if (root === undefined) return undefined;
  checker.rejectUnknown(root, path, CHECK_DEFINITION_FIELDS);
  // Core's evaluation order is observable through `issues[0]`, so keep it.
  const id = checker.textValue(root, path, 'id', true);
  const title = checker.textValue(root, path, 'title', true);
  const updatedBy = checker.textValue(root, path, 'updatedBy', true);
  const description = checker.optionalTextField(root, path, 'description');
  const version = checker.canonicalInt64Field(root, path, 'version');
  const createdAt = checker.optionalTextField(root, path, 'createdAt');
  const updatedAt = requiredTimestamp(checker, root, path, 'updatedAt');
  const inputs = parseCheckInputs(checker, root, path);
  const steps = parseCheckSteps(checker, root, path);
  return {
    id,
    title,
    description: description ?? '',
    version: version.value,
    inputs,
    steps,
    updatedAt: updatedAt ?? {
      year: 0,
      month: 1,
      day: 1,
      hour: 0,
      minute: 0,
      second: 0,
      nanos: 0,
      offsetSeconds: 0,
    },
    updatedBy,
    createdAt: createdAt ?? '',
  };
}

function requiredTimestamp(
  checker: PackageChecker,
  object: WalkthroughJson,
  path: string,
  name: string,
): Rfc3339Instant | undefined {
  const read = checker.text(object, path, name, true);
  if (!read.ok) return undefined;
  const parsed = parseRfc3339(read.text);
  if (parsed === undefined) {
    checker.report(
      WalkthroughIssueCode.invalidValue,
      pointerChild(path, name),
      'must be an RFC3339 timestamp',
    );
    return undefined;
  }
  return parsed;
}

function parseCheckInputs(
  checker: PackageChecker,
  root: WalkthroughJson,
  path: string,
): NativeInput[] {
  const inputs: NativeInput[] = [];
  checker.arrayField(root, path, 'inputs', true, 0, 0).forEach((value, index) => {
    const inputPath = pointerIndex(pointerChild(path, 'inputs'), index);
    if (!checker.requireObject(value, inputPath)) return;
    checker.rejectUnknown(value, inputPath, CHECK_INPUT_FIELDS);
    const required = checker.optionalBoolField(value, inputPath, 'required');
    inputs.push({
      name: checker.textValue(value, inputPath, 'name', true),
      type: checker.textValue(value, inputPath, 'type', true),
      cardinality: checker.textValue(value, inputPath, 'cardinality', true),
      required: required === true,
    });
  });
  return inputs;
}

function parseCheckSteps(
  checker: PackageChecker,
  root: WalkthroughJson,
  path: string,
): NativeStep[] {
  const steps: NativeStep[] = [];
  checker.arrayField(root, path, 'steps', true, 0, 0).forEach((value, index) => {
    const stepPath = pointerIndex(pointerChild(path, 'steps'), index);
    if (!checker.requireObject(value, stepPath)) return;
    checker.rejectUnknown(value, stepPath, CHECK_STEP_FIELDS);
    steps.push({
      id: checker.textValue(value, stepPath, 'id', true),
      kind: checker.textValue(value, stepPath, 'kind', true),
      queryId: checker.optionalTextField(value, stepPath, 'queryId') ?? '',
      checkId: checker.optionalTextField(value, stepPath, 'checkId') ?? '',
      onUnavailable:
        checker.optionalTextField(value, stepPath, 'onUnavailable') ?? '',
      bindings: parseCheckBindings(checker, value, stepPath),
      validators: parseCheckValidators(checker, value, stepPath),
    });
  });
  return steps;
}

function parseCheckBindings(
  checker: PackageChecker,
  object: WalkthroughJson,
  path: string,
): NativeBinding[] {
  const values = checker.optionalArray(object, path, 'bindings');
  if (values === undefined) return [];
  const bindings: NativeBinding[] = [];
  values.forEach((value, index) => {
    const bindingPath = pointerIndex(pointerChild(path, 'bindings'), index);
    if (!checker.requireObject(value, bindingPath)) return;
    checker.rejectUnknown(value, bindingPath, CHECK_BINDING_FIELDS);
    bindings.push({
      input: checker.textValue(value, bindingPath, 'input', true),
      fromInput: checker.optionalTextField(value, bindingPath, 'fromInput') ?? '',
      part: checker.optionalTextField(value, bindingPath, 'part') ?? '',
      fromColumn:
        checker.optionalTextField(value, bindingPath, 'fromColumn') ?? '',
    });
  });
  return bindings;
}

function parseCheckValidators(
  checker: PackageChecker,
  object: WalkthroughJson,
  path: string,
): NativeValidator[] {
  const values = checker.optionalArray(object, path, 'validators');
  if (values === undefined) return [];
  const validators: NativeValidator[] = [];
  values.forEach((value, index) => {
    const validatorPath = pointerIndex(pointerChild(path, 'validators'), index);
    if (!checker.requireObject(value, validatorPath)) return;
    checker.rejectUnknown(value, validatorPath, CHECK_VALIDATOR_FIELDS);
    const expectedValue = jsonMember(value, 'expected');
    validators.push({
      id: checker.textValue(value, validatorPath, 'id', true),
      kind: checker.textValue(value, validatorPath, 'kind', false),
      validatorId:
        checker.optionalTextField(value, validatorPath, 'validatorId') ?? '',
      scope: checker.optionalTextField(value, validatorPath, 'scope') ?? '',
      severity:
        checker.optionalTextField(value, validatorPath, 'severity') ?? '',
      field: checker.optionalTextField(value, validatorPath, 'field') ?? '',
      otherField:
        checker.optionalTextField(value, validatorPath, 'otherField') ?? '',
      checkId:
        checker.optionalTextField(value, validatorPath, 'checkId') ?? '',
      onUnavailable:
        checker.optionalTextField(value, validatorPath, 'onUnavailable') ?? '',
      ...(expectedValue === undefined
        ? {}
        : { expected: parseTypedValue(checker, expectedValue, pointerChild(validatorPath, 'expected')) }),
      bindings: parseCheckBindings(checker, value, validatorPath),
    });
  });
  return validators;
}

function parseWatchRecommendation(
  checker: PackageChecker,
  data: Uint8Array,
  path: string,
): TrainingWatchRecommendation | undefined {
  const root = childJson(checker, data, path);
  if (root === undefined) return undefined;
  checker.rejectUnknown(root, path, WATCH_RECOMMENDATION_FIELDS);
  const watch = {
    title: checker.textLimited(
      root,
      path,
      'title',
      PACKAGE_LIMITS.maxTitleChars,
      true,
    ),
    checkId: checker.textValue(root, path, 'checkId', true),
    checkVersion: checker.textValue(root, path, 'checkVersion', true),
    trigger: checker.textValue(root, path, 'trigger', true),
    initialObservation: checker.textValue(root, path, 'initialObservation', true),
    mode: checker.textValue(root, path, 'mode', true),
  };
  if (watch.checkVersion === '') {
    checker.report(
      WalkthroughIssueCode.invalidValue,
      pointerChild(path, 'checkVersion'),
      'must be nonempty',
    );
  }
  if (
    !oneOfTraining(watch.trigger, ['becomes_true', 'becomes_false', 'changes'])
  ) {
    checker.report(
      WalkthroughIssueCode.invalidValue,
      pointerChild(path, 'trigger'),
      'trigger must be becomes_true, becomes_false or changes',
    );
  }
  if (!oneOfTraining(watch.initialObservation, ['notify', 'baseline'])) {
    checker.report(
      WalkthroughIssueCode.invalidValue,
      pointerChild(path, 'initialObservation'),
      'initialObservation must be notify or baseline',
    );
  }
  if (!oneOfTraining(watch.mode, ['one_shot', 'continuous'])) {
    checker.report(
      WalkthroughIssueCode.invalidValue,
      pointerChild(path, 'mode'),
      'mode must be one_shot or continuous',
    );
  }
  const inputs = parseWatchInputs(checker, root, path);
  const intervalSeconds = positiveIntegerField(
    checker,
    root,
    path,
    'schedule',
    'intervalSeconds',
  );
  const policy = parseNotificationPolicy(checker, root, path);
  return {
    ...watch,
    inputs,
    intervalSeconds,
    cooldownSeconds: policy.cooldownSeconds,
    recovery: policy.recovery,
  };
}

function positiveIntegerField(
  checker: PackageChecker,
  object: WalkthroughJson,
  path: string,
  subobject: string,
  name: string,
): string {
  const subPath = pointerChild(path, subobject);
  const value = jsonMember(object, subobject);
  if (value === undefined) {
    checker.report(
      WalkthroughIssueCode.missingField,
      subPath,
      'required field is missing',
    );
    return '';
  }
  if (!checker.requireObject(value, subPath)) return '';
  if (subobject === 'schedule') {
    checker.rejectUnknown(value, subPath, WATCH_SCHEDULE_FIELDS);
  }
  return checker.positiveInteger(value, subPath, name, true);
}

function parseNotificationPolicy(
  checker: PackageChecker,
  root: WalkthroughJson,
  path: string,
): { readonly cooldownSeconds: string; readonly recovery: boolean } {
  const policyPath = pointerChild(path, 'notificationPolicy');
  const value = jsonMember(root, 'notificationPolicy');
  if (value === undefined) {
    checker.report(
      WalkthroughIssueCode.missingField,
      policyPath,
      'required field is missing',
    );
    return { cooldownSeconds: '', recovery: false };
  }
  if (!checker.requireObject(value, policyPath)) {
    return { cooldownSeconds: '', recovery: false };
  }
  checker.rejectUnknown(value, policyPath, WATCH_NOTIFICATION_FIELDS);
  const cooldown = checker.nonNegativeInteger(value, policyPath, 'cooldownSeconds');
  const recovery = checker.requiredBool(value, policyPath, 'recovery');
  return {
    cooldownSeconds: cooldown.value,
    recovery: cooldown.ok && recovery.ok && recovery.value,
  };
}

function parseWatchInputs(
  checker: PackageChecker,
  root: WalkthroughJson,
  path: string,
): ReadonlyMap<string, NativeInputValue> {
  const inputsPath = pointerChild(path, 'inputs');
  const value = jsonMember(root, 'inputs');
  const inputs = new Map<string, NativeInputValue>();
  if (value === undefined) {
    checker.report(
      WalkthroughIssueCode.missingField,
      inputsPath,
      'required field is missing',
    );
    return inputs;
  }
  if (!checker.requireObject(value, inputsPath)) return inputs;
  if (value.kind !== 'object') return inputs;
  for (const member of value.members) {
    if (!validParameterNameForPackage(member.key)) {
      checker.report(
        WalkthroughIssueCode.invalidValue,
        pointerChild(inputsPath, member.key),
        'input name must be a valid native parameter name',
      );
      continue;
    }
    inputs.set(
      member.key,
      parseInputValue(
        checker,
        member.value,
        pointerChild(inputsPath, member.key),
      ),
    );
  }
  return inputs;
}

function validParameterNameForPackage(name: string): boolean {
  // Local import indirection keeps the native rule single-sourced.
  return validParameterName(name);
}

/* ------------------------------------------------------------------------- */
/* Challenge manifest exact-shape validation                                  */
/* ------------------------------------------------------------------------- */

function manifestStringField(
  checker: PackageChecker,
  object: WalkthroughJson,
  path: string,
  name: string,
): void {
  const value = jsonMember(object, name);
  if (value === undefined) return;
  if (value.kind !== 'string') {
    checker.report(
      WalkthroughIssueCode.invalidType,
      pointerChild(path, name),
      'must be a string',
    );
  }
}

function manifestBoolField(
  checker: PackageChecker,
  object: WalkthroughJson,
  path: string,
  name: string,
): void {
  const value = jsonMember(object, name);
  if (value === undefined) return;
  if (value.kind !== 'boolean') {
    checker.report(
      WalkthroughIssueCode.invalidType,
      pointerChild(path, name),
      'must be a boolean',
    );
  }
}

function manifestIntegerField(
  checker: PackageChecker,
  object: WalkthroughJson,
  path: string,
  name: string,
): void {
  const value = jsonMember(object, name);
  if (value === undefined) return;
  if (
    value.kind !== 'number' ||
    !/^(0|-?[1-9][0-9]*)$/u.test(value.lexeme)
  ) {
    checker.report(
      WalkthroughIssueCode.invalidValue,
      pointerChild(path, name),
      'must be a canonical JSON integer',
    );
  }
}

function manifestArray(
  checker: PackageChecker,
  object: WalkthroughJson,
  path: string,
  name: string,
): readonly WalkthroughJson[] | undefined {
  const value = jsonMember(object, name);
  if (value === undefined) return undefined;
  if (value.kind !== 'array') {
    checker.report(
      WalkthroughIssueCode.invalidType,
      pointerChild(path, name),
      'must be an array',
    );
    return undefined;
  }
  return value.items;
}

function manifestObjectField(
  checker: PackageChecker,
  object: WalkthroughJson,
  path: string,
  name: string,
): WalkthroughJson | undefined {
  const value = jsonMember(object, name);
  if (value === undefined) return undefined;
  if (value.kind !== 'object') {
    checker.report(
      WalkthroughIssueCode.invalidType,
      pointerChild(path, name),
      'must be a JSON object',
    );
    return undefined;
  }
  return value;
}

function validateChallengeManifestShape(
  checker: PackageChecker,
  root: WalkthroughJson,
  path: string,
): void {
  checker.rejectUnknown(root, path, MANIFEST_ROOT_FIELDS);
  for (const name of [
    'gradingVersion',
    'challengeId',
    'title',
    'objective',
    'difficulty',
    'dialect',
    'allowedOperation',
    'timing',
  ]) {
    manifestStringField(checker, root, path, name);
  }
  manifestIntegerField(checker, root, path, 'schemaVersion');
  manifestIntegerField(checker, root, path, 'revision');
  manifestEngine(checker, root, path);
  manifestFixtureSuite(checker, root, path);
  manifestVisibleSchema(checker, root, path);
  manifestParts(checker, root, path);
  manifestHints(checker, root, path);
  manifestReferenceSolutions(checker, root, path);
}

function manifestEngine(
  checker: PackageChecker,
  root: WalkthroughJson,
  path: string,
): void {
  const object = manifestObjectField(checker, root, path, 'engine');
  if (object === undefined) return;
  const enginePath = pointerChild(path, 'engine');
  checker.rejectUnknown(object, enginePath, MANIFEST_ENGINE_FIELDS);
  for (const name of ['package', 'version', 'sqliteVersion']) {
    manifestStringField(checker, object, enginePath, name);
  }
}

function manifestFixtureSuite(
  checker: PackageChecker,
  root: WalkthroughJson,
  path: string,
): void {
  const object = manifestObjectField(checker, root, path, 'fixtureSuite');
  if (object === undefined) return;
  const suitePath = pointerChild(path, 'fixtureSuite');
  checker.rejectUnknown(object, suitePath, MANIFEST_FIXTURE_SUITE_FIELDS);
  manifestStringField(checker, object, suitePath, 'id');
  const fixtures = manifestArray(checker, object, suitePath, 'fixtures');
  if (fixtures === undefined) return;
  fixtures.forEach((value, index) => {
    const fixturePath = pointerIndex(pointerChild(suitePath, 'fixtures'), index);
    if (!checker.requireObject(value, fixturePath)) return;
    checker.rejectUnknown(value, fixturePath, MANIFEST_FIXTURE_FIELDS);
    manifestStringField(checker, value, fixturePath, 'id');
    manifestStringField(checker, value, fixturePath, 'label');
    manifestStringField(checker, value, fixturePath, 'sha256');
    manifestIntegerField(checker, value, fixturePath, 'bytes');
    manifestIntegerField(checker, value, fixturePath, 'runs');
  });
}

function manifestVisibleSchema(
  checker: PackageChecker,
  root: WalkthroughJson,
  path: string,
): void {
  const object = manifestObjectField(checker, root, path, 'visibleSchema');
  if (object === undefined) return;
  const schemaPath = pointerChild(path, 'visibleSchema');
  checker.rejectUnknown(object, schemaPath, MANIFEST_VISIBLE_SCHEMA_FIELDS);
  const tables = manifestArray(checker, object, schemaPath, 'tables');
  if (tables === undefined) return;
  tables.forEach((table, tableIndex) => {
    const tablePath = pointerIndex(pointerChild(schemaPath, 'tables'), tableIndex);
    if (!checker.requireObject(table, tablePath)) return;
    checker.rejectUnknown(table, tablePath, MANIFEST_VISIBLE_TABLE_FIELDS);
    manifestStringField(checker, table, tablePath, 'name');
    const columns = manifestArray(checker, table, tablePath, 'columns');
    if (columns === undefined) return;
    columns.forEach((column, columnIndex) => {
      const columnPath = pointerIndex(pointerChild(tablePath, 'columns'), columnIndex);
      if (!checker.requireObject(column, columnPath)) return;
      checker.rejectUnknown(column, columnPath, MANIFEST_VISIBLE_COLUMN_FIELDS);
      manifestStringField(checker, column, columnPath, 'name');
      manifestStringField(checker, column, columnPath, 'type');
      manifestBoolField(checker, column, columnPath, 'primaryKey');
      manifestBoolField(checker, column, columnPath, 'notNull');
      manifestStringField(checker, column, columnPath, 'collation');
    });
  });
}

function manifestParts(
  checker: PackageChecker,
  root: WalkthroughJson,
  path: string,
): void {
  const parts = manifestArray(checker, root, path, 'parts');
  if (parts === undefined) return;
  parts.forEach((value, index) => {
    const partPath = pointerIndex(pointerChild(path, 'parts'), index);
    if (!checker.requireObject(value, partPath)) return;
    checker.rejectUnknown(value, partPath, MANIFEST_PART_FIELDS);
    manifestStringField(checker, value, partPath, 'id');
    manifestStringField(checker, value, partPath, 'title');
    manifestBoolField(checker, value, partPath, 'required');
    manifestStringField(checker, value, partPath, 'answerKind');
    const sqlPart = manifestObjectField(checker, value, partPath, 'sql');
    if (sqlPart !== undefined) {
      manifestSqlPart(checker, sqlPart, pointerChild(partPath, 'sql'));
    }
    const structured = manifestObjectField(checker, value, partPath, 'structured');
    if (structured !== undefined) {
      manifestStructuredPart(
        checker,
        structured,
        pointerChild(partPath, 'structured'),
      );
    }
    const checkDefinition = manifestObjectField(
      checker,
      value,
      partPath,
      'checkDefinition',
    );
    if (checkDefinition !== undefined) {
      manifestCheckDefinition(
        checker,
        checkDefinition,
        pointerChild(partPath, 'checkDefinition'),
      );
    }
  });
}

function manifestSqlPart(
  checker: PackageChecker,
  object: WalkthroughJson,
  path: string,
): void {
  checker.rejectUnknown(object, path, MANIFEST_SQL_PART_FIELDS);
  const cases = manifestArray(checker, object, path, 'cases');
  if (cases === undefined) return;
  cases.forEach((value, index) => {
    const casePath = pointerIndex(pointerChild(path, 'cases'), index);
    if (!checker.requireObject(value, casePath)) return;
    checker.rejectUnknown(value, casePath, MANIFEST_SQL_CASE_FIELDS);
    manifestStringField(checker, value, casePath, 'fixture');
    const oracle = manifestObjectField(checker, value, casePath, 'oracle');
    if (oracle !== undefined) {
      manifestOracle(checker, oracle, pointerChild(casePath, 'oracle'));
    }
  });
}

function manifestOracle(
  checker: PackageChecker,
  object: WalkthroughJson,
  path: string,
): void {
  const kindValue = jsonMember(object, 'kind');
  if (kindValue === undefined) {
    checker.report(
      WalkthroughIssueCode.missingField,
      pointerChild(path, 'kind'),
      'required field is missing',
    );
    return;
  }
  if (kindValue.kind !== 'string') {
    checker.report(
      WalkthroughIssueCode.invalidType,
      pointerChild(path, 'kind'),
      'must be a string',
    );
    return;
  }
  switch (kindValue.value) {
    case 'result':
      checker.rejectUnknown(object, path, MANIFEST_RESULT_ORACLE_FIELDS);
      manifestColumnsRows(checker, object, path);
      manifestStringField(checker, object, path, 'ordering');
      manifestBoolField(checker, object, path, 'requireColumnNames');
      manifestStringField(checker, object, path, 'numericTolerance');
      break;
    case 'final-state':
      checker.rejectUnknown(object, path, MANIFEST_FINAL_STATE_FIELDS);
      manifestFinalState(checker, object, path);
      break;
    default:
      checker.report(
        WalkthroughIssueCode.invalidValue,
        pointerChild(path, 'kind'),
        'oracle kind must be "result" or "final-state"',
      );
  }
}

function manifestColumnsRows(
  checker: PackageChecker,
  object: WalkthroughJson,
  path: string,
): void {
  const columns = manifestArray(checker, object, path, 'columns');
  if (columns !== undefined) {
    columns.forEach((value, index) => {
      const columnPath = pointerIndex(pointerChild(path, 'columns'), index);
      if (!checker.requireObject(value, columnPath)) return;
      checker.rejectUnknown(value, columnPath, MANIFEST_RESULT_COLUMN_FIELDS);
      manifestStringField(checker, value, columnPath, 'name');
      manifestStringField(checker, value, columnPath, 'type');
    });
  }
  const rows = manifestArray(checker, object, path, 'rows');
  if (rows === undefined) return;
  rows.forEach((row, rowIndex) => {
    const rowPath = pointerIndex(pointerChild(path, 'rows'), rowIndex);
    if (row.kind !== 'array') {
      checker.report(
        WalkthroughIssueCode.invalidType,
        rowPath,
        'must be an array',
      );
      return;
    }
    row.items.forEach((cell, cellIndex) => {
      parseTypedValue(checker, cell, pointerIndex(rowPath, cellIndex));
    });
  });
}

function manifestFinalState(
  checker: PackageChecker,
  object: WalkthroughJson,
  path: string,
): void {
  const tables = manifestArray(checker, object, path, 'tables');
  if (tables !== undefined) {
    tables.forEach((value, index) => {
      const tablePath = pointerIndex(pointerChild(path, 'tables'), index);
      if (!checker.requireObject(value, tablePath)) return;
      checker.rejectUnknown(value, tablePath, MANIFEST_TABLE_FIELDS);
      manifestStringField(checker, value, tablePath, 'name');
      manifestColumnsRows(checker, value, tablePath);
    });
  }
  const invariants = manifestArray(checker, object, path, 'invariants');
  if (invariants === undefined) return;
  invariants.forEach((value, index) => {
    const invariantPath = pointerIndex(pointerChild(path, 'invariants'), index);
    if (!checker.requireObject(value, invariantPath)) return;
    checker.rejectUnknown(value, invariantPath, MANIFEST_INVARIANT_FIELDS);
    for (const name of ['id', 'kind', 'table', 'column', 'description']) {
      manifestStringField(checker, value, invariantPath, name);
    }
    const groupBy = manifestArray(checker, value, invariantPath, 'groupBy');
    if (groupBy === undefined) return;
    groupBy.forEach((group, groupIndex) => {
      if (group.kind !== 'string') {
        checker.report(
          WalkthroughIssueCode.invalidType,
          pointerIndex(pointerChild(invariantPath, 'groupBy'), groupIndex),
          'must be a string',
        );
      }
    });
  });
}

function manifestStructuredPart(
  checker: PackageChecker,
  object: WalkthroughJson,
  path: string,
): void {
  checker.rejectUnknown(object, path, MANIFEST_STRUCTURED_FIELDS);
  const fields = manifestArray(checker, object, path, 'fields');
  if (fields !== undefined) {
    fields.forEach((value, index) => {
      const fieldPath = pointerIndex(pointerChild(path, 'fields'), index);
      if (!checker.requireObject(value, fieldPath)) return;
      checker.rejectUnknown(value, fieldPath, MANIFEST_STRUCTURED_FIELD_FIELDS);
      manifestStringField(checker, value, fieldPath, 'id');
      manifestStringField(checker, value, fieldPath, 'label');
      manifestStringField(checker, value, fieldPath, 'cardinality');
      manifestBoolField(checker, value, fieldPath, 'required');
      manifestIntegerField(checker, value, fieldPath, 'minSelections');
      manifestIntegerField(checker, value, fieldPath, 'maxSelections');
      const options = manifestArray(checker, value, fieldPath, 'options');
      if (options === undefined) return;
      options.forEach((option, optionIndex) => {
        const optionPath = pointerIndex(pointerChild(fieldPath, 'options'), optionIndex);
        if (!checker.requireObject(option, optionPath)) return;
        checker.rejectUnknown(option, optionPath, MANIFEST_STRUCTURED_OPTION_FIELDS);
        manifestStringField(checker, option, optionPath, 'id');
        manifestStringField(checker, option, optionPath, 'label');
      });
    });
  }
  const expected = manifestObjectField(checker, object, path, 'expected');
  if (expected !== undefined) {
    manifestStructuredAnswer(checker, expected, pointerChild(path, 'expected'));
  }
}

function manifestStructuredAnswer(
  checker: PackageChecker,
  object: WalkthroughJson,
  path: string,
): void {
  checker.rejectUnknown(object, path, MANIFEST_STRUCTURED_ANSWER_FIELDS);
  const selections = jsonMember(object, 'selections');
  if (selections === undefined) return;
  if (selections.kind !== 'object') {
    checker.report(
      WalkthroughIssueCode.invalidType,
      pointerChild(path, 'selections'),
      'must be a JSON object',
    );
    return;
  }
  for (const member of selections.members) {
    const selectionPath = pointerChild(pointerChild(path, 'selections'), member.key);
    if (member.value.kind !== 'array') {
      checker.report(
        WalkthroughIssueCode.invalidType,
        selectionPath,
        'must be an array of strings',
      );
      continue;
    }
    member.value.items.forEach((item, index) => {
      if (item.kind !== 'string') {
        checker.report(
          WalkthroughIssueCode.invalidType,
          pointerIndex(selectionPath, index),
          'must be a string',
        );
      }
    });
  }
}

function manifestCheckDefinition(
  checker: PackageChecker,
  object: WalkthroughJson,
  path: string,
): void {
  checker.rejectUnknown(object, path, MANIFEST_CHECK_DEFINITION_FIELDS);
  const queryIds = manifestArray(checker, object, path, 'queryIds');
  if (queryIds !== undefined) {
    queryIds.forEach((queryId, index) => {
      if (queryId.kind !== 'string') {
        checker.report(
          WalkthroughIssueCode.invalidType,
          pointerIndex(pointerChild(path, 'queryIds'), index),
          'must be a string',
        );
      }
    });
  }
  const expectation = manifestObjectField(checker, object, path, 'expectation');
  if (expectation !== undefined) {
    manifestValidator(checker, expectation, pointerChild(path, 'expectation'));
  }
  const cases = manifestArray(checker, object, path, 'cases');
  if (cases === undefined) return;
  cases.forEach((value, index) => {
    const casePath = pointerIndex(pointerChild(path, 'cases'), index);
    if (!checker.requireObject(value, casePath)) return;
    checker.rejectUnknown(value, casePath, MANIFEST_CHECK_CASE_FIELDS);
    manifestStringField(checker, value, casePath, 'fixture');
    manifestStringField(checker, value, casePath, 'expectedOutcome');
  });
}

function manifestHints(
  checker: PackageChecker,
  root: WalkthroughJson,
  path: string,
): void {
  const hints = manifestArray(checker, root, path, 'hints');
  if (hints === undefined) return;
  hints.forEach((value, index) => {
    const hintPath = pointerIndex(pointerChild(path, 'hints'), index);
    if (!checker.requireObject(value, hintPath)) return;
    checker.rejectUnknown(value, hintPath, MANIFEST_HINT_FIELDS);
    manifestStringField(checker, value, hintPath, 'id');
    manifestStringField(checker, value, hintPath, 'text');
  });
}

function manifestReferenceSolutions(
  checker: PackageChecker,
  root: WalkthroughJson,
  path: string,
): void {
  const solutions = manifestArray(checker, root, path, 'referenceSolutions');
  if (solutions === undefined) return;
  solutions.forEach((value, index) => {
    const solutionPath = pointerIndex(pointerChild(path, 'referenceSolutions'), index);
    if (!checker.requireObject(value, solutionPath)) return;
    checker.rejectUnknown(value, solutionPath, MANIFEST_REFERENCE_SOLUTION_FIELDS);
    manifestStringField(checker, value, solutionPath, 'partId');
    const answer = manifestObjectField(checker, value, solutionPath, 'answer');
    if (answer !== undefined) {
      manifestReferenceAnswer(checker, answer, pointerChild(solutionPath, 'answer'));
    }
  });
}

function manifestReferenceAnswer(
  checker: PackageChecker,
  object: WalkthroughJson,
  path: string,
): void {
  checker.rejectUnknown(object, path, MANIFEST_REFERENCE_ANSWER_FIELDS);
  manifestStringField(checker, object, path, 'sql');
  const structured = manifestObjectField(checker, object, path, 'structured');
  if (structured !== undefined) {
    manifestStructuredAnswer(
      checker,
      structured,
      pointerChild(path, 'structured'),
    );
  }
  const checkDefinition = manifestObjectField(
    checker,
    object,
    path,
    'checkDefinition',
  );
  if (checkDefinition !== undefined) {
    const checkPath = pointerChild(path, 'checkDefinition');
    checker.rejectUnknown(
      checkDefinition,
      checkPath,
      MANIFEST_CHECK_DEFINITION_ANSWER_FIELDS,
    );
    manifestStringField(checker, checkDefinition, checkPath, 'queryId');
    const expectation = manifestObjectField(
      checker,
      checkDefinition,
      checkPath,
      'expectation',
    );
    if (expectation !== undefined) {
      manifestValidator(checker, expectation, pointerChild(checkPath, 'expectation'));
    }
  }
}

function manifestValidator(
  checker: PackageChecker,
  value: WalkthroughJson,
  path: string,
): void {
  checker.rejectUnknown(value, path, CHECK_VALIDATOR_FIELDS);
  for (const name of [
    'id',
    'validatorId',
    'scope',
    'kind',
    'severity',
    'field',
    'otherField',
    'checkId',
    'onUnavailable',
  ]) {
    manifestStringField(checker, value, path, name);
  }
  const expected = jsonMember(value, 'expected');
  if (expected !== undefined) {
    parseTypedValue(checker, expected, pointerChild(path, 'expected'));
  }
  const bindings = manifestArray(checker, value, path, 'bindings');
  if (bindings === undefined) return;
  bindings.forEach((binding, index) => {
    const bindingPath = pointerIndex(pointerChild(path, 'bindings'), index);
    if (!checker.requireObject(binding, bindingPath)) return;
    checker.rejectUnknown(binding, bindingPath, CHECK_BINDING_FIELDS);
    for (const name of ['input', 'fromInput', 'part', 'fromColumn']) {
      manifestStringField(checker, binding, bindingPath, name);
    }
  });
}

/** Re-exported so the closure module keeps one manifest decoder. */
export {
  EVIDENCE_KINDS,
  pointerChild,
  pointerIndex,
  suffixPointer,
  jsonMember,
};
