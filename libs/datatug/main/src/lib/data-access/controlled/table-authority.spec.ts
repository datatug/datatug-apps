import coreGoldens from './testdata/core-v0.136.0-table-parity.json';
import { decodeCurrentTableAuthority } from './table-authority';

// Source-derived Core v0.136.0 canonicalExactResolution/result.go parity cases.
// These are authored parity specifications, not a claim that a Go oracle ran here.
import { authorityBinding, authoritySource } from './table.spec-helper';
const encode = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value));
const decode = (value: unknown) =>
  decodeCurrentTableAuthority(encode(value), authorityBinding);
function projectedGrant(id: string, connection: string, object: string) {
  return {
    id,
    subject: authorityBinding.subject,
    requestedBy: authorityBinding.subject,
    permissions: ['data.read'],
    scope: {
      connection,
      objects: [{ namespace: 'main', name: object }],
      requires: ['objects.exact'],
    },
    reason: 'read authority',
    expiresAt: '2026-11-03T18:01:00.123456789Z',
    state: 'approved',
    revision: 1,
  };
}
describe('current exact table authority canonical protocol', () => {
  it('preserves uppercase wrapper, Go HTML escaping, nil grants normalization, exact empty baseline and excludes freshness from digest', async () => {
    const input = await authoritySource(),
      first = await decode(input);
    expect(first.canonical.startsWith('{"Protection":')).toBe(true);
    expect(first.canonical).toContain('"name":"\\u003c\\u003e\\u0026"');
    expect(first.canonical).toContain('"Grants":[]');
    expect(first.canonical).not.toContain('serverTime');
    expect(first.canonical).not.toContain('validUntil');
    const expected = String.raw`{"Protection":{"id":"ap-c136f3b0fd99627bd592a56ba5c557dc029b449be5f5521ba69538e36db36766","fingerprint":{"engine":"sqlite","database":"controlled","engineIdentity":"owned-source"},"name":"\u003c\u003e\u0026","readOnly":true,"readPosture":"exact-v1","agentRead":"inherit","mandatoryFineGrained":true,"revision":1},"Grants":[],"exactRead":{"version":1,"subject":{"realm":"disposable-test","kind":"user","id":"member"},"connection":{"space":"S1","id":"ap-c136f3b0fd99627bd592a56ba5c557dc029b449be5f5521ba69538e36db36766","fingerprint":{"engine":"sqlite","database":"controlled","engineIdentity":"owned-source"}},"baseline":[{"namespace":"main","name":"A"}]}}`;
    expect(first.canonical).toBe(expected);
    expect(first.digest).toBe(
      '4435c8519c6d9d0c07a61f51307af58fcb2069cb8dc9b38405014cdaf988c8eb',
    );
    expect((await decode({ ...input, grants: null })).digest).toBe(
      first.digest,
    );
    expect(
      (
        await decode({
          ...input,
          serverTime: '2026-11-03T19:00:00Z',
          validUntil: '2026-11-03T19:01:00Z',
        })
      ).digest,
    ).toBe(first.digest);
    const empty = await decode({
      ...input,
      exactRead: { ...input.exactRead, baseline: [] },
    });
    expect(empty.canonical).toContain('"baseline":[]');
    expect(empty.digest).not.toBe(first.digest);
    await expect(
      decode({ ...input, exactRead: { ...input.exactRead, baseline: null } }),
    ).rejects.toThrow();
  });
  it('sorts grants and exact objects, preserves int64 revisions and nanosecond grant timestamps without Date rounding', async () => {
    const source = await authoritySource(),
      a = projectedGrant('A', source.connection.id, 'B'),
      z = projectedGrant('Z', source.connection.id, 'C');
    const forward = await decode({ ...source, grants: [a, z] }),
      reverse = await decode({ ...source, grants: [z, a] });
    expect(reverse.digest).toBe(forward.digest);
    expect(reverse.canonical).toContain('2026-11-03T18:01:00.123456789Z');
    const raw = JSON.stringify({ ...source, grants: [a] }).replace(
      '"revision":1',
      '"revision":9007199254740993',
    );
    const exact = await decodeCurrentTableAuthority(
      new TextEncoder().encode(raw),
      authorityBinding,
    );
    expect(exact.canonical).toContain('"revision":9007199254740993');
    expect(
      (
        await decode({
          ...source,
          grants: [{ ...a, expiresAt: '2026-11-03T18:01:00.123456788Z' }],
        })
      ).digest,
    ).not.toBe((await decode({ ...source, grants: [a] })).digest);
  });
  it('rejects foreign authority, unsupported selectors, missing exact policy and Agent use of human grants', async () => {
    const source = await authoritySource(),
      grant = projectedGrant('B', source.connection.id, 'B');
    for (const input of [
      { ...source, subject: { ...source.subject, id: 'other' } },
      {
        ...source,
        connection: { ...source.connection, localAuthorityId: 'local-owner' },
      },
      { ...source, exactRead: null },
      {
        ...source,
        exactRead: {
          ...source.exactRead,
          baseline: [{ namespace: 'main', name: '*' }],
        },
      },
      {
        ...source,
        grants: [{ ...grant, scope: { ...grant.scope, schemas: [] } }],
      },
      { ...source, grants: [{ ...grant, decision: { by: source.subject } }] },
      { ...source, grants: [{ ...grant, reason: 'fabricated authority' }] },
      { ...source, validUntil: source.serverTime },
    ])
      await expect(decode(input)).rejects.toThrow();
    const agent = {
        ...authorityBinding,
        subject: { ...authorityBinding.subject, kind: 'agent' as const },
      },
      agentSource = await authoritySource(agent);
    await expect(
      decodeCurrentTableAuthority(
        encode({ ...agentSource, grants: [grant] }),
        agent,
      ),
    ).rejects.toThrow();
    expect(
      (await decodeCurrentTableAuthority(encode(agentSource), agent)).digest,
    ).not.toBe((await decode(source)).digest);
  });
  it('rejects duplicated/case-folded facts and does not hash only the grant IDs', async () => {
    const source = await authoritySource(),
      grant = projectedGrant('B', source.connection.id, 'B');
    const first = await decode({ ...source, grants: [grant] });
    expect(
      (
        await decode({
          ...source,
          grants: [
            {
              ...grant,
              scope: {
                ...grant.scope,
                objects: [{ namespace: 'main', name: 'C' }],
              },
            },
          ],
        })
      ).digest,
    ).not.toBe(first.digest);
    await expect(
      decodeCurrentTableAuthority(
        new TextEncoder().encode(
          JSON.stringify(source).replace(
            '"revision":1',
            '"revision":1,"Revision":1',
          ),
        ),
        authorityBinding,
      ),
    ).rejects.toThrow();
  });
  it('refuses an otherwise valid fresh resolution with a leading UTF8 BOM', async () => {
    const original = encode(await authoritySource()),
      bom = new Uint8Array(original.length + 3);
    bom.set([0xef, 0xbb, 0xbf]);
    bom.set(original, 3);
    await expect(
      decodeCurrentTableAuthority(bom, authorityBinding),
    ).rejects.toThrow();
  });

  // Actual Go production oracle: published Core v0.136.0, origin 8b8a66ed0a3b1e4687e1e9627d355beaa508b95f.
  // Original vectors.json SHA256 836affddadb87f73278681a1b2981501ba5dc8378445e5214ece9075b5b1dde4.
  // Decode raw Base64 bytes directly; no JS parse/stringify of the signed wire input.
  it.each(coreGoldens.digestVectors)(
    'matches the actual Go exact-authority digest: $name',
    async (vector) => {
      const raw = Uint8Array.from(atob(vector.inputBase64), (char) =>
        char.charCodeAt(0),
      );
      const expectedBinding = {
        ...authorityBinding,
        operation: {
          ...authorityBinding.operation,
          object: { namespace: 'main', name: 'Customers' },
        },
      };
      expect(vector.accepted).toBe(true);
      const authority = await decodeCurrentTableAuthority(raw, expectedBinding);
      expect(authority.digest).toBe(vector.digest);
    },
  );
});
