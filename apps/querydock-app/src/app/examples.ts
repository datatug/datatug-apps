import { validateSnapshot } from '@datatug/querydock';
import { blankSnapshot } from './sample';
/** Original QueryDock fixtures: fictional vessels, ports and cargo. */
export const EXAMPLES = [
  {
    id: 'harbour',
    name: 'Harbour arrivals',
    ru: 'Прибытия в гавань',
    description:
      'Group fictional cargo by port with a typed minimum parameter.',
    ruDescription:
      'Группировка вымышленного груза по портам с типизированным параметром.',
    expected: 'Bristol: 205 tonnes; Portsmouth: 140 tonnes.',
    snapshot: validateSnapshot({
      ...blankSnapshot('sqlite', 'Harbour arrivals'),
      schemaSql:
        'CREATE TABLE arrivals (vessel TEXT, port TEXT, tonnes INTEGER);',
      seed: {
        format: 'sql',
        sql: "INSERT INTO arrivals VALUES ('Sea Finch','Bristol',120),('North Star','Bristol',85),('Blue Heron','Portsmouth',140);",
      },
      queries: [
        {
          id: 'cargo',
          name: 'Cargo by port',
          sql: 'SELECT port, SUM(tonnes) AS tonnes FROM arrivals GROUP BY port HAVING SUM(tonnes) >= :minimum ORDER BY port;',
          parameters: { minimum: { type: 'number', value: 0 } },
        },
        {
          id: 'vessels',
          name: 'All vessels',
          sql: 'SELECT * FROM arrivals ORDER BY vessel;',
          parameters: {},
        },
      ],
      activeQueryId: 'cargo',
    }),
  },
  {
    id: 'monthly',
    name: 'Monthly deliveries',
    ru: 'Ежемесячные поставки',
    description: 'Aggregate deliveries using PostgreSQL in your browser.',
    ruDescription: 'Агрегация поставок с PostgreSQL прямо в браузере.',
    expected: '2026-01: 200; 2026-02: 50.',
    snapshot: validateSnapshot({
      ...blankSnapshot('postgres', 'Monthly deliveries'),
      schemaSql: 'CREATE TABLE deliveries (month TEXT, tonnes INTEGER);',
      seed: {
        format: 'sql',
        sql: "INSERT INTO deliveries VALUES ('2026-01',120),('2026-01',80),('2026-02',50);",
      },
      queries: [
        {
          id: 'monthly',
          name: 'Monthly totals',
          sql: 'SELECT month, SUM(tonnes) AS tonnes FROM deliveries GROUP BY month ORDER BY month;',
          parameters: {},
        },
      ],
      activeQueryId: 'monthly',
    }),
  },
  {
    id: 'quiet-ports',
    name: 'Find quiet ports',
    ru: 'Найти тихие порты',
    description: 'Keep ports with no arrivals using a LEFT JOIN.',
    ruDescription: 'LEFT JOIN сохраняет порты без прибытий.',
    expected: 'Bristol: 2; Dover: 0; Portsmouth: 1.',
    snapshot: validateSnapshot({
      ...blankSnapshot('sqlite', 'Find quiet ports'),
      schemaSql:
        'CREATE TABLE ports (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE visits (port_id INTEGER);',
      seed: {
        format: 'sql',
        sql: "INSERT INTO ports VALUES (1,'Bristol'),(2,'Dover'),(3,'Portsmouth'); INSERT INTO visits VALUES (1),(1),(3);",
      },
      queries: [
        {
          id: 'ports',
          name: 'All ports',
          sql: 'SELECT p.name, COUNT(v.port_id) AS visits FROM ports p LEFT JOIN visits v ON v.port_id = p.id GROUP BY p.name ORDER BY p.name;',
          parameters: {},
        },
      ],
      activeQueryId: 'ports',
    }),
  },
  {
    id: 'csv-cargo',
    name: 'Explore CSV cargo',
    ru: 'Исследовать CSV',
    description: 'Load a complete CSV seed and aggregate it with DuckDB.',
    ruDescription: 'Загрузите CSV и сгруппируйте данные с DuckDB.',
    expected: 'Bristol: 205; Portsmouth: 140.',
    snapshot: validateSnapshot({
      ...blankSnapshot('duckdb', 'Explore CSV cargo'),
      schemaSql: 'CREATE TABLE cargo (port TEXT, tonnes INTEGER);',
      seed: {
        format: 'csv',
        tables: [
          {
            table: 'cargo',
            fileName: 'cargo.csv',
            content: 'port,tonnes\nBristol,120\nBristol,85\nPortsmouth,140\n',
            columns: ['port', 'tonnes'],
          },
        ],
      },
      queries: [
        {
          id: 'cargo',
          name: 'Cargo totals',
          sql: 'SELECT port, SUM(tonnes) AS tonnes FROM cargo GROUP BY port ORDER BY port;',
          parameters: {},
        },
      ],
      activeQueryId: 'cargo',
    }),
  },
] as const;
