import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ModalController } from '@ionic/angular';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';
import { SneatAuthStateService } from '@sneat/auth-core';
import { AgentContextService } from '@sneat/datatug-semantic';
import { ProjectService } from '../../services/project/project.service';
import { PublicOvdbConnectionDialogComponent } from './public-ovdb-connection-dialog.component';
import {
  PUBLIC_OVDB_CONNECTION_RECOVERY,
  PendingPublicOvdbConnection,
  PublicOvdbConnectionService,
  PublicOvdbConnectionResult,
  PublicOvdbConnectionState,
  PublicOvdbConnectionWrite,
} from '../../services/project/public-ovdb-connection.service';

const state: PublicOvdbConnectionState = {
  contract: 'public-ovdb-connection-state/1',
  scope: { storeId: 'local', projectId: 'project', authorityId: 'native' },
  scopeBinding: 'a'.repeat(64),
  revision: 'r1',
  environmentId: 'dev',
  databaseId: 'music',
  connectionId: 'music-public',
  canAdd: true,
};
const result = (
  request: PublicOvdbConnectionWrite,
): PublicOvdbConnectionResult => ({
  kind: 'create-public-ovdb-connection',
  operationId: request.operationId,
  payloadDigest: 'b'.repeat(64),
  afterStateDigest: 'c'.repeat(64),
  acceptedAt: '2026-10-29T00:00:00Z',
  replayUntil: '2026-11-05T00:00:00Z',
  environmentId: request.environmentId,
  databaseId: request.databaseId,
  connectionId: 'music-public',
  status: 'committed',
});
async function setup() {
  const account = new BehaviorSubject({
      status: 'authenticated',
      user: { uid: 'alice' },
    }),
    security = signal('agent-a');
  const current = signal(true);
  const pending = new Map<string, PendingPublicOvdbConnection>();
  const read = vi.fn(() => of(state));
  const create = vi.fn((_, request: PublicOvdbConnectionWrite) =>
    of(result(request)),
  );
  const status = vi.fn((_, request: PublicOvdbConnectionWrite) =>
    of(result(request)),
  );
  const write = vi.fn(
    async (key: string, value: PendingPublicOvdbConnection) => {
      pending.set(key, value);
    },
  );
  const remove = vi.fn(async (key: string) => {
    pending.delete(key);
  });
  const dismiss = vi.fn(async () => true);
  TestBed.configureTestingModule({
    providers: [
      {
        provide: ProjectService,
        useValue: {
          getSummary: () =>
            of({
              databases: ['music', 'other'].map((id) => ({
                id,
                connectionId: `${id}-public`,
                ovdb: { baseUrl: 'https://public.example', databaseId: id },
              })),
            }),
        },
      },
      {
        provide: PublicOvdbConnectionService,
        useValue: { read, create, status },
      },
      {
        provide: PUBLIC_OVDB_CONNECTION_RECOVERY,
        useValue: {
          read: async (key: string) => pending.get(key),
          write,
          remove,
        },
      },
      { provide: SneatAuthStateService, useValue: { authState: account } },
      {
        provide: AgentContextService,
        useValue: { contextFor: () => ({ securityContextId: security }) },
      },
      { provide: ModalController, useValue: { dismiss } },
    ],
  });
  const fixture = TestBed.createComponent(PublicOvdbConnectionDialogComponent);
  const component = fixture.componentInstance;
  component.projectRef = {
    storeId: 'http-localhost:8989',
    projectId: 'project',
  };
  component.environmentId = 'dev';
  component.scopeCurrent = current;
  await fixture.whenStable();
  return {
    fixture,
    component,
    pending,
    read,
    create,
    status,
    write,
    remove,
    dismiss,
    account,
    security,
    current,
  };
}

