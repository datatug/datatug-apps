import { parseTugQL, yamlToTugQL, type TugQLTree } from '@dalgo/core';
import { parseDocument, stringify } from 'yaml';
import type { QueryGraphNode } from './protocol/query-graph';
import { QueryGraphInputError } from './types';
import {
  QueryGraphProjection,
  object,
  items,
  joinType,
  type ProjectionScope,
} from './projection';

/** Public syntax conversion only: no schema resolver, executor or bound values. */
export function graphTugqlTree(
  source: string,
  representation: 'text' | 'yaml',
): TugQLTree {
  let text = source;
  if (representation === 'yaml') {
    try {
      const document = parseDocument(source, { uniqueKeys: true });
      if (document.errors.length)
        throw new QueryGraphInputError('invalid-source');
      const value = document.toJS({ maxAliasCount: 100 }) as unknown;
      const record = object(value);
      if (!record) throw new QueryGraphInputError('invalid-source');
      // Existing saved YAML also has a flat query form. The public converter
      // validates the wrapped query; this is not a separate YAML grammar.
      const yaml =
        record['format'] === undefined
          ? stringify({ format: 'tugqtree', version: 1, query: record })
          : source;
      const converted = yamlToTugQL(yaml);
      if (converted.source === undefined || converted.diagnostics.length)
        throw new QueryGraphInputError('invalid-source');
      text = converted.source;
    } catch {
      throw new QueryGraphInputError('invalid-source');
    }
  }
  try {
    const parsed = parseTugQL(text);
    if (parsed.diagnostics.length || !parsed.document.tree)
      throw new QueryGraphInputError('invalid-source');
    return parsed.document.tree;
  } catch {
    throw new QueryGraphInputError('invalid-source');
  }
}

