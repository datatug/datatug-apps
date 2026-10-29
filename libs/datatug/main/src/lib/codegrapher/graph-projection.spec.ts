import { describe, expect, it, vi } from 'vitest';
import {
  descriptorTables,
  parseStorageMeanings,
  graphIdentity,
  projectGraph,
  storageGraph,
} from './graph-projection';
import type { StorageGraphInput } from './graph-projection';
const context = {
  id: 'scope',
  name: 'Example',
  href:
    'https://datatug.app/project/github.com/acme/data/nested?ref=' +
    'a'.repeat(40),
  provider: 'GitHub',
  revision: 'a'.repeat(40),
  generatedAt: '2026-10-29T10:00:00Z',
};
const tableHref = (schema: string, name: string) =>
  'https://datatug.app/project/github.com/acme/data/nested/-/graph-source/db/table/' +
  encodeURIComponent(name) +
  '?schema=' +
  encodeURIComponent(schema);
describe('row-free graph projections', () => {
  it('keeps full query paths distinct and only adds declared edges', () => {
    const graph = projectGraph(
      context,
      [
        { kind: 'query', id: 'a/orders', label: 'Orders' },
        { kind: 'query', id: 'b/orders', label: 'Orders' },
        {
          kind: 'board',
          id: 'dashboard',
          label: 'Dashboard',
          uses: [{ kind: 'query', id: 'a/orders' }],
        },
      ],
      [],
    );
    expect(new Set(graph.nodes.map((n) => n.id)).size).toBe(4);
    expect(graph.edges.filter((e) => e.kind === 'uses')).toEqual([
      expect.objectContaining({
        target: graphIdentity('scope', 'query', 'a/orders'),
      }),
    ]);
    expect(graph.project.href).toContain('?ref=');
  });
  it('keeps schemas and composite/self foreign keys distinct and preserves unknown mappings', () => {
    const input: StorageGraphInput = {
      source: 'db',
      environment: 'dev',
      catalog: 'catalog',
      name: 'DB',
      tableHref,
      tables: [
        {
          schema: 'one',
          name: 'item',
          dbType: 'BASE TABLE',
          columns: [
            { name: 'a', dbType: 'int', pkPosition: 1 },
            { name: 'b', dbType: 'int', pkPosition: 2 },
          ],
          foreignKeys: [
            {
              name: 'self',
              columns: ['a', 'b'],
              refTable: { schema: 'one', name: 'item' },
              refColumns: ['a', 'b'],
            } as never,
          ],
        },
        {
          schema: 'two',
          name: 'item',
          dbType: 'BASE TABLE',
          columns: [{ name: 'a', dbType: 'int' }],
          foreignKeys: [
            {
              name: 'unknown',
              columns: ['a'],
              refTable: { schema: 'one', name: 'item' },
            },
          ],
        },
      ],
    };
    const graph = storageGraph(context, input);
    expect(graph.nodes).toHaveLength(2);
    expect(graph.nodes[0].id).not.toEqual(graph.nodes[1].id);
    expect(graph.nodes[0].primaryKey).toEqual(['a', 'b']);
    expect(graph.nodes[0].columns?.[0].nullable).toBeUndefined();
    expect(graph.edges).toHaveLength(2);
    expect(graph.edges[0].source).toBe(graph.edges[0].target);
    expect(graph.edges[0].referencedColumns).toEqual(['a', 'b']);
    expect(graph.edges[1].referencedColumns).toBeUndefined();
    expect(graph.diagnostics.join(' ')).toContain('unknown');
    expect(graph.observedAt).toBeUndefined();
  });
  it('projects authorized descriptor fields without copying rows, endpoints, or credentials', () => {
    const descriptor = {
      id: 'db',
      capabilities: { query: true },
      collections: ['table'],
      schemas: {
        collections: {
          table: {
            fields: { key: { nativeType: 'int', nullable: false } },
            primaryKey: ['key'],
          },
        },
      },
      rows: [{ secret: 'ROW_SECRET' }],
      token: 'TOKEN_SECRET',
      baseUrl: 'https://private.example',
    };
    const graph = storageGraph(context, {
      source: 'source',
      environment: 'dev',
      catalog: 'db',
      name: 'DB',
      tableHref,
      tables: descriptorTables(descriptor),
    });
    const json = JSON.stringify(graph);
    expect(json).not.toContain('SECRET');
    expect(json).not.toContain('private.example');
    expect(graph.nodes[0].columns?.[0].nullable).toBe(false);
  });
  it('adds declared meanings as separate edges with pinned provenance and never infers same-name bindings', () => {
    const graph = storageGraph(context, {
      source: 'db',
      environment: 'dev',
      catalog: 'db',
      name: 'DB',
      tableHref,
      tables: [
        {
          schema: '',
          name: 'Customer',
          dbType: 'BASE TABLE',
          columns: [{ name: 'Country', dbType: 'text' }],
        },
        {
          schema: '',
          name: 'Country',
          dbType: 'BASE TABLE',
          columns: [{ name: 'Name', dbType: 'text' }],
        },
      ],
      meanings: [
        {
          id: 'country',
          label: 'Country',
          definition: {
            href:
              'https://github.com/meaninggraph/core/blob/' +
              'b'.repeat(40) +
              '/concepts/country/README.md',
            revision: 'b'.repeat(40),
          },
          bindings: [{ schema: '', table: 'Customer', column: 'Country' }],
        },
      ],
    });
    expect(graph.nodes.filter((n) => n.kind === 'meaning')).toHaveLength(1);
    expect(graph.edges).toEqual([
      expect.objectContaining({ kind: 'binding', label: 'Country' }),
    ]);
    expect(graph.edges.some((e) => e.kind === 'foreign key')).toBe(false);
  });
});

