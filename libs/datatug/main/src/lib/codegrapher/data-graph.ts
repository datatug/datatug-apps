/** CodeGrapher data graph transport. Keep producer/receiver conformance fixtures identical. */
export const DATA_GRAPH_FORMAT = 'codegrapher-data-graph/v1' as const;
export const GRAPH_MAX_BYTES = 4 * 1024 * 1024;
export const GRAPH_MAX_NODES = 5000;
export const GRAPH_MAX_EDGES = 20000;
export type GraphKind = 'project' | 'database';
export type NodeKind =
  | 'project'
  | 'source'
  | 'environment'
  | 'query'
  | 'board'
  | 'check'
  | 'entity'
  | 'meaning'
  | 'table'
  | 'view';
export type EdgeKind = 'contains' | 'uses' | 'foreign key' | 'binding';
export interface GraphColumn {
  name: string;
  type?: string;
  nullable?: boolean;
  pkPosition?: number;
}
export interface DataGraphNode {
  id: string;
  kind: NodeKind;
  label: string;
  href?: string;
  columns?: GraphColumn[];
  primaryKey?: string[];
  definition?: { href: string; revision: string };
}
export interface DataGraphEdge {
  id: string;
  source: string;
  target: string;
  kind: EdgeKind;
  label: string;
  columns?: string[];
  referencedColumns?: (string | null)[];
}
export interface DataGraph {
  format: typeof DATA_GRAPH_FORMAT;
  kind: GraphKind;
  name: string;
  generatedAt: string;
  observedAt?: string;
  project: { id: string; provider: string; href: string; revision?: string };
  nodes: DataGraphNode[];
  edges: DataGraphEdge[];
  diagnostics: string[];
}
const obj = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v))
    throw new Error('Invalid graph object.');
  return v as Record<string, unknown>;
};
const str = (v: unknown): string => {
  if (typeof v !== 'string' || v.length > 20000)
    throw new Error('Invalid graph text.');
  return v;
};
const arr = (v: unknown, max: number): unknown[] => {
  if (!Array.isArray(v) || v.length > max)
    throw new Error('Graph list exceeds its limit of ' + max + ' items.');
  return v;
};
const strings = (v: unknown): string[] => arr(v, 2000).map(str);
const optionalText = (v: unknown): string | undefined =>
  v === undefined ? undefined : str(v);
