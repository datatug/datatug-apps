import { describe, expect, it } from 'vitest';
import { bindQueryParameters, boundParameterValues, hasQueryParameter } from './query-parameter-binding';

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

describe('hasQueryParameter', () => {
  it('finds a nested parameter', () => {
    expect(hasQueryParameter({ where: [{ right: { kind: 'param', name: 'p' } }] })).toBe(true);
    expect(hasQueryParameter({ where: [{ right: { kind: 'literal', value: 'p' } }] })).toBe(false);
  });
});

describe('boundParameterValues', () => {
  it('turns integers and decimals into numbers and keeps the rest', () => {
    expect(boundParameterValues({
      a: { type: 'integer', value: '3' },
      b: { type: 'decimal', value: '1.5' },
      c: { type: 'string', value: '3' },
    } as never)).toEqual({ a: 3, b: 1.5, c: '3' });
  });

  it('refuses a value that is not that number', () => {
    expect(() => boundParameterValues({ a: { type: 'integer', value: '1.5' } } as never)).toThrow(/^a cannot/u);
    expect(() => boundParameterValues({ a: { type: 'decimal', value: 'x' } } as never)).toThrow(/^a cannot/u);
  });
});
