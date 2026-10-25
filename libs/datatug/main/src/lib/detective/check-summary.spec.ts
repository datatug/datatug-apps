import { describe, expect, it } from 'vitest';
import { summarizeCheck } from './check-summary';
import { CheckStep } from './models';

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