it('binds one declared meaning across explicitly authorized sources without guessing same-name columns or routes', () => {
  const meanings = parseStorageMeanings({
    version: 1,
    meanings: [
      {
        id: 'country',
        label: 'Country',
        definition: {
          href:
            'https://github.com/meaninggraph/core/blob/' +
            'b'.repeat(40) +
            '/country.md',
          revision: 'b'.repeat(40),
        },
        bindings: [
          {
            source: 'crm',
            environment: 'dev',
            catalog: 'crm',
            schema: 'public',
            table: 'Customer',
            column: 'Country',
          },
          {
            source: 'billing',
            environment: 'prod',
            catalog: 'billing',
            schema: 'public',
            table: 'Customer',
            column: 'Country',
          },
        ],
      },
    ],
  });
  const qualifiedHref = vi.fn(() => undefined);
  const graph = storageGraph(context, {
    source: 'crm',
    environment: 'dev',
    catalog: 'crm',
    name: 'Authorized schema metadata',
    tableHref,
    qualifiedTableHref: qualifiedHref,
    meanings,
    tables: [
      {
        schema: 'public',
        name: 'Customer',
        dbType: 'BASE TABLE',
        columns: [{ name: 'Country', dbType: 'text' }],
      },
      {
        source: 'billing',
        environment: 'prod',
        catalog: 'billing',
        schema: 'public',
        name: 'Customer',
        dbType: 'BASE TABLE',
        columns: [{ name: 'Country', dbType: 'text' }],
      },
      {
        schema: 'public',
        name: 'Unbound',
        dbType: 'BASE TABLE',
        columns: [{ name: 'Country', dbType: 'text' }],
      },
    ],
  });
  expect(meanings[0].bindings[1].source).toBe('billing');
  const tables = graph.nodes.filter((n) => n.kind === 'table');
  expect(new Set(tables.map((n) => n.id)).size).toBe(3);
  const bindings = graph.edges.filter((e) => e.kind === 'binding');
  expect(bindings).toHaveLength(2);
  expect(new Set(bindings.map((e) => e.source)).size).toBe(2);
  expect(new Set(bindings.map((e) => e.target)).size).toBe(1);
  expect(
    bindings.some(
      (e) => e.source === tables.find((n) => n.label === 'public.Unbound')?.id,
    ),
  ).toBe(false);
  expect(graph.edges.some((e) => e.kind === 'foreign key')).toBe(false);
  expect(qualifiedHref).toHaveBeenCalledWith({
    source: 'billing',
    environment: 'prod',
    catalog: 'billing',
    schema: 'public',
    name: 'Customer',
    kind: 'table',
  });
  expect(
    tables.find((n) => n.label.includes('billing/'))?.href,
  ).toBeUndefined();
});
