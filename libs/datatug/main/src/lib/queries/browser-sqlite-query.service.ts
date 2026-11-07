import { Injectable } from '@angular/core';
import { isJoinedTugQLQuery, parseTugQLYaml, tugqlToYaml, type StructuredQuery, type TugQLSchema } from '@dalgo/core';
import { parse as parseYaml } from 'yaml';
import { compileSqlQuery, type SqlDialect } from '@dalgo/sqlite-sql';
import { decodeTypedValue, decodeSourceRightsEvidence, type BrowserSqliteChartRecordset, type TypedValue } from '@sneat/datatug-semantic';
import type { FederatedQueryResult } from './federated-query-executor';
import type { ITextQueryRequest } from '../models/definition/query-def';
import { QueryType } from '../models/definition/query-def';
import { isTugqlYamlRequest } from './tugql-representation';
import { QueryDispatchError, type QueryDispatchPlan, type QueryDispatchRequest } from './query-dispatch';
import { prepareDeclaredSqlBindings, type SqliteScalar } from './sql-bindings';
import sourceAuthorities from './browser-sqlite-source-authorities.json';
const MAX_FIXTURE_BYTES = 10 * 1024 * 1024;
const FIXTURE_READ_TIMEOUT_MS = 10_000;
const WORKER_TIMEOUT_MS = 10_000;
const MAX_BROWSER_ROWS = 1000;
/** Reads the pinned fixture's own tables and views: columns, declared types and primary-key positions (as chat does). */
const SCHEMA_SQL = "SELECT m.name AS tableName, p.name AS columnName, p.pk AS primaryKeyPosition, p.type AS declaredType " +
  "FROM sqlite_schema AS m JOIN pragma_table_info(m.name) AS p WHERE m.type IN ('table', 'view') AND m.name NOT LIKE 'sqlite_%' " +
  "ORDER BY m.name, p.cid LIMIT 1000";
/** Hash-verified fixture bytes kept for TugQL runs, so a board of N widgets downloads each fixture once. */
const MAX_CACHED_FIXTURES = 4;
const SAFE_WORKER_ERRORS = new Set([
  'Use one read-only SELECT statement of at most 64 KiB.',
  'Use one read-only SELECT statement.',
  'The pinned browser SQLite fixture is required.',
  'The browser SQLite bindings are invalid.',
  'The SQL placeholder count does not match the supplied values.',
  'The query must return 1 to 40 columns.',
  'The browser SQLite bindings do not match the query.',
  'The query exceeds the 1,000-row browser limit.',
  'Blob or non-finite values are unavailable in browser query results.',
  'The query exceeds the 1 MiB browser result limit.',
]);

interface NormalizedFixture {
  readonly url: string;
  readonly bytes: number;
  readonly sha256: string;
}

interface WorkerReply {
  readonly ok: boolean;
  readonly result?: { readonly columns: readonly string[]; readonly rows: readonly (readonly (string | number | bigint | null)[])[] };
  readonly error?: string;
}

/** One table or view of a pinned fixture: its fields, primary key in key order, and its BLOB columns. */
export interface BrowserSqliteTableSchema {
  readonly name: string;
  readonly fields: readonly string[];
  readonly primaryKey: readonly string[];
  /** Columns declared BLOB: browser results cannot carry their values, so a plain query does not select them. */
  readonly blobFields?: readonly string[];
}

/** SQL compiled from a one-table TugQL query for the pinned fixture, with its bound values. */
export interface CompiledBrowserTugQL {
  readonly sql: string;
  readonly bindings: readonly SqliteScalar[];
}

const SQLITE_DIALECT: SqlDialect = {
  name: 'SQLite',
  unsupported: (capability: string) => new QueryDispatchError(`Browser SQLite does not support ${capability}.`),
};

