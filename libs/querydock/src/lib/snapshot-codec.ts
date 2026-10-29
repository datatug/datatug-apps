import {
  assertUnicode,
  canonicalizeJson,
  parseStrictJson,
  SnapshotError,
  type JsonValue,
} from './strict-json';
import {
  PARAMETER_NAME,
  QUERY_ID,
  SEED_MAX_BYTES,
  SNAPSHOT_MAX_BYTES,
  type QueryDockParameter,
  type QueryDockQuery,
  type QueryDockSeed,
  type QueryDockSnapshot,
  type QueryDockTableSeed,
} from './snapshot';
const encoder = new TextEncoder();
const bytes = (value: string): number => encoder.encode(value).byteLength;
function object(
  value: unknown,
  path: string,
  keys?: readonly string[],
): Record<string, unknown> {
  if (
    value === null ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
    throw new SnapshotError(`${path}: expected JSON object`);
  for (const [key, descriptor] of Object.entries(
    Object.getOwnPropertyDescriptors(value),
  )) {
    assertUnicode(key);
    if (!('value' in descriptor) || !descriptor.enumerable)
      throw new SnapshotError(`${path}: expected JSON data properties`);
    if (keys && !keys.includes(key))
      throw new SnapshotError(`${path}: unknown field ${key}`);
  }
  if (Object.getOwnPropertySymbols(value).length)
    throw new SnapshotError(`${path}: symbol fields are not JSON`);
  if (keys && keys.some((key) => !Object.hasOwn(value, key)))
    throw new SnapshotError(`${path}: missing required field`);
  return value as Record<string, unknown>;
}
function string(
  value: unknown,
  path: string,
  maximum = SNAPSHOT_MAX_BYTES,
  minimum = 0,
): string {
  if (typeof value !== 'string')
    throw new SnapshotError(`${path}: expected string`);
  assertUnicode(value);
  if (bytes(value) < minimum || bytes(value) > maximum)
    throw new SnapshotError(
      `${path}: invalid UTF-8 length (${minimum}..${maximum} bytes)`,
    );
  return value;
}
function array(
  value: unknown,
  path: string,
  maximum: number,
  minimum = 0,
): unknown[] {
  if (!Array.isArray(value) || value.length < minimum || value.length > maximum)
    throw new SnapshotError(
      `${path}: invalid array length (${minimum}..${maximum})`,
    );
  if (
    Object.getPrototypeOf(value) !== Array.prototype ||
    Object.getOwnPropertySymbols(value).length
  )
    throw new SnapshotError(`${path}: expected JSON array`);
  for (let i = 0; i < value.length; i++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(i));
    if (!descriptor || !('value' in descriptor) || !descriptor.enumerable)
      throw new SnapshotError(`${path}: expected dense JSON array`);
  }
  if (Object.keys(value).length !== value.length)
    throw new SnapshotError(`${path}: unexpected array fields`);
  return value;
}
function parameter(value: unknown, path: string): QueryDockParameter {
  const data = object(value, path, ['type', 'value']);
  switch (data['type']) {
    case 'string':
      return { type: 'string', value: string(data['value'], path) };
    case 'number':
      if (typeof data['value'] !== 'number' || !Number.isFinite(data['value']))
        throw new SnapshotError(`${path}: expected finite number`);
      return {
        type: 'number',
        value: Object.is(data['value'], -0) ? 0 : data['value'],
      };
    case 'boolean':
      if (typeof data['value'] !== 'boolean')
        throw new SnapshotError(`${path}: expected boolean`);
      return { type: 'boolean', value: data['value'] };
    case 'null':
      if (data['value'] !== null)
        throw new SnapshotError(`${path}: expected null`);
      return { type: 'null', value: null };
    default:
      throw new SnapshotError(`${path}: unsupported parameter type`);
  }
}
function query(value: unknown): QueryDockQuery {
  const data = object(value, 'query', ['id', 'name', 'sql', 'parameters']);
  const id = string(data['id'], 'query.id', 128, 1);
  if (!QUERY_ID.test(id))
    throw new SnapshotError('query.id: invalid stable ID');
  const parameters: Record<string, QueryDockParameter> = Object.create(
    null,
  ) as Record<string, QueryDockParameter>;
  const input = object(data['parameters'], 'query.parameters');
  if (Object.keys(input).length > 256)
    throw new SnapshotError('Too many parameters');
  for (const [key, value] of Object.entries(input)) {
    if (!PARAMETER_NAME.test(key) || key.length > 128)
      throw new SnapshotError('Invalid parameter name');
    parameters[key] = parameter(value, `parameter.${key}`);
  }
  return {
    id,
    name: string(data['name'], 'query.name', 256, 1),
    sql: string(data['sql'], 'query.sql'),
    parameters,
  };
}
function table(value: unknown): QueryDockTableSeed {
  const data = object(value, 'seed.table', [
    'table',
    'fileName',
    'content',
    'columns',
  ]);
  const columns = array(data['columns'], 'seed.columns', 1000).map((value) =>
    string(value, 'seed.column', 256, 1),
  );
  if (new Set(columns).size !== columns.length)
    throw new SnapshotError('Duplicate seed column');
  return {
    table: string(data['table'], 'seed.table', 256, 1),
    fileName: string(data['fileName'], 'seed.fileName', 256, 1),
    content: string(data['content'], 'seed.content', SEED_MAX_BYTES),
    columns,
  };
}
function seed(value: unknown): QueryDockSeed {
  const raw = object(value, 'seed');
  if (raw['format'] === 'sql') {
    const data = object(raw, 'seed', ['format', 'sql']);
    return {
      format: 'sql',
      sql: string(data['sql'], 'seed.sql', SEED_MAX_BYTES),
    };
  }
  if (raw['format'] !== 'json' && raw['format'] !== 'csv')
    throw new SnapshotError('Unsupported seed format');
  const data = object(raw, 'seed', ['format', 'tables']);
  const tables = array(data['tables'], 'seed.tables', 128).map(table);
  if (
    new Set(tables.map((t) => t.table)).size !== tables.length ||
    new Set(tables.map((t) => t.fileName)).size !== tables.length
  )
    throw new SnapshotError('Duplicate seed table or file');
  if (tables.reduce((total, t) => total + bytes(t.content), 0) > SEED_MAX_BYTES)
    throw new SnapshotError('Seed exceeds 384 KiB UTF-8');
  return { format: raw['format'], tables };
}
/** Validates and returns a detached payload, including nested parameter values. */
export function validateSnapshot(value: unknown): QueryDockSnapshot {
  const data = object(value, 'snapshot', [
    'format',
    'language',
    'engine',
    'engineVersion',
    'title',
    'schemaSql',
    'seed',
    'queries',
    'activeQueryId',
  ]);
  if (data['format'] !== 'querydock-fiddle/1')
    throw new SnapshotError('Unsupported snapshot format');
  if (data['language'] !== 'sql')
    throw new SnapshotError('Unsupported snapshot language');
  if (!['postgres', 'sqlite', 'duckdb'].includes(data['engine'] as string))
    throw new SnapshotError('Unsupported engine');
  const queries = array(data['queries'], 'queries', 128, 1).map(query);
  if (new Set(queries.map((q) => q.id)).size !== queries.length)
    throw new SnapshotError('Duplicate query ID');
  const activeQueryId = string(data['activeQueryId'], 'activeQueryId', 128, 1);
  if (!queries.some((q) => q.id === activeQueryId))
    throw new SnapshotError('Active query does not exist');
  const engineVersion = string(data['engineVersion'], 'engineVersion', 128, 1);
  if (
    /\s/.test(engineVersion) ||
    /^(latest|unknown|unresolved|\*)$/i.test(engineVersion)
  )
    throw new SnapshotError('Expected resolved engine version');
  const snapshot: QueryDockSnapshot = {
    format: 'querydock-fiddle/1',
    language: 'sql',
    engine: data['engine'] as QueryDockSnapshot['engine'],
    engineVersion,
    title: string(data['title'], 'title', 256, 1),
    schemaSql: string(data['schemaSql'], 'schemaSql'),
    seed: seed(data['seed']),
    queries,
    activeQueryId,
  };
  if (
    bytes(canonicalizeJson(snapshot as unknown as JsonValue)) >
    SNAPSHOT_MAX_BYTES
  )
    throw new SnapshotError('Snapshot exceeds 512 KiB UTF-8');
  return snapshot;
}
/** Fatal UTF-8 decoding prevents replacement characters hiding malformed bytes. */
export function importSnapshot(source: string | Uint8Array): QueryDockSnapshot {
  let text: string;
  if (typeof source === 'string') text = source;
  else {
    if (source.byteLength > SNAPSHOT_MAX_BYTES)
      throw new SnapshotError('Snapshot exceeds 512 KiB UTF-8');
    try {
      text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
        source,
      );
    } catch {
      throw new SnapshotError('Invalid UTF-8 snapshot');
    }
  }
  if (bytes(text) > SNAPSHOT_MAX_BYTES)
    throw new SnapshotError('Snapshot exceeds 512 KiB UTF-8');
  return validateSnapshot(parseStrictJson(text));
}
/** Downloaded JSON is the exact RFC 8785 digest preimage. */
export function exportSnapshot(value: unknown): string {
  return canonicalizeJson(validateSnapshot(value) as unknown as JsonValue);
}
export async function snapshotDigest(value: unknown): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    encoder.encode(exportSnapshot(value)),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}
