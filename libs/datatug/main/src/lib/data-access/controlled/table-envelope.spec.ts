import coreGoldens from './testdata/core-v0.136.0-table-parity.json';
import {
  decodeTableEnvelope,
  protectionId,
  tableCommand,
  TableEnvelopeBinding,
} from './table-envelope';
import {
  compactTableJson,
  parseTableJson,
  TableNumber,
  wireObject,
} from './table-wire-json';
import { sha256Hex } from '../../project/new-project/sha256-hex';

// The closed profile and cell forms come from official Core v0.136.0 table_result/table_payload tests.
// These literal wire SHA vectors were calculated from the shown UTF-8 strings, not JSON.parse round trips.
const payload =
  '{"columns":["id","name","missing","data"],"rows":[[9007199254740993,"Ada",null,{"base64":"AP8="}]],"preview":{"returnedRows":1,"hasMore":true,"complete":false}}';
const binding: TableEnvelopeBinding = {
  connection: { spaceID: 'S1', projectId: 'P1', connectionId: 'C1' },
  operation: {
    object: { namespace: 'main', name: 'Customers' },
    maxRows: 1,
    maxBytes: 1024,
  },
  nonce: 'a'.repeat(32),
  subject: { realm: 'disposable-test', kind: 'user', id: 'member' },
  fingerprint: {
    engine: 'sqlite',
    database: 'controlled',
    engineIdentity: 'owned-source',
  },
};
const command =
  '{"spaceID":"S1","projectId":"P1","connectionId":"C1","operation":{"object":{"namespace":"main","name":"Customers"},"maxRows":1,"maxBytes":1024}}';
