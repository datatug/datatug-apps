import {
  QUERY_GRAPH_FORMAT,
  QUERY_GRAPH_LIMITS,
  validateQueryGraph,
  type QueryGraph,
  type QueryGraphNode,
  type QueryGraphEdge,
  type QueryGraphDiagnosticCode,
} from './protocol/query-graph';
import {
  QueryGraphInputError,
  type QueryGraphInput,
  type QueryGraphRelationName,
} from './types';

export interface ProjectionScope {
  readonly id: string;
  readonly depth: number;
  readonly parent?: ProjectionScope;
  readonly definitions: Map<string, QueryGraphNode>;
  readonly aliases: Map<string, QueryGraphNode[]>;
}

/** SQLite folds ASCII identifier bytes only; Unicode case pairs stay distinct. */
export function foldAsciiIdentifier(name: string): string {
  return name.replace(/[A-Z]/g, (letter) =>
    String.fromCharCode(letter.charCodeAt(0) + 32),
  );
}

/** Local builder only. Wire validation is shared byte-for-byte with CodeGrapher. */
export class QueryGraphProjection {
  readonly graph: QueryGraph;
  private readonly edgeKeys = new Set<string>();
  private readonly diagnosticKeys = new Set<string>();

  constructor(
    readonly input: QueryGraphInput,
    analysisId: string,
  ) {
    this.graph = {
      format: QUERY_GRAPH_FORMAT,
      analysisId,
      language: input.language,
      ...(input.language === 'sql'
        ? { dialect: input.dialect as 'sqlite' | 'postgresql' }
        : { representation: input.representation ?? 'text' }),
      status: 'complete',
      scopes: [],
      nodes: [],
      edges: [],
      diagnostics: [],
    };
  }

  key(name: string): string {
    return this.input.language === 'sql' && this.input.dialect === 'sqlite'
      ? foldAsciiIdentifier(name)
      : name;
  }

  equal(left: string | undefined, right: string | undefined): boolean {
    return left === undefined || right === undefined
      ? left === right
      : this.key(left) === this.key(right);
  }

  scope(parent?: ProjectionScope, isolate = false): ProjectionScope {
    if (
      this.graph.scopes.length >= QUERY_GRAPH_LIMITS.scopes ||
      (parent && parent.depth >= QUERY_GRAPH_LIMITS.depth)
    )
      throw new QueryGraphInputError('graph-limit');
    const id = `s${this.graph.scopes.length}`;
    this.graph.scopes.push({ id, ...(parent ? { parentId: parent.id } : {}) });
    return {
      id,
      depth: (parent?.depth ?? 0) + 1,
      ...(parent && !isolate ? { parent } : {}),
      definitions: new Map(isolate ? undefined : parent?.definitions),
      aliases: new Map(),
    };
  }

  node(
    scope: ProjectionScope,
    value: Omit<QueryGraphNode, 'id' | 'scopeId'>,
  ): QueryGraphNode {
    if (this.graph.nodes.length >= QUERY_GRAPH_LIMITS.nodes)
      throw new QueryGraphInputError('graph-limit');
    for (const item of [value.name, value.schema, value.catalog, value.alias])
      if (
        item !== undefined &&
        (!item.length ||
          item.length > QUERY_GRAPH_LIMITS.identifier ||
          /[\p{Cc}\p{Cs}]/u.test(item))
      )
        throw new QueryGraphInputError('graph-limit');
    const node = {
      id: `n${this.graph.nodes.length}`,
      scopeId: scope.id,
      ...value,
    };
    this.graph.nodes.push(node);
    if (node.resolution !== 'resolved') this.graph.status = 'partial';
    return node;
  }

  alias(
    scope: ProjectionScope,
    name: string | undefined,
    node: QueryGraphNode,
  ): void {
    if (!name) return;
    if (
      this.input.language === 'sql' &&
      this.input.dialect === 'postgresql' &&
      name !== name.toLowerCase()
    ) {
      node.resolution = 'unresolved';
      this.diagnostic('unsupported-construct', [node.id]);
      return;
    }
    const key = this.key(name),
      values = scope.aliases.get(key) ?? [];
    values.push(node);
    scope.aliases.set(key, values);
    if (values.length > 1) {
      values.forEach((item) => {
        item.resolution = 'ambiguous';
      });
      this.diagnostic(
        'ambiguous-relation',
        values.map((item) => item.id),
      );
    }
  }

  reference(scope: ProjectionScope, name: string): QueryGraphNode[] {
    const key = this.key(name);
    for (
      let current: ProjectionScope | undefined = scope;
      current;
      current = current.parent
    ) {
      const values = current.aliases.get(key);
      if (values) return values;
    }
    return [];
  }

  definition(
    scope: ProjectionScope,
    name: string,
    resolved = true,
  ): QueryGraphNode {
    const node = this.node(scope, {
      kind: 'cte',
      name,
      resolution: resolved ? 'resolved' : 'unresolved',
    });
    const key = this.key(name),
      prior = scope.definitions.get(key);
    if (prior?.scopeId === scope.id) {
      prior.resolution = 'ambiguous';
      node.resolution = 'ambiguous';
      this.diagnostic('ambiguous-relation', [prior.id, node.id]);
    }
    scope.definitions.set(key, node);
    return node;
  }