/** Builds the table list from the rows of {@link SCHEMA_SQL}. */
export function browserSqliteTables(rows: readonly (readonly (string | number | bigint | null)[])[]): readonly BrowserSqliteTableSchema[] {
  if (rows.length >= MAX_BROWSER_ROWS)
    throw new QueryDispatchError('This SQLite fixture has more than 1,000 columns. TugQL is unavailable for it in the browser.');
  const tables = new Map<string, { fields: string[]; keys: { name: string; position: number }[]; blobs: string[] }>();
  for (const [tableName, columnName, position, declaredType] of rows) {
    if (typeof tableName !== 'string' || typeof columnName !== 'string')
      throw new QueryDispatchError('The SQLite fixture schema could not be read.');
    let table = tables.get(tableName);
    if (!table) { table = { fields: [], keys: [], blobs: [] }; tables.set(tableName, table); }
    table.fields.push(columnName);
    const keyPosition = Number(position ?? 0);
    if (keyPosition > 0) table.keys.push({ name: columnName, position: keyPosition });
    if (typeof declaredType === 'string' && /BLOB/iu.test(declaredType)) table.blobs.push(columnName);
  }
  return Object.freeze([...tables].map(([name, table]) => Object.freeze({
    name,
    fields: Object.freeze([...table.fields]),
    primaryKey: Object.freeze(table.keys.sort((a, b) => a.position - b.position).map((key) => key.name)),
    ...(table.blobs.length ? { blobFields: Object.freeze([...table.blobs]) } : {}),
  })));
}

/**
 * The TugQL document of a request, for `parseTugQLYaml`: the YAML body as written, or TugQL text converted with
 * `@dalgo/core` `tugqlToYaml` and unwrapped from its `tugqtree` envelope.
 */
export function browserTugqlDocument(request: ITextQueryRequest): unknown {
  const text = request.text;
  if (isTugqlYamlRequest(request)) return text;
  const converted = tugqlToYaml(text);
  if (!converted.yaml)
    throw new QueryDispatchError(`This TugQL query cannot run on this database: ${converted.diagnostics[0]?.message ?? 'it is invalid'}.`);
  const tree = parseYaml(converted.yaml) as { readonly format?: unknown; readonly query?: unknown } | null;
  return tree?.format === 'tugqtree' ? tree.query : converted.yaml;
}

/**
 * Compiles one-table TugQL into SQLite SQL for a pinned fixture: `@dalgo/core` parses it against the fixture's own
 * tables and fields, and `@dalgo/sqlite-sql` (the compiler `@dalgo/sqlite-wasm` uses) writes the SQL with bound
 * values. The limit is the query's own, capped at the 1,000-row browser limit; it is a literal in the SQL.
 */
export function compileBrowserTugQL(document: unknown, tables: readonly BrowserSqliteTableSchema[]): CompiledBrowserTugQL {
  const schema: TugQLSchema = { tables: tables.map(({ name, fields }) => ({ name, fields: [...fields] })) };
  let parsed: ReturnType<typeof parseTugQLYaml>;
  try {
    // The parser only checks the limit is a positive integer; the browser cap is applied below as min(limit, 1000).
    parsed = parseTugQLYaml(document, schema, { maxLimit: Number.MAX_SAFE_INTEGER });
  } catch (error) {
    throw new QueryDispatchError(`This TugQL query cannot run on this database: ${error instanceof Error ? error.message : 'it is invalid'}.`);
  }
  if (isJoinedTugQLQuery(parsed))
    throw new QueryDispatchError('Browser SQLite runs plain one-table TugQL queries. Joined (or aliased) TugQL is not supported here; open the table and use Related to follow a foreign key.');
  const query = parsed as StructuredQuery<Record<string, unknown>>;
  const table = tables.find((item) => item.name === query.source.name);
  if (!table) throw new QueryDispatchError('The TugQL table is not in this database.');
  let compiled: ReturnType<typeof compileSqlQuery>;
  try {
    compiled = compileSqlQuery(SQLITE_DIALECT, {
      table: table.name,
      primaryKey: table.primaryKey,
      columns: Object.fromEntries(table.fields.map((field) => [field, { column: field }])),
    }, query, Math.min(query.limit ?? MAX_BROWSER_ROWS, MAX_BROWSER_ROWS),
    table.fields.filter((field) => !table.blobFields?.includes(field)));
  } catch (error) {
    if (error instanceof QueryDispatchError) throw error;
    throw new QueryDispatchError(`This TugQL query cannot run on this database: ${error instanceof Error ? error.message : 'it is invalid'}.`);
  }
  const bindings = compiled.args.map((value): SqliteScalar => {
    if (value === null || typeof value === 'string' || typeof value === 'number' && Number.isFinite(value)) return value;
    throw new QueryDispatchError('Browser SQLite TugQL supports text, number and null values only.');
  });
  return Object.freeze({ sql: compiled.sql, bindings: Object.freeze(bindings) });
}

