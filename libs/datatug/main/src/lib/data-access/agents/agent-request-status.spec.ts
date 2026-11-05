import { agentLifetimeLabel, agentRequestStatus } from './agent-request-status';
import { agentRequestFixture } from './agent-access.spec-helper';

describe('agentRequestStatus', () => {
  const decision = {
    by: { realm: 'r', kind: 'user' as const, id: 'sam' },
    at: '2026-11-01T10:00:00Z',
  };
  it.each([
    [agentRequestFixture(), 'Waiting for you'],
    [
      agentRequestFixture({}, { forwarded: decision }),
      'Forwarded to approvers',
    ],
    [agentRequestFixture({ effectiveState: 'approved' }), 'Approved'],
    [
      agentRequestFixture(
        { effectiveState: 'approved' },
        { decision: { ...decision, dormant: true } },
      ),
      'Approved · waits until you have this access',
    ],
    [
      agentRequestFixture(
        { effectiveState: 'approved' },
        {
          decision: { ...decision, dormant: true },
          effectiveAt: '2026-11-01T11:00:00Z',
        },
      ),
      'Approved',
    ],
    [agentRequestFixture({ effectiveState: 'refused' }), 'Declined'],
    [agentRequestFixture({ effectiveState: 'withdrawn' }), 'Withdrawn'],
    [
      agentRequestFixture(
        { effectiveState: 'withdrawn' },
        { lifetime: 'session' },
      ),
      'Withdrawn: its session ended',
    ],
    [agentRequestFixture({ effectiveState: 'revoked' }), 'Approval ended'],
    [agentRequestFixture({ effectiveState: 'expired' }), 'Expired'],
    [
      agentRequestFixture(
        { effectiveState: 'expired' },
        { lifetime: 'session' },
      ),
      'Expired',
    ],
    [
      agentRequestFixture(
        { effectiveState: 'expired' },
        { lifetime: 'session', decision },
      ),
      'Ended with its session',
    ],
  ])('describes %#', (view, text) => {
    expect(agentRequestStatus(view)).toBe(text);
  });
  it('names the lifetime', () => {
    expect(agentLifetimeLabel(agentRequestFixture())).toBe('Until a set time');
    expect(
      agentLifetimeLabel(agentRequestFixture({}, { lifetime: 'session' })),
    ).toBe('This session only');
  });
});
