import { describe, expect, it, vi } from 'vitest';
import { tugqlToYaml } from '@dalgo/core';
import { analyzeQueryGraph } from './analyze';
import { QUERY_GRAPH_SOURCE_BYTES, type QueryGraphInput } from './types';
import type { QueryGraph } from './protocol/query-graph';
import { validateQueryGraph } from './protocol/query-graph';

const analysisId = 'a'.repeat(32);
const sql = (source: string, dialect = 'sqlite'): QueryGraphInput => ({
  language: 'sql',
  dialect,
  source,
  identity: 'draft-generation-1',
});
const text = (source: string): QueryGraphInput => ({
  language: 'tugql',
  source,
  identity: 'draft-generation-1',
});
async function ready(input: QueryGraphInput): Promise<QueryGraph> {
  const result = await analyzeQueryGraph(input, analysisId);
  expect(result.status).toBe('ready');
  if (result.status !== 'ready') throw new Error('Expected graph');
  expect(validateQueryGraph(result.graph)).toEqual(result.graph);
  return result.graph;
}

describe('real parser-only query graph analysis', () => {
  it('resolves an authorized relation without inventing its physical table/view kind', async () => {
    const graph = await ready({
      ...sql('SELECT * FROM admitted_relation'),
      schemaContext: {
        tables: [{ name: 'admitted_relation', kind: 'unknown' }],
      },
    });
    expect(graph.status).toBe('complete');
    expect(graph.nodes[0]).toMatchObject({
      name: 'admitted_relation',
      resolution: 'resolved',
      relationKind: 'unknown',
    });
  });
  it.each(['sqlite', 'postgresql'])(
    'retains a qualified scoped join without values in %s',
    async (dialect) => {
      const graph = await ready({
        ...sql(
          "SELECT a.id FROM artist a LEFT JOIN album b ON a.id = b.artist_id WHERE a.id >= :minimum AND b.title != 'private-literal-canary'",
          dialect,
        ),
        schemaContext: {
          tables: [
            { name: 'artist', kind: 'table' },
            { name: 'album', kind: 'view', foreignKeys: [{ name: 'artist' }] },
          ],
        },
      });
      expect(graph.status).toBe('complete');
      expect(
        graph.nodes.map(({ name, alias, relationKind }) => ({
          name,
          alias,
          relationKind,
        })),
      ).toEqual([
        { name: 'artist', alias: 'a', relationKind: 'table' },
        { name: 'album', alias: 'b', relationKind: 'view' },
      ]);
      expect(graph.edges).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            kind: 'join',
            provenance: 'query',
            joinType: 'left',
            source: 'n0',
            target: 'n1',
          }),
          expect.objectContaining({
            kind: 'declared-fk',
            provenance: 'declared-schema',
            source: 'n1',
            target: 'n0',
          }),
        ]),
      );
      expect(JSON.stringify(graph)).not.toMatch(
        /private-literal-canary|minimum|SELECT|artist_id/,
      );
    },
  );

  it('keeps self-join occurrences distinct and reports missing schema honestly', async () => {
    const graph = await ready(
      sql(
        'SELECT p.id FROM people p LEFT JOIN people manager ON manager.id = p.manager_id',
      ),
    );
    expect(
      graph.nodes.map(({ id, name, alias }) => ({ id, name, alias })),
    ).toEqual([
      { id: 'n0', name: 'people', alias: 'p' },
      { id: 'n1', name: 'people', alias: 'manager' },
    ]);
    expect(graph.status).toBe('partial');
    expect(graph.diagnostics).toContainEqual({ code: 'schema-unavailable' });
    expect(graph.diagnostics).toContainEqual({ code: 'partial-analysis' });
    expect(graph.edges).toHaveLength(1);
  });

  it('binds shadowed CTE occurrences to their own definition scope', async () => {
    const graph = await ready(
      sql(
        'WITH q AS (SELECT id FROM outer_table) SELECT * FROM q WHERE EXISTS (WITH q AS (SELECT id FROM inner_table) SELECT * FROM q)',
      ),
    );
    const ctes = graph.nodes.filter(
      (node) => node.kind === 'cte' && node.name === 'q',
    );
    expect(ctes).toHaveLength(4);
    const bindings = graph.edges.filter(
      (edge) =>
        ctes.some((node) => node.id === edge.source) &&
        ctes.some((node) => node.id === edge.target),
    );
    expect(bindings).toHaveLength(2);
    expect(new Set(bindings.map((edge) => edge.target)).size).toBe(2);
    for (const edge of bindings)
      expect(graph.nodes.find((node) => node.id === edge.source)?.scopeId).toBe(
        graph.nodes.find((node) => node.id === edge.target)?.scopeId,
      );
  });

  it('permits recursive dependencies while the scope-parent tree stays acyclic', async () => {
    const graph = await ready(
      sql(
        'WITH RECURSIVE chain(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM chain WHERE n < 3) SELECT * FROM chain',
      ),
    );
    expect(
      graph.nodes.filter(
        (node) => node.kind === 'cte' && node.name === 'chain',
      ),
    ).toHaveLength(3);
    expect(
      graph.edges.some((edge) =>
        graph.edges.some(
          (reverse) =>
            reverse.source === edge.target && reverse.target === edge.source,
        ),
      ),
    ).toBe(true);
    expect(validateQueryGraph(graph)).toEqual(graph);
  });

  it('never resolves a qualified table through an unqualified same-named CTE', async () => {
    const graph = await ready({
      ...sql('WITH q AS (SELECT id FROM source_a) SELECT * FROM main.q'),
      schemaContext: {
        tables: [{ name: 'q', catalog: 'main', kind: 'table' }],
      },
    });
    const qualified = graph.nodes.find((node) => node.catalog === 'main');
    expect(qualified).toMatchObject({
      kind: 'relation',
      name: 'q',
      resolution: 'resolved',
    });
    expect(graph.edges.some((edge) => edge.source === qualified?.id)).toBe(
      false,
    );
  });

  it('keeps PostgreSQL quote/case uncertainty explicit instead of binding another object', async () => {
    const graph = await ready({
      ...sql(
        'WITH "MyCase" AS (SELECT 1) SELECT * FROM "MyCase"',
        'postgresql',
      ),
      schemaContext: {
        tables: [
          { name: 'MyCase', kind: 'table' },
          { name: 'mycase', kind: 'view' },
        ],
      },
    });
    expect(
      graph.nodes.some(
        (node) => node.name === 'MyCase' && node.resolution === 'unresolved',
      ),
    ).toBe(true);
    expect(
      graph.diagnostics.some((item) => item.code === 'unsupported-construct'),
    ).toBe(true);
    expect(graph.status).toBe('partial');
  });

  it('retains derived and correlated scalar query dependencies', async () => {
    const graph = await ready(
      sql(
        'SELECT x.id, (SELECT max(c.n) FROM child c WHERE c.parent_id = x.id) FROM (SELECT id FROM parent) x',
      ),
    );
    expect(graph.nodes.filter((node) => node.kind === 'derived')).toHaveLength(
      2,
    );
    expect(
      graph.nodes
        .filter((node) => node.kind === 'relation')
        .map((node) => node.name)
        .sort(),
    ).toEqual(['child', 'parent']);
    expect(graph.scopes).toHaveLength(3);
    expect(
      graph.edges.filter((edge) => edge.kind === 'dependency').length,
    ).toBeGreaterThanOrEqual(4);
  });

  it.each(['sqlite', 'postgresql'])(
    'includes unknown relations inside JOIN ON subqueries in %s',
    async (dialect) => {
      const graph = await ready({
        ...sql(
          'SELECT a.id FROM a JOIN b ON b.id = (SELECT max(c.id) FROM c)',
          dialect,
        ),
        schemaContext: {
          tables: [
            { name: 'a', kind: 'table' },
            { name: 'b', kind: 'table' },
          ],
        },
      });
      const nested = graph.nodes.find((node) => node.name === 'c');
      const derived = graph.nodes.find((node) => node.kind === 'derived');
      expect(nested).toMatchObject({
        kind: 'relation',
        resolution: 'unresolved',
      });
      expect(
        graph.nodes
          .filter((node) => node.kind === 'relation')
          .map((node) => node.name)
          .sort(),
      ).toEqual(['a', 'b', 'c']);
      expect(graph.status).toBe('partial');
      expect(graph.diagnostics).toContainEqual({
        code: 'unresolved-relation',
        nodeIds: [nested?.id],
      });
      expect(graph.edges).toContainEqual(
        expect.objectContaining({
          kind: 'dependency',
          source: derived?.id,
          target: nested?.id,
        }),
      );
      expect(
        graph.edges.some(
          (edge) => edge.kind === 'dependency' && edge.target === derived?.id,
        ),
      ).toBe(true);
    },
  );

  it('walks ON subqueries without duplicating an already projected derived FROM body', async () => {
    const graph = await ready({
      ...sql(
        'SELECT a.id FROM (SELECT id FROM a) a JOIN b ON b.id = (SELECT max(c.id) FROM c)',
      ),
      schemaContext: {
        tables: ['a', 'b', 'c'].map((name) => ({
          name,
          kind: 'table' as const,
        })),
      },
    });
    expect(
      graph.nodes
        .filter((node) => node.kind === 'relation')
        .map((node) => node.name)
        .sort(),
    ).toEqual(['a', 'b', 'c']);
    expect(graph.nodes.filter((node) => node.kind === 'derived')).toHaveLength(
      2,
    );
    expect(graph.scopes).toHaveLength(3);
    expect(graph.status).toBe('complete');
  });

  it('keeps SQLite non-ASCII case pairs distinct for tables, CTEs and aliases', async () => {
    const unknown = await ready({
      ...sql('SELECT * FROM "Ä"'),
      schemaContext: { tables: [{ name: 'ä', kind: 'table' }] },
    });
    expect(unknown.nodes).toEqual([
      expect.objectContaining({ name: 'Ä', resolution: 'unresolved' }),
    ]);
    expect(unknown.status).toBe('partial');
    const known = await ready({
      ...sql('SELECT * FROM "Ä"'),
      schemaContext: {
        tables: [
          { name: 'Ä', kind: 'table' },
          { name: 'ä', kind: 'view' },
        ],
      },
    });
    expect(known.nodes).toEqual([
      expect.objectContaining({
        name: 'Ä',
        resolution: 'resolved',
        relationKind: 'table',
      }),
    ]);
    expect(known.status).toBe('complete');
    const cte = await ready(sql('WITH "Ä" AS (SELECT 1) SELECT * FROM "ä"'));
    expect(cte.nodes).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'cte', name: 'Ä' }),
        expect.objectContaining({
          kind: 'relation',
          name: 'ä',
          resolution: 'unresolved',
        }),
      ]),
    );
    expect(cte.edges).toEqual([]);
    const aliases = await ready({
      ...sql(
        'SELECT * FROM source_a AS "Ä" JOIN source_b AS "ä" ON "Ä".id = "ä".id',
      ),
      schemaContext: {
        tables: [
          { name: 'source_a', kind: 'table' },
          { name: 'source_b', kind: 'table' },
        ],
      },
    });
    expect(aliases.nodes.map((node) => node.alias)).toEqual(['Ä', 'ä']);
    expect(aliases.status).toBe('complete');
    expect(aliases.edges).toHaveLength(1);
  });

  it('uses SQLite ASCII equality consistently when enriching FK qualifiers', async () => {
    const graph = await ready({
      ...sql(
        'SELECT * FROM MAIN.child c JOIN main.PARENT p ON p.id = c.parent_id',
      ),
      schemaContext: {
        tables: [
          {
            name: 'CHILD',
            catalog: 'main',
            kind: 'table',
            foreignKeys: [{ name: 'parent', catalog: 'MAIN' }],
          },
          { name: 'parent', catalog: 'MAIN', kind: 'table' },
        ],
      },
    });
    expect(graph.status).toBe('complete');
    const child = graph.nodes.find((node) => node.alias === 'c'),
      parent = graph.nodes.find((node) => node.alias === 'p');
    expect(graph.edges).toContainEqual(
      expect.objectContaining({
        kind: 'declared-fk',
        source: child?.id,
        target: parent?.id,
      }),
    );
  });

  it.each(['sqlite', 'postgresql'])(
    'accepts repeated and unbound marker styles in %s without any parameter input',
    async (dialect) => {
      const graph = await ready(
        sql(
          'SELECT * FROM source_a WHERE id >= :minimum AND id < :minimum + @count AND id != $excluded',
          dialect,
        ),
      );
      expect(graph.nodes.map((node) => node.name)).toEqual(['source_a']);
      expect(JSON.stringify(graph)).not.toMatch(/minimum|count|excluded/);
    },
  );

  it('uses the same schema-free TugQL authoring tree for text and versioned YAML', async () => {
    const source =
      'parameters (\n  @Minimum integer required\n)\nwith Recent as (\n  from Invoice as i\n  select i.InvoiceId, i.CustomerId\n)\nfrom Recent as r\njoin Customer as c\n  on r.CustomerId = c.CustomerId\nwhere r.InvoiceId >= @Minimum\nselect r.InvoiceId\n';
    const converted = tugqlToYaml(source);
    expect(converted.diagnostics).toEqual([]);
    expect(converted.yaml).toBeTypeOf('string');
    const fromText = await ready(text(source));
    const fromYaml = await ready({
      ...text(converted.yaml ?? ''),
      representation: 'yaml',
    });
    expect(fromYaml).toEqual({ ...fromText, representation: 'yaml' });
    expect(fromText.nodes.filter((node) => node.kind === 'cte')).toHaveLength(
      2,
    );
    expect(fromText.diagnostics).toContainEqual({ code: 'schema-unavailable' });
    expect(JSON.stringify(fromYaml)).not.toMatch(
      /Minimum|parameters|InvoiceId/,
    );
  });

  it('accepts existing flat authored YAML without requiring a catalog', async () => {
    const graph = await ready({
      ...text(
        'from:\n  name: Artist\n  alias: a\nlimit: 10\ncolumns:\n  - field: ArtistId\n    source: a\n',
      ),
      representation: 'yaml',
    });
    expect(graph.nodes).toEqual([
      expect.objectContaining({
        kind: 'relation',
        name: 'Artist',
        alias: 'a',
        resolution: 'unresolved',
      }),
    ]);
    expect(graph.diagnostics).toContainEqual({ code: 'schema-unavailable' });
  });

  it('uses only supplied authorized imports and never fetches missing definitions', async () => {
    const network = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new Error('Network forbidden'));
    try {
      const input = text(
        'with Imported from "./parts/invoices.tugql"\nfrom Imported as i\nselect i.InvoiceId\n',
      );
      const missing = await ready(input);
      expect(
        missing.diagnostics.some((item) => item.code === 'unresolved-import'),
      ).toBe(true);
      const supplied = await ready({
        ...input,
        schemaContext: {
          tables: [{ name: 'Invoice', kind: 'table' }],
          imports: [
            {
              name: './parts/invoices.tugql',
              source: 'from Invoice\nselect InvoiceId\n',
            },
          ],
        },
      });
      expect(supplied.status).toBe('complete');
      expect(
        supplied.nodes.some(
          (node) => node.kind === 'relation' && node.name === 'Invoice',
        ),
      ).toBe(true);
      expect(network).not.toHaveBeenCalled();
    } finally {
      network.mockRestore();
    }
  });

  it('returns constant diagnostics for malformed source and unsupported dialects', async () => {
    expect(
      await analyzeQueryGraph(
        sql('SELECT FROM WHERE private-sql-canary'),
        analysisId,
      ),
    ).toEqual({ status: 'error', code: 'parser-rejected' });
    for (const dialect of ['duckdb', 'unknown'])
      expect(
        await analyzeQueryGraph(sql('SELECT * FROM a', dialect), analysisId),
      ).toEqual({ status: 'error', code: 'unsupported-dialect' });
    const unsupported = await ready(
      sql('CREATE TABLE private_table(n INTEGER)'),
    );
    expect(unsupported.status).toBe('partial');
    expect(unsupported.nodes).toEqual([]);
    expect(unsupported.diagnostics).toContainEqual({
      code: 'unsupported-construct',
    });
  });

  it('reports the known SQLite quoting gap instead of guessing another dialect', async () => {
    expect(
      await analyzeQueryGraph(
        sql(
          'SELECT [@identifier], `:identifier` FROM [Odd Table] WHERE id >= :minimum',
        ),
        analysisId,
      ),
    ).toEqual({ status: 'error', code: 'parser-rejected' });
  });

  it('bounds scope nesting and never returns a silently truncated graph', async () => {
    let source = 'SELECT * FROM source_a';
    for (let i = 0; i < 17; i++)
      source = `SELECT * FROM (${source}) nested_${i}`;
    expect(await analyzeQueryGraph(sql(source), analysisId)).toEqual({
      status: 'error',
      code: 'graph-limit',
    });
  });

  it('keeps declared FK resolution within the supplied catalog/schema', async () => {
    const graph = await ready({
      ...sql(
        'SELECT * FROM main.child c JOIN main.parent p ON p.id = c.parent_id JOIN other.parent elsewhere ON elsewhere.id = c.parent_id',
      ),
      schemaContext: {
        tables: [
          {
            name: 'child',
            catalog: 'main',
            kind: 'table',
            foreignKeys: [{ name: 'parent' }],
          },
          { name: 'parent', catalog: 'main', kind: 'table' },
          { name: 'parent', catalog: 'other', kind: 'table' },
        ],
      },
    });
    const foreignKeys = graph.edges.filter(
      (edge) => edge.kind === 'declared-fk',
    );
    expect(foreignKeys).toHaveLength(1);
    expect(
      graph.nodes.find((node) => node.id === foreignKeys[0].target)?.catalog,
    ).toBe('main');
  });

  it('rejects HTTP and private/accessor fields before inspecting them', async () => {
    const read = vi.fn(() => {
      throw new Error('Private accessor read');
    });
    const input = Object.defineProperty({ language: 'http' }, 'headers', {
      get: read,
      enumerable: true,
    });
    expect((await analyzeQueryGraph(input, analysisId)).status).toBe('error');
    const parameters = Object.defineProperty(
      sql('SELECT :minimum'),
      'parameters',
      { get: read, enumerable: true },
    );
    expect(await analyzeQueryGraph(parameters, analysisId)).toEqual({
      status: 'error',
      code: 'invalid-input',
    });
    expect(read).not.toHaveBeenCalled();
  });

  it('applies UTF-8 source and output graph limits without truncation', async () => {
    expect(
      await analyzeQueryGraph(
        sql('🦊'.repeat(QUERY_GRAPH_SOURCE_BYTES / 4 + 1)),
        analysisId,
      ),
    ).toEqual({ status: 'error', code: 'input-limit' });
    const joins = Array.from(
      { length: 257 },
      (_, i) => `source_${i} a${i}`,
    ).join(', ');
    expect(
      await analyzeQueryGraph(sql(`SELECT * FROM ${joins}`), analysisId),
    ).toEqual({ status: 'error', code: 'graph-limit' });
  });
});