function abortError(): Error {
  const error = new Error('The browser SQLite query was cancelled.');
  error.name = 'AbortError';
  return error;
}

function normalizeFixture(connection: NonNullable<QueryDispatchPlan['connection']>, extension: 'sqlite' | 'json' = 'sqlite'): NormalizedFixture {
  const declared = connection.browserFixture;
  const fixture = declared && typeof declared.url === 'string' && typeof declared.bytes === 'number'
    ? { url: declared.url, bytes: declared.bytes, sha256: connection.fixtureSha256 ?? '' }
    : undefined;
  if (!fixture || fixture.bytes < 1 || !Number.isSafeInteger(fixture.bytes) ||
    fixture.bytes > MAX_FIXTURE_BYTES || !/^[a-f0-9]{64}$/u.test(fixture.sha256)) {
    if (fixture && fixture.bytes > MAX_FIXTURE_BYTES)
      throw new QueryDispatchError('This SQLite fixture exceeds the 10 MiB browser limit. Choose a runtime that supports this dataset size.');
    throw new QueryDispatchError('This connection does not declare a valid, bounded browser SQLite fixture.');
  }
  // Fixed asset namespace, no traversal, query, fragment, alternate origin or API path.
  if (new RegExp(`^/assets/showcase/[a-z0-9][a-z0-9-]*\\.${extension}$`, 'u').test(fixture.url))
    return Object.freeze({ ...fixture, url: new URL(fixture.url, location.origin).href });
  if (!/^https:\/\//u.test(fixture.url))
    throw new QueryDispatchError('This connection does not declare a valid, bounded browser SQLite fixture.');
  const url = new URL(fixture.url);
  const host = url.hostname.toLowerCase();
  const publicHostname = host.includes('.') && !/^\d{1,3}(?:\.\d{1,3}){3}$/u.test(host) &&
    !host.startsWith('[') && !/(?:^|\.)(?:localhost|local|internal|test|invalid)$/u.test(host);
  if (url.protocol !== 'https:' || !publicHostname || url.username || url.password || url.hash || url.search || (url.port && url.port !== '443'))
    throw new QueryDispatchError('The browser SQLite fixture URL is not an allowed public HTTPS URL.');
  return Object.freeze(fixture);
}

async function readFixture(target: NormalizedFixture, signal?: AbortSignal): Promise<Uint8Array> {
  if (signal?.aborted) throw abortError();
  const controller = new AbortController();
  const relayAbort = () => controller.abort();
  signal?.addEventListener('abort', relayAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), FIXTURE_READ_TIMEOUT_MS);
  try {
    const response = await fetch(target.url, {
      redirect: 'error', credentials: 'omit', cache: 'no-store', signal: controller.signal,
    });
    if (!response.ok || !response.body) throw new QueryDispatchError('The pinned browser SQLite fixture is unavailable.');
    const contentLength = response.headers.get('content-length');
    if (contentLength !== null && !response.headers.has('content-encoding') && Number(contentLength) !== target.bytes)
      throw new QueryDispatchError('The browser SQLite fixture size differs from its pin.');
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > target.bytes || length > MAX_FIXTURE_BYTES) {
          await reader.cancel();
          throw new QueryDispatchError('The browser SQLite fixture exceeds its pinned size.');
        }
        chunks.push(value);
      }
    } finally { reader.releaseLock(); }
    if (length !== target.bytes) throw new QueryDispatchError('The browser SQLite fixture size differs from its pin.');
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    const actual = [...new Uint8Array(digest)].map((part) => part.toString(16).padStart(2, '0')).join('');
    if (actual !== target.sha256) throw new QueryDispatchError('The browser SQLite fixture hash differs from its pin.');
    return bytes;
  } catch (error) {
    if (signal?.aborted) throw abortError();
    if (controller.signal.aborted) throw new QueryDispatchError('The browser SQLite fixture download exceeded 10 seconds.');
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', relayAbort);
  }
}

