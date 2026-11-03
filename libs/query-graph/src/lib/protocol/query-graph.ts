/** Shared, closed query-relationship wire contract. Keep logic/exports identical across canonical repository formatting; Conformance vectors must have identical canonical JSON. */
export const QUERY_GRAPH_FORMAT = 'codegrapher-query-graph/v1' as const;
export const QUERY_GRAPH_LIMITS = Object.freeze({
  bytes: 256 * 1024,
  nodes: 256,
  edges: 1024,
  scopes: 64,
  depth: 16,
  diagnostics: 64,
  identifier: 256,
});
export const QUERY_GRAPH_HEARTBEAT_MS = 5000;
export const QUERY_GRAPH_LEASE_MS = 15000;
export const QUERY_GRAPH_HANDSHAKE_MS = 30000;
export const QUERY_GRAPH_DIAGNOSTIC_CODES = [
  'unresolved-relation',
  'ambiguous-relation',
  'unresolved-import',
  'unsupported-construct',
  'schema-unavailable',
  'partial-analysis',
] as const;
export type QueryGraphDiagnosticCode =
  (typeof QUERY_GRAPH_DIAGNOSTIC_CODES)[number];
export interface QueryGraphScope {
  id: string;
  parentId?: string;
}
export interface QueryGraphNode {
  id: string;
  scopeId: string;
  kind: 'relation' | 'cte' | 'derived';
  name?: string;
  catalog?: string;
  schema?: string;
  alias?: string;
  relationKind?: 'table' | 'view' | 'unknown';
  resolution: 'resolved' | 'unresolved' | 'ambiguous';
}
export interface QueryGraphEdge {
  id: string;
  source: string;
  target: string;
  kind: 'join' | 'dependency' | 'declared-fk';
  provenance: 'query' | 'declared-schema';
  joinType?: 'inner' | 'left' | 'right' | 'full' | 'cross' | 'unknown';
}
export interface QueryGraphDiagnostic {
  code: QueryGraphDiagnosticCode;
  nodeIds?: string[];
}
export interface QueryGraph {
  format: typeof QUERY_GRAPH_FORMAT;
  analysisId: string;
  language: 'sql' | 'tugql';
  representation?: 'text' | 'yaml';
  dialect?: 'sqlite' | 'postgresql';
  status: 'complete' | 'partial';
  scopes: QueryGraphScope[];
  nodes: QueryGraphNode[];
  edges: QueryGraphEdge[];
  diagnostics: QueryGraphDiagnostic[];
}
export type QueryGraphMessage =
  | {
      type: 'codegrapher-query-ready' | 'codegrapher-query-connect';
      session: string;
    }
  | { type: 'codegrapher-query-graph'; session: string; graphText: string }
  | {
      type:
        | 'codegrapher-query-accepted'
        | 'codegrapher-query-heartbeat'
        | 'codegrapher-query-revoke';
      session: string;
      analysisId: string;
    };
