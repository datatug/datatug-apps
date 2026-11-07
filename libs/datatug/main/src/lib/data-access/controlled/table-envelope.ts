import { sha256Hex } from '../../project/new-project/sha256-hex';
import { ControlledConnection, exactKeys } from './controlled-access-config';
import {
  compactTableJson,
  goJsonString,
  parseTableJson,
  TableJson,
  TableNumber,
  wireObject,
  wireString,
  wireUInt,
} from './table-wire-json';

export interface ControlledTableOperation {
  readonly object: { readonly namespace: string; readonly name: string };
  readonly maxRows: number;
  readonly maxBytes: number;
}
/** Structural expected bindings, NOT permission or a resolved credential. */
export interface TableEnvelopeBinding {
  readonly connection: ControlledConnection;
  readonly operation: ControlledTableOperation;
  readonly nonce: string;
  readonly subject: {
    readonly realm: string;
    readonly kind: 'user' | 'agent';
    readonly id: string;
  };
  readonly fingerprint: {
    readonly engine: string;
    readonly database: string;
    readonly engineIdentity?: string;
    readonly address?: string;
  };
}
/** Structural output only: RetainedTable must freshly confirm authority and lifetime before revealing it. */
export interface UnadmittedTableEnvelope {
  readonly kind: 'unadmitted-table-envelope';
  readonly payload: TableJson;
  readonly lease: Readonly<Record<string, TableJson>>;
  readonly ttlMs: number;
}
const encoder = new TextEncoder();
function fail(): never {
  throw new Error('Unsupported controlled table result.');
}
function id(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim() === value &&
    /^[A-Za-z0-9_-]{1,128}$/.test(value)
  );
}
/** Go strings.TrimSpace uses Unicode White_Space; unlike JS trim it does not strip U+FEFF. */
export function tableCanonical(value: string): boolean {
  return (
    !!value &&
    encoder.encode(value).length <= 256 &&
    !/^\p{White_Space}|\p{White_Space}$/u.test(value) &&
    !/[\p{Cc}\uD800-\uDFFF]/u.test(value)
  );
}
export function tableCommand(
  binding: Pick<TableEnvelopeBinding, 'connection' | 'operation'>,
): string {
  const { connection: c, operation: o } = binding;
  if (
    !exactKeys(c, ['spaceID', 'projectId', 'connectionId']) ||
    !exactKeys(o, ['object', 'maxRows', 'maxBytes']) ||
    !exactKeys(o.object, ['namespace', 'name'])
  )
    return fail();
  if (
    ![
      c.spaceID,
      c.projectId,
      c.connectionId,
      o.object.namespace,
      o.object.name,
    ].every(id) ||
    !Number.isSafeInteger(o.maxRows) ||
    o.maxRows < 1 ||
    o.maxRows > 100 ||
    !Number.isSafeInteger(o.maxBytes) ||
    o.maxBytes < 1 ||
    o.maxBytes > 262144
  )
    return fail();
  // Exactly facade4datatug.AccessTableReadCommand / Go typed marshal field order.
  return JSON.stringify({
    spaceID: c.spaceID,
    projectId: c.projectId,
    connectionId: c.connectionId,
    operation: {
      object: { namespace: o.object.namespace, name: o.object.name },
      maxRows: o.maxRows,
      maxBytes: o.maxBytes,
    },
  });
}
export async function protectionId(
  projectId: string,
  catalogConnectionId: string,
): Promise<string> {
  if (!id(projectId) || !id(catalogConnectionId)) return fail();
  return (
    'ap-' +
    (await sha256Hex(
      JSON.stringify([
        'datatug-access-protection/1',
        projectId,
        catalogConnectionId,
      ]),
    ))
  );
}
function sameFingerprint(
  node: TableJson,
  expected: TableEnvelopeBinding['fingerprint'],
): void {
  const keys = [
    'engine',
    'database',
    ...(expected.engineIdentity ? ['engineIdentity'] : []),
    ...(expected.address ? ['address'] : []),
  ];
  const value = wireObject(node, keys);
  for (const key of keys) {
    const actual = wireString(value[key]);
    if (
      !tableCanonical(actual) ||
      actual !== expected[key as keyof typeof expected]
    )
      fail();
  }
}
function cell(node: TableJson, maxBytes: number): void {
  const raw = node.raw.trim(),
    value = node.value;
  if (encoder.encode(raw).length > maxBytes) return fail();
  if (value instanceof TableNumber) {
    if (/^-?(?:0|[1-9][0-9]*)$/.test(raw)) {
      const integer = raw.length <= 20 ? BigInt(raw) : undefined;
      if (
        integer !== undefined &&
        integer >= -(1n << 63n) &&
        integer <= (1n << 63n) - 1n
      )
        return;
    }
    const number = Number(raw);
    if (!Number.isFinite(number) || JSON.stringify(number) !== raw)
      return fail();
    return;
  }
  if (typeof value === 'string') {
    if (goJsonString(value) !== raw) return fail();
    return;
  }
  if (typeof value === 'boolean' || value === null) {
    if (JSON.stringify(value) !== raw) return fail();
    return;
  }
  const blob = wireObject(node, ['base64']),
    text = wireString(blob['base64']);
  let bytes: string;
  try {
    bytes = atob(text);
  } catch {
    return fail();
  }
  if (btoa(bytes) !== text || raw !== '{"base64":' + goJsonString(text) + '}')
    return fail();
}
function payload(node: TableJson, operation: ControlledTableOperation): void {
  if (encoder.encode(node.raw).length > operation.maxBytes) return fail();
  const compact = compactTableJson(node.raw);
  if (encoder.encode(compact).length > operation.maxBytes) return fail();
  const value = wireObject(node, ['columns', 'rows', 'preview']);
  if (
    !Array.isArray(value['columns'].value) ||
    !Array.isArray(value['rows'].value)
  )
    return fail();
  const columns = value['columns'].value.map(wireString),
    rows = value['rows'].value;
  if (
    columns.length < 1 ||
    columns.length > 128 ||
    new Set(columns).size !== columns.length ||
    columns.some((name) => !tableCanonical(name))
  )
    return fail();
  const preview = wireObject(value['preview'], [
    'returnedRows',
    'hasMore',
    'complete',
  ]);
  const count = wireUInt(preview['returnedRows'], operation.maxRows),
    more = preview['hasMore'].value,
    complete = preview['complete'].value;
  if (
    count !== rows.length ||
    typeof more !== 'boolean' ||
    typeof complete !== 'boolean' ||
    more === complete ||
    (more && count !== operation.maxRows)
  )
    return fail();
  for (const row of rows) {
    if (!Array.isArray(row.value) || row.value.length !== columns.length)
      return fail();
    for (const item of row.value) cell(item, operation.maxBytes);
  }
}
/** Core v0.136.0 structural decoder/import bindings only. Valid output is still unadmitted. */
export async function decodeTableEnvelope(
  bytes: Uint8Array,
  binding: TableEnvelopeBinding,
): Promise<UnadmittedTableEnvelope> {
  if (
    bytes.byteLength > 294912 ||
    binding.nonce.length !== 32 ||
    !/^[0-9a-f]{32}$/.test(binding.nonce)
  )
    return fail();
  const command = tableCommand(binding);
  // Preserve an initial BOM so the strict JSON reader refuses it, as Core does.
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    return fail();
  }
  const decoded = parseTableJson(text),
    top = wireObject(decoded, ['payload', 'lease']);
  const lease = wireObject(top['lease'], [
    'version',
    'subject',
    'connection',
    'grantSetDigest',
    'nonce',
    'requestSHA256',
    'payloadSHA256',
    'serverTime',
    'expiresAt',
    'profile',
    'operation',
  ]);
  if (
    wireUInt(lease['version'], 2) !== 2 ||
    wireString(lease['profile']) !== 'table-recordset/1'
  )
    return fail();
  const subject = wireObject(lease['subject'], ['realm', 'kind', 'id']);
  for (const key of ['realm', 'kind', 'id'] as const)
    if (wireString(subject[key]) !== binding.subject[key]) return fail();
  if (
    !['user', 'agent'].includes(binding.subject.kind) ||
    !tableCanonical(binding.subject.realm) ||
    !tableCanonical(binding.subject.id)
  )
    return fail();
  const connection = wireObject(lease['connection'], [
    'space',
    'id',
    'fingerprint',
  ]);
  if (
    wireString(connection['space']) !== binding.connection.spaceID ||
    wireString(connection['id']) !==
      (await protectionId(
        binding.connection.projectId,
        binding.connection.connectionId,
      ))
  )
    return fail();
  sameFingerprint(connection['fingerprint'], binding.fingerprint);
  const operation = wireObject(lease['operation'], [
      'object',
      'maxRows',
      'maxBytes',
    ]),
    object = wireObject(operation['object'], ['namespace', 'name']);
  if (
    wireString(object['namespace']) !== binding.operation.object.namespace ||
    wireString(object['name']) !== binding.operation.object.name ||
    wireUInt(operation['maxRows'], 100) !== binding.operation.maxRows ||
    wireUInt(operation['maxBytes'], 262144) !== binding.operation.maxBytes
  )
    return fail();
  for (const field of ['grantSetDigest', 'requestSHA256', 'payloadSHA256']) {
    const hash = wireString(lease[field]);
    if (hash.length !== 64 || !/^[0-9a-f]{64}$/.test(hash)) return fail();
  }
  if (
    wireString(lease['nonce']) !== binding.nonce ||
    wireString(lease['requestSHA256']) !== (await sha256Hex(command))
  )
    return fail();
  payload(top['payload'], binding.operation);
  if (
    wireString(lease['payloadSHA256']) !==
    (await sha256Hex(compactTableJson(top['payload'].raw)))
  )
    return fail();
  const server = tableTimestamp(wireString(lease['serverTime'])),
    expires = tableTimestamp(wireString(lease['expiresAt'])),
    ttl = expires - server;
  if (server === -62135596800000000000n || ttl <= 0n || ttl > 60000000000n)
    return fail();
  // RetainedTable owns original-start/credential/current-authority ceilings; decoding never admits display or creates a fresh deadline.
  return {
    kind: 'unadmitted-table-envelope',
    payload: top['payload'],
    lease,
    ttlMs: Number(ttl / 1000000n),
  };
}

/** RFC3339 nanosecond difference, avoiding Date.parse's rounding of a 60-second ceiling. */
export function tableTimestamp(value: string): bigint {
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/.exec(
      value,
    );
  if (!match) return fail();
  const [year, month, day, hour, minute, second] = match
    .slice(1, 7)
    .map(Number);
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  )
    return fail();
  const utc = Date.parse(
      `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}Z`,
    ),
    date = new Date(utc);
  if (
    !Number.isFinite(utc) ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() + 1 !== month ||
    date.getUTCDate() !== day
  )
    return fail();
  let offset = 0;
  if (match[8] !== 'Z') {
    const hours = Number(match[8].slice(1, 3)),
      minutes = Number(match[8].slice(4));
    if (hours > 23 || minutes > 59) return fail();
    offset = (hours * 60 + minutes) * (match[8][0] === '+' ? 1 : -1);
  }
  return (
    BigInt(utc - offset * 60000) * 1000000n +
    BigInt((match[7] ?? '').padEnd(9, '0') || '0')
  );
}
