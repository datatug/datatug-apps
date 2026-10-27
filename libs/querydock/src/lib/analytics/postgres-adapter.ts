import { QUERYDOCK_ENGINE_VERSIONS } from '../engine-versions';
import { BoundedAnalyticsSchema } from './schema-bounds';
import { PGlite, MemoryFS, type Results } from '@electric-sql/pglite';
import type { QueryDockCell } from '../execution';
import { QUERYDOCK_RUN_LIMITS } from '../execution';
import { QueryDockRuntimeError } from '../execution-errors';
import type { QueryDockBoundQuery } from '../parameters';
import type { QueryDockSeed } from '../snapshot';
import type {
  QueryDockDatabase,
  QueryDockEngineAdapter,
  QueryDockResultSink,
} from '../worker-server';
import { duckDbIdentifier, duckDbSeedRows } from './duckdb-seed';
import type { DuckDbSchemaTable } from './duckdb-adapter';
import {
  postgresStatements,
  type PostgresParser,
  type PostgresStatement,
} from './postgres-script';
export const PGLITE_PACKAGE_VERSION = '0.5.11';
export const POSTGRES_ENGINE_VERSION = QUERYDOCK_ENGINE_VERSIONS.postgres;
export const POSTGRES_ASSET_DIRECTORY = `engines/pglite/${PGLITE_PACKAGE_VERSION}`;
/** Pinned Emscripten MEMFS mayOpen runs on resolved nodes, including symlink targets. */
interface PrivateFsNode {
  readonly mode: number;
}
interface PrivateFs {
  mayOpen(node: PrivateFsNode | null, flags: number): number;
  isChrdev(mode: number): boolean;
}
function fenceEngine(pg: PGlite): void {
  // All storage is a new MemoryFS. No host/OPFS/IDB handles, user bundles or
  // extension registry are admitted. Regular engine-private files are permitted.
  const fs: PrivateFs = pg.Module.FS as typeof pg.Module.FS & PrivateFs;
  if (typeof fs.mayOpen !== 'function' || typeof fs.isChrdev !== 'function')
    throw new QueryDockRuntimeError(
      'engine',
      'PGlite filesystem fence is unavailable.',
      'engine',
    );
  const mayOpen = fs.mayOpen.bind(fs);
  fs.mayOpen = (node, flags) =>
    node && ![0o100000, 0o040000].includes(node.mode & 0o170000)
      ? 2
      : mayOpen(node, flags); // Emscripten EACCES=2
  // Return a native failure rather than throw through a WASM callback (which can
  // leave the engine unusable). This also applies to commands hidden in PL/pgSQL.
  pg.handleExternalCmd = () => 0;
}
function pgCell(value: unknown): QueryDockCell {
  if (value === null || value === undefined) return null;
  if (value instanceof Uint8Array) return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number')
    return Number.isFinite(value) ? value : String(value);
  return JSON.stringify(value, (_key, item: unknown) =>
    typeof item === 'bigint' ? item.toString() : item,
  );
}
class PostgresDatabase implements QueryDockDatabase {
  #closed = false;
  constructor(
    private readonly pg: PGlite,
    private readonly parse: PostgresParser,
  ) {}
  private async execute(
    statement: PostgresStatement,
  ): Promise<Results<unknown[]>> {
    if (this.#closed)
      throw new QueryDockRuntimeError(
        'engine',
        'PostgreSQL database is closed.',
        'engine',
      );
    return this.pg.query<unknown[]>(statement.sql, [...statement.values], {
      rowMode: 'array',
    });
  }
  async applySchema(sql: string): Promise<void> {
    if (!sql.trim()) return;
    for (const statement of await postgresStatements(sql, this.parse, [], true))
      await this.execute(statement);
  }
  async applySeed(seed: QueryDockSeed): Promise<void> {
    if (seed.format === 'sql') {
      if (!seed.sql.trim()) return;
      for (const statement of await postgresStatements(seed.sql, this.parse))
        await this.execute(statement);
      return;
    }
    for (const file of seed.tables) {
      const sql = `INSERT INTO ${duckDbIdentifier(file.table)} (${file.columns.map(duckDbIdentifier).join(',')}) VALUES (${file.columns.map((_, i) => `$${i + 1}`).join(',')})`;
      for (const row of duckDbSeedRows(file, seed.format))
        await this.pg.query(sql, [...row]);
    }
  }
  private async metadata(): Promise<{
    schema: DuckDbSchemaTable[];
    truncated: boolean;
  }> {
    const result = await this.pg.query<{
      schema_name: string;
      table_name: string;
      kind: 'table' | 'view';
      column_name: string;
      type: string;
      nullable: boolean;
      primary_key_position: number;
    }>(`SELECT n.nspname AS schema_name, c.relname AS table_name,
      CASE WHEN c.relkind IN ('v', 'm') THEN 'view' ELSE 'table' END AS kind,
      a.attname AS column_name, format_type(a.atttypid, a.atttypmod) AS type, NOT a.attnotnull AS nullable,
      COALESCE((SELECT array_position(k.conkey, a.attnum) FROM pg_constraint k WHERE k.conrelid = c.oid AND k.contype = 'p' LIMIT 1), 0) AS primary_key_position
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_attribute a ON a.attrelid = c.oid
      WHERE c.relkind IN ('r', 'p', 'v', 'm') AND a.attnum > 0 AND NOT a.attisdropped
      AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg_toast%'
      ORDER BY n.nspname, c.relname, a.attnum LIMIT 10001`);
    const bounded = new BoundedAnalyticsSchema(result.rows.length > 10000);
    for (const row of result.rows.slice(0, 10000)) {
      bounded.add(row.schema_name, row.table_name, row.kind, {
        name: row.column_name,
        type: row.type,
        nullable: row.nullable,
        primaryKeyPosition: row.primary_key_position,
      });
    }
    return bounded.result();
  }
  async query(
    query: QueryDockBoundQuery,
    sink: QueryDockResultSink,
  ): Promise<{
    changes: number;
    schema: DuckDbSchemaTable[];
    truncated: boolean;
  }> {
    const statements = await postgresStatements(
      query.sql,
      this.parse,
      query.values,
    );
    if (!statements.length)
      throw new QueryDockRuntimeError(
        'query',
        'Query cannot be empty.',
        'query',
      );
    if (query.mode === 'explain') {
      if (
        statements.length !== 1 ||
        ![
          'SelectStmt',
          'InsertStmt',
          'UpdateStmt',
          'DeleteStmt',
          'MergeStmt',
        ].includes(statements[0].kind)
      )
        throw new QueryDockRuntimeError(
          'query',
          'Explain supports one SELECT or DML statement, without ANALYZE.',
          'query',
        );
      statements[0] = {
        ...statements[0],
        sql: `EXPLAIN (FORMAT TEXT) ${statements[0].sql}`,
        kind: 'ExplainStmt',
      };
    }
    let changes = 0;
    for (let i = 0; i < statements.length; i++) {
      const result = await this.execute(statements[i]);
      if (
        ['INSERT', 'UPDATE', 'DELETE', 'MERGE'].includes(result.command ?? '')
      )
        changes += result.affectedRows ?? 0;
      if (i !== statements.length - 1) continue;
      const oids = [...new Set(result.fields.map((field) => field.dataTypeID))];
      const types = oids.length
        ? await this.pg.query<{ oid: number; type: string }>(
            'SELECT oid::int, format_type(oid, NULL) AS type FROM pg_type WHERE oid = ANY($1::oid[])',
            [oids],
          )
        : { rows: [] };
      const names = new Map(types.rows.map((type) => [type.oid, type.type]));
      sink.columns(
        result.fields.map((field) => ({
          name: field.name,
          type: names.get(field.dataTypeID) ?? `oid:${field.dataTypeID}`,
        })),
      );
      for (const row of result.rows)
        if (
          !sink.row(
            row.map((value, index) =>
              index < QUERYDOCK_RUN_LIMITS.columns ? pgCell(value) : null,
            ),
          )
        )
          break;
    }
    if (!Number.isSafeInteger(changes) || changes < 0)
      throw new QueryDockRuntimeError(
        'query',
        'Invalid PostgreSQL affected-row count.',
        'query',
      );
    return { changes, ...(await this.metadata()) };
  }
  async dispose(): Promise<void> {
    if (!this.#closed) {
      this.#closed = true;
      await this.pg.close();
    }
  }
}
export interface PostgresAdapterOptions {
  readonly parse: PostgresParser;
  /** Trusted loader only; never provided by snapshots or the worker protocol. */
  readonly assets?: {
    pgliteWasmModule: WebAssembly.Module;
    initdbWasmModule: WebAssembly.Module;
    fsBundle: Blob;
  };
}
export async function createPostgresAdapter(
  expectedVersion: string,
  options: PostgresAdapterOptions,
): Promise<QueryDockEngineAdapter> {
  if (expectedVersion !== POSTGRES_ENGINE_VERSION)
    throw new QueryDockRuntimeError(
      'engine',
      'Unsupported PostgreSQL engine version.',
      'engine',
    );
  const open = async (): Promise<PostgresDatabase> => {
    const exactText = (value: string): string => value;
    const pg = await PGlite.create({
      dataDir: 'memory://',
      fs: new MemoryFS(),
      debug: 0,
      parsers: {
        20: exactText,
        1700: exactText,
        1082: exactText,
        1083: exactText,
        1114: exactText,
        1184: exactText,
        1186: exactText,
        1266: exactText,
      },
      ...options.assets,
    });
    try {
      fenceEngine(pg);
      const version = await pg.query<{ server_version: string }>(
        'SHOW server_version',
      );
      if (version.rows[0]?.server_version !== POSTGRES_ENGINE_VERSION)
        throw new QueryDockRuntimeError(
          'engine',
          'Loaded PostgreSQL version differs from the snapshot.',
          'engine',
        );
      return new PostgresDatabase(pg, options.parse);
    } catch (error) {
      await pg.close();
      throw error;
    }
  };
  let ready: PostgresDatabase | undefined = await open(),
    disposed = false;
  return {
    engine: 'postgres',
    engineVersion: POSTGRES_ENGINE_VERSION,
    async createDatabase() {
      if (disposed)
        throw new QueryDockRuntimeError(
          'engine',
          'PostgreSQL adapter is disposed.',
          'engine',
        );
      const db = ready ?? (await open());
      ready = undefined;
      return db;
    },
    async dispose() {
      if (!disposed) {
        disposed = true;
        await ready?.dispose();
        ready = undefined;
      }
    },
  };
}
