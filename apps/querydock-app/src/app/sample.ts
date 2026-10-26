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
export const SAMPLE_SNAPSHOT = validateSnapshot({
  ...blankSnapshot('postgres', 'Harbour calls'),
  schemaSql: 'CREATE TABLE vessels (id INTEGER PRIMARY KEY, name TEXT);',
  seed: {
    format: 'sql',
    sql: "INSERT INTO vessels VALUES (1, 'Aurora'), (2, 'Endeavour');",
  },
  queries: [
    {
      id: 'vessels',
      name: 'Vessels',
      sql: 'SELECT name, id AS calls FROM vessels WHERE id >= :minimum ORDER BY id;',
      parameters: { minimum: { type: 'number', value: 1 } },
    },
    {
      id: 'count',
      name: 'Count',
      sql: 'SELECT COUNT(*) AS total FROM vessels;',
      parameters: {},
    },
  ],
  activeQueryId: 'vessels',
});
