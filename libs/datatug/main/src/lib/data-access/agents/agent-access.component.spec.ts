import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DataAccessApiService } from '../data-access-api.service';
import { AccessGrantView } from '../data-access.models';
import { accessProjectFixture } from '../data-access.spec-helper';
import {
  AgentAccessComponent,
  agentAccessError,
} from './agent-access.component';
import { agentFixture, agentRequestFixture } from './agent-access.spec-helper';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

describe('AgentAccessComponent', () => {
  let fixture: ComponentFixture<AgentAccessComponent>;
  let api: Record<string, ReturnType<typeof vi.fn>>;
  const serverTime = '2026-11-01T10:00:00Z';
  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const el = (id: string) =>
    (fixture.nativeElement as HTMLElement).querySelector(
      `[data-testid="${id}"]`,
    ) as HTMLElement | null;

  const get = (id: string) => {
    const found = el(id);
    if (!found) throw new Error(`missing ${id}`);
    return found;
  };

  function create(
    canReview = true,
    grants: AccessGrantView[] = [agentRequestFixture()],
  ) {
    api = {
      agents: vi
        .fn()
        .mockResolvedValue({ agents: [agentFixture()], serverTime }),
      agentRequests: vi.fn().mockResolvedValue({ grants, serverTime }),
      decideForAgent: vi.fn().mockResolvedValue(grants[0]),
      forward: vi.fn().mockResolvedValue(grants[0]),
      registerAgent: vi.fn().mockResolvedValue(agentFixture()),
      disableAgent: vi
        .fn()
        .mockResolvedValue(agentFixture({ state: 'disabled' })),
    };
    TestBed.configureTestingModule({
      imports: [AgentAccessComponent],
      providers: [{ provide: DataAccessApiService, useValue: api }],
    });
    fixture = TestBed.createComponent(AgentAccessComponent);
    fixture.componentRef.setInput('project', accessProjectFixture);
    fixture.componentRef.setInput('connectionId', 'source1');
    fixture.componentRef.setInput('protectionId', 'protection1');
    fixture.componentRef.setInput('reloadKey', 'k1');
    fixture.componentRef.setInput('canReview', canReview);
  }

  it('asks for native review instead of calling the agent routes on a product credential', async () => {
    create(false);
    await fixture.whenStable();
    expect(el('agent-review-needed')).not.toBeNull();
    expect(api['agents']).not.toHaveBeenCalled();
    expect(el('agents')).toBeNull();
  });

  it('renders the inbox once it arrives after the first render (zoneless)', async () => {
    create();
    const inbox = deferred<{ grants: AccessGrantView[]; serverTime: string }>();
    api['agentRequests'].mockReturnValue(inbox.promise);
    fixture.detectChanges();
    expect(text()).toContain('Loading');
    inbox.resolve({ grants: [agentRequestFixture()], serverTime });
    await fixture.whenStable();
    expect(text()).toContain('Investigator · Agent investigates');
    expect(el('agent-request-status')?.textContent).toContain(
      'Waiting for you',
    );
    expect(text()).toContain('Until a set time');
    expect(el('agent-ag-1')?.textContent).toContain('Active');
  });

  it('approves its own agent request with the note, then reloads', async () => {
    create(true, [
      agentRequestFixture({ canApprove: true, agentUserLacksAccess: true }),
    ]);
    await fixture.whenStable();
    get('agent-request-agentrequest1').click();
    await fixture.whenStable();
    expect(el('agent-request-lacks-access')).not.toBeNull();
    const component = fixture.componentInstance as unknown as {
      note: { setValue(v: string): void };
    };
    component.note.setValue('  go ahead ');
    get('agent-request-approve').click();
    await fixture.whenStable();
    expect(api['decideForAgent']).toHaveBeenCalledWith(
      accessProjectFixture,
      expect.objectContaining({
        grant: expect.objectContaining({ id: 'agentrequest1' }),
      }),
      'approve',
      'go ahead',
      expect.any(AbortSignal),
    );
    expect(api['agentRequests']).toHaveBeenCalledTimes(2);
  });

  it('forwards, declines and ends an approval, and says when only forwarding is left', async () => {
    create();
    await fixture.whenStable();
    get('agent-request-agentrequest1').click();
    await fixture.whenStable();
    expect(el('agent-request-forward-hint')).not.toBeNull();
    expect(el('agent-request-approve')).toBeNull();
    get('agent-request-forward').click();
    await fixture.whenStable();
    expect(api['forward']).toHaveBeenCalledWith(
      accessProjectFixture,
      expect.anything(),
      '',
      expect.any(AbortSignal),
    );
    get('agent-request-decline').click();
    await fixture.whenStable();
    expect(api['decideForAgent']).toHaveBeenLastCalledWith(
      accessProjectFixture,
      expect.anything(),
      'refuse',
      '',
      expect.any(AbortSignal),
    );
    expect(el('agent-request-revoke')?.textContent).toContain(
      'Withdraw request',
    );
    get('agent-request-revoke').click();
    await fixture.whenStable();
    expect(api['decideForAgent']).toHaveBeenLastCalledWith(
      accessProjectFixture,
      expect.anything(),
      'revoke',
      '',
      expect.any(AbortSignal),
    );
  });

  it('explains a dormant and a session-bound approval', async () => {
    const decision = {
      by: { realm: 'test-realm', kind: 'user' as const, id: 'sam' },
      at: serverTime,
      note: 'ok',
      dormant: true,
    };
    create(true, [
      agentRequestFixture(
        { effectiveState: 'approved', canForward: false, canRefuse: false },
        {
          lifetime: 'session',
          decision,
          forwarded: { by: decision.by, at: serverTime },
        },
      ),
    ]);
    await fixture.whenStable();
    get('agent-request-agentrequest1').click();
    await fixture.whenStable();
    expect(text()).toContain("Lasts only for the agent's current session");
    expect(el('agent-request-dormant')).not.toBeNull();
    expect(text()).toContain('You forwarded it to approvers');
    expect(el('agent-request-decided-by')?.textContent).toContain(
      'Decided by you',
    );
    expect(el('agent-request-revoke')?.textContent).toContain('End approval');
    get('agent-request-agentrequest1').click();
    await fixture.whenStable();
    expect(el('agent-request-detail')).toBeNull();
  });

  it('names another decider and hides lifetime and cap lines once closed', async () => {
    create(true, [
      agentRequestFixture(
        {
          effectiveState: 'refused',
          canRevoke: false,
          canRefuse: false,
          canForward: false,
        },
        {
          decision: {
            by: { realm: 'test-realm', kind: 'user', id: 'olga' },
            at: serverTime,
          },
        },
      ),
    ]);
    await fixture.whenStable();
    get('agent-request-agentrequest1').click();
    await fixture.whenStable();
    expect(el('agent-request-decided-by')?.textContent).toContain(
      'Decided by olga',
    );
    const detail = get('agent-request-detail').textContent ?? '';
    expect(detail).not.toContain('Until ');
    expect(detail).not.toContain('can never read more');
  });

  it('shows when a woken approval took effect', async () => {
    create(true, [
      agentRequestFixture(
        {
          effectiveState: 'approved',
          canRevoke: false,
          canRefuse: false,
          canForward: false,
        },
        {
          effectiveAt: serverTime,
          decision: {
            by: { realm: 'r', kind: 'user', id: 'sam' },
            at: serverTime,
            dormant: true,
          },
        },
      ),
    ]);
    await fixture.whenStable();
    get('agent-request-agentrequest1').click();
    await fixture.whenStable();
    expect(text()).toContain('In effect since');
    expect(el('agent-request-dormant')).toBeNull();
    expect(el('agent-request-revoke')).toBeNull();
  });

  it('refuses a bad note without calling the server', async () => {
    create();
    await fixture.whenStable();
    get('agent-request-agentrequest1').click();
    await fixture.whenStable();
    (
      fixture.componentInstance as unknown as {
        note: { setValue(v: string): void };
      }
    ).note.setValue('x'.repeat(300));
    get('agent-request-forward').click();
    await fixture.whenStable();
    expect(api['forward']).not.toHaveBeenCalled();
    expect(el('agent-access-error')?.textContent).toContain('256');
  });

  it('registers and disables agents, validating the name', async () => {
    create(true, []);
    await fixture.whenStable();
    expect(text()).toContain('None of your agents has asked');
    get('agent-register').click();
    await fixture.whenStable();
    expect(api['registerAgent']).not.toHaveBeenCalled();
    expect(el('agents-error')?.textContent).toContain('64');
    const component = fixture.componentInstance as unknown as {
      name: { setValue(v: string): void };
    };
    component.name.setValue(' Helper ');
    get('agent-register').click();
    await fixture.whenStable();
    expect(api['registerAgent']).toHaveBeenCalledWith(
      accessProjectFixture,
      'Helper',
      expect.any(AbortSignal),
    );
    (get('agent-ag-1').querySelector('ion-button') as HTMLElement).click();
    await fixture.whenStable();
    expect(api['disableAgent']).toHaveBeenCalled();
  });

  it('lists no agents and shows a disabled one without a Disable button', async () => {
    create(true, []);
    api['agents'].mockResolvedValue({
      agents: [agentFixture({ state: 'disabled' })],
      serverTime,
    });
    await fixture.whenStable();
    expect(el('agent-ag-1')?.textContent).toContain('Disabled');
    expect(el('agent-ag-1')?.querySelector('ion-button')).toBeNull();
  });

  it('shows the agent ID when the agent is not in the list, and maps errors', async () => {
    create();
    api['agents'].mockResolvedValue({ agents: [], serverTime });
    await fixture.whenStable();
    expect(text()).toContain('ag-1 · Agent investigates');
    expect(text()).toContain('You have no agents in this project');
    api['forward'].mockRejectedValue(
      Object.assign(new Error('x'), { status: 409 }),
    );
    get('agent-request-agentrequest1').click();
    await fixture.whenStable();
    get('agent-request-forward').click();
    await fixture.whenStable();
    expect(el('agent-access-error')?.textContent).toContain('changed');
  });

  it('reports a failed load', async () => {
    create();
    api['agentRequests'].mockRejectedValue(
      Object.assign(new Error('x'), { status: 409 }),
    );
    await fixture.whenStable();
    expect(el('agent-access-error')?.textContent).toContain('changed');
  });

  it('hides the cards where the host has no agent routes (404)', async () => {
    create();
    api['agents'].mockRejectedValue(
      Object.assign(new Error('x'), { status: 404 }),
    );
    await fixture.whenStable();
    expect(el('agent-requests')).toBeNull();
    expect(el('agents')).toBeNull();
  });

  it('hides on 503 only where agent access may not be offered', async () => {
    create();
    fixture.componentRef.setInput('hideWhenUnavailable', true);
    api['agentRequests'].mockRejectedValue(
      Object.assign(new Error('x'), { status: 503 }),
    );
    await fixture.whenStable();
    expect(el('agent-requests')).toBeNull();
    fixture.componentRef.setInput('hideWhenUnavailable', false);
    await fixture.whenStable();
    expect(el('agent-access-error')?.textContent).toContain('not available');
  });

  it('loads each card on its own', async () => {
    create();
    api['agentRequests'].mockRejectedValue(
      Object.assign(new Error('x'), { status: 403 }),
    );
    await fixture.whenStable();
    expect(el('agent-access-error')?.textContent).toContain('cannot do this');
    expect(el('agent-ag-1')?.textContent).toContain('Active');
    api['agentRequests'].mockResolvedValue({
      grants: [agentRequestFixture()],
      serverTime,
    });
    api['agents'].mockRejectedValue(
      Object.assign(new Error('x'), { status: 409 }),
    );
    fixture.componentRef.setInput('reloadKey', 'k2');
    await fixture.whenStable();
    expect(el('agents-error')?.textContent).toContain('changed');
    expect(get('agents').textContent).not.toContain('You have no agents');
    // A new identity starts without the previous card errors.
    api['agents'].mockResolvedValue({ agents: [agentFixture()], serverTime });
    fixture.componentRef.setInput('reloadKey', 'k3');
    await fixture.whenStable();
    expect(el('agents-error')).toBeNull();
    expect(el('agent-request-status')?.textContent).toContain(
      'Waiting for you',
    );
  });

  it('never leaves actions disabled when the page refreshes mid-action', async () => {
    create();
    await fixture.whenStable();
    get('agent-request-agentrequest1').click();
    await fixture.whenStable();
    const pending = deferred<AccessGrantView>();
    api['forward'].mockReturnValue(pending.promise);
    const disabled = (id: string) =>
      (get(id) as unknown as { disabled: boolean }).disabled;
    get('agent-request-forward').click();
    fixture.detectChanges();
    expect(disabled('agent-request-forward')).toBe(true);
    // Refresh while the forward is still in flight.
    fixture.componentRef.setInput('reloadKey', 'k2');
    fixture.detectChanges();
    pending.resolve(agentRequestFixture());
    await fixture.whenStable();
    get('agent-request-agentrequest1').click();
    await fixture.whenStable();
    expect(disabled('agent-request-forward')).toBe(false);
  });

  it('offers declining in the forward hint only when Decline is there', async () => {
    create(true, [agentRequestFixture({ canRefuse: false })]);
    await fixture.whenStable();
    get('agent-request-agentrequest1').click();
    await fixture.whenStable();
    expect(get('agent-request-forward-hint').textContent).not.toContain(
      'decline',
    );
    expect(el('agent-request-decline')).toBeNull();
    expect(
      get('agent-request-agentrequest1').getAttribute('aria-expanded'),
    ).toBe('true');
  });

  it('reloads when the identity or Refresh changes', async () => {
    create();
    await fixture.whenStable();
    fixture.componentRef.setInput('reloadKey', 'k2');
    await fixture.whenStable();
    expect(api['agentRequests']).toHaveBeenCalledTimes(2);
  });

  it.each([
    [401, 'Sign in again'],
    [403, 'fresh web sign-in'],
    [409, 'changed'],
    [503, 'not available'],
    [undefined, 'Could not complete'],
  ])('maps status %s', (status, message) => {
    expect(agentAccessError(Object.assign(new Error(), { status }))).toContain(
      message,
    );
  });
});
