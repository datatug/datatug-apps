import initSqlite3 from '@sqlite.org/sqlite-wasm';
import type { Database, PreparedStatement, Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import type { ChallengeAllowedOperation } from './challenge-contract';
import { CHALLENGE_ENGINE, CHALLENGE_LIMITS } from './challenge-limits';
import { ChallengeRuntimeError } from './challenge-errors';

/** A value that can be shown in a bounded challenge result. BLOBs are refused. */
export type ChallengeResultValue = string | number | bigint | null;

/**
 * The actual SQLite storage class observed for a result column. `integer`,
 * `number` and `string` come from `sqlite3_column_type`; `null` means every
 * cell in the column was NULL, so there is no observable storage class.
 */
export type ChallengeStorageClass = 'integer' | 'number' | 'string' | 'null';

export interface ChallengeQueryResult {
  readonly columns: readonly string[];
  /** Per-column actual storage class, from SQLite's own column type API. */
  readonly columnStorage: readonly ChallengeStorageClass[];
  readonly rows: readonly (readonly ChallengeResultValue[])[];
  readonly changes: number;
  /** The WASM linear-memory size immediately after the statement ran. */
  readonly memoryBytes: number;
}

export interface ChallengeDatabaseInfo {
  readonly name: string;
  readonly file: string;
}

export interface ChallengeEngineDiagnostics {
  readonly sqliteVersion: string;
  readonly memoryBytes: number;
  readonly databases: readonly ChallengeDatabaseInfo[];
}

export interface ChallengeSqliteModule {
  readonly sqlite3: Sqlite3Static;
  readonly memory: WebAssembly.Memory;
}

type InitSqlite3 = (config: { readonly wasmMemory: WebAssembly.Memory }) => Promise<Sqlite3Static>;

const SQLITE_HEADER = new Uint8Array([0x53, 0x51, 0x4c, 0x69, 0x74, 0x65, 0x20, 0x66, 0x6f, 0x72, 0x6d, 0x61, 0x74, 0x20, 0x33, 0x00]);
const SQLITE_OK = 0;
const SQLITE_NOMEM = 7;
const SQLITE_AUTH = 23;
const SQLITE_NOTADB = 26;
const ENCODER = new TextEncoder();

function isSqliteFile(bytes: Uint8Array): boolean {
  if (bytes.byteLength < SQLITE_HEADER.byteLength) return false;
  return SQLITE_HEADER.every((value, index) => bytes[index] === value);
}

/**
 * The first non-NULL cell fixes a column's observed storage class. SQLite may
 * mix classes in one column; the typed values still carry each cell's real
 * class, so the grader reports a row-value-type mismatch rather than silently
 * coercing the column.
 */
function recordStorage(
  storage: ChallengeStorageClass[],
  index: number,
  value: ChallengeStorageClass,
): void {
  if (storage[index] === 'null') storage[index] = value;
}

/**
 * Loads the official SQLite WASM build with a WebAssembly memory whose maximum
 * is 2048 pages (128 MiB). The import is `env.memory`, declared with a 2 GiB
 * maximum by the published build, so supplying a smaller maximum is a supported
 * engine option. A growth past 128 MiB is rejected by the WebAssembly engine
 * itself; SQLite then reports SQLITE_NOMEM.
 *
 * The module is initialised once per JS realm: a dedicated challenge worker owns
 * exactly one engine, and a second `sqlite3InitModule()` call in the same realm
 * corrupts the Emscripten runtime (every later statement fails with
 * SQLITE_NOMEM). Tests share this one module and keep separate connections.
 */
let modulePromise: Promise<ChallengeSqliteModule> | undefined;

export function loadChallengeSqliteModule(): Promise<ChallengeSqliteModule> {
  modulePromise ??= (async (): Promise<ChallengeSqliteModule> => {
    const memory = new WebAssembly.Memory({
      initial: CHALLENGE_ENGINE.wasmInitialMemoryPages,
      maximum: CHALLENGE_ENGINE.wasmMemoryPages,
    });
    const init = initSqlite3 as unknown as InitSqlite3;
    const sqlite3 = await init({ wasmMemory: memory });
    return { sqlite3, memory };
  })();
  modulePromise.catch(() => { modulePromise = undefined; });
  return modulePromise;
}

/**
 * One disposable in-memory SQLite connection. It never opens OPFS, a file VFS,
 * an attached database or a remote source: the fixture is deserialized into
 * `:memory:` and the connection is discarded with the worker.
 */
export class ChallengeSqliteEngine {
  readonly #sqlite3: Sqlite3Static;
  readonly #memory: WebAssembly.Memory;
  #database: Database | undefined;
  #databases: readonly ChallengeDatabaseInfo[] = [];
  /**
   * The closed capability of this database. Read is the safe default; only a
   * validated manifest may request write. The authorizer enforces it at
   * SQLite's own statement-compilation boundary, so a WITH-wrapped or nested
   * mutation cannot slip through a text prefix check.
   */
  #allowedOperation: ChallengeAllowedOperation = 'read';
  readonly #authorizer = (_argument: number, action: number, _argument1: string | 0, argument2: string | 0): number => {
    const capi = this.#sqlite3.capi;
    if (action === capi.SQLITE_ATTACH || action === capi.SQLITE_DETACH) return capi.SQLITE_DENY;
    if (action === capi.SQLITE_PRAGMA) return capi.SQLITE_DENY;
    if (this.#allowedOperation === 'read') {
      // Closed read allowlist: SELECT, column reads, functions and recursive
      // CTEs. Every mutation, transaction-control and schema action is denied.
      if (
        action !== capi.SQLITE_SELECT &&
        action !== capi.SQLITE_READ &&
        action !== capi.SQLITE_FUNCTION &&
        action !== capi.SQLITE_RECURSIVE
      ) {
        return capi.SQLITE_DENY;
      }
    }
    if (action === capi.SQLITE_FUNCTION) {
      const name = String(argument2 || '').toLowerCase();
      if (name === 'load_extension' || name === 'readfile' || name === 'writefile' || name === 'edit')
        return capi.SQLITE_DENY;
    }
    return capi.SQLITE_OK;
  };

  public constructor(module: ChallengeSqliteModule) {
    this.#sqlite3 = module.sqlite3;
    this.#memory = module.memory;
  }

  public get sqliteVersion(): string {
    return this.#sqlite3.version.libVersion;
  }

  /** For inspection receipts: the exact WebAssembly memory whose maximum is 128 MiB. */
  public get memory(): WebAssembly.Memory {
    return this.#memory;
  }

  public diagnostics(): ChallengeEngineDiagnostics {
    return {
      sqliteVersion: this.sqliteVersion,
      memoryBytes: this.#memory.buffer.byteLength,
      databases: this.#databases,
    };
  }

  /** Opens a fresh `:memory:` connection from the fixture bytes. */
  public open(
    fixture: Uint8Array,
    allowedOperation: ChallengeAllowedOperation = 'read',
  ): ChallengeEngineDiagnostics {
    if (allowedOperation !== 'read' && allowedOperation !== 'write')
      throw new ChallengeRuntimeError('engine', 'The challenge capability must be read or write.');
    if (!(fixture instanceof Uint8Array))
      throw new ChallengeRuntimeError('fixture_bytes', 'The challenge fixture must be a byte array.');
    if (fixture.byteLength > CHALLENGE_LIMITS.fixtureBytes)
      throw new ChallengeRuntimeError('fixture_bytes', 'The challenge fixture exceeds the 10 MiB limit.');
    if (fixture.byteLength > 0 && !isSqliteFile(fixture))
      throw new ChallengeRuntimeError('not_a_database', 'The challenge fixture is not a SQLite database.');

    this.close();
    this.#allowedOperation = allowedOperation;
    const database = new this.#sqlite3.oo1.DB(':memory:', 'c');
    this.#database = database;
    try {
      if (fixture.byteLength > 0) this.#deserialize(database, fixture);
      // Session settings run before the authorizer is installed, so user SQL
      // cannot change them back.
      database.exec('PRAGMA foreign_keys = ON');
      database.exec('PRAGMA trusted_schema = OFF');
      database.exec('PRAGMA temp_store = MEMORY');
      database.exec('PRAGMA journal_mode = MEMORY');
      if (Number(database.selectValue('PRAGMA foreign_keys')) !== 1)
        throw new ChallengeRuntimeError('engine', 'SQLite foreign key enforcement could not be enabled.');
      this.#databases = this.#readDatabases(database);
      const result = this.#sqlite3.capi.sqlite3_set_authorizer(this.#databasePointer(database), this.#authorizer, 0);
      if (result !== SQLITE_OK)
        throw new ChallengeRuntimeError('engine', `SQLite refused the challenge authorizer (${String(result)}).`);
      return this.diagnostics();
    } catch (error) {
      this.close();
      throw this.#mapError(error, 'not_a_database');
    }
  }

  public reset(
    fixture: Uint8Array,
    allowedOperation: ChallengeAllowedOperation = this.#allowedOperation,
  ): ChallengeEngineDiagnostics {
    return this.open(fixture, allowedOperation);
  }

  /** Runs exactly one SQL statement and returns a fully bounded result set. */
  public execute(sql: string): ChallengeQueryResult {
    const database = this.#requireDatabase();
    const bytes = ENCODER.encode(sql);
    if (!sql.trim()) throw new ChallengeRuntimeError('sql_error', 'Enter a SQL statement.');
    if (bytes.byteLength > CHALLENGE_LIMITS.sqlBytes)
      throw new ChallengeRuntimeError('sql_bytes', 'The SQL exceeds the 64 KiB challenge limit.');
    try {
      this.#assertSingleStatement(database, bytes);
      const statement = database.prepare(sql);
      try {
        return this.#readStatement(database, statement);
      } finally {
        statement.finalize();
      }
    } catch (error) {
      throw this.#mapError(error, 'sql_error');
    }
  }

  public close(): void {
    const database = this.#database;
    this.#database = undefined;
    this.#databases = [];
    if (database !== undefined) {
      try {
        database.close();
      } catch {
        // A destructor must not mask the open/execute failure that led here.
      }
    }
  }

  #databasePointer(database: Database): number {
    const pointer = database.pointer;
    if (pointer === undefined)
      throw new ChallengeRuntimeError('engine', 'The SQLite connection has no usable pointer.');
    return pointer;
  }

  #requireDatabase(): Database {
    const database = this.#database;
    if (database === undefined) throw new ChallengeRuntimeError('not_open', 'The challenge database is not open.');
    return database;
  }

  #deserialize(database: Database, fixture: Uint8Array): void {
    const { capi, wasm } = this.#sqlite3;
    const pointer = wasm.allocFromTypedArray(fixture);
    const result = capi.sqlite3_deserialize(
      this.#databasePointer(database),
      'main',
      pointer,
      fixture.byteLength,
      fixture.byteLength,
      capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_RESIZEABLE,
    );
    if (result !== SQLITE_OK)
      throw new ChallengeRuntimeError('not_a_database', `The challenge fixture is not a usable SQLite database (${String(result)}).`);
  }

  #readDatabases(database: Database): readonly ChallengeDatabaseInfo[] {
    const rows = database.exec({
      sql: 'PRAGMA database_list',
      rowMode: 'array',
      returnValue: 'resultRows',
    }) as unknown[][];
    return rows.map((row) => ({ name: String(row[1] ?? ''), file: String(row[2] ?? '') }));
  }

  #readStatement(database: Database, statement: PreparedStatement): ChallengeQueryResult {
    const columns = statement.columnCount > 0 ? statement.getColumnNames() : [];
    if (columns.length > CHALLENGE_LIMITS.resultColumns)
      throw new ChallengeRuntimeError('result_columns', 'The query must return at most 40 columns.');
    const rows: ChallengeResultValue[][] = [];
    const columnStorage: ChallengeStorageClass[] = new Array(columns.length).fill('null');
    // Budget the whole displayed result: JSON envelope, column names and every
    // row (values plus delimiters), not just the row values.
    let resultBytes = ENCODER.encode(JSON.stringify({ columns, rows })).byteLength;
    if (columns.length === 0) {
      while (statement.step()) {
        // Statements without a result set are executed to completion.
      }
      return {
        columns,
        columnStorage,
        rows,
        changes: database.changes(),
        memoryBytes: this.#memory.buffer.byteLength,
      };
    }
    while (statement.step()) {
      if (rows.length >= CHALLENGE_LIMITS.resultRows)
        throw new ChallengeRuntimeError('result_rows', 'The query exceeds the 1,000-row challenge limit.');
      const row = this.#resultRow(statement, CHALLENGE_LIMITS.resultBytes - resultBytes, columnStorage);
      resultBytes += ENCODER.encode(JSON.stringify(row, (_key, value: unknown) =>
        typeof value === 'bigint' ? value.toString() : value)).byteLength + 1;
      if (resultBytes > CHALLENGE_LIMITS.resultBytes)
        throw new ChallengeRuntimeError('result_bytes', 'The query exceeds the 1 MiB displayed-result limit.');
      rows.push(row);
    }
    return {
      columns,
      columnStorage,
      rows,
      changes: 0,
      memoryBytes: this.#memory.buffer.byteLength,
    };
  }

  /**
   * Reads a row through the C API so SQLite's storage class survives: INTEGER is
   * a bigint, REAL a number, TEXT a string and NULL null. Grading can therefore
   * distinguish INTEGER 2 from REAL 2.0. BLOBs are refused explicitly.
   *
   * A TEXT value's SQLite byte length is checked against the remaining display
   * budget before `sqlite3_column_text` copies it into a JS string.
   */
  #resultRow(
    statement: PreparedStatement,
    remainingBytes: number,
    columnStorage: ChallengeStorageClass[],
  ): ChallengeResultValue[] {
    const pointer = statement.pointer;
    if (pointer === undefined)
      throw new ChallengeRuntimeError('engine', 'The SQLite statement has no usable pointer.');
    const capi = this.#sqlite3.capi;
    const values: ChallengeResultValue[] = [];
    let valueBytesRemaining = remainingBytes;
    for (let index = 0; index < statement.columnCount; index += 1) {
      const storage = capi.sqlite3_column_type(pointer, index);
      switch (storage) {
        case capi.SQLITE_INTEGER:
          valueBytesRemaining -= 8;
          values.push(capi.sqlite3_column_int64(pointer, index));
          recordStorage(columnStorage, index, 'integer');
          break;
        case capi.SQLITE_FLOAT:
          valueBytesRemaining -= 16;
          values.push(capi.sqlite3_column_double(pointer, index));
          recordStorage(columnStorage, index, 'number');
          break;
        case capi.SQLITE_TEXT: {
          const textBytes = capi.sqlite3_column_bytes(pointer, index);
          valueBytesRemaining -= textBytes;
          if (valueBytesRemaining < 0)
            throw new ChallengeRuntimeError('result_bytes', 'The query exceeds the 1 MiB displayed-result limit.');
          values.push(capi.sqlite3_column_text(pointer, index));
          recordStorage(columnStorage, index, 'string');
          break;
        }
        case capi.SQLITE_NULL:
          valueBytesRemaining -= 4;
          values.push(null);
          break;
        default:
          throw new ChallengeRuntimeError('result_value', 'BLOB values are unavailable in challenge results.');
      }
    }
    return values;
  }

  /**
   * Compiles every statement in the input (without running it) and refuses
   * anything but exactly one statement, so `DELETE ...; SELECT ...` can never
   * execute its first half before the second half is noticed. Trailing comments
   * and whitespace are not statements.
   */
  #assertSingleStatement(database: Database, bytes: Uint8Array): void {
    const { capi, wasm } = this.#sqlite3;
    let sqlPointer = 0;
    let holders: readonly number[] = [];
    try {
      sqlPointer = wasm.alloc(bytes.byteLength + 1);
      wasm.heap8u().set(bytes, sqlPointer);
      wasm.poke8(sqlPointer + bytes.byteLength, 0);
      // The installed WASM_API exposes `allocPtr`, not `ptrSizeof`; two
      // pointer-sized slots hold the compiled statement and the parse tail.
      holders = wasm.allocPtr(2);
      const statementPointer = holders[0];
      const tailPointer = holders[1];
      let offset = 0;
      let count = 0;
      while (offset < bytes.byteLength) {
        wasm.pokePtr(statementPointer, 0);
        wasm.pokePtr(tailPointer, 0);
        const result = capi.sqlite3_prepare_v3(
          this.#databasePointer(database),
          sqlPointer + offset,
          bytes.byteLength - offset,
          0,
          statementPointer,
          tailPointer,
        );
        if (result !== SQLITE_OK) throw this.#prepareError(database, result);
        const compiled = wasm.peekPtr(statementPointer);
        const tail = wasm.peekPtr(tailPointer);
        if (compiled) {
          count += 1;
          capi.sqlite3_finalize(compiled);
        }
        const next = tail - sqlPointer;
        if (!Number.isFinite(next) || next <= offset) break;
        offset = next;
      }
      if (count !== 1)
        throw new ChallengeRuntimeError('sql_multiple', 'Use exactly one SQL statement.');
    } finally {
      if (sqlPointer !== 0) wasm.dealloc(sqlPointer);
      if (holders.length > 0) wasm.dealloc(holders[0]);
    }
  }

  #prepareError(database: Database, resultCode: number): ChallengeRuntimeError {
    const base = resultCode & 0xff;
    if (base === SQLITE_AUTH)
      return new ChallengeRuntimeError('sql_forbidden', 'This SQL operation is not allowed in the challenge runtime.');
    if (base === SQLITE_NOMEM)
      return new ChallengeRuntimeError('memory', 'The query exceeded the 128 MiB challenge memory limit.');
    let message = 'The SQL could not be prepared.';
    try {
      message = String(this.#sqlite3.capi.sqlite3_errmsg(this.#databasePointer(database)));
    } catch {
      // Keep the generic message when SQLite cannot report one.
    }
    return new ChallengeRuntimeError('sql_error', message);
  }

  #mapError(error: unknown, fallback: 'sql_error' | 'not_a_database'): ChallengeRuntimeError {
    if (error instanceof ChallengeRuntimeError) return error;
    const resultCode = (error as { readonly resultCode?: unknown } | null)?.resultCode;
    if (typeof resultCode === 'number') {
      const base = resultCode & 0xff;
      if (base === SQLITE_NOMEM)
        return new ChallengeRuntimeError('memory', 'The query exceeded the 128 MiB challenge memory limit.', { cause: error });
      if (base === SQLITE_AUTH)
        return new ChallengeRuntimeError('sql_forbidden', 'This SQL operation is not allowed in the challenge runtime.', { cause: error });
      if (base === SQLITE_NOTADB)
        return new ChallengeRuntimeError('not_a_database', 'The challenge fixture is not a SQLite database.', { cause: error });
    }
    const message = error instanceof Error ? error.message : 'The challenge SQL failed.';
    return new ChallengeRuntimeError(fallback, message, { cause: error instanceof Error ? error : undefined });
  }
}

export async function createChallengeSqliteEngine(): Promise<ChallengeSqliteEngine> {
  return new ChallengeSqliteEngine(await loadChallengeSqliteModule());
}
