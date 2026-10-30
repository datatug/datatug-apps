import type { ResultColumn, TypedValue } from '@sneat/datatug-semantic';
import { CHALLENGE_MANIFEST_LIMITS } from './challenge-limits';
import { refuseChallenge } from './challenge-contract-error';

/**
 * Strict JSON and typed-value primitives shared by the manifest loader and the
 * pure graders. They mirror the rules in
 * `datatug-core/pkg/apicontract` (`DecodeStrict`, `Recordset.Validate`,
 * `TypedValue.Validate`) without depending on the Core runtime.
 */

export const CANONICAL_INTEGER = /^(0|-?[1-9][0-9]*)$/u;
export const CANONICAL_DECIMAL = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/u;

export const ChallengeTypedProblem = Object.freeze({
  columnCount: 'column-count',
  columnName: 'column-name',
  columnType: 'column-type',
  rowShape: 'row-shape',
  rowValueType: 'row-value-type',
  invalidOptions: 'invalid-options',
} as const);

export interface ChallengeValidationIssue {
  readonly problem: string;
  readonly message: string;
}

const UTF8_ENCODER = new TextEncoder();
const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true });
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/u;
const DATETIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?Z$/u;

export function utf8Length(value: string): number {
  return UTF8_ENCODER.encode(value).byteLength;
}

export function decodeUtf8(bytes: Uint8Array): string {
  try {
    return UTF8_DECODER.decode(bytes);
  } catch {
    return refuseChallenge(
      'invalid_manifest',
      'manifest',
      'must be valid UTF-8',
    );
  }
}

interface JsonStringToken {
  readonly value: string;
  readonly end: number;
}

function readJsonString(text: string, start: number): JsonStringToken {
  let index = start + 1;
  let value = '';
  while (index < text.length) {
    const char = text[index];
    if (char === '"') return { value, end: index + 1 };
    if (char === '\\') {
      const escaped = text[index + 1];
      switch (escaped) {
        case '"':
          value += '"';
          index += 2;
          break;
        case '\\':
          value += '\\';
          index += 2;
          break;
        case '/':
          value += '/';
          index += 2;
          break;
        case 'b':
          value += '\b';
          index += 2;
          break;
        case 'f':
          value += '\f';
          index += 2;
          break;
        case 'n':
          value += '\n';
          index += 2;
          break;
        case 'r':
          value += '\r';
          index += 2;
          break;
        case 't':
          value += '\t';
          index += 2;
          break;
        case 'u': {
          const hex = text.slice(index + 2, index + 6);
          if (!/^[0-9a-fA-F]{4}$/u.test(hex)) {
            value += text.slice(index, index + 2);
            index += 2;
            break;
          }
          value += String.fromCharCode(Number.parseInt(hex, 16));
          index += 6;
          break;
        }
        default:
          value += text.slice(index, index + 2);
          index += 2;
          break;
      }
      continue;
    }
    value += char;
    index += 1;
  }
  return refuseChallenge(
    'invalid_manifest',
    'manifest',
    'unterminated JSON string',
  );
}

/**
 * Mirrors Go's `encoding/json` string decoding: a valid high+low surrogate
 * pair is one code point, while an unpaired surrogate became the replacement
 * scalar U+FFFD. Core decodes a manifest before hashing and validating it, so
 * both the loader and the canonical wire writer must see the same strings.
 */
export function normalizeGoSurrogates(value: string): string {
  if (!/[\uD800-\uDFFF]/u.test(value)) return value;
  let normalized = '';
  let changed = false;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        normalized += value[index] + value[index + 1];
        index += 1;
        continue;
      }
      normalized += '\ufffd';
      changed = true;
      continue;
    }
    if (code >= 0xdc00 && code <= 0xdfff) {
      normalized += '\ufffd';
      changed = true;
      continue;
    }
    normalized += value[index];
  }
  return changed ? normalized : value;
}

/**
 * Replaces lone surrogates in every decoded string and object key, exactly as
 * Core's decoder does. Normalizing keys before validation also means two keys
 * (or two column names) that Core collapses to the same U+FFFD string are
 * rejected as duplicates rather than accepted as distinct browser values.
 */