export function projectTugql(graph: QueryGraphProjection): void {
  const activeImports = new Set<string>();
  const tree = graphTugqlTree(
    graph.input.source,
    graph.input.representation ?? 'text',
  );

  const body = (value: unknown, scope: ProjectionScope): QueryGraphNode[] => {
    const record = object(value);
    const query = object(record?.['query']);
    if (!record || !query) {
      graph.diagnostic('unsupported-construct');
      return [];
    }
    const definitions: {
      node: QueryGraphNode;
      value: Record<string, unknown>;
    }[] = [];
    for (const value of items(record['definitions'])) {
      const definition = object(value);
      if (!definition || typeof definition['name'] !== 'string') {
        graph.diagnostic('unsupported-construct');
        continue;
      }
      definitions.push({
        node: graph.definition(scope, definition['name']),
        value: definition,
      });
    }
    for (const definition of definitions) {
      if (definition.value['kind'] === 'cte') {
        body(definition.value['query'], graph.scope(scope)).forEach((source) =>
          graph.edge(definition.node.id, source.id, 'dependency'),
        );
      } else if (definition.value['kind'] === 'import') {
        const path = definition.value['path'];
        const available = (graph.input.schemaContext?.imports ?? []).filter(
          (item) => item.name === path,
        );
        if (
          typeof path !== 'string' ||
          available.length !== 1 ||
          activeImports.has(path)
        ) {
          definition.node.resolution =
            available.length > 1 ? 'ambiguous' : 'unresolved';
          graph.diagnostic('unresolved-import', [definition.node.id]);
          continue;
        }
        activeImports.add(path);
        try {
          const imported = graphTugqlTree(
            available[0].source,
            available[0].representation ?? 'text',
          );
          body(imported, graph.scope(scope, true)).forEach((source) =>
            graph.edge(definition.node.id, source.id, 'dependency'),
          );
        } catch (error) {
          if (
            error instanceof QueryGraphInputError &&
            error.code === 'graph-limit'
          )
            throw error;
          definition.node.resolution = 'unresolved';
          graph.diagnostic('unresolved-import', [definition.node.id]);
        } finally {
          activeImports.delete(path);
        }
      } else {
        definition.node.resolution = 'unresolved';
        graph.diagnostic('unsupported-construct', [definition.node.id]);
      }
    }

    const roots: QueryGraphNode[] = [];
    const relation = (value: unknown): QueryGraphNode | undefined => {
      const from = object(value);
      if (!from) {
        graph.diagnostic('unsupported-construct');
        return undefined;
      }
      const alias =
        typeof from['alias'] === 'string'
          ? from['alias']
          : typeof from['as'] === 'string'
            ? from['as']
            : undefined;
      let node: QueryGraphNode;
      if (from['query']) {
        node = graph.node(scope, {
          kind: 'derived',
          ...(alias ? { alias } : {}),
          resolution: 'resolved',
        });
        graph.alias(scope, alias, node);
        const nested = object(from['query']);
        const nestedBody = nested?.['from'] ? { query: nested } : nested;
        body(nestedBody, graph.scope(scope)).forEach((source) =>
          graph.edge(node.id, source.id, 'dependency'),
        );
      } else if (typeof from['name'] === 'string') {
        node = graph.relation(
          scope,
          {
            name: from['name'],
            ...(typeof from['schema'] === 'string'
              ? { schema: from['schema'] }
              : {}),
            ...(typeof from['database'] === 'string'
              ? { catalog: from['database'] }
              : {}),
          },
          alias,
        );
      } else {
        graph.diagnostic('unsupported-construct');
        return undefined;
      }
      roots.push(node);
      for (const value of items(from['joins'])) {
        const joined = object(value);
        const left = [...roots];
        const right = relation(joined?.['from']);
        if (!right || !joined) continue;
        const kind =
          joined['type'] === undefined ? 'inner' : joinType(joined['type']);
        if (kind === 'unknown')
          graph.diagnostic('unsupported-construct', [right.id]);
        const sources = new Map<string, QueryGraphNode>();
        const stack: unknown[] = [joined['on']];
        let steps = 0;
        while (stack.length) {
          if (++steps > 100_000) throw new QueryGraphInputError('graph-limit');
          const item = stack.pop();
          if (Array.isArray(item)) {
            stack.push(...item);
            continue;
          }
          const condition = object(item);
          if (!condition) continue;
          if (
            typeof condition['field'] === 'string' &&
            typeof condition['source'] === 'string'
          )
            graph
              .reference(scope, condition['source'])
              .filter((source) =>
                left.some((candidate) => candidate.id === source.id),
              )
              .forEach((source) => sources.set(source.id, source));
          stack.push(...Object.values(condition));
        }
        const participating =
          kind === 'cross'
            ? left
            : sources.size
              ? [...sources.values()]
              : left.length === 1
                ? left
                : [];
        if (!participating.length)
          graph.diagnostic('unsupported-construct', [right.id]);
        participating.forEach((source) =>
          graph.edge(source.id, right.id, 'join', kind),
        );
      }
      return node;
    };
    relation(query['from']);

    const expressions = Object.entries(query)
      .filter(([key]) => key !== 'from')
      .map(([, value]) => value);
    let steps = 0;
    while (expressions.length) {
      if (++steps > 100_000) throw new QueryGraphInputError('graph-limit');
      const item = expressions.pop();
      if (Array.isArray(item)) {
        expressions.push(...item);
        continue;
      }
      const expression = object(item);
      if (!expression) continue;
      const nested = object(expression['query']);
      if (nested) {
        const derived = graph.node(scope, {
          kind: 'derived',
          resolution: 'resolved',
        });
        body(
          nested['from'] ? { query: nested } : nested,
          graph.scope(scope),
        ).forEach((source) => graph.edge(derived.id, source.id, 'dependency'));
        roots.forEach((source) =>
          graph.edge(source.id, derived.id, 'dependency'),
        );
        roots.push(derived);
        continue;
      }
      if (
        typeof expression['field'] === 'string' &&
        typeof expression['source'] === 'string'
      )
        graph
          .reference(scope, expression['source'])
          .filter((source) => source.scopeId !== scope.id)
          .forEach((source) =>
            roots.forEach((root) =>
              graph.edge(root.id, source.id, 'dependency'),
            ),
          );
      expressions.push(...Object.values(expression));
    }
    return roots;
  };
  body(tree, graph.scope());
}
