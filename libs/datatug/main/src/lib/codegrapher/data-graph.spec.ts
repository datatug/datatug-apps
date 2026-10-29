import { describe, expect, it } from 'vitest';
import fixture from './contract.fixture.json';
import {
  parseDataGraph,
  graphSnapshotText,
  publicGraphHref,
} from './data-graph';
describe('DataTug graph contract', () => {
  it('round-trips the shared versioned fixture without losing folder/ref navigation', () => {
    const graph = parseDataGraph(fixture);
    expect(JSON.parse(graphSnapshotText(graph))).toEqual(graph);
    expect(graph.nodes[1].href).toContain('/sales/orders?ref=');
  });
  it.each([
    'javascript:alert(1)',
    'https://attacker.example/project/a',
    'https://datatug.app/project/a?token=secret',
    'https://user:password@datatug.app/project/a',
  ])('rejects unsafe navigation %s', (href) => {
    expect(() =>
      parseDataGraph({ ...fixture, nodes: [{ ...fixture.nodes[0], href }] }),
    ).toThrow();
  });
  it('rejects duplicate identities and unresolved relationships', () => {
    expect(() =>
      parseDataGraph({
        ...fixture,
        nodes: [fixture.nodes[0], fixture.nodes[0]],
      }),
    ).toThrow('Duplicate');
    expect(() =>
      parseDataGraph({
        ...fixture,
        edges: [{ ...fixture.edges[0], target: 'missing' }],
      }),
    ).toThrow('Unresolved');
  });
  it('rejects unsupported versions and oversized inventories explicitly', () => {
    expect(() => parseDataGraph({ ...fixture, format: 'future' })).toThrow(
      'Unsupported',
    );
    expect(() =>
      parseDataGraph({
        ...fixture,
        nodes: Array.from({ length: 5001 }, (_, i) => ({
          ...fixture.nodes[0],
          id: String(i),
        })),
      }),
    ).toThrow('limit');
  });
  it('does not copy arbitrary input properties into a graph', () => {
    const graph = parseDataGraph({
      ...fixture,
      password: 'secret',
      nodes: fixture.nodes.map((n) => ({
        ...n,
        query: 'select private',
        rows: [{ private: 42 }],
      })),
    });
    expect(graphSnapshotText(graph)).not.toContain('private');
    expect(graphSnapshotText(graph)).not.toContain('secret');
  });
  it('requires an integrity pin for public links', () => {
    expect(() =>
      publicGraphHref('http://example.test/graph.json', 'a'.repeat(64)),
    ).toThrow();
    expect(
      publicGraphHref(
        'https://raw.githubusercontent.com/acme/data/' +
          'a'.repeat(40) +
          '/graph.json',
        'b'.repeat(64),
      ),
    ).toContain('sha256=');
  });
});

it('rejects mutable or mismatched definition links despite a valid-looking revision label', () => {
  const revision = 'a'.repeat(40);
  for (const href of [
    'https://github.com/demo-db/chinook/blob/main/model.yml',
    'https://github.com/demo-db/chinook/blob/' + 'b'.repeat(40) + '/model.yml',
    'https://meaninggraph.io/registry/chinook',
  ]) {
    expect(() =>
      parseDataGraph({
        ...fixture,
        nodes: fixture.nodes.map((n, index) =>
          index ? n : { ...n, definition: { href, revision } },
        ),
      }),
    ).toThrow(/immutable/);
  }
});

it('rejects an edge reusing a node identity before rendering', () => {
  expect(() =>
    parseDataGraph({
      ...fixture,
      edges: [{ ...fixture.edges[0], id: fixture.nodes[0].id }],
    }),
  ).toThrow('Duplicate graph element identity');
});
