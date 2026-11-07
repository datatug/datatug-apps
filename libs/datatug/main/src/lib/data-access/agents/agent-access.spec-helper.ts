import { AccessAgent, AccessGrantView } from '../data-access.models';
import { accessGrantFixture } from '../data-access.spec-helper';

export function agentFixture(
  overrides: Partial<AccessAgent> = {},
): AccessAgent {
  return {
    id: 'ag-1',
    subject: { realm: 'test-realm', kind: 'agent', id: 'ag-1' },
    name: 'Investigator',
    state: 'active',
    createdAt: '2026-11-01T10:00:00Z',
    revision: 1,
    ...overrides,
  };
}

/** The person's own agent asked for read access on protection1. */
export function agentRequestFixture(
  view: Partial<AccessGrantView> = {},
  grant: Partial<AccessGrantView['grant']> = {},
): AccessGrantView {
  const base = accessGrantFixture();
  return {
    ...base,
    forOwnAgent: true,
    canRefuse: true,
    canForward: true,
    canRevoke: true,
    ...view,
    grant: {
      ...base.grant,
      id: 'agentrequest1',
      subject: { realm: 'test-realm', kind: 'agent', id: 'ag-1' },
      requestedBy: { realm: 'test-realm', kind: 'agent', id: 'ag-1' },
      agentUser: { realm: 'test-realm', kind: 'user', id: 'sam' },
      reason: 'Agent investigates',
      ...grant,
    },
  };
}