const instant = (v: unknown): string => {
  const s = str(v);
  if (!/^\d{4}-\d{2}-\d{2}T/.test(s) || !Number.isFinite(Date.parse(s)))
    throw new Error('Invalid graph observation time.');
  return s;
};
export function dataTugHref(value: unknown): string {
  const url = new URL(str(value));
  const dev =
    typeof location !== 'undefined' &&
    ['localhost', '127.0.0.1'].includes(location.hostname) &&
    url.hostname === location.hostname &&
    url.protocol === 'http:';
  if (
    !(url.origin === 'https://datatug.app' || dev) ||
    url.username ||
    url.password ||
    !/^\/(project|store|space|spaces|graph-return)\//.test(url.pathname) ||
    url.hash
  )
    throw new Error('Graph navigation must use a DataTug project route.');
  for (const key of url.searchParams.keys())
    if (!['ref', 'branch', 'projectApi', 'env', 'schema', 'id'].includes(key))
      throw new Error('Unsupported graph navigation parameter.');
  return url.href;
}
/** A definition revision is useful only when its link addresses those exact bytes. */
export function meaningDefinitionHref(
  value: unknown,
  revision: string,
): string {
  const href = new URL(str(value));
  const parts = href.pathname.split('/');
  if (
    href.origin !== 'https://github.com' ||
    href.username ||
    href.password ||
    href.search ||
    !/^[a-f0-9]{40}$/.test(revision) ||
    parts.length < 6 ||
    !parts[1] ||
    !parts[2] ||
    parts[3] !== 'blob' ||
    parts[4] !== revision ||
    !parts[5]
  )
    throw new Error(
      'Meaning definitions must link to their declared immutable GitHub revision.',
    );
  return href.href;
}
export function parseDataGraph(value: unknown): DataGraph {
  const d = obj(value),
    p = obj(d['project']);
  if (
    d['format'] !== DATA_GRAPH_FORMAT ||
    !['project', 'database'].includes(str(d['kind']))
  )
    throw new Error('Unsupported data graph format.');
  const nodes = arr(d['nodes'], GRAPH_MAX_NODES).map((v): DataGraphNode => {
    const n = obj(v),
      kind = str(n['kind']) as NodeKind;
    if (
      ![
        'project',
        'source',
        'environment',
        'query',
        'board',
        'check',
        'entity',
        'meaning',
        'table',
        'view',
      ].includes(kind)
    )
      throw new Error('Unsupported graph node kind.');
    const node: DataGraphNode = {
      id: str(n['id']),
      kind,
      label: str(n['label']),
    };
    if (!node.id) throw new Error('Empty graph identity.');
    if (n['href'] !== undefined) node.href = dataTugHref(n['href']);
    if (n['definition'] !== undefined) {
      const definition = obj(n['definition']),
        revision = str(definition['revision']);
      node.definition = {
        href: meaningDefinitionHref(definition['href'], revision),
        revision,
      };
    }
    if (n['primaryKey'] !== undefined)
      node.primaryKey = strings(n['primaryKey']);
    if (n['columns'] !== undefined)
      node.columns = arr(n['columns'], 2000).map((v) => {
        const c = obj(v),
          result: GraphColumn = { name: str(c['name']) };
        if (c['type'] !== undefined) result.type = str(c['type']);
        if (c['nullable'] !== undefined) {
          if (typeof c['nullable'] !== 'boolean')
            throw new Error('Invalid column nullability.');
          result.nullable = c['nullable'];
        }
        if (c['pkPosition'] !== undefined) {
          if (!Number.isInteger(c['pkPosition']) || Number(c['pkPosition']) < 0)
            throw new Error('Invalid primary-key order.');
          result.pkPosition = Number(c['pkPosition']);
        }
        return result;
      });
    if (
      node.columns &&
      new Set(node.columns.map((c) => c.name)).size !== node.columns.length
    )
      throw new Error('Duplicate graph column.');
    return node;
  });
  const ids = new Set(nodes.map((n) => n.id));
  if (ids.size !== nodes.length)
    throw new Error('Duplicate graph node identity.');
  const edges = arr(d['edges'], GRAPH_MAX_EDGES).map((v): DataGraphEdge => {
    const e = obj(v),
      kind = str(e['kind']) as EdgeKind;
    if (!['contains', 'uses', 'foreign key', 'binding'].includes(kind))
      throw new Error('Unsupported graph relationship.');
    const edge: DataGraphEdge = {
      id: str(e['id']),
      source: str(e['source']),
      target: str(e['target']),
      kind,
      label: str(e['label']),
    };
    if (ids.has(edge.id)) throw new Error('Duplicate graph element identity.');
    if (!edge.id || !ids.has(edge.source) || !ids.has(edge.target))
      throw new Error('Unresolved graph relationship.');
    if (e['columns'] !== undefined) edge.columns = strings(e['columns']);
    if (e['referencedColumns'] !== undefined)
      edge.referencedColumns = arr(e['referencedColumns'], 2000).map((v) =>
        v === null ? null : str(v),
      );
    if (
      edge.referencedColumns &&
      edge.columns?.length !== edge.referencedColumns.length
    )
      throw new Error('Invalid foreign-key mapping.');
    return edge;
  });
  if (new Set(edges.map((e) => e.id)).size !== edges.length)
    throw new Error('Duplicate relationship identity.');
  const graph: DataGraph = {
    format: DATA_GRAPH_FORMAT,
    kind: d['kind'] as GraphKind,
    name: str(d['name']),
    generatedAt: instant(d['generatedAt']),
    project: {
      id: str(p['id']),
      provider: str(p['provider']),
      href: dataTugHref(p['href']),
      revision: optionalText(p['revision']),
    },
    nodes,
    edges,
    diagnostics: arr(d['diagnostics'], 10000).map(str),
  };
  if (d['observedAt'] !== undefined)
    graph.observedAt = instant(d['observedAt']);
  if (
    new TextEncoder().encode(JSON.stringify(graph)).byteLength > GRAPH_MAX_BYTES
  )
    throw new Error('Graph exceeds the 4 MiB limit.');
  return graph;
}
export function graphSnapshotText(graph: DataGraph): string {
  const text = JSON.stringify(parseDataGraph(graph)) + '\n';
  if (new TextEncoder().encode(text).byteLength > GRAPH_MAX_BYTES)
    throw new Error('Graph exceeds the 4 MiB limit.');
  return text;
}
export async function snapshotDigest(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(bytes), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}
export function publicGraphHref(source: string, sha256: string): string {
  const url = new URL(source);
  if (
    url.protocol !== 'https:' ||
    url.port ||
    url.username ||
    url.password ||
    !/^[a-f0-9]{64}$/.test(sha256)
  )
    throw new Error('Invalid public snapshot link.');
  return (
    'https://codegrapher.dev/datatug?source=' +
    encodeURIComponent(url.href) +
    '&sha256=' +
    sha256
  );
}