function scalar(value: TypedValue): SqliteScalar {
  const decoded = decodeTypedValue(value);
  if (decoded.type === 'null') return null;
  if (decoded.type === 'integer') {
    const integer = Number(decoded.value);
    if (!Number.isSafeInteger(integer) || BigInt(decoded.value) !== BigInt(integer))
      throw new QueryDispatchError('This browser SQLite input cannot represent the integer losslessly.');
    return integer;
  }
  if (decoded.type === 'number') {
    if (!Number.isFinite(decoded.value)) throw new QueryDispatchError('This browser SQLite number input is invalid.');
    return decoded.value;
  }
  if (decoded.type === 'boolean') return decoded.value ? 1 : 0;
  if (decoded.type === 'string' || decoded.type === 'date' || decoded.type === 'datetime') return decoded.value;
  throw new QueryDispatchError('This browser SQLite adapter supports only lossless scalar inputs.');
}

function resultType(type: string): TypedValue['type'] | 'unknown' {
  if (['text', 'UUID', 'GUID'].includes(type)) return 'string';
  if (type === 'float') return 'number';
  if (type === 'money') return 'decimal';
  if (type === 'bit') return 'boolean';
  if (['unknown', 'string', 'number', 'integer', 'decimal', 'boolean', 'date', 'datetime'].includes(type))
    return type as TypedValue['type'] | 'unknown';
  throw new QueryDispatchError('This SQLite result declares an unsupported column type.');
}

function resultValue(value: string | number | bigint | null, type: string): TypedValue {
  if (value === null) return { type: 'null', value: null };
  try {
    if (type === 'unknown') {
      if (typeof value === 'bigint') return { type: 'integer', value: value.toString() };
      if (typeof value === 'string') return { type: 'string', value };
      return Number.isSafeInteger(value) ? { type: 'integer', value: String(value) } : decodeTypedValue({ type: 'number', value });
    }
    if (type === 'boolean') {
      if (![0, 1, 0n, 1n].includes(value as number)) throw new Error('Invalid SQLite boolean.');
      return { type: 'boolean', value: value === 1 || value === 1n };
    }
    if (type === 'integer') {
      if (typeof value === 'number' && !Number.isSafeInteger(value)) throw new Error('Unsafe integer.');
      return decodeTypedValue({ type, value: typeof value === 'string' ? value : value.toString() });
    }
    if (type === 'number') {
      if (typeof value === 'bigint') {
        const number = Number(value);
        if (!Number.isSafeInteger(number) || BigInt(number) !== value) throw new Error('Unsafe number.');
        return decodeTypedValue({ type, value: number });
      }
      return decodeTypedValue({ type, value });
    }
    if (type === 'decimal') {
      // SQLite REAL has already lost the original decimal representation. Only
      // exact text or native SQLite integers can carry an exact decimal value.
      if (typeof value === 'number') throw new Error('Unquoted exact decimal.');
      return decodeTypedValue({ type, value: typeof value === 'bigint' ? value.toString() : value });
    }
    if (type === 'datetime' && typeof value === 'string') {
      decodeTypedValue({ type: 'date', value: value.slice(0, 10) });
      if (!/T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?Z$/u.test(value)) throw new Error('Invalid UTC time.');
    }
    return decodeTypedValue({ type, value });
  } catch {
    throw new QueryDispatchError('The SQLite result values do not match the saved query column types.');
  }
}

function resultColumns(definition: QueryDispatchRequest['definition'], result: NonNullable<WorkerReply['result']>): { name: string; type: string }[] {
  if (result.rows.some((row) => row.length !== result.columns.length))
    throw new QueryDispatchError('The SQLite result row has an invalid width.');
  const declared = definition.recordsets;
  if (!declared?.length) return result.columns.map((name) => ({ name, type: 'unknown' }));
  if (declared.length !== 1 || declared[0].columns.length !== result.columns.length ||
    new Set(result.columns).size !== result.columns.length ||
    declared[0].columns.some((column, index) => column.name !== result.columns[index]))
    throw new QueryDispatchError('The SQLite result columns differ from the saved query projection.');
  return declared[0].columns.map(({ name, type }) => ({ name, type: resultType(type) }));
}

