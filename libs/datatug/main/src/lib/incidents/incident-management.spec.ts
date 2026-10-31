import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { SneatAuthStateService } from '@sneat/auth-core';
import { AgentContextService } from '@sneat/datatug-semantic';
import { BehaviorSubject } from 'rxjs';
import { IProjectRef } from '../core/project-context';
import { ProjectLifecycleService } from '../project/lifecycle/project-lifecycle.service';
import {
  agentIncidentManagementUnavailable,
  hostedIncidentManagementUnavailable,
  incidentManagementRef,
  projectIncidentManagementRef,
  useIncidentManagement,
} from './incident-management';

const item = {
  ref: { storeId: 'owned-store', incidentId: 'INC-1' },
  title: 'Saved Incident',
  workItemId: 'canonical-work',
};
const nativeUrl =
  '/store/url-agent:8989/project/billing/incidents/owned-store/INC-1?agent=url-agent:8989&storeId=owned-store&project=billing&environment=prod';
const nativeContext = {
  agentStoreId: 'url-agent:8989',
  scope: {
    storeId: 'owned-store',
    project: 'billing',
    environment: 'prod',
    securityContextId: 'session-a',
  },
};

describe('unavailable Incident management authority', () => {
  const manage = vi.fn();
  const project = signal<IProjectRef>({
    storeId: 'url-agent:8989',
    projectId: 'billing',
  });
  const selection = signal('loaded-route');
  const available = signal(true);
  const environment = signal('prod');
  const security = signal('session-a');
  let auth: BehaviorSubject<{ status: string; user: { uid: string } }>;
  let router: { url: string };
  let helper: ReturnType<typeof useIncidentManagement>;
  let finish: () => void;
  beforeEach(() => {
    project.set({ storeId: 'url-agent:8989', projectId: 'billing' });
    selection.set('loaded-route');
    available.set(true);
    environment.set('prod');
    security.set('session-a');
    auth = new BehaviorSubject({
      status: 'authenticated',
      user: { uid: 'actor-a' },
    });
    router = { url: nativeUrl };
    manage.mockReset().mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    TestBed.configureTestingModule({
      providers: [
        { provide: Router, useValue: router },
        { provide: ProjectLifecycleService, useValue: { manage } },
        { provide: SneatAuthStateService, useValue: { authState: auth } },
        {
          provide: AgentContextService,
          useValue: { contextFor: () => ({ securityContextId: security }) },
        },
      ],
    });
    helper = TestBed.runInInjectionContext(() =>
      useIncidentManagement(
        project,
        () => [selection(), environment()],
        available,
        environment,
        agentIncidentManagementUnavailable,
      ),
    );
    helper.acceptLoad(helper.identity(), [item]);
  });
  afterEach(() => TestBed.resetTestingModule());
  it('uses the canonical Work target only for an owning hosted projection and invalidates a changed owner', async () => {
    helper = TestBed.runInInjectionContext(() => useIncidentManagement(
      project, () => [selection(), environment()], available, environment, undefined, true,
    ));
    helper.acceptLoad(helper.identity(), [item]);
    const pending = helper.manage(item);
    expect(manage).toHaveBeenCalledWith(project(), { kind: 'work', id: item.workItemId }, item.title,
      expect.objectContaining({ unavailableReason: undefined }));
    const current = manage.mock.calls[0][3].scopeCurrent;
    expect(current()).toBe(true);
    helper.acceptLoad(helper.identity(), [{ ...item, workItemId: 'new-work-owner' }]);
    expect(current()).toBe(false);
    finish();
    await pending;
  });
  it('uses the returned globally qualified Incident identity and preserves Work ownership', async () => {
    const pending = helper.manage(item);
    expect(manage).toHaveBeenCalledWith(
      project(),
      { kind: 'incident', id: 'owned-store/INC-1' },
      item.title,
      expect.objectContaining({
        environment: 'prod',
        unavailableReason: agentIncidentManagementUnavailable,
        scopeCurrent: expect.any(Function),
      }),
    );
    expect(manage.mock.calls[0][1].id).not.toBe(item.workItemId);
    expect(manage.mock.calls[0][3].scopeCurrent()).toBe(true);
    await helper.manage(item);
    expect(manage).toHaveBeenCalledOnce();
    finish();
    await pending;
    expect(helper.managing()).toBe(false);
  });
  it.each([
    'project',
    'space',
    'branch',
    'API',
    'account',
    'status',
    'environment',
    'route',
    'selection',
    'session',
    'busy',
  ] as const)(
    'fences an open handoff synchronously on %s drift',
    async (change) => {
      const pending = helper.manage(item);
      const current = manage.mock.calls[0][3].scopeCurrent;
      if (change === 'project')
        project.set({ ...project(), projectId: 'other' });
      if (change === 'space') project.set({ ...project(), spaceID: 'other' });
      if (change === 'branch') project.set({ ...project(), branch: 'other' });
      if (change === 'API') project.set({ ...project(), projectApi: 'local' });
      if (change === 'account')
        auth.next({ status: 'authenticated', user: { uid: 'actor-b' } });
      if (change === 'status')
        auth.next({ status: 'authenticating', user: { uid: 'actor-a' } });
      if (change === 'environment') environment.set('staging');
      if (change === 'route') router.url = nativeUrl + '&at=earlier';
      if (change === 'selection') selection.set('replacement-record');
      if (change === 'session') security.set('session-b');
      if (change === 'busy') available.set(false);
      expect(current()).toBe(false);
      finish();
      await pending;
      expect(current()).toBe(false);
      expect(manage).toHaveBeenCalledOnce();
    },
  );
  it('rejects late loads, unreturned rows, invalid refs and missing project context', async () => {
    const old = helper.identity();
    selection.set('changed-before-response');
    helper.acceptLoad(old, [item]);
    await helper.manage(item);
    expect(manage).not.toHaveBeenCalled();
    helper.acceptLoad(helper.identity(), [item]);
    await helper.manage({ ...item });
    expect(manage).not.toHaveBeenCalled();
    expect(
      incidentManagementRef({
        ...item,
        ref: { storeId: 'owned/store', incidentId: 'INC-1' },
      }),
    ).toBeUndefined();
    expect(
      projectIncidentManagementRef(
        '/incidents/owned-store/INC-1',
        nativeContext,
      ),
    ).toBeUndefined();
  });
  it('accepts only URL-qualified agent scope matching the actual loaded context', () => {
    expect(projectIncidentManagementRef(nativeUrl, nativeContext)).toEqual({
      storeId: 'url-agent:8989',
      projectId: 'billing',
    });
    for (const changed of [
      { ...nativeContext, agentStoreId: 'other-agent' },
      {
        ...nativeContext,
        scope: { ...nativeContext.scope, storeId: 'other-store' },
      },
      {
        ...nativeContext,
        scope: { ...nativeContext.scope, project: 'other-project' },
      },
      {
        ...nativeContext,
        scope: { ...nativeContext.scope, environment: 'staging' },
      },
      {
        ...nativeContext,
        scope: { ...nativeContext.scope, securityContextId: '' },
      },
    ])
      expect(projectIncidentManagementRef(nativeUrl, changed)).toBeUndefined();
    expect(
      projectIncidentManagementRef('/incidents', nativeContext),
    ).toBeUndefined();
  });
  it('invalidates a dialog when a conversation replaces the exact saved record', async () => {
    const pending = helper.manage(item);
    const current = manage.mock.calls[0][3].scopeCurrent;
    const replacement = { ...item, title: 'Updated conversation' };
    helper.replace(item, replacement);
    expect(current()).toBe(false);
    finish();
    await pending;
    expect(helper.canManage(replacement)).toBe(true);
  });
  it('rejects in-place target replacement and suppresses a stale dialog failure after await', async () => {
    const record = { ...item, ref: { ...item.ref } };
    helper.acceptLoad(helper.identity(), [record]);
    record.ref.incidentId = 'INC-2';
    await helper.manage(record);
    expect(manage).not.toHaveBeenCalled();
    let reject: (error: Error) => void = () => undefined;
    manage.mockImplementationOnce(
      () =>
        new Promise((_, failed) => {
          reject = failed;
        }),
    );
    helper.acceptLoad(helper.identity(), [item]);
    const pending = helper.manage(item);
    selection.set('next-record');
    reject(new Error('late modal failure'));
    await expect(pending).resolves.toBeUndefined();
  });
  it('never accepts a destroyed screen or fabricates hosted lifecycle capability', async () => {
    expect(hostedIncidentManagementUnavailable).toContain(
      'owning Incident store',
    );
    TestBed.resetTestingModule();
    expect(helper.canManage(item)).toBe(false);
    await helper.manage(item);
    expect(manage).not.toHaveBeenCalled();
  });
});
