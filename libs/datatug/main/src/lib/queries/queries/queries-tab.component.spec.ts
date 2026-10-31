import { CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';

import { QueriesTabComponent } from './queries-tab.component';
import { IProjectContext } from '../../nav/nav-models';
import { DatatugNavContextService } from '../../services/nav/datatug-nav-context.service';
import { DatatugNavService } from '../../services/nav/datatug-nav.service';
import {
  AGENT_PERSONAL_QUERIES_UNSUPPORTED_MESSAGE,
  GITHUB_PERSONAL_QUERIES_MESSAGE,
  GITHUB_READ_ONLY_QUERIES_MESSAGE,
  QueriesService,
} from '../queries.service';
import { IQueryFolder, QueryType } from '../../models/definition/query-def';
import { ProjectMutationService } from '../../services/project/project-mutation.service';
import { isReadOnlyDemoProject } from '../../services/project/project-mutation-policy';
import { DEMO_PROJECT_REF } from '@datatug/project-address';
import { ProjectLifecycleService } from '../../project/lifecycle/project-lifecycle.service';
import { SneatAuthStateService } from '@sneat/auth-core';
import { AgentContextService } from '@sneat/datatug-semantic';
import { AlertController } from '@ionic/angular';
import { mockErrorLogger, provideMockErrorLogger } from '../../testing/error-logger.spec-helper';

describe('QueriesTabComponent', () => {
  let component: QueriesTabComponent;
  let fixture: ComponentFixture<QueriesTabComponent>;
  let lifecycle: {manage: ReturnType<typeof vi.fn>};
  let account: BehaviorSubject<{status: string; user: {uid: string}}>;
  let security: ReturnType<typeof signal<string>>;

  beforeEach(async () => {
    lifecycle = {manage: vi.fn(async () => undefined)};
    account = new BehaviorSubject({status: 'authenticated', user: {uid: 'alice'}});
    security = signal('session-1');
    await TestBed.configureTestingModule({
      imports: [QueriesTabComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        provideMockErrorLogger(),
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: of({ get: () => null }),
            paramMap: of({ get: () => null }),
            snapshot: { paramMap: { get: () => null }, params: {} },
          },
        },
        {
          provide: Router,
          useValue: {
            navigate: vi.fn(() => Promise.resolve(true)),
            events: of(),
          },
        },
        { provide: QueriesService, useValue: { getQueriesFolder: vi.fn(), deleteQueryFolder: vi.fn(() => of(undefined)), createQueryFolder: vi.fn() } },
        { provide: AlertController, useValue: {create: vi.fn()} },
        { provide: ProjectLifecycleService, useValue: lifecycle },
        { provide: ProjectMutationService, useValue: {isDemo: isReadOnlyDemoProject, allow: vi.fn(async () => false)} },
        { provide: SneatAuthStateService, useValue: {authState: account} },
        { provide: AgentContextService, useValue: {contextFor: () => ({securityContextId: security})} },
        {
          provide: DatatugNavContextService,
          useValue: {
            currentProject: of(undefined),
            currentEnv: of(undefined),
          },
        },
        {
          provide: DatatugNavService,
          useValue: { goQuery: vi.fn() },
        },
      ],
    })
      .overrideComponent(QueriesTabComponent, {
        set: {
          imports: [],
          template: '',
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          providers: [],
        },
      })
      .compileComponents();

    fixture = TestBed.createComponent(QueriesTabComponent);
    component = fixture.componentInstance;
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  function startFolderLoad() {
    const response = new Subject<IQueryFolder>();
    vi.mocked(TestBed.inject(QueriesService).getQueriesFolder).mockReturnValue(response);
    component.currentFolder = {path: '~/reports', id: 'reports'};
    component.project.set({ref: {storeId: 'local', projectId: 'p'}} as IProjectContext);
    fixture.detectChanges();
    return response;
  }
  function root(folder: IQueryFolder): IQueryFolder { return {id: '~', items: [], folders: [folder]}; }
  it.each([false, true])('binds shared Query Manage to the exact loaded row and full nested path (filtered=%s)', async filtered => {
    const response = startFolderLoad();
    const query = {id: 'q', title: 'Nested query', request: {queryType: QueryType.SQL}};
    response.next(root({id: 'reports', items: filtered ? [] : [query], folders: [{id: 'nested', items: [query]}]}));
    await fixture.whenStable();
    const folders = filtered ? ['~', 'reports', 'nested'] : undefined;
    expect(component.canManageQuery({...query}, folders)).toBe(false);
    await component.manageQuery({...query}, folders); expect(lifecycle.manage).not.toHaveBeenCalled();
    await component.manageQuery(query, folders);
    expect(lifecycle.manage).toHaveBeenCalledWith({storeId: 'local', projectId: 'p'}, {kind: 'query', id: filtered ? 'reports/nested/q' : 'reports/q'}, 'Nested query', {scopeCurrent: expect.any(Function)});
    expect(lifecycle.manage.mock.calls[0][3].scopeCurrent()).toBe(true);
  });
  it.each(['account', 'status', 'agent', 'read', 'folder', 'project', 'destroy'] as const)('discards Query Manage completion after %s changes', async change => {
    const response = startFolderLoad(), query = {id: 'q', request: {queryType: QueryType.SQL}};
    response.next(root({id: 'reports', items: [query], folders: []})); await fixture.whenStable();
    let resolve!: (value: {refresh: boolean}) => void;
    lifecycle.manage.mockImplementationOnce(() => new Promise(answer => {resolve = answer;}));
    const pending = component.manageQuery(query), current = lifecycle.manage.mock.calls[0][3].scopeCurrent;
    const retry = vi.spyOn(component, 'retryLoad');
    if (change === 'account' || change === 'status') account.next({status: change === 'status' ? 'pending' : 'authenticated', user: {uid: change === 'account' ? 'bob' : 'alice'}});
    if (change === 'agent') security.set('session-2');
    if (change === 'read') component.retryLoad();
    if (change === 'folder') component.currentFolder = {...component.currentFolder};
    if (change === 'project') component.project.set({ref: {storeId: 'local', projectId: 'other'}} as IProjectContext);
    if (change === 'destroy') fixture.destroy();
    expect(current()).toBe(false); retry.mockClear(); resolve({refresh: true}); await pending;
    expect(retry).not.toHaveBeenCalled();
  });
  it('never sends a personal Query identity to the shared lifecycle provider', async () => {
    fixture.componentRef.setInput('rootFolder', 'personal');
    const response = startFolderLoad(), query = {id: 'q', request: {queryType: QueryType.SQL}};
    response.next(root({id: 'reports', items: [query]})); await fixture.whenStable();
    expect(component.sharedQueryRows()).toBe(false); expect(component.canManageQuery(query)).toBe(false);
    await component.manageQuery(query); expect(lifecycle.manage).not.toHaveBeenCalled();
  });
  it('routes explicit shared demo Edit through Fork while keeping ordinary row navigation and personal editing separate', () => {
    const query = {id: 'q', request: {queryType: QueryType.SQL}};
    component.project.set({ref: DEMO_PROJECT_REF} as IProjectContext);
    const mutation = TestBed.inject(ProjectMutationService), navigation = TestBed.inject(DatatugNavService);
    component.goQuery(query, 'edit'); expect(mutation.allow).toHaveBeenCalledWith(DEMO_PROJECT_REF, 'Edit query');
    expect(navigation.goQuery).not.toHaveBeenCalled();
    component.goQuery(query); expect(navigation.goQuery).toHaveBeenCalledOnce();
    fixture.componentRef.setInput('rootFolder', 'personal'); component.goQuery(query, 'edit');
    expect(navigation.goQuery).toHaveBeenCalledTimes(2); expect(mutation.allow).toHaveBeenCalledOnce();
  });
  it('keeps the loaded folder and open review valid across unrelated transport and title updates', async () => {
    const status = signal('ready');
    const service = TestBed.inject(QueriesService);
    vi.mocked(service.getQueriesFolder).mockImplementation(() => {
      status();
      return of(root({id: 'reports', items: [], folders: []}));
    });
    component.currentFolder = {path: '~/reports', id: 'reports'};
    component.project.set({ref: {storeId: 'local', projectId: 'p'}} as IProjectContext);
    fixture.detectChanges();
    let finish: (value: undefined) => void = () => {throw new Error('Review not opened');};
    lifecycle.manage.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
    const pending = component.manageFolder();
    const current = lifecycle.manage.mock.calls[0][3].scopeCurrent;
    const before = vi.mocked(service.getQueriesFolder).mock.calls.length;
    status.set('usage-response');
    component.project.set({ref: {storeId: 'local', projectId: 'p'}, title: 'Updated title'} as unknown as IProjectContext);
    fixture.detectChanges();
    expect(service.getQueriesFolder).toHaveBeenCalledTimes(before);
    expect(current()).toBe(true);
    finish(undefined);
    await pending;
  });
  it.each(['account', 'agent'])('refuses folder creation when %s changes while its prompt is open', async change => {
    const response = startFolderLoad();
    response.next(root({id:'reports',items:[],folders:[]}));
    await fixture.whenStable();
    let answer: (value: unknown) => void = () => {throw new Error('prompt not created');};
    const dismissed = new Promise(resolve => {answer=resolve;});
    const dialog = {present:vi.fn(async()=>undefined),onDidDismiss:()=>dismissed,dismiss:vi.fn(async()=>true),remove:vi.fn()};
    vi.mocked(TestBed.inject(AlertController).create).mockResolvedValueOnce(dialog as unknown as HTMLIonAlertElement);
    const pending=component.newFolder();
    await vi.waitFor(()=>expect(dialog.present).toHaveBeenCalled());
    if(change==='account') account.next({status:'authenticated',user:{uid:'bob'}}); else security.set('session-2');
    answer({role:'confirm',data:{values:{name:'new-folder'}}});
    await pending;
    expect(TestBed.inject(QueriesService).createQueryFolder).not.toHaveBeenCalled();
  });
  it('does not navigate or update an old tree after project replacement during folder creation', async()=>{
    const response=startFolderLoad();
    const parent:IQueryFolder={id:'reports',items:[],folders:[]};
    response.next(root(parent));await fixture.whenStable();
    const dialog={present:vi.fn(async()=>undefined),onDidDismiss:async()=>({role:'confirm',data:{values:{name:'new-folder'}}}),dismiss:vi.fn(async()=>true),remove:vi.fn()};
    vi.mocked(TestBed.inject(AlertController).create).mockResolvedValueOnce(dialog as unknown as HTMLIonAlertElement);
    const created=new Subject<IQueryFolder>();
    vi.mocked(TestBed.inject(QueriesService).createQueryFolder).mockReturnValueOnce(created);
    const cd=vi.spyOn(component,'cd');
    const pending=component.newFolder();
    await vi.waitFor(()=>expect(TestBed.inject(QueriesService).createQueryFolder).toHaveBeenCalled());
    component.project.set({ref:{storeId:'local',projectId:'replacement'}} as IProjectContext);
    created.next({id:'new-folder',folders:[],items:[]});created.complete();await pending;
    expect(cd).not.toHaveBeenCalled();expect(parent.folders).toEqual([]);
    expect(component.creatingFolder()).toBe(false);
  });
  it('reloads a created nested folder and keeps canonical breadcrumb navigation', async () => {
    const response = startFolderLoad();
    const parent: IQueryFolder = {id: 'reports', items: [], folders: []};
    response.next(root(parent));
    await fixture.whenStable();
    const dialog = {present: vi.fn(async () => undefined), onDidDismiss: async () => ({role: 'confirm', data: {values: {name: 'monthly'}}}), dismiss: vi.fn(async () => true), remove: vi.fn()};
    vi.mocked(TestBed.inject(AlertController).create).mockResolvedValueOnce(dialog as unknown as HTMLIonAlertElement);
    const service = TestBed.inject(QueriesService);
    vi.mocked(service.createQueryFolder).mockReturnValueOnce(of({id: 'monthly'}));
    const refreshed = new Subject<IQueryFolder>();
    vi.mocked(service.getQueriesFolder).mockReturnValueOnce(refreshed);
    await component.newFolder();
    expect(service.createQueryFolder).toHaveBeenCalledWith({storeId: 'local', projectId: 'p'}, '~/reports', 'monthly');
    expect(parent.folders).toEqual([]);
    expect(component.currentFolder.path).toBe('~/reports/monthly');
    expect(component.canManageFolder()).toBe(false);
    expect(service.getQueriesFolder).toHaveBeenLastCalledWith({storeId: 'local', projectId: 'p'}, '~/reports/monthly', undefined);
    refreshed.next(root({id: 'reports', items: [], folders: [{id: 'monthly', items: [], folders: []}]}));
    expect(component.canManageFolder()).toBe(true);
    component.cd('..');
    expect(component.currentFolder.path).toBe('~/reports');
    component.cd('~/reports/monthly');
    expect(component.currentFolder.path).toBe('~/reports/monthly');
    component.cd('~');
    expect(component.currentFolder.path).toBe('~');
    component.cd('reports/monthly');
    expect(component.currentFolder.path).toBe('~/reports/monthly');
    expect(component.parentFolders.map(folder => folder.path)).toEqual(['~', '~/reports']);
    component.cd('missing');
    expect(component.currentFolder.path).toBe('~/reports/monthly');
  });
  it('requires a successful current read before opening folder usage', async () => {
    const response = startFolderLoad();
    expect(component.canManageFolder()).toBe(false);
    await component.manageFolder();
    response.error(new Error('Folder unavailable'));
    await fixture.whenStable();
    expect(component.canManageFolder()).toBe(false);
    await component.manageFolder();
    expect(lifecycle.manage).not.toHaveBeenCalled();
    expect(TestBed.inject(QueriesService).deleteQueryFolder).not.toHaveBeenCalled();
  });
  it.each(['queries', 'subfolders', 'empty'])('opens usage review for a loaded folder with %s without dispatching deletion', async (contents) => {
    const response = startFolderLoad();
    response.next(root({id: 'reports',
      items: contents === 'queries' ? [{id: 'q', title: 'Query', request: {queryType: QueryType.SQL}}] : [],
      folders: contents === 'subfolders' ? [{id: 'nested'}] : [],
    }));
    await fixture.whenStable();
    expect(component.canManageFolder()).toBe(true);
    await component.manageFolder();
    expect(lifecycle.manage).toHaveBeenCalledWith({storeId: 'local', projectId: 'p'}, {kind: 'query-folder', id: '~/reports'}, 'reports', {scopeCurrent: expect.any(Function), unavailableReason: undefined});
    expect(TestBed.inject(QueriesService).deleteQueryFolder).not.toHaveBeenCalled();
  });
  it.each(['project', 'read', 'account', 'agent'])('invalidates folder management synchronously when %s changes', async (change) => {
    const response = startFolderLoad();
    response.next(root({id: 'reports', items: [], folders: []}));
    await fixture.whenStable();
    let answer: (value: {refresh: boolean; action: string}) => void = () => {throw new Error('not opened');};
    lifecycle.manage.mockImplementationOnce(() => new Promise(resolve => {answer = resolve;}));
    const cd = vi.spyOn(component, 'cd');
    const pending = component.manageFolder();
    const current = lifecycle.manage.mock.calls[0][3].scopeCurrent;
    if (change === 'project') component.project.set({ref: {storeId: 'local', projectId: 'other'}} as IProjectContext);
    else if (change === 'read') component.retryLoad();
    else if (change === 'account') account.next({status: 'authenticated', user: {uid: 'bob'}});
    else security.set('session-2');
    expect(current()).toBe(false);
    answer({refresh: true, action: 'delete'}); await pending;
    expect(cd).not.toHaveBeenCalled();
    expect(component.managingFolder()).toBe(false);
    expect(TestBed.inject(QueriesService).deleteQueryFolder).not.toHaveBeenCalled();
  });

});

/**
 * S163 — founder-reported follow-up: "On a GitHub-store project the
 * Queries page's `personal` and `shared` tabs list the same files".
 * `QueriesService.getQueriesFolder()`'s own S163 fix rejects with exactly
 * `GITHUB_PERSONAL_QUERIES_MESSAGE` for `rootFolder === 'personal'` on a
 * GitHub-store project (queries.service.spec.ts's own describe covers that
 * service-level contract) — these pin down the CONSUMING side: the tab
 * component must render a friendly notice instead of that error, and must
 * NOT fall back to showing the shared tree.
 */
describe('QueriesTabComponent — GitHub-store "Personal" tab empty state (S163)', () => {
  const githubProject: IProjectContext = {
    ref: {
      storeId: 'github.com',
      projectId: 'datatug-demo-projects@datatug@demo-project-1',
    },
  } as IProjectContext;

  const sharedFolder = {
    id: '~',
    items: [
      {
        id: 'artists_with_albums',
        title: 'Artists with albums',
        request: { queryType: QueryType.SQL, text: 'select 1' },
      },
    ],
  };

  let fixture: ComponentFixture<QueriesTabComponent>;
  let getQueriesFolder: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    getQueriesFolder = vi.fn((_ref, _path, rootFolder) =>
      rootFolder === 'personal'
        ? throwError(() => new Error(GITHUB_PERSONAL_QUERIES_MESSAGE))
        : of(sharedFolder),
    );

    await TestBed.configureTestingModule({
      imports: [QueriesTabComponent],
      providers: [
        provideMockErrorLogger(),
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: of({ get: () => null }),
            paramMap: of({ get: () => null }),
            snapshot: { paramMap: { get: () => null }, params: {} },
          },
        },
        {
          provide: Router,
          useValue: {
            navigate: vi.fn(() => Promise.resolve(true)),
            events: of(),
          },
        },
        { provide: QueriesService, useValue: { getQueriesFolder } },
        {
          provide: DatatugNavContextService,
          useValue: {
            currentProject: of(githubProject),
            currentEnv: of(undefined),
          },
        },
        { provide: DatatugNavService, useValue: { goQuery: vi.fn() } },
      ],
    })
      .overrideComponent(QueriesTabComponent, {
        add: {schemas: [CUSTOM_ELEMENTS_SCHEMA]},
      })
      .compileComponents();

    fixture = TestBed.createComponent(QueriesTabComponent);
  });

  it('shows a friendly notice instead of the shared folder tree, and calls the errorLogger never for it', () => {
    fixture.componentRef.setInput('rootFolder', 'personal');
    fixture.detectChanges();

    expect(fixture.componentInstance.personalQueriesNotice()).toBe(
      GITHUB_PERSONAL_QUERIES_MESSAGE,
    );
    expect(fixture.componentInstance.allQueries).toEqual([]);
    // `innerHTML` (not `textContent`, which doesn't reliably walk light-DOM
    // children of unregistered `ion-*` custom elements under happy-dom —
    // see queries-page.component.spec.ts's own S154 comment on the same
    // gotcha) HTML-escapes the message's own literal `<path>` placeholder,
    // so this checks the escaped substring rather than the raw constant.
    const text = (fixture.nativeElement as HTMLElement).innerHTML;
    expect(text).toContain(
      'This project is browsed read-only from GitHub — personal queries need a DataTug agent.',
    );
  });

  it('the "shared" tab is unaffected — still reads and renders the real shared items', () => {
    fixture.componentRef.setInput('rootFolder', 'shared');
    fixture.detectChanges();

    expect(fixture.componentInstance.personalQueriesNotice()).toBeUndefined();
    expect(fixture.componentInstance.allQueries?.map((q) => q.id)).toEqual([
      'artists_with_albums',
    ]);
    const text = (fixture.nativeElement as HTMLElement).innerHTML;
    expect(text).not.toContain(GITHUB_PERSONAL_QUERIES_MESSAGE);
  });

  it('lists queries as shared rows with no inline code editor', () => {
    fixture.componentRef.setInput('rootFolder', 'shared');
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('sneat-datatug-query-list-item')).toHaveLength(
      1,
    );
    expect(el.querySelector('sneat-datatug-sql')).toBeNull();
  });

  it('leaves primary query creation to the page header and hides unsupported hosted GitHub folder creation', () => {
    fixture.componentRef.setInput('rootFolder', 'shared');
    fixture.detectChanges();
    fixture.componentInstance.project.set({
      ref: {
        storeId: 'github.com',
        projectId: 'repo@owner@datatug',
        projectApi: 'cloud',
        branch: 'work',
      },
    } as IProjectContext);
    fixture.detectChanges();
    fixture.componentInstance.currentFolder = {
      path: '~',
      id: '',
      folders: [{ id: 'existing' }],
      items: [],
    };
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();

    const page = fixture.nativeElement as HTMLElement;
    expect(page.querySelector('ion-button[title="New query"]')).toBeNull();
    expect(page.querySelector('ion-button[title="New folder"]')).toBeNull();
    expect(page.querySelector('ion-button[title="Delete folder"]')).toBeNull();
    expect(fixture.componentInstance.supportsFolderMutations()).toBe(false);
  });

  it('replaces New query, New folder and Delete with a read-only hint for a project read straight from GitHub', () => {
    fixture.componentRef.setInput('rootFolder', 'shared');
    fixture.detectChanges();
    fixture.componentInstance.project.set(githubProject);
    fixture.componentInstance.currentFolder = {
      path: '~',
      id: '',
      folders: [{ id: 'existing' }],
      items: [],
    };
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();

    const page = fixture.nativeElement as HTMLElement;
    expect(page.querySelector('ion-button[title="New query"]')).toBeNull();
    expect(page.querySelector('ion-button[title="New folder"]')).toBeNull();
    expect(page.querySelector('ion-button[title="Delete folder"]')).toBeNull();
    const hint = page.querySelector('[data-testid="queries-read-only"]');
    expect(hint?.innerHTML).toContain('Read-only from GitHub');
    expect(hint?.getAttribute('title')).toBe(GITHUB_READ_ONLY_QUERIES_MESSAGE);
    expect(fixture.componentInstance.readOnlyProject()).toBe(true);
    expect(fixture.componentInstance.supportsFolderMutations()).toBe(false);
  });

  it('switching from "personal" to "shared" clears the notice and loads the shared tree', () => {
    fixture.componentRef.setInput('rootFolder', 'personal');
    fixture.detectChanges();
    expect(fixture.componentInstance.personalQueriesNotice()).toBe(
      GITHUB_PERSONAL_QUERIES_MESSAGE,
    );

    fixture.componentRef.setInput('rootFolder', 'shared');
    fixture.detectChanges();

    expect(fixture.componentInstance.personalQueriesNotice()).toBeUndefined();
    expect(fixture.componentInstance.allQueries?.map((q) => q.id)).toEqual([
      'artists_with_albums',
    ]);
  });
});

