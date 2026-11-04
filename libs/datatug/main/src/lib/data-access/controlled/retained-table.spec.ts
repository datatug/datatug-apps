import { vi } from 'vitest';
import { RetainedTable, TableTransport } from './retained-table';
import {
  authorityBinding,
  authoritySource,
  authorityGrant,
} from './table.spec-helper';
import { decodeCurrentTableAuthority } from './table-authority';
import {
  protectionId,
  tableCommand,
  TableEnvelopeBinding,
} from './table-envelope';
import { sha256Hex } from '../../project/new-project/sha256-hex';
const bytes = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value));
async function envelope(binding = authorityBinding) {
  const authority = await authoritySource(binding);
  if (binding.operation.object.name === 'B' && binding.subject.kind === 'user')
    authority.grants.push(
      authorityGrant(
        'B-approved',
        authority.connection.id,
        'B',
        binding.subject,
      ),
    );
  const digest = (await decodeCurrentTableAuthority(bytes(authority), binding))
    .digest;
  const payload = {
    columns: ['name'],
    rows: [[binding.operation.object.name]],
    preview: { returnedRows: 1, hasMore: false, complete: true },
  };
  const lease = {
    version: 2,
    subject: binding.subject,
    connection: {
      space: binding.connection.spaceID,
      id: await protectionId(
        binding.connection.projectId,
        binding.connection.connectionId,
      ),
      fingerprint: binding.fingerprint,
    },
    grantSetDigest: digest,
    nonce: binding.nonce,
    requestSHA256: await sha256Hex(tableCommand(binding)),
    payloadSHA256: await sha256Hex(JSON.stringify(payload)),
    serverTime: '2026-11-03T18:00:00Z',
    expiresAt: '2026-11-03T18:01:00Z',
    profile: 'table-recordset/1',
    operation: binding.operation,
  };
  return { authority, envelope: { payload, lease } };
}
afterEach(() => vi.useRealTimers());
describe('owned controlled table result current-authority boundary', () => {
  it('reads B through product table then fresh resolve; revoke purges B bytes and fresh explicit A remains independently readable', async () => {
    const b = await envelope(),
      calls: string[] = [],
      shown: string[] = [],
      purge = vi.fn(() => {
        shown.length = 0;
      });
    let revoked = false;
    const transport: TableTransport = {
      ceiling: 60000,
      current: () => true,
      request: async (endpoint, body) => {
        calls.push(endpoint);
        if (endpoint === 'resolve')
          return bytes(
            revoked
              ? {
                  ...b.authority,
                  grants: [],
                  protection: { ...b.authority.protection, revision: 2 },
                }
              : b.authority,
          );
        expect(JSON.parse(body).connectionId).toBe('C1');
        return bytes(b.envelope);
      },
    };
    const owner = new RetainedTable(transport, purge, () => 0);
    await owner.read(authorityBinding, (payload) => shown.push(payload.raw));
    expect(calls).toEqual(['table/read', 'resolve']);
    expect(shown[0]).toContain('B');
    revoked = true;
    await expect(
      owner.reveal((payload) => shown.push(payload.raw)),
    ).rejects.toThrow();
    expect(shown).toEqual([]);
    const aBinding = {
        ...authorityBinding,
        operation: {
          ...authorityBinding.operation,
          object: { namespace: 'main', name: 'A' },
        },
      },
      a = await envelope(aBinding);
    const fresh = new RetainedTable(
      {
        ...transport,
        request: async (endpoint) =>
          bytes(endpoint === 'resolve' ? a.authority : a.envelope),
      },
      purge,
      () => 0,
    );
    await fresh.read(aBinding, (payload) => shown.push(payload.raw));
    expect(shown[0]).toContain('A');
    owner.clear();
    fresh.clear();
  });
  it('anchors expiry to original table start and purges independently while fresh resolve is still pending', async () => {
    vi.useFakeTimers();
    const data = await envelope();
    let now = 0,
      settle!: (value: Uint8Array) => void,
      entered!: () => void;
    const waiting = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const shown = vi.fn(),
      purge = vi.fn();
    const transport: TableTransport = {
      ceiling: 500,
      current: () => true,
      request: async (endpoint) =>
        endpoint === 'resolve'
          ? new Promise<Uint8Array>((resolve) => {
              settle = resolve;
              entered();
            })
          : bytes(data.envelope),
    };
    const owner = new RetainedTable(transport, purge, () => now),
      read = owner.read(authorityBinding, shown);
    const rejected = expect(read).rejects.toThrow();
    await waiting;
    expect(settle).toBeTypeOf('function');
    now = 501;
    vi.advanceTimersByTime(501);
    expect(purge).toHaveBeenCalled();
    expect(shown).not.toHaveBeenCalled();
    settle(bytes(data.authority));
    await rejected;
    expect(shown).not.toHaveBeenCalled();
  });
  it('refuses late authority after actor replacement and never substitutes Agent transport for a denied user read', async () => {
    const data = await envelope();
    let current = true;
    const shown = vi.fn();
    const calls: string[] = [];
    const owner = new RetainedTable(
      {
        ceiling: 60000,
        current: () => current,
        request: async (endpoint) => {
          calls.push(endpoint);
          if (endpoint === 'resolve') current = false;
          return bytes(endpoint === 'resolve' ? data.authority : data.envelope);
        },
      },
      vi.fn(),
      () => 0,
    );
    await expect(owner.read(authorityBinding, shown)).rejects.toThrow();
    expect(shown).not.toHaveBeenCalled();
    expect(calls).toEqual(['table/read', 'resolve']);
    const deniedCalls: string[] = [];
    const denied = new RetainedTable(
      {
        ceiling: 60000,
        current: () => true,
        request: async (endpoint) => {
          deniedCalls.push(endpoint);
          throw new Error('Denied');
        },
      },
      vi.fn(),
      () => 0,
    );
    await expect(denied.read(authorityBinding, shown)).rejects.toThrow();
    expect(deniedCalls).toEqual(['table/read']);
  });
  it('uses the explicit Agent profile with an Agent-bound fresh resolution; human grants cannot be inherited', async () => {
    const binding: TableEnvelopeBinding = {
        ...authorityBinding,
        operation: {
          ...authorityBinding.operation,
          object: { namespace: 'main', name: 'A' },
        },
        subject: { ...authorityBinding.subject, kind: 'agent' },
      },
      data = await envelope(binding),
      calls: string[] = [];
    const owner = new RetainedTable(
      {
        ceiling: 60000,
        current: () => true,
        request: async (endpoint) => {
          calls.push(endpoint);
          return bytes(
            endpoint === 'agent/resolve' ? data.authority : data.envelope,
          );
        },
      },
      vi.fn(),
      () => 0,
    );
    await owner.read(binding, vi.fn());
    expect(calls).toEqual(['agent/table/read', 'agent/resolve']);
    owner.clear();
    data.authority.grants.push({ id: 'human-authority' });
    const refused = new RetainedTable(
      {
        ceiling: 60000,
        current: () => true,
        request: async (endpoint) =>
          bytes(endpoint === 'agent/resolve' ? data.authority : data.envelope),
      },
      vi.fn(),
      () => 0,
    );
    await expect(refused.read(binding, vi.fn())).rejects.toThrow();
  });
});
