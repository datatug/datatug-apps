import { openProjectDatabase, projectDatabaseTableQuery } from './project-database';
import type { ProjectDatabase } from '../../models/definition/project';
import type { ITextQueryRequest } from '../../models/definition/query-def';
import { parseTugQLYaml } from '@dalgo/core';

const database: ProjectDatabase = { id: 'music', connectionId: 'music', ovdb: { baseUrl: 'https://public.example', databaseId: 'music-postgresql' } };
const descriptor = { id: 'music-postgresql', engine: 'postgres', capabilities: { query: true, write: true, read: true, delete: true, reset: true }, collections: ['opaque-id'], schemas: { collections: { 'opaque-id': { source: { schema: 'music', name: 'Artist' }, fields: { ArtistId: { type: 'integer' }, Name: { type: 'string' } } } } } };

describe('project OVDB database', () => {
  it('opens the declared database anonymously, retains native table identity, and generates a bounded query', async () => {
    const transport = vi.fn(async () => new Response(JSON.stringify(descriptor))) as unknown as typeof fetch;
    const connection = await openProjectDatabase(database, transport);
    expect(transport).toHaveBeenCalledWith('https://public.example/v1/databases/music-postgresql', expect.objectContaining({ credentials: 'omit', redirect: 'error' }));
    expect(connection.descriptor.capabilities).toMatchObject({ query: true, write: false, delete: false, reset: false });
    const query = projectDatabaseTableQuery(connection, 'Artist', 'new');
    expect(query.federation?.tables).toEqual([{ database: 'music-postgresql', schema: 'music', name: 'Artist', fields: ['ArtistId', 'Name'] }]);
    expect(() => parseTugQLYaml((query.request as ITextQueryRequest).text, { tables: query.federation?.tables ?? [] })).not.toThrow();
    expect(JSON.parse((query.request as ITextQueryRequest).text)).toMatchObject({ from: { database: 'music-postgresql', schema: 'music', name: 'Artist' }, limit: 20 });
    expect(() => projectDatabaseTableQuery(connection, 'missing', 'new')).toThrow('absent');
    await expect(connection.fetch('https://public.example/v1/databases/music-postgresql/reset', { method: 'POST' })).rejects.toThrow('reads only');
  });
  it('rejects credential-bearing destinations and mismatched descriptors', async () => {
    const transport = vi.fn(async () => new Response(JSON.stringify({ ...descriptor, id: 'other' }))) as unknown as typeof fetch;
    await expect(openProjectDatabase({ ...database, ovdb: { ...database.ovdb, baseUrl: 'https://token@public.example' } }, transport)).rejects.toThrow('valid public');
    expect(transport).not.toHaveBeenCalled();
    await expect(openProjectDatabase(database, transport)).rejects.toThrow('different database');
  });
});
