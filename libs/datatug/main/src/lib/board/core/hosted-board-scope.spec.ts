import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
} from '@angular/router';
import { BehaviorSubject, Subject, of, throwError } from 'rxjs';
import { SneatAuthStateService } from '@sneat/auth-core';
import { AgentContextService } from '@sneat/datatug-semantic';
import { DatatugNavContextService } from '../../services/nav/datatug-nav-context.service';
import { HttpErrorResponse } from '@angular/common/http';
import { DetectiveClientService } from '../../detective/detective-client.service';
import { ProjectEnvironmentStateService } from '../../services/project/project-environment-state.service';
import { ProjectQueryApiService } from '../../services/project/project-query-api.service';
import { emitAuthTokenRefresh } from '../../testing/firebase-auth-sequences.spec-helper';
import { HostedBoardScope, hostedBoardAccessError } from './hosted-board-scope';
@Component({
  template:
    '<p>{{scope.loading() ? "Loading" : scope.admitted() ? "Admitted" : "Choose environment"}}</p>',
  providers: [HostedBoardScope],
})
class ScopeHost {
  readonly scope = inject(HostedBoardScope);
}
describe('HostedBoardScope current admission', () => {
  it('requires an explicit environment and current native capability, and ignores delayed data after sign-out', async () => {
    const auth = new BehaviorSubject<unknown>({
      status: 'authenticated',
      user: { uid: 'sarah' },
    });
    const project = new BehaviorSubject({
      ref: { storeId: 'firestore', spaceID: 'space', projectId: 'training' },
      summary: { id: 'training' },
    });
    const params = new BehaviorSubject(convertToParamMap({}));
    const response = new Subject<unknown>();
    const client = { state: vi.fn(() => response) };
    await TestBed.configureTestingModule({
      imports: [ScopeHost],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: params,
            snapshot: { queryParamMap: params.value },
          },
        },
        {
          provide: DatatugNavContextService,
          useValue: {
            currentProject: project,
            currentEnv: new BehaviorSubject(undefined),
          },
        },
        { provide: SneatAuthStateService, useValue: { authState: auth } },
        { provide: AgentContextService, useValue: {} },
        { provide: DetectiveClientService, useValue: client },
      ],
    }).compileComponents();
    const f = TestBed.createComponent(ScopeHost);
    f.detectChanges();
    await f.whenStable();
    await vi.waitFor(() => expect(client.state).toHaveBeenCalledTimes(1));
    response.next({
      environments: ['demo'],
      capabilities: { canRead: true, canWrite: false },
    });
    response.complete();
    await f.whenStable();
    await vi.waitFor(() =>
      expect(f.nativeElement.textContent).toContain('Choose environment'),
    );
    expect(f.componentInstance.scope.environment()).toBe('');
    params.next(convertToParamMap({ environment: 'demo' }));
    await f.whenStable();
    await vi.waitFor(() =>
      expect(f.nativeElement.textContent).toContain('Admitted'),
    );
    expect(f.componentInstance.scope.canWrite()).toBe(false);
    const late = new Subject<unknown>();
    client.state.mockReturnValueOnce(late);
    f.componentInstance.scope.refresh();
    await f.whenStable();
    auth.next({ status: 'notAuthenticated' });
    await f.whenStable();
    late.next({
      environments: ['demo'],
      capabilities: { canRead: true, canWrite: true },
    });
    late.complete();
    await f.whenStable();
    expect(f.componentInstance.scope.state()).toBeUndefined();
    expect(f.componentInstance.scope.canWrite()).toBe(false);
    expect(f.nativeElement.textContent).toContain('Choose environment');
  });
  afterEach(() => TestBed.resetTestingModule());
});

