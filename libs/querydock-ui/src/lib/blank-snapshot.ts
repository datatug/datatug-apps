import {
  validateSnapshot,
  QUERYDOCK_ENGINE_VERSIONS,
  type QueryDockEngine,
} from '@datatug/querydock';
export function blankSnapshot(
  engine: QueryDockEngine = 'postgres',
  title = 'Untitled fiddle',
) {
  return validateSnapshot({
    format: 'querydock-fiddle/1',
    language: 'sql',
    engine,
    engineVersion: QUERYDOCK_ENGINE_VERSIONS[engine],
    title,
    schemaSql: '',
    seed: { format: 'sql', sql: '' },
    queries: [{ id: 'query-1', name: 'Query 1', sql: '', parameters: {} }],
    activeQueryId: 'query-1',
  });
}
