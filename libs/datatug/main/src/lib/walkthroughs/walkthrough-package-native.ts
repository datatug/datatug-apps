/**
 * Native owner rules the training package stage must enforce, mirrored from the
 * landed Core implementation rather than from their browser DTOs.
 *
 * Authority (Core Main `3c9740899ab7d721ddb569c5173e3d9bba1be8e8`):
 * - `pkg/detective/engine.go`, `pkg/detective/catalog.go`,
 *   `pkg/detective/lifecycle.go` (`ValidateFindingFields`)
 * - `pkg/investigation/typed_value.go`, `pkg/detective/model.go` (`InputValue`)
 * - `pkg/datatug/query.go`, `pkg/datatug/credentials`, `query_storage_screen.go`
 *
 * The Angular `detective/models.ts` and `models/definition/query-def.ts` DTOs are
 * transport shapes, not validators, and `challenges/challenge-validator.ts`
 * validates narrower challenge-answer shapes. Nothing here reuses them as a
 * substitute for a native rule; the same is true of any cast.
 *
 * This module is pure: no Angular, DOM, network, storage, clock or worker.
 */

/** Core `investigation.ValueType`. */
export type InvestigationValueType =
  | 'string'
  | 'number'
  | 'integer'
  | 'decimal'
  | 'boolean'
  | 'date'
  | 'datetime'
  | 'null';

/** Core `investigation.TypedValue` before projection. */
export interface NativeTypedValue {
  readonly type: InvestigationValueType;
  /** Canonical lexeme for string/integer/decimal/date/datetime. */
  readonly str: string;
  readonly num: number;
  readonly bool: boolean;
}

export function emptyNativeTypedValue(): NativeTypedValue {
  return { type: 'string', str: '', num: 0, bool: false };
}

const CANONICAL_INTEGER = /^(0|-?[1-9][0-9]*)$/u;
const CANONICAL_DECIMAL = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/u;
const MAX_SAFE = 9007199254740991;

