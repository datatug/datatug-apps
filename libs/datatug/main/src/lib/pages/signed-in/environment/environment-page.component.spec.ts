import { CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { ErrorLogger } from '@sneat/core';
import { BehaviorSubject, Subject } from 'rxjs';
import { EnvironmentPageComponent } from './environment-page.component';
import { EnvironmentService } from '../../../services/unsorted/environment.service';
import { DatatugNavContextService } from '../../../services/nav/datatug-nav-context.service';
import { DatatugNavService } from '../../../services/nav/datatug-nav.service';
import { IEnvironmentSummary } from '../../../models/definition/environments';
import { ProjectLifecycleService, ProjectLifecycleResult } from '../../../project/lifecycle/project-lifecycle.service';
import { SneatAuthStateService } from '@sneat/auth-core';
import { AgentContextService } from '@sneat/datatug-semantic';
import { IProjectContext } from '../../../nav/nav-models';
import { ProjectMutationService } from '../../../services/project/project-mutation.service';
import { ModalController } from '@ionic/angular';
import { ProjectForkDialogComponent } from '../../../project/new-project/project-fork-dialog.component';
import { ProjectService } from '../../../services/project/project.service';
import { IProjectSummary } from '../../../models/definition/project';

const project = { ref: { storeId: 'github.com', projectId: 'r@o@', branch: 'main' } };
describe('EnvironmentPage', () => {
  let fixture: ComponentFixture<EnvironmentPageComponent>;
  let summary: Subject<IEnvironmentSummary>;
  let params: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  let currentProject: BehaviorSubject<IProjectContext>;
  let getSummary: ReturnType<typeof vi.fn>;
  const goCatalog = vi.fn();
  const goProject = vi.fn();
  const goDatabase = vi.fn();
  const lifecycle = {manage: vi.fn<(...args: unknown[]) => Promise<ProjectLifecycleResult | undefined>>()};
  let account: BehaviorSubject<{status: string; user: {uid: string}}>;
  const security = signal('session-1');
  const allow = vi.fn();
  const createModal = vi.fn();
  let metadata: Subject<IProjectSummary | undefined>;
  beforeEach(async () => {
    summary = new Subject();
    metadata = new Subject();
    currentProject = new BehaviorSubject<IProjectContext>(project);
    params = new BehaviorSubject(convertToParamMap({ environmentId: 'QA' }));
    getSummary = vi.fn(() => summary);
    account = new BehaviorSubject({status: 'authenticated', user: {uid: 'actor-1'}});
    security.set('session-1');
    goCatalog.mockClear();
    goProject.mockClear();
    goDatabase.mockClear();
    lifecycle.manage.mockReset().mockResolvedValue(undefined);
    allow.mockReset().mockResolvedValue(false); createModal.mockReset();
    await TestBed.configureTestingModule({
      imports: [EnvironmentPageComponent],
      providers: [
        { provide: ActivatedRoute, useValue: { paramMap: params } },
        {
          provide: EnvironmentService,
          useValue: { getEnvSummary: getSummary },
        },
        {
          provide: DatatugNavContextService,
          useValue: { currentProject },
        },
        { provide: DatatugNavService, useValue: { goCatalog, goProject, goDatabase } },
        { provide: ProjectLifecycleService, useValue: lifecycle },
        {provide: ProjectMutationService, useValue: {allow}},
        {provide: ModalController, useValue: {create: createModal}},
        {provide: ProjectService, useValue: {getSummary: () => metadata}},
        { provide: SneatAuthStateService, useValue: {authState: account} },
        { provide: AgentContextService, useValue: {contextFor: () => ({securityContextId: security})} },
        { provide: ErrorLogger, useValue: { logError: vi.fn() } },
      ],
    })
      .overrideComponent(EnvironmentPageComponent, {
        set: { imports: [], schemas: [CUSTOM_ELEMENTS_SCHEMA] },
      })
      .compileComponents();
    fixture = TestBed.createComponent(EnvironmentPageComponent);
    fixture.detectChanges();
  });

  it.each([
    ['public', 'github.com', 'public-project@owner@'],
    ['private', 'github', 'private-project@owner@nested'],
  ])('opens the existing native Fork once for any %s GitHub project even when the demo gate allows writes', async (_visibility, storeId, projectId) => {
    const selected = {ref: {storeId, projectId, branch: 'main'}};
    currentProject.next(selected); await fixture.whenStable();
    summary.next({id: 'QA', title: 'QA'}); await fixture.whenStable();
    const page = fixture.componentInstance as unknown as {addConnection(): Promise<void>};
    const button = fixture.nativeElement.querySelector('ion-button[title="Add connection"]');
    expect(button).toBeTruthy();
    expect(button.shadowRoot.querySelector('button').getAttribute('aria-label')).toBe('Add connection');
    allow.mockResolvedValue(true);
    let finish!: (value: {data?: {refresh?: boolean}}) => void;
    const modal = {present: vi.fn(async () => undefined), dismiss: vi.fn(async () => true), remove: vi.fn(), onDidDismiss: () => new Promise(resolve => {finish = resolve;})};
    createModal.mockResolvedValue(modal);
    const first = page.addConnection(); await vi.waitFor(() => expect(modal.present).toHaveBeenCalledOnce());
    await page.addConnection();
    expect(createModal).toHaveBeenCalledExactlyOnceWith({id: 'project-fork-dialog', component: ProjectForkDialogComponent, componentProps: {projectRef: selected.ref, action: 'Add connection', scopeCurrent: expect.any(Function)}});
    expect(allow).not.toHaveBeenCalled();
    const calls = getSummary.mock.calls.length;
    finish({data: {refresh: true}}); await first; await fixture.whenStable();
    expect(getSummary).toHaveBeenCalledTimes(calls);
  });
  it.each(['account', 'project'] as const)('does not present a stale GitHub Fork after %s changes during modal creation', async kind => {
    summary.next({id: 'QA', title: 'QA'}); await fixture.whenStable();
    let created!: (value: unknown) => void;
    createModal.mockImplementation(() => new Promise(resolve => {created = resolve;}));
    const opened = (fixture.componentInstance as unknown as {addConnection(): Promise<void>}).addConnection();
    await vi.waitFor(() => expect(createModal).toHaveBeenCalledOnce());
    if (kind === 'account') account.next({status: 'authenticated', user: {uid: 'replacement'}});
    else currentProject.next({ref: {...project.ref, projectId: 'other@owner@'}});
    const modal = {present: vi.fn(), remove: vi.fn()}; created(modal); await opened;
    expect(modal.present).not.toHaveBeenCalled(); expect(modal.remove).toHaveBeenCalledOnce();
  });
  it('dismisses an open GitHub Fork after its account scope changes', async () => {
    summary.next({id: 'QA', title: 'QA'}); await fixture.whenStable();
    let finish!: (value: unknown) => void;
    const modal = {present: vi.fn(async () => undefined), dismiss: vi.fn(async () => true), remove: vi.fn(), onDidDismiss: () => new Promise(resolve => {finish = resolve;})};
    createModal.mockResolvedValue(modal);
    const opened = (fixture.componentInstance as unknown as {addConnection(): Promise<void>}).addConnection();
    await vi.waitFor(() => expect(modal.present).toHaveBeenCalledOnce());
    account.next({status: 'authenticated', user: {uid: 'replacement'}}); await fixture.whenStable();
    expect(modal.dismiss).toHaveBeenCalledWith(undefined, 'scope-changed'); finish({}); await opened;
  });
  it('binds Add connection to the loaded environment, refreshes that environment on acknowledgement and blocks stale re-entry', async () => {
    const native = {ref: {storeId: 'http-localhost:8989', projectId: 'demo'}};
    currentProject.next(native); await fixture.whenStable();
    summary.next({id: 'QA', title: 'QA'}); await fixture.whenStable();
    let finish!: (value: {data?: {refresh?: boolean}}) => void;
    const modal = {present: vi.fn(async () => undefined), dismiss: vi.fn(async () => true), remove: vi.fn(), onDidDismiss: () => new Promise(resolve => {finish = resolve;})};
    createModal.mockResolvedValue(modal); allow.mockResolvedValue(true);
    const page = fixture.componentInstance as unknown as {addConnection(): Promise<void>};
    const added = page.addConnection(); await vi.waitFor(() => expect(modal.present).toHaveBeenCalledOnce());
    const options = createModal.mock.calls[0][0];
    expect(options.componentProps.environmentId).toBe('QA'); expect(options.componentProps.projectRef).toBe(native.ref);
    const calls = getSummary.mock.calls.length;
    currentProject.next({...native, brief: {title: 'Updated title'}});
    await fixture.whenStable();
    expect(getSummary).toHaveBeenCalledTimes(calls);
    expect(options.componentProps.scopeCurrent()).toBe(true);
    expect(modal.dismiss).not.toHaveBeenCalled();
    finish({data: {refresh: true}}); await added; await fixture.whenStable();
    expect(getSummary.mock.calls.length).toBe(calls + 1);
    await page.addConnection(); expect(createModal).toHaveBeenCalledOnce();
  });
  it('does not open Add connection using an old account read before effects run', async () => {
    summary.next({id: 'QA', title: 'QA'}); await fixture.whenStable();
    account.next({status: 'authenticated', user: {uid: 'other'}});
    await (fixture.componentInstance as unknown as {addConnection(): Promise<void>}).addConnection();
    expect(allow).not.toHaveBeenCalled(); expect(createModal).not.toHaveBeenCalled();
  });

  it('loads a cold deep link and renders an async summary without another detectChanges', async () => {
    expect(getSummary).toHaveBeenCalledWith(project.ref, 'QA', true);
    summary.next({
      id: 'QA',
      title: 'QA',
      editionConnections: ['chinook-postgresql'],
      presentation: {
        label: 'Acceptance',
        tone: 'warning',
        icon: 'flask-outline',
      },
    });
    metadata.next({id: 'project', title: 'Project', access: 'public', databases: []});
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Acceptance');
    expect(el.textContent).toContain('Use caution');
    expect(el.textContent).toContain('chinook-postgresql');
    expect(el.textContent).toContain('alone does not enable browser query execution');
    expect(el.textContent).not.toContain('Sign in');
    expect(
      el.querySelectorAll('[data-testid="edition-assignment"]'),
    ).toHaveLength(1);
  });

  it('keeps catalog navigation in the loaded environment', async () => {
    summary.next({
      id: 'QA',
      title: 'QA',
      dbServers: [
        {
          id: 'sqlite',
          driver: 'sqlite3',
          host: '',
          catalogs: ['chinook-local'],
        },
      ],
    });
    await fixture.whenStable();
    (
      fixture.nativeElement.querySelector(
        '[data-testid="environment-catalog"]',
      ) as HTMLElement
    ).click();
    expect(goCatalog).toHaveBeenCalledWith(project, 'QA', 'chinook-local');
  });

  it('links only an exact configured database assignment and fences old links before account effects', async () => {
    const database = {id: 'music', title: 'Public music', connectionId: 'music-source', ovdb: {baseUrl: 'https://public.example', databaseId: 'remote'}};
    summary.next({id: 'QA', title: 'QA', editionConnections: ['music-source', 'legacy']});
    metadata.next({id: 'project', title: 'Project', access: 'public', databases: [database]});
    await fixture.whenStable();
    const page = fixture.componentInstance as unknown as {databaseForConnection(id: string): typeof database | undefined; databaseHref(item: typeof database): string | undefined; openDatabase(event: Event, item: typeof database): void};
    expect(page.databaseForConnection('music-source')).toBe(database);
    expect(page.databaseForConnection('not-assigned')).toBeUndefined();
    expect(page.databaseHref(database)).toContain('/database/music');
    page.openDatabase(new Event('click'), database);
    expect(goDatabase).toHaveBeenCalledWith(project, 'music');
    expect(fixture.nativeElement.textContent).toContain('Browse tables and start a query');
    expect(fixture.nativeElement.textContent).toContain('alone does not enable browser query execution');
    goDatabase.mockClear(); account.next({status: 'authenticated', user: {uid: 'other'}});
    page.openDatabase(new Event('click'), database);
    expect(goDatabase).not.toHaveBeenCalled(); expect(page.databaseHref(database)).toBeUndefined();
  });

  it('does not guess a database when two definitions claim the same connection', async () => {
    const ovdb = {baseUrl: 'https://public.example', databaseId: 'remote'};
    summary.next({id: 'QA', title: 'QA', editionConnections: ['shared-source']});
    metadata.next({id: 'project', title: 'Project', access: 'public', databases: [{id: 'one', connectionId: 'shared-source', ovdb}, {id: 'two', connectionId: 'shared-source', ovdb}]});
    await fixture.whenStable();
    const page = fixture.componentInstance as unknown as {databaseForConnection(id: string): unknown};
    expect(page.databaseForConnection('shared-source')).toBeUndefined();
    expect(goProject).not.toHaveBeenCalled();
  });

  it('cancels the old environment request when the route changes', async () => {
    const previous = summary;
    summary = new Subject();
    params.next(convertToParamMap({ environmentId: 'UAT' }));
    previous.next({ id: 'QA', title: 'Stale QA' });
    await fixture.whenStable();
    summary.next({ id: 'UAT', title: 'UAT' });
    await fixture.whenStable();
    expect(fixture.componentInstance.env()?.id).toBe('UAT');
    expect(fixture.nativeElement.textContent).not.toContain('Stale QA');
    expect(fixture.nativeElement.textContent).toContain('No data connections');
  });

  it.each([
    { branch: 'release' },
    { spaceID: 'space-b' },
    { projectApi: 'cloud' as const },
  ])('reloads when only the project ref changes: %j', async (change) => {
    currentProject.next({ ref: { ...project.ref, ...change } });
    await fixture.whenStable();
    expect(getSummary).toHaveBeenLastCalledWith(
      { ...project.ref, ...change },
      'QA',
      true,
    );
    expect(getSummary).toHaveBeenCalledTimes(2);
    expect(fixture.componentInstance.project()?.ref).toEqual({
      ...project.ref,
      ...change,
    });
  });

  it('replaces loading with an explicit error', async () => {
    summary.error(new Error('unavailable'));
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain(
      'Could not load this environment',
    );
    expect(fixture.nativeElement.querySelector('ion-skeleton-text')).toBeNull();
  });

  it('reviews the exact loaded environment and returns to its list after archive', async () => {
    const page = fixture.componentInstance as unknown as {manageEnvironment(): Promise<void>};
    await page.manageEnvironment(); expect(lifecycle.manage).not.toHaveBeenCalled();
    summary.next({id: 'QA', title: 'QA'}); await fixture.whenStable();
    lifecycle.manage.mockResolvedValue({refresh: true, action: 'archive'});
    await page.manageEnvironment();
    expect(lifecycle.manage).toHaveBeenCalledWith(project.ref, {kind: 'environment', id: 'QA'}, expect.any(String), expect.objectContaining({environment: 'QA', scopeCurrent: expect.any(Function)}));
    expect(goProject).toHaveBeenCalledWith(project, 'environments', {replaceUrl: true});
  });

  it('discards a pending lifecycle result after the route changes', async () => {
    summary.next({id: 'QA', title: 'QA'}); await fixture.whenStable();
    let finish!: (result: ProjectLifecycleResult) => void;
    lifecycle.manage.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const page = fixture.componentInstance as unknown as {manageEnvironment(): Promise<void>};
    const pending = page.manageEnvironment();
    params.next(convertToParamMap({environmentId: 'UAT'}));
    finish({refresh: true, action: 'delete'}); await pending;
    expect(goProject).not.toHaveBeenCalled();
    const options = lifecycle.manage.mock.calls[0][3] as {scopeCurrent(): boolean};
    expect(options.scopeCurrent()).toBe(false);
  });

  it.each(['account', 'status', 'agent session'])('requires a new successful read after %s changes', async mode => {
    currentProject.next({ref: {storeId: 'http-localhost:8989', projectId: 'demo'}});
    await fixture.whenStable();
    summary.next({id: 'QA', title: 'Old account data'}); await fixture.whenStable();
    const calls = getSummary.mock.calls.length;
    const oldResponse = summary;
    summary = new Subject();
    if (mode === 'account') account.next({status: 'authenticated', user: {uid: 'actor-2'}});
    else if (mode === 'status') account.next({status: 'signed-out', user: {uid: 'actor-1'}});
    else security.set('session-2');
    const page = fixture.componentInstance as unknown as {manageEnvironment(): Promise<void>};
    await page.manageEnvironment();
    expect(lifecycle.manage).not.toHaveBeenCalled();
    oldResponse.next({id: 'QA', title: 'Stale response'});
    await fixture.whenStable();
    expect(getSummary).toHaveBeenCalledTimes(calls + 1);
    expect(fixture.componentInstance.env()).toBeUndefined();
    summary.next({id: 'QA', title: 'Current account data'}); await fixture.whenStable();
    await page.manageEnvironment(); expect(lifecycle.manage).toHaveBeenCalledOnce();
  });

  it('retries a failed environment read without leaving the current project', async () => {
    summary.error(new Error('temporarily unavailable')); await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Retry');
    summary = new Subject();
    (fixture.componentInstance as unknown as {retry(): void}).retry();
    await fixture.whenStable(); summary.next({id: 'QA', title: 'Recovered'}); await fixture.whenStable();
    expect(fixture.componentInstance.env()?.title).toBe('Recovered');
    expect(fixture.componentInstance.error()).toBe(false);
    expect(goProject).not.toHaveBeenCalled();
  });
});
