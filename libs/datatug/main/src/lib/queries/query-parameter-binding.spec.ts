import { describe, expect, it } from 'vitest';
import { bindQueryParameters } from './query-parameter-binding';

describe('bindQueryParameters', () => {
  const where = { and: [{ left: { kind: 'field' }, right: { kind: 'param', name: 'projectId' } }] };

  it('replaces each parameter with its value, without changing the input', () => {
    expect(bindQueryParameters(where, { projectId: 'p1' })).toEqual({
      and: [{ left: { kind: 'field' }, right: { kind: 'literal', value: 'p1' } }],
    });
    expect(where.and[0]?.right).toEqual({ kind: 'param', name: 'projectId' });
  });

  it('refuses a query with an unbound parameter, naming it', () => {
    expect(() => bindQueryParameters(where, {})).toThrow('This query needs a value for projectId.');
  });

  it('never reads a parameter named after an inherited property', () => {
    expect(() => bindQueryParameters({ kind: 'param', name: 'toString' }, {})).toThrow(/toString/u);
  });
});
