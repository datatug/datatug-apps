import { readGithubProjectId } from '@datatug/project-address';
import { ProjectMeaningsService } from '../../../meanings/project-meanings.service';
import { readFileSync } from 'node:fs';
import 'fake-indexeddb/auto';
import { NgTemplateOutlet } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { SneatAuthStateService, type ISneatAuthState } from '@sneat/auth-core';
import { RandomIdService } from '@sneat/random';
import {
  AgentContextService,
  SemanticApiService,
} from '@sneat/datatug-semantic';
import { BehaviorSubject, Subject, of } from 'rxjs';
import { QueryPageComponent } from './query-page.component';
import { IProjectContext } from '../../../nav/nav-models';
import type { IProjectRef } from '../../../core/project-context';
import {
  IQueryDef,
  ITextQueryRequest,
  QueryType,
} from '../../../models/definition/query-def';
import { DatatugNavContextService } from '../../../services/nav/datatug-nav-context.service';
import { QueryContextSqlService } from '../../query-context-sql.service';
import { QueriesService } from '../../queries.service';
import { Coordinator } from '../../../executor/coordinator';
import { ProjectService } from '../../../services/project/project.service';
import { QueryEditorStateService } from '../../query-editor-state-service';
import { EnvironmentService } from '../../../services/unsorted/environment.service';
import { GitHubProjectActivityService } from '../../../services/project/github-project-activity.service';
import { DetectiveClientService } from '../../../detective/detective-client.service';
import { QueryDispatchService } from '../../query-dispatch.service';
import { ProjectQueryApiService } from '../../../services/project/project-query-api.service';
import { GithubProjectReaderService } from '../../../services/repo/github/github-project-reader.service';
import { BrowserFirestoreQueryService } from '../../browser-firestore-query.service';
import { provideMockErrorLogger } from '../../../testing/error-logger.spec-helper';
import {
  agentContextStub,
  detectiveClientStub,
  githubProjectActivityStub,
  resolve,
} from './query-page.spec-helper';

