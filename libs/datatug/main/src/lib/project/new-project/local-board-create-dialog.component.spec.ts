import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NavigationStart, Router } from '@angular/router';
import { ModalController } from '@ionic/angular';
import { BehaviorSubject, Observable, of, Subject, throwError } from 'rxjs';
import { SneatAuthStateService } from '@sneat/auth-core';
import { AgentContextService } from '@sneat/datatug-semantic';
import { LocalBoardCreateDialogComponent } from './local-board-create-dialog.component';
import { DatatugBoardService } from '../../board/core/datatug-board.service';
import { ProjectQueryApiService } from '../../services/project/project-query-api.service';
import { ProjectContextService } from '../../services/project/project-context.service';
import { IProjectRef } from '../../core/project-context';
import { IProjBoard } from '../../models/definition/project';

const ref = { storeId: 'localhost:8989', projectId: 'mine' };
describe('local board creation flow', () => {
  async function setup(
    initial: Observable<unknown> = of({ guardedBoardCreate: true }),
    render = false,
    selectedRef: IProjectRef = ref,
  ) {
    const capabilities = vi.fn((_ref: IProjectRef) => {
      void _ref;
      return initial;
    });
    const createNewBoard = vi.fn(() => of<IProjBoard>({ id: 'new-board' }));
    const dismiss = vi.fn(async () => true),
      navigateByUrl = vi.fn(async () => true);
    const events = new Subject<NavigationStart>();
    const router = {
      url: '/store/localhost:8989/project/mine',
      events,
      navigateByUrl,
    };
    const account = new BehaviorSubject({
      status: 'anonymous',
      user: { uid: '' },
    });
    const security = signal('agent-a'),
      info = signal({
        principal: 'anonymous',
        capabilities: { allowWrites: true },
      });
    const contextFor = vi.fn(() => ({ securityContextId: security, info }));
    TestBed.configureTestingModule({
      imports: [LocalBoardCreateDialogComponent],
      providers: [
        { provide: ProjectQueryApiService, useValue: { capabilities } },
        { provide: DatatugBoardService, useValue: { createNewBoard } },
        { provide: ModalController, useValue: { dismiss } },
        { provide: Router, useValue: router },
        ProjectContextService,
        { provide: SneatAuthStateService, useValue: { authState: account } },
        { provide: AgentContextService, useValue: { contextFor } },
      ],
    });
    if (!render)
      TestBed.overrideComponent(LocalBoardCreateDialogComponent, {
        set: { template: '', imports: [] },
      });
    const context = TestBed.inject(ProjectContextService);
    context.setCurrent(selectedRef);
    const fixture = TestBed.createComponent(LocalBoardCreateDialogComponent),
      c = fixture.componentInstance;
    c.projectRef = selectedRef;
    c.modalId = 'owned-board-dialog';
    c.name = 'My board';
    c.pendingChanged = vi.fn();
    fixture.detectChanges();
    await fixture.whenStable();
    function willDismiss(id = c.modalId) {
      const modal = document.createElement('ion-modal');
      modal.id = id;
      document.body.appendChild(modal);
      modal.dispatchEvent(new Event('ionModalWillDismiss', { bubbles: true }));
      modal.remove();
    }
    return {
      c,
      fixture,
      capabilities,
      createNewBoard,
      dismiss,
      navigateByUrl,
      events,
      router,
      context,
      account,
      security,
      info,
      contextFor,
      willDismiss,
    };
  }
  it('allows anonymous local creation and opens its returned detail after its own dismissal and teardown', async () => {
    const h = await setup();
    h.dismiss.mockImplementation(async () => {
      h.willDismiss();
      h.fixture.destroy();
      return true;
    });
    await h.c.create();
    expect(h.createNewBoard).toHaveBeenCalledWith({
      projectRef: ref,
      name: 'My board',
    });
    expect(h.dismiss).toHaveBeenCalledWith(
      { id: 'new-board' },
      'created',
      'owned-board-dialog',
    );
    expect(h.navigateByUrl).toHaveBeenCalledWith(
      expect.stringContaining('/board/new-board'),
      { replaceUrl: true },
    );
    expect(h.contextFor).toHaveBeenCalledWith('//localhost:8989/datatug');
  });
  it('retains an honest unknown outcome and never replays a POST after a lost response', async () => {
    const h = await setup();
    h.createNewBoard.mockReturnValue(
      throwError(() => new Error('Response lost after commit')),
    );
    await h.c.create();
    expect(h.c.name).toBe('My board');
    expect(h.c.error()).toContain('outcome is unknown');
    expect(h.c.error()).not.toContain('try again');
    expect(h.c.busy()).toBe(false);
    await h.c.create();
    expect(h.createNewBoard).toHaveBeenCalledOnce();
    expect(h.dismiss).not.toHaveBeenCalled();
    expect(h.navigateByUrl).not.toHaveBeenCalled();
    await h.c.cancel();
    expect(h.dismiss).toHaveBeenCalledWith(
      undefined,
      'cancel',
      'owned-board-dialog',
    );
  });
  it.each([
    'dismiss',
    'destroy',
    'route',
    'project',
    'store',
    'branch',
    'account',
    'status',
    'session',
    'authority',
  ] as const)(
    'discards a delayed response after %s invalidation',
    async (kind) => {
      const h = await setup(),
        response = new Subject<IProjBoard>();
      h.createNewBoard.mockReturnValue(response);
      const pending = h.c.create();
      await vi.waitFor(() => expect(h.createNewBoard).toHaveBeenCalledOnce());
      if (kind === 'dismiss') h.willDismiss();
      if (kind === 'destroy') h.fixture.destroy();
      if (kind === 'route') {
        h.events.next(new NavigationStart(2, `${h.router.url}/queries`));
        h.events.next(new NavigationStart(3, h.router.url));
      }
      if (kind === 'project') {
        h.context.setCurrent({ ...ref, projectId: 'other' });
        h.context.setCurrent(ref);
      }
      if (kind === 'store')
        h.context.setCurrent({ ...ref, storeId: 'localhost:8990' });
      if (kind === 'branch') h.c.projectRef = { ...ref, branch: 'other' };
      if (kind === 'account')
        h.account.next({ status: 'authenticated', user: { uid: 'bob' } });
      if (kind === 'status')
        h.account.next({ status: 'pending', user: { uid: '' } });
      if (kind === 'session') h.security.set('agent-b');
      if (kind === 'authority')
        h.info.set({
          principal: 'anonymous',
          capabilities: { allowWrites: false },
        });
      response.next({ id: 'created-in-original' });
      response.complete();
      await pending;
      expect(h.dismiss).not.toHaveBeenCalled();
      expect(h.navigateByUrl).not.toHaveBeenCalled();
      expect(h.c.error()).toBe(''); // Neither stale success nor a stale finally/error mutates this view.
      expect(h.createNewBoard).toHaveBeenCalledOnce();
    },
  );
  it('does not let another modal dismissal invalidate this dialog and never dismisses that overlay', async () => {
    const h = await setup(),
      response = new Subject<IProjBoard>();
    h.createNewBoard.mockReturnValue(response);
    const pending = h.c.create();
    await vi.waitFor(() => expect(h.createNewBoard).toHaveBeenCalledOnce());
    h.willDismiss('another-modal');
    response.next({ id: 'new-board' });
    response.complete();
    await pending;
    expect(h.dismiss).toHaveBeenCalledWith(
      { id: 'new-board' },
      'created',
      h.c.modalId,
    );
    expect(h.navigateByUrl).toHaveBeenCalledOnce();
  });
  it('suppresses stale errors and finally effects after external dismissal', async () => {
    const h = await setup(),
      response = new Subject<IProjBoard>();
    h.createNewBoard.mockReturnValue(response);
    const pending = h.c.create();
    await vi.waitFor(() => expect(h.createNewBoard).toHaveBeenCalledOnce());
    h.willDismiss();
    response.error(new Error('late failure'));
    await pending;
    expect(h.c.error()).toBe('');
    expect(h.c.busy()).toBe(true);
    expect(h.dismiss).not.toHaveBeenCalled();
    expect(h.navigateByUrl).not.toHaveBeenCalled();
  });
  it('refuses creation synchronously after an account change without a change detection turn', async () => {
    const h = await setup();
    h.account.next({ status: 'authenticated', user: { uid: 'bob' } });
    await h.c.create();
    expect(h.createNewBoard).not.toHaveBeenCalled();
  });
  it('rechecks route and account while its owned dismissal is awaiting completion', async () => {
    const h = await setup();
    h.dismiss.mockImplementation(async () => {
      h.events.next(new NavigationStart(2, `${h.router.url}/queries`));
      return true;
    });
    await h.c.create();
    expect(h.navigateByUrl).not.toHaveBeenCalled();
  });
  it.each(['route', 'account', 'status', 'project'] as const)(
    'keeps the operation fence live after own teardown until dismissal settles (%s)',
    async (change) => {
      const h = await setup();
      let settle!: (value: boolean) => void;
      h.dismiss.mockImplementation(() => {
        h.willDismiss();
        h.fixture.destroy();
        return new Promise((resolve) => {
          settle = resolve;
        });
      });
      const pending = h.c.create();
      await vi.waitFor(() => expect(h.dismiss).toHaveBeenCalledOnce());
      if (change === 'route') {
        h.events.next(new NavigationStart(2, `${h.router.url}/queries`));
        h.events.next(new NavigationStart(3, h.router.url));
      }
      if (change === 'account')
        h.account.next({ status: 'authenticated', user: { uid: 'bob' } });
      if (change === 'status')
        h.account.next({ status: 'pending', user: { uid: '' } });
      if (change === 'project') {
        h.context.setCurrent({ ...ref, projectId: 'other' });
        h.context.setCurrent(ref);
      }
      settle(true);
      await pending;
      expect(h.navigateByUrl).not.toHaveBeenCalled();
      expect(h.createNewBoard).toHaveBeenCalledOnce();
      expect(h.events.observed).toBe(false);
      expect(h.account.observed).toBe(false);
    },
  );
  it.each(['dismiss', 'navigate'] as const)(
    'reports a confirmed create when %s refuses completion without replaying',
    async (boundary) => {
      const h = await setup();
      if (boundary === 'dismiss') h.dismiss.mockResolvedValue(false);
      else h.navigateByUrl.mockResolvedValue(false);
      await h.c.create();
      expect(h.c.error()).toContain('board was created');
      await h.c.create();
      expect(h.createNewBoard).toHaveBeenCalledOnce();
    },
  );

  it.each([undefined, false, 'true', 1, null, {}, []])(
    'refuses old, disabled or malformed board admission %j without a create POST',
    async (guardedBoardCreate) => {
      const h = await setup(of({ guardedBoardCreate }), true);
      expect(h.c.capabilityReady()).toBe(false);
      await h.c.create();
      expect(h.createNewBoard).not.toHaveBeenCalled();
      await h.fixture.whenStable();
      expect(h.fixture.nativeElement.textContent).toContain(
        'Update and restart the DataTug CLI',
      );
      expect(h.fixture.nativeElement.textContent).not.toContain(
        'guardedBoardCreate',
      );
      const create = Array.from(
        h.fixture.nativeElement.querySelectorAll(
          'ion-button',
        ) as NodeListOf<HTMLElement>,
      ).find((button) =>
        button.textContent?.includes('Create board'),
      ) as HTMLButtonElement;
      expect(create).toBeTruthy();
      expect(create.disabled).toBe(true);
    },
  );
  it('keeps a failed discovery closed and explains how to check the agent', async () => {
    const h = await setup(throwError(() => new Error('offline')));
    expect(h.c.capabilityReady()).toBe(false);
    expect(h.c.capabilityMessage()).toContain('agent connection');
    await h.c.create();
    expect(h.createNewBoard).not.toHaveBeenCalled();
  });
  it.each([
    'project',
    'store',
    'branch',
    'account',
    'security',
    'authority',
    'route',
    'dismiss',
  ] as const)(
    'never admits a delayed discovery after %s changes',
    async (change) => {
      const capability = new Subject<unknown>(),
        h = await setup(capability);
      if (change === 'project') {
        h.context.setCurrent({ ...ref, projectId: 'other' });
        h.context.setCurrent(ref);
      }
      if (change === 'store')
        h.context.setCurrent({ ...ref, storeId: 'localhost:8990' });
      if (change === 'branch') h.c.projectRef = { ...ref, branch: 'other' };
      if (change === 'account') {
        h.account.next({ status: 'authenticated', user: { uid: 'bob' } });
        h.account.next({ status: 'anonymous', user: { uid: '' } });
      }
      if (change === 'security') h.security.set('agent-b');
      if (change === 'authority')
        h.info.set({
          principal: 'anonymous',
          capabilities: { allowWrites: false },
        });
      if (change === 'route')
        h.events.next(new NavigationStart(2, '/another-page'));
      if (change === 'dismiss') h.willDismiss();
      capability.next({ guardedBoardCreate: true });
      capability.complete();
      await h.fixture.whenStable();
      expect(h.c.capabilityReady()).toBe(false);
      await h.c.create();
      expect(h.createNewBoard).not.toHaveBeenCalled();
    },
  );
  it.each([
    'project',
    'store',
    'branch',
    'account',
    'security',
    'authority',
    'route',
    'dismiss',
  ] as const)(
    'never posts after %s changes during fresh submit admission',
    async (change) => {
      const h = await setup(),
        capability = new Subject<unknown>();
      h.capabilities.mockReturnValue(capability);
      const pending = h.c.create();
      expect(h.capabilities).toHaveBeenCalledTimes(2);
      if (change === 'project') {
        h.context.setCurrent({ ...ref, projectId: 'other' });
        h.context.setCurrent(ref);
      }
      if (change === 'store')
        h.context.setCurrent({ ...ref, storeId: 'localhost:8990' });
      if (change === 'branch') h.c.projectRef = { ...ref, branch: 'other' };
      if (change === 'account') {
        h.account.next({ status: 'authenticated', user: { uid: 'bob' } });
        h.account.next({ status: 'anonymous', user: { uid: '' } });
      }
      if (change === 'security') h.security.set('agent-b');
      if (change === 'authority')
        h.info.set({
          principal: 'anonymous',
          capabilities: { allowWrites: false },
        });
      if (change === 'route')
        h.events.next(new NavigationStart(2, '/another-page'));
      if (change === 'dismiss') h.willDismiss();
      capability.next({ guardedBoardCreate: true });
      capability.complete();
      await pending;
      expect(h.createNewBoard).not.toHaveBeenCalled();
      expect(h.dismiss).not.toHaveBeenCalled();
      expect(h.navigateByUrl).not.toHaveBeenCalled();
    },
  );
  it.each([
    of({}),
    of({ guardedBoardCreate: false }),
    of({ guardedBoardCreate: 'true' }),
    throwError(() => new Error('offline')),
  ])(
    'requires fresh literal true at submit even after an admitted display',
    async (response) => {
      const h = await setup();
      h.capabilities.mockReturnValue(response);
      await h.c.create();
      expect(h.createNewBoard).not.toHaveBeenCalled();
      expect(h.c.capabilityReady()).toBe(false);
      expect(h.c.submitted()).toBe(false);
    },
  );

  it.each([undefined, 'local'] as const)(
    'rechecks admission for the same checked-out branch before forwarding its exact reference (%s)',
    async (projectApi) => {
      const selected = {
          ...ref,
          branch: 'work',
          ...(projectApi ? { projectApi } : {}),
        },
        h = await setup(of({ guardedBoardCreate: true }), false, selected);
      await h.c.create();
      expect(h.capabilities.mock.calls).toEqual([[selected], [selected]]);
      expect(h.createNewBoard).toHaveBeenCalledWith({
        projectRef: selected,
        name: 'My board',
      });
    },
  );
  it.each([
    { ...ref, projectApi: 'local' as const },
    { storeId: 'github.com', projectId: 'repo@owner' },
    { storeId: 'firestore', projectId: 'mine', spaceID: 'space' },
  ])(
    'refuses an unsupported dialog connection before native discovery',
    async (selected) => {
      const h = await setup(of({ guardedBoardCreate: true }), false, selected);
      expect(h.capabilities).not.toHaveBeenCalled();
      expect(h.c.capabilityReady()).toBe(false);
      await h.c.create();
      expect(h.createNewBoard).not.toHaveBeenCalled();
    },
  );

  it('keeps concurrent submits behind one fresh capability read before sending one create', async () => {
    const h = await setup(),
      capability = new Subject<unknown>();
    h.capabilities.mockReturnValue(capability);
    const first = h.c.create();
    await h.c.create();
    expect(h.capabilities).toHaveBeenCalledTimes(2);
    expect(h.createNewBoard).not.toHaveBeenCalled();
    capability.next({ guardedBoardCreate: true });
    capability.complete();
    await first;
    expect(h.createNewBoard).toHaveBeenCalledOnce();
  });
});
