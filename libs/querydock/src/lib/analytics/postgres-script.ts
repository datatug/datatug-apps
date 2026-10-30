import type { ParseResult } from '@pgsql/parser/v18';
import type { QueryDockBoundQuery } from '../parameters';
import { QueryDockRuntimeError } from '../execution-errors';
export type PostgresParser = (sql: string) => Promise<ParseResult>;
export interface PostgresStatement {
  sql: string;
  values: QueryDockBoundQuery['values'];
  kind: string;
}
const encoder = new TextEncoder(),
  decoder = new TextDecoder('utf-8', { fatal: true });
const schemaNodes = new Set([
  'CreateStmt',
  'CreateSchemaStmt',
  'ViewStmt',
  'IndexStmt',
  'CreateSeqStmt',
  'CreateEnumStmt',
  'AlterTableStmt',
  'AlterSeqStmt',
  'CompositeTypeStmt',
  'CreateDomainStmt',
  'AlterDomainStmt',
  'CreateTableAsStmt',
  'DropStmt',
]);
/** Uses PostgreSQL 18's real parser, including SQL-standard function bodies and quoted semicolons. */
export async function postgresStatements(
  sql: string,
  parse: PostgresParser,
  values: QueryDockBoundQuery['values'] = [],
  schemaOnly = false,
): Promise<PostgresStatement[]> {
  const tree = await parse(sql),
    bytes = encoder.encode(sql);
  return (tree.stmts ?? []).map((raw) => {
    const kind = Object.keys(raw.stmt ?? {})[0];
    if (!kind || (schemaOnly && !schemaNodes.has(kind)))
      throw new QueryDockRuntimeError(
        'schema',
        'Schema accepts database object DDL only.',
        'query',
      );
    const start = raw.stmt_location ?? 0,
      end = raw.stmt_len ? start + raw.stmt_len : bytes.length;
    const refs = new Map<number, number>();
    const stack: unknown[] = [raw.stmt];
    while (stack.length) {
      const value = stack.pop();
      if (!value || typeof value !== 'object') continue;
      const object = value as Record<string, unknown>;
      if (object['CreateExtensionStmt'] || object['LoadStmt'])
        throw new QueryDockRuntimeError(
          'query',
          'PostgreSQL extension loading is unavailable.',
          'query',
        );
      const ref = object['ParamRef'];
      if (ref && typeof ref === 'object') {
        const data = ref as { number?: unknown; location?: unknown };
        if (
          typeof data.number !== 'number' ||
          typeof data.location !== 'number' ||
          !Number.isSafeInteger(data.number) ||
          data.number < 1 ||
          data.number > values.length
        )
          throw new QueryDockRuntimeError(
            'parameters',
            'Invalid PostgreSQL binding index.',
            'parameters',
          );
        refs.set(data.location, data.number);
      }
      stack.push(...Object.values(object));
    }
    const selected = new Map<number, number>(),
      bindings: (string | number | boolean | null)[] = [];
    let text = '',
      offset = start;
    for (const [location, number] of [...refs].sort((a, b) => a[0] - b[0])) {
      const source = `$${number}`;
      if (
        location < offset ||
        location + source.length > end ||
        decoder.decode(bytes.subarray(location, location + source.length)) !==
          source
      )
        throw new QueryDockRuntimeError(
          'engine',
          'PostgreSQL parser supplied an invalid binding offset.',
          'engine',
        );
      if (!selected.has(number)) {
        selected.set(number, bindings.length + 1);
        bindings.push(values[number - 1]);
      }
      text +=
        decoder.decode(bytes.subarray(offset, location)) +
        `$${selected.get(number)}`;
      offset = location + source.length;
    }
    return {
      sql: text + decoder.decode(bytes.subarray(offset, end)),
      values: bindings,
      kind,
    };
  });
}
