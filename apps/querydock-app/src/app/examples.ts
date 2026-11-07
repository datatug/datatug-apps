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
    ruExpected: 'Bristol: 205 тонн; Portsmouth: 140 тонн.',
    why: 'GROUP BY forms one row per port. HAVING filters the summed cargo after grouping; :minimum remains a typed local parameter.',
    ruWhy:
      'GROUP BY создаёт строку для каждого порта. HAVING фильтрует суммы после группировки; :minimum — типизированный локальный параметр.',
    tryNext: 'Set minimum to 150, then Run again. Only Bristol should remain.',
    ruTryNext:
      'Установите minimum = 150 и выполните запрос. Останется только Bristol.',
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
    ruExpected: '2026-01: 200; 2026-02: 50.',
    why: 'SUM combines deliveries within each month. ORDER BY makes the displayed month order explicit.',
    ruWhy:
      'SUM складывает поставки за каждый месяц. ORDER BY явно задаёт порядок месяцев.',
    tryNext:
      'Add COUNT(*) AS deliveries to SELECT, then Run. January has two deliveries; February has one.',
    ruTryNext:
      'Добавьте COUNT(*) AS deliveries в SELECT. В январе две поставки, в феврале одна.',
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
    ruExpected: 'Bristol: 2; Dover: 0; Portsmouth: 1.',
    why: 'LEFT JOIN keeps Dover even without a matching visit. COUNT(v.port_id) ignores the missing visit; COUNT(*) would incorrectly count it.',
    ruWhy:
      'LEFT JOIN сохраняет Dover без посещений. COUNT(v.port_id) не считает отсутствующее посещение; COUNT(*) ошибочно посчитал бы его.',
    tryNext:
      'Change LEFT JOIN to INNER JOIN and Run. Dover disappears; restore LEFT JOIN to bring it back.',
    ruTryNext:
      'Замените LEFT JOIN на INNER JOIN. Dover исчезнет; верните LEFT JOIN для его восстановления.',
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
    ruExpected: 'Bristol: 205; Portsmouth: 140.',
    why: 'The CSV columns map to the cargo table before execution. SUM then aggregates three source rows into two port totals.',
    ruWhy:
      'Столбцы CSV сопоставляются с таблицей cargo до выполнения. SUM объединяет три исходные строки в две суммы по портам.',
    tryNext:
      'Add Dover,30 to the CSV seed and Run. A third port appears with 30 tonnes.',
    ruTryNext:
      'Добавьте Dover,30 в CSV и выполните запрос. Появится третий порт с 30 тоннами.',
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
