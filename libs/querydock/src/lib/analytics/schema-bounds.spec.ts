import { describe, expect, it } from 'vitest';
import { validateSchemaMetadata } from '../schema-metadata';
import {
  ANALYTICS_SCHEMA_BYTES,
  BoundedAnalyticsSchema,
} from './schema-bounds';
const bytes = (value: unknown): number =>
  new TextEncoder().encode(JSON.stringify(value)).byteLength;
describe('analytics metadata producer bounds', () => {
  it('omits whole oversized UTF-8 fields without changing valid names', () => {
    const builder = new BoundedAnalyticsSchema();
    const oversized = '漢'.repeat(1366);
    const column = {
      name: 'id',
      type: 'INTEGER',
      nullable: false,
      primaryKeyPosition: 1,
    };
    builder.add('main', oversized, 'table', column);
    builder.add('main', 'kept', 'table', { ...column, name: oversized });
    builder.add('main', 'kept', 'table', { ...column, type: oversized });
    builder.add('main', 'kept', 'table', column);
    expect(builder.result()).toEqual({
      truncated: true,
      schema: [
        { schema: 'main', name: 'kept', kind: 'table', columns: [column] },
      ],
    });
    expect(validateSchemaMetadata(builder.result().schema)).toEqual(
      builder.result().schema,
    );
  });
  it('accounts for full serialized JSON overhead and escaping, not just raw text', () => {
    const builder = new BoundedAnalyticsSchema();
    const originalNames = new Set<string>();
    for (let t = 0; t < 6; t++)
      for (let c = 0; c < 100; c++) {
        const name = `c${c}_` + '\\\n"'.repeat(400);
        originalNames.add(name);
        builder.add('main', `t${t}`, 'table', {
          name,
          type: 'INTEGER',
          nullable: true,
          primaryKeyPosition: 0,
        });
      }
    const result = builder.result();
    expect(result.truncated).toBe(true);
    expect(bytes(result.schema)).toBeLessThanOrEqual(ANALYTICS_SCHEMA_BYTES);
    expect(validateSchemaMetadata(result.schema)).toEqual(result.schema);
    expect(result.schema.flatMap((table) => table.columns).length).toBeLessThan(
      600,
    );
    for (const table of result.schema)
      for (const column of table.columns)
        expect(originalNames.has(column.name)).toBe(true);
  });
});
