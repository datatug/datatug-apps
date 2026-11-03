import type { QueryGraphNode } from './protocol/query-graph';
import { QueryGraphInputError } from './types';
import { normalizeGraphParameters } from './normalize-parameters';
import {
  QueryGraphProjection,
  object,
  items,
  joinType,
  foldAsciiIdentifier,
  type ProjectionScope,
} from './projection';

export interface GraphSqlParser {
  astify(
    source: string,
    options?: { parseOptions: { includeLocations: boolean } },
  ): unknown;
}

export async function loadGraphSqlParser(
  dialect: 'sqlite' | 'postgresql',
): Promise<GraphSqlParser> {
  const module =
    dialect === 'sqlite'
      ? await import('node-sql-parser/build/sqlite')
      : await import('node-sql-parser/build/postgresql');
  // Browser chunks can expose this trusted CommonJS package as default only.
  const namespace = module as {
    Parser?: new () => GraphSqlParser;
    default?: { Parser?: new () => GraphSqlParser };
  };
  const Parser =
    ('Parser' in namespace ? namespace.Parser : undefined) ??
    namespace.default?.Parser;
  if (typeof Parser !== 'function')
    throw new Error('SQL parser module is unavailable');
  return new Parser();
}

function name(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  const identifier = object(value);
  return typeof identifier?.['value'] === 'string'
    ? identifier['value']
    : undefined;
}

/** Projects checked SQL AST structure only. No SQL is prepared or evaluated. */
export function projectSql(
  graph: QueryGraphProjection,
  parser: GraphSqlParser,
): void {
  const dialect = graph.input.dialect;
  if (dialect !== 'sqlite' && dialect !== 'postgresql')
    throw new QueryGraphInputError('unsupported-dialect');
  let ast: unknown;
  try {
    ast = parser.astify(normalizeGraphParameters(graph.input.source, dialect), {
      parseOptions: { includeLocations: true },
    });
  } catch {
    throw new QueryGraphInputError('parser-rejected');
  }

  const statement = (
    value: unknown,
    scope: ProjectionScope,
  ): QueryGraphNode[] => {
    const query = object(value);
    if (!query || query['type'] !== 'select') {
      graph.diagnostic('unsupported-construct');
      return [];
    }
    const definitions: { node: QueryGraphNode; body: unknown }[] = [];
    for (const item of items(query['with'])) {
      const entry = object(item),
        rawName = entry?.['name'],
        cteName = name(rawName);
      if (!entry || !cteName) {
        graph.diagnostic('unsupported-construct');
        continue;
      }
      const identifier = object(rawName);
      const normalizedName =
        dialect === 'postgresql' && identifier?.['type'] === 'default'
          ? foldAsciiIdentifier(cteName)
          : cteName;
      definitions.push({
        node: graph.definition(scope, normalizedName),
        body: object(entry['stmt'])?.['ast'] ?? entry['stmt'],
      });
    }
    // Declare the whole lexical block before visiting bodies: recursion is an
    // ordinary dependency cycle; nested blocks inherit and can shadow it.
    for (const definition of definitions) {
      const roots = statement(definition.body, graph.scope(scope));
      roots.forEach((source) =>
        graph.edge(definition.node.id, source.id, 'dependency'),
      );
    }

    const roots: QueryGraphNode[] = [];
    const columnReferences = (value: unknown): QueryGraphNode[] => {
      const found = new Map<string, QueryGraphNode>();
      const stack = [value];
      let steps = 0;
      while (stack.length) {
        if (++steps > 100_000) throw new QueryGraphInputError('graph-limit');
        const item = stack.pop();
        if (Array.isArray(item)) {
          stack.push(...item);
          continue;
        }
        const record = object(item);
        if (!record || record['ast']) continue;
        if (record['type'] === 'column_ref') {
          const qualifier = name(record['table']);
          if (qualifier)
            graph
              .reference(scope, qualifier)
              .forEach((node) => found.set(node.id, node));
        }
        stack.push(...Object.values(record));
      }
      return [...found.values()];
    };

    for (const item of items(query['from'])) {
      const entry = object(item);
      if (!entry) {
        graph.diagnostic('unsupported-construct');
        continue;
      }
      const table = name(entry['table']),
        alias = name(entry['as']);
      let node: QueryGraphNode;
      if (table) {
        const database = name(entry['db']),
          schema = name(entry['schema']);
        node = graph.relation(
          scope,
          {
            name: table,
            ...(dialect === 'sqlite' && database ? { catalog: database } : {}),
            ...(dialect === 'postgresql' && database
              ? { schema: database }
              : {}),
          },
          alias,
          schema !== undefined,
        );
      } else {
        const nested = object(entry['expr'])?.['ast'];
        node = graph.node(scope, {
          kind: 'derived',
          ...(alias ? { alias } : {}),
          resolution: nested ? 'resolved' : 'unresolved',
        });
        graph.alias(scope, alias, node);
        if (nested)
          statement(nested, graph.scope(scope)).forEach((source) =>
            graph.edge(node.id, source.id, 'dependency'),
          );
        else graph.diagnostic('unsupported-construct', [node.id]);
      }
      if (roots.length) {
        const kind = entry['join'] ? joinType(entry['join']) : 'cross';
        if (kind === 'unknown')
          graph.diagnostic('unsupported-construct', [node.id]);
        const references = columnReferences(entry['on']);
        const left = references.filter((ref) =>
          roots.some((source) => source.id === ref.id),
        );
        const sources =
          kind === 'cross'
            ? roots
            : left.length
              ? left
              : roots.length === 1
                ? roots
                : [];
        if (!sources.length)
          graph.diagnostic('unsupported-construct', [node.id]);
        sources.forEach((source) =>
          graph.edge(source.id, node.id, 'join', kind),
        );
      }
      roots.push(node);
    }

    // Walk expression containers, stopping at each nested query. This retains
    // scalar/EXISTS dependencies without copying predicates or literal values.
    const expressions = [
      ...Object.entries(query)
        .filter(([key]) => !['from', 'with', '_next', 'loc'].includes(key))
        .map(([, value]) => value),
      // Derived FROM bodies were projected above. JOIN ON expressions still
      // need the nested-query walk; scanning all FROM would duplicate bodies.
      ...items(query['from']).map((entry) => object(entry)?.['on']),
    ];
    let steps = 0;
    while (expressions.length) {
      if (++steps > 100_000) throw new QueryGraphInputError('graph-limit');
      const item = expressions.pop();
      if (Array.isArray(item)) {
        expressions.push(...item);
        continue;
      }
      const record = object(item);
      if (!record) continue;
      if (record['ast']) {
        const derived = graph.node(scope, {
          kind: 'derived',
          resolution: 'resolved',
        });
        const nestedRoots = statement(record['ast'], graph.scope(scope));
        nestedRoots.forEach((source) =>
          graph.edge(derived.id, source.id, 'dependency'),
        );
        roots.forEach((source) =>
          graph.edge(source.id, derived.id, 'dependency'),
        );
        roots.push(derived);
        continue;
      }
      if (record['type'] === 'column_ref') {
        const qualifier = name(record['table']);
        if (qualifier)
          for (const referenced of graph.reference(scope, qualifier))
            if (referenced.scopeId !== scope.id)
              roots.forEach((source) =>
                graph.edge(source.id, referenced.id, 'dependency'),
              );
      }
      expressions.push(...Object.values(record));
    }
    if (query['_next'])
      roots.push(...statement(query['_next'], graph.scope(scope)));
    return roots;
  };
  if (Array.isArray(ast))
    ast.forEach((query) => statement(query, graph.scope()));
  else statement(ast, graph.scope());
}
