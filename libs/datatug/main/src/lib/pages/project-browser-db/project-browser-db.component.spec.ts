import { GraphActionsComponent } from '../../codegrapher/graph-actions.component';
import { GraphNavigationService } from '../../codegrapher/graph-navigation.service';
import { SneatAuthStateService } from '@sneat/auth-core';
import { Component, input, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { SneatUserService } from '@sneat/auth-core';
import { BehaviorSubject, of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ProjectBrowserDbComponent } from './project-browser-db.component';
import { OvdbDatabaseBrowserComponent } from '../../ovdb/ovdb-database-browser.component';
import { DemoProjectContinuationService } from '../../project/new-project/demo-project-continuation.service';
import { demoSqliteCatalog } from '../../queries/demo-sqlite-catalog';
import { LocalDemoDbService } from '../../demo-sqlite/local-demodb.service';
import { ProjectQueryApiService } from '../../services/project/project-query-api.service';
import { DatatugNavContextService } from '../../services/nav/datatug-nav-context.service';
import { QueryRuntimeRegistry } from '../../queries/query-runtime-registry.service';
import { DemoTableDraftService } from '../../queries/demo-table-draft.service';
import { ProjectLifecycleService } from '../../project/lifecycle/project-lifecycle.service';

@Component({ selector: 'sneat-datatug-ovdb-database-browser', template: '<p>Edited rows</p>' })
class BrowserStub {
  readonly connection = input<unknown>(); readonly basePath = input<unknown>(); readonly table = input<unknown>();
  readonly navigationQuery = input<unknown>(); readonly statusText = input<string>();
  readonly filter = input<unknown>(); readonly relatedEvidence = input<unknown>();
}
@Component({selector:'sneat-datatug-graph-actions',template:''})
class GraphStub { readonly projectRef = input<unknown>(); readonly storage = input<unknown>(); }
const ref = { storeId: 'github.com', projectId: 'repo@owner@folder', projectApi: 'cloud' as const, branch: 'main' };
const source = { kind: 'github-project' as const, repositoryID: 42, owner: 'datatug', name: 'demo', folder: 'demo-project-1', branch: 'main', commit: 'a'.repeat(40), tree: 'b'.repeat(40) };
const sha = demoSqliteCatalog.chinook.sha256;
async function setup(options: { missing?: boolean; sha?: string; actor?: string } = {}) {
  const continuations = new DemoProjectContinuationService();
  const token = continuations.create({ dataset: 'chinook', canonicalSha256: sha, table: 'Artist', source });
  continuations.bind(token, 'actor', source, 'operation', ref);
  const connection = { id: 'live', title: 'Edited Chinook', databaseId: 'chinook', baseUrl: 'https://browser.local/v1', fetch: vi.fn(), descriptor: { id: 'chinook', canonical: { sha256: sha, bytes: 10, url: 'https://demo/file' }, capabilities: { tugql: true }, collections: ['Artist'] } };
  const state = signal({ kind: 'ready' });
  const peek = vi.fn(() => options.missing ? undefined : { entry: demoSqliteCatalog.chinook, state, connection: signal(connection) });
  const declaration = { id: 'chinook-sqlite', dataset: 'chinook', fixtureSha256: options.sha ?? sha, storage: 'sqlite', environments: ['dev'] };
  const catalog = vi.fn(() => of({ connections: [declaration] }));
  const params = new BehaviorSubject(convertToParamMap({ connectionId: 'chinook-sqlite', table: 'Artist' }));
  const query = new BehaviorSubject(convertToParamMap({ projectApi: 'cloud', branch: 'main', demoContinuation: token }));
  const project = new BehaviorSubject({ref});
  const user = new BehaviorSubject({status: 'authenticated', user: {uid: options.actor ?? 'actor'}});
  const manage = vi.fn<ProjectLifecycleService['manage']>().mockResolvedValue(undefined);
  await TestBed.configureTestingModule({ imports: [ProjectBrowserDbComponent], providers: [provideRouter([]),
    { provide: ActivatedRoute, useValue: { paramMap: params, queryParamMap: query, snapshot: { paramMap: params.value, queryParamMap: query.value } } },
    {provide: SneatAuthStateService, useValue: {authState: user}},
    { provide: SneatUserService, useValue: { userState: user } },
    { provide: DatatugNavContextService, useValue: { currentProject: project } },
    { provide: ProjectLifecycleService, useValue: {manage} },
    { provide: LocalDemoDbService, useValue: { peek } },
    { provide: DemoProjectContinuationService, useValue: continuations },
    { provide: ProjectQueryApiService, useValue: { connectionCatalog: catalog } },
  ] }).overrideComponent(ProjectBrowserDbComponent, { remove: { imports: [OvdbDatabaseBrowserComponent, GraphActionsComponent] }, add: { imports: [BrowserStub, GraphStub] } }).compileComponents();
  const registration = TestBed.inject(QueryRuntimeRegistry).register(connection as never);
  const router = TestBed.inject(Router); const navigate = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
  const fixture = TestBed.createComponent(ProjectBrowserDbComponent);
  fixture.detectChanges();
  for (let i = 0; i < 3; i++) await fixture.whenStable();
  return { fixture, component: fixture.componentInstance, peek, state, catalog, navigate, router, registration, declaration, project, user, params, manage, token };
}
describe('copied project browser database', () => {
  it('manages the exact declared connection and invalidates its scope when the browser runtime disappears', async () => {
    const h = await setup();
    await h.component.manageConnection();
    expect(h.manage).toHaveBeenCalledWith(ref, {kind: 'connection', id: h.declaration.id}, h.declaration.id, expect.objectContaining({scopeCurrent: expect.any(Function)}));
    const current = h.manage.mock.calls[0][3]?.scopeCurrent;
    expect(current?.()).toBe(true);
    h.state.set({kind: 'gone'});
    expect(current?.()).toBe(false);
    await h.component.manageConnection();
    expect(h.manage).toHaveBeenCalledOnce();
  });
  it.each(['account', 'status', 'route', 'project'] as const)('refuses stale connection selection before effects after %s changes', async kind => {
    const h = await setup();
    if (kind === 'route') h.params.next(convertToParamMap({connectionId: 'other', table: 'Artist'}));
    else if (kind === 'project') h.project.next({ref: {...ref, branch: 'other'}});
    else h.user.next({status: kind === 'status' ? 'pending' : 'authenticated', user: {uid: kind === 'account' ? 'bob' : 'actor'}});
    await h.component.manageConnection();
    expect(h.manage).not.toHaveBeenCalled();
  });
  it('uses the active edited session and sends a bounded TugQL draft to existing Query in the declared environment', async () => {
    const h = await setup();
    expect(h.fixture.nativeElement.textContent).toContain('Project files in GitHub; database and edits in this browser');
    expect(h.component.connection()?.title).toBe('Edited Chinook');
    expect(h.peek).toHaveBeenCalledWith('chinook');
    h.component.queryTable();
    const tree = h.navigate.mock.calls[0][0];
    if (typeof tree === 'string') throw Error('Expected URL tree');
    expect(tree.queryParams['env']).toBe('dev');
    expect(tree.queryParams['runtime']).toBe(h.registration.selectionId);
    const draft = await TestBed.inject(DemoTableDraftService).read(tree.queryParams['demoDraft'], ref, h.registration.selectionId, 'dev', 'actor');
    expect(draft).toMatchObject({ connectionId: 'chinook-sqlite', request: { queryType: 'TugQL', text: 'from:\n  name: "Artist"\nlimit: 100\n' } });
    expect(JSON.stringify(draft)).not.toContain('runtime-');
    const drafts = TestBed.inject(DemoTableDraftService);
    await expect(drafts.read(tree.queryParams['demoDraft'], ref, h.registration.selectionId, 'dev', 'actor')).resolves.toEqual(draft);
    drafts.consume(tree.queryParams['demoDraft']);
    await expect(drafts.read(tree.queryParams['demoDraft'], ref, h.registration.selectionId, 'dev', 'actor')).rejects.toThrow('unavailable');
    h.state.set({ kind: 'closed' }); await h.fixture.whenStable();
    expect(h.component.connection()).toBeUndefined();
  });
  it.each([{ missing: true }, { sha: '0'.repeat(64) }, { actor: 'different' }])('shows explicit recovery without starting/importing a runtime: %j', async (options) => {
    const h = await setup(options);
    expect(h.component.connection()).toBeUndefined();
    expect(h.fixture.nativeElement.querySelector('[data-testid=project-browser-recovery]')).not.toBeNull();
    expect(h.navigate).not.toHaveBeenCalled();
  });
});

it('returns from a graph through an opaque handle to the same edited browser session and continuation', async () => {
  const h = await setup();
  const graph = h.component.graphStorage();
  const href = graph?.tableHref('main','Artist','table') as string;
  expect(href).toMatch(/^https:\/\/datatug.app\/graph-return\/[a-f0-9]{32}$/);
  expect(href).not.toContain(h.token);
  const navigation = TestBed.inject(GraphNavigationService), id = href.split('/').pop() as string;
  expect(await navigation.openInOriginalTab(id)).toBe(true);
  expect(h.navigate).toHaveBeenCalledWith(expect.stringContaining('demoContinuation='+h.token));
  expect(h.navigate).toHaveBeenCalledWith(expect.stringContaining('/browser-db/chinook-sqlite/table/Artist'));
  expect(h.component.connection()?.title).toBe('Edited Chinook');
});

describe('DataTug Cloud project catalog browse (no demo continuation)', () => {
  const spaceRef = { storeId: 'firestore', spaceID: 'space-1', projectId: 'proj-1' };
  const declaration = {
    id: 'chinook-sqlite', dataset: 'chinook', storage: 'sqlite', environments: ['dev'], fixtureSha256: sha,
    browserFixture: { url: '/assets/showcase/chinook.sqlite', bytes: demoSqliteCatalog.chinook.bytes },
  };
  const descriptor = {
    id: 'chinook', capabilities: { query: true, read: true, write: true, delete: true, reset: true, tugql: true },
    canonical: { sha256: sha, bytes: 10, url: 'https://demo/file' }, collections: ['Customer', 'Invoice', 'Employee'],
    schemas: { collections: {
      Customer: { primaryKey: ['CustomerId'], fields: { CustomerId: { type: 'integer' }, SupportRepId: { type: 'integer' } },
        foreignKeys: [{ columns: ['SupportRepId'], referencedTable: 'Employee', referencedColumns: ['EmployeeId'] }] },
      Invoice: { primaryKey: ['InvoiceId'], fields: { InvoiceId: { type: 'integer' }, CustomerId: { type: 'integer' } },
        foreignKeys: [{ columns: ['CustomerId'], referencedTable: 'Customer', referencedColumns: [null] }] },
      Employee: { primaryKey: ['EmployeeId'], fields: { EmployeeId: { type: 'integer' } } },
    } },
  };
  async function catalogSetup(options: { table?: string; query?: Record<string, string>; connections?: unknown[]; sha?: string } = {}) {
    TestBed.resetTestingModule();
    const connection = { id: 'chinook-sqlite-local', title: 'Chinook (local SQLite)', databaseId: 'chinook', baseUrl: 'https://browser.local/v1', fetch: vi.fn(),
      descriptor: { ...descriptor, canonical: { ...descriptor.canonical, sha256: options.sha ?? sha } } };
    const state = signal<{ kind: string; message?: string }>({ kind: 'checking' });
    const session = { entry: demoSqliteCatalog.chinook, state, connection: signal(connection), start: vi.fn(async () => { state.set({ kind: 'ready' }); }) };
    const open = vi.fn(() => session);
    const peek = vi.fn();
    const catalog = vi.fn(() => of({ connections: options.connections ?? [declaration] }));
    const params = new BehaviorSubject(convertToParamMap({ connectionId: 'chinook-sqlite', ...(options.table ? { table: options.table } : {}) }));
    const query = new BehaviorSubject(convertToParamMap(options.query ?? {}));
    const project = new BehaviorSubject({ref: spaceRef});
    const user = new BehaviorSubject({status: 'authenticated', user: {uid: 'actor'}});
    const manage = vi.fn<ProjectLifecycleService['manage']>().mockResolvedValue(undefined);
    await TestBed.configureTestingModule({ imports: [ProjectBrowserDbComponent], providers: [provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: params, queryParamMap: query, snapshot: { paramMap: params.value, queryParamMap: query.value } } },
      { provide: SneatAuthStateService, useValue: { authState: of({ status: 'authenticated', user: { uid: 'actor' } }) } },
      { provide: SneatUserService, useValue: { userState: user } },
      { provide: DatatugNavContextService, useValue: { currentProject: project } },
      {provide: ProjectLifecycleService, useValue: {manage}},
      { provide: LocalDemoDbService, useValue: { peek, open } },
      { provide: ProjectQueryApiService, useValue: { connectionCatalog: catalog } },
    ] }).overrideComponent(ProjectBrowserDbComponent, { remove: { imports: [OvdbDatabaseBrowserComponent, GraphActionsComponent] }, add: { imports: [BrowserStub, GraphStub] } }).compileComponents();
    const router = TestBed.inject(Router); const navigate = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
    const fixture = TestBed.createComponent(ProjectBrowserDbComponent);
    fixture.detectChanges();
    for (let i = 0; i < 4; i++) await fixture.whenStable();
    return { fixture, component: fixture.componentInstance, open, peek, catalog, navigate, params, query, session, project, user, manage };
  }

  it('opens the project catalog entry through the DemoDB reader keyed by its pinned fixture, read-only', async () => {
    const h = await catalogSetup({ table: 'Customer' });
    expect(h.open).toHaveBeenCalledWith('chinook');
    expect(h.peek).not.toHaveBeenCalled();
    expect(h.component.catalogMode()).toBe(true);
    const connection = h.component.connection();
    expect(connection?.descriptor.capabilities).toMatchObject({ query: true, write: false, delete: false, reset: false });
    expect(h.fixture.nativeElement.textContent).toContain('DemoDB.dev sample in this project');
    expect(h.fixture.nativeElement.querySelector('ion-title').textContent).toContain('Chinook');
    expect(h.fixture.nativeElement.querySelector('[data-testid=project-browser-query]')).not.toBeNull();
  });

  it('enables connection management and keeps admission while moving between tables of the same catalog', async () => {
    const h = await catalogSetup({table: 'Customer'});
    expect(h.component.canManage()).toBe(true);
    await h.component.manageConnection();
    expect(h.manage).toHaveBeenCalledWith(spaceRef, {kind: 'connection', id: declaration.id}, declaration.id, expect.objectContaining({scopeCurrent: expect.any(Function)}));
    h.params.next(convertToParamMap({connectionId: declaration.id, table: 'Invoice'}));
    await h.fixture.whenStable();
    expect(h.component.canManage()).toBe(true);
    expect(h.catalog).toHaveBeenCalledTimes(1);
    expect(h.open).toHaveBeenCalledTimes(1);
    h.component.queryTable(); expect(h.navigate).toHaveBeenCalled();
  });
  it.each(['project', 'actor'])('does not reuse a catalog declaration after changing %s with the same connection ID', async (kind) => {
    const h = await catalogSetup({table: 'Customer'});
    h.catalog.mockReturnValueOnce(of({connections: []}));
    if (kind === 'project') h.project.next({ref: {...spaceRef, projectId: 'project-2'}});
    else h.user.next({status: 'authenticated', user: {uid: 'other'}});
    expect(h.component.canManage()).toBe(false);
    await h.fixture.whenStable();
    expect(h.catalog).toHaveBeenCalledTimes(2);
    expect(h.component.connection()).toBeUndefined();
    expect(h.component.canManage()).toBe(false);
    await h.component.manageConnection(); expect(h.manage).not.toHaveBeenCalled();
  });

  it('returns from a graph to the same read-only cloud catalog connection', async () => {
    const h = await catalogSetup({ table: 'Customer' });
    const graph = h.component.graphStorage();
    const href = graph?.tableHref('main', 'Invoice', 'table') as string;
    expect(href).toMatch(/^https:\/\/datatug.app\/graph-return\/[a-f0-9]{32}$/);
    const id = href.split('/').pop() as string;
    expect(await TestBed.inject(GraphNavigationService).openInOriginalTab(id)).toBe(true);
    expect(h.navigate).toHaveBeenCalledWith('/space/space-1/store/firestore/project/proj-1/browser-db/chinook-sqlite/table/Invoice');
    expect(h.open).toHaveBeenCalledTimes(1);
    expect(h.component.connection()?.descriptor.capabilities.write).toBe(false);
  });

  it('lists Related tables from the descriptor foreign keys, both directions, each filtered to the row key', async () => {
    const h = await catalogSetup({ table: 'Customer' });
    const links = h.component.relatedLinks();
    expect(links).toEqual(expect.arrayContaining([
      expect.objectContaining({ collection: 'Customer', field: 'CustomerId', queryParam: 'value', queryParams: { field: 'CustomerId' },
        path: '/space/space-1/store/firestore/project/proj-1/browser-db/chinook-sqlite/table/Invoice' }),
      expect.objectContaining({ collection: 'Customer', field: 'SupportRepId', queryParams: { field: 'EmployeeId' },
        path: '/space/space-1/store/firestore/project/proj-1/browser-db/chinook-sqlite/table/Employee' }),
    ]));
    expect(links.find((link) => link.path.endsWith('/Invoice'))?.label).toContain('Invoice');
  });

  it('opens a Related table filtered to the chosen row key, typed by the field', async () => {
    const h = await catalogSetup({ table: 'Invoice', query: { field: 'CustomerId', value: '5' } });
    expect(h.component.rowFilter()).toEqual({ field: 'CustomerId', value: 5 });
    expect(h.fixture.nativeElement.querySelector('[data-testid=project-browser-filter]')?.textContent).toContain('CustomerId = 5');
  });

  it('ignores a filter on a field the table does not have', async () => {
    const h = await catalogSetup({ table: 'Invoice', query: { field: 'Nope', value: '5' } });
    expect(h.component.rowFilter()).toBeUndefined();
  });

  it('Query this table builds a TugQL draft bound to the connection id with no working copy', async () => {
    const h = await catalogSetup({ table: 'Customer' });
    h.component.queryTable();
    const tree = h.navigate.mock.calls[0][0];
    if (typeof tree === 'string') throw Error('Expected URL tree');
    expect(Object.keys(tree.queryParams).sort()).toEqual(['demoDraft', 'env']);
    expect(tree.queryParams['env']).toBe('dev');
    expect(TestBed.inject(Router).serializeUrl(tree)).toContain('/space/space-1/store/firestore/project/proj-1/query?');
    const draft = await TestBed.inject(DemoTableDraftService).read(tree.queryParams['demoDraft'], spaceRef, null, 'dev', 'actor');
    expect(draft).toEqual({ id: '', title: 'Customer', connectionId: 'chinook-sqlite',
      request: { queryType: 'TugQL', text: 'from:\n  name: "Customer"\nlimit: 100\n' } });
    await expect(TestBed.inject(DemoTableDraftService).read(tree.queryParams['demoDraft'], spaceRef, 'runtime-x', 'dev', 'actor')).rejects.toThrow('unavailable');
  });

  it.each([
    [{ connections: [] }, 'not in the project'],
    [{ connections: [{ ...declaration, browserFixture: undefined }] }, 'cannot be opened in the browser'],
    [{ connections: [{ ...declaration, fixtureSha256: '0'.repeat(64) }] }, 'not available in this browser'],
    [{ sha: '1'.repeat(64) }, 'differs from this project'],
  ])('explains why an entry cannot be browsed: %j', async (options, message) => {
    const h = await catalogSetup(options);
    expect(h.component.connection()).toBeUndefined();
    expect(h.fixture.nativeElement.querySelector('[data-testid=project-browser-recovery]')?.textContent).toContain(message);
    expect(h.fixture.nativeElement.textContent).toContain('Back to Overview');
  });
});