/** Waits for promise, or rejects with an AbortError as soon as signal aborts (promise keeps running). */
function untilAborted<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => { signal.removeEventListener('abort', onAbort); resolve(value); },
      (error: unknown) => { signal.removeEventListener('abort', onAbort); reject(error); },
    );
  });
}

function createSqliteWorker(): Worker {
  if (typeof Worker === 'undefined') throw new QueryDispatchError('This browser does not support SQLite query workers.');
  return new Worker(new URL('./browser-sqlite-query.worker.ts', import.meta.url), { type: 'module' });
}

/**
 * One browser SQLite session (for example one open lookup dialog): each pinned
 * fixture is downloaded and verified once, and one worker runs every statement.
 * A cancelled statement's reply is discarded; a timeout or worker failure
 * replaces the worker. {@link close} terminates it.
 */
export class BrowserSqliteSession {
  private readonly fixtures = new Map<string, Promise<Uint8Array>>();
  private readonly pending = new Map<number, { resolve: (reply: WorkerReply) => void; reject: (error: Error) => void }>();
  private worker?: Worker;
  private nextId = 0;
  private closed = false;

  /** The verified bytes of a fixture, downloaded once; a failed download is retried next time. */
  fixture(key: string, read: () => Promise<Uint8Array>): Promise<Uint8Array> {
    if (this.closed) return Promise.reject(new QueryDispatchError('The browser SQLite session is closed.'));
    let bytes = this.fixtures.get(key);
    if (!bytes) {
      bytes = read();
      bytes.catch(() => this.fixtures.delete(key));
      this.fixtures.set(key, bytes);
    }
    return bytes;
  }

  /** Runs one statement on the session's worker. The fixture is copied, never transferred. */
  run(message: { sql: string; bindings: readonly SqliteScalar[]; fixture: Uint8Array }, signal?: AbortSignal, onDispatched?: () => void): Promise<WorkerReply> {
    if (this.closed) return Promise.reject(new QueryDispatchError('The browser SQLite session is closed.'));
    if (signal?.aborted) return Promise.reject(abortError());
    const worker = this.ensureWorker();
    const id = ++this.nextId;
    return new Promise<WorkerReply>((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup();
        reject(new QueryDispatchError('The browser SQLite query exceeded 10 seconds.'));
        // A runaway statement would block every later one on this worker.
        this.reset(new QueryDispatchError('The browser SQLite query was interrupted.'));
      }, WORKER_TIMEOUT_MS);
      const onAbort = () => { cleanup(); reject(abortError()); };
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        this.pending.delete(id);
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.pending.set(id, {
        resolve: (reply) => { cleanup(); resolve(reply); },
        reject: (error) => { cleanup(); reject(error); },
      });
      worker.postMessage({ ...message, id });
      onDispatched?.();
    });
  }

  /** Terminates the worker and releases the fixtures; later statements are refused. */
  close(): void {
    this.closed = true;
    this.fixtures.clear();
    this.reset(new QueryDispatchError('The browser SQLite session is closed.'));
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = createSqliteWorker();
    worker.onmessage = (event: MessageEvent<WorkerReply & { id?: number }>) => {
      const id = event.data?.id;
      if (id !== undefined) this.pending.get(id)?.resolve(event.data);
    };
    worker.onerror = () => this.reset(new QueryDispatchError('The browser SQLite worker failed.'));
    this.worker = worker;
    return worker;
  }

  private reset(reason: Error): void {
    this.worker?.terminate();
    this.worker = undefined;
    for (const entry of [...this.pending.values()]) entry.reject(reason);
    this.pending.clear();
  }
}

@Injectable({ providedIn: 'root' })
export class BrowserSqliteQueryService {
  /** Each pinned fixture's tables, read once per fixture hash: the bytes are pinned, so the schema is too. */
  private readonly schemas = new Map<string, Promise<readonly BrowserSqliteTableSchema[]>>();
  private readonly fixtures = new Map<string, Promise<Uint8Array>>();