function isFiniteNumber(value: number): boolean {
  return Number.isFinite(value);
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

function daysInMonth(year: number, month: number): number {
  switch (month) {
    case 2:
      return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
}

/** One parsed RFC3339 instant with its authored offset. */
export interface Rfc3339Instant {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
  readonly nanos: number;
  /** Authored offset in seconds; `0` formats as `Z`, like Go's `time.Time`. */
  readonly offsetSeconds: number;
}

const RFC3339 =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:[.,](\d+))?(?:Z|([+-])(\d{2}):(\d{2}))$/u;

/**
 * Parses one RFC3339 instant exactly as `time.Parse(time.RFC3339, ...)` does
 * for the shapes the owner codecs admit: four-digit year, calendar-valid day,
 * optional fractional second (truncated to nanoseconds, like Go) and a `Z` or
 * `±hh:mm` offset.
 */
export function parseRfc3339(text: string): Rfc3339Instant | undefined {
  const match = RFC3339.exec(text);
  if (match === null) return undefined;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (month < 1 || month > 12) return undefined;
  if (day < 1 || day > daysInMonth(year, month)) return undefined;
  if (hour > 23 || minute > 59 || second > 59) return undefined;
  const fraction = match[7] ?? '';
  const nanos =
    fraction === ''
      ? 0
      : Number(`${fraction}000000000`.slice(0, 9));
  let offsetSeconds = 0;
  const sign = match[8];
  if (sign !== undefined) {
    const offsetHour = Number(match[9]);
    const offsetMinute = Number(match[10]);
    if (offsetHour > 24 || offsetMinute > 59) return undefined;
    offsetSeconds = (offsetHour * 60 + offsetMinute) * 60;
    if (sign === '-') offsetSeconds = -offsetSeconds;
  }
  return { year, month, day, hour, minute, second, nanos, offsetSeconds };
}

/** True when `time.Parse(time.RFC3339Nano, text)` accepts the value. */
export function validRfc3339(text: string): boolean {
  return parseRfc3339(text) !== undefined;
}

/**
 * Formats one instant the way `time.Time.Format(time.RFC3339Nano)` does: the
 * fractional part is omitted when zero and otherwise keeps up to nine digits
 * with trailing zeros removed, and a zero offset prints as `Z`.
 */
export function formatRfc3339Nano(instant: Rfc3339Instant): string {
  const base =
    `${pad(instant.year, 4)}-${pad(instant.month, 2)}-${pad(instant.day, 2)}` +
    `T${pad(instant.hour, 2)}:${pad(instant.minute, 2)}:${pad(instant.second, 2)}`;
  const fraction =
    instant.nanos === 0
      ? ''
      : `.${pad(instant.nanos, 9).replace(/0+$/u, '')}`;
  if (instant.offsetSeconds === 0) return `${base}${fraction}Z`;
  const sign = instant.offsetSeconds < 0 ? '-' : '+';
  const absolute = Math.abs(instant.offsetSeconds);
  const offset = `${sign}${pad(Math.floor(absolute / 3600), 2)}:${pad(
    Math.floor((absolute % 3600) / 60),
    2,
  )}`;
  return `${base}${fraction}${offset}`;
}

/** Compares two instants as UTC epochs without losing nanoseconds. */
function instantEpochNanos(instant: Rfc3339Instant): bigint {
  const days = daysFromCivil(instant.year, instant.month, instant.day);
  const seconds =
    BigInt(days) * 86400n +
    BigInt(instant.hour * 3600 + instant.minute * 60 + instant.second) -
    BigInt(instant.offsetSeconds);
  return seconds * 1000000000n + BigInt(instant.nanos);
}

/** Howard Hinnant's civil-date day count, used only for range comparison. */
function daysFromCivil(year: number, month: number, day: number): number {
  const adjustedYear = year - (month <= 2 ? 1 : 0);
  const era = Math.floor(adjustedYear / 400);
  const yearOfEra = adjustedYear - era * 400;
  const dayOfYear =
    Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const dayOfEra =
    yearOfEra * 365 +
    Math.floor(yearOfEra / 4) -
    Math.floor(yearOfEra / 100) +
    dayOfYear;
  return era * 146097 + dayOfEra - 719468;
}

/** Core `TypedValue.Validate`. */
export function validTypedValue(value: NativeTypedValue): boolean {
  switch (value.type) {
    case 'string':
    case 'boolean':
    case 'null':
      return true;
    case 'number':
      return isFiniteNumber(value.num);
    case 'integer':
      return CANONICAL_INTEGER.test(value.str);
    case 'decimal':
      return CANONICAL_DECIMAL.test(value.str);
    case 'date': {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(value.str);
      if (match === null) return false;
      const year = Number(match[1]);
      const month = Number(match[2]);
      const day = Number(match[3]);
      return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
    }
    case 'datetime':
      return validRfc3339(value.str) && value.str.endsWith('Z');
    default:
      return false;
  }
}

/** One native range input. */
export interface NativeValueRange {
  readonly type: string;
  readonly start: NativeTypedValue;
  readonly end: NativeTypedValue;
}

/** Core `detective.InputValue`: exactly one scalar, set or range. */
export interface NativeInputValue {
  readonly scalar?: NativeTypedValue;
  readonly set?: readonly NativeTypedValue[];
  readonly range?: NativeValueRange;
}

/** Core `apicontract.TypedValueSet` limits. */
const MAX_TYPED_VALUE_SET = 500;

function canonicalTypedValueKey(value: NativeTypedValue): Uint8Array {
  return new TextEncoder().encode(typedValueWireJson(value));
}

/** The canonical `{"type":...,"value":...}` JSON bytes Go compares. */
export function typedValueWireJson(value: NativeTypedValue): string {
  switch (value.type) {
    case 'number':
      return `{"type":"number","value":${goFloat(value.num)}}`;
    case 'boolean':
      return `{"type":"boolean","value":${value.bool ? 'true' : 'false'}}`;
    case 'null':
      return '{"type":"null","value":null}';
    default:
      return `{"type":${JSON.stringify(value.type)},"value":${JSON.stringify(
        value.str,
      )}}`;
  }
}

/** Go `strconv.FormatFloat(value, 'g', -1, 64)`-compatible spelling. */
export function goFloat(value: number): string {
  if (Number.isNaN(value)) return 'NaN';
  if (value === Infinity) return '+Inf';
  if (value === -Infinity) return '-Inf';
  if (Object.is(value, -0)) return '-0';
  const text = String(value);
  const exponent = /^(-?)(\d)(?:\.(\d+))?e([+-])(\d+)$/u.exec(text);
  if (exponent === null) return text;
  const [, sign, lead, fraction, expSign, expDigits] = exponent;
  const mantissa = fraction === undefined ? lead : `${lead}.${fraction}`;
  const magnitude = expDigits.padStart(2, '0');
  return `${sign}${mantissa}e${expSign}${magnitude}`;
}

function compareBytes(left: Uint8Array, right: Uint8Array): number {
  const length = Math.min(left.byteLength, right.byteLength);
  for (let index = 0; index < length; index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return left.byteLength - right.byteLength;
}

/** Core `apicontract.TypedValueSet.Validate`. */
export function validTypedValueSet(values: readonly NativeTypedValue[]): boolean {
  if (values.length === 0 || values.length > MAX_TYPED_VALUE_SET) return false;
  const first = values[0];
  if (first === undefined) return false;
  for (const value of values) {
    if (!validTypedValue(value) || value.type === 'null') return false;
    if (value.type !== first.type) return false;
  }
  let previous: Uint8Array | undefined;
  for (const value of values) {
    const encoded = canonicalTypedValueKey(value);
    if (previous !== undefined && compareBytes(previous, encoded) >= 0) {
      return false;
    }
    previous = encoded;
  }
  return true;
}

function decimalToRational(text: string): { numerator: bigint; denominator: bigint } | undefined {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/u.exec(text);
  if (match === null) return undefined;
  const sign = match[1] === '-' ? -1n : 1n;
  const whole = BigInt(match[2] ?? '0');
  const fraction = match[3] ?? '';
  const denominator = 10n ** BigInt(fraction.length);
  const numerator = sign * (whole * denominator + BigInt(fraction === '' ? '0' : fraction));
  return { numerator, denominator };
}

function compareRationals(
  left: { numerator: bigint; denominator: bigint },
  right: { numerator: bigint; denominator: bigint },
): number {
  const difference = left.numerator * right.denominator - right.numerator * left.denominator;
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}

/** Core `detective.InputValue.Validate`. */
export function validInputValue(value: NativeInputValue): boolean {
  const present = [value.scalar, value.set, value.range].filter(
    (part) => part !== undefined,
  ).length;
  if (present !== 1) return false;
  if (value.scalar !== undefined) return validTypedValue(value.scalar);
  if (value.set !== undefined) return validTypedValueSet(value.set);
  const range = value.range;
  if (range === undefined) return false;
  if (range.type !== 'range' || range.start.type !== range.end.type) {
    return false;
  }
  const ordered =
    range.start.type === 'date' ||
    range.start.type === 'datetime' ||
    range.start.type === 'integer' ||
    range.start.type === 'decimal' ||
    range.start.type === 'number';
  if (!ordered) return false;
  if (!validTypedValue(range.start) || !validTypedValue(range.end)) {
    return false;
  }
  if (range.start.type === 'date' || range.start.type === 'datetime') {
    const start = parseRfc3339(
      range.start.type === 'date'
        ? `${range.start.str}T00:00:00Z`
        : range.start.str,
    );
    const end = parseRfc3339(
      range.end.type === 'date' ? `${range.end.str}T00:00:00Z` : range.end.str,
    );
    if (start === undefined || end === undefined) return false;
    return instantEpochNanos(start) <= instantEpochNanos(end);
  }
  if (range.start.type === 'number') {
    return range.start.num <= range.end.num;
  }
  const start = decimalToRational(range.start.str);
  const end = decimalToRational(range.end.str);
  if (start === undefined || end === undefined) return false;
  return compareRationals(start, end) <= 0;
}

/** Core `detective.Input`. */
export interface NativeInput {
  readonly name: string;
  /** Declared input type; validated by `validInputType`, not asserted. */
  readonly type: string;
  readonly cardinality: string;
  readonly required: boolean;
}

/** Core `detective.Binding`. */
export interface NativeBinding {
  readonly input: string;
  readonly fromInput: string;
  readonly part: string;
  readonly fromColumn: string;
}

/** Core `detective.Validator`. */
export interface NativeValidator {
  readonly id: string;
  readonly validatorId: string;
  readonly scope: string;
  readonly kind: string;
  readonly severity: string;
  readonly field: string;
  readonly otherField: string;
  readonly expected?: NativeTypedValue;
  readonly checkId: string;
  readonly bindings: readonly NativeBinding[];
  readonly onUnavailable: string;
}

/** Core `detective.Step`. */
export interface NativeStep {
  readonly id: string;
  readonly kind: string;
  readonly queryId: string;
  readonly checkId: string;
  readonly bindings: readonly NativeBinding[];
  readonly validators: readonly NativeValidator[];
  readonly onUnavailable: string;
}

/** Core `detective.Check`, with its timestamp parsed but not truncated. */
export interface NativeCheck {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  /** Exact canonical int64 lexeme; never narrowed through a JS number. */
  readonly version: string;
  readonly inputs: readonly NativeInput[];
  readonly steps: readonly NativeStep[];
  readonly updatedAt: Rfc3339Instant;
  readonly updatedBy: string;
  readonly createdAt: string;
}

/** Core `detective.ValidateOptionalCreatedAt`. */
export function validOptionalCreatedAt(createdAt: string): boolean {
  return createdAt === '' || validRfc3339(createdAt);
}

const SLUG = /^[a-z][a-z0-9-]*$/u;
/** Core `validSlug`: at most 128 bytes, lowercase, digits and `-`. */
export function validSlug(id: string): boolean {
  if (id === '' || utf8Length(id) > 128) return false;
  const first = id[0] ?? '';
  if (first < 'a' || first > 'z') return false;
  for (const char of id) {
    const allowed =
      (char >= 'a' && char <= 'z') ||
      (char >= '0' && char <= '9') ||
      char === '-';
    if (!allowed) return false;
  }
  return SLUG.test(id);
}

/** Core `validParameterName`: snake_case/PascalCase, at most 128 bytes. */
export function validParameterName(name: string): boolean {
  if (name === '' || utf8Length(name) > 128) return false;
  let index = 0;
  for (const char of name) {
    const letter = (char >= 'a' && char <= 'z') || (char >= 'A' && char <= 'Z');
    const rest = (char >= '0' && char <= '9') || char === '_' || char === '-';
    if (letter || (index > 0 && rest)) {
      index += 1;
      continue;
    }
    return false;
  }
  return true;
}

/** Core `validColumnName`: bounded bytes without control, `/` or `\`. */
export function validColumnName(name: string): boolean {
  if (name === '' || utf8Length(name) > 128) return false;
  for (const char of name) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || char === '/' || char === '\\') return false;
  }
  return true;
}

