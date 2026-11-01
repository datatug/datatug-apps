import {
  AccessGrantView,
  AccessProtectionView,
  AccessScope,
} from './data-access.models';

export const accessProjectFixture = {
  spaceID: 'space1',
  projectId: 'project1',
};
export function accessObjectScopeFixture(): AccessScope {
  return {
    connection: 'protection1',
    objects: [{ namespace: 'main', name: 'Customers' }],
    requires: ['objects.exact'],
  };
}
export function accessProtectionFixture(): AccessProtectionView {
  return {
    connection: {
      space: 'space1',
      id: 'protection1',
      fingerprint: {
        engine: 'sqlite',
        database: 'sample',
        address: 'test-source',
      },
    },
    protection: {
      id: 'protection1',
      name: 'Sample connection',
      readPosture: 'none',
      readOnly: true,
      revision: 1,
    },
    catalogConnectionId: 'source1',
    canRequest: true,
    canApprove: false,
    canConfigure: false,
    maxReadSeconds: 300,
    allowedPermissions: ['data.read'],
    durationChoicesSeconds: [60, 300],
    serverTime: '2026-10-30T14:00:00Z',
    roleChoices: ['owner', 'reviewer'],
    delegations: [],
    allowSelfApproval: false,
  };
}
export function accessGrantFixture(): AccessGrantView {
  const subject = { realm: 'test-realm', kind: 'user' as const, id: 'sam' };
  return {
    grant: {
      id: 'request1',
      subject,
      requestedBy: subject,
      permissions: ['data.read'],
      scope: { connection: 'protection1', requires: [] },
      reason: 'Investigate a sample record',
      expiresAt: '2026-10-30T15:00:00Z',
      state: 'requested',
      revision: 1,
    },
    effectiveState: 'requested',
    canApprove: false,
    canRevoke: false,
    canRequestAgain: false,
  };
}
