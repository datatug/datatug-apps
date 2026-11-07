import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { DatatugApiService } from '../../services/base/datatug-api.service';
import { DataAccessApiService } from '../data-access-api.service';
import { accessProjectFixture } from '../data-access.spec-helper';
import { agentFixture, agentRequestFixture } from './agent-access.spec-helper';
import { nativeAlias } from '../controlled/controlled-product-session.service';

describe('DataAccessApiService agent access', () => {
  let service: DataAccessApiService;
  let api: { get: ReturnType<typeof vi.fn>; post: ReturnType<typeof vi.fn> };
  const signal = () => new AbortController().signal;
  beforeEach(() => {
    api = { get: vi.fn(), post: vi.fn() };
    TestBed.configureTestingModule({
      providers: [{ provide: DatatugApiService, useValue: api }],
    });
    service = TestBed.inject(DataAccessApiService);
  });

  it('lists agents with a project-scoped query', async () => {
    api.get.mockReturnValue(
      of({ agents: [agentFixture()], serverTime: '2026-11-01T10:00:00Z' }),
    );
    const list = await service.agents(
      accessProjectFixture,
      'source1',
      signal(),
    );
    expect(list.agents[0].name).toBe('Investigator');
    const [endpoint, params] = api.get.mock.calls[0];
    expect(endpoint).toBe('datatug/access/agents');
    expect(params.keys().sort()).toEqual(['projectId', 'spaceID']);
  });
  it('refuses a malformed agent list or agent', async () => {
    api.get.mockReturnValue(of({ agents: 'x', serverTime: 'now' }));
    await expect(
      service.agents(accessProjectFixture, 'source1', signal()),
    ).rejects.toThrow('unavailable');
    api.get.mockReturnValue(
      of({
        agents: [
          agentFixture({ subject: { realm: 'r', kind: 'user', id: 'x' } }),
        ],
        serverTime: '2026-11-01T10:00:00Z',
      }),
    );
    await expect(
      service.agents(accessProjectFixture, 'source1', signal()),
    ).rejects.toThrow('did not match');
    for (const bad of [
      agentFixture({ id: 'ag-2' }),
      agentFixture({ createdAt: 'x' }),
    ]) {
      api.get.mockReturnValue(
        of({ agents: [bad], serverTime: '2026-11-01T10:00:00Z' }),
      );
      await expect(
        service.agents(accessProjectFixture, 'source1', signal()),
      ).rejects.toThrow('did not match');
    }
    await expect(
      service.agents(accessProjectFixture, 'bad id', signal()),
    ).rejects.toThrow('valid connection');
  });
  it('registers and disables an agent', async () => {
    api.post.mockReturnValue(of(agentFixture()));
    await service.registerAgent(accessProjectFixture, 'Investigator', signal());
    expect(api.post.mock.calls[0][0]).toBe('datatug/access/agents');
    expect(api.post.mock.calls[0][1]).toEqual({
      ...accessProjectFixture,
      name: 'Investigator',
    });
    api.post.mockReturnValue(
      of(agentFixture({ state: 'disabled', revision: 2 })),
    );
    const disabled = await service.disableAgent(
      accessProjectFixture,
      agentFixture(),
      signal(),
    );
    expect(disabled.state).toBe('disabled');
    expect(api.post.mock.calls[1][0]).toBe(
      'datatug/access/agents/ag-1/disable',
    );
    expect(api.post.mock.calls[1][1]).toEqual({
      ...accessProjectFixture,
      expectedRevision: 1,
    });
    api.post.mockReturnValue(
      of(
        agentFixture({
          id: 'ag-2',
          subject: { realm: 'test-realm', kind: 'agent', id: 'ag-2' },
        }),
      ),
    );
    await expect(
      service.disableAgent(accessProjectFixture, agentFixture(), signal()),
    ).rejects.toThrow('another agent');
    await expect(
      service.disableAgent(
        accessProjectFixture,
        agentFixture({ id: 'bad id' }),
        signal(),
      ),
    ).rejects.toThrow('Invalid agent');
  });
  it('reads the inbox and accepts only agent requests', async () => {
    api.get.mockReturnValue(
      of({
        grants: [agentRequestFixture({}, { lifetime: 'session' })],
        serverTime: '2026-11-01T10:00:00Z',
      }),
    );
    const inbox = await service.agentRequests(
      accessProjectFixture,
      'source1',
      'protection1',
      signal(),
    );
    expect(inbox.grants).toHaveLength(1);
    expect(api.get.mock.calls[0][0]).toBe('datatug/access/agent-requests');
    expect(api.get.mock.calls[0][1].get('connectionId')).toBe('source1');
    for (const grant of [
      { subject: { realm: 'r', kind: 'user' as const, id: 'x' } },
      { agentUser: undefined },
      { lifetime: 'once' as const },
      {
        decision: {
          by: { realm: 'r', kind: 'user' as const, id: 's' },
          at: 'not a time',
        },
      },
      {
        forwarded: {
          by: { realm: 'r', kind: 'user' as const, id: 's' },
          at: '',
        },
      },
      { effectiveAt: 'soon' },
    ]) {
      api.get.mockReturnValue(
        of({
          grants: [agentRequestFixture({}, grant)],
          serverTime: '2026-11-01T10:00:00Z',
        }),
      );
      await expect(
        service.agentRequests(
          accessProjectFixture,
          'source1',
          'protection1',
          signal(),
        ),
      ).rejects.toThrow('unsupported');
    }
    api.get.mockReturnValue(
      of({
        grants: [agentRequestFixture({ forOwnAgent: false })],
        serverTime: '2026-11-01T10:00:00Z',
      }),
    );
    await expect(
      service.agentRequests(
        accessProjectFixture,
        'source1',
        'protection1',
        signal(),
      ),
    ).rejects.toThrow('unsupported');
    api.get.mockReturnValue(
      of({ grants: null, serverTime: '2026-11-01T10:00:00Z' }),
    );
    await expect(
      service.agentRequests(
        accessProjectFixture,
        'source1',
        'protection1',
        signal(),
      ),
    ).rejects.toThrow('unavailable');
  });
  it('forwards and decides with the expected revision and checks the answer', async () => {
    const view = agentRequestFixture();
    api.post.mockReturnValue(of(view));
    await service.forward(accessProjectFixture, view, 'please', signal());
    expect(api.post.mock.calls[0][0]).toBe(
      'datatug/access/grants/agentrequest1/forward',
    );
    expect(api.post.mock.calls[0][1]).toEqual({
      ...accessProjectFixture,
      expectedRevision: 1,
      note: 'please',
    });
    await service.decideForAgent(
      accessProjectFixture,
      view,
      'approve',
      '',
      signal(),
    );
    expect(api.post.mock.calls[1][0]).toBe(
      'datatug/access/grants/agentrequest1/approve',
    );
    api.post.mockReturnValue(of(agentRequestFixture({}, { id: 'other1' })));
    await expect(
      service.forward(accessProjectFixture, view, '', signal()),
    ).rejects.toThrow('Forwarding changed');
    await expect(
      service.decideForAgent(
        accessProjectFixture,
        view,
        'refuse',
        '',
        signal(),
      ),
    ).rejects.toThrow('decision changed');
    const bad = agentRequestFixture({}, { id: 'bad id' });
    await expect(
      service.forward(accessProjectFixture, bad, '', signal()),
    ).rejects.toThrow('Invalid');
    await expect(
      service.decideForAgent(accessProjectFixture, bad, 'revoke', '', signal()),
    ).rejects.toThrow('Invalid');
  });
});

describe('nativeAlias', () => {
  it.each([
    ['GET', 'protection', 'decision/protection'],
    ['GET', 'requests', 'decision/requests'],
    ['GET', 'agents', 'decision/agents'],
    ['GET', 'agent-requests', 'decision/agent-requests'],
    ['POST', 'agents', 'decision/agents'],
    ['POST', 'agents/ag-1/disable', 'decision/agents/ag-1/disable'],
    ['POST', 'grants/g1/revoke', 'decision/grants/g1/revoke'],
    ['POST', 'grants/g1/forward', 'decision/grants/g1/forward'],
    ['POST', 'grants/g1/approve', 'grants/g1/approve'],
    ['POST', 'grants/g1/refuse', 'grants/g1/refuse'],
    ['POST', 'protection', 'protection'],
    ['POST', 'requests', undefined],
    ['POST', 'resolve', undefined],
    ['GET', 'grants/g1/forward', undefined],
    ['POST', 'agents/a b/disable', undefined],
  ] as const)('%s %s → %s', (method, endpoint, alias) => {
    expect(nativeAlias(method, endpoint)).toBe(alias);
  });
});