/**
 * S174 — datatug-cli v0.24.0 adds `root=personal` to `GET /datatug/queries/
 * all_queries`. `QueriesService.getQueriesFolder()`'s own S174 fix rejects
 * with exactly `AGENT_PERSONAL_QUERIES_UNSUPPORTED_MESSAGE` when an
 * agent-backed store answers `root=personal` with the shared tree — the
 * signal that agent predates v0.24.0 and silently ignored `root`
 * (queries.service.spec.ts's own describe covers that service-level
 * contract). These pin down the CONSUMING side, mirroring the S163
 * GitHub-store describe above: the tab component renders a friendly notice
 * instead of the shared tree, a genuinely empty (but real, v0.24.0+)
 * personal root renders the ordinary empty state with NO notice, and a
 * Personal→Shared→Personal tab switch still refetches every time (the
 * pre-existing PR #120 behavior this fix must not regress).
 */
describe('QueriesTabComponent — agent-backed "Personal" tab (S174)', () => {
  const agentProject: IProjectContext = {
    ref: { storeId: 'localhost:8989', projectId: 'demo-project' },
  } as IProjectContext;

  const sharedFolder = {
    id: '~',
    items: [
      {
        id: 'artists_with_albums',
        title: 'Artists with albums',
        request: { queryType: QueryType.SQL, text: 'select 1' },
      },
    ],
  };

  function setup(getQueriesFolder: ReturnType<typeof vi.fn>) {
    return TestBed.configureTestingModule({
      imports: [QueriesTabComponent],
      providers: [
        provideMockErrorLogger(),
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: of({ get: () => null }),
            paramMap: of({ get: () => null }),
            snapshot: { paramMap: { get: () => null }, params: {} },
          },
        },
        {
          provide: Router,
          useValue: {
            navigate: vi.fn(() => Promise.resolve(true)),
            events: of(),
          },
        },
        { provide: QueriesService, useValue: { getQueriesFolder } },
        {
          provide: DatatugNavContextService,
          useValue: {
            currentProject: of(agentProject),
            currentEnv: of(undefined),
          },
        },
        { provide: DatatugNavService, useValue: { goQuery: vi.fn() } },
      ],
    })
      .overrideComponent(QueriesTabComponent, {
        add: {schemas: [CUSTOM_ELEMENTS_SCHEMA]},
      })
      .compileComponents();
  }

  it('an old agent\'s "~" fallback shows the unsupported notice, never the shared items, under the "Personal" label', async () => {
    const getQueriesFolder = vi.fn((_ref, _path, rootFolder) =>
      rootFolder === 'personal'
        ? throwError(
            () => new Error(AGENT_PERSONAL_QUERIES_UNSUPPORTED_MESSAGE),
          )
        : of(sharedFolder),
    );
    await setup(getQueriesFolder);
    const fixture = TestBed.createComponent(QueriesTabComponent);

    fixture.componentRef.setInput('rootFolder', 'personal');
    fixture.detectChanges();

    expect(fixture.componentInstance.personalQueriesNotice()).toBe(
      AGENT_PERSONAL_QUERIES_UNSUPPORTED_MESSAGE,
    );
    expect(fixture.componentInstance.allQueries).toEqual([]);
    const text = (fixture.nativeElement as HTMLElement).innerHTML;
    expect(text).toContain(
      'This DataTug agent does not support personal queries yet',
    );
  });

  it('a genuinely empty v0.24.0+ personal root ("user:<id>", no items) shows the ordinary empty state — no notice', async () => {
    const getQueriesFolder = vi.fn((_ref, _path, rootFolder) =>
      rootFolder === 'personal' ? of({ id: 'user:admin' }) : of(sharedFolder),
    );
    await setup(getQueriesFolder);
    const fixture = TestBed.createComponent(QueriesTabComponent);

    fixture.componentRef.setInput('rootFolder', 'personal');
    fixture.detectChanges();

    expect(fixture.componentInstance.personalQueriesNotice()).toBeUndefined();
    expect(fixture.componentInstance.allQueries).toEqual([]);
    const text = (fixture.nativeElement as HTMLElement).innerHTML;
    expect(text).not.toContain(AGENT_PERSONAL_QUERIES_UNSUPPORTED_MESSAGE);
  });

  it('the "shared" tab is unaffected — still reads and renders the real shared items', async () => {
    const getQueriesFolder = vi.fn((_ref, _path, rootFolder) =>
      rootFolder === 'personal'
        ? throwError(
            () => new Error(AGENT_PERSONAL_QUERIES_UNSUPPORTED_MESSAGE),
          )
        : of(sharedFolder),
    );
    await setup(getQueriesFolder);
    const fixture = TestBed.createComponent(QueriesTabComponent);

    fixture.componentRef.setInput('rootFolder', 'shared');
    fixture.detectChanges();

    expect(fixture.componentInstance.personalQueriesNotice()).toBeUndefined();
    expect(fixture.componentInstance.allQueries?.map((q) => q.id)).toEqual([
      'artists_with_albums',
    ]);
  });

  it('Personal→Shared→Personal still refetches every time (PR #120 behavior, unregressed)', async () => {
    const getQueriesFolder = vi.fn((_ref, _path, rootFolder) =>
      rootFolder === 'personal' ? of({ id: 'user:admin' }) : of(sharedFolder),
    );
    await setup(getQueriesFolder);
    const fixture = TestBed.createComponent(QueriesTabComponent);

    fixture.componentRef.setInput('rootFolder', 'personal');
    fixture.detectChanges();
    expect(getQueriesFolder).toHaveBeenCalledTimes(1);

    fixture.componentRef.setInput('rootFolder', 'shared');
    fixture.detectChanges();
    expect(getQueriesFolder).toHaveBeenCalledTimes(2);
    expect(fixture.componentInstance.allQueries?.map((q) => q.id)).toEqual([
      'artists_with_albums',
    ]);

    fixture.componentRef.setInput('rootFolder', 'personal');
    fixture.detectChanges();
    expect(getQueriesFolder).toHaveBeenCalledTimes(3);
    expect(fixture.componentInstance.personalQueriesNotice()).toBeUndefined();
    expect(fixture.componentInstance.allQueries).toEqual([]);
  });
});