export function normalizeJsonStrings(value: unknown): unknown {
  if (typeof value === 'string') return normalizeGoSurrogates(value);
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      value[index] = normalizeJsonStrings(value[index]);
    }
    return value;
  }
  if (typeof value === 'object' && value !== null) {
    const source = value as Record<string, unknown>;
    const normalized: Record<string, unknown> = Object.create(
      null,
    ) as Record<string, unknown>;
    for (const key of Object.keys(source)) {
      const normalizedKey = normalizeGoSurrogates(key);
      if (hasOwn(normalized, normalizedKey)) {
        refuseChallenge(
          'invalid_manifest',
          'manifest',
          `duplicate JSON key "${normalizedKey}"`,
        );
      }
      normalized[normalizedKey] = normalizeJsonStrings(source[key]);
    }
    return normalized;
  }
  return value;
}

/**
 * Rejects a JSON object that repeats a key at any nesting level. Keys are
 * folded to lower case, matching Go's struct-field matching (two spellings of
 * one field are a duplicate, never reconciled by precedence). The scan is
 * purely textual so it can run before `JSON.parse` silently collapses a
 * duplicate into the last occurrence. Escape decoding includes Core's
 * surrogate normalization, so `"\ud800"` and `"\ufffd"` are one key.
 */
export function assertNoDuplicateJsonKeys(text: string): void {
  const frames: Array<Set<string> | undefined> = [];
  let index = 0;
  let expectingKey = false;
  while (index < text.length) {
    const char = text[index];
    if (char === '"') {
      const token = readJsonString(text, index);
      if (expectingKey) {
        const frame = frames[frames.length - 1];
        if (frame !== undefined) {
          const folded = normalizeGoSurrogates(token.value).toLowerCase();
          if (frame.has(folded)) {
            refuseChallenge(
              'invalid_manifest',
              'manifest',
              `duplicate JSON key "${token.value}"`,
            );
          }
          frame.add(folded);
        }
      }
      index = token.end;
      continue;
    }
    switch (char) {
      case '{':
        frames.push(new Set<string>());
        expectingKey = true;
        break;
      case '[':
        frames.push(undefined);
        expectingKey = false;
        break;
      case '}':
      case ']':
        frames.pop();
        expectingKey = false;
        break;
      case ',':
        expectingKey =
          frames.length > 0 && frames[frames.length - 1] !== undefined;
        break;
      case ':':
        expectingKey = false;
        break;
      default:
        break;
    }
    index += 1;
  }
}

export function hasOwn(
  value: Record<string, unknown>,
  key: string,
): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

export function strictObject(
  value: unknown,
  path: string,
): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return refuseChallenge(
      'invalid_manifest',
      path,
      'must be a JSON object',
    );
  }
  return value as Record<string, unknown>;
}

export function exactKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  path: string,
): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      refuseChallenge('invalid_manifest', `${path}.${key}`, 'unknown field');
    }
  }
}

export interface TextBounds {
  readonly min?: number;
  readonly max?: number;
}

const UNBOUNDED = Number.MAX_SAFE_INTEGER;

export function requiredString(
  value: Record<string, unknown>,
  key: string,
  path: string,
  bounds: TextBounds = {},
): string {
  const field = `${path}.${key}`;
  if (!hasOwn(value, key)) {
    return refuseChallenge('invalid_manifest', field, 'is required');
  }
  const raw = value[key];
  if (typeof raw !== 'string') {
    return refuseChallenge('invalid_manifest', field, 'must be a string');
  }
  checkTextBounds(raw, field, bounds);
  return raw;
}

export function optionalString(
  value: Record<string, unknown>,
  key: string,
  path: string,
  bounds: TextBounds = {},
): string | undefined {
  if (!hasOwn(value, key) || value[key] === undefined) return undefined;
  const raw = value[key];
  const field = `${path}.${key}`;
  if (typeof raw !== 'string') {
    return refuseChallenge('invalid_manifest', field, 'must be a string');
  }
  checkTextBounds(raw, field, bounds);
  return raw;
}

function checkTextBounds(
  value: string,
  field: string,
  bounds: TextBounds,
): void {
  const length = utf8Length(value);
  const min = bounds.min ?? 0;
  const max = bounds.max ?? UNBOUNDED;
  if (length < min || length > max) {
    if (max === UNBOUNDED) {
      refuseChallenge(
        'invalid_manifest',
        field,
        `must be at least ${String(min)} bytes`,
      );
    }
    refuseChallenge(
      'invalid_manifest',
      field,
      `must be ${String(min)}..${String(max)} bytes`,
    );
  }
}

