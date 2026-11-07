import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { BehaviorSubject, Subject, of } from 'rxjs';
import { RandomIdService } from '@sneat/random';
import { ProjectDatabaseComponent } from './project-database.component';
import { ProjectService } from '../../services/project/project.service';
import { DatatugNavContextService } from '../../services/nav/datatug-nav-context.service';
import { DatatugNavService } from '../../services/nav/datatug-nav.service';
import { QueryEditorStateService } from '../../queries/query-editor-state-service';
import type { IProjectSummary } from '../../models/definition/project';
import { ProjectLifecycleService } from '../../project/lifecycle/project-lifecycle.service';
import { SneatAuthStateService } from '@sneat/auth-core';
import { IProjectContext } from '../../nav/nav-models';

async function setup(getSummary: ReturnType<typeof vi.fn>) {
  const params = new BehaviorSubject(convertToParamMap({ databaseId: 'one' }));
  const project = new BehaviorSubject<IProjectContext>({ref: {storeId: 'github.com', projectId: 'repo@owner@folder'}});
  const account = new BehaviorSubject({status: 'authenticated', user: {uid: 'alice'}});
  const manage = vi.fn<ProjectLifecycleService['manage']>().mockResolvedValue(undefined);
  const goProject = vi.fn();
  const query = new BehaviorSubject(convertToParamMap({env:'qa'}));
  TestBed.configureTestingModule({ providers: [
    { provide: ActivatedRoute, useValue: { paramMap: params, queryParamMap: query, snapshot: { paramMap: params.value, queryParamMap: query.value } } },
    { provide: DatatugNavContextService, useValue: { currentProject: project } },
    { provide: SneatAuthStateService, useValue: {authState: account} },
    { provide: ProjectLifecycleService, useValue: {manage} },
    { provide: ProjectService, useValue: { getSummary } },
    { provide: QueryEditorStateService, useValue: {} },
    { provide: DatatugNavService, useValue: {goProject} },
    { provide: RandomIdService, useValue: {} },
  ] });
  TestBed.overrideComponent(ProjectDatabaseComponent, { set: { imports: [], template: '' } });
  const fixture = TestBed.createComponent(ProjectDatabaseComponent);
  await fixture.whenStable();
  return { fixture, params, query, project, account, manage, goProject, component: fixture.componentInstance };
}
describe('project database load lifetime', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('settles an unavailable project instead of waiting indefinitely', async () => {
    const { component } = await setup(vi.fn(() => of(undefined)));
    expect(component.loading()).toBe(false);
    expect(component.error()).toContain('Project details are unavailable');
  });
  it('cancels a superseded summary and never opens its database using the new controller', async () => {
    const requests: Subject<IProjectSummary | undefined>[] = [];
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ id: 'two', capabilities: { tugql: true }, collections: [] }));
    vi.stubGlobal('fetch', fetcher);
    const { fixture, params, component } = await setup(vi.fn(() => { const request = new Subject<IProjectSummary | undefined>(); requests.push(request); return request; }));
    params.next(convertToParamMap({ databaseId: 'two' }));
    await fixture.whenStable();
    expect(requests[0].observed).toBe(false);
    const summary: IProjectSummary = { id: 'p', title: 'Project', access: 'public', databases: ['one','two'].map(id => ({ id, connectionId: id, ovdb: { baseUrl: 'https://public.example', databaseId: id } })) };
    requests[0].next(summary);
    requests[1].next(summary);
    await fixture.whenStable();
    expect(fetcher.mock.calls.map(call => call[0])).toEqual(['https://public.example/v1/databases/two']);
    expect(fetcher.mock.calls[0][0]).toBe('https://public.example/v1/databases/two');
    await vi.waitFor(() => expect(component.connection()?.databaseId).toBe('two'));
  });
  it('manages the saved database even when its public runtime is down and fences the exact loaded route before effects', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    const summary = {id: 'p', title: 'Project', access: 'public', databases: [{id: 'one', connectionId: 'source', ovdb: {baseUrl: 'https://public.example', databaseId: 'remote'}}]} as IProjectSummary;
    const h = await setup(vi.fn(() => of(summary)));
    await h.component.manageDatabase();
    expect(h.manage).toHaveBeenCalledWith(h.project.value.ref, {kind: 'database', id: 'one'}, 'one', expect.objectContaining({scopeCurrent: expect.any(Function)}));
    const current = h.manage.mock.calls[0][3]?.scopeCurrent;
    if (!current) throw new Error('The loaded database must supply a scope fence.');
    expect(current()).toBe(true);
    h.params.next(convertToParamMap({databaseId: 'other'}));
    expect(current()).toBe(false);
    await h.component.manageDatabase();
    expect(h.manage).toHaveBeenCalledOnce();
  });
  it.each(['account', 'status', 'project'] as const)('refuses immediate stale management after %s changes', async kind => {
    const summary = {id: 'p', title: 'Project', access: 'public', databases: [{id: 'one', connectionId: 'source', ovdb: {baseUrl: 'https://public.example', databaseId: 'remote'}}]} as IProjectSummary;
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({id: 'remote', capabilities: {tugql: true}, collections: []})));
    const h = await setup(vi.fn(() => of(summary)));
    if (kind === 'project') h.project.next({ref: {...h.project.value.ref, branch: 'different'}});
    else h.account.next({status: kind === 'status' ? 'pending' : 'authenticated', user: {uid: kind === 'account' ? 'bob' : 'alice'}});
    await h.component.manageDatabase();
    expect(h.manage).not.toHaveBeenCalled();
  });
});

it('keeps reactive environment and exact schema in database graph return links', async () => {
  const {fixture, component, query} = await setup(vi.fn(() => of(undefined)));
  component.connection.set({id:'one',databaseId:'one',title:'DB',descriptor:{id:'one',collections:[]}} as never);
  expect(component.graphStorage()?.environment).toBe('qa');
  expect(component.graphStorage()?.tableHref('schema.with.dots','Invoice','table')).toContain('schema=schema.with.dots&env=qa');
  query.next(convertToParamMap({env:'prod'})); await fixture.whenStable();
  expect(component.graphStorage()?.environment).toBe('prod');
  expect(component.graphStorage()?.tableHref('other','Invoice','table')).toContain('env=prod');
});
