import type { QueryDockSchemaTable } from './execution';
import { QueryDockRuntimeError } from './execution-errors';
import { assertUnicode } from './strict-json';
const fail = (): never => {
  throw new QueryDockRuntimeError(
    'engine',
    'Invalid schema metadata.',
    'protocol',
  );
};
export function validateSchemaMetadata(
  value: unknown,
): readonly QueryDockSchemaTable[] {
  if (!Array.isArray(value) || value.length > 128) return fail();
  let textBytes = 0;
  const text = (v: unknown): string => {
    if (typeof v !== 'string' || new TextEncoder().encode(v).length > 4096)
      return fail();
    assertUnicode(v);
    textBytes += new TextEncoder().encode(v).length;
    if (textBytes > 1024 * 1024) return fail();
    return v;
  };
  const tables = value.map((entry: unknown) => {
    if (!entry || typeof entry !== 'object') return fail();
    const table = entry as QueryDockSchemaTable;
    if (
      !['table', 'view'].includes(table.kind) ||
      !Array.isArray(table.columns) ||
      table.columns.length > 1000
    )
      return fail();
    return {
      schema: text(table.schema),
      name: text(table.name),
      kind: table.kind,
      columns: table.columns.map((column) => {
        if (
          !column ||
          typeof column !== 'object' ||
          typeof column.nullable !== 'boolean' ||
          !Number.isSafeInteger(column.primaryKeyPosition) ||
          column.primaryKeyPosition < 0
        )
          return fail();
        return {
          name: text(column.name),
          type: text(column.type),
          nullable: column.nullable,
          primaryKeyPosition: column.primaryKeyPosition,
        };
      }),
    };
  });
  if (new TextEncoder().encode(JSON.stringify(tables)).length > 1024 * 1024)
    return fail();
  return tables;
}