  /** The verified bytes of a pinned fixture, downloaded once for all TugQL runs (a few fixtures at most). */
  private cachedFixture(target: NormalizedFixture): Promise<Uint8Array> {
    const key = `${target.url}\u0000${target.sha256}`;
    let bytes = this.fixtures.get(key);
    if (!bytes) {
      bytes = readFixture(target);
      bytes.catch(() => this.fixtures.delete(key));
      this.fixtures.set(key, bytes);
      if (this.fixtures.size > MAX_CACHED_FIXTURES) this.fixtures.delete(this.fixtures.keys().next().value as string);
    }
    return bytes;
  }

  /**
   * The SQL a one-table TugQL query compiles to for this plan's pinned fixture (Preview SQL). It reads the fixture's
   * schema in the browser and never executes the query itself.
   */
  async compileTugQL(plan: QueryDispatchPlan, request: QueryDispatchRequest): Promise<CompiledBrowserTugQL> {
    const definition = request.definition;
    if (plan.target.kind !== 'browser-sqlite' || !plan.connection || definition.federation || definition.request.queryType !== QueryType.TugQL)
      throw new QueryDispatchError('The selected query is not TugQL for browser SQLite.');
    const target = normalizeFixture(plan.connection);
    const session = request.browserSqliteSession ?? new BrowserSqliteSession();
    try {
      const document = browserTugqlDocument(definition.request as ITextQueryRequest);
      return compileBrowserTugQL(document, await this.tables(target, session, request.signal));
    } finally {
      if (session !== request.browserSqliteSession) session.close();
    }
  }

  /**
   * The fixture's tables. The bytes come through the caller's session (downloaded once per session); the schema
   * statement runs on its own short-lived worker, so a cancelled caller never fails another caller's shared read.
   */
  private tables(target: NormalizedFixture, session: BrowserSqliteSession, signal?: AbortSignal): Promise<readonly BrowserSqliteTableSchema[]> {
    const key = `${target.sha256}\u0000${target.bytes}`;
    let tables = this.schemas.get(key);
    if (!tables) {
      const bytes = session.fixture(`${target.url}\u0000${target.sha256}`, () => this.cachedFixture(target));
      tables = (async () => {
        const schemaSession = new BrowserSqliteSession();
        try {
          const reply = await schemaSession.run({ sql: SCHEMA_SQL, bindings: [], fixture: (await bytes).slice() });
          if (!reply.ok || !reply.result) throw new QueryDispatchError('The SQLite fixture schema could not be read.');
          return browserSqliteTables(reply.result.rows);
        } finally { schemaSession.close(); }
      })();
      tables.catch(() => this.schemas.delete(key));
      this.schemas.set(key, tables);
    }
    return untilAborted(tables, signal);
  }

  async execute(plan: QueryDispatchPlan, request: QueryDispatchRequest): Promise<FederatedQueryResult & BrowserSqliteChartRecordset> {
    const definition = request.definition;
    const queryType = definition.request.queryType;
    if (plan.target.kind !== 'browser-sqlite' || !plan.connection || definition.federation || queryType !== QueryType.SQL && queryType !== QueryType.TugQL)
      throw new QueryDispatchError('The selected query is not supported by browser SQLite.');
    if (request.environment && plan.connection.environments && !plan.connection.environments.includes(request.environment))
      throw new QueryDispatchError('The selected SQLite connection is unavailable in this environment.');
    const target = normalizeFixture(plan.connection);
    const declared = definition.parameters ?? [];
    const values = request.parameters ?? {};
    const tugql = queryType === QueryType.TugQL;
    if (tugql && (declared.length || Object.keys(values).length))
      throw new QueryDispatchError('Browser SQLite TugQL queries take no parameters. Put the values in the query.');
    const declaredIds = new Set(declared.map((parameter) => parameter.id));
    if (Object.keys(values).some((id) => !declaredIds.has(id)) ||
      declared.some((parameter) => parameter.isRequired !== false && values[parameter.id] === undefined))
      throw new QueryDispatchError('This browser SQLite source has missing required or undeclared parameters.');
    if (declared.some((parameter) => parameter.isMultiValue))
      throw new QueryDispatchError('This browser SQLite source supports scalar parameters only.');
    // TugQL reads the fixture schema before the query: a session shares one fixture download between them.
    const ownSession = tugql && !request.browserSqliteSession ? new BrowserSqliteSession() : undefined;
    try {
      return await this.executePrepared(plan.connection, request, target, declared, values, ownSession);
    } finally { ownSession?.close(); }
  }

