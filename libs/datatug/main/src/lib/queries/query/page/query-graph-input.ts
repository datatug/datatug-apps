import type {
  QueryGraphInput,
  QueryGraphSchemaContext,
} from '@datatug/query-graph/core';
import {
  QueryType,
  type IQueryRequest,
  type ITextQueryRequest,
} from '../../../models/definition/query-def';
import type { OvdbDescriptor } from '../../../ovdb/ovdb-connection';

export function knownQueryGraphDialect(
  value: string | undefined,
): 'sqlite' | 'postgresql' | undefined {
  switch (value?.toLowerCase()) {
    case 'sqlite':
    case 'sqlite3':
      return 'sqlite';
    case 'postgres':
    case 'postgresql':
    case 'pgsql':
    case 'pg':
    case 'pglite':
      return 'postgresql';
    default:
      return undefined;
  }
}

/** Reads selected source only. An HTTP request is rejected before private fields. */
export function dataTugQueryGraphInput(options: {
  readonly request?: IQueryRequest;
  readonly identity: string;
  readonly representation: 'text' | 'yaml';
  readonly driver?: string;
  readonly fixtureStorage?: string;
  readonly runtimeEngine?: string;
  readonly target: 'project' | 'runtime' | 'browser-provider';
  readonly schemaContext?: QueryGraphSchemaContext;
}): QueryGraphInput | undefined {
  const request = options.request;
  if (
    !request ||
    (request.queryType !== QueryType.SQL &&
      request.queryType !== QueryType.TugQL)
  )
    return undefined;
  const source = (request as ITextQueryRequest).text;
  if (typeof source !== 'string') return undefined;
  const dialect =
    options.target === 'runtime'
      ? knownQueryGraphDialect(options.runtimeEngine)
      : options.target === 'browser-provider'
        ? undefined
        : options.fixtureStorage === 'sqlite'
          ? 'sqlite'
          : knownQueryGraphDialect(options.driver);
  return {
    identity: options.identity,
    source,
    language: request.queryType === QueryType.SQL ? 'sql' : 'tugql',
    ...(request.queryType === QueryType.SQL
      ? { dialect: dialect ?? 'unknown' }
      : { representation: options.representation }),
    ...(options.schemaContext ? { schemaContext: options.schemaContext } : {}),
  };
}

/** Already loaded descriptors only. No fetch, runtime handle or capability inference. */
export function ovdbQueryGraphSchema(
  descriptor: OvdbDescriptor,
): QueryGraphSchemaContext | undefined {
  const collections = descriptor.schemas?.collections;
  if (!collections) return undefined;
  const relation = (id: string) => {
    const source = collections[id]?.source;
    return {
      name: source?.name ?? id,
      ...(source?.schema ? { schema: source.schema } : {}),
    };
  };
  return {
    tables: Object.entries(collections).map(([id, collection]) => ({
      ...relation(id),
      kind: 'unknown' as const,
      ...(collection.foreignKeys?.length
        ? {
            foreignKeys: collection.foreignKeys.map((key) =>
              relation(key.referencedTable),
            ),
          }
        : {}),
    })),
  };
}
