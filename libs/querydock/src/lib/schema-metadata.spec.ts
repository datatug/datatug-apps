import { describe, expect, it } from 'vitest';
import { validateSchemaMetadata } from './schema-metadata';
describe('bounded actual schema metadata', () => {
  it('preserves arbitrary engine namespaces and detaches descriptions', () => {
    const input = [
      {
        schema: 'public',
        name: 'vessels',
        kind: 'table' as const,
        columns: [
          {
            name: 'id',
            type: 'BIGINT',
            nullable: false,
            primaryKeyPosition: 1,
          },
        ],
      },
    ];
    const output = validateSchemaMetadata(input);
    expect(output).toEqual(input);
    input[0].columns[0].name = 'changed';
    expect(output[0].columns[0].name).toBe('id');
  });
  it.each([
    null,
    Array(129).fill({}),
    [{ schema: 'x', name: 'x', kind: 'table', columns: Array(1001).fill({}) }],
    [{ schema: 'x'.repeat(4097), name: 't', kind: 'table', columns: [] }],
    [
      {
        schema: 'public',
        name: 't',
        kind: 'table',
        columns: [
          {
            name: 'id',
            type: 'integer',
            nullable: false,
            primaryKeyPosition: -1,
          },
        ],
      },
    ],
  ])('rejects malformed or oversized metadata', (value) =>
    expect(() => validateSchemaMetadata(value)).toThrow('metadata'),
  );
});
