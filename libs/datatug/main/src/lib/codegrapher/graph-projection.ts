import {
  DATA_GRAPH_FORMAT,
  GRAPH_MAX_NODES,
  GRAPH_MAX_EDGES,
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
export interface StorageScope {
  /** Connection declaration identity, never a connection string. */
  source: string;
  environment: string;
  catalog: string;
}
export interface StorageTable extends ITableFull, Partial<StorageScope> {}
export interface StorageTableIdentity extends StorageScope {
  schema: string;
  name: string;
  kind: 'table' | 'view';
}
export interface StorageMeaningBinding extends Partial<StorageScope> {
  schema: string;
  table: string;
  column?: string;
}
export interface StorageMeaning {
  id: string;
  label: string;
  definition: { href: string; revision: string };
  bindings: StorageMeaningBinding[];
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
  tables: readonly StorageTable[];
  qualifiedTableHref?: (table: StorageTableIdentity) => string | undefined;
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
  if (
    input.tables.length > GRAPH_MAX_NODES ||
    (input.meanings?.length ?? 0) > GRAPH_MAX_NODES
  )
    throw new Error('Schema metadata exceeds the 5000-node limit.');
  const relationshipCount =
    input.tables.reduce(
      (total, table) => total + (table.foreignKeys?.length ?? 0),
      0,
    ) +
    (input.meanings ?? []).reduce(
      (total, meaning) => total + meaning.bindings.length,
      0,
    );
  if (relationshipCount > GRAPH_MAX_EDGES)
    throw new Error(
      'Declared schema relationships exceed the 20000-edge metadata limit.',
    );
  const scope = (value: Partial<StorageScope>): StorageScope => ({
    source: value.source ?? input.source,
    environment: value.environment ?? input.environment,
    catalog: value.catalog ?? input.catalog,
  });
  const kind = (table: ITableFull): 'table' | 'view' =>
    table.type === 'view' || table.dbType === 'VIEW' ? 'view' : 'table';
  const identity = (table: StorageTable): StorageTableIdentity => ({
    ...scope(table),
    schema: table.schema,
    name: table.name,
    kind: kind(table),
  });
  const id = (table: StorageTableIdentity): string =>
    graphIdentity(
      context.id,
      table.source,
      table.environment,
      table.catalog,
      table.schema,
      table.kind,
      table.name,
    );
  diagnostics = [...diagnostics, ...(input.diagnostics ?? [])];
  const nodes: DataGraphNode[] = input.tables.map((table) => {
    const address = identity(table);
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
    const local =
      address.source === input.source &&
      address.environment === input.environment &&
      address.catalog === input.catalog;
    const href = local
      ? input.tableHref(table.schema, table.name, address.kind)
      : input.qualifiedTableHref?.(address);
    const name = table.schema ? table.schema + '.' + table.name : table.name;
    return {
      id: id(address),
      kind: address.kind,
      label: local
        ? name
        : address.source +
          '/' +
          address.environment +
          '/' +
          address.catalog +
          ': ' +
          name,
      ...(href ? { href } : {}),
      columns,
      primaryKey,
    };
  });
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const edges: DataGraphEdge[] = [],
    edgeIds = new Set<string>();
  const addEdge = (edge: DataGraphEdge): void => {
    if (!edgeIds.has(edge.id)) {
      edgeIds.add(edge.id);
      edges.push(edge);
    }
  };
  for (const table of input.tables) {
    const address = identity(table);
    let ordinal = 0;
    for (const fk of table.foreignKeys ?? []) {
      ordinal++;
      const ref = fk.refTable as typeof fk.refTable & Partial<StorageScope>;
      const target = id({
        source: ref.source ?? address.source,
        environment: ref.environment ?? address.environment,
        catalog: ref.catalog ?? address.catalog,
        schema: ref.schema,
        name: ref.name,
        kind: ref.type === 'view' ? 'view' : 'table',
      });
      if (!byId.has(target)) {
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
      const name = fk.name || 'Foreign key ' + ordinal;
      addEdge({
        id: graphIdentity('fk', id(address), name),
        source: id(address),
        target,
        kind: 'foreign key',
        label: name,
        columns: [...fk.columns],
        ...(declared ? { referencedColumns: [...declared] } : {}),
      });
    }
  }
  for (const meaning of input.meanings ?? []) {
    const bound = meaning.bindings.flatMap((binding) => {
      const address = {
        ...scope(binding),
        schema: binding.schema,
        name: binding.table,
      };
      const target =
        byId.get(id({ ...address, kind: 'table' })) ??
        byId.get(id({ ...address, kind: 'view' }));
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
    if (nodes.length >= GRAPH_MAX_NODES)
      throw new Error('Schema graph exceeds the 5000-node limit.');
    const key = graphIdentity(context.id, 'meaning', meaning.id);
    nodes.push({
      id: key,
      kind: 'meaning',
      label: meaning.label,
      definition: meaning.definition,
    });
    for (const { target, binding } of bound)
      addEdge({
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
          (b.column !== undefined && typeof b.column !== 'string') ||
          ['source', 'environment', 'catalog'].some((key) => {
            const value = b[key as keyof StorageMeaningBinding];
            return value !== undefined && typeof value !== 'string';
          })
        )
          throw new Error('Invalid native binding.');
        return {
          schema: b.schema,
          table: b.table,
          ...(b.column === undefined ? {} : { column: b.column }),
          ...(b.source === undefined ? {} : { source: b.source }),
          ...(b.environment === undefined
            ? {}
            : { environment: b.environment }),
          ...(b.catalog === undefined ? {} : { catalog: b.catalog }),
        };
      }),
    };
  });
}
