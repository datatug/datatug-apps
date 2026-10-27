// @vitest-module-isolation
// This spec pins a genuinely fresh Emscripten module's 8 MiB cold-start memory. The production engine caches one
// module per JS realm on purpose (a second initialization in the same realm corrupts the runtime), so if another
// grading spec in the same shared worker has already used that module and grown its WASM memory, the first
// assertion below would observe the grown buffer instead of the cold start. The marker keeps this file out of the
// shared `datatug-main:test` run; `test-isolated` (its declared dependency) runs it exactly once in its own module
// graph. The native-growth ceiling, real 100 MiB allocation and refusal of 140 MiB below are unchanged.
import type { Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { ChallengeRuntimeError } from './challenge-errors';
import {
  createChallengeSqliteEngine,
  loadChallengeSqliteModule,
  type ChallengeSqliteEngine,
} from './challenge-sqlite-engine';
import { CHALLENGE_ENGINE, CHALLENGE_LIMITS } from './challenge-limits';

function expectCode(run: () => unknown, code: string): void {
  let caught: unknown;
  try {
    run();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ChallengeRuntimeError);
  expect((caught as ChallengeRuntimeError).code).toBe(code);
}

describe('challenge SQLite engine', () => {
  let fixtureSqlite: Sqlite3Static;
  const engines: ChallengeSqliteEngine[] = [];

  beforeAll(async () => {
    fixtureSqlite = (await loadChallengeSqliteModule()).sqlite3;
  });

  afterEach(() => {
    for (const engine of engines.splice(0)) engine.close();
  });

  const makeFixture = (sql: string): Uint8Array => {
    const db = new fixtureSqlite.oo1.DB(':memory:', 'c');
    try {
      db.exec(sql);
      return fixtureSqlite.capi.sqlite3_js_db_export(db) as Uint8Array;
    } finally {
      db.close();
    }
  };

  const createEngine = async (): Promise<ChallengeSqliteEngine> => {
    const engine = await createChallengeSqliteEngine();
    engines.push(engine);
    return engine;
  };

  it('pins SQLite 3.54.1 behind an enforceable 128 MiB WebAssembly maximum', async () => {
    const engine = await createEngine();

    expect(CHALLENGE_ENGINE.package).toBe('@sqlite.org/sqlite-wasm');
    expect(CHALLENGE_ENGINE.packageVersion).toBe('3.54.1-build1');
    expect(engine.sqliteVersion).toBe(CHALLENGE_ENGINE.sqliteVersion);
    expect(engine.memory.buffer.byteLength).toBe(CHALLENGE_LIMITS.wasmInitialMemoryBytes);
    expect(CHALLENGE_LIMITS.wasmMemoryBytes).toBe(128 * 1024 * 1024);
    expect(() => engine.memory.grow(CHALLENGE_LIMITS.wasmMemoryBytes / 65536 + 1)).toThrow(RangeError);
    expect(engine.memory.buffer.byteLength).toBeLessThanOrEqual(CHALLENGE_LIMITS.wasmMemoryBytes);
  });

  it('executes write SQL on its own fixture copy and reset restores the pinned bytes', async () => {
    const fixture = makeFixture(
      'CREATE TABLE customers (id INTEGER PRIMARY KEY, email TEXT);' +
      "INSERT INTO customers VALUES (1, 'a@example.test'), (2, 'b@example.test'), (3, 'c@example.test');",
    );
    const engine = await createEngine();

    const opened = engine.open(fixture, 'write');

    expect(opened.sqliteVersion).toBe('3.54.1');
    expect(opened.memoryBytes).toBeLessThanOrEqual(CHALLENGE_LIMITS.wasmMemoryBytes);
    expect(opened.databases).toEqual([{ name: 'main', file: '' }]);
    const deleted = engine.execute('DELETE FROM customers WHERE id = 1');
    expect(deleted.changes).toBe(1);
    expect(deleted.rows).toEqual([]);
    expect(engine.execute('SELECT id FROM customers ORDER BY id').rows).toEqual([[2n], [3n]]);

    engine.reset(fixture);

    expect(engine.execute('SELECT id FROM customers ORDER BY id').rows).toEqual([[1n], [2n], [3n]]);
  });

  it('preserves SQLite storage class so INTEGER and REAL stay distinguishable', async () => {
    const engine = await createEngine();
    engine.open(new Uint8Array(), 'write');

    const result = engine.execute('SELECT 2 AS integer_value, 2.0 AS real_value, NULL AS null_value');

    expect(result.rows).toEqual([[2n, 2, null]]);
    expect(typeof result.rows[0][0]).toBe('bigint');
    expect(typeof result.rows[0][1]).toBe('number');
    expect(result.columnStorage).toEqual(['integer', 'number', 'null']);
  });

  it('reports every result column storage class from SQLite column type APIs', async () => {
    const engine = await createEngine();
    engine.open(new Uint8Array(), 'write');

    const result = engine.execute(
      "SELECT 2 AS i, 2.0 AS r, 'x' AS s, NULL AS n, CAST('y' AS TEXT) AS t",
    );

    expect(result.columnStorage).toEqual([
      'integer',
      'number',
      'string',
      'null',
      'string',
    ]);
  });

  // Real 100 MiB allocation competes with other CI workers. Keep the memory
  // ceiling strict while allowing a bounded allocation/setup budget.
  it('stops a real allocation at the 128 MiB WASM ceiling instead of only trusting a PRAGMA', async () => {
    const engine = await createEngine();
    engine.open(new Uint8Array(), 'write');
    const before = engine.memory.buffer.byteLength;

    // Store the BLOB so SQLite must allocate its pages; length(zeroblob(...)) alone is virtual.
    // Random byte generation would add CPU work unrelated to the memory ceiling.
    engine.execute('CREATE TABLE allocation_probe (payload BLOB)');
    engine.execute('INSERT INTO allocation_probe VALUES (zeroblob(100 * 1024 * 1024))');
    const allocated = engine.execute('SELECT length(payload) FROM allocation_probe');
    expect(allocated.rows).toEqual([[BigInt(100 * 1024 * 1024)]]);
    const grown = engine.memory.buffer.byteLength;
    expect(grown).toBeGreaterThan(before);

    expectCode(
      () => engine.execute('INSERT INTO allocation_probe VALUES (zeroblob(140 * 1024 * 1024))'),
      'memory',
    );
    expect(engine.memory.buffer.byteLength).toBeGreaterThanOrEqual(grown);
    expect(engine.memory.buffer.byteLength).toBeLessThanOrEqual(CHALLENGE_LIMITS.wasmMemoryBytes);
  }, 20_000);

  it('enforces SQL, fixture, row, column, value and displayed-byte bounds', async () => {
    const engine = await createEngine();
    engine.open(makeFixture('CREATE TABLE t (id INTEGER)'), 'write');

    expectCode(() => engine.execute(`SELECT 1 ${' '.repeat(CHALLENGE_LIMITS.sqlBytes)}`), 'sql_bytes');
    expectCode(() => engine.open(new Uint8Array(CHALLENGE_LIMITS.fixtureBytes + 1)), 'fixture_bytes');
    expectCode(
      () => engine.execute(
        'WITH RECURSIVE nums(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM nums WHERE x < 1001) SELECT x FROM nums',
      ),
      'result_rows',
    );
    expectCode(
      () => engine.execute(`SELECT ${Array.from({ length: 41 }, (_, index) => `${index} AS c${index}`).join(', ')}`),
      'result_columns',
    );
    expectCode(() => engine.execute("SELECT x'00' AS blob"), 'result_value');
    expectCode(() => engine.execute('SELECT hex(zeroblob(524289)) AS big'), 'result_bytes');
  });

  it('counts the full displayed result and refuses oversized TEXT before copying it', async () => {
    const engine = await createEngine();
    engine.open(new Uint8Array(), 'write');
    const columnName = 'c'.repeat(40);

    // 1,048,508 characters of TEXT fit the remaining value budget, but the
    // envelope, column name and row delimiters push the displayed JSON over the
    // 1 MiB limit. A value-only budget would accept this query.
    expectCode(() => engine.execute(`SELECT hex(zeroblob(524254)) AS ${columnName}`), 'result_bytes');
    // A TEXT far above the remaining budget must be rejected from its SQLite
    // byte length, before `sqlite3_column_text` copies it into JS.
    expectCode(() => engine.execute('SELECT hex(zeroblob(600000)) AS big'), 'result_bytes');
    expect(engine.execute(`SELECT 'ok' AS ${columnName}`).rows).toEqual([['ok']]);
  });

  it('refuses multiple statements before executing any of them', async () => {
    const fixture = makeFixture('CREATE TABLE t (id INTEGER); INSERT INTO t VALUES (1), (2), (3);');
    const engine = await createEngine();
    engine.open(fixture, 'write');

    expectCode(() => engine.execute('DELETE FROM t; SELECT 1'), 'sql_multiple');
    expect(engine.execute('SELECT count(*) FROM t').rows).toEqual([[3n]]);
    expect(engine.execute('SELECT 1; -- a trailing comment is not a second statement').rows).toEqual([[1n]]);
  });

  it('denies attachment, pragma changes, extension loading and file export', async () => {
    const engine = await createEngine();
    engine.open(makeFixture('CREATE TABLE t (id INTEGER)'), 'write');

    expectCode(() => engine.execute("ATTACH DATABASE ':memory:' AS other"), 'sql_forbidden');
    expectCode(() => engine.execute('DETACH DATABASE main'), 'sql_forbidden');
    expectCode(() => engine.execute('PRAGMA writable_schema = ON'), 'sql_forbidden');
    expectCode(() => engine.execute("VACUUM INTO 'escape.db'"), 'sql_forbidden');
    expect(() => engine.execute("SELECT load_extension('x')")).toThrow();
  });

  it('enforces read capability at SQLite’s authorizer boundary and preserves it on reset', async () => {
    const fixture = makeFixture(
      'CREATE TABLE t (id INTEGER); INSERT INTO t VALUES (1), (2), (3);',
    );
    const engine = await createEngine();
    // Safe default is read.
    engine.open(fixture);
    expectCode(() => engine.execute('DELETE FROM t'), 'sql_forbidden');
    expectCode(
      () => engine.execute('WITH doomed AS (SELECT 1) DELETE FROM t'),
      'sql_forbidden',
    );
    expectCode(() => engine.execute('UPDATE t SET id = 9'), 'sql_forbidden');
    expectCode(() => engine.execute('INSERT INTO t VALUES (4)'), 'sql_forbidden');
    expectCode(
      () => engine.execute('CREATE TABLE extra (id INTEGER)'),
      'sql_forbidden',
    );
    // A read connection refuses the first DELETE during preparation, before the
    // second statement is even counted; either way nothing executes.
    expectCode(() => engine.execute('DELETE FROM t; SELECT 1'), 'sql_forbidden');
    expect(engine.execute('SELECT count(*) FROM t').rows).toEqual([[3n]]);

    engine.reset(fixture);
    expectCode(() => engine.execute('DELETE FROM t'), 'sql_forbidden');

    engine.open(fixture, 'write');
    expect(engine.execute('DELETE FROM t WHERE id = 1').changes).toBe(1);
    engine.reset(fixture);
    expect(engine.execute('DELETE FROM t WHERE id = 1').changes).toBe(1);
    expect(engine.execute('SELECT id FROM t ORDER BY id').rows).toEqual([
      [2n],
      [3n],
    ]);
  });

  it('keeps two engines on independent fixture copies across writes and resets', async () => {
    const fixture = makeFixture(
      'CREATE TABLE t (id INTEGER PRIMARY KEY); INSERT INTO t VALUES (1), (2), (3);',
    );
    const first = await createEngine();
    const second = await createEngine();
    first.open(fixture, 'write');
    second.open(fixture, 'write');

    first.execute('DELETE FROM t WHERE id = 1');
    second.execute('INSERT INTO t VALUES (4)');
    first.reset(fixture);

    expect(first.execute('SELECT count(*) FROM t').rows).toEqual([[3n]]);
    expect(second.execute('SELECT count(*) FROM t').rows).toEqual([[4n]]);
  });
});