describe('HostedBoardScope on a DataTug Cloud project', () => {
  const ref = { storeId: 'firestore', spaceID: 'space', projectId: 'p1' };
  async function setUp(
    summary?: { id: string; dedicatedSpace?: boolean },
    summaryFailed = false,
  ) {
    const detective = new Subject<unknown>();
    const project = new BehaviorSubject<unknown>({
      ref,
      ...(summary ? { summary } : {}),
      ...(summaryFailed ? { summaryFailed: true } : {}),
    });
    const params = new BehaviorSubject(
      convertToParamMap({ environment: 'dev' }),
    );
    const environments = new Subject<unknown>();
    const capabilities = new Subject<unknown>();
    const client = { state: vi.fn(() => detective) };
    const environmentState = { read: vi.fn(() => environments) };
    const queryApi = { capabilities: vi.fn(() => capabilities) };
    await TestBed.configureTestingModule({
      imports: [ScopeHost],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: params,
            snapshot: { queryParamMap: params.value },
          },
        },
        {
          provide: DatatugNavContextService,
          useValue: {
            currentProject: project,
            currentEnv: new BehaviorSubject(undefined),
          },
        },
        {
          provide: SneatAuthStateService,
          useValue: {
            authState: new BehaviorSubject({
              status: 'authenticated',
              user: { uid: 'owner' },
            }),
          },
        },
        { provide: AgentContextService, useValue: {} },
        { provide: DetectiveClientService, useValue: client },
        { provide: ProjectEnvironmentStateService, useValue: environmentState },
        { provide: ProjectQueryApiService, useValue: queryApi },
      ],
    }).compileComponents();
    const f = TestBed.createComponent(ScopeHost);
    f.detectChanges();
    await f.whenStable();
    return {
      f,
      project,
      client,
      detective,
      environmentState,
      queryApi,
      environments,
      capabilities,
    };
  }

  it('admits through environments/state and projects/capabilities, never detective/state', async () => {
    const t = await setUp({ id: 'p1', dedicatedSpace: true });
    await vi.waitFor(() =>
      expect(t.environmentState.read).toHaveBeenCalledTimes(1),
    );
    expect(t.environmentState.read).toHaveBeenCalledWith(ref);
    expect(t.queryApi.capabilities).toHaveBeenCalledWith(ref);
    expect(t.client.state).not.toHaveBeenCalled();
    expect(t.f.nativeElement.textContent).toContain('Loading');
    // Both answers arrive after the first render: the template follows with no manual detectChanges().
    t.environments.next({ environments: [{ id: 'dev' }, { id: 'prod' }] });
    t.environments.complete();
    t.capabilities.next({ queryRead: true, querySave: true });
    t.capabilities.complete();
    await t.f.whenStable();
    await vi.waitFor(() =>
      expect(t.f.nativeElement.textContent).toContain('Admitted'),
    );
    const scope = t.f.componentInstance.scope;
    expect(scope.cloudProject()).toBe(true);
    expect(scope.environments()).toEqual(['dev', 'prod']);
    expect(scope.canWrite()).toBe(true);
  });

  it('is read-only when DataTug Cloud does not grant querySave', async () => {
    const t = await setUp({ id: 'p1', dedicatedSpace: true });
    await vi.waitFor(() => expect(t.queryApi.capabilities).toHaveBeenCalled());
    t.environments.next({ environments: [{ id: 'dev' }] });
    t.environments.complete();
    t.capabilities.next({ queryRead: true, querySave: false });
    t.capabilities.complete();
    await t.f.whenStable();
    await vi.waitFor(() =>
      expect(t.f.componentInstance.scope.admitted()).toBe(true),
    );
    expect(t.f.componentInstance.scope.canWrite()).toBe(false);
  });

  it('names DataTug Cloud and its refusal when a Cloud read is refused', async () => {
    const t = await setUp({ id: 'p1', dedicatedSpace: true });
    await vi.waitFor(() => expect(t.environmentState.read).toHaveBeenCalled());
    t.environments.error(
      new HttpErrorResponse({
        status: 403,
        url: 'http://127.0.0.1:8090/v0/datatug/environments/state',
        error: { error: { code: 'project_denied' } },
      }),
    );
    await t.f.whenStable();
    await vi.waitFor(() =>
      expect(t.f.componentInstance.scope.error()).toBe(
        "DataTug Cloud refused access to this project's boards (HTTP 403 project_denied).",
      ),
    );
    expect(t.f.componentInstance.scope.admitted()).toBe(false);
  });

  it('makes no request while the summary is pending, then reads only Cloud endpoints when it names a Cloud project', async () => {
    const t = await setUp();
    await t.f.whenStable();
    expect(t.client.state).not.toHaveBeenCalled();
    expect(t.environmentState.read).not.toHaveBeenCalled();
    expect(t.queryApi.capabilities).not.toHaveBeenCalled();
    expect(t.f.nativeElement.textContent).toContain('Loading');
    expect(t.f.componentInstance.scope.error()).toBe('');
    t.project.next({ ref, summary: { id: 'p1', dedicatedSpace: true } });
    await t.f.whenStable();
    await vi.waitFor(() =>
      expect(t.environmentState.read).toHaveBeenCalledTimes(1),
    );
    expect(t.client.state).not.toHaveBeenCalled();
  });

  it('takes the Detective admission only when the summary explicitly lacks dedicatedSpace', async () => {
    const t = await setUp({ id: 'p1' });
    await vi.waitFor(() => expect(t.client.state).toHaveBeenCalledTimes(1));
    expect(t.environmentState.read).not.toHaveBeenCalled();
    expect(t.f.componentInstance.scope.cloudProject()).toBe(false);
  });

  it('shows a neutral error, not the Detective words, when the summary cannot be read', async () => {
    const t = await setUp(undefined, true);
    await t.f.whenStable();
    await vi.waitFor(() =>
      expect(t.f.componentInstance.scope.error()).toBe(
        "Could not open this project's boards. Check your connection and reload the page.",
      ),
    );
    expect(t.f.componentInstance.scope.error()).not.toContain('Detective');
    expect(t.f.componentInstance.scope.loading()).toBe(false);
    expect(t.client.state).not.toHaveBeenCalled();
    expect(t.environmentState.read).not.toHaveBeenCalled();
  });

  it('discards a late Detective answer after the summary switches the project to Cloud', async () => {
    const t = await setUp({ id: 'p1' });
    await vi.waitFor(() => expect(t.client.state).toHaveBeenCalledTimes(1));
    t.project.next({ ref, summary: { id: 'p1', dedicatedSpace: true } });
    await t.f.whenStable();
    await vi.waitFor(() =>
      expect(t.environmentState.read).toHaveBeenCalledTimes(1),
    );
    t.detective.next({
      environments: ['dev'],
      capabilities: { canRead: true, canWrite: true },
    });
    t.detective.complete();
    await t.f.whenStable();
    expect(t.f.componentInstance.scope.state()).toBeUndefined();
    expect(t.f.componentInstance.scope.admitted()).toBe(false);
    expect(t.f.nativeElement.textContent).toContain('Loading');
  });

  it('discards a late Detective error after the summary switches the project to Cloud', async () => {
    const t = await setUp({ id: 'p1' });
    await vi.waitFor(() => expect(t.client.state).toHaveBeenCalledTimes(1));
    t.project.next({ ref, summary: { id: 'p1', dedicatedSpace: true } });
    await t.f.whenStable();
    await vi.waitFor(() =>
      expect(t.environmentState.read).toHaveBeenCalledTimes(1),
    );
    t.detective.error(new HttpErrorResponse({ status: 403 }));
    await t.f.whenStable();
    expect(t.f.componentInstance.scope.error()).toBe('');
    expect(t.f.nativeElement.textContent).toContain('Loading');
  });
});

