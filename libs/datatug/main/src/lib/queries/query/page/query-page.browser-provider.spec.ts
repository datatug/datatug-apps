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
import { QueryPageComponent } from './query-page.component';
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
import { BrowserProviderConnectionCoordinator } from '../../browser-provider-connection.service';
import {
  type BrowserProviderScope,
  normalizeBrowserProviderProfile,
} from '../../browser-provider-profile';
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

const authState = new BehaviorSubject({
  status: 'authenticated',
  user: { uid: 'alice' },
});

const modalController = {
  create: vi.fn(),
  dismiss: vi.fn(async () => true),
} as unknown as ModalController;

const fx = createDispatchFixtures();

const asModal = (modal: FakeBrowserProviderModal): HTMLIonModalElement =>
  modal as unknown as HTMLIonModalElement;

describe('QueryPageComponent — browser provider dialog lifecycle', () => {
  let fixture: ComponentFixture<QueryPageComponent>;
  let component: QueryPageComponent;

  const coordinator = (): BrowserProviderConnectionCoordinator =>
    TestBed.inject(BrowserProviderConnectionCoordinator);

  const begin = (): void => {
    component['reconcileBrowserProviderContext']();
  };

  beforeEach(async () => {
    Object.defineProperty(window, 'history', {
      value: { ...window.history, state: { query: undefined } },
      writable: true,
      configurable: true,
    });
    vi.mocked(modalController.create).mockReset();
    authState.next({ status: 'authenticated', user: { uid: 'alice' } });
    await TestBed.configureTestingModule({
      imports: [QueryPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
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
          useValue: {
            queryParamMap: of(convertToParamMap({})),
            paramMap: of(convertToParamMap({})),
            snapshot: {
              queryParamMap: convertToParamMap({}),
              paramMap: convertToParamMap({}),
              params: {},
            },
          },
        },
        {
          provide: Router,
          useValue: {
            navigate: vi.fn(() => Promise.resolve(true)),
            events: of(),
            currentNavigation: vi.fn(() => null),
            lastSuccessfulNavigation: vi.fn(() => null),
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
    const modal = new FakeBrowserProviderModal();
    creation.resolve(asModal(modal));
    await opening;

    expect(modal.present).not.toHaveBeenCalled();
    expect(modal.remove).toHaveBeenCalledOnce();
    expect(component['browserProviderModal']).toBeUndefined();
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
});

function expectScope(scope: BrowserProviderScope | undefined): BrowserProviderScope {
  if (!scope) throw new Error('Expected a browser provider scope.');
  return scope;
}
