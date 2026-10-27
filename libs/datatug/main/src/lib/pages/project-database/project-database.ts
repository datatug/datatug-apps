import { retryingOvdbFetch } from '../../ovdb/ovdb-retrying-fetch';
import type { ProjectDatabase } from '../../models/definition/project';
import { QueryType, type IQueryDef, type ITextQueryRequest } from '../../models/definition/query-def';
import { fetchOvdbDescriptor, ovdbCollections, ovdbCollectionSchema, type OvdbConnection } from '../../ovdb/ovdb-connection';

/** An explicit public browser binding, independent of backend credential/source resolution. */
export async function openProjectDatabase(database: ProjectDatabase, fetchFn: typeof fetch = globalThis.fetch, signal?: AbortSignal): Promise<OvdbConnection> {
  const url = new URL(database.ovdb.baseUrl);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(database.ovdb.databaseId)) throw new Error('This database needs a valid public OVDB HTTPS address.');
  const baseUrl = url.href.replace(/\/$/, '');
  const root = `${baseUrl}/v1/databases/${encodeURIComponent(database.ovdb.databaseId)}`;
  // This connection is read-only even if a public descriptor advertises writes.
  // Never attach the user's Firebase/GitHub identity or allow redirects to carry a request elsewhere.
  const publicRead: typeof fetch = (input, init) => {
    const target = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    if (!((method === 'GET' && target === root) || (method === 'POST' && target === `${root}/tugql`))) return Promise.reject(new Error('This project database connection permits reads only.'));
    return fetchFn(input, { ...init, signal, credentials: 'omit', redirect: 'error' });
  };
  const retryingRead = retryingOvdbFetch(publicRead, { signal });
  const descriptor = await fetchOvdbDescriptor(retryingRead, baseUrl, database.ovdb.databaseId);
  if (descriptor.id !== database.ovdb.databaseId) throw new Error('The server returned a different database.');
  return { id: database.id, title: database.title || database.id, baseUrl, databaseId: database.ovdb.databaseId, fetch: retryingRead, descriptor: { ...descriptor, capabilities: { ...descriptor.capabilities, write: false, delete: false, reset: false } } };
}

export function projectDatabaseTableQuery(connection: OvdbConnection, table: string, id: string): IQueryDef {
  if (!ovdbCollections(connection.descriptor).includes(table)) throw new Error('This table is absent from the database.');
  const schema = ovdbCollectionSchema(connection.descriptor, table);
  const name = schema?.source?.name || table;
  const fields = Object.keys(schema?.fields ?? {});
  if (!fields.length) throw new Error('The server has not described the columns of this table.');
  const source = { database: connection.databaseId, ...(schema?.source?.schema ? { schema: schema.source.schema } : {}), name };
  return {
    id, title: `${connection.title} · ${name}`, draft: true,
    request: { queryType: QueryType.TugQL, text: JSON.stringify({ from: { ...source, alias: 't' }, columns: fields.map(field => ({ field, source: 't' })), limit: 20 }, null, 2) } as ITextQueryRequest,
    federation: { ovdbBaseUrl: connection.baseUrl, tables: [{ ...source, fields }] },
  };
}