describe('QueryPage browser-firestore queries', () => {
  const template = readFileSync(
    resolve(
      'libs/datatug/main/src/lib/queries/query/page/query-page.component.html',
    ),
    'utf8',
  );
  const ref: IProjectRef = {
    storeId: 'github.com',
    projectId: 'my-data@datatug',
  };
  const savedId = 'my-projects';
  const definition: IQueryDef = {
    id: savedId,
    title: 'My projects',
    connectionId: 'datatug',
    request: {
      queryType: QueryType.TugQL,
      text: 'from spaces/{SneatUserPersonalSpaceID}/ext/datatug/projects\norder by title\n',
    } as ITextQueryRequest,
  };

  beforeEach(() => {
    // Ionic icons in the actual template request SVG assets; this suite has no network.
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response('<svg xmlns="http://www.w3.org/2000/svg"/>', {
            headers: { 'Content-Type': 'image/svg+xml' },
          }),
      ),
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function setup() {
    Object.defineProperty(window, 'history', {
      value: { ...window.history, state: {} },
      configurable: true,
      writable: true,
    });
    const project = new BehaviorSubject<IProjectContext | undefined>({
      ref,
    } as IProjectContext);
    // Emits only after the first render: zoneless change detection must follow it (AGENTS.md).
    const authState = new Subject<ISneatAuthState>();
    const params = new BehaviorSubject(convertToParamMap({ id: savedId }));
    const routeIds = convertToParamMap({
      storeId: ref.storeId,
      projectId: ref.projectId,
      queryId: savedId,
    });
    const route = {
      queryParamMap: params,
      paramMap: of(routeIds),
      snapshot: { paramMap: routeIds, queryParamMap: params.value, params: {} },
    };
    const execute = vi.fn();
    const navigate = vi.fn(async () => true);
    await TestBed.configureTestingModule({
      providers: [
        { provide: ProjectMeaningsService, useValue: {} },
        provideMockErrorLogger(),
        { provide: RandomIdService, useValue: { newRandomId: () => 'id' } },
        { provide: ActivatedRoute, useValue: route },
        {
          provide: Router,
          useValue: {
            navigate,
            url: `/store/github.com/project/${ref.projectId}/query?id=${savedId}`,
            events: of(),
            currentNavigation: vi.fn(() => null),
            lastSuccessfulNavigation: vi.fn(() => null),
            routerState: { root: route },
          },
        },
        {
          provide: DatatugNavContextService,
          useValue: {
            currentProject: project,
            currentEnv: new BehaviorSubject(undefined),
            setCurrentEnvironment: vi.fn(),
          },
        },
        {
          provide: QueriesService,
          useValue: {
            authentication: () =>
              new BehaviorSubject({ status: 'notAuthenticated' }),
            authorityDenied: () => new Subject(),
            getQuery: vi.fn(() => of(definition)),
            devicePersonal: { list: vi.fn(async () => []) },
          },
        },
        { provide: SneatAuthStateService, useValue: { authState } },
        { provide: ProjectService, useValue: { getFull: vi.fn() } },
        { provide: QueryEditorStateService, useClass: QueryEditorStateService },
        {
          provide: QueryContextSqlService,
          useValue: { setSql: vi.fn(), setTarget: vi.fn() },
        },
        {
          provide: GitHubProjectActivityService,
          useValue: githubProjectActivityStub(),
        },
        {
          provide: EnvironmentService,
          useValue: { getEnvSummary: vi.fn(() => of(undefined)) },
        },
        { provide: Coordinator, useValue: { execute: vi.fn() } },
        { provide: SemanticApiService, useValue: { runQuery: vi.fn() } },
        { provide: DetectiveClientService, useValue: detectiveClientStub() },
        { provide: AgentContextService, useValue: agentContextStub() },
        { provide: HttpClient, useValue: { post: vi.fn() } },
        {
          provide: ProjectQueryApiService,
          useValue: { connectionCatalog: vi.fn() },
        },
        {
          provide: GithubProjectReaderService,
          useValue: {
            readInfo: () =>
              of({
                org: 'datatug',
                repo: 'my-data',
                commit: 'a'.repeat(40),
                state: 'resolved',
                fromMirror: false,
                mayBeStale: false,
              }),
            listDirectory: (
              project: string,
              path: string,
              options: unknown,
            ) => {
              const address = readGithubProjectId(project);
              expect(address.ok && address.id.ref).toBe('a'.repeat(40));
              expect(path).toBe('connections');
              expect(options).toEqual({ requireComplete: true });
              return of([{ type: 'file', name: 'fixture.json' }]);
            },
            getRawText: vi.fn((project: string, path: string) => {
              const address = readGithubProjectId(project);
              expect(address.ok && address.id.ref).toBe('a'.repeat(40));
              expect(path).toBe('connections/fixture.json');
              return of(
                JSON.stringify({
                  connections: [
                    {
                      id: 'datatug',
                      title: 'My DataTug data',
                      storage: 'firestore',
                      source: 'sneat-eur3-1',
                    },
                  ],
                }),
              );
            }),
          },
        },
        { provide: BrowserFirestoreQueryService, useValue: { execute } },
        { provide: QueryDispatchService, useClass: QueryDispatchService },
      ],
    })
      .overrideComponent(QueryPageComponent, {
        set: {
          imports: [NgTemplateOutlet],
          providers: [],
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          template,
        },
      })
      .compileComponents();
    TestBed.inject(QueryEditorStateService).newQuery({
      id: savedId,
      isNew: false,
      def: definition,
      request: definition.request,
      queryType: QueryType.TugQL,
    });
    const fixture = TestBed.createComponent(QueryPageComponent);
    fixture.detectChanges();
    fixture.componentInstance.ionViewDidEnter();
    await fixture.whenStable();
    await vi.waitFor(() =>
      expect(fixture.componentInstance.browserFirestoreQuery()).toBe(true),
    );
    return { fixture, authState, execute, navigate };
  }

  const text = (fixture: { nativeElement: HTMLElement }, testId: string) =>
    fixture.nativeElement
      .querySelector(`[data-testid="${testId}"]`)
      ?.textContent?.trim();

  // my-data-project#ac:signed-out-visitor
  it('asks a signed-out visitor to sign in and runs nothing', async () => {
    const { fixture, authState, execute, navigate } = await setup();
    expect(text(fixture, 'workspace-run-readiness')).not.toBe(
      'Sign in to view your data',
    );
    authState.next({ status: 'notAuthenticated' });
    await fixture.whenStable();
    expect(text(fixture, 'workspace-run-readiness')).toBe(
      'Sign in to view your data',
    );
    // The read-only banner must not claim the query can still run.
    expect(fixture.componentInstance.queryReadOnlyReason()).toBe(
      'Read-only: sign in to save changes and to run this query.',
    );
    expect(text(fixture, 'query-read-only-note')).toContain(
      'Read-only: sign in to save changes and to run this query.',
    );
    expect(fixture.nativeElement.textContent).not.toContain(
      'You can still run this query',
    );
    expect(fixture.componentInstance.nativeRunDisabled()).toBe(true);
    // The query text stays readable.
    expect(fixture.componentInstance.queryBodyText()).toContain(
      'from spaces/{SneatUserPersonalSpaceID}/ext/datatug/projects',
    );
    fixture.componentInstance.runQuery();
    await fixture.whenStable();
    expect(execute).not.toHaveBeenCalled();
    (
      fixture.nativeElement.querySelector(
        '[data-testid="workspace-run-sign-in"]',
      ) as HTMLElement
    ).click();
    expect(navigate).toHaveBeenCalledWith(['/login'], {
      queryParams: {
        returnTo: `/store/github.com/project/${ref.projectId}/query?id=${savedId}`,
      },
    });
  });

  it('runs a signed-in user query on the browser-firestore target', async () => {
    const { fixture, authState, execute } = await setup();
    execute.mockResolvedValue({
      recordset: {
        columns: [{ name: '__key__', type: 'unknown' }],
        rows: [[{ type: 'string', value: 'proj1' }]],
      },
      limitations: [],
      bindingsApplied: [],
      truncated: false,
      hasMore: false,
      provenance: {
        source: 'My DataTug data',
        mode: 'live',
        observedAt: '2026-10-29T00:00:00Z',
      },
    });
    authState.next({
      status: 'authenticated',
      user: { uid: 'u1' } as ISneatAuthState['user'],
    });
    await fixture.whenStable();
    expect(fixture.componentInstance.nativeRunDisabled()).toBe(false);
    fixture.componentInstance.runQuery();
    await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce());
    const [plan] = execute.mock.calls[0] as [
      { target: unknown; connection: unknown },
    ];
    expect(plan.target).toEqual({ kind: 'browser-firestore' });
    await vi.waitFor(() =>
      expect(fixture.componentInstance.running()).toBe(false),
    );
    expect(fixture.componentInstance.runError()).toBeUndefined();
  });

  const rows = (value: string) => ({
    recordset: {
      columns: [{ name: '__key__', type: 'unknown' }],
      rows: [[{ type: 'string', value }]],
    },
    limitations: [],
    bindingsApplied: [],
    truncated: false,
    hasMore: false,
    provenance: {
      source: 'My DataTug data',
      mode: 'live',
      observedAt: '2026-10-29T00:00:00Z',
    },
  });
  const signIn = (uid: string): ISneatAuthState => ({
    status: 'authenticated',
    user: { uid } as ISneatAuthState['user'],
  });
  const shownKeys = (fixture: { componentInstance: QueryPageComponent }) =>
    JSON.stringify(fixture.componentInstance.displayedRecordset() ?? null);

  it('discards user A rows once A signs out', async () => {
    const { fixture, authState, execute } = await setup();
    execute.mockResolvedValue(rows('a-project'));
    authState.next(signIn('userA'));
    await fixture.whenStable();
    fixture.componentInstance.runQuery();
    await vi.waitFor(() => expect(shownKeys(fixture)).toContain('a-project'));
    authState.next({ status: 'notAuthenticated' });
    await fixture.whenStable();
    expect(shownKeys(fixture)).not.toContain('a-project');
    expect(text(fixture, 'workspace-run-readiness')).toBe(
      'Sign in to view your data',
    );
  });

  it('never shows user A rows that arrive after the account switched to B', async () => {
    const { fixture, authState, execute } = await setup();
    let answer: (value: unknown) => void = () => undefined;
    execute.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    authState.next(signIn('userA'));
    await fixture.whenStable();
    fixture.componentInstance.runQuery();
    await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce());
    authState.next(signIn('userB'));
    await fixture.whenStable();
    answer(rows('a-project'));
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(shownKeys(fixture)).not.toContain('a-project');
    expect(fixture.componentInstance.running()).toBe(false);
  });

  it('does not re-read the catalog, or turn the flag off, on a text edit', async () => {
    const { fixture } = await setup();
    const getRawText = TestBed.inject(GithubProjectReaderService)
      .getRawText as ReturnType<typeof vi.fn>;
    const reads = getRawText.mock.calls.length;
    const seen: boolean[] = [];
    fixture.componentInstance.queryDef.set({
      ...definition,
      request: {
        ...definition.request,
        text: (definition.request as ITextQueryRequest).text + 'limit 5\n',
      } as ITextQueryRequest,
    });
    seen.push(fixture.componentInstance.browserFirestoreQuery());
    await fixture.whenStable();
    seen.push(fixture.componentInstance.browserFirestoreQuery());
    expect(getRawText.mock.calls.length).toBe(reads);
    expect(seen).toEqual([true, true]);
  });
});
