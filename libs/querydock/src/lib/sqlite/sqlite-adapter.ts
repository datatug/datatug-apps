import type { Database, Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import type {
  QueryDockCell,
  QueryDockColumn,
  QueryDockSchemaTable,
} from '../execution';
import { QUERYDOCK_RUN_LIMITS } from '../execution';
import { QueryDockRuntimeError } from '../execution-errors';
import type { QueryDockBoundQuery, QueryDockBindingValue } from '../parameters';
import { QueryDockResultStream } from '../result-stream';
import type { QueryDockSeed } from '../snapshot';
import type {
  QueryDockDatabase,
  QueryDockEngineAdapter,
  QueryDockResultSink,
} from '../worker-server';
import {
  loadQueryDockSqliteModule,
  QUERYDOCK_SQLITE_VERSION,
  type QueryDockSqliteModule,
} from './sqlite-module';
import { tableSeedRows } from './seed-data';
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const quote = (value: string): string =>
  '"' + value.replaceAll('"', '""') + '"';
const systemTable = (name: string | 0): boolean =>
  [
    'sqlite_master',
    'sqlite_schema',
    'sqlite_temp_master',
    'sqlite_temp_schema',
  ].includes(String(name));
class SqliteDatabase implements QueryDockDatabase {
  readonly #sqlite: Sqlite3Static;
  readonly #db: Database;
  #phase: 'schema' | 'seed' | 'query' | 'metadata' = 'schema';
  #closed = false;
  #schemaDropTarget: string | undefined;
  readonly #authorizer = (
    _arg: number,
    action: number,
    arg1: string | 0,
    arg2: string | 0,
  ): number => {
    const c = this.#sqlite.capi;
    if (
      action === c.SQLITE_ATTACH ||
      action === c.SQLITE_DETACH ||
      action === c.SQLITE_CREATE_VTABLE ||
      action === c.SQLITE_DROP_VTABLE
    )
      return c.SQLITE_DENY;
    if (action === c.SQLITE_PRAGMA)
      return this.#phase === 'metadata' &&
        String(arg1).toLowerCase() === 'table_xinfo'
        ? c.SQLITE_OK
        : c.SQLITE_DENY;
    if (
      action === c.SQLITE_FUNCTION &&
      [
        'load_extension',
        'readfile',
        'writefile',
        'edit',
        'fts3_tokenizer',
        'csv',
        'fsdir',
        'zipfile',
      ].includes(String(arg2).toLowerCase())
    )
      return c.SQLITE_DENY;
    if (this.#phase !== 'schema') return c.SQLITE_OK;
    // Index/view definitions need column reads; SELECT and data writes remain denied.
    if (action === c.SQLITE_READ) return c.SQLITE_OK;
    if (action === c.SQLITE_DROP_TABLE || action === c.SQLITE_DROP_TEMP_TABLE)
      this.#schemaDropTarget = String(arg1);
    if (action === c.SQLITE_DELETE && this.#schemaDropTarget === arg1)
      return c.SQLITE_OK;
    // Schema-only DDL is enforced by SQLite's compiler, including CTEs/CTAS.
    if (
      [
        c.SQLITE_CREATE_INDEX,
        c.SQLITE_CREATE_TABLE,
        c.SQLITE_CREATE_TEMP_INDEX,
        c.SQLITE_CREATE_TEMP_TABLE,
        c.SQLITE_CREATE_TEMP_TRIGGER,
        c.SQLITE_CREATE_TEMP_VIEW,
        c.SQLITE_CREATE_TRIGGER,
        c.SQLITE_CREATE_VIEW,
        c.SQLITE_DROP_INDEX,
        c.SQLITE_DROP_TABLE,
        c.SQLITE_DROP_TEMP_INDEX,
        c.SQLITE_DROP_TEMP_TABLE,
        c.SQLITE_DROP_TEMP_TRIGGER,
        c.SQLITE_DROP_TEMP_VIEW,
        c.SQLITE_DROP_TRIGGER,
        c.SQLITE_DROP_VIEW,
        c.SQLITE_ALTER_TABLE,
        c.SQLITE_REINDEX,
        c.SQLITE_FUNCTION,
      ].some((value) => value === action)
    )
      return c.SQLITE_OK;
    if (
      [c.SQLITE_INSERT, c.SQLITE_UPDATE, c.SQLITE_DELETE, c.SQLITE_READ].some(
        (value) => value === action,
      ) &&
      systemTable(arg1)
    )
      return c.SQLITE_OK;
    return c.SQLITE_DENY;
  };
  constructor(module: QueryDockSqliteModule) {
    this.#sqlite = module.sqlite3;
    this.#db = new this.#sqlite.oo1.DB(':memory:', 'c');
    try {
      this.#db.exec(
        'PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; PRAGMA journal_mode=MEMORY;',
      );
      const c = this.#sqlite.capi;
      for (const [option, value] of [
        [c.SQLITE_DBCONFIG_DEFENSIVE, 1],
        [c.SQLITE_DBCONFIG_TRUSTED_SCHEMA, 0],
        [c.SQLITE_DBCONFIG_ENABLE_LOAD_EXTENSION, 0],
        [c.SQLITE_DBCONFIG_ENABLE_ATTACH_CREATE, 0],
        [c.SQLITE_DBCONFIG_ENABLE_ATTACH_WRITE, 0],
      ] as const)
        this.#check(c.sqlite3_db_config(this.#db, option, value));
      c.sqlite3_limit(this.#db, c.SQLITE_LIMIT_ATTACHED, 0);
      this.#check(c.sqlite3_set_authorizer(this.#db, this.#authorizer, 0));
    } catch (error) {
      this.dispose();
      throw error;
    }
  }
  #check(code: number): void {
    if (code !== this.#sqlite.capi.SQLITE_OK)
      throw new Error(String(this.#sqlite.capi.sqlite3_errmsg(this.#db)));
  }
  #assertOpen(): void {
    if (this.#closed) throw new Error('SQLite database is closed.');
  }
  async applySchema(sql: string): Promise<void> {
    this.#assertOpen();
    this.#phase = 'schema';
    this.#script(sql, []);
  }
  async applySeed(seed: QueryDockSeed): Promise<void> {
    this.#assertOpen();
    this.#phase = 'seed';
    if (seed.format === 'sql') {
      this.#script(seed.sql, []);
      return;
    }
    for (const table of seed.tables) {
      const rows = tableSeedRows(table, seed.format);
      const statement = this.#db.prepare(
        `INSERT INTO ${quote(table.table)} (${table.columns.map(quote).join(',')}) VALUES (${table.columns.map((_, i) => '?' + (i + 1)).join(',')})`,
      );
      try {
        for (const row of rows) {
          statement.bind(
            row.map((value) =>
              typeof value === 'boolean' ? Number(value) : value,
            ),
          );
          while (statement.step()) {
            /* INSERT RETURNING is not generated. */
          }
          statement.reset(true);
        }
      } finally {
        statement.finalize();
      }
    }
  }
  async query(
    query: QueryDockBoundQuery,
    sink: QueryDockResultSink,
  ): Promise<{
    changes: number;
    schema: readonly QueryDockSchemaTable[];
    truncated: boolean;
  }> {
    this.#assertOpen();
    this.#phase = 'query';
    const before = this.#db.changes(true);
    const sql =
      query.mode === 'explain'
        ? `EXPLAIN QUERY PLAN ${this.#singleStatement(query.sql)}`
        : query.sql;
    const captured = this.#script(sql, query.values, true);
    sink.columns(captured.columns);
    for (const row of captured.stream.rows) if (!sink.row(row)) break;
    const metadata = this.#schema();
    return {
      changes: this.#db.changes(true) - before,
      schema: metadata.tables,
      truncated: captured.stream.truncated || metadata.truncated,
    };
  }
  /** Native prepare/tail admission runs no statements, including when a later statement is rejected. */
  #singleStatement(sql: string): string {
    const { capi: c, wasm } = this.#sqlite;
    const bytes = encoder.encode(sql);
    if (sql.includes('\0') || bytes.length > 512 * 1024)
      throw new Error('Invalid SQL source.');
    const pointer = wasm.alloc(bytes.length + 1),
      holders = wasm.allocPtr(2);
    let offset = 0,
      count = 0,
      single = '';
    try {
      wasm.heap8u().set(bytes, pointer);
      wasm.poke8(pointer + bytes.length, 0);
      while (offset < bytes.length) {
        wasm.pokePtr(holders[0], 0);
        this.#check(
          c.sqlite3_prepare_v3(
            this.#db,
            pointer + offset,
            bytes.length - offset,
            0,
            holders[0],
            holders[1],
          ),
        );
        const statement = wasm.peekPtr(holders[0]),
          next = wasm.peekPtr(holders[1]) - pointer;
        if (next <= offset)
          throw new Error('SQLite did not advance its statement parser.');
        offset = next;
        if (!statement) continue;
        try {
          count++;
          single = c.sqlite3_sql(statement) ?? '';
        } finally {
          c.sqlite3_finalize(statement);
        }
      }
      if (count !== 1)
        throw new Error('Explain supports one statement, without ANALYZE.');
      return single;
    } finally {
      wasm.dealloc(pointer);
      wasm.dealloc(holders[0]);
    }
  }
  #script(
    sql: string,
    values: readonly QueryDockBindingValue[],
    capture = false,
  ): { stream: QueryDockResultStream; columns: readonly QueryDockColumn[] } {
    if (sql.includes('\0')) throw new Error('SQL cannot contain NUL bytes.');
    const bytes = encoder.encode(sql);
    if (bytes.byteLength > 512 * 1024)
      throw new Error('SQL exceeds the snapshot byte limit.');
    const { capi: c, wasm } = this.#sqlite;
    const pointer = wasm.alloc(bytes.length + 1);
    const holders = wasm.allocPtr(2);
    let offset = 0;
    let statementCount = 0;
    let stream = new QueryDockResultStream();
    stream.setColumns([]);
    let columns: QueryDockColumn[] = [];
    try {
      wasm.heap8u().set(bytes, pointer);
      wasm.poke8(pointer + bytes.length, 0);
      while (offset < bytes.length) {
        this.#schemaDropTarget = undefined;
        wasm.pokePtr(holders[0], 0);
        this.#check(
          c.sqlite3_prepare_v3(
            this.#db,
            pointer + offset,
            bytes.length - offset,
            0,
            holders[0],
            holders[1],
          ),
        );
        const statement = wasm.peekPtr(holders[0]);
        const next = wasm.peekPtr(holders[1]) - pointer;
        if (next <= offset)
          throw new Error('SQLite did not advance its statement parser.');
        offset = next;
        if (!statement) continue;
        statementCount++;
        try {
          const count = c.sqlite3_bind_parameter_count(statement);
          if (count > values.length)
            throw new Error(
              'Schema/seed SQL cannot contain unbound parameters.',
            );
          for (let i = 1; i <= count; i++) {
            const value = values[i - 1];
            let code: number;
            if (value === null) {
              // The pinned JS wrapper declares this int-returning C API as void.
              // Indices are validated against sqlite3_bind_parameter_count above.
              code = c.sqlite3_bind_null(statement, i) ?? c.SQLITE_OK;
            } else if (typeof value === 'string') {
              // Numeric pointer avoids the upstream string wrapper's pMem bug,
              // and explicit UTF-8 length preserves embedded NUL characters.
              const text = encoder.encode(value);
              const buffer = wasm.alloc(text.length + 1);
              try {
                wasm.heap8u().set(text, buffer);
                wasm.poke8(buffer + text.length, 0);
                code = c.sqlite3_bind_text(
                  statement,
                  i,
                  buffer,
                  text.length,
                  c.SQLITE_TRANSIENT,
                );
              } finally {
                wasm.dealloc(buffer);
              }
            } else if (typeof value === 'number')
              code = Number.isSafeInteger(value)
                ? c.sqlite3_bind_int64(statement, i, BigInt(value))
                : c.sqlite3_bind_double(statement, i, value);
            else
              code = c.sqlite3_bind_int64(statement, i, BigInt(Number(value)));
            this.#check(code);
          }
          const width = c.sqlite3_column_count(statement);
          const declared = Array.from({ length: width }, (_, i) => ({
            name: c.sqlite3_column_name(statement, i),
            type: c.sqlite3_column_decltype(statement, i) ?? 'unknown',
          }));
          if (capture) {
            columns = declared;
            stream = new QueryDockResultStream();
            stream.setColumns(columns);
          }
          const observed: string[] = Array(width).fill('null');
          for (;;) {
            const code = c.sqlite3_step(statement);
            if (code === c.SQLITE_DONE) break;
            if (code !== c.SQLITE_ROW) this.#check(code);
            if (!capture) continue;
            if (stream.rows.length >= QUERYDOCK_RUN_LIMITS.rows) {
              stream.truncate();
              break;
            }
            const used = Math.min(width, QUERYDOCK_RUN_LIMITS.columns);
            let rawBytes = 0;
            for (let i = 0; i < used; i++) {
              const type = c.sqlite3_column_type(statement, i);
              if (type === c.SQLITE_TEXT || type === c.SQLITE_BLOB)
                rawBytes += c.sqlite3_column_bytes(statement, i);
            }
            if (rawBytes > QUERYDOCK_RUN_LIMITS.cellBytes) {
              stream.truncate();
              break;
            }
            const row: QueryDockCell[] = Array(width).fill(null);
            for (let i = 0; i < used; i++) {
              const type = c.sqlite3_column_type(statement, i);
              let storage = 'null';
              if (type === c.SQLITE_INTEGER) {
                row[i] = c.sqlite3_column_int64(statement, i);
                storage = 'integer';
              } else if (type === c.SQLITE_FLOAT) {
                row[i] = c.sqlite3_column_double(statement, i);
                storage = 'real';
              } else if (type === c.SQLITE_TEXT || type === c.SQLITE_BLOB) {
                const size = c.sqlite3_column_bytes(statement, i);
                const data = wasm
                  .heap8u()
                  .slice(
                    c.sqlite3_column_blob(statement, i),
                    c.sqlite3_column_blob(statement, i) + size,
                  );
                row[i] = type === c.SQLITE_TEXT ? decoder.decode(data) : data;
                storage = type === c.SQLITE_TEXT ? 'text' : 'blob';
              }
              if (storage !== 'null')
                observed[i] =
                  observed[i] === 'null' || observed[i] === storage
                    ? storage
                    : 'mixed';
            }
            if (!stream.addRow(row)) break;
          }
          if (capture)
            columns = declared
              .map((column, i) => ({
                ...column,
                type: observed[i] === 'null' ? column.type : observed[i],
              }))
              .slice(0, QUERYDOCK_RUN_LIMITS.columns);
        } finally {
          c.sqlite3_finalize(statement);
        }
      }
      if (capture && !statementCount) throw new Error('Enter a SQL statement.');
      return { stream, columns };
    } finally {
      wasm.dealloc(pointer);
      wasm.dealloc(holders[0]);
    }
  }
  #schema(): { tables: QueryDockSchemaTable[]; truncated: boolean } {
    this.#phase = 'metadata';
    const tables: QueryDockSchemaTable[] = [];
    let truncated = false,
      metadataBytes = 0;
    try {
      for (const schema of ['main', 'temp'] as const) {
        const objects = this.#db.exec({
          sql: `SELECT name,type FROM ${schema}.sqlite_schema WHERE type IN ('table','view') AND name NOT LIKE 'sqlite_%' ORDER BY name`,
          rowMode: 'array',
          returnValue: 'resultRows',
        });
        for (const object of objects) {
          if (tables.length >= 128) {
            truncated = true;
            break;
          }
          const name = String(object[0]);
          const columns = this.#db.exec({
            sql: `PRAGMA ${schema}.table_xinfo(${quote(name)})`,
            rowMode: 'array',
            returnValue: 'resultRows',
          });
          const table: QueryDockSchemaTable = {
            schema,
            name,
            kind: object[1] === 'view' ? 'view' : 'table',
            columns: columns.slice(0, 1000).map((row) => ({
              name: String(row[1]),
              type: String(row[2]),
              nullable: Number(row[3]) === 0,
              primaryKeyPosition: Number(row[5]),
            })),
          };
          if (
            [
              table.name,
              ...table.columns.flatMap((column) => [column.name, column.type]),
            ].some((value) => encoder.encode(value).length > 4096)
          ) {
            truncated = true;
            continue;
          }
          const size = encoder.encode(JSON.stringify(table)).length;
          if (size + metadataBytes > 1024 * 1024) {
            truncated = true;
            break;
          }
          metadataBytes += size;
          tables.push(table);
          if (columns.length > 1000) truncated = true;
        }
      }
      return { tables, truncated };
    } finally {
      this.#phase = 'query';
    }
  }
  dispose(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#db.close();
  }
}
export async function createQueryDockSqliteAdapter(
  engineVersion: string = QUERYDOCK_SQLITE_VERSION,
  wasmUrl?: string,
): Promise<QueryDockEngineAdapter> {
  if (engineVersion !== QUERYDOCK_SQLITE_VERSION)
    throw new QueryDockRuntimeError(
      'engine',
      'Unsupported SQLite engine version.',
      'engine',
    );
  const module = await loadQueryDockSqliteModule(wasmUrl);
  const databases = new Set<SqliteDatabase>();
  return {
    engine: 'sqlite',
    engineVersion: module.sqlite3.version.libVersion,
    async createDatabase() {
      const database = new SqliteDatabase(module);
      databases.add(database);
      return database;
    },
    dispose() {
      for (const database of databases) database.dispose();
      databases.clear();
    },
  };
}
