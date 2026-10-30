import { validateSnapshot } from '@datatug/querydock';
import { blankSnapshot } from '@datatug/querydock-ui/blank-snapshot';
export { blankSnapshot };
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