export function requiredBoolean(
  value: Record<string, unknown>,
  key: string,
  path: string,
): boolean {
  const field = `${path}.${key}`;
  if (!hasOwn(value, key)) {
    return refuseChallenge('invalid_manifest', field, 'is required');
  }
  const raw = value[key];
  if (typeof raw !== 'boolean') {
    return refuseChallenge('invalid_manifest', field, 'must be a boolean');
  }
  return raw;
}

export function optionalBoolean(
  value: Record<string, unknown>,
  key: string,
  path: string,
): boolean | undefined {
  if (!hasOwn(value, key) || value[key] === undefined) return undefined;
  const raw = value[key];
  if (typeof raw !== 'boolean') {
    return refuseChallenge(
      'invalid_manifest',
      `${path}.${key}`,
      'must be a boolean',
    );
  }
  return raw;
}

export function requiredInteger(
  value: Record<string, unknown>,
  key: string,
  path: string,
): number {
  const field = `${path}.${key}`;
  if (!hasOwn(value, key)) {
    return refuseChallenge('invalid_manifest', field, 'is required');
  }
  const raw = value[key];
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw)) {
    return refuseChallenge(
      'invalid_manifest',
      field,
      'must be a safe integer',
    );
  }
  return raw;
}

export function optionalInteger(
  value: Record<string, unknown>,
  key: string,
  path: string,
): number | undefined {
  if (!hasOwn(value, key) || value[key] === undefined) return undefined;
  const raw = value[key];
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw)) {
    return refuseChallenge(
      'invalid_manifest',
      `${path}.${key}`,
      'must be a safe integer',
    );
  }
  return raw;
}

export function requiredArray(
  value: unknown,
  path: string,
  maxLength: number,
): readonly unknown[] {
  if (!Array.isArray(value)) {
    return refuseChallenge('invalid_manifest', path, 'must be an array');
  }
  if (value.length > maxLength) {
    refuseChallenge(
      'invalid_manifest',
      path,
      `must contain at most ${String(maxLength)} entries`,
    );
  }
  return value;
}

export function optionalArray(
  value: Record<string, unknown>,
  key: string,
  path: string,
  maxLength: number,
): readonly unknown[] {
  if (!hasOwn(value, key) || value[key] === undefined) return [];
  return requiredArray(value[key], `${path}.${key}`, maxLength);
}

export function trimCoreSpace(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && isCoreSpace(value[start])) start += 1;
  while (end > start && isCoreSpace(value[end - 1])) end -= 1;
  return value.slice(start, end);
}

function isCoreSpace(char: string): boolean {
  return char === ' ' || char === '\t' || char === '\n' || char === '\r';
}

export function isBoundedText(
  value: string,
  min: number,
  max: number,
): boolean {
  const length = utf8Length(value);
  return length >= min && length <= max;
}

export function isValidChallengeId(value: string): boolean {
  if (
    value.length === 0 ||
    value.length > CHALLENGE_MANIFEST_LIMITS.maxChallengeIdLength ||
    value[0] < 'a' ||
    value[0] > 'z'
  ) {
    return false;
  }
  for (const char of value) {
    if (
      (char < 'a' || char > 'z') &&
      (char < '0' || char > '9') &&
      char !== '-'
    ) {
      return false;
    }
  }
  return true;
}

export function isValidQueryRef(value: string): boolean {
  if (value === '' || utf8Length(value) > 512) return false;
  for (const segment of value.split('/')) {
    if (
      segment === '' ||
      segment === '.' ||
      segment === '..' ||
      utf8Length(segment) > 128
    ) {
      return false;
    }
    for (const char of segment) {
      if (
        (char < 'a' || char > 'z') &&
        (char < 'A' || char > 'Z') &&
        (char < '0' || char > '9') &&
        char !== '.' &&
        char !== '_' &&
        char !== '-'
      ) {
        return false;
      }
    }
  }
  return true;
}

export function isValidSqlName(value: string): boolean {
  if (value.length === 0 || utf8Length(value) > 128) return false;
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || char === '/' || char === '\\') return false;
  }
  return true;
}

