import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AgentContextService } from '@sneat/datatug-semantic';
import { DatatugNavContextService } from '../../services/nav/datatug-nav-context.service';
import { NavigationStart, Router } from '@angular/router';
import { SneatAuthStateService } from '@sneat/auth-core';
import { ModalController } from '@ionic/angular';
import { BehaviorSubject, Subject } from 'rxjs';
import { ProjectMutationService } from '../../services/project/project-mutation.service';
import { ProjectLifecycleService } from './project-lifecycle.service';

describe('project lifecycle dialog admission', () => {
  const ref = {storeId: 'local', projectId: 'p'};
  const object = {kind: 'query', id: 'q'};
  const allow = vi.fn(), create = vi.fn();
  let events: Subject<NavigationStart>;
  let actor: BehaviorSubject<{user: {uid: string}}>;
  let service: ProjectLifecycleService;
  const securityContext = signal('session-a');
  let environment: BehaviorSubject<{id: string}>;
  let finish: (value: {data?: {refresh: boolean}}) => void;
  let modal: {present: ReturnType<typeof vi.fn>; dismiss: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn>; onDidDismiss: ReturnType<typeof vi.fn>};
  beforeEach(() => {
    securityContext.set('session-a'); environment = new BehaviorSubject({id: 'prod'});
    events = new Subject(); actor = new BehaviorSubject({user: {uid: 'a'}});
    const dismissed = new Promise<{data?: {refresh: boolean}}>(resolve => {finish = resolve;});
    modal = {
      present: vi.fn(async () => undefined), remove: vi.fn(),
      dismiss: vi.fn(async () => {finish({}); return true;}),
      onDidDismiss: vi.fn(() => dismissed),
    };
    allow.mockReset().mockResolvedValue(true); create.mockReset().mockResolvedValue(modal);
    TestBed.configureTestingModule({providers: [
      {provide: Router, useValue: {events}},
      {provide: SneatAuthStateService, useValue: {authState: actor}},
      {provide: ModalController, useValue: {create}},
      {provide: ProjectMutationService, useValue: {allow}},
      {provide: AgentContextService, useValue: {contextFor: () => ({securityContextId: securityContext})}},
      {provide: DatatugNavContextService, useValue: {currentEnv: environment}},
    ]});
    service = TestBed.inject(ProjectLifecycleService);
  });
  it('keeps demo fork handoff separate from lifecycle writes', async () => {
    allow.mockResolvedValue(false);
    await service.manage(ref, object, 'Query');
    expect(create).not.toHaveBeenCalled();
  });
  it('deduplicates dialogs and returns a refresh receipt', async () => {
    const first = service.manage(ref, object, 'Query');
    await expect(service.manage(ref, object, 'Query')).resolves.toBeUndefined();
    await vi.waitFor(() => expect(modal.present).toHaveBeenCalledOnce());
    finish({data: {refresh: true}});
    await expect(first).resolves.toEqual({refresh: true});
    expect(create).toHaveBeenCalledOnce();
  });
  it('never presents a dialog created after navigation', async () => {
    let created: (value: typeof modal) => void = () => undefined;
    create.mockReturnValue(new Promise(resolve => {created = resolve;}));
    const managing = service.manage(ref, object, 'Query');
    await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
    events.next(new NavigationStart(1, '/other'));
    created(modal); await managing;
    expect(modal.present).not.toHaveBeenCalled(); expect(modal.remove).toHaveBeenCalledOnce();
  });
  it('closes the owned dialog on actor replacement and discards its result', async () => {
    const managing = service.manage(ref, object, 'Query');
    await vi.waitFor(() => expect(modal.present).toHaveBeenCalledOnce());
    actor.next({user: {uid: 'b'}});
    await expect(managing).resolves.toBeUndefined();
    expect(modal.dismiss).toHaveBeenCalledWith(undefined, 'scope-changed');
  });
  it('releases admission after a failed dialog creation', async () => {
    create.mockRejectedValueOnce(new Error('failed'));
    await expect(service.manage(ref, object, 'Query')).rejects.toThrow('failed');
    const managing = service.manage(ref, object, 'Query');
    await vi.waitFor(() => expect(modal.present).toHaveBeenCalledOnce());
    finish({}); await managing;
    expect(create).toHaveBeenCalledTimes(2);
  });
  it.each(['agent session', 'environment', 'caller scope'] as const)('closes and fences a dialog on %s replacement', async kind => {
    const caller = signal(true);
    const managing = service.manage(ref, object, 'Query', {scopeCurrent: caller});
    await vi.waitFor(() => expect(modal.present).toHaveBeenCalledOnce());
    const props = create.mock.calls[0][0].componentProps;
    if (kind === 'agent session') securityContext.set('session-b');
    if (kind === 'environment') environment.next({id: 'test'});
    if (kind === 'caller scope') caller.set(false);
    // Even before the reactive cleanup runs, a modal write checks this fence.
    expect(props.scopeCurrent()).toBe(false);
    TestBed.tick();
    await expect(managing).resolves.toBeUndefined();
    expect(modal.dismiss).toHaveBeenCalledWith(undefined, 'scope-changed');
  });
});