/** Diagnostics must never echo rejected payloads or parser/source text. */
export class QueryGraphValidationError extends Error {
  constructor() {
    super('Invalid query relationship graph.');
  }
}
function invalid(): never {
  throw new QueryGraphValidationError();
}
function object(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return invalid();
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return invalid();
  for (const key of Reflect.ownKeys(value)) {
    const property = Object.getOwnPropertyDescriptor(value, key);
    if (
      typeof key !== 'string' ||
      !keys.includes(key) ||
      !property?.enumerable ||
      !('value' in property)
    )
      return invalid();
  }
  return value as Record<string, unknown>;
}
function list(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) return invalid();
  if (Reflect.ownKeys(value).length !== value.length + 1) return invalid();
  for (let i = 0; i < value.length; i++) {
    const property = Object.getOwnPropertyDescriptor(value, String(i));
    if (!property?.enumerable || !('value' in property)) return invalid();
  }
  return value;
}
function identifier(value: unknown): string {
  if (
    typeof value !== 'string' ||
    !value.length ||
    value.length > QUERY_GRAPH_LIMITS.identifier ||
    /[\p{Cc}\p{Cs}]/u.test(value)
  )
    return invalid();
  return value;
}
function identity(value: unknown): string {
  const id = identifier(value);
  if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(id)) return invalid();
  return id;
}
function choice<const T extends string>(
  value: unknown,
  choices: readonly T[],
): T {
  if (typeof value !== 'string' || !choices.includes(value as T))
    return invalid();
  return value as T;
}
function optionalIdentifiers(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
  keys: readonly string[],
): void {
  for (const key of keys)
    if (source[key] !== undefined) target[key] = identifier(source[key]);
}
export function validateQueryGraph(value: unknown): QueryGraph {
  const input = object(value, [
    'format',
    'analysisId',
    'language',
    'representation',
    'dialect',
    'status',
    'scopes',
    'nodes',
    'edges',
    'diagnostics',
  ]);
  if (
    input['format'] !== QUERY_GRAPH_FORMAT ||
    typeof input['analysisId'] !== 'string' ||
    !/^[a-f0-9]{32}$/.test(input['analysisId'])
  )
    return invalid();
  const language = choice(input['language'], ['sql', 'tugql']);
  const graph: QueryGraph = {
    format: QUERY_GRAPH_FORMAT,
    analysisId: input['analysisId'],
    language,
    status: choice(input['status'], ['complete', 'partial']),
    scopes: [],
    nodes: [],
    edges: [],
    diagnostics: [],
  };
  if (language === 'sql') {
    graph.dialect = choice(input['dialect'], ['sqlite', 'postgresql']);
    if (input['representation'] !== undefined) return invalid();
  } else {
    if (input['dialect'] !== undefined) return invalid();
    if (input['representation'] !== undefined)
      graph.representation = choice(input['representation'], ['text', 'yaml']);
  }
  const ids = new Set<string>();
  const unique = (id: string) => {
    if (ids.has(id)) return invalid();
    ids.add(id);
    return id;
  };
  graph.scopes = list(input['scopes'], QUERY_GRAPH_LIMITS.scopes).map(
    (value) => {
      const raw = object(value, ['id', 'parentId']),
        scope: QueryGraphScope = { id: unique(identity(raw['id'])) };
      if (raw['parentId'] !== undefined)
        scope.parentId = identity(raw['parentId']);
      return scope;
    },
  );
  if (!graph.scopes.length) return invalid();
  const scopes = new Map(graph.scopes.map((scope) => [scope.id, scope]));
  for (const scope of graph.scopes) {
    const visited = new Set<string>();
    let cursor: QueryGraphScope | undefined = scope;
    while (cursor) {
      if (visited.has(cursor.id) || visited.size >= QUERY_GRAPH_LIMITS.depth)
        return invalid();
      visited.add(cursor.id);
      if (cursor.parentId === undefined) break;
      cursor = scopes.get(cursor.parentId);
      if (!cursor) return invalid();
    }
  }
  graph.nodes = list(input['nodes'], QUERY_GRAPH_LIMITS.nodes).map((value) => {
    const raw = object(value, [
      'id',
      'scopeId',
      'kind',
      'name',
      'catalog',
      'schema',
      'alias',
      'relationKind',
      'resolution',
    ]);
    const node: QueryGraphNode = {
      id: unique(identity(raw['id'])),
      scopeId: identity(raw['scopeId']),
      kind: choice(raw['kind'], ['relation', 'cte', 'derived']),
      resolution: choice(raw['resolution'], [
        'resolved',
        'unresolved',
        'ambiguous',
      ]),
    };
    if (!scopes.has(node.scopeId)) return invalid();
    optionalIdentifiers(node as unknown as Record<string, unknown>, raw, [
      'name',
      'catalog',
      'schema',
      'alias',
    ]);
    if (
      node.kind === 'derived'
        ? node.name !== undefined
        : node.name === undefined
    )
      return invalid();
    if (
      node.kind !== 'relation' &&
      (node.catalog !== undefined ||
        node.schema !== undefined ||
        raw['relationKind'] !== undefined)
    )
      return invalid();
    if (raw['relationKind'] !== undefined)
      node.relationKind = choice(raw['relationKind'], [
        'table',
        'view',
        'unknown',
      ]);
    return node;
  });
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  graph.edges = list(input['edges'], QUERY_GRAPH_LIMITS.edges).map((value) => {
    const raw = object(value, [
      'id',
      'source',
      'target',
      'kind',
      'provenance',
      'joinType',
    ]);
    const edge: QueryGraphEdge = {
      id: unique(identity(raw['id'])),
      source: identity(raw['source']),
      target: identity(raw['target']),
      kind: choice(raw['kind'], ['join', 'dependency', 'declared-fk']),
      provenance: choice(raw['provenance'], ['query', 'declared-schema']),
    };
    if (!nodes.has(edge.source) || !nodes.has(edge.target)) return invalid();
    if (
      edge.provenance !==
      (edge.kind === 'declared-fk' ? 'declared-schema' : 'query')
    )
      return invalid();
    if (
      edge.kind === 'declared-fk' &&
      (nodes.get(edge.source)?.kind !== 'relation' ||
        nodes.get(edge.target)?.kind !== 'relation')
    )
      return invalid();
    if (edge.kind === 'join') {
      if (edge.source === edge.target) return invalid();
      edge.joinType = choice(raw['joinType'], [
        'inner',
        'left',
        'right',
        'full',
        'cross',
        'unknown',
      ]);
    } else if (raw['joinType'] !== undefined) return invalid();
    return edge;
  });
  graph.diagnostics = list(
    input['diagnostics'],
    QUERY_GRAPH_LIMITS.diagnostics,
  ).map((value) => {
    const raw = object(value, ['code', 'nodeIds']),
      diagnostic: QueryGraphDiagnostic = {
        code: choice(raw['code'], QUERY_GRAPH_DIAGNOSTIC_CODES),
      };
    if (raw['nodeIds'] !== undefined) {
      diagnostic.nodeIds = list(raw['nodeIds'], QUERY_GRAPH_LIMITS.nodes).map(
        identity,
      );
      if (
        new Set(diagnostic.nodeIds).size !== diagnostic.nodeIds.length ||
        diagnostic.nodeIds.some((id) => !nodes.has(id))
      )
        return invalid();
    }
    return diagnostic;
  });
  if (
    (graph.status === 'partial') !==
    graph.diagnostics.some(
      (diagnostic) => diagnostic.code === 'partial-analysis',
    )
  )
    return invalid();
  if (
    graph.status === 'complete' &&
    (graph.nodes.some((node) => node.resolution !== 'resolved') ||
      graph.diagnostics.length)
  )
    return invalid();
  if (
    new TextEncoder().encode(JSON.stringify(graph)).byteLength >
    QUERY_GRAPH_LIMITS.bytes
  )
    return invalid();
  return graph;
}
export function queryGraphText(value: unknown): string {
  return JSON.stringify(validateQueryGraph(value));
}
export function parseQueryGraphText(text: unknown): QueryGraph {
  if (
    typeof text !== 'string' ||
    text.length > QUERY_GRAPH_LIMITS.bytes ||
    new TextEncoder().encode(text).byteLength > QUERY_GRAPH_LIMITS.bytes
  )
    return invalid();
  try {
    return validateQueryGraph(JSON.parse(text));
  } catch {
    return invalid();
  }
}
/** Window/port messages share one closed envelope; no arbitrary source or error text fields. */
export function validateQueryGraphMessage(value: unknown): QueryGraphMessage {
  const input = object(value, ['type', 'session', 'graphText', 'analysisId']);
  const type = choice(input['type'], [
    'codegrapher-query-ready',
    'codegrapher-query-connect',
    'codegrapher-query-graph',
    'codegrapher-query-accepted',
    'codegrapher-query-heartbeat',
    'codegrapher-query-revoke',
  ]);
  const session = input['session'];
  if (typeof session !== 'string' || !/^[a-f0-9]{32}$/.test(session))
    return invalid();
  if (
    type === 'codegrapher-query-ready' ||
    type === 'codegrapher-query-connect'
  ) {
    object(value, ['type', 'session']);
    return { type, session };
  }
  if (type === 'codegrapher-query-graph') {
    object(value, ['type', 'session', 'graphText']);
    const graphText = input['graphText'];
    parseQueryGraphText(graphText);
    return { type, session, graphText: graphText as string };
  }
  object(value, ['type', 'session', 'analysisId']);
  const analysisId = input['analysisId'];
  if (typeof analysisId !== 'string' || !/^[a-f0-9]{32}$/.test(analysisId))
    return invalid();
  return { type, session, analysisId };
}
