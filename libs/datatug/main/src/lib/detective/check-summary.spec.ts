import { describe, expect, it } from 'vitest';
import { describeValidator, summarizeCheck } from './check-summary';
import { CheckStep, ValidatorDefinition } from './models';

const step = (partial: Partial<CheckStep>): CheckStep => ({
  id: 's',
  kind: 'query',
  ...partial,
});

describe('summarizeCheck', () => {
  it('names the queries and the expectations from the definition', () => {
    const summary = summarizeCheck({
      steps: [
        step({
          queryId: 'orders',
          validators: [
            {
              id: 'v1',
              scope: 'set',
              kind: 'row-count',
              severity: 'error',
              expected: { type: 'integer', value: '59' },
            },
            { id: 'v2', scope: 'row', kind: 'non-null', severity: 'error', field: 'id' },
          ],
        }),
        step({ id: 't', kind: 'check', checkId: 'nested' }),
      ],
    });
    expect(summary.targets).toBe('orders, check nested');
    expect(summary.expectations).toBe('row count = 59 · id is never empty');
  });

  it('is empty when the definition declares nothing', () => {
    expect(summarizeCheck({ steps: [] })).toEqual({ targets: '', expectations: '' });
  });
});

describe('describeValidator', () => {
  const v = (p: Partial<ValidatorDefinition>): ValidatorDefinition => ({
    id: 'vid',
    scope: 'row',
    kind: 'non-null',
    severity: 'error',
    ...p,
  });
  it('words every validator kind from its definition alone', () => {
    expect(describeValidator(v({ kind: 'row-count', expected: { type: 'integer', value: '3' } }))).toBe('row count = 3');
    expect(describeValidator(v({ kind: 'row-count' }))).toBe('row count');
    expect(describeValidator(v({ kind: 'non-null', field: 'a' }))).toBe('a is never empty');
    expect(describeValidator(v({ kind: 'non-null' }))).toBe('no empty values');
    expect(describeValidator(v({ kind: 'unique', field: 'a' }))).toBe('a is unique');
    expect(describeValidator(v({ kind: 'unique' }))).toBe('values are unique');
    expect(describeValidator(v({ kind: 'equals-fields', field: 'a', otherField: 'b' }))).toBe('a = b');
    expect(describeValidator(v({ kind: 'sum-equals', field: 'a', expected: { type: 'integer', value: '9' } }))).toBe('sum(a) = 9');
    expect(describeValidator(v({ kind: 'sum-equals', field: 'a' }))).toBe('sum(a)');
    expect(describeValidator(v({ kind: 'check', checkId: 'other' }))).toBe('passes check other');
  });
  it('falls back to the validator id when the kind is empty', () => {
    expect(describeValidator(v({ kind: '' }))).toBe('vid');
  });
  it('lists a repeated expectation and target once', () => {
    const repeated = step({
      queryId: 'q',
      validators: [
        { id: 'a', scope: 'set', kind: 'unique', severity: 'error', field: 'x' },
        { id: 'b', scope: 'set', kind: 'unique', severity: 'error', field: 'x' },
      ],
    });
    expect(summarizeCheck({ steps: [repeated, { ...repeated, id: 't' }] })).toEqual({
      targets: 'q',
      expectations: 'x is unique',
    });
  });
});
