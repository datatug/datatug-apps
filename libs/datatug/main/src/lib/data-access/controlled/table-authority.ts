import { sha256Hex } from '../../project/new-project/sha256-hex';
import {
  protectionId,
  TableEnvelopeBinding,
  tableCanonical,
  tableTimestamp,
} from './table-envelope';
import {
  goJsonString,
  parseTableJson,
  TableJson,
  TableNumber,
  wireObject,
  wireString,
  wireUInt,
} from './table-wire-json';

// Public exact-v1 metadata normalization from Core v0.136.0 result.go/exact_read_policy.go.
// It compares unchanged server authority; it does not evaluate permissions or project roles.
type ObjectWire = Readonly<Record<string, TableJson>>;
const fail = (): never => {
  throw new Error('Current table authority is unavailable.');
};
const q = goJsonString;
const fields = (
  value: ObjectWire,
  required: readonly string[],
  optional: readonly string[] = [],
): void => {
  if (
    !required.every((key) => Object.hasOwn(value, key)) ||
    Object.keys(value).some(
      (key) => !required.includes(key) && !optional.includes(key),
    )
  )
    fail();
};
function object(node: TableJson): ObjectWire {
  const v = node.value;
  if (
    !v ||
    typeof v !== 'object' ||
    Array.isArray(v) ||
    v instanceof TableNumber
  )
    return fail();
  return v as ObjectWire;
}
function str(node: TableJson, empty = false): string {
  const v = wireString(node);
  if ((!empty || v !== '') && !tableCanonical(v)) return fail();
  return v;
}
function bool(node: TableJson): string {
  if (typeof node.value !== 'boolean') return fail();
  return String(node.value);
}
function integer(node: TableJson, positive = false): string {
  if (
    !(node.value instanceof TableNumber) ||
    !/^(?:0|[1-9][0-9]*)$/.test(node.value.token) ||
    node.value.token.length > 19
  )
    return fail();
  const n = BigInt(node.value.token);
  if (n > 9223372036854775807n || (positive && n === 0n)) return fail();
  return node.value.token;
}
function optionalEmpty(v: ObjectWire, key: string): void {
  if (v[key] && v[key].value !== null && v[key].value !== '') fail();
}
function subject(node: TableJson): string {
  const v = wireObject(node, ['realm', 'kind', 'id']),
    kind = str(v['kind']);
  if (!['user', 'service', 'agent'].includes(kind)) return fail();
  return (
    '{"realm":' +
    q(str(v['realm'])) +
    ',"kind":' +
    q(kind) +
    ',"id":' +
    q(str(v['id'])) +
    '}'
  );
}
function fingerprint(node: TableJson): string {
  const v = object(node);
  fields(v, ['engine', 'database'], ['engineIdentity', 'address']);
  let s =
    '{"engine":' + q(str(v['engine'])) + ',"database":' + q(str(v['database']));
  for (const key of ['engineIdentity', 'address'])
    if (v[key]) {
      const value = str(v[key], true);
      if (value) s += ',' + q(key) + ':' + q(value);
    }
  return s + '}';
}
function connection(node: TableJson): string {
  const v = object(node);
  fields(v, ['space', 'id', 'fingerprint'], ['localAuthorityId']);
  optionalEmpty(v, 'localAuthorityId');
  return (
    '{"space":' +
    q(str(v['space'])) +
    ',"id":' +
    q(str(v['id'])) +
    ',"fingerprint":' +
    fingerprint(v['fingerprint']) +
    '}'
  );
}
const goCompare = (a: string, b: string): number => {
  const aa = new TextEncoder().encode(a),
    bb = new TextEncoder().encode(b);
  for (let i = 0; i < Math.min(aa.length, bb.length); i++)
    if (aa[i] !== bb[i]) return aa[i] - bb[i];
  return aa.length - bb.length;
};
function objects(node: TableJson, nonempty = false): string {
  if (
    !Array.isArray(node.value) ||
    node.value.length > 1000 ||
    (nonempty && !node.value.length)
  )
    return fail();
  const rows = node.value.map((item) => {
    const v = wireObject(item, ['namespace', 'name']),
      namespace = str(v['namespace']),
      name = str(v['name']);
    if (/[*?[\]/{}]/.test(namespace + name)) return fail();
    return { namespace, name };
  });
  rows.sort(
    (a, b) => goCompare(a.namespace, b.namespace) || goCompare(a.name, b.name),
  );
  const encoded = rows.map(
    (v) => '{"namespace":' + q(v.namespace) + ',"name":' + q(v.name) + '}',
  );
  if (new Set(encoded).size !== encoded.length) return fail();
  return '[' + encoded.join(',') + ']';
}
function time(node: TableJson): string {
  const v = wireString(node);
  const ns = tableTimestamp(v);
  if (ns === -62135596800000000000n) return fail();
  // Go time.Time emits RFC3339Nano, trimming fractional zeros (without ms rounding).
  const normalized = v
    .replace(/\.(\d*?[1-9])0+(?=Z|[+-]\d\d:\d\d$)/, '.$1')
    .replace(/\.0+(?=Z|[+-]\d\d:\d\d$)/, '');
  return q(normalized.replace(/[+-]00:00$/, 'Z'));
}
function protection(node: TableJson, expectedId: string, fp: string): string {
  const v = object(node);
  fields(
    v,
    [
      'id',
      'fingerprint',
      'name',
      'readOnly',
      'readPosture',
      'agentRead',
      'mandatoryFineGrained',
      'revision',
    ],
    ['environment', 'maxDuration'],
  );
  if (
    str(v['id']) !== expectedId ||
    fingerprint(v['fingerprint']) !== fp ||
    str(v['readPosture']) !== 'exact-v1' ||
    !['inherit', 'none'].includes(str(v['agentRead']))
  )
    return fail();
  let s =
    '{"id":' +
    q(expectedId) +
    ',"fingerprint":' +
    fp +
    ',"name":' +
    q(str(v['name'], true));
  if (v['environment']) {
    const env = str(v['environment'], true);
    if (env) s += ',"environment":' + q(env);
  }
  s +=
    ',"readOnly":' +
    bool(v['readOnly']) +
    ',"readPosture":"exact-v1","agentRead":' +
    q(str(v['agentRead']));
  if (v['maxDuration'] && v['maxDuration'].value !== null) {
    const map = object(v['maxDuration']),
      keys = Object.keys(map).sort(goCompare);
    if (keys.length) {
      if (
        keys.some(
          (key) =>
            ![
              'data.read',
              'data.write',
              'data.insert',
              'data.update',
              'data.delete',
              'data.reveal',
              'query.tugql',
              'query.raw',
            ].includes(key),
        )
      )
        return fail();
      s +=
        ',"maxDuration":{' +
        keys.map((key) => q(key) + ':' + integer(map[key])).join(',') +
        '}';
    }
  }
  return (
    s +
    ',"mandatoryFineGrained":' +
    bool(v['mandatoryFineGrained']) +
    ',"revision":' +
    integer(v['revision']) +
    '}'
  );
}
function grant(
  node: TableJson,
  boundSubject: string,
  id: string,
): { id: string; json: string } {
  const v = object(node);
  fields(
    v,
    [
      'id',
      'subject',
      'requestedBy',
      'permissions',
      'scope',
      'reason',
      'expiresAt',
      'state',
      'revision',
    ],
    ['caseRef', 'notBefore', 'decision', 'priorGrant'],
  );
  for (const key of ['caseRef', 'notBefore', 'decision'])
    if (v[key] && v[key].value !== null) return fail();
  optionalEmpty(v, 'priorGrant');
  if (
    subject(v['subject']) !== boundSubject ||
    str(v['reason']) !== 'read authority' ||
    !['requested', 'approved', 'refused', 'withdrawn', 'revoked'].includes(
      str(v['state']),
    )
  )
    return fail();
  const permissions = v['permissions'].value;
  if (
    !Array.isArray(permissions) ||
    permissions.length !== 1 ||
    wireString(permissions[0]) !== 'data.read'
  )
    return fail();
  const scope = object(v['scope']);
  fields(
    scope,
    ['connection', 'objects', 'requires'],
    ['schemas', 'exclude', 'records', 'fields', 'request'],
  );
  for (const key of ['schemas', 'exclude', 'records', 'fields', 'request'])
    if (scope[key] && scope[key].value !== null) return fail();
  const requires = scope['requires'].value;
  if (
    !Array.isArray(requires) ||
    requires.length !== 1 ||
    wireString(requires[0]) !== 'objects.exact' ||
    str(scope['connection']) !== id
  )
    return fail();
  const gid = str(v['id']);
  return {
    id: gid,
    json:
      '{"id":' +
      q(gid) +
      ',"subject":' +
      boundSubject +
      ',"requestedBy":' +
      subject(v['requestedBy']) +
      ',"permissions":["data.read"],"scope":{"connection":' +
      q(id) +
      ',"objects":' +
      objects(scope['objects'], true) +
      ',"requires":["objects.exact"]},"reason":"read authority","expiresAt":' +
      time(v['expiresAt']) +
      ',"state":' +
      q(str(v['state'])) +
      ',"revision":' +
      integer(v['revision'], true) +
      '}',
  };
}
export interface CurrentTableAuthority {
  readonly digest: string;
  readonly ttlMs: number;
  readonly canonical: string;
}
export async function decodeCurrentTableAuthority(
  bytes: Uint8Array,
  binding: TableEnvelopeBinding,
): Promise<CurrentTableAuthority> {
  if (bytes.length > 294912) return fail();
  // Do not silently strip a BOM that the Core JSON decoder refuses.
  let source: string;
  try {
    source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    return fail();
  }
  const top = wireObject(parseTableJson(source), [
    'subject',
    'connection',
    'protection',
    'grants',
    'serverTime',
    'validUntil',
    'exactRead',
  ]);
  const expectedId = await protectionId(
    binding.connection.projectId,
    binding.connection.connectionId,
  );
  const expectedSubject =
    '{"realm":' +
    q(binding.subject.realm) +
    ',"kind":' +
    q(binding.subject.kind) +
    ',"id":' +
    q(binding.subject.id) +
    '}';
  const fp =
    '{"engine":' +
    q(binding.fingerprint.engine) +
    ',"database":' +
    q(binding.fingerprint.database) +
    (binding.fingerprint.engineIdentity
      ? ',"engineIdentity":' + q(binding.fingerprint.engineIdentity)
      : '') +
    (binding.fingerprint.address
      ? ',"address":' + q(binding.fingerprint.address)
      : '') +
    '}';
  const conn =
    '{"space":' +
    q(binding.connection.spaceID) +
    ',"id":' +
    q(expectedId) +
    ',"fingerprint":' +
    fp +
    '}';
  if (
    subject(top['subject']) !== expectedSubject ||
    connection(top['connection']) !== conn
  )
    return fail();
  const p = protection(top['protection'], expectedId, fp),
    exact = wireObject(top['exactRead'], [
      'version',
      'subject',
      'connection',
      'baseline',
    ]);
  if (
    wireUInt(exact['version'], 1) !== 1 ||
    subject(exact['subject']) !== expectedSubject ||
    connection(exact['connection']) !== conn
  )
    return fail();
  const baseline = objects(exact['baseline']);
  if (
    binding.subject.kind === 'agent' &&
    wireString(object(top['protection'])['agentRead']) !== 'inherit'
  )
    return fail();
  const input = top['grants'].value;
  if (input !== null && !Array.isArray(input)) return fail();
  const grants = (input === null ? [] : (input as readonly TableJson[])).map(
    (item) => grant(item, expectedSubject, expectedId),
  );
  if (
    grants.length > 1000 ||
    (binding.subject.kind === 'agent' && grants.length)
  )
    return fail();
  grants.sort((a, b) => goCompare(a.id, b.id));
  const canonical =
    '{"Protection":' +
    p +
    ',"Grants":[' +
    grants.map((g) => g.json).join(',') +
    '],"exactRead":{"version":1,"subject":' +
    expectedSubject +
    ',"connection":' +
    conn +
    ',"baseline":' +
    baseline +
    '}}';
  const server = tableTimestamp(wireString(top['serverTime'])),
    until = tableTimestamp(wireString(top['validUntil'])),
    ttl = until - server;
  if (server === -62135596800000000000n || ttl <= 0n) return fail();
  return {
    canonical,
    digest: await sha256Hex(canonical),
    ttlMs: Number((ttl > 60000000000n ? 60000000000n : ttl) / 1000000n),
  };
}