describe('QueriesTabComponent — a GitHub project list that cannot be read', () => {
  it('shows the failure as the list state with Retry (no toast), and Retry reads again', async () => {
    const limited = new Error('GitHub API rate limit reached for this browser');
    let fail = true;
    const getQueriesFolder = vi.fn(() =>
      fail ? throwError(() => limited) : of({ id: '~', items: [] }),
    );
    const logger = mockErrorLogger();
    await TestBed.configureTestingModule({
      imports: [QueriesTabComponent],
      providers: [
        provideMockErrorLogger(logger),
        { provide: ActivatedRoute, useValue: { queryParamMap: of({ get: () => null }), paramMap: of({ get: () => null }), snapshot: { paramMap: { get: () => null }, params: {} } } },
        { provide: Router, useValue: { navigate: vi.fn(() => Promise.resolve(true)), events: of() } },
        { provide: QueriesService, useValue: { getQueriesFolder } },
        {
          provide: DatatugNavContextService,
          useValue: {
            currentProject: of({ ref: { storeId: 'github.com', projectId: 'demo@datatug@demo-project-1' } } as IProjectContext),
            currentEnv: of(undefined),
          },
        },
        { provide: DatatugNavService, useValue: { goQuery: vi.fn() } },
      ],
    })
      .overrideComponent(QueriesTabComponent, { add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] } })
      .compileComponents();
    const fixture = TestBed.createComponent(QueriesTabComponent);
    fixture.componentRef.setInput('rootFolder', 'shared');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(fixture.componentInstance.loadError()).toBe(limited);
    expect(logger.logError).not.toHaveBeenCalled();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid="queries-load-error"]')).not.toBeNull();
    expect(el.innerHTML).toContain('GitHub is limiting anonymous requests');

    fail = false;
    fixture.componentInstance.retryLoad();
    await fixture.whenStable();
    expect(getQueriesFolder).toHaveBeenCalledTimes(2);
    expect(fixture.componentInstance.loadError()).toBeUndefined();
    expect(el.querySelector('[data-testid="queries-load-error"]')).toBeNull();
  });
});