  private async executePrepared(
    connection: NonNullable<QueryDispatchPlan['connection']>,
    request: QueryDispatchRequest,
    target: NormalizedFixture,
    declared: NonNullable<QueryDispatchRequest['definition']['parameters']>,
    values: NonNullable<QueryDispatchRequest['parameters']>,
    ownSession: BrowserSqliteSession | undefined,
  ): Promise<FederatedQueryResult & BrowserSqliteChartRecordset> {
    const definition = request.definition;
    const text = (definition.request as ITextQueryRequest).text;
    let prepared: { readonly sql: string; readonly bindings: readonly SqliteScalar[] };
    if (definition.request.queryType === QueryType.TugQL) {
      const tablesSession = request.browserSqliteSession ?? ownSession;
      if (!tablesSession) throw new QueryDispatchError('The browser SQLite session is unavailable.');
      const document = browserTugqlDocument(definition.request as ITextQueryRequest);
      prepared = compileBrowserTugQL(document, await this.tables(target, tablesSession, request.signal));
    } else {
      // SQL binds an omitted optional input as NULL. It is not reported as a manual binding.
      const scalarValues = new Map(declared.map((parameter) => [
        parameter.id, values[parameter.id] === undefined ? null : scalar(values[parameter.id]),
      ] as const));
      prepared = declared.length
        ? prepareDeclaredSqlBindings(text, declared, scalarValues, declared.map((parameter) => scalarValues.get(parameter.id) ?? null))
        : { sql: text, bindings: [] as SqliteScalar[] };
    }
    let evidence: ReturnType<typeof decodeSourceRightsEvidence> = {};
    let unverifiedRightsPublication = false;
    const publication = connection.browserFixture?.sourceRights;
    if (publication) {
      // Project catalogs may select a shipped publication, but cannot mint its
      // publisher authority. This registry is independently reviewed app data
      // compiled into the release, outside the project-controlled fetch path.
      const authority = /^\/assets\/showcase\/[a-z0-9][a-z0-9-]*\.json$/u.test(publication.url)
        ? sourceAuthorities.publications.find((entry) => entry.url === publication.url &&
          entry.sha256 === publication.sha256 && entry.bytes === publication.bytes &&
          entry.fixtureSha256 === target.sha256 && entry.fixtureBytes === target.bytes)
        : undefined;
      if (!authority) {
        // Preserve ordinary SQL execution without inheriting the catalog's
        // self-asserted licence or publisher identity. Charts require evidence.
        unverifiedRightsPublication = true;
      } else {
        if (publication.bytes > 262144) throw new QueryDispatchError('The SQLite source-rights publication exceeds 256 KiB.');
        const rightsTarget = normalizeFixture({ fixtureSha256: publication.sha256,
          browserFixture: { url: publication.url, bytes: publication.bytes } }, 'json');
        const session = request.browserSqliteSession ?? ownSession;
        const rightsBytes = session
          ? await untilAborted(session.fixture(`${rightsTarget.url}\u0000${rightsTarget.sha256}`, () => readFixture(rightsTarget)), request.signal)
          : await readFixture(rightsTarget, request.signal);
        const payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rightsBytes));
        if (payload.format !== 'datatug-browser-sqlite-source-rights/v1')
          throw new QueryDispatchError('The SQLite source-rights publication has an unsupported format.');
        evidence = decodeSourceRightsEvidence(payload);
        const right = evidence.sourceRights?.[0];
        if (evidence.sourceRights?.length !== 1 || evidence.usedSourceIds?.length !== 1 ||
          evidence.usedSourceIds[0] !== right?.sourceId || right.sourceId !== authority.sourceId || right.evidenceOrigin !== 'publisher-verified' ||
          right.declarationScope !== 'database' || right.source.recordset !== undefined ||
          right.pins.filter((pin) => pin.role === 'provider').length !== 1 ||
          !right.pins.some((pin) => pin.role === 'provider' && pin.sha256 === target.sha256 && pin.bytes === target.bytes))
          throw new QueryDispatchError('The SQLite source-rights publication does not bind this exact database snapshot.');
      }
    }
    const session = request.browserSqliteSession ?? ownSession;
    // A session downloads the fixture once, on its own lifetime: one cancelled search must not cancel the shared download.
    const download = () => ownSession ? this.cachedFixture(target) : readFixture(target);
    const fixture = session
      ? (await untilAborted(session.fixture(`${target.url}\u0000${target.sha256}`, download), request.signal)).slice()
      : await readFixture(target, request.signal);
    if (request.signal?.aborted) throw abortError();
    const worker = session ? undefined : createSqliteWorker();
    try {
      const reply = session
        ? await session.run({ sql: prepared.sql, bindings: prepared.bindings, fixture }, request.signal, request.onDispatched)
        : await new Promise<WorkerReply>((resolve, reject) => {
        if (!worker) return;
        let settled = false;
        const clear = () => {
          clearTimeout(timer);
          request.signal?.removeEventListener('abort', onAbort);
        };
        const succeed = (value: WorkerReply) => {
          if (settled) return;
          settled = true;
          clear();
          resolve(value);
        };
        const fail = (reason: Error) => {
          if (settled) return;
          settled = true;
          clear();
          reject(reason);
        };
        const onAbort = () => fail(abortError());
        const timer = setTimeout(() => fail(new QueryDispatchError('The browser SQLite query exceeded 10 seconds.')), WORKER_TIMEOUT_MS);
        request.signal?.addEventListener('abort', onAbort, { once: true });
        worker.onmessage = (event: MessageEvent<WorkerReply>) => succeed(event.data);
        worker.onerror = () => fail(new QueryDispatchError('The browser SQLite worker failed.'));
        worker.postMessage({ sql: prepared.sql, bindings: prepared.bindings, fixture }, [fixture.buffer]);
        request.onDispatched?.();
      });
      if (!reply.ok || !reply.result)
        throw new QueryDispatchError(reply.error && SAFE_WORKER_ERRORS.has(reply.error)
          ? reply.error
          : 'The browser SQLite query failed. Check its read-only SQL and declared inputs.');
      const bindingsApplied = declared.filter((parameter) => values[parameter.id] !== undefined).map((parameter) => ({
        parameterId: parameter.id,
        value: values[parameter.id],
        origin: 'manual' as const,
        originEvidence: 'client-reported' as const,
      }));
      const columns = resultColumns(definition, reply.result);
      const observedAt = new Date().toISOString();
      const right = evidence.sourceRights?.[0];
      const source = right?.source.databaseId ?? connection.id ?? 'sqlite';
      const queryId = request.queryId ?? definition.id;
      const collection = definition.recordsets?.[0]?.name || queryId;
      const sourceId = right?.sourceId ?? `ovdb:${encodeURIComponent(location.origin)}/${encodeURIComponent(source)}`;
      return {
        runtime: 'browser-sqlite', complete: true, hasMore: false,
        ...evidence,
        sqliteReceipt: { fixtureSha256: target.sha256, fixtureBytes: target.bytes,
          sourceId, queryId, rowsReturned: reply.result.rows.length, observedAt },
        recordset: {
          columns,
          rows: reply.result.rows.map((row) => row.map((value, index) => resultValue(value, columns[index].type))),
        },
        limitations: unverifiedRightsPublication ? [{ policy: 'This source-rights publication is not in the app’s reviewed SQLite registry. Chart usage rights are unavailable.', rowsFiltered: false, hiddenColumns: [] }] : [],
        bindingsApplied,
        truncated: false,
        provenance: {
          source, collection, queryId,
          mode: 'snapshot' as const,
          observedAt,
        },
        browserExecution: { runtime: 'sqlite-fixture', fixtureSha256: target.sha256 },
      };
    } finally { worker?.terminate(); }
  }

}