export function isValidFixtureHash(value: string): boolean {
  return /^[a-f0-9]{64}$/u.test(value);
}

export function isKnownColumnType(value: string): boolean {
  return (
    value === 'string' ||
    value === 'number' ||
    value === 'integer' ||
    value === 'decimal' ||
    value === 'boolean' ||
    value === 'date' ||
    value === 'datetime'
  );
}

export function typedValueProblem(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return 'must be a TypedValue object';
  }
  const type = (value as { readonly type?: unknown }).type;
  const raw = (value as { readonly value?: unknown }).value;
  switch (type) {
    case 'string':
      return typeof raw === 'string' ? undefined : 'string value must be a string';
    case 'boolean':
      return typeof raw === 'boolean'
        ? undefined
        : 'boolean value must be a boolean';
    case 'null':
      return raw === null ? undefined : 'null value must be JSON null';
    case 'number':
      return typeof raw === 'number' && Number.isFinite(raw)
        ? undefined
        : 'number value must be a finite number';
    case 'integer':
      return typeof raw === 'string' && CANONICAL_INTEGER.test(raw)
        ? undefined
        : 'integer value must be a canonical decimal integer';
    case 'decimal':
      return typeof raw === 'string' && CANONICAL_DECIMAL.test(raw)
        ? undefined
        : 'decimal value must be a canonical decimal';
    case 'date':
      return typeof raw === 'string' && isCalendarDate(raw)
        ? undefined
        : 'date value must be a valid YYYY-MM-DD calendar date';
    case 'datetime':
      return typeof raw === 'string' && isUtcDatetime(raw)
        ? undefined
        : 'datetime value must be RFC3339 normalized to UTC';
    default:
      return `unknown TypedValue type ${String(type)}`;
  }
}

export function isTypedValue(value: unknown): value is TypedValue {
  return typedValueProblem(value) === undefined;
}

function isCalendarDate(value: string): boolean {
  const match = DATE_PATTERN.exec(value);
  if (!match) return false;
  return validCalendarDate(
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
  );
}

function isUtcDatetime(value: string): boolean {
  const match = DATETIME_PATTERN.exec(value);
  if (!match) return false;
  const [, year, month, day, hour, minute, second] = match;
  if (
    Number(hour) > 23 ||
    Number(minute) > 59 ||
    Number(second) > 59
  ) {
    return false;
  }
  return validCalendarDate(Number(year), Number(month), Number(day));
}

function validCalendarDate(
  year: number,
  month: number,
  day: number,
): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export function columnProblem(column: ResultColumn): string | undefined {
  if (typeof column.name !== 'string' || column.name === '') {
    return 'column name is required';
  }
  if (!isKnownColumnType(column.type)) {
    return `unsupported column type "${String(column.type)}"`;
  }
  return undefined;
}

export function validateColumnShape(
  columns: readonly ResultColumn[],
): ChallengeValidationIssue | undefined {
  if (
    columns.length === 0 ||
    columns.length > CHALLENGE_MANIFEST_LIMITS.resultColumns
  ) {
    return {
      problem: ChallengeTypedProblem.invalidOptions,
      message: `column count must be between 1 and ${String(CHALLENGE_MANIFEST_LIMITS.resultColumns)}`,
    };
  }
  const seen = new Set<string>();
  for (const column of columns) {
    const problem = columnProblem(column);
    if (problem !== undefined) {
      return { problem: ChallengeTypedProblem.invalidOptions, message: problem };
    }
    if (seen.has(column.name)) {
      return {
        problem: ChallengeTypedProblem.invalidOptions,
        message: `duplicate expected column name "${column.name}"`,
      };
    }
    seen.add(column.name);
  }
  return undefined;
}

export function validateObservedColumns(
  columns: readonly ResultColumn[],
): ChallengeValidationIssue | undefined {
  if (
    columns.length === 0 ||
    columns.length > CHALLENGE_MANIFEST_LIMITS.resultColumns
  ) {
    return {
      problem: ChallengeTypedProblem.invalidOptions,
      message: `column count must be between 1 and ${String(CHALLENGE_MANIFEST_LIMITS.resultColumns)}`,
    };
  }
  for (const column of columns) {
    const problem = columnProblem(column);
    if (problem !== undefined) {
      return { problem: ChallengeTypedProblem.invalidOptions, message: problem };
    }
  }
  return undefined;
}