  relation(
    scope: ProjectionScope,
    name: QueryGraphRelationName,
    alias?: string,
    unsupportedQualification = false,
  ): QueryGraphNode {
    // A qualified relation can never bind an unqualified CTE of the same name.
    // This SQL AST does not consistently retain FROM-identifier quote evidence.
    // Uppercase PostgreSQL references therefore stay unresolved rather than
    // silently binding an unquoted name to a differently cased object.
    const uncertainCase =
      unsupportedQualification ||
      (this.input.language === 'sql' &&
        this.input.dialect === 'postgresql' &&
        [name.name, name.schema, name.catalog].some(
          (part) => part !== undefined && part !== part.toLowerCase(),
        ));
    const definition =
      !name.schema && !name.catalog && !uncertainCase
        ? scope.definitions.get(this.key(name.name))
        : undefined;
    if (definition) {
      const node = this.node(scope, {
        kind: 'cte',
        name: name.name,
        ...(alias ? { alias } : {}),
        resolution: definition.resolution,
      });
      this.edge(node.id, definition.id, 'dependency');
      this.alias(scope, alias ?? name.name, node);
      return node;
    }
    const matches = uncertainCase
      ? []
      : (this.input.schemaContext?.tables ?? []).filter(
          (table) =>
            this.equal(table.name, name.name) &&
            (name.schema === undefined ||
              this.equal(table.schema, name.schema)) &&
            (name.catalog === undefined ||
              this.equal(table.catalog, name.catalog)),
        );
    const resolved = matches.length === 1 ? matches[0] : undefined;
    const node = this.node(scope, {
      kind: 'relation',
      ...name,
      ...(alias ? { alias } : {}),
      ...(resolved?.schema && !name.schema ? { schema: resolved.schema } : {}),
      ...(resolved?.catalog && !name.catalog
        ? { catalog: resolved.catalog }
        : {}),
      relationKind: resolved?.kind ?? 'unknown',
      resolution: resolved
        ? 'resolved'
        : matches.length > 1
          ? 'ambiguous'
          : 'unresolved',
    });
    if (!resolved) {
      this.diagnostic(
        matches.length > 1 ? 'ambiguous-relation' : 'unresolved-relation',
        [node.id],
      );
      if (!this.input.schemaContext) this.diagnostic('schema-unavailable');
      if (uncertainCase) this.diagnostic('unsupported-construct', [node.id]);
    }
    this.alias(scope, alias ?? name.name, node);
    return node;
  }

  edge(
    source: string,
    target: string,
    kind: QueryGraphEdge['kind'],
    joinType?: QueryGraphEdge['joinType'],
  ): void {
    const key = `${source}:${target}:${kind}:${joinType ?? ''}`;
    if (this.edgeKeys.has(key)) return;
    if (this.graph.edges.length >= QUERY_GRAPH_LIMITS.edges)
      throw new QueryGraphInputError('graph-limit');
    this.edgeKeys.add(key);
    this.graph.edges.push({
      id: `e${this.graph.edges.length}`,
      source,
      target,
      kind,
      provenance: kind === 'declared-fk' ? 'declared-schema' : 'query',
      ...(joinType ? { joinType } : {}),
    });
  }

  diagnostic(code: QueryGraphDiagnosticCode, nodeIds?: string[]): void {
    const key = `${code}:${nodeIds?.join(',') ?? ''}`;
    if (this.diagnosticKeys.has(key)) return;
    if (this.graph.diagnostics.length >= QUERY_GRAPH_LIMITS.diagnostics)
      throw new QueryGraphInputError('graph-limit');
    this.diagnosticKeys.add(key);
    this.graph.diagnostics.push({
      code,
      ...(nodeIds?.length ? { nodeIds } : {}),
    });
    this.graph.status = 'partial';
  }

  finish(): QueryGraph {
    const relations = this.graph.nodes.filter(
      (node) => node.kind === 'relation' && node.resolution === 'resolved',
    );
    for (const source of relations) {
      const table = this.input.schemaContext?.tables.find(
        (item) =>
          this.equal(item.name, source.name) &&
          this.equal(item.schema, source.schema) &&
          this.equal(item.catalog, source.catalog),
      );
      for (const foreignKey of table?.foreignKeys ?? [])
        for (const target of relations) {
          if (source.id === target.id || source.scopeId !== target.scopeId)
            continue;
          if (
            this.equal(foreignKey.name, target.name) &&
            this.equal(foreignKey.schema ?? source.schema, target.schema) &&
            this.equal(foreignKey.catalog ?? source.catalog, target.catalog)
          )
            this.edge(source.id, target.id, 'declared-fk');
        }
    }
    if (this.graph.status === 'partial') this.diagnostic('partial-analysis');
    try {
      return validateQueryGraph(this.graph);
    } catch {
      throw new QueryGraphInputError('graph-limit');
    }
  }
}

export function object(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function items(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function joinType(
  value: unknown,
): NonNullable<QueryGraphEdge['joinType']> {
  if (typeof value !== 'string') return 'unknown';
  const kind = value.toLowerCase().replace(/\s+(?:outer\s+)?join$/, '');
  return ['inner', 'left', 'right', 'full', 'cross'].includes(kind)
    ? (kind as NonNullable<QueryGraphEdge['joinType']>)
    : 'unknown';
}
