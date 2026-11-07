import { afterEach, describe, expect, it, vi } from 'vitest';
import { validateQueryGraph } from './protocol/query-graph';

// Exercise the real pinned parser through both supported ESM namespace shapes.
// Only the import wrapper changes; the parser and graph projection remain real.
afterEach(() => {
  vi.doUnmock('node-sql-parser/build/sqlite');
  vi.resetModules();
});

describe('SQL parser module interoperability', () => {
  it.each(['default-only', 'named'] as const)(
    'analyzes SQLite with a %s module namespace',
    async (shape) => {
      const { Parser } = await vi.importActual<
        typeof import('node-sql-parser/build/sqlite')
      >('node-sql-parser/build/sqlite');
      expect(typeof Parser).toBe('function');
      vi.resetModules();
      vi.doMock('node-sql-parser/build/sqlite', () =>
        shape === 'default-only' ? { default: { Parser } } : { Parser },
      );
      if (shape === 'default-only') {
        const namespace = await import('node-sql-parser/build/sqlite');
        expect(Object.keys(namespace)).toEqual(['default']);
        expect('Parser' in namespace).toBe(false);
      }
      const { analyzeQueryGraph } = await import('./analyze');
      const result = await analyzeQueryGraph(
        {
          language: 'sql',
          dialect: 'sqlite',
          source:
            "SELECT a.id FROM artist a LEFT JOIN album b ON a.id = b.artist_id WHERE a.id >= :minimum AND b.title != 'private-literal-canary'",
          identity: 'module-interop-draft',
          schemaContext: {
            tables: [
              { name: 'artist', kind: 'table' },
              { name: 'album', kind: 'view' },
            ],
          },
        },
        'a'.repeat(32),
      );
      expect(result.status).toBe('ready');
      if (result.status !== 'ready')
        throw new Error('Expected real parser graph');
      expect(validateQueryGraph(result.graph)).toEqual(result.graph);
      expect(result.graph.status).toBe('complete');
      expect(
        result.graph.nodes.map(({ name, alias, relationKind }) => ({
          name,
          alias,
          relationKind,
        })),
      ).toEqual([
        { name: 'artist', alias: 'a', relationKind: 'table' },
        { name: 'album', alias: 'b', relationKind: 'view' },
      ]);
      expect(result.graph.edges).toContainEqual({
        id: 'e0',
        kind: 'join',
        provenance: 'query',
        joinType: 'left',
        source: 'n0',
        target: 'n1',
      });
      expect(JSON.stringify(result.graph)).not.toMatch(
        /private-literal-canary|minimum|SELECT|artist_id/,
      );
    },
  );
});