export function validateRows(
  columns: readonly ResultColumn[],
  rows: readonly (readonly TypedValue[])[],
): ChallengeValidationIssue | undefined {
  if (rows.length > CHALLENGE_MANIFEST_LIMITS.resultRows) {
    return {
      problem: ChallengeTypedProblem.invalidOptions,
      message: `row count exceeds ${String(CHALLENGE_MANIFEST_LIMITS.resultRows)}`,
    };
  }
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    const row = rows[rowIndex];
    if (row.length !== columns.length) {
      return {
        problem: ChallengeTypedProblem.rowShape,
        message: `row ${String(rowIndex + 1)} has ${String(row.length)} values, expected ${String(columns.length)}`,
      };
    }
    for (let columnIndex = 0; columnIndex < row.length; columnIndex += 1) {
      const value = row[columnIndex];
      const problem = typedValueProblem(value);
      if (problem !== undefined) {
        return {
          problem: ChallengeTypedProblem.rowValueType,
          message: `row ${String(rowIndex + 1)} column ${String(columnIndex + 1)}: ${problem}`,
        };
      }
    }
  }
  return undefined;
}

/**
 * Core's `Recordset.Validate` for Check observations: columns may be empty and
 * rows may be empty, but every present cell must be a valid TypedValue of the
 * column's declared type. The engine's 1,000-row bound still applies.
 */
export function validateRecordset(recordset: {
  readonly columns: readonly ResultColumn[];
  readonly rows: readonly (readonly TypedValue[])[];
}): string | undefined {
  if (
    recordset.columns.length === 0 ||
    recordset.columns.length > CHALLENGE_MANIFEST_LIMITS.resultColumns
  ) {
    return `column count must be between 1 and ${String(CHALLENGE_MANIFEST_LIMITS.resultColumns)}`;
  }
  for (let index = 0; index < recordset.columns.length; index += 1) {
    const problem = columnProblem(recordset.columns[index]);
    if (problem !== undefined) {
      return `columns index ${String(index)}: ${problem}`;
    }
  }
  if (recordset.rows.length > CHALLENGE_MANIFEST_LIMITS.resultRows) {
    return `rows exceed ${String(CHALLENGE_MANIFEST_LIMITS.resultRows)}`;
  }
  for (let rowIndex = 0; rowIndex < recordset.rows.length; rowIndex += 1) {
    const row = recordset.rows[rowIndex];
    if (row.length !== recordset.columns.length) {
      return `row ${String(rowIndex)} has ${String(row.length)} values, want ${String(recordset.columns.length)} (one per column)`;
    }
    for (let columnIndex = 0; columnIndex < row.length; columnIndex += 1) {
      const problem = typedValueProblem(row[columnIndex]);
      if (problem !== undefined) {
        return `row ${String(rowIndex)} column ${String(columnIndex)}: ${problem}`;
      }
    }
  }
  return undefined;
}

export function safeValueAt(
  row: readonly TypedValue[],
  index: number,
): { readonly value: TypedValue; readonly found: true } | { readonly found: false } {
  if (index < 0 || index >= row.length) return { found: false };
  return { found: true, value: row[index] };
}

export function renderTypedValue(value: TypedValue): string {
  try {
    return JSON.stringify(value);
  } catch {
    return '<unrenderable>';
  }
}

/**
 * The deterministic group key Core builds for final-state invariants: each
 * declared group value's JSON encoding, length-prefixed so adjacent values
 * cannot run together. Returns undefined for a row that is too narrow.
 */
export function typedGroupKey(
  row: readonly TypedValue[],
  groupBy: readonly string[],
  columnIndex: ReadonlyMap<string, number>,
): string | undefined {
  let key = '';
  for (const name of groupBy) {
    const index = columnIndex.get(name);
    if (index === undefined) return undefined;
    const value = safeValueAt(row, index);
    if (!value.found) return undefined;
    const encoded = renderTypedValue(value.value);
    key += `${String(utf8Length(encoded))}:${encoded}`;
  }
  return key;
}


export function renderTypedRow(row: readonly TypedValue[]): string {
  try {
    return JSON.stringify(row);
  } catch {
    return '<unrenderable>';
  }
}
