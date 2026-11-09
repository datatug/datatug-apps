import { BoundedAnalyticsSchema } from './schema-bounds';
import { Type, type Schema } from 'apache-arrow';
import type { QueryDockCell } from '../execution';
import type { DuckDbRecordBatch, DuckDbTable } from './duckdb-host';
import { QUERYDOCK_RUN_LIMITS } from '../execution';
import { QueryDockRuntimeError } from '../execution-errors';
import type { QueryDockBoundQuery } from '../parameters';
import type { QueryDockSeed } from '../snapshot';
import type {
  QueryDockDatabase,
  QueryDockEngineAdapter,
  QueryDockResultSink,
} from '../worker-server';
import {
  DUCKDB_ENGINE_VERSION,
  type DuckDbConnection,
  type DuckDbHost,
} from './duckdb-host';
import {
  assertDuckDbSchemaStatement,
  duckDbStatements,
  type DuckDbScriptStatement,
} from './duckdb-script';
import { duckDbIdentifier, duckDbSeedRows } from './duckdb-seed';

/** Native buffer-manager limit, not a promise about total WASM/Arrow/JS memory. */
export const DUCKDB_BUFFER_MEMORY_LIMIT = '128MiB';
const securitySettings = Object.freeze({
  allow_unsigned_extensions: 'false',
  allow_community_extensions: 'false',
  autoinstall_known_extensions: 'false',
  autoload_known_extensions: 'false',
  enable_external_access: 'false',
  allow_persistent_secrets: 'false',
  allowed_paths: '[]',
  allowed_directories: '[]',
  allowed_configs: '[]',
  lock_configuration: 'true',
  temp_directory: '',
  threads: '1',
});
async function harden(connection: DuckDbConnection): Promise<void> {
  // These are trusted constants, executed before any fixture content. Unsupported
  // settings fail initialization rather than quietly weakening a capability fence.
  for (const sql of [
    "SET temp_directory = ''",
    `SET memory_limit = '${DUCKDB_BUFFER_MEMORY_LIMIT}'`,
    'SET threads = 1',
    'SET allowed_paths = []',
    'SET allowed_directories = []',
    'SET allowed_configs = []',
    'SET allow_persistent_secrets = false',
    'SET autoinstall_known_extensions = false',
    'SET autoload_known_extensions = false',
    'SET allow_community_extensions = false',
    'SET enable_external_access = false',
    'SET lock_configuration = true',
  ])
    await connection.query(sql);
  const settings = await connection.query(
    'SELECT name, value FROM duckdb_settings()',
  );
  const observed = new Map<string, string>();
  for (let i = 0; i < settings.numRows; i++) {
    const row = settings.get(i) as Record<string, unknown> | null;
    observed.set(String(row?.['name']), String(row?.['value']));
  }
  for (const [name, expected] of Object.entries(securitySettings))
    if (observed.get(name) !== expected)
      throw new QueryDockRuntimeError(
        'engine',
        `DuckDB capability setting ${name} was not enforced.`,
        'engine',
      );
  if (observed.get('memory_limit') !== '128.0 MiB')
    throw new QueryDockRuntimeError(
      'engine',
      'DuckDB buffer memory limit was not enforced.',
      'engine',
    );
}
function exactChanges(value: unknown): number {
  if (
    (typeof value !== 'number' && typeof value !== 'bigint') ||
    value < 0 ||
    !Number.isSafeInteger(Number(value))
  )
    throw new QueryDockRuntimeError(
      'query',
      'DuckDB change count exceeds the supported integer range.',
      'query',
    );
  return Number(value);
}
function cell(value: unknown): QueryDockCell {
  if (value === null || value === undefined) return null;
  if (value instanceof Uint8Array) return value;
  if (value instanceof Date) return value.toISOString();
  // Preserve exact 64/128-bit values without lossy number conversion. The column
  // retains its native Arrow type; the portable cell contract permits exact text.
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number')
    return Number.isFinite(value) ? value : String(value);
  return JSON.stringify(value, (_key, item: unknown) =>
    typeof item === 'bigint' ? item.toString() : item,
  );
}
function nativeCell(
  batch: DuckDbRecordBatch | DuckDbTable,
  column: number,
  row: number,
): QueryDockCell {
  const vector = batch.getChildAt(column);
  const value: unknown = vector?.get(row);
  if (value === null || value === undefined || !vector) return null;
  const type = vector.type;
  if (type.typeId === Type.Decimal && value instanceof Uint32Array) {
    const scaled = value.toString(),
      scale = (type as { scale: number }).scale;
    const negative = scaled.startsWith('-'),
      digits = negative ? scaled.slice(1) : scaled;
    const padded = digits.padStart(Math.max(1, scale + 1), '0');
    return (
      (negative ? '-' : '') +
      (scale > 0
        ? `${padded.slice(0, -scale)}.${padded.slice(-scale)}`
        : padded + '0'.repeat(-scale))
    );
  }
  if (type.typeId === Type.Date && typeof value === 'number')
    return new Date(value).toISOString().slice(0, 10);
  if (type.typeId === Type.Timestamp) {
    const dataChunks = vector.data ?? [];
    let offset = row;
    for (const chunk of dataChunks) {
      const values = (chunk as { values?: BigInt64Array; length?: number }).values;
      const length = (chunk as { length?: number }).length ?? values?.length ?? 0;
      if (offset >= length) {
        offset -= length;
        continue;
      }
      if (values instanceof BigInt64Array) {
        const raw = values[(chunk as { offset?: number }).offset ?? 0 + offset];
        const unit = (type as { unit: number }).unit;
        const precision = [0, 3, 6, 9][unit],
          factor = 10n ** BigInt(precision);
        let seconds = raw / factor,
          fraction = raw % factor;
        if (fraction < 0n) {
          seconds--;
          fraction += factor;
        }
        const base = new Date(Number(seconds * 1000n))
          .toISOString()
          .replace('.000Z', '');
        return (
          base +
          (precision
            ? '.' + fraction.toString().padStart(precision, '0')
            : '') +
          ((type as { timezone?: string }).timezone ? 'Z' : '')
        );
      }
      break;
    }
  }
  return cell(value);
}
function columns(schema: Schema): { name: string; type: string }[] {
  return schema.fields.map((field) => ({
    name: field.name,
    type: field.type.toString(),
  }));
}
function emitBatch(
  batch: DuckDbRecordBatch | DuckDbTable,
  sink: QueryDockResultSink,
): boolean {
  for (let i = 0; i < batch.numRows; i++) {
    const values = batch.schema.fields.map((_: unknown, index: number) =>
      index < QUERYDOCK_RUN_LIMITS.columns ? nativeCell(batch, index, i) : null,
    );
    if (!sink.row(values)) return false;
  }
  return true;
}
export interface DuckDbSchemaTable {
  readonly schema: string;
  readonly name: string;
  readonly kind: 'table' | 'view';
  readonly columns: readonly {
    name: string;
    type: string;
    nullable: boolean;
    primaryKeyPosition: number;
  }[];
}
async function schemaMetadata(
  connection: DuckDbConnection,
): Promise<{ schema: DuckDbSchemaTable[]; truncated: boolean }> {
  const table =
    await connection.query(`SELECT t.table_schema, t.table_name, t.table_type,
    c.column_name, c.data_type, c.is_nullable,
    COALESCE((SELECT list_position(k.constraint_column_names, c.column_name)
      FROM duckdb_constraints() k WHERE k.database_name = current_database()
      AND k.schema_name = t.table_schema AND k.table_name = t.table_name
      AND k.constraint_type = 'PRIMARY KEY' LIMIT 1), 0) AS pk_position
    FROM information_schema.tables t JOIN information_schema.columns c
    ON c.table_catalog = t.table_catalog AND c.table_schema = t.table_schema AND c.table_name = t.table_name
    WHERE t.table_catalog = current_database() AND t.table_schema NOT IN ('information_schema', 'pg_catalog')
    ORDER BY t.table_schema, t.table_name, c.ordinal_position LIMIT 10001`);
  const bounded = new BoundedAnalyticsSchema(table.numRows > 10000);
  for (let i = 0; i < Math.min(table.numRows, 10000); i++) {
    const row = table.get(i) as Record<string, unknown> | null;
    bounded.add(
      String(row?.['table_schema']),
      String(row?.['table_name']),
      row?.['table_type'] === 'VIEW' ? 'view' : 'table',
      {
        name: String(row?.['column_name']),
        type: String(row?.['data_type']),
        nullable: row?.['is_nullable'] === 'YES',
        primaryKeyPosition: Number(row?.['pk_position']),
      },
    );
  }
  return bounded.result();
}
class DuckDbDatabase implements QueryDockDatabase {
  #closed = false;
  constructor(
    private readonly host: DuckDbHost,
    private readonly connection: DuckDbConnection,
  ) {}
  private async statements(
    sql: string,
    values?: QueryDockBoundQuery['values'],
  ) {
    if (this.#closed)
      throw new QueryDockRuntimeError(
        'engine',
        'DuckDB database is closed.',
        'engine',
      );
    return duckDbStatements(sql, await this.host.tokenize(sql), values);
  }
  async applySchema(sql: string): Promise<void> {
    const statements = await this.statements(sql);
    for (const statement of statements) assertDuckDbSchemaStatement(statement);
    for (const statement of statements) await this.execute(statement);
  }
  async applySeed(seed: QueryDockSeed): Promise<void> {
    if (seed.format === 'sql') {
      for (const statement of await this.statements(seed.sql))
        await this.execute(statement);
      return;
    }
    for (const file of seed.tables) {
      const rows = duckDbSeedRows(file, seed.format);
      const sql = `INSERT INTO ${duckDbIdentifier(file.table)} (${file.columns.map(duckDbIdentifier).join(',')}) VALUES (${file.columns.map((_, i) => `$${i + 1}`).join(',')})`;
      const prepared = await this.connection.prepare(sql);
      try {
        for (const row of rows) await prepared.query(...row);
      } finally {
        await prepared.close();
      }
    }
  }
  private async execute(
    statement: DuckDbScriptStatement,
    sink?: QueryDockResultSink,
  ): Promise<number> {
    if (
      [
        'INSTALL',
        'LOAD',
        'ATTACH',
        'DETACH',
        'COPY',
        'EXPORT',
        'IMPORT',
      ].includes(statement.words[0] ?? '')
    )
      throw new QueryDockRuntimeError(
        'query',
        'DuckDB external I/O statements are unavailable.',
        'query',
      );
    const prepared = await this.connection.prepare(statement.sql);
    try {
      // DuckDB returns native Count for DML without RETURNING. With RETURNING,
      // its complete materialized result gives the actual affected-row count,
      // independently of the smaller displayed prefix. This is not a memory cap.
      const command =
        statement.words[0] === 'WITH'
          ? statement.words.find((word) =>
              ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'MERGE'].includes(word),
            )
          : statement.words[0];
      const mutation = ['INSERT', 'UPDATE', 'DELETE', 'MERGE'].includes(
        command ?? '',
      );
      if (mutation) {
        const table = await prepared.query(...statement.values);
        const returning = statement.words.includes('RETURNING');
        const changes = returning
          ? table.numRows
          : exactChanges(table.getChildAt(0)?.get(0) ?? 0);
        if (sink) {
          sink.columns(columns(table.schema));
          emitBatch(table, sink);
        }
        return changes;
      }
      const reader = await prepared.send(...statement.values);
      let initialized = false;
      // Both real blocking-WASM and asynchronous browser-WASM readers are supported.
      for await (const batch of reader) {
        if (!initialized && sink) {
          sink.columns(columns(batch.schema));
          initialized = true;
        }
        if (sink && !emitBatch(batch, sink)) {
          await this.connection.cancelSent();
          break;
        }
        // Non-displayed intermediate/seed results are discarded batch by batch.
      }
      if (sink && !initialized) {
        const schema = 'schema' in reader ? reader.schema : undefined;
        sink.columns(schema ? columns(schema as Schema) : []);
      }
      return 0;
    } finally {
      await prepared.close();
    }
  }
  async query(
    query: QueryDockBoundQuery,
    sink: QueryDockResultSink,
  ): Promise<{
    changes: number;
    schema: DuckDbSchemaTable[];
    truncated: boolean;
  }> {
    let statements = await this.statements(query.sql, query.values);
    if (query.mode === 'explain') {
      if (
        statements.length !== 1 ||
        !['SELECT', 'WITH', 'INSERT', 'UPDATE', 'DELETE', 'MERGE'].includes(
          statements[0].words[0] ?? '',
        )
      )
        throw new QueryDockRuntimeError(
          'query',
          'Explain supports one SELECT or DML statement, without ANALYZE.',
          'query',
        );
      statements = [
        {
          ...statements[0],
          sql: `EXPLAIN ${statements[0].sql}`,
          words: ['EXPLAIN'],
        },
      ];
    }
    let changes = 0;
    for (let i = 0; i < statements.length; i++)
      changes += await this.execute(
        statements[i],
        i === statements.length - 1 ? sink : undefined,
      );
    if (!statements.length) sink.columns([]);
    if (!Number.isSafeInteger(changes))
      throw new QueryDockRuntimeError(
        'query',
        'DuckDB change count exceeds the supported integer range.',
        'query',
      );
    return { changes, ...(await schemaMetadata(this.connection)) };
  }
  async dispose(): Promise<void> {
    if (!this.#closed) {
      this.#closed = true;
      await this.connection.close();
    }
  }
}
/** One host per dedicated QueryDock worker; fresh open() erases any previous fiddle. */
export async function createDuckDbAdapter(
  host: DuckDbHost,
  expectedVersion: string,
): Promise<QueryDockEngineAdapter> {
  const actual = (await host.getVersion()).replace(/^v/, '');
  if (actual !== DUCKDB_ENGINE_VERSION || expectedVersion !== actual) {
    await host.dispose();
    throw new QueryDockRuntimeError(
      'engine',
      'Unsupported DuckDB engine version.',
      'engine',
    );
  }
  let disposed = false;
  return {
    engine: 'duckdb',
    engineVersion: actual,
    async createDatabase() {
      if (disposed)
        throw new QueryDockRuntimeError(
          'engine',
          'DuckDB adapter is disposed.',
          'engine',
        );
      await host.open({
        path: ':memory:',
        allowUnsignedExtensions: false,
        maximumThreads: 1,
        opfs: { fileHandling: 'manual' },
        query: { castBigIntToDouble: false, castDecimalToDouble: false },
      });
      const connection = await host.connect();
      try {
        await harden(connection);
        return new DuckDbDatabase(host, connection);
      } catch (error) {
        await connection.close();
        throw error;
      }
    },
    async dispose() {
      if (!disposed) {
        disposed = true;
        await host.dispose();
      }
    },
  };
}
