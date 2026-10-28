import 'fake-indexeddb/auto';
import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { ModalController } from '@ionic/angular';
import { SneatAuthStateService } from '@sneat/auth-core';
import { AgentContextService, SemanticApiService } from '@sneat/datatug-semantic';
import { RandomIdService } from '@sneat/random';
import { BehaviorSubject, of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TypedValue } from '@sneat/datatug-semantic';
import type { QueryResultPage } from '../../query-dispatch';
import type { FederatedQueryResult } from '../../federated-query.service';
import { QueryPageComponent } from './query-page.component';
import queryPageTemplate from './query-page.component.html?raw';
import type { IProjectContext } from '../../../nav/nav-models';
import { DatatugNavContextService } from '../../../services/nav/datatug-nav-context.service';
import { QueryContextSqlService } from '../../query-context-sql.service';
import { QueriesService } from '../../queries.service';
import { DemoTableDraftService } from '../../demo-table-draft.service';
import { Coordinator } from '../../../executor/coordinator';
import { QueryEditorStateService } from '../../query-editor-state-service';
import { ProjectMeaningsService } from '../../../meanings/project-meanings.service';
import { GitHubProjectActivityService } from '../../../services/project/github-project-activity.service';
import { EnvironmentService } from '../../../services/unsorted/environment.service';
import { DetectiveClientService } from '../../../detective/detective-client.service';
import { QueryDispatchService } from '../../query-dispatch.service';
import {
  BrowserProviderConnectionCoordinator,
  type BrowserProviderConnection,
  type BrowserProviderDialogOwner,
} from '../../browser-provider-connection.service';
import { BrowserProviderRuntimeRegistry } from '../../browser-provider-runtime.service';
import { BROWSER_PROVIDER_FACTORIES } from '../../browser-provider-catalog';
import {
  type BrowserProviderScope,
  normalizeBrowserProviderProfile,
} from '../../browser-provider-profile';
import {
  controlledBrowserProvider,
  type ControlledBrowserProvider,
} from '../../browser-provider-factory.spec-helper';
import { provideMockErrorLogger } from '../../../testing/error-logger.spec-helper';
import {
  agentContextStub,
  createDispatchFixtures,
  detectiveClientStub,
  githubProjectActivityStub,
  queryDispatchTestStub,
} from './query-page.spec-helper';

interface WillDismissDetail {
  readonly data?: unknown;
  readonly role?: string;
}

interface FakeModalOptions {
  readonly settleOnDismiss?: boolean;
  readonly dismissal?: WillDismissDetail;
}

/** A modal double that exposes the presentation and dismissal race points. */
class FakeBrowserProviderModal {
  readonly present = vi.fn(async (): Promise<void> => undefined);
  readonly dismiss = vi.fn(async (): Promise<boolean> => {
    if (this.options.settleOnDismiss !== false)
      this.finishWillDismiss(this.options.dismissal ?? { role: 'cancel' });
    return true;
  });
  readonly remove = vi.fn();

  private readonly options: FakeModalOptions;
  private resolveWillDismiss!: (detail: WillDismissDetail) => void;
  private readonly willDismiss = new Promise<WillDismissDetail>((resolve) => {
    this.resolveWillDismiss = resolve;
  });

  constructor(options: FakeModalOptions = {}) {
    this.options = options;
  }

  onWillDismiss(): Promise<WillDismissDetail> {
    return this.willDismiss;
  }

  finishWillDismiss(detail: WillDismissDetail): void {
    this.resolveWillDismiss(detail);
  }
}

