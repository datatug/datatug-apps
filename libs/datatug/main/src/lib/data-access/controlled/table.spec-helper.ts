import { TableEnvelopeBinding, protectionId } from './table-envelope';
export const authorityBinding: TableEnvelopeBinding = {
  connection: { spaceID: 'S1', projectId: 'P1', connectionId: 'C1' },
  operation: {
    object: { namespace: 'main', name: 'B' },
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
export async function authoritySource(binding = authorityBinding) {
  const id = await protectionId(
    binding.connection.projectId,
    binding.connection.connectionId,
  );
  const connection = {
    space: binding.connection.spaceID,
    id,
    fingerprint: binding.fingerprint,
  };
  return {
    subject: binding.subject,
    connection,
    protection: {
      id,
      fingerprint: binding.fingerprint,
      name: '<>&',
      readOnly: true,
      readPosture: 'exact-v1',
      agentRead: 'inherit',
      mandatoryFineGrained: true,
      revision: 1,
    },
    grants: [] as unknown[],
    serverTime: '2026-11-03T18:00:00.000000001Z',
    validUntil: '2026-11-03T18:01:00.000000001Z',
    exactRead: {
      version: 1,
      subject: binding.subject,
      connection,
      baseline: [{ namespace: 'main', name: 'A' }],
    },
  };
}

export function authorityGrant(
  id: string,
  connection: string,
  object: string,
  subject = authorityBinding.subject,
) {
  return {
    id,
    subject,
    requestedBy: subject,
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
