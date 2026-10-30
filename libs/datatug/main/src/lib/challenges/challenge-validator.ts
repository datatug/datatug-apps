import type { ChallengeValidator } from './challenge-contract';
import {
  isValidChallengeId,
  isValidSqlName,
  typedValueProblem,
} from './challenge-strict-json';

/**
 * The shared Detective Validator rules a Check-definition part may use. These
 * mirror `datatug-core/pkg/detective/engine.go`; a Check part narrows them to
 * one set-scoped integer `row-count` expectation, but every submitted
 * expectation is still checked against the full shared shape first.
 */

const VALIDATOR_KEYS = [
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
] as const;

const BINDING_KEYS = ['input', 'fromInput', 'part', 'fromColumn'] as const;

export function validateChallengeValidator(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return 'expectation must be an object';
  }
  const validator = value as Record<string, unknown>;
  for (const key of Object.keys(validator)) {
    if (!VALIDATOR_KEYS.includes(key as (typeof VALIDATOR_KEYS)[number])) {
      return `expectation has an unknown field "${key}"`;
    }
  }
  const id = validator['id'];
  if (typeof id !== 'string' || !isValidChallengeId(id)) {
    return 'expectation id must be a lowercase slug';
  }
  const validatorId = validator['validatorId'];
  const kind = validator['kind'];
  if (typeof kind !== 'string') return 'expectation kind must be a string';
  if (
    validatorId !== undefined &&
    (typeof validatorId !== 'string' ||
      (validatorId !== '' && !isValidChallengeId(validatorId)))
  ) {
    return 'expectation validatorId must be a lowercase slug';
  }
  if (typeof validatorId === 'string' && validatorId !== '') {
    if (kind !== '') return 'a referenced validator must not also declare a kind';
    return undefined;
  }
  const scope = validator['scope'];
  const severity = validator['severity'];
  const onUnavailable = validator['onUnavailable'];
  if (scope !== 'row' && scope !== 'set') {
    return 'expectation scope must be row or set';
  }
  if (
    severity !== 'critical' &&
    severity !== 'error' &&
    severity !== 'warning' &&
    severity !== 'info'
  ) {
    return 'expectation severity must be critical, error, warning or info';
  }
  if (
    onUnavailable !== undefined &&
    onUnavailable !== '' &&
    onUnavailable !== 'block' &&
    onUnavailable !== 'fail' &&
    onUnavailable !== 'warn' &&
    onUnavailable !== 'skip'
  ) {
    return 'expectation onUnavailable must be empty, block, fail, warn or skip';
  }
  if (
    kind !== 'non-null' &&
    kind !== 'equals-fields' &&
    kind !== 'row-count' &&
    kind !== 'unique' &&
    kind !== 'sum-equals' &&
    kind !== 'check'
  ) {
    return 'expectation kind is not a supported shared Validator kind';
  }
  if (
    (kind === 'row-count' || kind === 'unique' || kind === 'sum-equals') &&
    scope !== 'set'
  ) {
    return `expectation kind "${kind}" requires set scope`;
  }
  if (
    (kind === 'non-null' ||
      kind === 'equals-fields' ||
      kind === 'check') &&
    scope !== 'row'
  ) {
    return `expectation kind "${kind}" requires row scope`;
  }
  const field = validator['field'];
  const otherField = validator['otherField'];
  const checkId = validator['checkId'];
  if (kind === 'check') {
    if (
      typeof checkId !== 'string' ||
      !isValidChallengeId(checkId) ||
      scope !== 'row'
    ) {
      return 'a check expectation requires a saved check id and row scope';
    }
    const bindingsProblem = validateChallengeBindings(validator['bindings']);
    if (bindingsProblem !== undefined) return bindingsProblem;
  }
  if (
    (kind === 'non-null' || kind === 'unique') &&
    (typeof field !== 'string' || field === '')
  ) {
    return `expectation kind "${kind}" requires a field`;
  }
  if (
    (kind === 'equals-fields' || kind === 'sum-equals') &&
    (typeof field !== 'string' ||
      field === '' ||
      typeof otherField !== 'string' ||
      otherField === '')
  ) {
    return `expectation kind "${kind}" requires two fields`;
  }
  if (kind === 'row-count') {
    const expected = validator['expected'];
    if (expected === undefined) {
      return 'a row-count expectation requires an expected integer';
    }
    if (typedValueProblem(expected) !== undefined) {
      return 'row-count expected must be a valid TypedValue';
    }
    const typed = expected as { readonly type: string; readonly value: unknown };
    if (typed.type !== 'integer') {
      return 'row-count expected must be an integer TypedValue';
    }
    const count = Number(typed.value);
    if (
      !Number.isSafeInteger(count) ||
      count < 0 ||
      !/^(0|[1-9][0-9]*)$/u.test(String(typed.value))
    ) {
      return 'row-count expected must be a non-negative integer';
    }
  }
  return undefined;
}