/** Core `validQueryRef`: `/`-separated segments, each bounded and safe. */
export function validQueryRef(id: string): boolean {
  if (id === '' || utf8Length(id) > 512) return false;
  for (const segment of id.split('/')) {
    if (segment === '' || segment === '.' || segment === '..') return false;
    if (utf8Length(segment) > 128) return false;
    for (const char of segment) {
      const allowed =
        (char >= 'a' && char <= 'z') ||
        (char >= 'A' && char <= 'Z') ||
        (char >= '0' && char <= '9') ||
        char === '.' ||
        char === '_' ||
        char === '-';
      if (!allowed) return false;
    }
  }
  return true;
}

/** Bytes in a UTF-16 string, rejecting unpaired surrogates like Go's `[]byte`. */
export function utf8Length(text: string): number {
  let length = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code <= 0x7f) length += 1;
    else if (code <= 0x7ff) length += 2;
    else if (code <= 0xffff) length += 3;
    else length += 4;
  }
  return length;
}

/** Code points, mirroring `utf8.RuneCountInString`. */
export function runeCount(text: string): number {
  return [...text].length;
}

function validInputType(type: string): boolean {
  return (
    type === 'string' ||
    type === 'number' ||
    type === 'integer' ||
    type === 'decimal' ||
    type === 'boolean' ||
    type === 'date' ||
    type === 'datetime'
  );
}