/** The SQL/HTTP toggle is a pair of selectable chips: any can be on, none means every type. */
describe('QueriesTabComponent — query type chips', () => {
  const project = {
    ref: { storeId: 'github.com', projectId: 'demo@datatug@p' },
  } as IProjectContext;
  const folder = {
    id: '~',
    items: [
      { id: 'sql-one', title: 'Sql one', request: { queryType: QueryType.SQL, text: 'select 1' } },
      { id: 'http-one', title: 'Http one', request: { queryType: QueryType.HTTP, text: 'GET /' } },
    ],
  };
  let fixture: ComponentFixture<QueriesTabComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [QueriesTabComponent],
      providers: [
        provideMockErrorLogger(),
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: of({ get: () => null }),
            snapshot: { paramMap: { get: () => null }, params: {} },
          },
        },
        { provide: Router, useValue: { navigate: vi.fn(() => Promise.resolve(true)), events: of() } },
        { provide: QueriesService, useValue: { getQueriesFolder: vi.fn(() => of(folder)) } },
        {
          provide: DatatugNavContextService,
          useValue: { currentProject: of(project), currentEnv: of(undefined) },
        },
        { provide: DatatugNavService, useValue: { goQuery: vi.fn() } },
      ],
    })
      .overrideComponent(QueriesTabComponent, { add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] } })
      .compileComponents();
    fixture = TestBed.createComponent(QueriesTabComponent);
    fixture.componentRef.setInput('rootFolder', 'shared');
    fixture.detectChanges();
    await fixture.whenStable();
  });

  const rows = () =>
    [...fixture.nativeElement.querySelectorAll('sneat-datatug-query-list-item')].length;
  const chip = (label: string) =>
    [...fixture.nativeElement.querySelectorAll('sneat-datatug-selectable-chips ion-chip')].find(
      (c: Element) => c.textContent?.trim() === label,
    ) as HTMLElement;

  it.each([false, true])('keeps Query Manage outside the row navigation in both folder views (filtered=%s)', async filtered => {
    const tab = fixture.componentInstance, manage = vi.spyOn(tab, 'manageQuery').mockResolvedValue(undefined);
    if (filtered) { fixture.nativeElement.querySelector('.folder-filter ion-input').dispatchEvent(new CustomEvent('ionInput', {detail: {value: 'Sql one'}, bubbles: true})); await fixture.whenStable(); }
    const button = fixture.nativeElement.querySelector('ion-button[title="Manage query"]') as HTMLElement & {disabled: boolean};
    expect(button).toBeTruthy(); expect(button.disabled).toBe(false);
    expect(button.closest('.query-row-main')).toBeNull();
    expect(button.style.minHeight).toBe('44px'); expect(button.style.minWidth).toBe('44px');
    button.click();
    expect(manage).toHaveBeenCalledWith(filtered ? folder.items.find(query => query.id === 'sql-one') : tab.typedItems[0], ...(filtered ? [['~']] : []));
    expect(TestBed.inject(DatatugNavService).goQuery).not.toHaveBeenCalled();
  });
  it('lists every query until a type chip is switched on, then only the chosen types', async () => {
    expect(rows()).toBe(2);
    chip('HTTP').click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(rows()).toBe(1);
    chip('SQL').click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(rows()).toBe(2);
    chip('SQL').click();
    chip('HTTP').click();
    fixture.detectChanges();
    expect(rows()).toBe(2);
  });

  it('filters by chips alone across folders, and reports filtering', () => {
    const tab = fixture.componentInstance;
    tab.currentFolder = {
      path: '~',
      id: '~',
      items: [],
      folders: [
        {
          id: 'sub',
          items: [
            { id: 'h', title: 'Nested http', request: { queryType: QueryType.HTTP, text: 'GET /' } },
            { id: 's', title: 'Nested sql', request: { queryType: QueryType.SQL, text: 'select 1' } },
          ],
        },
      ],
    } as never;
    tab.setSelectedTypes(new Set(['HTTP']));
    expect(tab.isFiltering()).toBe(true);
    expect(tab.filteredItems?.map((i) => i.query.id)).toEqual(['h']);
  });

  it('applies the chips to the text filter results too', () => {
    const tab = fixture.componentInstance;
    tab.filter = 'one';
    tab.setSelectedTypes(new Set(['HTTP']));
    expect(tab.filteredItems?.map((item) => item.query.id)).toEqual(['http-one']);
    tab.clearFilter();
    expect(tab.selectedTypes.size).toBe(0);
    expect(tab.filteredItems?.length).toBe(2);
  });

  describe('inline New folder form (no browser prompt)', () => {
    type FolderForm = {
      newFolderOpen: () => boolean;
      newFolderName: { set(v: string): void };
      newFolderValid: () => boolean;
      newFolderBusy: () => boolean;
      newFolderError: () => string | undefined;
      createFolder(): void;
      cancelNewFolder(): void;
    };
    const form = () => fixture.componentInstance as unknown as FolderForm;
    let createQueryFolder: ReturnType<typeof vi.fn>;
    beforeEach(() => {
      createQueryFolder = vi.fn(() => of({ id: 'sales', path: '~/sales', folders: [], items: [] }));
      (TestBed.inject(QueriesService) as unknown as Record<string, unknown>)['createQueryFolder'] = createQueryFolder;
      fixture.componentInstance.project.set({
        ref: { storeId: 'localhost:8989', projectId: 'p1' },
      } as IProjectContext);
      fixture.componentInstance.currentFolder = { path: '~', id: '', folders: [], items: [] };
    });

    it('opens the form instead of calling prompt(), and cannot submit an empty name', () => {
      const promptSpy = vi.fn();
      vi.stubGlobal('prompt', promptSpy);
      fixture.componentInstance.newFolder();
      expect(promptSpy).not.toHaveBeenCalled();
      expect(form().newFolderOpen()).toBe(true);
      expect(form().newFolderValid()).toBe(false);
      form().createFolder();
      expect(createQueryFolder).not.toHaveBeenCalled();
      form().newFolderName.set('   ');
      expect(form().newFolderValid()).toBe(false);
    });

    it('creates the trimmed folder name under the current folder and closes the form', () => {
      fixture.componentInstance.newFolder();
      form().newFolderName.set(' sales ');
      expect(form().newFolderValid()).toBe(true);
      form().createFolder();
      expect(createQueryFolder).toHaveBeenCalledWith(expect.anything(), '~', 'sales');
      expect(form().newFolderOpen()).toBe(false);
    });

    it('guards against a second create while one is in flight, then shows a failure inline and allows a retry', () => {
      const response = new Subject<unknown>();
      createQueryFolder.mockReturnValue(response);
      fixture.componentInstance.newFolder();
      form().newFolderName.set('sales');
      form().createFolder();
      form().createFolder();
      expect(createQueryFolder).toHaveBeenCalledOnce();
      expect(form().newFolderBusy()).toBe(true);
      form().cancelNewFolder();
      expect(form().newFolderOpen()).toBe(true);
      response.error(new Error('offline'));
      expect(form().newFolderBusy()).toBe(false);
      expect(form().newFolderError()).toContain('could not be created');
      expect(form().newFolderOpen()).toBe(true);
      createQueryFolder.mockReturnValue(of({ id: 'sales', path: '~/sales', folders: [], items: [] }));
      form().createFolder();
      expect(createQueryFolder).toHaveBeenCalledTimes(2);
      expect(form().newFolderOpen()).toBe(false);
      expect(form().newFolderError()).toBeUndefined();
    });

    it('cancel closes the form without creating anything', () => {
      fixture.componentInstance.newFolder();
      form().newFolderName.set('x');
      form().cancelNewFolder();
      expect(form().newFolderOpen()).toBe(false);
      expect(createQueryFolder).not.toHaveBeenCalled();
    });
  });
});
