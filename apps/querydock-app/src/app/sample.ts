import { validateSnapshot } from '@datatug/querydock';
/** SQLite matches the installed WASM release; real engine adapters follow later. */
export const SAMPLE_SNAPSHOT = validateSnapshot({
  format: 'querydock-fiddle/1',
  language: 'sql',
  engine: 'sqlite',
  engineVersion: '3.54.1',
  title: 'Harbour calls',
  schemaSql: 'CREATE TABLE vessels (id INTEGER PRIMARY KEY, name TEXT);',
  seed: {
    format: 'sql',
    sql: "INSERT INTO vessels VALUES (1, 'Aurora'), (2, 'Endeavour');",
  },
  queries: [
    {
      id: 'vessels',
      name: 'Vessels',
      sql: 'SELECT * FROM vessels WHERE id >= :minimum;',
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
