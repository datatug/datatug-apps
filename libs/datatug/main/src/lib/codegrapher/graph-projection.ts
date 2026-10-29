import {
  DATA_GRAPH_FORMAT,
  DataGraph,
  DataGraphEdge,
  DataGraphNode,
  NodeKind,
  parseDataGraph,
  meaningDefinitionHref,
} from './data-graph';
import type { ITableFull } from '../models/definition/apis/database';
import type { OvdbDescriptor } from '../ovdb/ovdb-connection';
export interface GraphContext {
  id: string;
  name: string;
  href: string;
  provider: string;
  revision?: string;
  generatedAt: string;
}
export interface GraphAsset {
  kind: NodeKind;
  id: string;
  label: string;
  href?: string;
  uses?: { kind: NodeKind; id: string; binding?: boolean }[];
}
export interface StorageMeaning {
  id: string;
  label: string;
  definition: { href: string; revision: string };
  bindings: { schema: string; table: string; column?: string }[];
}
export interface StorageGraphInput {
  diagnostics?: readonly string[];
  storedCatalog?: boolean;
  metadataToken?: object;
  meanings?: readonly StorageMeaning[];
  source: string;
  environment: string;
  catalog: string;
  name: string;
  tables: readonly ITableFull[];
  tableHref: (schema: string, name: string, kind: string) => string;
  observedAt?: string;
}
export function graphIdentity(...components: string[]): string {
  return JSON.stringify(components);
}
export function projectGraph(
  context: GraphContext,
  assets: readonly GraphAsset[],
  diagnostics: string[],
): DataGraph {
  const root = graphIdentity(context.id, 'project'),
    id = (kind: NodeKind, path: string) =>
      graphIdentity(context.id, kind, path);
  const nodes: DataGraphNode[] = [
    { id: root, kind: 'project', label: context.name, href: context.href },
  ];
  const edges: DataGraphEdge[] = [];
  const seen = new Set([root]);
  for (const asset of assets) {
    const key = id(asset.kind, asset.id);
    if (seen.has(key)) continue;
    seen.add(key);
    nodes.push({
      id: key,
      kind: asset.kind,
      label: asset.label,
      ...(asset.href ? { href: asset.href } : {}),
    });
    edges.push({
      id: 'contains:' + key,
      source: root,
      target: key,
      kind: 'contains',
      label: 'contains',
    });
  }
  for (const asset of assets)
    for (const ref of asset.uses ?? []) {
      const target = id(ref.kind, ref.id),
        source = id(asset.kind, asset.id);
      if (!seen.has(target)) {
        diagnostics.push(
          'Unresolved declared relationship from ' + asset.label + '.',
        );
        continue;
      }
      const key = graphIdentity(
        source,
        target,
        ref.binding ? 'binding' : 'uses',
      );
      if (!edges.some((e) => e.id === key))
        edges.push({
          id: key,
          source,
          target,
          kind: ref.binding ? 'binding' : 'uses',
          label: ref.binding ? 'declared meaning' : 'declared reference',
        });
    }
  return parseDataGraph({
    format: DATA_GRAPH_FORMAT,
    kind: 'project',
    name: context.name,
    generatedAt: context.generatedAt,
    project: {
      id: context.id,
      provider: context.provider,
      href: context.href,
      revision: context.revision,
    },
    nodes,
    edges,
    diagnostics,
  });
}
export function storageGraph(
  context: GraphContext,
  input: StorageGraphInput,
  diagnostics: string[] = [],
): DataGraph {
  const id = (
    schema: string,
    name: string,
    kind: string,
    catalog = input.catalog,
  ) =>
    graphIdentity(
      context.id,
      input.source,
      input.environment,
      catalog,
      schema,
      kind,
      name,
    );
  diagnostics = [...diagnostics, ...(input.diagnostics ?? [])];
  const nodes: DataGraphNode[] = input.tables.map((table) => {
    const kind =
      table.type === 'view' || table.dbType === 'VIEW' ? 'view' : 'table';
    if (table.foreignKeys === undefined)
      diagnostics.push(
        'Foreign-key completeness is unknown for ' +
          table.schema +
          '.' +
          table.name +
          '.',
      );
    if (!table.columns)
      diagnostics.push(
        'Column and key detail is unavailable for ' +
          table.schema +
          '.' +
          table.name +
          '.',
      );
    const columns = table.columns?.map((col) => ({
      name: col.name,
      type: col.dbType,
      ...(col.isNullable === undefined ? {} : { nullable: col.isNullable }),
      ...(col.pkPosition === undefined ? {} : { pkPosition: col.pkPosition }),
    }));
    const primaryKey =
      table.primaryKey?.columns ??
      (columns?.some((c) => c.pkPosition !== undefined) ? columns : undefined)
        ?.filter((c) => (c.pkPosition ?? 0) > 0)
        .sort((a, b) => (a.pkPosition ?? 0) - (b.pkPosition ?? 0))
        .map((c) => c.name);
    return {
      id: id(table.schema, table.name, kind),
      kind,
      label: table.schema ? table.schema + '.' + table.name : table.name,
      href: input.tableHref(table.schema, table.name, kind),
      columns,
      primaryKey,
    };
  });
  const edges: DataGraphEdge[] = [];
  for (const table of input.tables)
    for (const fk of table.foreignKeys ?? []) {
      const target = id(
        fk.refTable.schema,
        fk.refTable.name,
        fk.refTable.type === 'view' ? 'view' : 'table',
        fk.refTable.catalog ?? input.catalog,
      );
      if (!nodes.some((n) => n.id === target)) {
        diagnostics.push(
          'An out-of-scope or unavailable foreign-key target was not included.',
        );
        continue;
      }
      const declared = (
        fk as typeof fk & { refColumns?: readonly (string | null)[] }
      ).refColumns;
      if (!declared)
        diagnostics.push(
          'Target-column mapping is unknown for ' + fk.name + '.',
        );
      edges.push({
        id: graphIdentity(
          'fk',
          id(
            table.schema,
            table.name,
            table.type === 'view' || table.dbType === 'VIEW' ? 'view' : 'table',
          ),
          fk.name,
        ),
        source: id(
          table.schema,
          table.name,
          table.type === 'view' || table.dbType === 'VIEW' ? 'view' : 'table',
        ),
        target,
        kind: 'foreign key',
        label: fk.name,
        columns: [...fk.columns],
        ...(declared ? { referencedColumns: [...declared] } : {}),
      });
    }
  for (const meaning of input.meanings ?? []) {
    const bound = meaning.bindings.flatMap((binding) => {
      const target = nodes.find(
        (n) =>
          n.id === id(binding.schema, binding.table, 'table') ||
          n.id === id(binding.schema, binding.table, 'view'),
      );
      if (
        !target ||
        (binding.column &&
          !target.columns?.some((c) => c.name === binding.column))
      ) {
        diagnostics.push('An unresolved meaning binding was omitted.');
        return [];
      }
      return [{ target, binding }];
    });
    if (!bound.length) continue;
    const key = graphIdentity(context.id, 'meaning', meaning.id);
    nodes.push({
      id: key,
      kind: 'meaning',
      label: meaning.label,
      definition: meaning.definition,
    });
    for (const { target, binding } of bound)
      edges.push({
        id: graphIdentity('binding', target.id, key, binding.column ?? ''),
        source: target.id,
        target: key,
        kind: 'binding',
        label: binding.column ?? 'declared entity',
      });
  }
  if (!input.observedAt) {
    const notice =
      'Schema observation time is unknown; a project revision does not establish database freshness.';
    if (diagnostics.length) diagnostics[0] = notice + ' ' + diagnostics[0];
    else diagnostics.push(notice);
  }
  return parseDataGraph({
    format: DATA_GRAPH_FORMAT,
    kind: 'database',
    name: input.name,
    generatedAt: context.generatedAt,
    observedAt: input.observedAt,
    project: {
      id: context.id,
      provider: context.provider,
      href: context.href,
      revision: context.revision,
    },
    nodes,
    edges,
    diagnostics,
  });
}
/** OVDB schema metadata only. Never call query/tugql or inspect row samples. */
export function descriptorTables(descriptor: OvdbDescriptor): ITableFull[] {
  const schemas = descriptor.schemas?.collections ?? {};
  return (descriptor.collections ?? Object.keys(schemas)).map((key) => {
    const table = schemas[key],
      columns = Object.entries(table?.fields ?? {}).map(([name, field]) => ({
        name,
        dbType: field.nativeType ?? field.declaredType ?? field.type ?? '',
        ...(field.nullable !== undefined
          ? { isNullable: field.nullable }
          : field.notNull !== undefined
            ? { isNullable: !field.notNull }
            : {}),
        ...(field.primaryKeyPosition !== undefined
          ? { pkPosition: field.primaryKeyPosition }
          : {}),
      }));
    return {
      schema:
        table?.source?.schema ??
        (descriptor.engine?.toLowerCase() === 'sqlite' ? 'main' : ''),
      name: table?.source?.name ?? key,
      dbType: 'BASE TABLE',
      ...(table?.fields ? { columns } : {}),
      ...(table?.primaryKey
        ? {
            primaryKey: { name: 'primary key', columns: [...table.primaryKey] },
          }
        : {}),
      foreignKeys: table?.foreignKeys?.map((fk, index) => {
        const target = schemas[fk.referencedTable];
        return {
          name: 'foreign key ' + (index + 1),
          columns: [...fk.columns],
          refTable: {
            schema:
              target?.source?.schema ??
              (descriptor.engine?.toLowerCase() === 'sqlite' ? 'main' : ''),
            name: target?.source?.name ?? fk.referencedTable,
          },
          refColumns: [...fk.referencedColumns],
        };
      }),
    };
  });
}
/** Read only declared queryId slots, traversing known board/check containers; never parse SQL text. */
export function declaredQueryIds(value: unknown, depth = 0): string[] {
  if (depth > 12)
    throw new Error('Declared references exceed the graph nesting limit.');
  if (!value || typeof value !== 'object') return [];
  if (Array.isArray(value))
    return value.flatMap((v) => declaredQueryIds(v, depth + 1));
  const o = value as Record<string, unknown>,
    result = typeof o['queryId'] === 'string' ? [o['queryId']] : [];
  for (const key of [
    'rows',
    'cards',
    'widget',
    'data',
    'sql',
    'sources',
    'source',
    'steps',
    'validators',
    'query',
  ])
    if (o[key]) result.push(...declaredQueryIds(o[key], depth + 1));
  return [...new Set(result)];
}

