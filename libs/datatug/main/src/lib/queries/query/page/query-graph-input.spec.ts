import { expect, it, vi } from 'vitest';
import {
  QueryType,
  type IQueryRequest,
} from '../../../models/definition/query-def';
import {
  dataTugQueryGraphInput,
  knownQueryGraphDialect,
  ovdbQueryGraphSchema,
} from './query-graph-input';

it('rejects HTTP before reading any private request field', () => {
  const read = vi.fn(() => {
    throw new Error('Private request field read');
  });
  const request = { queryType: QueryType.HTTP };
  for (const name of ['url', 'headers', 'body', 'text'])
    Object.defineProperty(request, name, { get: read });
  expect(
    dataTugQueryGraphInput({
      request,
      identity: 'draft',
      representation: 'text',
      target: 'project',
    }),
  ).toBeUndefined();
  expect(read).not.toHaveBeenCalled();
});

it('copies the current SQL/TugQL source without execution settings or values', () => {
  const request = {
    queryType: QueryType.SQL,
    text: 'SELECT :unbound FROM t',
    parameters: { unbound: 'private-value' },
  };
  expect(
    dataTugQueryGraphInput({
      request,
      identity: 'draft',
      representation: 'text',
      target: 'project',
      driver: 'postgres',
    }),
  ).toEqual({
    language: 'sql',
    dialect: 'postgresql',
    source: request.text,
    identity: 'draft',
  });
  const tugql = dataTugQueryGraphInput({
    request: { queryType: QueryType.TugQL, text: 'from: {}' } as IQueryRequest,
    identity: 'yaml-draft',
    representation: 'yaml',
    target: 'project',
  });
  expect(tugql).toEqual({
    language: 'tugql',
    source: 'from: {}',
    identity: 'yaml-draft',
    representation: 'yaml',
  });
});

it('uses only the current target metadata and leaves unknown/native provider dialects unsupported', () => {
  const options = {
    request: { queryType: QueryType.SQL, text: 'SELECT * FROM t' },
    identity: 'draft',
    representation: 'text' as const,
  };
  expect(
    dataTugQueryGraphInput({
      ...options,
      target: 'project',
      fixtureStorage: 'sqlite',
      driver: 'postgres',
    })?.dialect,
  ).toBe('sqlite');
  expect(
    dataTugQueryGraphInput({
      ...options,
      target: 'runtime',
      runtimeEngine: 'sqlite',
      driver: 'postgres',
    })?.dialect,
  ).toBe('sqlite');
  expect(
    dataTugQueryGraphInput({
      ...options,
      target: 'runtime',
      driver: 'postgres',
    })?.dialect,
  ).toBe('unknown');
  expect(
    dataTugQueryGraphInput({
      ...options,
      target: 'browser-provider',
      driver: 'postgres',
    })?.dialect,
  ).toBe('unknown');
  expect(knownQueryGraphDialect('StandardSQL')).toBeUndefined();
  expect(knownQueryGraphDialect('duckdb')).toBeUndefined();
});

it('projects only already loaded OVDB structural names/FKs, without URLs, capabilities or fields', () => {
  const schema = ovdbQueryGraphSchema({
    id: 'database',
    engine: 'postgres',
    capabilities: { query: true },
    canonical: {
      url: 'https://private-provider.example',
      sha256: 'private-pin',
      bytes: 10,
    },
    schemas: {
      collections: {
        opaque_a: {
          source: { schema: 'public', name: 'child' },
          fields: { secret: { type: 'private-type' } },
          foreignKeys: [
            {
              columns: ['parent_id'],
              referencedTable: 'opaque_b',
              referencedColumns: ['id'],
            },
          ],
        },
        opaque_b: { source: { schema: 'public', name: 'parent' }, fields: {} },
      },
    },
  });
  expect(schema).toEqual({
    tables: [
      {
        name: 'child',
        schema: 'public',
        kind: 'unknown',
        foreignKeys: [{ name: 'parent', schema: 'public' }],
      },
      { name: 'parent', schema: 'public', kind: 'unknown' },
    ],
  });
  expect(JSON.stringify(schema)).not.toMatch(
    /private|capabilities|secret|opaque/,
  );
});