function deferred<T>(): {
  readonly promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
} {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

const project: IProjectContext = {
  ref: { storeId: 'github.com', projectId: 'acme/datatug' },
};

const authState = new BehaviorSubject<{
  readonly status: string;
  readonly user?: { readonly uid: string };
}>({
  status: 'authenticated',
  user: { uid: 'alice' },
});

const modalController = {
  create: vi.fn(),
  dismiss: vi.fn(async () => true),
} as unknown as ModalController;

const fx = createDispatchFixtures();

const activatedRoute = {
  queryParamMap: of(convertToParamMap({})),
  paramMap: of(convertToParamMap({})),
  snapshot: {
    queryParamMap: convertToParamMap({}),
    paramMap: convertToParamMap({}),
    params: {},
  },
};

const asModal = (modal: FakeBrowserProviderModal): HTMLIonModalElement =>
  modal as unknown as HTMLIonModalElement;

describe('QueryPageComponent — browser provider dialog lifecycle', () => {
  let fixture: ComponentFixture<QueryPageComponent>;
  let component: QueryPageComponent;
  let provider: ControlledBrowserProvider;

  const coordinator = (): BrowserProviderConnectionCoordinator =>
    TestBed.inject(BrowserProviderConnectionCoordinator);

  const begin = (): void => {
    component['reconcileBrowserProviderContext']();
  };

  const bobScope: BrowserProviderScope = {
    principal: 'bob',
    projectRef: project.ref,
    environment: 'device',
  };

  const registerBobRuntime = () => {
    const profile = normalizeBrowserProviderProfile({
      id: 'browser-provider-77777777-7777-7777-7777-777777777777',
      providerId: 'test-db',
      endpoint: 'https://bob.example.test',
      resource: 'orders',
      schema: { tables: [{ name: 'orders', fields: ['id'] }] },
    });
    return TestBed.inject(BrowserProviderRuntimeRegistry).register({
      scope: bobScope,
      profile,
      executor: { queryWithSignal: vi.fn() },
    });
  };

  const expectBobOwnsCoordinator = (
    runtime: ReturnType<typeof registerBobRuntime>,
  ): void => {
    expect(coordinator().scope()).toEqual(bobScope);
    expect(coordinator().isScopeCurrent(bobScope)).toBe(true);
    expect(
      coordinator()
        .activeConnections()
        .map((connection) => connection.selectionId),
    ).toContain(runtime.selectionId);
  };

  beforeEach(async () => {
    Object.defineProperty(window, 'history', {
      value: { ...window.history, state: { query: undefined } },
      writable: true,
      configurable: true,
    });
    vi.mocked(modalController.create).mockReset();
    authState.next({ status: 'authenticated', user: { uid: 'alice' } });
    provider = controlledBrowserProvider();
    await TestBed.configureTestingModule({
      imports: [QueryPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        { provide: BROWSER_PROVIDER_FACTORIES, useValue: [provider.factory] },
        { provide: ProjectMeaningsService, useValue: {} },
        { provide: GitHubProjectActivityService, useValue: githubProjectActivityStub() },
        provideMockErrorLogger(),
        {
          provide: RandomIdService,
          useValue: { newRandomId: vi.fn(() => 'test-id') },
        },
        {
          provide: DatatugNavContextService,
          useValue: {
            currentProject: of(undefined),
            currentEnv: of(undefined),
            setCurrentEnvironment: vi.fn(),
          },
        },
        {
          provide: ActivatedRoute,
          useValue: activatedRoute,
        },
        {
          provide: Router,
          useValue: {
            navigate: vi.fn(() => Promise.resolve(true)),
            events: of(),
            currentNavigation: vi.fn(() => null),
            lastSuccessfulNavigation: vi.fn(() => null),
            routerState: {
              root: { snapshot: activatedRoute.snapshot, children: [] },
            },
          },
        },
        {
          provide: QueryContextSqlService,
          useValue: { setSql: vi.fn(), setTarget: vi.fn() },
        },
        { provide: DemoTableDraftService, useValue: { read: vi.fn(), consume: vi.fn() } },
        { provide: QueriesService, useValue: { devicePersonal: { list: vi.fn(async () => []) } } },
        { provide: Coordinator, useValue: { execute: vi.fn() } },
        {
          provide: QueryEditorStateService,
          useValue: {
            queryEditorState: of(undefined),
            updateQueryState: vi.fn(),
            openQuery: vi.fn(),
            newQuery: vi.fn(),
            getQueryState: vi.fn(),
            saveQuery: vi.fn(),
          },
        },
        { provide: EnvironmentService, useValue: { getEnvSummary: vi.fn() } },
        { provide: SemanticApiService, useValue: { runQuery: vi.fn() } },
        { provide: DetectiveClientService, useValue: detectiveClientStub() },
        { provide: QueryDispatchService, useValue: queryDispatchTestStub(fx) },
        { provide: AgentContextService, useValue: agentContextStub() },
        { provide: SneatAuthStateService, useValue: { authState: authState.asObservable() } },
        { provide: ModalController, useValue: modalController },
      ],
    })
      .overrideComponent(QueryPageComponent, {
        set: {
          imports: [],
          template: '',
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          providers: [],
        },
      })
      .compileComponents();
    fixture = TestBed.createComponent(QueryPageComponent);
    component = fixture.componentInstance;
    component.project = project;
    begin();
  });

  it('offers Cancel while a provider page request is active after the first execute', () => {
    expect(queryPageTemplate).toContain(
      '@if (browserProviderCancelAvailable())',
    );
    expect(component.browserProviderCancelAvailable()).toBe(false);
    component.browserProviderConnection.set({
      selectionId: 'provider-page',
    } as unknown as BrowserProviderConnection);
    expect(component.browserProviderCancelAvailable()).toBe(false);
    component.resultPageLoading.set(true);
    expect(component.browserProviderCancelAvailable()).toBe(true);
    component.resultPageLoading.set(false);
    component.running.set(true);
    expect(component.browserProviderCancelAvailable()).toBe(true);
    component.running.set(false);
    component.browserProviderConnection.set(undefined);
    component.resultPageLoading.set(true);
    expect(component.browserProviderCancelAvailable()).toBe(false);
  });

  it('joins a concurrent open instead of creating and presenting a second dialog', async () => {
    const creation = deferred<HTMLIonModalElement>();
    vi.mocked(modalController.create).mockReturnValueOnce(creation.promise);
    const first = component.openBrowserProviderConnection();
    const second = component.openBrowserProviderConnection();
    expect(second).toBe(first);
    await vi.waitFor(() => expect(modalController.create).toHaveBeenCalledOnce());

    const modal = new FakeBrowserProviderModal();
    creation.resolve(asModal(modal));
    await Promise.all([first, second]);

    expect(modal.present).toHaveBeenCalledOnce();
    expect(modal.remove).not.toHaveBeenCalled();
    expect(component['browserProviderModal']).toBe(modal);
  });

  it('discards a modal created for a principal that changed before presentation', async () => {
    const creation = deferred<HTMLIonModalElement>();
    vi.mocked(modalController.create).mockReturnValueOnce(creation.promise);
    const opening = component.openBrowserProviderConnection();
    await vi.waitFor(() => expect(modalController.create).toHaveBeenCalledOnce());

    authState.next({ status: 'authenticated', user: { uid: 'bob' } });
    begin();
    const modal = new FakeBrowserProviderModal();
    creation.resolve(asModal(modal));
    await opening;

    expect(modal.present).not.toHaveBeenCalled();
    expect(modal.remove).toHaveBeenCalledOnce();
    expect(modal.dismiss).not.toHaveBeenCalled();
    expect(component['browserProviderModal']).toBeUndefined();
    expect(coordinator().scope()?.principal).toBe('bob');
    expect(coordinator().profiles()).toEqual([]);
    expect(coordinator().activeConnections()).toEqual([]);
  });

  it('discards a modal created after the page was destroyed', async () => {
    const creation = deferred<HTMLIonModalElement>();
    vi.mocked(modalController.create).mockReturnValueOnce(creation.promise);
    const opening = component.openBrowserProviderConnection();
    await vi.waitFor(() => expect(modalController.create).toHaveBeenCalledOnce());

    component.ngOnDestroy();
    await coordinator().beginScope(bobScope);
    const runtime = registerBobRuntime();
    const modal = new FakeBrowserProviderModal();
    creation.resolve(asModal(modal));
    await opening;

    expect(modal.present).not.toHaveBeenCalled();
    expect(modal.remove).toHaveBeenCalledOnce();
    expect(component['browserProviderModal']).toBeUndefined();
    expectBobOwnsCoordinator(runtime);
  });

  it('never lets a left cached page completion reset the active page runtime', async () => {
    const creation = deferred<HTMLIonModalElement>();
    vi.mocked(modalController.create).mockReturnValueOnce(creation.promise);
    const opening = component.openBrowserProviderConnection();
    await vi.waitFor(() => expect(modalController.create).toHaveBeenCalledOnce());

    component.ionViewWillLeave();
    await coordinator().beginScope(bobScope);
    const runtime = registerBobRuntime();
    const modal = new FakeBrowserProviderModal();
    creation.resolve(asModal(modal));
    await opening;

    expect(modal.present).not.toHaveBeenCalled();
    expect(modal.remove).toHaveBeenCalledOnce();
    expect(component['browserProviderModal']).toBeUndefined();
    expectBobOwnsCoordinator(runtime);
  });

  it('never lets a destroyed page completion reset a runtime started before it was destroyed', async () => {
    const creation = deferred<HTMLIonModalElement>();
    vi.mocked(modalController.create).mockReturnValueOnce(creation.promise);
    const opening = component.openBrowserProviderConnection();
    await vi.waitFor(() => expect(modalController.create).toHaveBeenCalledOnce());

    await coordinator().beginScope(bobScope);
    const runtime = registerBobRuntime();
    component.ngOnDestroy();
    const modal = new FakeBrowserProviderModal();
    creation.resolve(asModal(modal));
    await opening;

    expect(modal.present).not.toHaveBeenCalled();
    expect(modal.remove).toHaveBeenCalledOnce();
    expect(component['browserProviderModal']).toBeUndefined();
    expectBobOwnsCoordinator(runtime);
  });

  it('lets a re-entered cached page open a fresh dialog after leave fenced the old one', async () => {
    const creation = deferred<HTMLIonModalElement>();
    vi.mocked(modalController.create).mockReturnValueOnce(creation.promise);
    const opening = component.openBrowserProviderConnection();
    await vi.waitFor(() => expect(modalController.create).toHaveBeenCalledOnce());

    component.ionViewWillLeave();
    const staleModal = new FakeBrowserProviderModal();
    creation.resolve(asModal(staleModal));
    await opening;
    expect(staleModal.present).not.toHaveBeenCalled();
    expect(staleModal.remove).toHaveBeenCalledOnce();

    component.ionViewWillEnter();
    const nextModal = new FakeBrowserProviderModal();
    vi.mocked(modalController.create).mockResolvedValueOnce(asModal(nextModal));
    await component.openBrowserProviderConnection();

    expect(nextModal.present).toHaveBeenCalledOnce();
    expect(component['browserProviderModal']).toBe(nextModal);
  });

  it('reports a failed presentation without reasserting a stale scope', async () => {
    const scope = expectScope(component.browserProviderScope());
    const modal = new FakeBrowserProviderModal();
    modal.present.mockRejectedValueOnce(new Error('overlay unavailable'));
    vi.mocked(modalController.create).mockResolvedValueOnce(asModal(modal));

    await component.openBrowserProviderConnection();

    expect(component.browserProviderError()).toContain('could not be opened');
    expect(component['browserProviderModal']).toBeUndefined();
    expect(coordinator().isScopeCurrent(scope)).toBe(true);
  });

  it('ignores a confirm from a dialog dismissed by a later context change', async () => {
    const oldScope = expectScope(component.browserProviderScope());
    const profile = normalizeBrowserProviderProfile({
      id: 'browser-provider-66666666-6666-6666-6666-666666666666',
      providerId: 'test-db',
      endpoint: 'https://db.example.test',
      resource: 'products',
      schema: { tables: [{ name: 'products', fields: ['id', 'name'] }] },
    });
    const staleConnection = {
      selectionId: 'provider-runtime-stale',
      title: 'Test Database · products',
      scope: oldScope,
      profile,
      revision: 1,
    };
    const modal = new FakeBrowserProviderModal({
      settleOnDismiss: false,
      dismissal: { data: staleConnection, role: 'confirm' },
    });
    const presentation = deferred<void>();
    modal.present.mockReturnValueOnce(presentation.promise);
    vi.mocked(modalController.create).mockResolvedValueOnce(asModal(modal));
    const opening = component.openBrowserProviderConnection();
    await vi.waitFor(() => expect(modal.present).toHaveBeenCalledOnce());

    authState.next({ status: 'authenticated', user: { uid: 'bob' } });
    begin();
    expect(modal.dismiss).toHaveBeenCalledOnce();
    presentation.resolve();
    await opening;

    modal.finishWillDismiss({ data: staleConnection, role: 'confirm' });
    await Promise.resolve();
    await Promise.resolve();

    expect(component.browserProviderConnection()).toBeUndefined();
    expect(component.browserProviderError()).toBeUndefined();
    expect(component['browserProviderModal']).toBeUndefined();
    expect(coordinator().scope()?.principal).toBe('bob');
  });

  it('gives every opening an explicit modal id and a pre-claimed owner lifetime', async () => {
    const first = new FakeBrowserProviderModal();
    vi.mocked(modalController.create).mockResolvedValueOnce(asModal(first));
    await component.openBrowserProviderConnection();

    const firstOptions = vi.mocked(modalController.create).mock.calls[0][0];
    const firstProps = firstOptions.componentProps as {
      readonly owner: BrowserProviderDialogOwner;
    };
    const firstOwner = firstProps.owner;
    expect(firstOptions.id).toBeTruthy();
    expect(firstOwner.token).toBeTruthy();
    expect(coordinator().isOwnerCurrent(firstOwner)).toBe(true);

    // Leaving revokes the dialog synchronously, before Ionic finishes dismissal.
    component.ionViewWillLeave();
    expect(coordinator().isOwnerCurrent(firstOwner)).toBe(false);

    component.ionViewWillEnter();
    const second = new FakeBrowserProviderModal();
    vi.mocked(modalController.create).mockResolvedValueOnce(asModal(second));
    await component.openBrowserProviderConnection();
    const secondOptions = vi.mocked(modalController.create).mock.calls[1][0];
    const secondProps = secondOptions.componentProps as {
      readonly owner: BrowserProviderDialogOwner;
    };
    expect(secondOptions.id).toBeTruthy();
    expect(secondOptions.id).not.toBe(firstOptions.id);
    expect(secondProps.owner.token).not.toBe(firstOwner.token);
  });

  it('never lets a cached page context effect reset a newer owner and its pending work', async () => {
    const ownerB = coordinator().claimOwner();
    await coordinator().beginScope(bobScope, ownerB);
    const runtime = registerBobRuntime();
    const testGate = deferred<void>();
    provider.state.testGate = testGate.promise;
    const testingB = coordinator().testConnection(
      bobScope,
      'test-db',
      'https://bob.example.test',
      { username: 'bob', password: 'secret' },
      ownerB,
    );
    await vi.waitFor(() => expect(provider.state.testCalls).toHaveLength(1));

    component.ionViewWillLeave();
    // The cached page's project/environment effect runs only after B started.
    component.envId = 'qa';
    begin();

    expectBobOwnsCoordinator(runtime);
    expect(coordinator().isOwnerCurrent(ownerB)).toBe(true);
    testGate.resolve();
    await expect(testingB).resolves.toBe(true);
    expectBobOwnsCoordinator(runtime);
  });

  it('lets the cached page reclaim the coordinator only when it becomes the active route again', async () => {
    const ownerB = coordinator().claimOwner();
    await coordinator().beginScope(bobScope, ownerB);
    const runtime = registerBobRuntime();
    component.ionViewWillLeave();
    component.envId = 'qa';
    begin();
    expectBobOwnsCoordinator(runtime);

    component.ionViewWillEnter();
    component.ionViewDidEnter();

    expect(coordinator().scope()).toEqual({
      principal: 'alice',
      projectRef: project.ref,
      environment: 'qa',
    });
    expect(coordinator().isOwnerCurrent(ownerB)).toBe(false);
    expect(coordinator().activeConnections()).toEqual([]);
  });

  it('pages Next as the primary recordset, keeps the session on a cancelled page and retries it', async () => {
    const typedRows = (from: number, count: number): TypedValue[][] =>
      Array.from({ length: count }, (_, offset) => [
        { type: 'integer', value: String(from + offset) },
      ]);
    const first = typedRows(1, 100);
    const second = typedRows(101, 100);
    const result = {
      recordset: {
        columns: [{ name: 'id', type: 'integer' }],
        rows: first,
      },
      limitations: [],
      bindingsApplied: [],
      truncated: false,
      hasMore: true,
      provenance: {
        source: 'Browser provider test-db',
        collection: 'products',
        mode: 'live',
        observedAt: '2026-10-28T00:00:00.000Z',
      },
    } as unknown as FederatedQueryResult;
    component.browserProviderConnection.set({
      selectionId: 'provider-page-read',
    } as unknown as BrowserProviderConnection);
    component.runResult.set(result);
    component['resultPageRows'].set(first);
    component.resultPageIndex.set(0);

    const moving = deferred<QueryResultPage>();
    let pageReads = 0;
    const session = {
      result: Promise.resolve(result),
      getPage: vi.fn(),
      getPageWithMetadata: vi.fn(() => {
        pageReads++;
        return pageReads === 1
          ? moving.promise
          : Promise.resolve({
              rows: second,
              hasMore: true,
              truncated: false,
              limitations: [],
            } satisfies QueryResultPage);
      }),
      abortPage: vi.fn(() =>
        moving.reject(Object.assign(new Error('cancelled'), { name: 'AbortError' })),
      ),
      cancel: vi.fn(async () => undefined),
      dispose: vi.fn(async () => undefined),
    };
    component['activeDispatchSession'] = session;

    const firstRead = component.changeResultPage(1);
    await vi.waitFor(() =>
      expect(session.getPageWithMetadata).toHaveBeenCalledTimes(1),
    );
    // The page's own `affiliations` alias is not a recordset the runtime
    // declares; the primary recordset is requested as such.
    expect(session.getPageWithMetadata.mock.calls[0]).toEqual([1, undefined]);

    component.cancelBrowserProviderQuery();
    expect(session.abortPage).toHaveBeenCalledOnce();
    // A page cancel aborts the request, not the session that holds the cursor.
    expect(session.cancel).not.toHaveBeenCalled();
    expect(component.resultPageLoading()).toBe(false);
    expect(component['resultPageRows']()).toEqual(first);
    await firstRead;
    expect(component.runError()).toBeUndefined();

    await component.changeResultPage(1);
    expect(session.getPageWithMetadata.mock.calls[1]).toEqual([1, undefined]);
    expect(component.resultPageIndex()).toBe(1);
    expect(component['resultPageRows']()).toEqual(second);
    expect(component.resultPageLoading()).toBe(false);
  });

  it('clears an old principal runtime on logout even when no query page is active', async () => {
    const aliceScope: BrowserProviderScope = {
      principal: 'alice',
      projectRef: project.ref,
      environment: 'device',
    };
    const owner = coordinator().claimOwner();
    const connection = await coordinator().connect(
      aliceScope,
      {
        providerId: 'test-db',
        endpoint: 'https://alice.example.test',
        credentials: { username: 'alice', password: 'secret' },
        resource: 'products',
        schema: { tables: [{ name: 'products', fields: ['id'] }] },
      },
      owner,
    );
    if (!connection) throw new Error('Expected the runtime to connect.');
    expect(coordinator().activeConnections()).toHaveLength(1);

    component.ionViewWillLeave();
    authState.next({ status: 'notAuthenticated' });
    await vi.waitFor(() => expect(coordinator().scope()).toBeUndefined());

    expect(coordinator().isOwnerCurrent(owner)).toBe(false);
    expect(coordinator().activeConnections()).toEqual([]);
    expect(
      TestBed.inject(BrowserProviderRuntimeRegistry).resolve(
        connection.selectionId,
        aliceScope,
      ),
    ).toBeUndefined();
  });
});

function expectScope(scope: BrowserProviderScope | undefined): BrowserProviderScope {
  if (!scope) throw new Error('Expected a browser provider scope.');
  return scope;
}
