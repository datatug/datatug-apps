import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type * as Native from '@duckdb/duckdb-wasm/blocking';
import { createDuckDbAdapter } from './duckdb-adapter';
import { DUCKDB_ENGINE_VERSION, type DuckDbHost } from './duckdb-host';
import { bindNamedParameters } from '../parameters';
import { QueryDockResultStream } from '../result-stream';
import type {
  QueryDockDatabase,
  QueryDockEngineAdapter,
} from '../worker-server';
import { duckDbStatements } from './duckdb-script';
import { duckDbCsvRows } from './duckdb-seed';
const require = createRequire(import.meta.url);
const native: typeof Native = require('@duckdb/duckdb-wasm/blocking');
let bindings: Awaited<ReturnType<typeof native.createDuckDB>>;
let host: DuckDbHost;
beforeAll(async () => {
  const root = dirname(
    require.resolve('@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm'),
  );
  bindings = await native.createDuckDB(
    {
      mvp: { mainModule: join(root, 'duckdb-mvp.wasm'), mainWorker: '' },
      eh: { mainModule: join(root, 'duckdb-eh.wasm'), mainWorker: '' },
    },
    new native.VoidLogger(),
    native.NODE_RUNTIME,
  );
  await bindings.instantiate(() => undefined);
  host = {
    open: (config) => bindings.open(config),
    getVersion: () => bindings.getVersion(),
    tokenize: (sql) => bindings.tokenize(sql),
    connect: () => bindings.connect(),
    dispose: () => bindings.reset(),
  };
}, 30_000);
afterAll(() => bindings?.reset());
async function usingDatabase(
  test: (
    db: QueryDockDatabase,
    adapter: QueryDockEngineAdapter,
  ) => Promise<void>,
) {
  const adapter = await createDuckDbAdapter(host, DUCKDB_ENGINE_VERSION);
  const db = await adapter.createDatabase();
  try {
    await test(db, adapter);
  } finally {
    await db.dispose();
    await adapter.dispose();
  }
}
async function run(
  db: QueryDockDatabase,
  sql: string,
  parameters: Parameters<typeof bindNamedParameters>[1] = {},
) {
  const stream = new QueryDockResultStream();
  const info = await db.query(bindNamedParameters(sql, parameters, 'duckdb'), {
    columns: (columns) => stream.setColumns(columns),
    row: (row) => !!stream.addRow(row),
  });
  return {
    ...info,
    rows: stream.rows,
    columns: stream.columns,
    truncated: stream.truncated || ('truncated' in info && info.truncated),
  };
}
describe('real pinned DuckDB WASM', () => {
  it(
    'plans a single native statement without executing it and refuses scripts before mutations',
    async () =>
      usingDatabase(async (db) => {
        await run(
          db,
          'CREATE TABLE explain_check(i INTEGER); INSERT INTO explain_check VALUES (1)',
        );
        const stream = new QueryDockResultStream();
        const result = await db.query(
          {
            ...bindNamedParameters(
              'SELECT * FROM explain_check WHERE i = :n',
              { n: { type: 'number', value: 1 } },
              'duckdb',
            ),
            mode: 'explain',
          },
          {
            columns: (columns) => stream.setColumns(columns),
            row: (row) => !!stream.addRow(row),
          },
        );
        expect(result.changes).toBe(0);
        expect(stream.rows.flat().join(' ')).toMatch(
          /SCAN|Scan|explain_check|PROJECTION/i,
        );
        const sink = { columns: () => undefined, row: () => true };
        await db.query(
          {
            ...bindNamedParameters('DELETE FROM explain_check', {}, 'duckdb'),
            mode: 'explain',
          },
          sink,
        );
        expect(
          (await run(db, 'SELECT COUNT(*) FROM explain_check')).rows
            .flat()
            .map(String),
        ).toEqual(['1']);
        await expect(
          db.query(
            {
              ...bindNamedParameters(
                "DELETE FROM explain_check; SELECT ';'",
                {},
                'duckdb',
              ),
              mode: 'explain',
            },
            sink,
          ),
        ).rejects.toThrow('one');
        expect(
          (await run(db, 'SELECT COUNT(*) FROM explain_check')).rows
            .flat()
            .map(String),
        ).toEqual(['1']);
        const literal = new QueryDockResultStream();
        await db.query(
          {
            ...bindNamedParameters("SELECT 'a;b'", {}, 'duckdb'),
            mode: 'explain',
          },
          {
            columns: (columns) => literal.setColumns(columns),
            row: (row) => !!literal.addRow(row),
          },
        );
        expect(literal.rows.length).toBeGreaterThan(0);
      }),
    30000,
  );

  it('reports actual engine pin and rejects package version as engine version', async () => {
    expect(bindings.getVersion()).toBe('v1.5.4');
    await expect(createDuckDbAdapter(host, '1.33.1-dev57.0')).rejects.toThrow(
      'Unsupported',
    );
  });
  it('binds repeated values and splits UTF-8/literals/dollar quotes safely', async () =>
    usingDatabase(async (db) => {
      const result = await run(
        db,
        "CREATE TABLE t(i INTEGER); INSERT INTO t VALUES (:n); SELECT 'é;中文' AS label, $$a;b$$ AS text, :s AS value, :n + :n AS doubled, :b AS flag, :nil AS empty FROM t; -- ;",
        {
          n: { type: 'number', value: 7 },
          s: { type: 'string', value: "x'); DROP TABLE t; --" },
          b: { type: 'boolean', value: true },
          nil: { type: 'null', value: null },
        },
      );
      expect(result.rows).toEqual([
        ['é;中文', 'a;b', "x'); DROP TABLE t; --", 14, true, null],
      ]);
      expect(result.changes).toBe(1);
      expect((await run(db, 'EXPLAIN SELECT 1')).rows.flat().join(' ')).toMatch(
        /PROJECTION|DUMMY_SCAN/,
      );
      expect((await run(db, 'SELECT count(*) FROM t')).rows).toEqual([['1']]);
    }));
  it('remaps bindings independently for each statement', async () =>
    usingDatabase(async (db) => {
      expect(
        (
          await run(db, 'SELECT :b; SELECT :a + :b AS total', {
            a: { type: 'number', value: 11 },
            b: { type: 'number', value: 4 },
          })
        ).rows,
      ).toEqual([[15]]);
    }));
  it('returns exact types, real DML counts and real schema metadata', async () =>
    usingDatabase(async (db) => {
      await db.applySchema(
        'CREATE SCHEMA harbour; CREATE TABLE boats(id BIGINT PRIMARY KEY, name VARCHAR NOT NULL); CREATE VIEW named AS SELECT name FROM boats;',
      );
      await db.applySeed({
        format: 'json',
        tables: [
          {
            table: 'boats',
            fileName: 'boats.json',
            columns: ['id', 'name'],
            content: '[{"id":1,"name":"A"},{"id":2,"name":"B"}]',
          },
        ],
      });
      const changed = await run(
        db,
        "UPDATE boats SET name = name || '!' RETURNING id, name",
      );
      expect(changed.changes).toBe(2);
      expect(changed.rows).toEqual([
        ['1', 'A!'],
        ['2', 'B!'],
      ]);
      const result = await run(
        db,
        'SELECT 9223372036854775807::BIGINT AS exact',
      );
      expect(result.rows).toEqual([['9223372036854775807']]);
      expect(result.columns[0].type).toMatch(/Int64/);
      expect(
        (
          await run(
            db,
            "SELECT 1.234::DECIMAL(20,3), -1.230::DECIMAL(20,3), DATE '2026-10-26', TIMESTAMP '2026-10-26 12:34:56.123456'",
          )
        ).rows,
      ).toEqual([
        ['1.234', '-1.230', '2026-10-26', '2026-10-26T12:34:56.123456'],
      ]);
      expect('schema' in result && result.schema).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            schema: 'main',
            name: 'boats',
            kind: 'table',
            columns: expect.arrayContaining([
              expect.objectContaining({
                name: 'id',
                type: 'BIGINT',
                primaryKeyPosition: 1,
              }),
              expect.objectContaining({ name: 'name', nullable: false }),
            ]),
          }),
          expect.objectContaining({ name: 'named', kind: 'view' }),
        ]),
      );
    }));
  it('starts each database from fresh memory', async () =>
    usingDatabase(async (db, adapter) => {
      await db.applySchema('CREATE TABLE only_here(i INTEGER)');
      await db.dispose();
      const next = await adapter.createDatabase();
      try {
        await expect(run(next, 'SELECT * FROM only_here')).rejects.toThrow(
          /does not exist/i,
        );
      } finally {
        await next.dispose();
      }
    }));
  it('imports quoted CSV without registering files', async () =>
    usingDatabase(async (db) => {
      await db.applySchema('CREATE TABLE seed(i INTEGER, label VARCHAR)');
      await db.applySeed({
        format: 'csv',
        tables: [
          {
            table: 'seed',
            fileName: 'seed.csv',
            columns: ['i', 'label'],
            content: 'i,label\r\n1,"a,b"\r\n2,"c\n""d"""\r\n',
          },
        ],
      });
      expect((await run(db, 'SELECT * FROM seed ORDER BY i')).rows).toEqual([
        [1, 'a,b'],
        [2, 'c\n"d"'],
      ]);
    }));
  it('rejects non-DDL before partial schema execution and preserves native errors', async () =>
    usingDatabase(async (db) => {
      await expect(
        db.applySchema('CREATE TABLE x(i INTEGER); INSERT INTO x VALUES(1)'),
      ).rejects.toThrow('DDL only');
      await expect(run(db, 'SELECT * FROM x')).rejects.toThrow(
        /does not exist/,
      );
      await expect(run(db, 'SELECT bad_column')).rejects.toThrow(/bad_column/);
    }));
  it('locks native settings and rejects external/file/extension capabilities', async () =>
    usingDatabase(async (db) => {
      for (const sql of [
        "SELECT * FROM read_csv('https://example.invalid/private.csv')",
        "SELECT * FROM read_text('/etc/passwd')",
        "COPY (SELECT 1) TO '/private/tmp/querydock-must-not-exist.csv'",
        "ATTACH '/private/tmp/querydock-forbidden.db' AS other",
        'INSTALL httpfs',
        'LOAD httpfs',
        'SET enable_external_access = true',
        'RESET enable_external_access',
        'SET autoload_known_extensions = true',
        'SET lock_configuration = false',
        "SET allowed_paths = ['/etc/passwd']",
        "SET memory_limit = '8GiB'",
      ])
        await expect(run(db, sql), sql).rejects.toThrow();
      expect(
        (
          await run(
            db,
            "SELECT value FROM duckdb_settings() WHERE name='enable_external_access'",
          )
        ).rows,
      ).toEqual([['false']]);
    }));
  it('bounds real result rows, columns and bytes', async () =>
    usingDatabase(async (db) => {
      const rows = await run(db, 'SELECT i FROM range(100000) t(i)');
      expect(rows.rows).toHaveLength(1000);
      expect(rows.truncated).toBe(true);
      const cols = await run(
        db,
        'SELECT ' +
          Array.from({ length: 101 }, (_, i) => `${i} AS c${i}`).join(','),
      );
      expect(cols.columns).toHaveLength(100);
      expect(cols.rows[0]).toHaveLength(100);
      expect(cols.truncated).toBe(true);
      const bytes = await run(db, "SELECT repeat('x', 1048577) AS large");
      expect(bytes.rows).toHaveLength(0);
      expect(bytes.truncated).toBe(true);
    }));
  it('counts all RETURNING rows independently of truncated display', async () =>
    usingDatabase(async (db) => {
      await db.applySchema('CREATE TABLE changes(i BIGINT)');
      const result = await run(
        db,
        'INSERT INTO changes SELECT * FROM range(1200) RETURNING i',
      );
      expect(result.changes).toBe(1200);
      expect(result.rows).toHaveLength(1000);
      expect(result.truncated).toBe(true);
    }));
  it('omits oversized UTF-8 table and column identifiers without breaking a valid query', async () =>
    usingDatabase(async (db) => {
      const oversized = '漢'.repeat(1700);
      await db.applySchema(
        `CREATE TABLE "${oversized}"(id INTEGER); CREATE TABLE kept("${oversized}" INTEGER, id INTEGER);`,
      );
      const result = await run(db, 'SELECT 1');
      expect(result.rows).toEqual([[1]]);
      expect(result.truncated).toBe(true);
      expect('schema' in result && result.schema).toEqual([
        {
          schema: 'main',
          name: 'kept',
          kind: 'table',
          columns: [
            {
              name: 'id',
              type: 'INTEGER',
              nullable: true,
              primaryKeyPosition: 0,
            },
          ],
        },
      ]);
    }));
  it(
    'caps actual serialized metadata below 1 MiB even when raw text is smaller',
    async () =>
      usingDatabase(async (db) => {
        const names = Array.from(
          { length: 100 },
          (_, i) => `c${i}_` + '\\\n"'.repeat(400),
        );
        expect(
          names.reduce(
            (sum, name) => sum + new TextEncoder().encode(name).byteLength,
            0,
          ) * 6,
        ).toBeLessThan(1024 * 1024);
        const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;
        const template =
          'CREATE TABLE template(' +
          names.map((name) => `${quoted(name)} INTEGER`).join(',') +
          ');';
        await db.applySchema(
          template +
            Array.from(
              { length: 5 },
              (_, i) => `CREATE TABLE t${i} AS SELECT * FROM template;`,
            ).join(''),
        );
        const result = await run(db, 'SELECT 1');
        expect(result.rows).toEqual([[1]]);
        expect(result.truncated).toBe(true);
        if (!('schema' in result)) throw new Error('Schema metadata missing');
        const schema = result.schema as {
          name: string;
          schema: string;
          columns: { name: string; type: string }[];
        }[];
        expect(
          new TextEncoder().encode(JSON.stringify(schema)).byteLength,
        ).toBeLessThanOrEqual(1024 * 1024);
        expect(schema.flatMap((table) => table.columns).length).toBeLessThan(
          600,
        );
        for (const table of schema)
          for (const column of table.columns) {
            expect(names).toContain(column.name);
            for (const field of [
              table.schema,
              table.name,
              column.name,
              column.type,
            ])
              expect(
                new TextEncoder().encode(field).byteLength,
              ).toBeLessThanOrEqual(4096);
          }
      }),
    30_000,
  );
  it('handles comments/empty scripts and rejects malformed metadata or CSV', () => {
    const sql = "/* nested /* ; */ ; */ SELECT 'é;'; -- trailing";
    expect(duckDbStatements(sql, bindings.tokenize(sql))).toHaveLength(1);
    expect(
      duckDbStatements('-- comment', bindings.tokenize('-- comment')),
    ).toHaveLength(0);
    expect(() =>
      duckDbStatements('SELECT 1', { offsets: [999], types: [4] }),
    ).toThrow('offset');
    expect(() => duckDbCsvRows('a\n"bad')).toThrow('Unterminated');
  });
});