function source() {
  const lease = {
    version: 2,
    subject: binding.subject,
    connection: {
      space: 'S1',
      id: 'ap-c136f3b0fd99627bd592a56ba5c557dc029b449be5f5521ba69538e36db36766',
      fingerprint: binding.fingerprint,
    },
    grantSetDigest: 'b'.repeat(64),
    nonce: binding.nonce,
    requestSHA256:
      'f7fe934abfcf4474c46436a1f4f7702fef7cf67004d5a47ff5ebddf2255acda1',
    payloadSHA256:
      '9f82b067ee88569c30f700b20081baf41c37574f5ea528a57dae815630d1c874',
    serverTime: '2026-11-03T18:00:00Z',
    expiresAt: '2026-11-03T18:01:00Z',
    profile: 'table-recordset/1',
    operation: binding.operation,
  };
  return '{"payload":' + payload + ',"lease":' + JSON.stringify(lease) + '}';
}
const bytes = (text: string) => new TextEncoder().encode(text);
describe('unadmitted controlled table envelope wire contract', () => {
  it('matches canonical typed command/protection hash vectors and preserves signed64 tokens and compact raw payload', async () => {
    expect(tableCommand(binding)).toBe(command);
    expect(await sha256Hex(command)).toBe(
      'f7fe934abfcf4474c46436a1f4f7702fef7cf67004d5a47ff5ebddf2255acda1',
    );
    expect(await protectionId('P1', 'C1')).toBe(
      'ap-c136f3b0fd99627bd592a56ba5c557dc029b449be5f5521ba69538e36db36766',
    );
    const candidate = await decodeTableEnvelope(bytes(source()), binding);
    expect(candidate.kind).toBe('unadmitted-table-envelope'); // Never authorization/display permission.
    expect(candidate.ttlMs).toBe(60000);
    const value = wireObject(candidate.payload, ['columns', 'rows', 'preview']);
    const rows = value['rows'].value as readonly {
      value: readonly { value: unknown }[];
    }[];
    expect(rows[0].value[0].value).toBeInstanceOf(TableNumber);
    expect((rows[0].value[0].value as TableNumber).token).toBe(
      '9007199254740993',
    );
    expect(compactTableJson(candidate.payload.raw)).toBe(payload);
    expect(JSON.stringify(JSON.parse(payload))).not.toBe(payload);
    expect(await sha256Hex(compactTableJson(candidate.payload.raw))).toBe(
      '9f82b067ee88569c30f700b20081baf41c37574f5ea528a57dae815630d1c874',
    );
  });
  it.each([
    ['duplicate', '"version":2', '"version":2,"version":2'],
    ['case-folded duplicate', '"version":2', '"version":2,"Version":2'],
    ['unknown envelope field', '{"payload":', '{"extra":true,"payload":'],
    ['unknown lease field', '"version":2', '"authority":true,"version":2'],
    ['wrong actor', '"id":"member"', '"id":"other"'],
    ['wrong execution kind', '"kind":"user"', '"kind":"agent"'],
    ['wrong realm', '"realm":"disposable-test"', '"realm":"foreign"'],
    ['unknown profile', 'table-recordset/1', 'table-recordset/2'],
    ['wrong nonce', 'a'.repeat(32), 'c'.repeat(32)],
    [
      'wrong request',
      'f7fe934abfcf4474c46436a1f4f7702fef7cf67004d5a47ff5ebddf2255acda1',
      '0'.repeat(64),
    ],
    [
      'wrong payload',
      '9f82b067ee88569c30f700b20081baf41c37574f5ea528a57dae815630d1c874',
      '0'.repeat(64),
    ],
    ['wrong source', 'owned-source', 'foreign-source'],
    ['malformed UTF16', '"Ada"', '"\\ud800"'],
    ['expired interval', '2026-11-03T18:01:00Z', '2026-11-03T18:00:00Z'],
    ['over ceiling', '2026-11-03T18:01:00Z', '2026-11-03T18:01:00.000000001Z'],
    ['invalid date', '2026-11-03T18:00:00Z', '2026-02-31T18:00:00Z'],
  ])(
    'refuses %s without converting a lease into authority',
    async (_name, old, next) => {
      const original = source(),
        mutated = original.replace(old, next);
      expect(mutated).not.toBe(original);
      await expect(
        decodeTableEnvelope(bytes(mutated), binding),
      ).rejects.toThrow();
    },
  );
  it('refuses original-body bounds, malformed UTF8, trailing documents and a human result reused as Agent', async () => {
    await expect(
      decodeTableEnvelope(new Uint8Array(294913), binding),
    ).rejects.toThrow();
    await expect(
      decodeTableEnvelope(new Uint8Array([0xc0, 0xaf]), binding),
    ).rejects.toThrow();
    await expect(
      decodeTableEnvelope(bytes(source() + '{}'), binding),
    ).rejects.toThrow();
    await expect(
      decodeTableEnvelope(bytes(source()), {
        ...binding,
        subject: { ...binding.subject, kind: 'agent' },
      }),
    ).rejects.toThrow();
  });
  it('rejects query/filter additions and limits outside the existing closed profile', () => {
    for (const operation of [
      { ...binding.operation, where: 'must-not-be-dropped' },
      { ...binding.operation, maxRows: 0 },
      { ...binding.operation, maxRows: 101 },
      { ...binding.operation, maxBytes: 262145 },
      {
        ...binding.operation,
        object: { namespace: 'main', name: '../secret' },
      },
    ])
      expect(() => tableCommand({ ...binding, operation })).toThrow();
  });
  it('requires Core preview completeness, unique columns, rectangular rows and closed scalar/blob cells', async () => {
    for (const replacement of [
      payload.replace('"returnedRows":1', '"returnedRows":0'),
      payload.replace('"complete":false', '"complete":true'),
      payload.replace('"name","missing"', '"id","missing"'),
      payload.replace('null,{"base64":"AP8="}', 'null'),
      payload.replace('{"base64":"AP8="}', '[1]'),
      payload.replace('9007199254740993', '1.0'),
    ]) {
      const hashed = await sha256Hex(compactTableJson(replacement));
      const envelope = source()
        .replace(payload, replacement)
        .replace(
          '9f82b067ee88569c30f700b20081baf41c37574f5ea528a57dae815630d1c874',
          hashed,
        );
      await expect(
        decodeTableEnvelope(bytes(envelope), binding),
      ).rejects.toThrow();
    }
  });
  it('keeps strings, escapes and whitespace lexical for payload hashes', () => {
    const value = parseTableJson(
      ' { "text" : "a b\\n<>&" , "id" : 9223372036854775807 } ',
    );
    expect(compactTableJson(value.raw)).toBe(
      '{"text":"a b\\n<>&","id":9223372036854775807}',
    );
    for (const invalid of [
      '{"x":1,"x":2}',
      '{"x":1,"X":2}',
      '{"x":"\\udc00"}',
      '[1,]',
      '{} true',
    ])
      expect(() => parseTableJson(invalid)).toThrow();
  });
  it('refuses a leading UTF8 BOM and an original raw payload over the limit even when compact bytes and hash fit', async () => {
    const original = bytes(source()),
      bom = new Uint8Array(original.length + 3);
    bom.set([0xef, 0xbb, 0xbf]);
    bom.set(original, 3);
    await expect(decodeTableEnvelope(bom, binding)).rejects.toThrow();
    const expanded = payload.replace(
      '{',
      '{' + ' '.repeat(binding.operation.maxBytes),
    );
    expect(bytes(expanded).length).toBeGreaterThan(binding.operation.maxBytes);
    expect(bytes(compactTableJson(expanded)).length).toBeLessThan(
      binding.operation.maxBytes,
    );
    expect(compactTableJson(expanded)).toBe(payload);
    // Every independent binding and the compact payload digest remain valid.
    await expect(
      decodeTableEnvelope(bytes(source().replace(payload, expanded)), binding),
    ).rejects.toThrow();
  });
  it('accepts Core FEFF-edge column names while refusing NEL/control and Go whitespace edges', async () => {
    for (const name of ['\uFEFFid', 'id\uFEFF']) {
      const updated = payload.replace('"id"', JSON.stringify(name)),
        digest = await sha256Hex(compactTableJson(updated));
      const envelope = source()
        .replace(payload, updated)
        .replace(
          '9f82b067ee88569c30f700b20081baf41c37574f5ea528a57dae815630d1c874',
          digest,
        );
      const result = await decodeTableEnvelope(bytes(envelope), binding);
      expect(
        (
          wireObject(result.payload, ['columns', 'rows', 'preview'])['columns']
            .value as readonly { value: unknown }[]
        )[0].value,
      ).toBe(name);
    }
    // NEL was already refused by the Cc check in R3; no newly observed RED is claimed.
    for (const name of [
      '\u0085id',
      'id\u0085',
      '\u00A0id',
      'id\u3000',
      'i\u0000d',
    ]) {
      const updated = payload.replace('"id"', JSON.stringify(name)),
        digest = await sha256Hex(compactTableJson(updated));
      const envelope = source()
        .replace(payload, updated)
        .replace(
          '9f82b067ee88569c30f700b20081baf41c37574f5ea528a57dae815630d1c874',
          digest,
        );
      await expect(
        decodeTableEnvelope(bytes(envelope), binding),
      ).rejects.toThrow();
    }
  });

  // Actual Go production oracle: published Core v0.136.0, origin 8b8a66ed0a3b1e4687e1e9627d355beaa508b95f.
  // Original vectors.json SHA256 836affddadb87f73278681a1b2981501ba5dc8378445e5214ece9075b5b1dde4.
  // Decode raw Base64 bytes directly; no JS parse/stringify of the signed wire input.
  it.each(coreGoldens.decoderVectors)(
    'matches actual Go table envelope acceptance: $name',
    async (vector) => {
      const raw = Uint8Array.from(atob(vector.inputBase64), (char) =>
        char.charCodeAt(0),
      );
      const decoding = decodeTableEnvelope(raw, binding);
      if (vector.accepted)
        await expect(decoding).resolves.toMatchObject({
          kind: 'unadmitted-table-envelope',
        });
      else await expect(decoding).rejects.toThrow();
    },
  );
});