/** Explicit native-schema binding sidecar, read at the project's pinned revision. */
export function parseStorageMeanings(value: unknown): StorageMeaning[] {
  if (!value || typeof value !== 'object')
    throw new Error('Invalid schema meanings.');
  const d = value as { version?: unknown; meanings?: unknown };
  if (d.version !== 1 || !Array.isArray(d.meanings) || d.meanings.length > 1000)
    throw new Error('Unsupported schema meanings.');
  return d.meanings.map((value: unknown) => {
    const m = value as StorageMeaning;
    if (
      !m ||
      typeof m.id !== 'string' ||
      typeof m.label !== 'string' ||
      !m.definition ||
      typeof m.definition.href !== 'string' ||
      typeof m.definition.revision !== 'string' ||
      !Array.isArray(m.bindings) ||
      m.bindings.length > 2000
    )
      throw new Error('Invalid schema meaning.');
    const href = meaningDefinitionHref(
      m.definition.href,
      m.definition.revision,
    );
    return {
      id: m.id,
      label: m.label,
      definition: { href, revision: m.definition.revision },
      bindings: m.bindings.map((b) => {
        if (
          !b ||
          typeof b.schema !== 'string' ||
          typeof b.table !== 'string' ||
          (b.column !== undefined && typeof b.column !== 'string')
        )
          throw new Error('Invalid native binding.');
        return {
          schema: b.schema,
          table: b.table,
          ...(b.column === undefined ? {} : { column: b.column }),
        };
      }),
    };
  });
}