export function validateChallengeBindings(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) return 'expectation bindings must be an array';
  const seen = new Set<string>();
  for (const raw of value) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      return 'expectation binding must be an object';
    }
    const binding = raw as Record<string, unknown>;
    for (const key of Object.keys(binding)) {
      if (!BINDING_KEYS.includes(key as (typeof BINDING_KEYS)[number])) {
        return `expectation binding has an unknown field "${key}"`;
      }
    }
    const input = binding['input'];
    const fromInput = binding['fromInput'];
    const fromColumn = binding['fromColumn'];
    const part = binding['part'];
    if (typeof input !== 'string' || !isValidParameterName(input) || seen.has(input)) {
      return 'expectation binding input is invalid or duplicated';
    }
    seen.add(input);
    const hasFromInput = typeof fromInput === 'string' && fromInput !== '';
    const hasFromColumn = typeof fromColumn === 'string' && fromColumn !== '';
    if (hasFromInput === hasFromColumn) {
      return 'expectation binding needs exactly one source';
    }
    if (
      fromInput !== undefined &&
      (typeof fromInput !== 'string' || !isValidParameterName(fromInput))
    ) {
      return 'expectation binding fromInput is invalid';
    }
    if (
      fromColumn !== undefined &&
      (typeof fromColumn !== 'string' || !isValidSqlName(fromColumn))
    ) {
      return 'expectation binding fromColumn is invalid';
    }
    if (
      part !== undefined &&
      (typeof part !== 'string' ||
        (part !== 'start' && part !== 'end') ||
        !hasFromInput)
    ) {
      return 'expectation binding part must be start or end for an input source';
    }
  }
  return undefined;
}

export interface SupportedExpectation {
  readonly count: number;
}

export type SupportedExpectationResult =
  | { readonly ok: true; readonly count: number }
  | { readonly ok: false; readonly message: string };

/**
 * A Check-definition part supports exactly one closed expectation: a
 * set-scoped integer row count from 0 through the result-row limit.
 */
export function supportedCheckExpectation(
  expectation: unknown,
): SupportedExpectationResult {
  const problem = validateChallengeValidator(expectation);
  if (problem !== undefined) return { ok: false, message: problem };
  if (typeof expectation !== 'object' || expectation === null) {
    return { ok: false, message: 'expectation must be an object' };
  }
  const validator = expectation as ChallengeValidator;
  if (validator.kind !== 'row-count') {
    return {
      ok: false,
      message: 'only a set-scoped row-count integer expectation is supported',
    };
  }
  if (validator.scope !== 'set') {
    return {
      ok: false,
      message: 'only a set-scoped row-count integer expectation is supported',
    };
  }
  if (
    validator.expected === undefined ||
    validator.expected.type !== 'integer'
  ) {
    return {
      ok: false,
      message: 'only a set-scoped row-count integer expectation is supported',
    };
  }
  if (
    (validator.validatorId ?? '') !== '' ||
    (validator.field ?? '') !== '' ||
    (validator.otherField ?? '') !== '' ||
    (validator.checkId ?? '') !== '' ||
    (validator.bindings ?? []).length > 0 ||
    (validator.onUnavailable ?? '') !== ''
  ) {
    return {
      ok: false,
      message: 'only a set-scoped row-count integer expectation is supported',
    };
  }
  const count = Number(validator.expected.value);
  if (
    !Number.isSafeInteger(count) ||
    count < 0 ||
    count > 1000
  ) {
    return {
      ok: false,
      message: 'row-count expectation must be between 0 and 1000',
    };
  }
  return { ok: true, count };
}

export function sameExpectationSemantics(
  left: unknown,
  right: unknown,
): boolean {
  if (typeof left !== 'object' || left === null) return false;
  if (typeof right !== 'object' || right === null) return false;
  const a = left as ChallengeValidator;
  const b = right as ChallengeValidator;
  return (
    a.scope === b.scope &&
    a.kind === b.kind &&
    (a.field ?? '') === (b.field ?? '') &&
    (a.otherField ?? '') === (b.otherField ?? '') &&
    deepEqual(a.expected, b.expected) &&
    (a.checkId ?? '') === (b.checkId ?? '') &&
    deepEqual(a.bindings ?? [], b.bindings ?? []) &&
    (a.onUnavailable ?? '') === (b.onUnavailable ?? '')
  );
}

export function isValidParameterName(name: string): boolean {
  if (name.length === 0 || name.length > 128) return false;
  for (let index = 0; index < name.length; index += 1) {
    const char = name[index];
    const letter =
      (char >= 'a' && char <= 'z') || (char >= 'A' && char <= 'Z');
    if (letter) continue;
    if (
      index > 0 &&
      ((char >= '0' && char <= '9') || char === '_' || char === '-')
    ) {
      continue;
    }
    return false;
  }
  return true;
}

export function deepEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right)) return false;
    if (left.length !== right.length) return false;
    return left.every((value, index) => deepEqual(value, right[index]));
  }
  if (
    typeof left === 'object' &&
    left !== null &&
    typeof right === 'object' &&
    right !== null
  ) {
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    if (leftKeys.length !== rightKeys.length) return false;
    return leftKeys.every(
      (key) =>
        Object.prototype.hasOwnProperty.call(right, key) &&
        deepEqual(
          (left as Record<string, unknown>)[key],
          (right as Record<string, unknown>)[key],
        ),
    );
  }
  return false;
}
