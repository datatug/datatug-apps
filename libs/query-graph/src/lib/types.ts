import type { QueryGraph } from './protocol/query-graph';

export const QUERY_GRAPH_SOURCE_BYTES = 512 * 1024;
export const QUERY_GRAPH_CONTEXT_BYTES = 1024 * 1024;
export const QUERY_GRAPH_ANALYSIS_MS = 10_000;

export interface QueryGraphRelationName {
  readonly name: string;
  readonly schema?: string;
  readonly catalog?: string;
}

/** Already authorized structure only; no connection descriptors or field values. */
export interface QueryGraphSchemaContext {
  readonly tables: readonly (QueryGraphRelationName & {
    readonly kind: 'table' | 'view' | 'unknown';
    readonly foreignKeys?: readonly QueryGraphRelationName[];
  })[];
  readonly imports?: readonly {
    readonly name: string;
    readonly source: string;
    readonly representation?: 'text' | 'yaml';
  }[];
}

export interface QueryGraphInput {
  readonly language: 'sql' | 'tugql';
  readonly representation?: 'text' | 'yaml';
  readonly dialect?: string;
  readonly source: string;
  /** Opaque editor generation identity. Never copied into the graph. */
  readonly identity: string;
  readonly schemaContext?: QueryGraphSchemaContext;
}

export const QUERY_GRAPH_ERRORS = [
  'invalid-input',
  'input-limit',
  'invalid-source',
  'parser-rejected',
  'unsupported-language',
  'unsupported-dialect',
  'graph-limit',
  'analysis-timeout',
  'analysis-failed',
  'cancelled',
] as const;
export type QueryGraphErrorCode = (typeof QUERY_GRAPH_ERRORS)[number];

/** Safe codes only: parser errors may echo entire private source fragments. */
export type QueryGraphAnalysis =
  | { readonly status: 'ready'; readonly graph: QueryGraph }
  | { readonly status: 'error'; readonly code: QueryGraphErrorCode };

export class QueryGraphInputError extends Error {
  constructor(readonly code: QueryGraphErrorCode) {
    super(code);
  }
}

const record = (value: unknown): value is Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return (
    (prototype === Object.prototype || prototype === null) &&
    Reflect.ownKeys(value).every((key) => {
      const property = Object.getOwnPropertyDescriptor(value, key);
      return (
        typeof key === 'string' && !!property?.enumerable && 'value' in property
      );
    })
  );
};

function array(value: unknown): value is unknown[] {
  if (
    !Array.isArray(value) ||
    Reflect.ownKeys(value).length !== value.length + 1
  )
    return false;
  for (let i = 0; i < value.length; i++) {
    const property = Object.getOwnPropertyDescriptor(value, String(i));
    if (!property?.enumerable || !('value' in property)) return false;
  }
  return true;
}

function keys(
  value: Record<string, unknown>,
  allowed: readonly string[],
): void {
  if (Object.keys(value).some((key) => !allowed.includes(key)))
    throw new QueryGraphInputError('invalid-input');
}

function identifier(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 256 &&
    !/[\p{Cc}\p{Cs}]/u.test(value)
  );
}

/** Checks cloneable data before a parser sees it; unknown private fields fail closed. */
export function validateQueryGraphInput(value: unknown): QueryGraphInput {
  if (!record(value)) throw new QueryGraphInputError('invalid-input');
  if (value['language'] !== 'sql' && value['language'] !== 'tugql')
    throw new QueryGraphInputError('unsupported-language');
  keys(value, [
    'language',
    'representation',
    'dialect',
    'source',
    'identity',
    'schemaContext',
  ]);
  if (
    typeof value['source'] !== 'string' ||
    !identifier(value['identity']) ||
    (value['representation'] !== undefined &&
      value['representation'] !== 'text' &&
      value['representation'] !== 'yaml') ||
    (value['dialect'] !== undefined && !identifier(value['dialect']))
  )
    throw new QueryGraphInputError('invalid-input');
  if (
    value['source'].length > QUERY_GRAPH_SOURCE_BYTES ||
    new TextEncoder().encode(value['source']).length > QUERY_GRAPH_SOURCE_BYTES
  )
    throw new QueryGraphInputError('input-limit');
  const context = value['schemaContext'];
  if (context !== undefined) {
    if (!record(context)) throw new QueryGraphInputError('invalid-input');
    keys(context, ['tables', 'imports']);
    if (
      !array(context['tables']) ||
      context['tables'].length > 1000 ||
      (context['imports'] !== undefined &&
        (!array(context['imports']) || context['imports'].length > 64))
    )
      throw new QueryGraphInputError('invalid-input');
    const relation = (item: unknown, table: boolean): void => {
      if (!record(item)) throw new QueryGraphInputError('invalid-input');
      keys(
        item,
        table
          ? ['name', 'schema', 'catalog', 'kind', 'foreignKeys']
          : ['name', 'schema', 'catalog'],
      );
      if (
        !identifier(item['name']) ||
        (item['schema'] !== undefined && !identifier(item['schema'])) ||
        (item['catalog'] !== undefined && !identifier(item['catalog'])) ||
        (table &&
          item['kind'] !== 'table' &&
          item['kind'] !== 'view' &&
          item['kind'] !== 'unknown')
      )
        throw new QueryGraphInputError('invalid-input');
      if (table && item['foreignKeys'] !== undefined) {
        if (!array(item['foreignKeys']) || item['foreignKeys'].length > 256)
          throw new QueryGraphInputError('invalid-input');
        item['foreignKeys'].forEach((foreignKey) =>
          relation(foreignKey, false),
        );
      }
    };
    context['tables'].forEach((table) => relation(table, true));
    if (array(context['imports']))
      for (const item of context['imports']) {
        if (!record(item)) throw new QueryGraphInputError('invalid-input');
        keys(item, ['name', 'source', 'representation']);
        if (
          !identifier(item['name']) ||
          typeof item['source'] !== 'string' ||
          (item['representation'] !== undefined &&
            item['representation'] !== 'text' &&
            item['representation'] !== 'yaml')
        )
          throw new QueryGraphInputError('invalid-input');
        if (item['source'].length > QUERY_GRAPH_CONTEXT_BYTES)
          throw new QueryGraphInputError('input-limit');
      }
    if (
      new TextEncoder().encode(JSON.stringify(context)).length >
      QUERY_GRAPH_CONTEXT_BYTES
    )
      throw new QueryGraphInputError('input-limit');
  }
  return value as unknown as QueryGraphInput;
}