describe('exact-environment public database connection dialog', () => {
  it('persists the exact request before dispatch and dismisses only its committed matching receipt', async () => {
    const h = await setup();
    h.create.mockImplementation((_, request) => {
      expect(h.write).toHaveBeenCalledOnce();
      expect(h.pending.size).toBe(1);
      expect(request).toEqual({
        scope: state.scope,
        ifRevision: state.revision,
        operationId: expect.stringMatching(/^a{64}\.[a-f0-9-]{36}$/),
        environmentId: 'dev',
        databaseId: 'music',
      });
      return of(result(request));
    });
    expect(h.read).toHaveBeenCalledWith(
      h.component.projectRef,
      'dev',
      'music',
      'music-public',
    );
    await h.component.submit();
    expect(h.dismiss).toHaveBeenCalledWith(
      { refresh: true, connectionId: 'music-public' },
      'created',
    );
    expect(h.remove).toHaveBeenCalledOnce();
    expect(h.pending.size).toBe(0);
  });
  it('retains an unknown operation across dialog reload and checks the same ID even when canAdd is false', async () => {
    const h = await setup();
    h.create.mockReturnValueOnce(throwError(() => new Error('Response lost')));
    await h.component.submit();
    const original = h.create.mock.calls[0][1];
    expect(h.dismiss).not.toHaveBeenCalled();
    expect(h.pending.size).toBe(1);
    h.read.mockReturnValue(
      of({ ...state, canAdd: false, reason: 'Already exists' }),
    );
    await h.component.load();
    expect(h.component.pending()?.request.operationId).toBe(
      original.operationId,
    );
    await h.component.checkStatus();
    expect(h.status).toHaveBeenCalledWith(h.component.projectRef, original);
    expect(h.create).toHaveBeenCalledOnce();
    expect(h.dismiss).toHaveBeenCalledWith(
      { refresh: true, connectionId: 'music-public' },
      'created',
    );
  });
  it('retries the unchanged request and refuses a receipt for another connection', async () => {
    const h = await setup();
    h.create.mockImplementation((_, request) =>
      of({ ...result(request), connectionId: 'wrong' }),
    );
    await h.component.submit();
    await h.component.submit();
    expect(h.create.mock.calls[1][1]).toBe(h.create.mock.calls[0][1]);
    expect(h.remove).not.toHaveBeenCalled();
    expect(h.dismiss).not.toHaveBeenCalled();
  });
  it('does not dispatch when durable reservation fails', async () => {
    const h = await setup();
    h.write.mockRejectedValueOnce(new Error('Storage full'));
    await h.component.submit();
    expect(h.create).not.toHaveBeenCalled();
    expect(h.component.error()).toBe('Storage full');
  });
  it.each(['account', 'status', 'agent', 'parent'] as const)(
    'refuses submission synchronously after %s changes',
    async (kind) => {
      const h = await setup();
      if (kind === 'agent') h.security.set('agent-b');
      else if (kind === 'parent') h.current.set(false);
      else
        h.account.next({
          status: kind === 'status' ? 'pending' : 'authenticated',
          user: { uid: kind === 'account' ? 'bob' : 'alice' },
        });
      await h.component.submit();
      expect(h.create).not.toHaveBeenCalled();
      expect(h.write).not.toHaveBeenCalled();
    },
  );
  it('does not dismiss or discard recovery after the parent changes while the write is in flight', async () => {
    const h = await setup(),
      response = new Subject<PublicOvdbConnectionResult>();
    h.create.mockReturnValue(response);
    const submitted = h.component.submit();
    await vi.waitFor(() => expect(h.create).toHaveBeenCalledOnce());
    h.current.set(false);
    response.next(result(h.create.mock.calls[0][1]));
    response.complete();
    await submitted;
    expect(h.remove).not.toHaveBeenCalled();
    expect(h.dismiss).not.toHaveBeenCalledWith(expect.anything(), 'created');
  });
  it('keeps a foreign recovery record blocked even if another database is selected', async () => {
    const h = await setup();
    h.create.mockReturnValueOnce(throwError(() => new Error('Response lost')));
    await h.component.submit();
    const [key, value] = [...h.pending][0];
    h.pending.set(key, { ...value, identity: 'foreign-account' });
    h.read.mockReturnValue(of({ ...state, scopeBinding: 'd'.repeat(64) }));
    await h.component.load();
    await h.component.select('other');
    await h.component.submit();
    await h.component.checkStatus();
    expect(h.status).not.toHaveBeenCalled();
    expect(h.remove).not.toHaveBeenCalled();
    expect(h.component.ready()).toBe(false);
    expect(h.create).toHaveBeenCalledOnce();
  });
  it('recovers only by readonly status after a same-actor restart proves the exact retained provider binding', async () => {
    const h = await setup();
    h.create.mockReturnValueOnce(throwError(() => new Error('Response lost')));
    await h.component.submit();
    const original = h.create.mock.calls[0][1];
    h.fixture.destroy();
    h.security.set('agent-b');
    h.read.mockReturnValue(of({ ...state, canAdd: false }));
    const fixture = TestBed.createComponent(
        PublicOvdbConnectionDialogComponent,
      ),
      component = fixture.componentInstance;
    component.projectRef = h.component.projectRef;
    component.environmentId = 'dev';
    component.scopeCurrent = h.current;
    await fixture.whenStable();
    expect(component.ready()).toBe(true);
    expect(component.recoveryOnly()).toBe(true);
    await component.submit();
    expect(h.create).toHaveBeenCalledOnce();
    await component.checkStatus();
    expect(h.status).toHaveBeenCalledWith(component.projectRef, original);
    expect(h.write).toHaveBeenCalledOnce();
    expect(h.remove).toHaveBeenCalledOnce();
    expect(h.pending.size).toBe(0);
    expect(h.dismiss).toHaveBeenCalledWith(
      { refresh: true, connectionId: 'music-public' },
      'created',
    );
  });
  it.each(['actor', 'authority', 'project'] as const)(
    'blocks retained status after the fresh %s binding changes',
    async (kind) => {
      const h = await setup();
      h.create.mockReturnValueOnce(
        throwError(() => new Error('Response lost')),
      );
      await h.component.submit();
      h.fixture.destroy();
      h.security.set('agent-b');
      h.read.mockReturnValue(
        of({
          ...state,
          canAdd: false,
          ...(kind === 'actor'
            ? { scopeBinding: 'd'.repeat(64) }
            : {
                scope: {
                  ...state.scope,
                  [kind === 'authority' ? 'authorityId' : 'projectId']:
                    'replacement',
                },
              }),
        }),
      );
      const fixture = TestBed.createComponent(
          PublicOvdbConnectionDialogComponent,
        ),
        component = fixture.componentInstance;
      component.projectRef = h.component.projectRef;
      component.environmentId = 'dev';
      component.scopeCurrent = h.current;
      await fixture.whenStable();
      await component.checkStatus();
      await component.submit();
      expect(component.ready()).toBe(false);
      expect(h.status).not.toHaveBeenCalled();
      expect(h.create).toHaveBeenCalledOnce();
      expect(h.remove).not.toHaveBeenCalled();
      expect(h.pending.size).toBe(1);
    },
  );
  it('retains an unknown status after restart without reserving or replaying a write', async () => {
    const h = await setup();
    h.create.mockReturnValueOnce(throwError(() => new Error('Response lost')));
    await h.component.submit();
    h.fixture.destroy();
    h.security.set('agent-b');
    h.status.mockReturnValueOnce(
      throwError(() => new Error('Operation not found')),
    );
    const fixture = TestBed.createComponent(
        PublicOvdbConnectionDialogComponent,
      ),
      component = fixture.componentInstance;
    component.projectRef = h.component.projectRef;
    component.environmentId = 'dev';
    component.scopeCurrent = h.current;
    await fixture.whenStable();
    await component.checkStatus();
    expect(component.error()).toBe('Operation not found');
    expect(h.pending.size).toBe(1);
    expect(h.remove).not.toHaveBeenCalled();
    expect(h.write).toHaveBeenCalledOnce();
    expect(h.create).toHaveBeenCalledOnce();
  });
  it('ignores an old A response after selection changes A → B → A', async () => {
    const h = await setup();
    const responses: Subject<PublicOvdbConnectionState>[] = [];
    h.read.mockImplementation(() => {
      const response = new Subject<PublicOvdbConnectionState>();
      responses.push(response);
      return response;
    });
    const first = h.component.select('music'),
      second = h.component.select('other'),
      third = h.component.select('music');
    responses[2].next({ ...state, revision: 'new' });
    responses[2].complete();
    await third;
    responses[0].next({ ...state, revision: 'old' });
    responses[0].complete();
    await first;
    responses[1].next({ ...state, databaseId: 'other' });
    responses[1].complete();
    await second;
    expect(h.component.state()?.revision).toBe('new');
  });
});