describe('HostedBoardScope across an auth token refresh (real SharedProjectSummaryService)', () => {
  const ref = { storeId: 'firestore', spaceID: 'space', projectId: 'p1' };

  async function setUp() {
    const { SharedProjectSummaryService } = await import(
      '../../services/project/shared-project-summary.service'
    );
    const { DatatugStoreFirestoreService } = await import(
      '../../services/repo/datatug-store.service.firestore'
    );
    const auth = new BehaviorSubject<unknown>({
      status: 'authenticated',
      user: { uid: 'owner' },
      token: 't1',
    });
    const summary = {
      id: 'p1',
      title: 'P',
      access: 'protected',
      dedicatedSpace: true,
    };
    // The first read answers at once; later reads (a token refresh, another user) stay open until the test answers.
    const reads: Subject<unknown>[] = [];
    const firestore = vi.fn(() => {
      const read =
        reads.length === 0
          ? new BehaviorSubject<unknown>(summary)
          : new Subject<unknown>();
      reads.push(read);
      return read;
    });
    const project = new BehaviorSubject<unknown>({ ref });
    const environmentState = {
      read: vi.fn(() => of({ environments: [{ id: 'dev' }] })),
    };
    const queryApi = {
      capabilities: vi.fn(() => of({ queryRead: true, querySave: true })),
      summary: vi.fn(() => throwError(() => ({ status: 500 }))),
    };
    await TestBed.configureTestingModule({
      imports: [ScopeHost],
      providers: [
        provideRouter([]),
        SharedProjectSummaryService,
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap: new BehaviorSubject(
              convertToParamMap({ environment: 'dev' }),
            ),
            snapshot: { queryParamMap: convertToParamMap({ environment: 'dev' }) },
          },
        },
        {
          provide: DatatugNavContextService,
          useValue: {
            currentProject: project,
            currentEnv: new BehaviorSubject(undefined),
          },
        },
        { provide: SneatAuthStateService, useValue: { authState: auth } },
        { provide: AgentContextService, useValue: {} },
        { provide: DetectiveClientService, useValue: { state: vi.fn() } },
        {
          provide: DatatugStoreFirestoreService,
          useValue: { getSharedProjectSummary: firestore },
        },
        { provide: ProjectEnvironmentStateService, useValue: environmentState },
        { provide: ProjectQueryApiService, useValue: queryApi },
      ],
    }).compileComponents();
    // The navigation context publishes the project with the status of its summary, as the real service does.
    TestBed.inject(SharedProjectSummaryService)
      .watchStatus(ref)
      .subscribe((state) =>
        project.next(
          state.status === 'ready' ? { ref, summary: state.summary } : { ref },
        ),
      );
    const f = TestBed.createComponent(ScopeHost);
    f.detectChanges();
    await f.whenStable();
    return { f, auth, reads, summary, environmentState, queryApi };
  }

  afterEach(() => TestBed.resetTestingModule());

  it('keeps an open Cloud board admitted through a token refresh, and reads nothing again', async () => {
    const t = await setUp();
    const scope = t.f.componentInstance.scope;
    await vi.waitFor(() => expect(scope.admitted()).toBe(true));
    expect(t.environmentState.read).toHaveBeenCalledTimes(1);
    let previous = 't1';
    for (const token of ['t2', 't3']) {
      emitAuthTokenRefresh(t.auth, { uid: 'owner' }, token, previous);
      previous = token;
      await t.f.whenStable();
      expect(scope.admitted(), token).toBe(true);
      expect(scope.loading(), token).toBe(false);
      expect(t.f.nativeElement.textContent).toContain('Admitted');
    }
    expect(t.environmentState.read).toHaveBeenCalledTimes(1);
    expect(t.queryApi.capabilities).toHaveBeenCalledTimes(1);
  });

  it('clears the admission at once when another user signs in, and when the user signs out', async () => {
    const t = await setUp();
    const scope = t.f.componentInstance.scope;
    await vi.waitFor(() => expect(scope.admitted()).toBe(true));
    emitAuthTokenRefresh(t.auth, { uid: 'someone-else' }, 't9');
    await t.f.whenStable();
    expect(scope.projectKind()).toBe('pending');
    expect(scope.admitted()).toBe(false);
    expect(t.f.nativeElement.textContent).toContain('Loading');
    t.reads.at(-1)?.next(t.summary);
    await t.f.whenStable();
    await vi.waitFor(() => expect(scope.admitted()).toBe(true));
    t.auth.next({ status: 'notAuthenticated', user: null });
    await t.f.whenStable();
    expect(scope.admitted()).toBe(false);
    expect(scope.state()).toBeUndefined();
  });
});

describe('hostedBoardAccessError', () => {
  it('keeps the Detective words for a Detective project and names DataTug Cloud for a Cloud project', () => {
    const refused = new HttpErrorResponse({ status: 503 });
    expect(hostedBoardAccessError(new HttpErrorResponse({ status: 403 }), false)).toBe(
      'This account cannot access the Detective project in its Space.',
    );
    expect(hostedBoardAccessError(refused, true)).toBe(
      "DataTug Cloud refused access to this project's boards (HTTP 503).",
    );
    expect(hostedBoardAccessError(new HttpErrorResponse({ status: 0 }), true)).toBe(
      'Could not reach DataTug Cloud. Check your connection and retry.',
    );
    expect(
      hostedBoardAccessError(new Error('Environment order could not be verified.'), true),
    ).toBe("Could not open this project's boards on DataTug Cloud. Retry.");
  });
});
