import { QUERYDOCK_ENGINE_VERSIONS } from '@datatug/querydock/engine-versions';
import type { QueryDockEngine } from '@datatug/querydock';
export function snapshot(engine: QueryDockEngine) {
  return {
    format: 'querydock-fiddle/1',
    language: 'sql',
    engine,
    engineVersion: QUERYDOCK_ENGINE_VERSIONS[engine],
    title: 'Пример private_marker_6859',
    schemaSql:
      'CREATE TABLE ports (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE visits (port_id INTEGER, calls INTEGER);',
    seed: {
      format: 'sql',
      sql: "INSERT INTO ports VALUES (1, 'Dublin'), (2, '東京'); INSERT INTO visits VALUES (1, 3), (2, 7);",
    },
    queries: [
      {
        id: 'unused',
        name: 'Other query',
        sql: 'SELECT 99 AS ignored;',
        parameters: {},
      },
      {
        id: 'selected',
        name: 'Selected query',
        sql: "SELECT p.name, v.calls FROM ports p JOIN visits v ON p.id = v.port_id WHERE v.calls >= :minimum AND :note = 'private_value_6859' AND CAST(:enabled AS BOOLEAN) = true AND CAST(:optional AS TEXT) IS NULL ORDER BY v.calls;",
        parameters: {
          minimum: { type: 'number', value: 4 },
          note: { type: 'string', value: 'private_value_6859' },
          enabled: { type: 'boolean', value: true },
          optional: { type: 'null', value: null },
        },
      },
    ],
    activeQueryId: 'selected',
  };
}
