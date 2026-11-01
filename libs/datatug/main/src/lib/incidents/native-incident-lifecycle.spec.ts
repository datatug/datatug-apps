import { of, Subject, throwError } from 'rxjs';
import { nativeIncidentLifecycleVerified } from './native-incident-lifecycle';
import { IProjectRef } from '../core/project-context';
import { ProjectLifecycleCatalog } from '../project/lifecycle/project-lifecycle-contract';

const project = {storeId: 'http-localhost:18989', projectId: 'billing'};
const context = {agentStoreId: project.storeId, scope: {
  storeId: 'incident-store', project: 'billing', environment: 'prod', securityContextId: 'session-a',
}};
const item = {ref: {storeId: 'incident-store', incidentId: 'INC-1'}};
const info = {version: '0.133.0', principal: {id: 'admin', roles: ['admin'], groups: []},
  securityContextId: 'session-a', projects: [{id: 'billing'}],
  capabilities: {protectedQueries: true, opaqueReadOnly: true}};
const catalog = (archived: boolean, present = !archived): ProjectLifecycleCatalog => ({
  revision: 'r1', complete: false, archiveSupported: true,
  items: present ? [{ref: {kind: 'incident', id: 'incident-store/INC-1'}, archived}] : [],
});

describe('native Incident provider membership attestation', () => {
  const setup = () => ({
    agentInfo: vi.fn(() => of(info)),
    lifecycleCatalog: vi.fn((_ref: IProjectRef, archived: boolean) => of(catalog(archived))),
  });
  it('checks both exact discovery states between fresh actual principal reads, without authorizing a write', async () => {
    const api = setup();
    expect(await nativeIncidentLifecycleVerified(api, project, context, item, 'prod', () => true)).toBe(true);
    expect(api.agentInfo).toHaveBeenCalledTimes(2);
    expect(api.agentInfo.mock.calls).toEqual([[project], [project]]);
    expect(api.lifecycleCatalog.mock.calls).toEqual([
      [project, false, {environment: 'prod'}], [project, true, {environment: 'prod'}],
    ]);
    expect(api).not.toHaveProperty('lifecycleReview');
    expect(api).not.toHaveProperty('lifecycleChange');
  });
  it('verifies an archived target for Restore without requiring complete Delete inventory', async () => {
    const api = setup();
    api.lifecycleCatalog.mockImplementation((_ref, archived) => of(catalog(archived, archived)));
    expect(await nativeIncidentLifecycleVerified(api, project, context, item, 'prod', () => true)).toBe(true);
  });
  it.each([
    {kind: 'incident', id: 'other-store/INC-1'},
    {kind: 'incident', id: 'incident-store/INC-2'},
    {kind: 'work', id: 'incident-store/INC-1'},
  ])('does not turn a mismatched catalog row into ownership: %j', async ref => {
    const api = setup();
    api.lifecycleCatalog.mockImplementation((_ref, archived) => of({
      ...catalog(archived), items: archived ? [] : [{ref, archived: false}],
    }));
    expect(await nativeIncidentLifecycleVerified(api, project, context, item, 'prod', () => true)).toBe(false);
  });
  it('refuses an absent target without inventing ownership from a successful read', async () => {
    const api = setup();
    api.lifecycleCatalog.mockImplementation((_ref, archived) => of(catalog(archived, false)));
    expect(await nativeIncidentLifecycleVerified(api, project, context, item, 'prod', () => true)).toBe(false);
  });
  it.each([401, 403])('keeps the catalog refusal %s readonly', async status => {
    const api = setup();
    api.lifecycleCatalog.mockReturnValue(throwError(() => ({status})));
    expect(await nativeIncidentLifecycleVerified(api, project, context, item, 'prod', () => true)).toBe(false);
  });
  it.each([404, 409, 500])('surfaces provider failure %s for retry rather than accepting an empty catalog', async status => {
    const api = setup();
    const failure = {status};
    api.lifecycleCatalog.mockReturnValue(throwError(() => failure));
    await expect(nativeIncidentLifecycleVerified(api, project, context, item, 'prod', () => true)).rejects.toBe(failure);
  });
  it.each(['null', '{}', '{"revision":"r1","complete":false,"items":null}'])(
    'rejects malformed catalog wire content %s before opening review', async wire => {
      const api = setup();
      api.lifecycleCatalog.mockReturnValue(of(JSON.parse(wire)));
      await expect(nativeIncidentLifecycleVerified(api, project, context, item, 'prod', () => true)).rejects.toThrow('permissions');
    },
  );
  it.each(['revision', 'historical', 'restricted', 'duplicate', 'wrong-state'])(
    'rejects incoherent or unsafe membership: %s', async invalid => {
      const api = setup();
      api.lifecycleCatalog.mockImplementation((_ref, archived) => {
        if (invalid === 'revision') return of({...catalog(archived), revision: archived ? 'r2' : 'r1'});
        if (invalid === 'duplicate') return of(catalog(archived, true));
        return of({...catalog(archived), items: archived ? [] : [{
          ref: {kind: 'incident', id: 'incident-store/INC-1'}, archived: invalid === 'wrong-state',
          historical: invalid === 'historical', restricted: invalid === 'restricted',
        }]});
      });
      await expect(nativeIncidentLifecycleVerified(api, project, context, item, 'prod', () => true)).rejects.toThrow('permissions');
    },
  );
  it.each(['agent', 'project', 'environment', 'store', 'session', 'work', 'invalid-ref'])(
    'does not probe when the loaded context cannot select this candidate: %s', async invalid => {
      const api = setup(), selected = structuredClone(context), candidate: typeof item & {workItemId?: string} = structuredClone(item);
      if (invalid === 'agent') selected.agentStoreId = 'http-other:18989';
      if (invalid === 'project') selected.scope.project = 'other';
      if (invalid === 'environment') selected.scope.environment = 'dev';
      if (invalid === 'store') selected.scope.storeId = 'other-store';
      if (invalid === 'session') selected.scope.securityContextId = '';
      if (invalid === 'work') candidate.workItemId = 'unattested-work';
      if (invalid === 'invalid-ref') candidate.ref.incidentId = '../INC-1';
      expect(await nativeIncidentLifecycleVerified(api, project, selected, candidate, 'prod', () => true)).toBe(false);
      expect(api.agentInfo).not.toHaveBeenCalled();
      expect(api.lifecycleCatalog).not.toHaveBeenCalled();
    },
  );
  it.each(['session', 'principal', 'served-project'])(
    'discards membership when the actual serving identity changes: %s', async changed => {
      const api = setup();
      api.agentInfo.mockReturnValueOnce(of(info)).mockReturnValueOnce(of({
        ...info,
        securityContextId: changed === 'session' ? 'session-b' : info.securityContextId,
        principal: changed === 'principal' ? {...info.principal, id: 'other'} : info.principal,
        projects: changed === 'served-project' ? [{id: 'other'}] : info.projects,
      }));
      await expect(nativeIncidentLifecycleVerified(api, project, context, item, 'prod', () => true)).rejects.toThrow('agent session changed');
    },
  );
  it('rejects stale initial session before reading private management catalogs', async () => {
    const api = setup();
    api.agentInfo.mockReturnValue(of({...info, securityContextId: 'other'}));
    await expect(nativeIncidentLifecycleVerified(api, project, context, item, 'prod', () => true)).rejects.toThrow('agent session changed');
    expect(api.lifecycleCatalog).not.toHaveBeenCalled();
  });
  it('discards a late proof after account, route or selected record invalidation', async () => {
    const api = setup(), active = new Subject<ProjectLifecycleCatalog>(), archived = new Subject<ProjectLifecycleCatalog>();
    api.lifecycleCatalog.mockImplementation((_ref, isArchived) => isArchived ? archived : active);
    let current = true;
    const pending = nativeIncidentLifecycleVerified(api, project, context, item, 'prod', () => current);
    await Promise.resolve();
    expect(api.lifecycleCatalog).toHaveBeenCalledTimes(2);
    current = false;
    active.next(catalog(false)); archived.next(catalog(true));
    expect(await pending).toBe(false);
    expect(api.agentInfo).toHaveBeenCalledTimes(1);
  });
});
