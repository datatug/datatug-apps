import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createQueryDockSqliteAdapter } from './sqlite-adapter';
import { loadQueryDockSqliteModule } from './sqlite-module';
import { bindNamedParameters } from '../parameters';
import type { QueryDockCell, QueryDockColumn } from '../execution';
import type {
  QueryDockDatabase,
  QueryDockEngineAdapter,
} from '../worker-server';
import type { QueryDockSeed, QueryDockParameter } from '../snapshot';
let adapter: QueryDockEngineAdapter;
const open: QueryDockDatabase[] = [];
beforeAll(async () => {
  adapter = await createQueryDockSqliteAdapter();
});
afterEach(async () => {
  for (const db of open.splice(0)) await db.dispose();
});
async function database(
  schema = 'CREATE TABLE vessels(id INTEGER PRIMARY KEY, name TEXT, enabled INTEGER, note TEXT);',
  seed: QueryDockSeed = {
    format: 'sql',
    sql: "INSERT INTO vessels VALUES(1,'Aurora',1,NULL),(2,'Endeavour',0,'port');",
  },
) {
  const db = await adapter.createDatabase();
  open.push(db);
  await db.applySchema(schema);
  await db.applySeed(seed);
  return db;
}
async function query(
  db: QueryDockDatabase,
  sql: string,
  parameters: Readonly<Record<string, QueryDockParameter>> = {},
) {
  let columns: readonly QueryDockColumn[] = [];
  const rows: (readonly QueryDockCell[])[] = [];
  const result = await db.query(
    bindNamedParameters(sql, parameters, 'sqlite'),
    {
      columns: (value) => {
        columns = value;
      },
      row: (value) => {
        rows.push(value);
        return true;
      },
    },
  );
  return { ...result, columns, rows };
}
describe('real official SQLite WASM adapter', () => {
  it('uses native statement boundaries for EXPLAIN and never executes an admitted mutation or rejected script', async () => {
    const db = await database();
    const rows: (readonly QueryDockCell[])[] = [];
    const sink = {
      columns: () => undefined,
      row: (row: readonly QueryDockCell[]) => {
        rows.push(row);
        return true;
      },
    };
    await db.query(
      {
        ...bindNamedParameters(
          "SELECT ';' AS label, * FROM vessels WHERE id = :id",
          { id: { type: 'number', value: 1 } },
          'sqlite',
        ),
        mode: 'explain',
      },
      sink,
    );
    expect(rows.flat().map(String).join(' ')).toMatch(/SEARCH|SCAN/i);
    await db.query(
      {
        ...bindNamedParameters('DELETE FROM vessels', {}, 'sqlite'),
        mode: 'explain',
      },
      sink,
    );
    expect(
      (await query(db, 'SELECT COUNT(*) FROM vessels')).rows.flat().map(String),
    ).toEqual(['2']);
    await expect(
      db.query(
        {
          ...bindNamedParameters(
            "DELETE FROM vessels; SELECT ';'",
            {},
            'sqlite',
          ),
          mode: 'explain',
        },
        sink,
      ),
    ).rejects.toThrow('one');
    expect(
      (await query(db, 'SELECT COUNT(*) FROM vessels')).rows.flat().map(String),
    ).toEqual(['2']);
  });

  it('pins the actual SQLite version and native enforceable 128MiB WASM maximum', async () => {
    expect(adapter.engineVersion).toBe('3.54.1');
    const module = await loadQueryDockSqliteModule();
    expect(module.sqlite3.version.libVersion).toBe('3.54.1');
    expect(() => module.memory.grow(2049)).toThrow(RangeError);
  });
  it('returns actual integer/real/text/null/blob cells and final schema metadata', async () => {
    const db = await database();
    const result = await query(
      db,
      "SELECT id, 2.5 AS amount, name, note, x'00ff' AS bytes FROM vessels ORDER BY id",
    );
    expect(result.rows).toEqual([
      [1n, 2.5, 'Aurora', null, new Uint8Array([0, 255])],
      [2n, 2.5, 'Endeavour', 'port', new Uint8Array([0, 255])],
    ]);
    expect(result.columns.map((c) => c.type)).toEqual([
      'integer',
      'real',
      'text',
      'text',
      'blob',
    ]);
    expect(result.schema).toEqual([
      {
        schema: 'main',
        name: 'vessels',
        kind: 'table',
        columns: [
          {
            name: 'id',
            type: 'INTEGER',
            nullable: true,
            primaryKeyPosition: 1,
          },
          { name: 'name', type: 'TEXT', nullable: true, primaryKeyPosition: 0 },
          {
            name: 'enabled',
            type: 'INTEGER',
            nullable: true,
            primaryKeyPosition: 0,
          },
          { name: 'note', type: 'TEXT', nullable: true, primaryKeyPosition: 0 },
        ],
      },
    ]);
  });
  it('passes repeated native typed values separately, including punctuation, false, null and NUL text', async () => {
    const db = await database();
    const result = await query(db, 'SELECT :text,:text,:flag,:empty,:number', {
      text: { type: 'string', value: "O'Brien; --\0🚢" },
      flag: { type: 'boolean', value: false },
      empty: { type: 'null', value: null },
      number: { type: 'number', value: 7 },
    });
    expect(result.rows).toEqual([
      ["O'Brien; --\0🚢", "O'Brien; --\0🚢", 0n, null, 7n],
    ]);
    expect((await query(db, 'SELECT COUNT(*) FROM vessels')).rows).toEqual([
      [2n],
    ]);
  });
  it('preserves large integer precision rather than coercing it to a JS number', async () => {
    const db = await database();
    expect((await query(db, 'SELECT 9223372036854775807 AS n')).rows).toEqual([
      [9223372036854775807n],
    ]);
  });
  it('starts every new database from the fixture after a previous query mutation', async () => {
    const first = await database();
    expect((await query(first, 'DELETE FROM vessels WHERE id=1')).changes).toBe(
      1,
    );
    expect((await query(first, 'SELECT COUNT(*) FROM vessels')).rows).toEqual([
      [1n],
    ]);
    const second = await database();
    expect((await query(second, 'SELECT COUNT(*) FROM vessels')).rows).toEqual([
      [2n],
    ]);
  });
  it('supports scripts with native tail parsing, disjoint/repeated indices, aggregate changes and last result', async () => {
    const db = await database();
    const result = await query(
      db,
      'UPDATE vessels SET name=:a WHERE id=1; UPDATE vessels SET name=:b WHERE id=2; SELECT :b,:a,:b; -- tail',
      { a: { type: 'string', value: 'A' }, b: { type: 'string', value: 'B' } },
    );
    expect(result.rows).toEqual([['B', 'A', 'B']]);
    expect(result.changes).toBe(2);
    expect(
      (await query(db, 'SELECT name FROM vessels ORDER BY id')).rows,
    ).toEqual([['A'], ['B']]);
  });
  it('prepares later script statements after earlier local schema changes', async () => {
    const db = await database();
    const result = await query(
      db,
      'CREATE TABLE later(v INTEGER); INSERT INTO later VALUES(:n); SELECT v FROM later;',
      { n: { type: 'number', value: 8 } },
    );
    expect(result.rows).toEqual([[8n]]);
    expect(result.schema?.map((t) => t.name)).toEqual(['later', 'vessels']);
  });
  it('imports per-table JSON object/array rows with typed native values and safe identifiers', async () => {
    const db = await database(
      'CREATE TABLE "odd table"("id" INTEGER,"name" TEXT,"enabled" INTEGER,"note" TEXT);',
      {
        format: 'json',
        tables: [
          {
            table: 'odd table',
            fileName: 'vessels.json',
            columns: ['id', 'name', 'enabled', 'note'],
            content: JSON.stringify([
              { id: 1, name: "O'Brien", enabled: true, note: null },
              [2, 'Aurora', false, 'port'],
            ]),
          },
        ],
      },
    );
    expect(
      (await query(db, 'SELECT * FROM "odd table" ORDER BY id')).rows,
    ).toEqual([
      [1n, "O'Brien", 1n, null],
      [2n, 'Aurora', 0n, 'port'],
    ]);
  });
  it('imports CSV with reordered headers, escaped quotes, quoted newlines, CRLF and empty text', async () => {
    const db = await database(
      'CREATE TABLE vessels(id INTEGER,name TEXT,note TEXT);',
      {
        format: 'csv',
        tables: [
          {
            table: 'vessels',
            fileName: 'vessels.csv',
            columns: ['id', 'name', 'note'],
            content:
              'name,id,note\r\n"A ""boat""",1,"line 1\r\nline 2"\r\nAurora,2,\r\n',
          },
        ],
      },
    );
    expect((await query(db, 'SELECT * FROM vessels ORDER BY id')).rows).toEqual(
      [
        [1n, 'A "boat"', 'line 1\r\nline 2'],
        [2n, 'Aurora', ''],
      ],
    );
  });
  it.each([
    'SELECT 1',
    "INSERT INTO vessels VALUES(3,'x',1,NULL)",
    "WITH x AS (SELECT 1) INSERT INTO vessels SELECT 3,'x',1,NULL FROM x",
    'CREATE TABLE copied AS SELECT 1 AS id',
    'BEGIN; CREATE TABLE x(id); COMMIT;',
  ])('enforces schema-only DDL in the real compiler: %s', async (sql) => {
    const db = await adapter.createDatabase();
    open.push(db);
    if (sql.includes('vessels'))
      await db.applySchema('CREATE TABLE vessels(id,name,enabled,note);');
    await expect(db.applySchema(sql)).rejects.toThrow();
  });
  it('supports DDL scripts, indexes, views, triggers and local query mutations', async () => {
    const db = await database(
      'CREATE TABLE t(id INTEGER); CREATE INDEX ix ON t(id); CREATE VIEW v AS SELECT id FROM t; CREATE TRIGGER tr AFTER INSERT ON t BEGIN UPDATE t SET id=id+1 WHERE rowid=new.rowid; END;',
      { format: 'sql', sql: 'INSERT INTO t VALUES(1);' },
    );
    expect((await query(db, 'SELECT id FROM v')).rows).toEqual([[2n]]);
  });
  it.each([
    "ATTACH ':memory:' AS other",
    'DETACH main',
    "VACUUM INTO 'querydock-forbidden.db'",
    'PRAGMA temp_store=FILE',
    'PRAGMA writable_schema=ON',
    "SELECT load_extension('x')",
    "SELECT readfile('/etc/passwd')",
    "SELECT writefile('/tmp/querydock-denied','x')",
    "CREATE VIRTUAL TABLE external USING csv(filename='/etc/passwd')",
    'SELECT * FROM pragma_database_list',
  ])('rejects external/file/extension capabilities: %s', async (sql) => {
    const db = await database();
    await expect(query(db, sql)).rejects.toThrow();
    expect((await query(db, 'SELECT COUNT(*) FROM vessels')).rows).toEqual([
      [2n],
    ]);
  });
  it('enforces capabilities on later statements and seed scripts as well', async () => {
    const db = await database();
    await expect(
      query(db, "SELECT 1; ATTACH ':memory:' AS other;"),
    ).rejects.toThrow();
    await expect(
      db.applySeed({
        format: 'sql',
        sql: "INSERT INTO vessels VALUES(3,'ok',1,NULL); SELECT load_extension('x');",
      }),
    ).rejects.toThrow();
  });
  it('caps real pulled rows, columns and oversized TEXT/BLOB before copying them to the UI', async () => {
    const db = await database();
    const many = await query(
      db,
      'WITH RECURSIVE n(x) AS(SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<1002) SELECT x FROM n',
    );
    expect(many.rows).toHaveLength(1000);
    expect(many.truncated).toBe(true);
    const wide = await query(
      db,
      'SELECT ' +
        Array.from({ length: 101 }, (_, i) => `${i} AS c${i}`).join(','),
    );
    expect(wide.columns).toHaveLength(100);
    expect(wide.rows[0]).toHaveLength(100);
    expect(wide.truncated).toBe(true);
    for (const sql of [
      'SELECT hex(zeroblob(600000))',
      'SELECT zeroblob(1100000)',
    ]) {
      const big = await query(db, sql);
      expect(big.rows).toEqual([]);
      expect(big.truncated).toBe(true);
    }
  });
  it('finalizes statements after engine errors and can run a replacement query', async () => {
    const db = await database();
    await expect(query(db, 'SELECT missing FROM vessels')).rejects.toThrow();
    expect((await query(db, 'SELECT 42')).rows).toEqual([[42n]]);
    await expect(query(db, 'SELECT 1\0; SELECT 2')).rejects.toThrow('NUL');
  });
  it('rejects malformed seeds rather than silently dropping fields or coercing nested JSON', async () => {
    for (const [format, content] of [
      ['json', '[{"id":1,"id":2}]'],
      ['json', '[{"id":{"nested":1}}]'],
      ['csv', 'id\n"unterminated'],
      ['csv', 'id\n1,2'],
    ] as const) {
      const db = await adapter.createDatabase();
      open.push(db);
      await db.applySchema('CREATE TABLE t(id);');
      await expect(
        db.applySeed({
          format,
          tables: [
            { table: 't', fileName: 't.' + format, columns: ['id'], content },
          ],
        }),
      ).rejects.toThrow();
    }
  });
  it('completes the full mutation even when RETURNING display is truncated', async () => {
    const db = await database('CREATE TABLE t(id INTEGER);', {
      format: 'sql',
      sql: 'WITH RECURSIVE n(x) AS(SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<1500) INSERT INTO t SELECT x FROM n;',
    });
    const result = await query(db, 'DELETE FROM t RETURNING id;');
    expect(result.rows).toHaveLength(1000);
    expect(result.truncated).toBe(true);
    expect(result.changes).toBe(1500);
    expect((await query(db, 'SELECT COUNT(*) FROM t')).rows).toEqual([[0n]]);
  });
  it('reports empty queries, enforces real WASM allocation bounds and recovers after OOM', async () => {
    const db = await database();
    await expect(query(db, '-- no statement')).rejects.toThrow('Enter');
    await expect(
      query(db, 'SELECT length(randomblob(140*1024*1024))'),
    ).rejects.toThrow();
    expect((await query(db, 'SELECT 1')).rows).toEqual([[1n]]);
  });
  it('permits real schema ALTER/DROP while denying a later standalone data mutation', async () => {
    const db = await adapter.createDatabase();
    open.push(db);
    await db.applySchema(
      'CREATE TABLE old(id INTEGER); DROP TABLE old; CREATE TABLE t(id INTEGER); ALTER TABLE t ADD COLUMN name TEXT;',
    );
    await db.applySeed({ format: 'sql', sql: '' });
    expect(
      (await query(db, 'SELECT * FROM t')).columns.map((c) => c.name),
    ).toEqual(['id', 'name']);
    await expect(db.applySchema('DELETE FROM t')).rejects.toThrow();
  });
});