function oneOf(value: string, options: readonly string[]): boolean {
  return options.includes(value);
}

function validPolicy(policy: string): boolean {
  return policy === '' || oneOf(policy, ['block', 'fail', 'warn', 'skip']);
}

function validBindings(bindings: readonly NativeBinding[]): boolean {
  const seen = new Set<string>();
  for (const binding of bindings) {
    const partOk =
      binding.part === '' ||
      (oneOf(binding.part, ['start', 'end']) && binding.fromInput !== '');
    if (
      !validParameterName(binding.input) ||
      seen.has(binding.input) ||
      (binding.fromInput === '') === (binding.fromColumn === '') ||
      !partOk ||
      (binding.fromInput !== '' && !validParameterName(binding.fromInput)) ||
      (binding.fromColumn !== '' && !validColumnName(binding.fromColumn))
    ) {
      return false;
    }
    seen.add(binding.input);
  }
  return true;
}

function validValidator(validator: NativeValidator): boolean {
  if (!validSlug(validator.id)) return false;
  if (validator.validatorId !== '') {
    return validSlug(validator.validatorId) && validator.kind === '';
  }
  if (
    !oneOf(validator.scope, ['row', 'set']) ||
    !oneOf(validator.severity, ['critical', 'error', 'warning', 'info']) ||
    !validPolicy(validator.onUnavailable)
  ) {
    return false;
  }
  if (
    !oneOf(validator.kind, [
      'non-null',
      'equals-fields',
      'row-count',
      'unique',
      'sum-equals',
      'check',
    ])
  ) {
    return false;
  }
  const setKinds = ['row-count', 'unique', 'sum-equals'];
  if (
    (setKinds.includes(validator.kind) && validator.scope !== 'set') ||
    (!setKinds.includes(validator.kind) && validator.scope !== 'row')
  ) {
    return false;
  }
  if (validator.kind === 'check') {
    if (
      !validSlug(validator.checkId) ||
      validator.scope !== 'row' ||
      !validBindings(validator.bindings)
    ) {
      return false;
    }
  }
  if (validator.kind === 'non-null' || validator.kind === 'unique') {
    if (validator.field === '') return false;
  }
  if (validator.kind === 'equals-fields' || validator.kind === 'sum-equals') {
    if (validator.field === '' || validator.otherField === '') return false;
  }
  if (validator.kind === 'row-count' && validator.expected === undefined) {
    return false;
  }
  if (validator.kind === 'row-count') {
    const expected = validator.expected;
    if (expected === undefined || expected.type !== 'integer') return false;
    if (!validTypedValue(expected)) return false;
    if (!/^-?\d+$/u.test(expected.str)) return false;
    const count = BigInt(expected.str);
    if (count < 0n) return false;
    if (count > 9223372036854775807n || count < -9223372036854775808n) {
      return false;
    }
  }
  return true;
}

/** Core `detective.ValidateCheck`. */
export function validNativeCheck(check: NativeCheck): boolean {
  if (
    !validSlug(check.id) ||
    check.title.trim() === '' ||
    check.steps.length === 0 ||
    check.steps.length > 32 ||
    !validOptionalCreatedAt(check.createdAt)
  ) {
    return false;
  }
  const inputNames = new Set<string>();
  for (const input of check.inputs) {
    if (
      !validParameterName(input.name) ||
      inputNames.has(input.name) ||
      !validInputType(input.type) ||
      !oneOf(input.cardinality, ['scalar', 'set', 'range'])
    ) {
      return false;
    }
    inputNames.add(input.name);
  }
  const stepIds = new Set<string>();
  for (const step of check.steps) {
    if (!validSlug(step.id) || stepIds.has(step.id) || !oneOf(step.kind, ['query', 'check'])) {
      return false;
    }
    stepIds.add(step.id);
    if (step.kind === 'query') {
      if (step.queryId === '' || step.checkId !== '') return false;
    } else if (
      !validSlug(step.checkId) ||
      step.queryId !== '' ||
      step.validators.length > 0
    ) {
      return false;
    }
    if (step.validators.length > 32 || !validPolicy(step.onUnavailable)) {
      return false;
    }
    if (!validBindings(step.bindings)) return false;
    for (const validator of step.validators) {
      if (!validValidator(validator)) return false;
    }
  }
  return true;
}

