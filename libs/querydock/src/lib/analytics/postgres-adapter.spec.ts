import { describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { parse } from '@pgsql/parser/v18';
import {
  createPostgresAdapter,
  POSTGRES_ENGINE_VERSION,
  type PostgresAdapterOptions,
} from './postgres-adapter';
import { postgresStatements } from './postgres-script';
import { bindNamedParameters } from '../parameters';
import { QueryDockResultStream } from '../result-stream';
import type {
  QueryDockDatabase,
  QueryDockEngineAdapter,
} from '../worker-server';

let trustedAssets:
  Promise<NonNullable<PostgresAdapterOptions['assets']>> | undefined;
function nativeAssets() {
  // Match browser bootstrap: reuse immutable binaries, never mutable database
  // state. The first load and compilation still happen inside usingDatabase.
  return (trustedAssets ??= (async () => {
    const dist = dirname(
      createRequire(import.meta.url).resolve('@electric-sql/pglite'),
    );
    const [pg, init, data] = await Promise.all(
      ['pglite.wasm', 'initdb.wasm', 'pglite.data'].map((file) =>
        readFile(join(dist, file)),
      ),
    );
    const [pgliteWasmModule, initdbWasmModule] = await Promise.all([
      WebAssembly.compile(new Uint8Array(pg)),
      WebAssembly.compile(new Uint8Array(init)),
    ]);
    return {
      pgliteWasmModule,
      initdbWasmModule,
      fsBundle: new Blob([new Uint8Array(data)]),
    };
  })());
}

async function usingDatabase(
  test: (
    db: QueryDockDatabase,
    adapter: QueryDockEngineAdapter,
  ) => Promise<void>,
) {
  const adapter = await createPostgresAdapter(POSTGRES_ENGINE_VERSION, {
    parse,
    assets: await nativeAssets(),
  });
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
  const info = await db.query(
    bindNamedParameters(sql, parameters, 'postgres'),
    {
      columns: (columns) => stream.setColumns(columns),
      row: (row) => !!stream.addRow(row),
    },
  );
  return {
    ...info,
    rows: stream.rows,
    columns: stream.columns,
    truncated: stream.truncated || ('truncated' in info && info.truncated),
  };
}
describe('real pinned PostgreSQL PGlite WASM', () => {
  it('accepts empty setup SQL while still executing the active query and rejecting an empty query', async () =>
    usingDatabase(async (db) => {
      await db.applySchema('CREATE TABLE t(i INTEGER);');
      for (const sql of [
        '',
        ' \t\r\n',
        '-- only a comment\n',
        '/* comment */ ;',
      ]) {
        await db.applySeed({ format: 'sql', sql });
        await db.applySchema(sql);
      }
      expect((await run(db, 'SELECT 42::integer AS answer')).rows).toEqual([
        [42],
      ]);
      expect((await run(db, 'SELECT COUNT(*) FROM t')).rows).toEqual([['0']]);
      await expect(run(db, '')).rejects.toThrow(/empty/i);
      await expect(run(db, '-- only a comment')).rejects.toThrow(/empty/i);
      await expect(run(db, '  \t\n')).rejects.toThrow(/empty/i);
    }));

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
              'postgres',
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
            ...bindNamedParameters('DELETE FROM explain_check', {}, 'postgres'),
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
                'postgres',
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
            ...bindNamedParameters("SELECT 'a;b'", {}, 'postgres'),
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

  it(
    'reports the real server version and binds repeated values across native parsed statements',
    async () =>
      usingDatabase(async (db) => {
        expect((await run(db, 'SHOW server_version')).rows).toEqual([['18.6']]);
        const result = await run(
          db,
          "CREATE TABLE t(i integer); INSERT INTO t VALUES (:n); SELECT 'é;中文' AS label, $$a;b$$ AS text, :s::text, :n::integer + :n::integer, :b::boolean, :nil::text FROM t",
          {
            n: { type: 'number', value: 7 },
            s: { type: 'string', value: "x');DROP TABLE t;--" },
            b: { type: 'boolean', value: true },
            nil: { type: 'null', value: null },
          },
        );
        expect(result.changes).toBe(1);
        expect(
          (await run(db, 'EXPLAIN SELECT 1')).rows.flat().join(' '),
        ).toMatch(/Result/);
        expect(result.rows).toEqual([
          ['é;中文', 'a;b', "x');DROP TABLE t;--", 14, true, null],
        ]);
      }),
    30_000,
  );
  it('parses native SQL-standard function bodies without splitting internal semicolons', async () =>
    usingDatabase(async (db) => {
      const sql =
        'CREATE FUNCTION two() RETURNS integer LANGUAGE SQL BEGIN ATOMIC SELECT 1; SELECT 2; END; SELECT two()';
      expect(await postgresStatements(sql, parse)).toHaveLength(2);
      expect((await run(db, sql)).rows).toEqual([[2]]);
    }));
  it('allows disposable internal files and denies devices, host files, program execution and extension loading', async () =>
    usingDatabase(async (db) => {
      const fetch = vi.spyOn(globalThis, 'fetch');
      try {
        expect(
          (await run(db, "SELECT pg_read_file('PG_VERSION')")).rows,
        ).toEqual([['18\n']]);
        for (const sql of [
          "SELECT pg_read_file('/dev/null')",
          "SELECT pg_read_binary_file('/dev/random',0,1)",
          "SELECT pg_read_file('/proc/self/fd/0')",
          "COPY (SELECT 1) TO '/dev/stdout'",
          "SELECT pg_read_file('/etc/passwd')",
          "COPY (SELECT 1) TO PROGRAM 'locale -a'",
          "DO $$ BEGIN EXECUTE 'COPY (SELECT 1) TO PROGRAM ''locale -a'''; END $$",
          'CREATE EXTENSION dblink',
          'CREATE EXTENSION cube',
          "LOAD 'https://example.invalid/plugin.so'",
          "DO $$ BEGIN EXECUTE 'LOAD ''https://example.invalid/plugin.so'''; END $$",
          "DO $$ BEGIN EXECUTE 'CREATE EXTENSION dblink'; END $$",
          "LOAD 'http'",
        ])
          await expect(run(db, sql), sql).rejects.toThrow();
        expect(fetch).not.toHaveBeenCalled();
        expect((await run(db, 'SELECT 7')).rows).toEqual([[7]]);
      } finally {
        fetch.mockRestore();
      }
    }));
  it('never shares a database or device-backed storage between fresh fiddle runs', async () =>
    usingDatabase(async (db, adapter) => {
      await db.applySchema('CREATE TABLE secret_draft(i integer)');
      await db.applySeed({
        format: 'sql',
        sql: 'INSERT INTO secret_draft VALUES(5)',
      });
      await db.dispose();
      const fresh = await adapter.createDatabase();
      try {
        await expect(run(fresh, 'SELECT * FROM secret_draft')).rejects.toThrow(
          /does not exist/,
        );
      } finally {
        await fresh.dispose();
      }
    }));
  it('imports mapped JSON and CSV and returns native schema, row counts and exact types', async () =>
    usingDatabase(async (db) => {
      await db.applySchema(
        'CREATE TABLE boats(id bigint PRIMARY KEY, name text NOT NULL)',
      );
      await db.applySeed({
        format: 'json',
        tables: [
          {
            table: 'boats',
            fileName: 'boats.json',
            columns: ['id', 'name'],
            content: '[{"id":1,"name":"A"}]',
          },
        ],
      });
      await db.applySeed({
        format: 'csv',
        tables: [
          {
            table: 'boats',
            fileName: 'boats.csv',
            columns: ['id', 'name'],
            content: 'id,name\n2,"B,C"\n',
          },
        ],
      });
      const result = await run(
        db,
        "UPDATE boats SET name=name||'!' RETURNING id,name",
      );
      expect(result.rows).toEqual([
        ['1', 'A!'],
        ['2', 'B,C!'],
      ]);
      expect(result.changes).toBe(2);
      expect(result.columns[0].type).toBe('bigint');
      expect(
        (
          await run(
            db,
            'SELECT 9223372036854775807::bigint, 12345678901234567890.123456789::numeric',
          )
        ).rows,
      ).toEqual([['9223372036854775807', '12345678901234567890.123456789']]);
      expect('schema' in result && result.schema).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: 'boats',
            columns: expect.arrayContaining([
              expect.objectContaining({ name: 'id', primaryKeyPosition: 1 }),
              expect.objectContaining({ name: 'name', nullable: false }),
            ]),
          }),
        ]),
      );
    }));
  it('bounds displayed rows/bytes while preserving complete affected-row count', async () =>
    usingDatabase(async (db) => {
      await db.applySchema('CREATE TABLE counts(i integer)');
      const changed = await run(
        db,
        'INSERT INTO counts SELECT generate_series(1,1200) RETURNING i',
      );
      expect(changed.changes).toBe(1200);
      expect(changed.rows).toHaveLength(1000);
      expect(changed.truncated).toBe(true);
      const large = await run(db, "SELECT repeat('x',1048577)");
      expect(large.rows).toHaveLength(0);
      expect(large.truncated).toBe(true);
    }));
  it('rejects non-DDL before applying a partial schema, and returns native errors', async () =>
    usingDatabase(async (db) => {
      await expect(
        db.applySchema(
          'CREATE TABLE must_not_exist(i int); INSERT INTO must_not_exist VALUES(1)',
        ),
      ).rejects.toThrow('DDL only');
      await expect(run(db, 'SELECT * FROM must_not_exist')).rejects.toThrow(
        'does not exist',
      );
      await expect(run(db, 'SELECT unknown_column')).rejects.toThrow(
        'does not exist',
      );
      await expect(createPostgresAdapter('0.5.15', { parse })).rejects.toThrow(
        'Unsupported',
      );
    }));
});