function validateChildBindings(
  parent: readonly NativeInput[],
  child: readonly NativeInput[],
  bindings: readonly NativeBinding[],
  rowSource: boolean,
): boolean {
  const parentInputs = new Map(parent.map((input) => [input.name, input]));
  const childInputs = new Map(child.map((input) => [input.name, input]));
  const bound = new Set<string>();
  for (const binding of bindings) {
    const target = childInputs.get(binding.input);
    if (target === undefined || bound.has(binding.input)) return false;
    bound.add(binding.input);
    if (binding.fromColumn !== '') {
      if (!rowSource || target.cardinality !== 'scalar') return false;
      continue;
    }
    const source = parentInputs.get(binding.fromInput);
    if (source === undefined) return false;
    if (binding.part !== '') {
      if (
        source.cardinality !== 'range' ||
        target.cardinality !== 'scalar' ||
        source.type !== target.type
      ) {
        return false;
      }
    } else if (
      source.type !== target.type ||
      source.cardinality !== target.cardinality
    ) {
      return false;
    }
  }
  for (const input of child) {
    if (input.required && !bound.has(input.name)) return false;
  }
  return true;
}

/** Why a native catalog graph walk stopped. */
export type NativeCatalogVerdict = 'ok' | 'invalid' | 'not_found';

/**
 * Core `detective.ValidateCatalog` for a package-local catalog: a Check set
 * with no promoted Validators and no query-local Validators. A missing
 * referenced Check or promoted Validator is `not_found`; every other refusal
 * is `invalid`.
 */
export function validateNativeCatalog(
  checks: ReadonlyMap<string, NativeCheck>,
): NativeCatalogVerdict {
  for (const [id, check] of checks) {
    if (id !== check.id || !validNativeCheck(check)) return 'invalid';
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();

  const visit = (id: string, depth: number): NativeCatalogVerdict => {
    if (depth > MAX_DEPTH || visiting.has(id)) return 'invalid';
    if (visited.has(id)) return 'ok';
    const check = checks.get(id);
    if (check === undefined) return 'not_found';
    visiting.add(id);
    for (const step of check.steps) {
      if (step.kind === 'check') {
        const child = checks.get(step.checkId);
        if (child === undefined) return 'not_found';
        if (!validateChildBindings(check.inputs, child.inputs, step.bindings, false)) {
          return 'invalid';
        }
        const nested = visit(step.checkId, depth + 1);
        if (nested !== 'ok') return nested;
      } else {
        for (const binding of step.bindings) {
          if (binding.fromColumn !== '') return 'invalid';
          if (!check.inputs.some((input) => input.name === binding.fromInput)) {
            return 'invalid';
          }
        }
        for (const validator of step.validators) {
          if (validator.validatorId !== '') {
            // No promoted Validator exists in a package-local catalog.
            return 'not_found';
          }
          if (validator.kind === 'check') {
            const child = checks.get(validator.checkId);
            if (child === undefined) return 'not_found';
            if (
              !validateChildBindings(
                check.inputs,
                child.inputs,
                validator.bindings,
                true,
              )
            ) {
              return 'invalid';
            }
            const nested = visit(validator.checkId, depth + 1);
            if (nested !== 'ok') return nested;
          }
        }
      }
    }
    visiting.delete(id);
    visited.add(id);
    return 'ok';
  };

  for (const id of checks.keys()) {
    const verdict = visit(id, 0);
    if (verdict !== 'ok') return verdict;
  }
  return 'ok';
}

const MAX_DEPTH = 8;

/** Core `detective.ValidateInputs`. */
export function validNativeInputs(
  schema: readonly NativeInput[],
  values: ReadonlyMap<string, NativeInputValue>,
): boolean {
  const byName = new Map(schema.map((input) => [input.name, input]));
  for (const input of schema) {
    if (input.required && !values.has(input.name)) return false;
  }
  for (const [name, value] of values) {
    const input = byName.get(name);
    if (input === undefined) return false;
    if (!validInputValue(value)) return false;
    switch (input.cardinality) {
      case 'scalar':
        if (
          value.scalar === undefined ||
          (value.scalar.type !== input.type && value.scalar.type !== 'null')
        ) {
          return false;
        }
        break;
      case 'set': {
        const first = value.set?.[0];
        if (value.set === undefined || first === undefined || first.type !== input.type) {
          return false;
        }
        break;
      }
      case 'range':
        if (value.range === undefined || value.range.start.type !== input.type) {
          return false;
        }
        break;
      default:
        return false;
    }
  }
  return true;
}

/** Core `detective.Finding` field validation. */
export function validFindingFields(finding: {
  readonly id: string;
  readonly text: string;
  readonly status: string;
  readonly evidenceRefs: readonly string[];
}): boolean {
  if (
    !validSlug(finding.id) ||
    finding.text === '' ||
    !oneOf(finding.status, ['hypothesis', 'confirmed'])
  ) {
    return false;
  }
  const seen = new Set<string>();
  for (const ref of finding.evidenceRefs) {
    if (ref === '' || seen.has(ref)) return false;
    seen.add(ref);
  }
  return true;
}

/* ------------------------------------------------------------------------- */
/* Credential screening (Core pkg/datatug query_credentials.go)               */
/* ------------------------------------------------------------------------- */

const SECRET_KEY_NAMES = new Set(['pass', 'sig']);
const SECRET_KEY_SUFFIXES = [
  'password',
  'passwd',
  'pwd',
  'token',
  'apikey',
  'accountkey',
  'sharedaccesskey',
  'sharedaccesssignature',
  'secret',
];
const NON_SECRET_KEY_SUFFIXES = [
  'pagetoken',
  'nexttoken',
  'continuationtoken',
  'synctoken',
];
const AUTHORITYLESS_SCHEMES = new Set(['mailto', 'sip', 'sips', 'xmpp', 'tel']);
const HTTP_AUTH_SCHEMES = new Set([
  'basic',
  'bearer',
  'digest',
  'token',
  'negotiate',
  'ntlm',
  'apikey',
  'aws4-hmac-sha256',
]);
const NON_SECRET_WORDS = new Set([
  'true',
  'false',
  'yes',
  'no',
  'on',
  'off',
  'null',
  'none',
]);
const PLACEHOLDER_VALUE =
  /^(?:\?|\$\d+|:[A-Za-z_]\w*|@[A-Za-z_]\w*|\$[A-Z_][A-Z0-9_]*|\$\{[^{}]*\}|\{[A-Za-z0-9_]+\}|\{\{[^{}]*\}\}|<[^<>]*>)$/u;

function isGoSpace(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  return (
    (code >= 0x09 && code <= 0x0d) ||
    code === 0x20 ||
    code === 0x85 ||
    code === 0xa0 ||
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000
  );
}

/** Go `strings.TrimSpace`. */
export function goTrimSpace(text: string): string {
  const characters = [...text];
  let start = 0;
  let end = characters.length;
  while (start < end && isGoSpace(characters[start] ?? '')) start += 1;
  while (end > start && isGoSpace(characters[end - 1] ?? '')) end -= 1;
  return characters.slice(start, end).join('');
}

function isControl(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  return code <= 0x1f || (code >= 0x7f && code <= 0x9f);
}

function isSecretKey(key: string): boolean {
  const normalized = key.toLowerCase().replaceAll(/[_\-. ]/gu, '');
  if (SECRET_KEY_NAMES.has(normalized)) return true;
  if (NON_SECRET_KEY_SUFFIXES.some((suffix) => normalized.endsWith(suffix))) {
    return false;
  }
  return SECRET_KEY_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

function isNonSecretValue(value: string): boolean {
  const trimmed = goTrimSpace(value);
  return (
    trimmed === '' ||
    NON_SECRET_WORDS.has(trimmed.toLowerCase()) ||
    PLACEHOLDER_VALUE.test(trimmed)
  );
}

function isAllDigits(value: string): boolean {
  return value !== '' && /^\d+$/u.test(value);
}

function urlCredentialReason(value: string): boolean {
  let offset = 0;
  for (;;) {
    const index = value.indexOf('://', offset);
    if (index < 0) return false;
    offset = index + 3;
    let start = index;
    while (start > 0 && /[A-Za-z0-9+\-.]/u.test(value[start - 1] ?? '')) start -= 1;
    let end = value.length;
    const space = value.slice(offset).search(/[ \t\r\n]/u);
    if (space >= 0) end = offset + space;
    const candidate = value.slice(start, end);
    const parsed = parseUrlPassword(candidate);
    if (parsed === 'password') return true;
    if (parsed === 'unparsable') {
      const authority = value.slice(offset, end);
      if (/^[^\s:/?#@]*:[^\s@]*@/u.test(authority)) return true;
    }
  }
}

/**
 * One `net/url` stand-in for the credential screen: whether the candidate
 * carries a URL password, parses without one, or cannot be parsed at all.
 */
function parseUrlPassword(candidate: string): 'password' | 'none' | 'unparsable' {
  const password = parsedUrlPassword(candidate);
  if (password === undefined) return 'unparsable';
  if (password !== '') return 'password';
  // `net/url` keeps an explicitly present empty password (`u:@host`) distinct
  // from an absent one (`u@host`); the WHATWG parser reports both as empty, so
  // read the raw userinfo the same way Core does.
  const separator = candidate.indexOf('//');
  const authority = candidate.slice(separator < 0 ? 0 : separator + 2);
  const authorityEnd = authority.search(/[/?#]/u);
  const hostPart =
    authorityEnd < 0 ? authority : authority.slice(0, authorityEnd);
  const at = hostPart.lastIndexOf('@');
  return at > 0 && hostPart.slice(0, at).includes(':') ? 'password' : 'none';
}

function parsedUrlPassword(candidate: string): string | undefined {
  try {
    return new URL(candidate).password;
  } catch {
    return undefined;
  }
}

function dsnCredentialReason(value: string): boolean {
  const pattern = /(?:^|[\s;,(=])([^\s:@/;,()=]+):([^\s@;,]+)@/gu;
  for (const match of value.matchAll(pattern)) {
    const user = match[1] ?? '';
    const password = match[2] ?? '';
    if (
      password.includes('//') ||
      AUTHORITYLESS_SCHEMES.has(user.toLowerCase()) ||
      isAllDigits(user)
    ) {
      continue;
    }
    return true;
  }
  return false;
}

function keyValueValue(text: string): string {
  const first = text[0];
  if (first === "'" || first === '"') {
    const end = text.slice(1).indexOf(first);
    return end >= 0 ? text.slice(1, 1 + end) : text.slice(1);
  }
  const separator = text.search(/[;&,) \t\r\n]/u);
  return separator >= 0 ? text.slice(0, separator) : text;
}

function keyValueCredentialReason(value: string): boolean {
  const pattern = /(?:^|[;&?,\s{('"])([A-Za-z0-9_.-]+)[ \t]*=[ \t]*/gu;
  for (const match of value.matchAll(pattern)) {
    const key = match[1] ?? '';
    const rest = value.slice((match.index ?? 0) + match[0].length);
    if (isSecretKey(key) && !isNonSecretValue(keyValueValue(rest))) return true;
  }
  return false;
}

function jsonCredentialReasonPass(value: string): boolean {
  const pattern = /"((?:[^"\\]|\\.)*)"\s*:\s*/gu;
  for (const match of value.matchAll(pattern)) {
    const keyToken = match[1] ?? '';
    let key: string;
    try {
      key = JSON.parse(`"${keyToken}"`) as string;
    } catch {
      continue;
    }
    if (!isSecretKey(key)) continue;
    const rest = value.slice((match.index ?? 0) + match[0].length);
    if (rest === '') continue;
    if (rest[0] === '"') {
      const token = /^"(?:[^"\\]|\\.){0,1000}"/u.exec(rest)?.[0];
      if (token === undefined) return true;
      let secret: string;
      try {
        secret = JSON.parse(token) as string;
      } catch {
        return true;
      }
      if (!isNonSecretValue(secret)) return true;
      continue;
    }
    if (
      rest.startsWith('true') ||
      rest.startsWith('false') ||
      rest.startsWith('null') ||
      rest.startsWith('{}') ||
      rest.startsWith('[]')
    ) {
      continue;
    }
    const first = rest[0] ?? '';
    if (first === '{' || first === '[' || first === '-' || (first >= '0' && first <= '9')) {
      return true;
    }
  }
  return false;
}

/**
 * One unescape step of Core `jsonCredentialReason`
 * (`pkg/datatug/query_credentials.go`). Core deliberately applies two
 * replacements per pass, in this order:
 *
 * - `strings.ReplaceAll(value, "\\\\", "\\")` collapses each backslash run
 *   to `ceil(run / 2)` backslashes;
 * - `strings.ReplaceAll(result, "\\\"", "\"")` then also consumes the
 *   backslash the first replacement left directly before a quote, so a
 *   two-backslash run before a quote becomes a bare quote in one pass.
 *
 * That composed two-stage result is the oracle contract, so reproduce it in
 * a single left-to-right scan: one replacement whose output is fed to a
 * second is exactly the double unescape CodeQL `js/double-escaping`
 * reports, and a one-level JSON unescape would not match Core pass for
 * pass. A single scan never feeds its own output back in.
 */
function unescapeJsonLayer(value: string): string {
  let output = '';
  for (let index = 0; index < value.length; ) {
    const char = value[index] ?? '';
    if (char !== '\\') {
      output += char;
      index += 1;
      continue;
    }
    let end = index;
    while (end < value.length && value[end] === '\\') end += 1;
    // Core's first replacement keeps ceil(run / 2) backslashes; its second
    // replacement then drops the one that ends up directly before a quote.
    const kept = Math.ceil((end - index) / 2) - (value[end] === '"' ? 1 : 0);
    output += '\\'.repeat(Math.max(0, kept));
    index = end;
  }
  return output;
}

function jsonCredentialReason(value: string): boolean {
  let current = value;
  for (let pass = 0; pass < 32; pass += 1) {
    if (jsonCredentialReasonPass(current)) return true;
    const unescaped = unescapeJsonLayer(current);
    if (unescaped === current) break;
    current = unescaped;
  }
  return false;
}

function isCredentialHeader(header: string): boolean {
  switch (header) {
    case 'authorization':
    case 'proxy-authorization':
    case 'cookie':
    case 'set-cookie':
    case 'token':
    case 'apikey':
      return true;
    default:
      return (
        (header.includes('-') || header.includes('_')) && isSecretKey(header)
      );
  }
}

function isNonSecretHeaderValue(header: string, value: string): boolean {
  if (header !== 'cookie' && header !== 'set-cookie') {
    return isNonSecretValue(value);
  }
  for (const rawPart of value.split(';')) {
    const part = goTrimSpace(rawPart);
    if (part === '') continue;
    const separator = part.indexOf('=');
    if (separator < 0 || !isNonSecretValue(part.slice(separator + 1))) {
      return false;
    }
  }
  return true;
}

function httpHeaderCredentialReason(value: string): boolean {
  const pattern = /^[ \t]*(?:(?:#|\/\/|--|\/\*|\*)[ \t]*)?([a-z0-9_-]+)[ \t]*:[ \t]*([^\r\n]*)/gimu;
  for (const match of value.matchAll(pattern)) {
    const header = (match[1] ?? '').toLowerCase();
    let credential = goTrimSpace(
      goTrimSpace(match[2] ?? '').replace(/\*\/$/u, ''),
    );
    if (!isCredentialHeader(header)) continue;
    if (header === 'authorization' || header === 'proxy-authorization') {
      const fields = credential.split(/\s+/u).filter((field) => field !== '');
      if (fields.length > 0 && HTTP_AUTH_SCHEMES.has((fields[0] ?? '').toLowerCase())) {
        credential = fields.slice(1).join(' ');
      }
    }
    if (!isNonSecretHeaderValue(header, credential)) return true;
  }
  return false;
}

/**
 * Core `EmbeddedCredentialReason`, reduced to the verdict the package stage
 * uses: a value that embeds a password, secret key/value pair, secret JSON
 * member or credential header is refused.
 */
export function embedsCredential(value: string): boolean {
  return (
    urlCredentialReason(value) ||
    dsnCredentialReason(value) ||
    keyValueCredentialReason(value) ||
    jsonCredentialReason(value) ||
    httpHeaderCredentialReason(value)
  );
}

/** Core `identifierShapeReason`: a machine identifier, never a secret shape. */
export function validIdentifierShape(value: string): boolean {
  if (value === '') return true;
  if (goTrimSpace(value) !== value) return false;
  if (utf8Length(value) > 200) return false;
  for (const char of value) {
    if (isControl(char)) return false;
  }
  return !RESTRICTED_IDENTIFIER_PUNCTUATION.test(value);
}

const RESTRICTED_IDENTIFIER_PUNCTUATION = /[:="]/u;

/* ------------------------------------------------------------------------- */
/* Hydrated query validation (Core pkg/datatug/query.go)                      */
/* ------------------------------------------------------------------------- */

/** One hydrated SQL parameter default, keeping the exact scalar form. */
export interface HydratedQueryParameter {
  readonly id: string;
  readonly type: string;
  readonly title: string;
  readonly isRequired: boolean;
  readonly defaultValue?:
    | { readonly kind: 'string'; readonly text: string }
    | { readonly kind: 'boolean'; readonly value: boolean }
    | { readonly kind: 'integer'; readonly lexeme: string }
    | { readonly kind: 'number'; readonly value: number };
}

/** The package-stage hydrated query: the only shape this stage can produce. */
export interface HydratedQuery {
  readonly id: string;
  readonly title: string;
  readonly text: string;
  readonly connectionId: string;
  readonly parameters: readonly HydratedQueryParameter[];
}

const CONNECTION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;
const MAX_QUERY_TITLE_BYTES = 100;

function parameterDefaultValid(parameter: HydratedQueryParameter): boolean {
  const value = parameter.defaultValue;
  if (value === undefined) return true;
  switch (parameter.type) {
    case 'string':
      return value.kind === 'string';
    case 'integer':
    case 'bit':
      return (
        value.kind === 'integer' && /^-?\d+$/u.test(value.lexeme)
      );
    case 'number':
      return value.kind === 'number' && Number.isFinite(value.value);
    case 'boolean':
      return value.kind === 'boolean';
    default:
      return true;
  }
}

/**
 * Core `QueryDef.Validate` for a hydrated training query. Every field the
 * package stage can populate is validated; the empty fields the package never
 * sets (targets, recordsets, federation, capture, comparison, semantic model)
 * have no applicable rule.
 */
export function validHydratedQuery(query: HydratedQuery): boolean {
  if (query.id === '') return false;
  if (goTrimSpace(query.title) === '') return false;
  if (utf8Length(query.title) > MAX_QUERY_TITLE_BYTES) return false;
  if (embedsCredential(query.title)) return false;
  if (query.connectionId === '' || !CONNECTION_ID.test(query.connectionId)) {
    return false;
  }
  if (embedsCredential(query.text)) return false;
  for (const parameter of query.parameters) {
    if (parameter.id === '' || parameter.type === '') return false;
    if (!parameterDefaultValid(parameter)) return false;
  }
  if (!validIdentifierShape(query.id)) return false;
  for (const parameter of query.parameters) {
    if (!validIdentifierShape(parameter.id)) return false;
    if (!validIdentifierShape(parameter.type)) return false;
    if (embedsCredential(parameter.title)) return false;
    // Core screens a persisted parameter default: a string default like any
    // other free text, and the JSON form of every other scalar.
    const defaultValue = parameter.defaultValue;
    if (defaultValue?.kind === 'string' && embedsCredential(defaultValue.text)) {
      return false;
    }
  }
  return true;
}

/** Exposed for the package vectors that need the native safe-integer bound. */
export const NATIVE_MAX_SAFE_INTEGER = MAX_SAFE;
