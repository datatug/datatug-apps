import { NewProjectService } from './new-project.service';
import { GitHubReauthorizationBannerComponent } from './github-reauthorization-banner.component';
import { AgentContextService } from '@sneat/datatug-semantic';
import { LocalProjectApiService } from '../../services/project/local-project-api.service';
import type { GithubProjectCopySource } from './github-project-copy-source';
import { ToastController } from '@ionic/angular';
import { GithubAuthorizationStateService } from '../../services/project/github-authorization-state.service';
import type { GithubReauthorizationReason } from '../../services/project/project-query-api.service';
import { DemoProjectContinuationService } from './demo-project-continuation.service';
import { demoSqliteCatalog } from '../../queries/demo-sqlite-catalog';
import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
  ActivatedRoute,
  DefaultUrlSerializer,
  NavigationStart,
  Router,
} from '@angular/router';
import { addIcons } from 'ionicons';
import { addOutline, closeOutline } from 'ionicons/icons';
import { type SpaceType } from '@sneat/core';
import { SpaceService } from '@sneat/space-services';
import { SneatAuthStateService, SneatUserService } from '@sneat/auth-core';
import { readGithubProjectId } from '@datatug/project-address';
import type { IProjectRef } from '../../core/project-context';
import { isValidProjectRef } from '../../core/project-context';
import { BehaviorSubject, Subject, of, throwError } from 'rxjs';
import {
  NewProjectFormComponent,
  isNewProjectFormValid,
} from './new-project-form.component';
import { sha256Hex } from './sha256-hex';
import { DatatugNavService } from '../../services/nav/datatug-nav.service';
import { ProjectService } from '../../services/project/project.service';
import { CloudProjectApiService } from '../../services/project/cloud-project-api.service';
import { ProjectQueryApiService } from '../../services/project/project-query-api.service';
import { GithubConnectionService } from '../../services/repo/github/github-connection.service';
import type {
  CreateGithubProject,
  PendingGithubProjectSetup,
} from '../../services/project/project-query-api.service';
import {
  saveBusinessGithubContinuation,
  takeBusinessGithubContinuation,
} from './business-github-continuation';
import { provideMockErrorLogger } from '../../testing/error-logger.spec-helper';

// The app registers its icon set in main.ts. Mirror the icons this real
// template uses so happy-dom renders embedded SVGs instead of fetching them.
addIcons({ addOutline, closeOutline });

const repo = {
  id: 12,
  owner: 'owner',
  name: 'repo',
  defaultBranch: 'main',
  permission: 'write' as const,
};
const created = {
  operationID: 'operation-id',
  status: 'pending_merge',
  setupPR: {
    url: 'https://github.com/owner/repo/pull/42',
    number: 42,
    headBranch: 'datatug/setup-1',
    baseBranch: 'work',
    commit: 'abcdef0123456789',
    repositoryID: 12,
  },
};
const pendingSetup = {
  operationID: '11111111-1111-4111-8111-111111111111',
  status: 'initializing' as const,
  spaceID: 'space',
  projectID: 'project-id',
  title: 'Project',
  repositoryID: 12,
  owner: 'owner',
  name: 'repo',
  folder: 'datatug',
  branch: 'work',
  ciEnabled: true,
  expectedHead: 'abcdef0123456789',
  templateID: 'demo-project-1',
  templateCommit: '436350d41371103be11144ffa346c605f85e1342',
  billingIntent: 'personal_pro' as const,
  setupPR: undefined,
};
async function harness(
  freshUser = false,
  routeParams: Record<string, string | null> = {},
  authenticated = true,
  preserveDraft = false,
  initialStatus?: 'authenticating' | 'authenticated' | 'notAuthenticated',
  spaceRecords: Record<string, { title?: string; type?: SpaceType }> = freshUser
    ? {}
    : { space: { title: 'My Space' } },
  actorID = 'actor',
) {
  TestBed.resetTestingModule();
  if (!preserveDraft) sessionStorage.removeItem('datatug:new-project:draft');
  const create = vi.fn((...args: unknown[]) => {
    void args;
    return of(created);
  });
  const branches = vi.fn(() =>
    of({
      branches: [
        { name: 'main', head: 'main-head' },
        { name: 'work', head: 'head' },
      ],
      defaultBranch: 'main',
    }),
  );
  const local = {
    registry: vi.fn(() =>
      of({ canCreate: true, canArchive: true, projects: [] }),
    ),
    create: vi.fn(() =>
      of({
        id: 'my-local',
        title: 'My local',
        access: 'private',
        archived: false,
      }),
    ),
  };
  const createCloud = vi.fn(
    (request: {
      commandID: string;
      title: string;
      source?: GithubProjectCopySource;
    }) => {
      void request;
      return of({
        spaceID: 'space-new',
        projectID: 'cloud-id',
        environmentID: 'dev',
      });
    },
  );
  const createStatus = vi.fn(() => of({ ...created, status: 'pending_merge' }));
  const pendingGithubProjectSetups = vi.fn(() =>
    of({ setups: [] as PendingGithubProjectSetup[], truncated: false }),
  );
  const githubReauthorizationRequired = new Subject<{
    ref: IProjectRef;
    requiredScopes: readonly ('repo' | 'workflow')[];
    reason: GithubReauthorizationReason;
  }>();
  const reportGithubReauthorizationRequired = vi.fn(
    (
      ref: IProjectRef,
      requiredScopes: readonly ('repo' | 'workflow')[],
      reason: GithubReauthorizationReason,
    ) => githubReauthorizationRequired.next({ ref, requiredScopes, reason }),
  );
  const spaceResult = new Subject<{ id: string; dbo: { title: string } }>();
  const startResult = new Subject<{ authorizationURL: string }>();
  const createSpace = vi.fn(() => spaceResult);
  const userState = new BehaviorSubject({
    status:
      initialStatus ?? (authenticated ? 'authenticated' : 'notAuthenticated'),
    user: authenticated ? { uid: actorID } : undefined,
    record: { spaces: spaceRecords },
  });
  const authState = new BehaviorSubject({
    status: authenticated ? 'authenticated' : 'notAuthenticated',
    user: authenticated ? { uid: actorID } : undefined,
  });
  const nav = { goProject: vi.fn() };
  const toast = { present: vi.fn(() => Promise.resolve()) };
  const toasts = { create: vi.fn(() => Promise.resolve(toast)) };
  const serializer = new DefaultUrlSerializer();
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(routeParams))
    if (value !== null) query.set(key, value);
  const routerEvents = new Subject<NavigationStart>();
  const router = {
    url: `/new-project${query.size ? `?${query}` : ''}`,
    events: routerEvents.asObservable(),
    navigate: vi.fn(() => Promise.resolve(true)),
    navigateByUrl: vi.fn((target: unknown) => {
      if (target && typeof target === 'object' && 'root' in target) {
        router.url = serializer.serialize(
          target as ReturnType<typeof serializer.parse>,
        );
        routerEvents.next(new NavigationStart(1, router.url));
      }
      return Promise.resolve(true);
    }),
    createUrlTree: vi.fn(
      (
        _commands: unknown[],
        options: { queryParams: Record<string, string> },
      ) => {
        const url = new URL(router.url, 'https://datatug.invalid');
        for (const [key, value] of Object.entries(options.queryParams))
          url.searchParams.set(key, value);
        return serializer.parse(url.pathname + url.search);
      },
    ),
    parseUrl: vi.fn((path: string) => ({
      path,
      queryParams: {} as Record<string, unknown>,
    })),
    serializeUrl: vi.fn((tree: ReturnType<typeof serializer.parse>) =>
      serializer.serialize(tree),
    ),
  };
  const connection = {
    start: vi.fn(() => startResult),
    startOAuth: vi.fn(() => startResult),
    repositories: vi.fn(() => of({ repositories: [repo] })),
    oauthRepositories: vi.fn(() => of({ repositories: [repo] })),
    resolveOAuthRepository: vi.fn(() => of(repo)),
  };
  const signInWith = vi.fn(() => Promise.resolve(undefined));
  TestBed.configureTestingModule({
    imports: [NewProjectFormComponent],
    providers: [
      { provide: SpaceService, useValue: { createSpace } },
      {
        provide: ProjectQueryApiService,
        useValue: {
          create,
          branches,
          createStatus,
          pendingGithubProjectSetups,
          reportGithubReauthorizationRequired,
          beginGithubSetupCheck: (
            ref: IProjectRef,
            operationID: string,
            kind: string,
          ) => ({
            ref,
            operation: `setup:${kind}:${operationID}`,
            requestID: 1,
            authGeneration: 1,
          }),
          resolveGithubSetupCheck: vi.fn(),
          githubReauthorizationRequired,
        },
      },
      { provide: ProjectService, useValue: { createNewProject: vi.fn() } },
      { provide: LocalProjectApiService, useValue: local },
      {
        provide: AgentContextService,
        useValue: {
          contextFor: () => ({ securityContextId: () => undefined }),
        },
      },
      {
        provide: CloudProjectApiService,
        useValue: { createCloudProject: createCloud },
      },
      { provide: GithubConnectionService, useValue: connection },
      { provide: SneatAuthStateService, useValue: { signInWith, authState } },
      {
        provide: SneatUserService,
        useValue: { userState },
      },
      { provide: DatatugNavService, useValue: nav },
      { provide: ToastController, useValue: toasts },
      { provide: Router, useValue: router },
      {
        provide: ActivatedRoute,
        useValue: {
          snapshot: {
            queryParamMap: { get: (key: string) => routeParams[key] ?? null },
          },
        },
      },
      provideMockErrorLogger(),
    ],
  }).overrideComponent(NewProjectFormComponent, {
    set: { schemas: [CUSTOM_ELEMENTS_SCHEMA] },
  });
  TestBed.overrideProvider(SpaceService, { useValue: { createSpace } });
  await TestBed.compileComponents();
  const fixture = TestBed.createComponent(NewProjectFormComponent);
  const component = fixture.componentInstance;
  const select = (selectedSpaceID = 'space') => {
    component.store.set('github');
    component.title.set('Project');
    component.spaceID.set(selectedSpaceID);
    component.loadGithubRepos();
    component.repositoryChanged(repo.id);
    component.branch.set('work');
  };
  return {
    fixture,
    component,
    create,
    branches,
    createCloud,
    local,
    createStatus,
    pendingGithubProjectSetups,
    reportGithubReauthorizationRequired,
    githubReauthorizationRequired,
    createSpace,
    spaceResult,
    startResult,
    userState,
    authState,
    connection,
    signInWith,
    nav,
    router,
    select,
    toasts,
    toast,
  };
}

describe('pending GitHub setups belong to the GitHub store', () => {
  const settle = async (h: {
    fixture: { detectChanges(): void; whenStable(): Promise<unknown> };
  }) => {
    h.fixture.detectChanges();
    await h.fixture.whenStable();
  };
  const text = (h: { fixture: { nativeElement: HTMLElement } }) =>
    h.fixture.nativeElement.textContent ?? '';

  it('makes no call and shows nothing on the default Cloud store', async () => {
    const h = await harness();
    await settle(h);
    expect(h.component.store()).toBe('cloud');
    expect(h.pendingGithubProjectSetups).not.toHaveBeenCalled();
    expect(text(h)).not.toContain('Pending GitHub project setups');
  });

  it('loads them when the address opens the form on the GitHub store', async () => {
    const h = await harness(false, { store: 'github' });
    await settle(h);
    expect(h.pendingGithubProjectSetups).toHaveBeenCalledTimes(1);
  });

  it('loads them once, when the user switches to GitHub and back and forth', async () => {
    const h = await harness();
    await settle(h);
    h.component.storeChanged('github');
    await settle(h);
    h.component.storeChanged('cloud');
    await settle(h);
    h.component.storeChanged('github');
    await settle(h);
    expect(h.pendingGithubProjectSetups).toHaveBeenCalledTimes(1);
  });

  it('does not ask for a signed-out visitor who picks GitHub', async () => {
    const h = await harness(false, { store: 'github' }, false);
    await settle(h);
    expect(h.pendingGithubProjectSetups).not.toHaveBeenCalled();
  });

  it('keeps showing a failure on the GitHub store and drops it from the Cloud store', async () => {
    const h = await harness(false, { store: 'github' });
    h.pendingGithubProjectSetups.mockReturnValue(
      throwError(() => ({ status: 503 })),
    );
    await settle(h);
    expect(text(h)).toContain(
      'Pending GitHub project setups could not be loaded',
    );
    h.component.storeChanged('cloud');
    await settle(h);
    expect(text(h)).not.toContain('Pending GitHub project setups');
  });

  it('keeps setups it already found listed after a switch back to Cloud', async () => {
    const h = await harness(false, { store: 'github' });
    h.pendingGithubProjectSetups.mockReturnValue(
      of({ setups: [pendingSetup], truncated: false }),
    );
    await settle(h);
    h.component.storeChanged('cloud');
    await settle(h);
    expect(text(h)).toContain('Pending GitHub project setups');
  });
});

describe('the primary submit sits right under the form', () => {
  const submit = (h: { fixture: { nativeElement: HTMLElement } }) =>
    h.fixture.nativeElement.querySelector(
      '[data-testid=new-project-submit]',
    ) as HTMLElement | null;

  it.each(['cloud', 'github'] as const)(
    'renders a full-width primary button in the content, after the fields, for the %s store',
    async (store) => {
      const h = await harness();
      h.component.store.set(store);
      h.fixture.detectChanges();
      await h.fixture.whenStable();
      const button = submit(h);
      expect(button).not.toBeNull();
      expect(h.fixture.nativeElement.querySelector('ion-footer')).toBeNull();
      expect(button?.closest('ion-content')).not.toBeNull();
      expect(button?.getAttribute('expand')).toBe('block');
      expect(button?.getAttribute('color')).toBe('primary');
      const title = h.fixture.nativeElement.querySelector(
        '[data-testid=new-project-title]',
      ) as HTMLElement;
      expect(
        title.compareDocumentPosition(button as Node) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      // Hydrated Ionic labels report no textContent under happy-dom; the markup is what renders.
      expect(button?.querySelector('ion-label')?.innerHTML).toContain(
        'Create new project',
      );
    },
  );

  it('puts Title first, as a labelled field, with a solid submit', async () => {
    const h = await harness();
    h.component.store.set('github');
    h.fixture.detectChanges();
    await h.fixture.whenStable();
    const inputs = [
      ...h.fixture.nativeElement.querySelectorAll('ion-input, ion-select'),
    ] as HTMLElement[];
    expect(inputs[0].getAttribute('data-testid')).toBe('new-project-title');
    expect(inputs[0].getAttribute('label')).toBe('Title');
    expect(inputs[0].hasAttribute('placeholder')).toBe(false);
    expect(
      inputs[0].closest('ion-item')?.querySelector(':scope > ion-label'),
    ).toBeNull();
    const button = submit(h);
    expect(button?.getAttribute('fill')).toBeNull();
    expect(button?.querySelector('ion-icon')?.getAttribute('name')).toBe(
      'add-outline',
    );
  });

  it('shows the title error only once the field was left or Create was pressed', async () => {
    const h = await harness();
    h.fixture.detectChanges();
    await h.fixture.whenStable();
    const error = () =>
      h.fixture.nativeElement.querySelector(
        '[data-testid=new-project-title-error]',
      );
    expect(error()).toBeNull();
    h.component.create();
    await h.fixture.whenStable();
    expect(error()).not.toBeNull();
    expect(h.createCloud).not.toHaveBeenCalled();
    h.component.title.set('Ok title');
    await h.fixture.whenStable();
    expect(error()).toBeNull();
  });

  it('keeps Create disabled until the form is valid', async () => {
    const h = await harness();
    h.fixture.detectChanges();
    await h.fixture.whenStable();
    const disabled = () =>
      (submit(h) as unknown as { disabled?: boolean }).disabled === true;
    expect(disabled()).toBe(true);
    h.component.title.set('My first project');
    await h.fixture.whenStable();
    expect(disabled()).toBe(false);
    h.component.store.set('github');
    await h.fixture.whenStable();
    expect(disabled()).toBe(true);
  });

  it('makes Sign in to continue an outline button, so Create stays the one solid action', async () => {
    const h = await harness(false, {}, false);
    h.component.title.set('My first project');
    h.component.create();
    await h.fixture.whenStable();
    const signIn = [
      ...h.fixture.nativeElement.querySelectorAll('ion-button'),
    ].find((button) =>
      (button as HTMLElement).innerHTML.includes('Sign in to continue'),
    ) as HTMLElement;
    expect(signIn.getAttribute('fill')).toBe('outline');
    expect(submit(h)?.getAttribute('fill')).toBeNull();
  });

  it.each([
    ['github', undefined],
    ['github', 'copy'],
  ] as const)(
    'lets a signed-out %s visitor (%s path) click Create and reach sign-in',
    async (store, path) => {
      const h = await harness(false, {}, false);
      h.component.store.set(store);
      if (path === 'copy')
        h.component.copySource.set({
          kind: 'github-project',
          repositoryID: 1,
          owner: 'o',
          name: 'n',
          folder: 'f',
          branch: 'main',
          commit: 'a'.repeat(40),
          tree: 'b'.repeat(40),
        } as never);
      h.component.title.set('My first project');
      h.fixture.detectChanges();
      await h.fixture.whenStable();
      const button = submit(h) as HTMLElement & { disabled?: boolean };
      expect(button.disabled).not.toBe(true);
      button.click();
      await h.fixture.whenStable();
      expect(h.component['signInMessage']()).toContain(
        'Sign in to create your project',
      );
      expect(h.fixture.nativeElement.innerHTML).toContain(
        'Sign in to continue',
      );
      expect(h.create).not.toHaveBeenCalled();
    },
  );

  it('labels the submit Copy project on the copy path', async () => {
    const h = await harness();
    h.component.copySource.set({
      kind: 'github-project',
      repositoryID: 1,
      owner: 'o',
      name: 'n',
      folder: 'f',
      branch: 'main',
      commit: 'a'.repeat(40),
      tree: 'b'.repeat(40),
    } as never);
    h.fixture.detectChanges();
    await h.fixture.whenStable();
    expect(submit(h)?.querySelector('ion-label')?.innerHTML).toContain(
      'Copy project',
    );
  });

  it('disables the submit and shows a spinner while creating, repainted without manual change detection', async () => {
    const h = await harness();
    const pending = new Subject<{
      spaceID: string;
      projectID: string;
      environmentID: string;
    }>();
    h.createCloud.mockReturnValueOnce(pending);
    h.fixture.detectChanges();
    h.component.title.set('Spin');
    h.component.create();
    await h.fixture.whenStable();
    expect(submit(h)?.querySelector('ion-spinner')).not.toBeNull();
    expect(
      submit(h)?.hasAttribute('disabled') ||
        (submit(h) as unknown as { disabled?: boolean })?.disabled,
    ).toBeTruthy();
    pending.error({ status: 503 });
    await h.fixture.whenStable();
    expect(submit(h)?.querySelector('ion-spinner')).toBeNull();
  });
});

describe('project created notice', () => {
  it('opens the new cloud project and says it was created, with a Close button', async () => {
    const h = await harness();
    h.component.store.set('cloud');
    h.component.title.set('Sales');
    h.component.create();
    expect(h.nav.goProject).toHaveBeenCalledWith(
      expect.objectContaining({
        ref: {
          projectId: 'cloud-id',
          storeId: 'firestore',
          spaceID: 'space-new',
        },
      }),
      'overview',
      { replaceUrl: true },
    );
    expect(h.toasts.create).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Project "Sales" was successfully created.',
        buttons: [{ text: 'Close', role: 'cancel' }],
      }),
    );
    await vi.waitFor(() => expect(h.toast.present).toHaveBeenCalled());
  });

  it('does not claim a creation when it only opens an already pending setup', async () => {
    const h = await harness();
    h.component.title.set('Draft typed in the form');
    (
      h.component as unknown as { dismissAndGo(ref: object): void }
    ).dismissAndGo({
      storeId: 'github.com',
      projectId: 'owner/repo/datatug',
      projectApi: 'cloud',
      branch: 'main',
    });
    expect(h.nav.goProject).toHaveBeenCalled();
    expect(h.toasts.create).not.toHaveBeenCalled();
  });
});

describe('setup visit authorization scope', () => {
  it('invalidates old attempts on leave and captures a fresh floor on reentry', async () => {
    const h = await harness();
    const state = TestBed.inject(GithubAuthorizationStateService);
    const oldAttempt = state.beginRequest();
    expect(h.component.githubRequestFloor()).toBeLessThan(oldAttempt);
    h.component.ionViewWillLeave();
    expect(h.component.githubRequestFloor()).toBe(Number.MAX_SAFE_INTEGER);
    h.component.ionViewWillEnter();
    expect(h.component.githubRequestFloor()).toBe(oldAttempt);
    expect(state.beginRequest()).toBeGreaterThan(
      h.component.githubRequestFloor(),
    );
  });
});

describe('New project through authenticated common API', () => {
  it('marks the Space Business plan Coming soon and keeps Personal Pro selectable', async () => {
    const h = await harness(false, { store: 'github' });
    h.fixture.detectChanges();
    await h.fixture.whenStable();
    const options = Array.from(
      h.fixture.nativeElement.querySelectorAll(
        'ion-select[aria-label="Project plan"] ion-select-option',
      ),
    ) as (HTMLElement & { disabled?: boolean })[];
    const business = options.find((o) => o.textContent?.includes('Business'));
    const pro = options.find((o) => o.textContent?.includes('Pro'));
    expect(business?.textContent).toContain('Coming soon');
    expect(business?.disabled).toBe(true);
    expect(pro?.disabled).toBeFalsy();
  });

  it('offers an explicit plan choice without changing the personal default', async () => {
    const h = await harness(false, { store: 'github' });
    h.fixture.detectChanges();
    await h.fixture.whenStable();
    expect(h.component.billingIntent()).toBe('personal_pro');
    const choice = h.fixture.nativeElement.querySelector(
      'ion-select[aria-label="Project plan"]',
    );
    expect(choice).toBeTruthy();
    h.fixture.debugElement
      .query(By.css('ion-select[aria-label="Project plan"]'))
      .triggerEventHandler('ngModelChange', 'space_business');
    await h.fixture.whenStable();
    expect(h.component.billingIntent()).toBe('space_business');
    h.component.billingIntentChanged('not-a-plan');
    expect(h.component.billingIntent()).toBe('space_business');
  });

  it('restores explicit Business, Space and edited-database continuation together after auth navigation', async () => {
    const source = {
      kind: 'github-project' as const,
      repositoryID: 42,
      owner: 'datatug',
      name: 'datatug-demo-project',
      folder: 'demo-project-1',
      branch: 'main',
      commit: 'a'.repeat(40),
      tree: 'b'.repeat(40),
    };
    const token = new DemoProjectContinuationService().create({
      dataset: 'chinook',
      canonicalSha256: demoSqliteCatalog.chinook.sha256,
      table: 'Artist',
      source,
    });
    const before = await harness(false, {
      source: JSON.stringify(source),
      store: 'github',
      demoContinuation: token,
    });
    before.component.ngOnInit();
    before.component.billingIntentChanged('space_business');
    const draft = JSON.parse(
      sessionStorage.getItem('datatug:new-project:draft') ?? '{}',
    );
    expect(draft).toMatchObject({
      billingIntent: 'space_business',
      spaceID: 'space',
      demoContinuation: token,
      source,
    });
    const after = await harness(
      false,
      { store: 'github', oauthResult: 'denied' },
      true,
      true,
    );
    after.component.ngOnInit();
    expect(after.component.billingIntent()).toBe('space_business');
    expect(after.component.spaceID()).toBe('space');
    after.select();
    after.component.create();
    expect(after.create.mock.calls[0][0]).toMatchObject({
      billingIntent: 'space_business',
      spaceID: 'space',
      source,
    });
    expect(after.create.mock.calls[0][0]).not.toHaveProperty(
      'demoContinuation',
    );
    expect(
      TestBed.inject(DemoProjectContinuationService).read(token),
    ).toBeDefined();
  });

  it('does not let another actor inherit the draft plan choice', async () => {
    const h = await harness();
    h.component.ngOnInit();
    h.component.billingIntentChanged('space_business');
    h.userState.next({
      status: 'authenticated',
      user: { uid: 'another-actor' },
      record: { spaces: { space: { title: 'My Space' } } },
    });
    expect(h.component.billingIntent()).toBe('personal_pro');
    expect(sessionStorage.getItem('datatug:new-project:draft')).toBeNull();
  });

  it('keeps explicit route billing intent ahead of a restored draft choice', async () => {
    const before = await harness();
    before.component.ngOnInit();
    before.component.billingIntentChanged('space_business');
    const after = await harness(
      false,
      { billingIntent: 'personal_pro' },
      true,
      true,
    );
    after.component.ngOnInit();
    expect(after.component.billingIntent()).toBe('personal_pro');
  });

  it.each(['current', 'rediscovered'] as const)(
    'continues the edited database after %s setup reaches merged_ready',
    async (kind) => {
      const source = {
        kind: 'github-project' as const,
        repositoryID: 42,
        owner: 'datatug',
        name: 'datatug-demo-project',
        folder: 'demo-project-1',
        branch: 'main',
        commit: 'a'.repeat(40),
        tree: 'b'.repeat(40),
      };
      const token = new DemoProjectContinuationService().create({
        dataset: 'chinook',
        canonicalSha256: demoSqliteCatalog.chinook.sha256,
        table: 'Artist',
        source,
      });
      const h = await harness(false, {
        source: JSON.stringify(source),
        store: 'github',
        demoContinuation: token,
      });
      h.component.ngOnInit();
      expect(h.component.title()).toBe('Chinook project');
      expect(h.component.githubFolder()).toBe('chinook-datatug');
      expect(h.component.spaceID()).toBe('space');
      h.select();
      h.component.create();
      expect(h.create.mock.calls[0][0]).not.toHaveProperty('demoContinuation');
      expect(JSON.stringify(h.create.mock.calls[0][0])).not.toContain(
        'runtime-',
      );
      if (kind === 'current') {
        h.createStatus.mockReturnValue(
          of({ ...created, status: 'merged_ready' }) as never,
        );
        h.component['refreshSetupStatus']();
      } else {
        const operation = h.component['operationID']();
        const pending = {
          ...pendingSetup,
          operationID: operation as string,
          source,
          status: 'pending_merge' as const,
          setupPR: created.setupPR,
        };
        h.createStatus.mockReturnValue(
          of({ ...created, status: 'merged_ready' }) as never,
        );
        h.component['pendingGithubSetups'].set([pending]);
        h.component['resumePendingSetup'](pending);
      }
      expect(h.nav.goProject).not.toHaveBeenCalled();
      expect(h.router.navigateByUrl).toHaveBeenCalledWith(
        expect.objectContaining({
          queryParams: expect.objectContaining({
            demoContinuation: token,
            branch: 'work',
            projectApi: 'cloud',
          }),
        }),
        { replaceUrl: true },
      );
      const continued = TestBed.inject(DemoProjectContinuationService).read(
        token,
      );
      expect(continued).toMatchObject({
        actorID: 'actor',
        destination: { projectApi: 'cloud', branch: 'work' },
        table: 'Artist',
      });
    },
  );

  it('keeps missing browser continuation visible when a copied demo setup is rediscovered', async () => {
    const h = await harness();
    h.component.ngOnInit();
    const source = {
      kind: 'github-project' as const,
      repositoryID: 42,
      owner: 'datatug',
      name: 'datatug-demo-project',
      folder: 'demo-project-1',
      branch: 'main',
      commit: 'a'.repeat(40),
      tree: 'b'.repeat(40),
    };
    const pending = {
      ...pendingSetup,
      source,
      status: 'pending_merge' as const,
      setupPR: created.setupPR,
    };
    h.createStatus.mockReturnValue(
      of({ ...created, status: 'merged_ready' }) as never,
    );
    h.component['pendingGithubSetups'].set([pending]);
    h.component['resumePendingSetup'](pending);
    expect(
      h.component['pendingGithubSetupErrors']()[pending.operationID],
    ).toContain('continuation is unavailable');
    expect(h.component['pendingGithubSetups']()).toContain(pending);
    expect(h.nav.goProject).not.toHaveBeenCalled();
    expect(h.router.navigateByUrl).not.toHaveBeenCalled();
  });

  it('copies the selected immutable source and restores it after refresh', async () => {
    const source = {
      kind: 'github-project',
      repositoryID: 42,
      owner: 'datatug',
      name: 'datatug-demo-project',
      folder: 'demo-project-1',
      branch: 'main',
      commit: 'a'.repeat(40),
      tree: 'b'.repeat(40),
    };
    const h = await harness(false, {
      source: JSON.stringify(source),
      store: 'github',
    });
    h.component.ngOnInit();
    h.select();
    h.fixture.detectChanges();
    await h.fixture.whenStable();
    expect(h.fixture.nativeElement.querySelector('ion-title').textContent).toBe(
      'Copy DataTug Project',
    );
    h.component.create();
    expect(h.create.mock.calls[0][0]).toMatchObject({ source });
    expect(h.create.mock.calls[0][0]).not.toHaveProperty('template');
    expect(
      JSON.parse(sessionStorage.getItem('datatug:new-project:draft') ?? 'null')
        .source,
    ).toEqual(source);
    const restored = await harness(false, { store: 'github' }, true, true);
    restored.component.ngOnInit();
    expect(restored.component.copySource()).toEqual(source);
  });

  it('retains creation labels when no copy source is selected', async () => {
    const h = await harness();
    h.component.ngOnInit();
    h.fixture.detectChanges();
    await h.fixture.whenStable();
    expect(h.fixture.nativeElement.querySelector('ion-title').textContent).toBe(
      'New project',
    );
  });

  it('preserves the demo cancel path through denied OAuth and a refresh', async () => {
    const h = await harness(false, {
      store: 'github',
      returnUrl: '/demo/sqlite/chinook',
    });
    h.component.ngOnInit();
    h.select();
    h.component['saveDraft']();
    const callback = await harness(
      false,
      { store: 'github', oauthResult: 'denied' },
      true,
      true,
    );
    callback.component.ngOnInit();
    expect(
      JSON.parse(sessionStorage.getItem('datatug:new-project:draft') ?? 'null')
        .returnUrl,
    ).toBe('/demo/sqlite/chinook');
    const refreshed = await harness(false, { store: 'github' }, true, true);
    refreshed.component.ngOnInit();
    refreshed.component.cancel();
    expect(refreshed.router.navigateByUrl).toHaveBeenCalledWith(
      '/demo/sqlite/chinook',
      { replaceUrl: true },
    );
  });

  it('keeps explicit copy intent after deferred actor draft restoration', async () => {
    const prior = await harness();
    prior.select();
    prior.component['saveDraft']();
    const source = {
      kind: 'github-project',
      repositoryID: 42,
      owner: 'datatug',
      name: 'demo',
      folder: 'demo-project-1',
      branch: 'main',
      commit: 'a'.repeat(40),
      tree: 'b'.repeat(40),
    };
    const h = await harness(
      false,
      { source: JSON.stringify(source), store: 'github' },
      false,
      true,
      'authenticating',
    );
    h.component.ngOnInit();
    expect(h.component.copySource()).toEqual(source);
    h.userState.next({
      status: 'authenticated',
      user: { uid: 'actor' },
      record: { spaces: { space: { title: 'My Space' } } },
    });
    h.select();
    h.component.create();
    expect(h.create.mock.calls[0][0]).toMatchObject({ source });
    expect(h.create.mock.calls[0][0]).not.toHaveProperty('template');
  });

  it('replays pending copies with the exact source and no template fallback', async () => {
    const source = {
      kind: 'github-project' as const,
      repositoryID: 42,
      owner: 'source',
      name: 'project',
      folder: 'demo',
      branch: 'main',
      commit: 'a'.repeat(40),
      tree: 'b'.repeat(40),
    };
    const h = await harness();
    const setup = {
      ...pendingSetup,
      source,
      templateID: '',
      templateCommit: '',
    };
    h.pendingGithubProjectSetups.mockReturnValue(
      of({ setups: [setup], truncated: false }),
    );
    h.component['reloadPendingGithubSetups']();
    h.component['resumePendingSetup'](setup);
    expect(h.create.mock.calls[0][0]).toMatchObject({ source });
    expect(h.create.mock.calls[0][0]).not.toHaveProperty('template');
  });

  it('rejects invalid copy intent instead of falling back to the template', async () => {
    const h = await harness(false, { source: '{}', store: 'github' });
    h.component.ngOnInit();
    h.select();
    h.component.create();
    expect(h.create).not.toHaveBeenCalled();
  });

  it('rediscovers and replays the same initializing setup after session storage is gone', async () => {
    const h = await harness();
    h.pendingGithubProjectSetups.mockReturnValue(
      of({ setups: [pendingSetup], truncated: false }),
    );
    h.component['reloadPendingGithubSetups']();
    h.fixture.detectChanges();

    expect(sessionStorage.getItem('datatug:new-project:draft')).toBeNull();
    expect(h.fixture.nativeElement.textContent).toContain(
      'Pending GitHub project setups',
    );
    expect(h.fixture.nativeElement.textContent).toContain(
      'Resume setup request',
    );
    h.component['resumePendingSetup'](pendingSetup);

    expect(h.create).toHaveBeenCalledWith({
      title: 'Project',
      spaceID: 'space',
      billingIntent: 'personal_pro',
      operationID: pendingSetup.operationID,
      ciEnabled: true,
      github: {
        repositoryID: 12,
        owner: 'owner',
        name: 'repo',
        folder: 'datatug',
        branch: 'work',
        expectedBranchHead: pendingSetup.expectedHead,
      },
      template: {
        id: 'demo-project-1',
        commit: '436350d41371103be11144ffa346c605f85e1342',
      },
    });
    expect(h.component['pendingGithubSetups']()[0]).toMatchObject({
      operationID: pendingSetup.operationID,
      status: 'pending_merge',
      setupPR: created.setupPR,
    });
  });

  it('checks proof for a rediscovered setup and opens the project only after merged_ready', async () => {
    const h = await harness();
    const pending = {
      ...pendingSetup,
      status: 'pending_merge' as const,
      setupPR: created.setupPR,
    };
    h.pendingGithubProjectSetups.mockReturnValue(
      of({ setups: [pending], truncated: true }),
    );
    h.createStatus.mockReturnValue(
      of({
        ...created,
        status: 'merged_ready',
        projectID: 'project-id',
      }) as never,
    );
    h.fixture.detectChanges();
    h.component['reloadPendingGithubSetups']();
    expect(h.component['pendingGithubSetups']()).toHaveLength(1);
    h.component['resumePendingSetup'](pending);

    expect(
      h.component['pendingGithubSetupErrors']()[pending.operationID],
    ).toBeUndefined();
    expect(h.createStatus).toHaveBeenCalledWith({
      operationID: pending.operationID,
      repositoryID: pending.repositoryID,
      owner: pending.owner,
      name: pending.name,
    });
    expect(h.nav.goProject).toHaveBeenCalledWith(
      expect.objectContaining({
        ref: expect.objectContaining({
          storeId: 'github.com',
          projectId: 'repo@owner@datatug',
          projectApi: 'cloud',
          branch: 'work',
        }),
      }),
      undefined,
      { replaceUrl: true },
    );
    expect(isValidProjectRef(h.nav.goProject.mock.calls[0][0].ref)).toBe(true);
    expect(h.component['pendingGithubSetups']()).toEqual([]);
  });

  it.each([
    ['authorization_required', 'access_denied'],
    ['reauthorization_required', 'expired'],
    ['github_not_connected', 'not_connected'],
  ] as const)(
    'reports %s on a replayed setup as %s, never claiming expiry without evidence',
    async (code, reason) => {
      const h = await harness();
      h.pendingGithubProjectSetups.mockReturnValue(
        of({ setups: [pendingSetup], truncated: false }),
      );
      h.create.mockReturnValue(
        throwError(() => ({
          status: 409,
          error: { error: { code } },
        })) as never,
      );
      h.component['reloadPendingGithubSetups']();
      h.component['resumePendingSetup'](pendingSetup);
      expect(h.reportGithubReauthorizationRequired).toHaveBeenCalledWith(
        expect.anything(),
        ['repo'],
        reason,
        expect.objectContaining({
          operation: `setup:create:${pendingSetup.operationID}`,
        }),
      );
    },
  );

  it('requests combined scopes when replaying a CI setup requires workflow authorization', async () => {
    const h = await harness();
    h.pendingGithubProjectSetups.mockReturnValue(
      of({ setups: [pendingSetup], truncated: false }),
    );
    h.create.mockReturnValue(
      throwError(() => ({
        status: 409,
        error: { error: { code: 'workflow_scope_required' } },
      })) as never,
    );
    h.component['reloadPendingGithubSetups']();
    h.component['resumePendingSetup'](pendingSetup);

    expect(h.reportGithubReauthorizationRequired).toHaveBeenCalledWith(
      expect.objectContaining({
        storeId: 'github.com',
        projectId: 'repo@owner@datatug',
      }),
      ['repo', 'workflow'],
      'scope_required',
      expect.objectContaining({
        operation: `setup:create:${pendingSetup.operationID}`,
      }),
    );
    expect(h.component['isRefreshingPendingSetup'](pendingSetup)).toBe(false);
    const reauthRef = h.reportGithubReauthorizationRequired.mock.calls[0][0];
    expect(isValidProjectRef(reauthRef)).toBe(true);
    expect(reauthRef).not.toHaveProperty('spaceID');
  });

  it('ignores a delayed discovered status after the signed-in actor changes', async () => {
    const h = await harness();
    const delayedStatus = new Subject<typeof created>();
    const pending = {
      ...pendingSetup,
      status: 'pending_merge' as const,
      setupPR: created.setupPR,
    };
    h.pendingGithubProjectSetups.mockReturnValue(
      of({ setups: [pending], truncated: false }),
    );
    h.createStatus.mockReturnValue(delayedStatus as never);
    h.component['reloadPendingGithubSetups']();
    h.component['resumePendingSetup'](pending);
    h.pendingGithubProjectSetups.mockReturnValue(
      of({ setups: [], truncated: false }),
    );
    h.userState.next({
      status: 'authenticated',
      user: { uid: 'actor-b' },
      record: { spaces: { space: { title: 'Other Space' } } },
    });
    delayedStatus.next({
      ...created,
      status: 'merged_ready',
      projectID: 'project-id',
    } as never);

    expect(h.nav.goProject).not.toHaveBeenCalled();
    expect(h.component['pendingGithubSetups']()).toEqual([]);
  });

  it('ignores a delayed pending-setup discovery after the signed-in actor changes', async () => {
    const h = await harness();
    const delayedList = new Subject<{
      setups: PendingGithubProjectSetup[];
      truncated: boolean;
    }>();
    h.pendingGithubProjectSetups.mockReturnValue(delayedList as never);
    h.component['reloadPendingGithubSetups']();
    h.pendingGithubProjectSetups.mockReturnValue(
      of({ setups: [], truncated: false }),
    );
    h.userState.next({
      status: 'authenticated',
      user: { uid: 'actor-b' },
      record: { spaces: { space: { title: 'Other Space' } } },
    });
    delayedList.next({ setups: [pendingSetup], truncated: false });

    expect(h.component['pendingGithubSetups']()).toEqual([]);
  });

  it('ignores a delayed replay result after the signed-in actor changes', async () => {
    const h = await harness();
    const delayedCreate = new Subject<typeof created>();
    h.pendingGithubProjectSetups.mockReturnValue(
      of({ setups: [pendingSetup], truncated: false }),
    );
    h.create.mockReturnValue(delayedCreate as never);
    h.component['reloadPendingGithubSetups']();
    h.component['resumePendingSetup'](pendingSetup);
    h.pendingGithubProjectSetups.mockReturnValue(
      of({ setups: [], truncated: false }),
    );
    h.userState.next({
      status: 'authenticated',
      user: { uid: 'actor-b' },
      record: { spaces: { space: { title: 'Other Space' } } },
    });
    delayedCreate.next(created);

    expect(h.component['pendingGithubSetups']()).toEqual([]);
    expect(h.component['isRefreshingPendingSetup'](pendingSetup)).toBe(false);
    expect(h.nav.goProject).not.toHaveBeenCalled();
  });

  it('ignores a delayed replay error after the signed-in actor changes', async () => {
    const h = await harness();
    const delayedCreate = new Subject<typeof created>();
    h.pendingGithubProjectSetups.mockReturnValue(
      of({ setups: [pendingSetup], truncated: false }),
    );
    h.create.mockReturnValue(delayedCreate as never);
    h.component['reloadPendingGithubSetups']();
    h.component['resumePendingSetup'](pendingSetup);
    h.pendingGithubProjectSetups.mockReturnValue(
      of({ setups: [], truncated: false }),
    );
    h.userState.next({
      status: 'authenticated',
      user: { uid: 'actor-b' },
      record: { spaces: { space: { title: 'Other Space' } } },
    });
    delayedCreate.error({
      status: 409,
      error: { error: { code: 'workflow_scope_required' } },
    });

    expect(h.component['pendingGithubSetupErrors']()).toEqual({});
    expect(h.reportGithubReauthorizationRequired).not.toHaveBeenCalled();
    expect(h.nav.goProject).not.toHaveBeenCalled();
  });

  it('renders nonblank Space labels using named title, type and exact ID fallbacks without changing selection', async () => {
    const h = await harness(
      false,
      { store: 'github', spaceID: 'personal-space' },
      true,
      false,
      undefined,
      {
        named: { title: '  Team Data  ', type: 'group' },
        'personal-space': { title: '  ', type: 'personal' },
        'untitled-space': {},
      },
    );
    h.fixture.detectChanges();
    await h.fixture.whenStable();
    const picker = h.fixture.debugElement
      .queryAll(By.css('ion-select'))
      .find((select) => select.componentInstance.value === 'personal-space');
    expect(picker).toBeTruthy();
    const options = Array.from(
      picker?.nativeElement.querySelectorAll('ion-select-option') ?? [],
    ) as HTMLElement[];
    expect(options.map((option) => option.textContent?.trim())).toEqual([
      'Team Data',
      'Personal',
      'untitled-space',
    ]);
    expect(
      options.map((option) => (option as unknown as { value: string }).value),
    ).toEqual(['named', 'personal-space', 'untitled-space']);
    expect(h.component.spaceID()).toBe('personal-space');
  });

  it('keeps the untitled Space ID and existing Personal Pro intent in the create payload', async () => {
    const h = await harness(
      false,
      { store: 'github' },
      true,
      false,
      undefined,
      {
        'personal-space': { title: '', type: 'personal' },
      },
    );
    h.select('personal-space');
    h.component.create();
    await vi.waitFor(() => expect(h.create).toHaveBeenCalledOnce());
    expect(h.create.mock.calls[0][0]).toMatchObject({
      spaceID: 'personal-space',
      billingIntent: 'personal_pro',
    });
  });

  it('preselects a requested checkout Space only when it belongs to the signed-in user', async () => {
    const h = await harness(false, { spaceID: 'space' });
    expect(h.component.spaceID()).toBe('space');

    const other = await harness(true, { spaceID: 'space' });
    expect(other.component.spaceID()).toBe('');
  });

  it('restores a same-actor Cloud draft and creates the project in its own new Space', async () => {
    sessionStorage.setItem(
      'datatug:new-project:draft',
      JSON.stringify({
        actorID: 'actor',
        store: 'cloud',
        title: 'Saved project',
        githubFolder: 'datatug',
        spaceID: 'B',
        spaceTitle: '',
      }),
    );
    const h = await harness(
      false,
      { spaceID: 'A', billingIntent: 'space_business' },
      true,
      true,
      undefined,
      { A: { title: 'Space A' }, B: { title: 'Space B' } },
    );
    h.fixture.detectChanges();
    h.component.create();
    expect(h.createCloud).toHaveBeenCalledWith({
      commandID: expect.stringMatching(/^[A-Za-z0-9_-]{1,128}$/),
      title: 'Saved project',
    });
  });

  it('keeps a valid checkout Space over a deferred same-actor draft for GitHub creation', async () => {
    sessionStorage.setItem(
      'datatug:new-project:draft',
      JSON.stringify({
        actorID: 'actor',
        store: 'github',
        title: 'Saved project',
        githubFolder: 'datatug',
        spaceID: 'B',
        spaceTitle: '',
      }),
    );
    const h = await harness(
      false,
      {
        store: 'github',
        spaceID: 'A',
        billingIntent: 'space_business',
      },
      false,
      true,
      'authenticating',
      {},
    );
    h.fixture.detectChanges();
    expect(h.component.spaceID()).toBe('');
    h.userState.next({
      status: 'authenticated',
      user: { uid: 'actor' },
      record: { spaces: { A: { title: 'Space A' }, B: { title: 'Space B' } } },
    });
    await h.fixture.whenStable();
    expect(h.component.spaceID()).toBe('A');
    h.select('A');
    h.component.create();
    expect(h.create.mock.calls[0][0]).toMatchObject({
      spaceID: 'A',
      billingIntent: 'space_business',
    });
  });

  it('saves actor-bound Business context before leaving for GitHub without storing credentials', async () => {
    const h = await harness(false, {
      store: 'github',
      spaceID: 'space',
      billingIntent: 'space_business',
    });
    h.component.title.set('Business project');
    h.component.githubFolder.set('demo-project-1');
    h.component.signInToGithub();

    expect(h.connection.start).toHaveBeenCalledTimes(1);
    expect(takeBusinessGithubContinuation('actor')).toEqual({
      billingIntent: 'space_business',
      spaceID: 'space',
    });
    expect(
      JSON.stringify(
        Object.keys(sessionStorage).map((key) => sessionStorage.getItem(key)),
      ),
    ).not.toMatch(/token|secret|authorizationURL/i);
  });

  it('clears abandoned Business context when the actor starts personal GitHub OAuth', async () => {
    expect(saveBusinessGithubContinuation('actor', 'space')).toBe(true);
    const h = await harness(false, { store: 'github' });

    h.component.signInToGithub();

    expect(h.connection.start).toHaveBeenCalledTimes(1);
    expect(takeBusinessGithubContinuation('actor')).toBeUndefined();
  });

  it('creates a Cloud project in its own new Space even from a checkout Space link', async () => {
    const h = await harness(false, {
      spaceID: 'space',
      billingIntent: 'space_business',
    });
    h.component.title.set('Business project');
    h.component.create();
    expect(h.createCloud).toHaveBeenCalledWith({
      commandID: expect.any(String),
      title: 'Business project',
    });
  });

  it('carries the real Cloud-copy service return identity through the form and Cancel without creating', async () => {
    const path =
      '/project/github.com/datatug/datatug-demo-project/demo-project-1/-/query/artists%2Fartists_with_albums';
    const original =
      path +
      '?id=artists%2Fartists_with_albums&ref=feature%2Fread&projectApi=cloud&branch=work&editor=text&run=1&code=secret#fragment';
    await harness(false, {}, false);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate');
    const service = TestBed.runInInjectionContext(
      () => new NewProjectService(),
    );
    service.navigateToNewProjectPage('cloud', original);
    const route = navigate.mock.calls[0]?.[1]?.queryParams;
    if (!route || typeof route['returnUrl'] !== 'string')
      throw new Error('The real service must supply a return identity.');
    const expected =
      path +
      '?id=artists%2Fartists_with_albums&ref=feature%2Fread&projectApi=cloud&branch=work&editor=text';
    expect(route['returnUrl']).toBe(expected);
    const form = await harness(
      false,
      { store: 'cloud', returnUrl: route['returnUrl'] },
      false,
    );
    form.fixture.detectChanges();
    await form.fixture.whenStable();
    form.component.cancel();
    expect(form.router.navigateByUrl).toHaveBeenCalledWith(expected, {
      replaceUrl: true,
    });
    expect(form.createCloud).not.toHaveBeenCalled();
    expect(form.create).not.toHaveBeenCalled();
    expect(form.local.create).not.toHaveBeenCalled();
  });

  it('loads a GitHub deep link from URL context and returns to its safe internal page', async () => {
    const h = await harness(false, {
      store: 'github',
      returnUrl: '/store/github.com?code=must-not-replay#repos',
    });
    h.fixture.detectChanges();
    expect(h.component.store()).toBe('github');
    expect(h.connection.oauthRepositories).toHaveBeenCalledTimes(1);
    h.component.cancel();
    expect(h.router.navigateByUrl).toHaveBeenCalledWith('/store/github.com', {
      replaceUrl: true,
    });
  });

  it('lets a signed-out visitor fill, save and resume the form at the sign-in step', async () => {
    const h = await harness(false, { store: 'github' }, false);
    h.fixture.detectChanges();
    h.component.title.set('Saved project');
    h.component.githubFolder.set('demo-project-1');
    h.component.create();
    h.fixture.detectChanges();

    expect(h.create).not.toHaveBeenCalled();
    expect(h.createCloud).not.toHaveBeenCalled();
    expect(h.fixture.nativeElement.innerHTML).toContain(
      'Sign in to create your project',
    );
    const saved = JSON.parse(
      sessionStorage.getItem('datatug:new-project:draft') ?? 'null',
    );
    expect(saved).toMatchObject({
      store: 'github',
      title: 'Saved project',
      githubFolder: 'demo-project-1',
    });
    expect(saved.actorID).toBeUndefined();
    expect(JSON.stringify(saved)).not.toContain('token');

    const buttons = h.fixture.nativeElement.querySelectorAll(
      'ion-button',
    ) as NodeListOf<HTMLElement>;
    const signIn = Array.from(buttons).find((button) =>
      button.textContent?.includes('Sign in to continue'),
    ) as HTMLElement | undefined;
    signIn?.click();
    await h.fixture.whenStable();
    expect(h.signInWith).toHaveBeenCalledWith('google.com');

    const resumed = await harness(false, { store: 'github' }, true, true);
    resumed.fixture.detectChanges();
    expect(resumed.component.store()).toBe('github');
    expect(resumed.component.title()).toBe('Saved project');
    expect(resumed.component.githubFolder()).toBe('demo-project-1');
    expect(
      JSON.parse(sessionStorage.getItem('datatug:new-project:draft') ?? 'null')
        .actorID,
    ).toBe('actor');
  });

  it('keeps the saved Space name when sign-in completes in the same page', async () => {
    const h = await harness(false, {}, false);
    h.component.title.set('Shared project');
    h.component.spaceTitle.set('First Space');
    h.component.create();
    expect(h.component['signInMessage']()).toContain('Sign in to create');

    h.userState.next({
      status: 'authenticated',
      user: { uid: 'actor' },
      record: { spaces: {} },
    });

    expect(h.component.spaceTitle()).toBe('First Space');
  });

  it('clears account-bound draft state when the signed-in user changes', async () => {
    const h = await harness();
    sessionStorage.setItem(
      'datatug:new-project:draft',
      JSON.stringify({
        store: 'github',
        title: 'Account A project',
        githubFolder: 'private-folder',
        spaceID: 'space',
        spaceTitle: 'Private Space',
        repositoryID: 12,
        branch: 'work',
      }),
    );
    h.fixture.detectChanges();
    expect(h.component.title()).toBe('Account A project');
    expect(h.component.spaceID()).toBe('space');

    h.userState.next({
      status: 'authenticated',
      user: { uid: 'different-actor' },
      record: { spaces: {} },
    });

    expect(h.component.title()).toBe('');
    expect(h.component.spaceID()).toBe('');
    expect(h.component.spaceTitle()).toBe('');
    expect(sessionStorage.getItem('datatug:new-project:draft')).toBeNull();
  });

  it('discards another signed-in account draft on cold entry', async () => {
    sessionStorage.setItem(
      'datatug:new-project:draft',
      JSON.stringify({
        actorID: 'account-a',
        store: 'github',
        title: 'Account A project',
        githubFolder: 'private-folder',
        spaceID: 'space',
        spaceTitle: 'Private Space',
        repositoryID: 12,
        branch: 'work',
      }),
    );
    const h = await harness(false, {}, true, true);
    h.fixture.detectChanges();

    expect(h.component.title()).toBe('');
    expect(h.component.githubFolder()).toBe('datatug');
    expect(h.component.spaceTitle()).toBe('');
    expect(h.component.spaceID()).toBe('');
    expect(sessionStorage.getItem('datatug:new-project:draft')).toBeNull();
  });

  it('waits for auth restoration before showing an actor-bound draft', async () => {
    sessionStorage.setItem(
      'datatug:new-project:draft',
      JSON.stringify({
        actorID: 'actor',
        store: 'github',
        title: 'My private draft',
        githubFolder: 'datatug',
        spaceTitle: '',
      }),
    );
    const h = await harness(false, {}, false, true, 'authenticating');
    h.fixture.detectChanges();
    expect(h.component.title()).toBe('');
    expect(sessionStorage.getItem('datatug:new-project:draft')).not.toBeNull();

    h.userState.next({
      status: 'authenticated',
      user: { uid: 'actor' },
      record: { spaces: {} },
    });
    // Let the signal notify zoneless change detection; do not manually repaint.
    await h.fixture.whenStable();
    expect(h.component.title()).toBe('My private draft');
    expect(h.component.store()).toBe('github');
    expect(h.connection.oauthRepositories).toHaveBeenCalledTimes(1);
    const titleInput = h.fixture.nativeElement.querySelector(
      '[data-testid=new-project-title]',
    ) as (HTMLElement & { value?: string }) | null;
    expect(titleInput?.value).toBe('My private draft');
  });

  it('guides an empty GitHub repository list to a URL fallback and refresh', async () => {
    const h = await harness();
    h.component.store.set('github');
    h.connection.oauthRepositories.mockReturnValue(of({ repositories: [] }));
    h.component.loadGithubRepos();
    h.fixture.detectChanges();
    await h.fixture.whenStable();
    h.fixture.detectChanges();
    expect(h.component['isGithubSignedIn']()).toBe(true);
    expect(h.component['githubRepos']()).toHaveLength(0);

    expect(
      h.fixture.nativeElement.querySelector(
        'ion-input[aria-label="GitHub repository URL"]',
      ),
    ).toBeTruthy();
    expect(h.fixture.nativeElement.innerHTML).toContain(
      'No connected repositories are listed yet',
    );
    expect(h.fixture.nativeElement.textContent).toContain(
      'Refresh connected repositories',
    );

    const pendingRefresh = new Subject<{
      repositories: (typeof repo)[];
    }>();
    h.connection.oauthRepositories.mockReturnValue(pendingRefresh as never);
    h.component.loadGithubRepos();
    h.fixture.detectChanges();
    expect(h.component['isGithubSignedIn']()).toBe(true);
    expect(h.component['isLoadingRepos']()).toBe(true);
    expect(h.fixture.nativeElement.innerHTML).not.toContain(
      'No connected repositories are listed yet',
    );

    pendingRefresh.error({ status: 503 });
    await h.fixture.whenStable();
    h.fixture.detectChanges();
    expect(h.component['githubReposError']()).toContain(
      'Could not load connected GitHub repositories',
    );
    expect(h.fixture.nativeElement.innerHTML).not.toContain(
      'No connected repositories are listed yet',
    );

    h.connection.oauthRepositories.mockReturnValue(of({ repositories: [] }));
    h.component.loadGithubRepos();
    h.fixture.detectChanges();
    await h.fixture.whenStable();
    h.fixture.detectChanges();
    expect(h.fixture.nativeElement.innerHTML).toContain(
      'No connected repositories are listed yet',
    );

    h.connection.oauthRepositories.mockReturnValue(
      of({ repositories: [repo] }),
    );
    h.component.loadGithubRepos();
    h.fixture.detectChanges();
    await h.fixture.whenStable();
    h.fixture.detectChanges();
    expect(h.fixture.nativeElement.innerHTML).not.toContain(
      'No connected repositories are listed yet',
    );
    expect(h.fixture.nativeElement.textContent).toContain('owner/repo');
  });
  it('explains a failed GitHub repository refresh and clears only that error after a successful retry', async () => {
    const h = await harness();
    const repositories = new Subject<{ repositories: (typeof repo)[] }>();
    h.connection.oauthRepositories.mockReturnValue(repositories as never);
    h.component.store.set('github');
    h.fixture.detectChanges();

    repositories.error({ status: 503 });
    await h.fixture.whenStable();
    h.fixture.detectChanges();
    expect(h.fixture.nativeElement.textContent).toContain(
      'Could not load connected GitHub repositories',
    );
    expect(h.fixture.nativeElement.textContent).toContain(
      'Enter the repository URL',
    );
    expect(h.component['isGithubSignedIn']()).toBe(false);
    expect(h.component['isLoadingRepos']()).toBe(false);

    h.component['formError'].set('Branches could not be loaded.');
    h.connection.oauthRepositories.mockReturnValue(
      of({ repositories: [repo] }),
    );
    h.component.loadGithubRepos();
    await h.fixture.whenStable();
    h.fixture.detectChanges();

    expect(h.fixture.nativeElement.textContent).not.toContain(
      'Could not load connected GitHub repositories',
    );
    expect(h.fixture.nativeElement.textContent).toContain(
      'Branches could not be loaded.',
    );
    expect(h.component['githubReposError']()).toBeUndefined();
    expect(h.component['isGithubSignedIn']()).toBe(true);
    expect(h.fixture.nativeElement.textContent).toContain('owner/repo');
  });
  it('lets a fresh signed-in user create/select a top-level group Space through the existing Sneat API before GitHub project creation', async () => {
    const h = await harness(true);
    h.component.store.set('github');
    h.component.title.set('Project');
    h.component.loadGithubRepos();
    h.component.repositoryChanged(repo.id);
    h.component.branch.set('work');
    h.fixture.detectChanges();
    await h.fixture.whenStable();
    expect(h.component.spaceID()).toBe('');
    expect(h.fixture.nativeElement.textContent).toContain('Create Space');
    h.component.create();
    expect(h.create).not.toHaveBeenCalled();
    h.component.spaceTitle.set('First Space');
    h.component.createSpace();
    expect(h.createSpace).toHaveBeenCalledWith({
      type: 'group',
      title: 'First Space',
    });
    h.spaceResult.next({ id: 'fresh-space', dbo: { title: 'First Space' } });
    await h.fixture.whenStable();
    expect(h.component.spaceID()).toBe('fresh-space');
    expect(h.fixture.nativeElement.textContent).toContain('First Space');
    h.component.create();
    expect(h.create.mock.calls[0][0]).toMatchObject({ spaceID: 'fresh-space' });
  });
  it('creates and selects a company Space for Business GitHub project setup', async () => {
    const h = await harness(true, { billingIntent: 'space_business' });
    h.select();
    await h.fixture.whenStable();

    expect(h.component['billingIntent']()).toBe('space_business');
    h.component.spaceTitle.set('Business Space');
    h.component.createSpace();
    expect(h.createSpace).toHaveBeenCalledWith({
      type: 'company',
      title: 'Business Space',
    });

    h.spaceResult.next({
      id: 'business-space',
      dbo: { title: 'Business Space' },
    });
    await h.fixture.whenStable();
    expect(h.component.spaceID()).toBe('business-space');

    h.component.create();
    expect(h.create.mock.calls[0][0]).toMatchObject({
      spaceID: 'business-space',
      billingIntent: 'space_business',
    });
  });
  it('shows a recoverable Space creation error without issuing a project write', async () => {
    const h = await harness(true);
    h.component.store.set('github');
    h.fixture.detectChanges();
    h.component.spaceTitle.set('First Space');
    h.component.createSpace();
    h.spaceResult.error({ status: 503 });
    await h.fixture.whenStable();
    expect(h.fixture.nativeElement.textContent).toContain(
      'Space could not be created',
    );
    expect(h.component.isCreatingSpace()).toBe(false);
    expect(h.create).not.toHaveBeenCalled();
  });
  it('creates a DataTug Cloud project in its own Space and lands on its Space Overview', async () => {
    const h = await harness();
    h.component.title.set(' My first project ');
    h.component.create();
    expect(h.createCloud).toHaveBeenCalledOnce();
    expect(h.createCloud.mock.calls[0][0]).toEqual({
      commandID: expect.stringMatching(/^[A-Za-z0-9_-]{1,128}$/),
      title: 'My first project',
    });
    expect(h.nav.goProject.mock.calls[0][0].ref).toEqual({
      storeId: 'firestore',
      projectId: 'cloud-id',
      spaceID: 'space-new',
    });
    expect(h.nav.goProject.mock.calls[0][1]).toBe('overview');
    expect(h.nav.goProject.mock.calls[0][2]).toEqual({ replaceUrl: true });
    expect(h.create).not.toHaveBeenCalled();
    expect(h.toasts.create).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Project "My first project" was successfully created.',
      }),
    );
  });

  it('copies the pinned demo into Cloud without a GitHub destination or setup PR', async () => {
    const source: GithubProjectCopySource = {
      kind: 'github-project',
      repositoryID: 12,
      owner: 'datatug',
      name: 'datatug-demo-project',
      folder: 'demo-project-1',
      branch: 'main',
      commit: 'a'.repeat(40),
      tree: 'b'.repeat(40),
    };
    const h = await harness(false, {
      store: 'cloud',
      source: JSON.stringify(source),
    });
    h.component.ngOnInit();
    h.component.title.set('My demo');
    h.component.create();
    expect(h.createCloud.mock.calls[0][0]).toMatchObject({
      title: 'My demo',
      source,
    });
    expect(h.create).not.toHaveBeenCalled();
    expect(h.nav.goProject).toHaveBeenCalledOnce();
  });

  it('creates at the selected local agent without requiring Cloud sign-in', async () => {
    const h = await harness(
      false,
      { store: 'local', agentStore: 'http-localhost:8989' },
      false,
      false,
    );
    h.component.ngOnInit();
    h.component.title.set('My local');
    h.component.localProjectId.set('my-local');
    await h.fixture.whenStable();
    h.component.create();
    expect(h.signInWith).not.toHaveBeenCalled();
    expect(h.local.create).toHaveBeenCalledWith('http-localhost:8989', {
      id: 'my-local',
      title: 'My local',
      operationId: expect.any(String),
    });
    expect(h.nav.goProject.mock.calls[0][0].ref).toEqual({
      storeId: 'http-localhost:8989',
      projectId: 'my-local',
    });
  });

  it.each(['project-', 'project_'])(
    'disables the actual local form for a trailing-punctuation project ID: %s',
    async (id) => {
      const h = await harness(
        false,
        { store: 'local', agentStore: 'http-localhost:8989' },
        false,
        false,
      );
      h.component.ngOnInit();
      h.component.title.set('My local');
      h.component.localProjectId.set(id);
      await h.fixture.whenStable();
      const submit = h.fixture.nativeElement.querySelector(
        '[data-testid=new-project-submit]',
      ) as (HTMLElement & { disabled: boolean }) | null;
      if (!submit) throw new Error('Missing actual new-project submit.');
      expect(submit.disabled).toBe(true);
      h.component.create();
      expect(h.local.create).not.toHaveBeenCalled();
      expect(h.signInWith).not.toHaveBeenCalled();
    },
  );
  it.each(['a', 'a_b-c', 'a'.repeat(64)])(
    'keeps the actual local form enabled for a valid project ID: %s',
    async (id) => {
      const h = await harness(
        false,
        { store: 'local', agentStore: 'http-localhost:8989' },
        false,
        false,
      );
      h.component.ngOnInit();
      h.component.title.set('My local');
      h.component.localProjectId.set(id);
      await h.fixture.whenStable();
      const submit = h.fixture.nativeElement.querySelector(
        '[data-testid=new-project-submit]',
      ) as (HTMLElement & { disabled: boolean }) | null;
      if (!submit) throw new Error('Missing actual new-project submit.');
      expect(submit.disabled).toBe(false);
      expect(h.local.create).not.toHaveBeenCalled();
    },
  );

  it('resends the same command id when a Cloud create is retried after a lost response', async () => {
    const h = await harness();
    h.createCloud.mockReturnValueOnce(throwError(() => ({ status: 503 })));
    h.component.title.set('My first project');
    h.component.create();
    await h.fixture.whenStable();
    expect(h.fixture.nativeElement.textContent).toContain(
      'could not confirm the project was created',
    );
    // The outcome is unknown: the title locks and Create becomes a retry of the same command.
    const page = h.component as unknown as { isCreateRetryLocked(): boolean };
    expect(page.isCreateRetryLocked()).toBe(true);
    expect(
      h.fixture.nativeElement.querySelector(
        '[data-testid=new-project-submit] ion-label',
      )?.innerHTML,
    ).toContain('Retry same project operation');
    expect(
      JSON.parse(sessionStorage.getItem('datatug:new-project:draft') ?? '{}')
        .cloudRetryLocked,
    ).toBe(true);
    h.component.create();
    expect(h.createCloud).toHaveBeenCalledTimes(2);
    expect(h.createCloud.mock.calls[1][0].commandID).toBe(
      h.createCloud.mock.calls[0][0].commandID,
    );
    expect(h.nav.goProject).toHaveBeenCalledOnce();
  });

  it.each([0, undefined])(
    'treats a network failure (status %s) as uncertain and locks the retry',
    async (status) => {
      const h = await harness();
      h.createCloud.mockReturnValueOnce(throwError(() => ({ status })));
      h.component.title.set('My first project');
      h.component.create();
      expect(
        (
          h.component as unknown as { isCreateRetryLocked(): boolean }
        ).isCreateRetryLocked(),
      ).toBe(true);
    },
  );

  it('unlocks after a definitive 4xx refusal: nothing was created', async () => {
    const h = await harness();
    h.createCloud.mockReturnValueOnce(throwError(() => ({ status: 400 })));
    h.component.title.set('My first project');
    h.component.create();
    await h.fixture.whenStable();
    expect(
      (
        h.component as unknown as { isCreateRetryLocked(): boolean }
      ).isCreateRetryLocked(),
    ).toBe(false);
    expect(h.fixture.nativeElement.textContent).toContain(
      'The project could not be created',
    );
  });

  it('keeps the Cloud command id in the saved draft across a reload', async () => {
    const first = await harness(false, {}, false);
    first.component.title.set('Kept');
    first.component.create();
    const saved = JSON.parse(
      sessionStorage.getItem('datatug:new-project:draft') ?? '{}',
    );
    expect(saved.cloudCommandID).toMatch(/^[A-Za-z0-9_-]{1,128}$/);
    const second = await harness(false, {}, true, true);
    second.fixture.detectChanges();
    second.component.create();
    expect(second.createCloud.mock.calls[0][0]).toEqual({
      commandID: saved.cloudCommandID,
      title: 'Kept',
    });
  });

  it('mints a new command id after a 409 so the next Create makes a new project', async () => {
    const h = await harness();
    h.createCloud.mockReturnValueOnce(throwError(() => ({ status: 409 })));
    h.component.title.set('Renamed');
    h.component.create();
    await h.fixture.whenStable();
    expect(h.fixture.nativeElement.textContent).toContain(
      'may already have created the project: check My projects',
    );
    h.component.create();
    expect(h.createCloud.mock.calls[1][0].commandID).not.toBe(
      h.createCloud.mock.calls[0][0].commandID,
    );
  });

  it('forgets the pending Create when sign-in fails, so nothing is created later without a click', async () => {
    const h = await harness(false, {}, false);
    h.signInWith.mockReturnValueOnce(Promise.reject(new Error('closed')));
    h.component.title.set('My first project');
    h.component.create();
    await (
      h.component as unknown as { signInToContinue(): Promise<void> }
    ).signInToContinue();
    h.userState.next({
      status: 'authenticated',
      user: { uid: 'actor' },
      record: { spaces: {} },
    });
    await Promise.resolve();
    expect(h.createCloud).not.toHaveBeenCalled();
    expect(
      JSON.parse(sessionStorage.getItem('datatug:new-project:draft') ?? '{}')
        .cloudCreateAfterSignInUntil,
    ).toBeUndefined();
  });

  it('forgets the pending Create when the visitor leaves the page', async () => {
    const h = await harness(false, {}, false);
    h.component.title.set('My first project');
    h.component.create();
    h.component.ionViewWillLeave();
    h.userState.next({
      status: 'authenticated',
      user: { uid: 'actor' },
      record: { spaces: {} },
    });
    await Promise.resolve();
    expect(h.createCloud).not.toHaveBeenCalled();
  });

  it('does not resume an expired pending Create restored from the draft', async () => {
    sessionStorage.setItem(
      'datatug:new-project:draft',
      JSON.stringify({
        store: 'cloud',
        title: 'Old',
        githubFolder: 'datatug',
        spaceTitle: '',
        cloudCommandID: 'cmd-1',
        cloudCreateAfterSignInUntil: Date.now() - 1,
      }),
    );
    const h = await harness(false, {}, true, true);
    h.fixture.detectChanges();
    await Promise.resolve();
    expect(h.createCloud).not.toHaveBeenCalled();
  });

  it('asks a signed-out visitor to sign in at Create and then creates without retyping', async () => {
    const h = await harness(false, {}, false);
    h.component.title.set('My first project');
    h.component.create();
    expect(h.createCloud).not.toHaveBeenCalled();
    expect(h.component['signInMessage']()).toContain(
      'Sign in to create your project',
    );
    h.userState.next({
      status: 'authenticated',
      user: { uid: 'actor' },
      record: { spaces: {} },
    });
    // Creation resumes in a microtask; no timer wait, so no real time passes.
    await Promise.resolve();
    expect(h.createCloud).toHaveBeenCalledOnce();
    expect(h.createCloud.mock.calls[0][0].title).toBe('My first project');
    expect(h.nav.goProject.mock.calls[0][0].ref).toMatchObject({
      spaceID: 'space-new',
      projectId: 'cloud-id',
    });
  });
  it('creates on the explicitly chosen repository/Space/branch and shows the pending setup pull request', async () => {
    const h = await harness();
    h.select();
    h.component.create();
    expect(h.create.mock.calls[0][0]).toMatchObject({
      title: 'Project',
      spaceID: 'space',
      billingIntent: 'personal_pro',
      operationID: expect.any(String),
      ciEnabled: true,
      github: {
        repositoryID: 12,
        owner: 'owner',
        name: 'repo',
        folder: 'datatug',
        branch: 'work',
        expectedBranchHead: 'head',
      },
      template: {
        id: 'demo-project-1',
        commit: '436350d41371103be11144ffa346c605f85e1342',
      },
    });
    expect(h.component['setupStatus']()).toBe('pending_merge');
    expect(h.component['setupPR']()).toEqual({
      url: created.setupPR.url,
      number: created.setupPR.number,
    });
    expect(h.nav.goProject).not.toHaveBeenCalled();
    expect(h.createCloud).not.toHaveBeenCalled();
    h.fixture.detectChanges();
    expect(h.fixture.nativeElement.textContent).toContain(
      'Project setup awaiting merge',
    );
    expect(h.fixture.nativeElement.textContent).toContain(
      'Open setup pull request #42',
    );
    expect(h.fixture.nativeElement.textContent).not.toContain(
      'Create new project',
    );
    h.component.create();
    expect(h.create).toHaveBeenCalledTimes(1);
    h.component.cancel();
    expect(sessionStorage.getItem('datatug:new-project:draft')).toBeTruthy();
  });

  it('starts a fresh operation and resolves a fresh branch head after a setup PR closes unmerged', async () => {
    const h = await harness();
    h.select();
    h.component.create();
    const firstRequest = h.create.mock.calls[0][0] as {
      operationID: string;
      github: { expectedBranchHead: string };
    };
    h.component['setupStatus'].set('closed_unmerged');
    h.branches.mockReturnValue(
      of({
        branches: [{ name: 'work', head: 'new-head' }],
        defaultBranch: 'work',
      }),
    );
    h.component['retryClosedSetup']();
    const retryRequest = h.create.mock.calls[1][0] as {
      operationID: string;
      github: { expectedBranchHead: string };
    };
    expect(retryRequest.operationID).not.toBe(firstRequest.operationID);
    expect(retryRequest.github.expectedBranchHead).toBe('new-head');
  });

  it('resolves a private repository URL after OAuth and sends one setup request with CI enabled', async () => {
    const h = await harness();
    h.component.store.set('github');
    h.component.title.set('Project');
    h.component.spaceID.set('space');
    h.component.githubRepositoryURL.set('https://github.com/owner/repo');
    h.component.create();

    expect(h.connection.resolveOAuthRepository).toHaveBeenCalledWith(
      'owner',
      'repo',
    );
    expect(h.create).toHaveBeenCalledWith(
      expect.objectContaining({
        operationID: expect.any(String),
        ciEnabled: true,
        github: expect.objectContaining({
          repositoryID: 12,
          branch: 'main',
          expectedBranchHead: 'main-head',
        }),
      }),
    );
    expect(h.component['setupStatus']()).toBe('pending_merge');
  });

  it('requests account-wide repo and workflow OAuth scopes together when CI is enabled', async () => {
    const h = await harness();
    h.select();
    h.connection.resolveOAuthRepository.mockReturnValue(
      throwError(() => ({
        status: 401,
        error: { error: { code: 'authorization_required' } },
      })),
    );
    h.component.create();

    expect(h.connection.startOAuth).toHaveBeenCalledWith({
      operationID: expect.any(String),
      owner: 'owner',
      repository: 'repo',
      requiredScopes: ['repo', 'workflow'],
    });
    const draft = JSON.parse(
      sessionStorage.getItem('datatug:new-project:draft') ?? 'null',
    );
    expect(draft).toMatchObject({
      actorID: 'actor',
      ciEnabled: true,
      oauthResumePending: true,
      operationID: expect.any(String),
    });
  });

  it('restarts OAuth with both scopes when create discovers a missing workflow permission', async () => {
    const h = await harness();
    h.select();
    h.create.mockReturnValue(
      throwError(() => ({
        status: 409,
        error: { error: { code: 'workflow_scope_required' } },
      })) as never,
    );
    h.component.create();

    expect(h.connection.startOAuth).toHaveBeenCalledWith({
      operationID: expect.any(String),
      owner: 'owner',
      repository: 'repo',
      requiredScopes: ['repo', 'workflow'],
    });
  });

  it('fails closed when the OAuth redirect draft cannot be persisted', async () => {
    const h = await harness();
    h.select();
    h.connection.resolveOAuthRepository.mockReturnValue(
      throwError(() => ({
        status: 401,
        error: { error: { code: 'authorization_required' } },
      })),
    );
    const setItem = vi
      .spyOn(sessionStorage, 'setItem')
      .mockImplementation(() => {
        throw new DOMException('storage blocked', 'SecurityError');
      });
    h.component.create();

    expect(h.component['formError']()).toContain(
      'could not be saved for the GitHub redirect',
    );
    expect(h.component['oauthStateHash']()).toBeUndefined();
    expect(h.component['oauthResumePending']()).toBe(false);
    expect(h.connection.startOAuth).not.toHaveBeenCalled();
    setItem.mockRestore();
  });

  it('keeps a submit error when a branch list arrives afterwards, and clears its own errors', async () => {
    const h = await harness();
    h.select();
    h.component['formError'].set(
      'Project details could not be saved for the GitHub redirect.',
    );
    h.component.loadBranches();
    expect(h.component['formError']()).toContain(
      'could not be saved for the GitHub redirect',
    );

    h.branches.mockReturnValueOnce(
      throwError(() => new Error('offline')) as never,
    );
    h.component.loadBranches();
    expect(h.component['formError']()).toContain(
      'Branches could not be loaded',
    );
    h.component.loadBranches();
    expect(h.component['formError']()).toBeUndefined();

    h.component['formError'].set(
      'The repository branch could not be verified. Refresh branches and try again.',
    );
    h.component.loadBranches();
    expect(h.component['formError']()).toBeUndefined();
  });

  it('reenables the form when saving the returned OAuth state fails', async () => {
    const h = await harness();
    h.select();
    h.connection.resolveOAuthRepository.mockReturnValue(
      throwError(() => ({
        status: 401,
        error: { error: { code: 'authorization_required' } },
      })),
    );
    const originalSetItem = sessionStorage.setItem.bind(sessionStorage);
    const setItem = vi
      .spyOn(sessionStorage, 'setItem')
      .mockImplementation((key, value) => {
        // Fail the draft write that carries the returned OAuth state hash, whichever
        // earlier storage write happened to come before it in this process.
        if (
          key === 'datatug:new-project:draft' &&
          typeof value === 'string' &&
          value.includes('"oauthStateHash"')
        ) {
          throw new DOMException('storage blocked', 'SecurityError');
        }
        originalSetItem(key, value);
      });
    const assign = vi
      .spyOn(window.location, 'assign')
      .mockImplementation(() => undefined);
    h.component.create();
    h.startResult.next({
      authorizationURL:
        'https://github.com/login/oauth/authorize?state=secure-state',
    });

    await vi.waitFor(() =>
      expect(h.component['formError']()).toContain(
        'could not be saved for the GitHub redirect',
      ),
    );
    expect(h.component['isCreating']()).toBe(false);
    expect(h.component['oauthStateHash']()).toBeUndefined();
    expect(assign).not.toHaveBeenCalled();
    expect(
      sessionStorage.getItem('datatug:new-project:draft') ?? '',
    ).not.toContain('secure-state');
    setItem.mockRestore();
    assign.mockRestore();
  });

  it('stores only a hash of the OAuth state before redirecting to GitHub', async () => {
    const h = await harness();
    h.select();
    h.connection.resolveOAuthRepository.mockReturnValue(
      throwError(() => ({
        status: 401,
        error: { error: { code: 'authorization_required' } },
      })),
    );
    const assign = vi
      .spyOn(window.location, 'assign')
      .mockImplementation(() => undefined);
    const authorizationURL =
      'https://github.com/login/oauth/authorize?state=secure-state';
    h.component.create();
    h.startResult.next({ authorizationURL });

    await vi.waitFor(() =>
      expect(assign).toHaveBeenCalledWith(authorizationURL),
    );
    const stored = sessionStorage.getItem('datatug:new-project:draft') ?? '';
    expect(stored).not.toContain('secure-state');
    expect(JSON.parse(stored)).toMatchObject({
      oauthResumePending: true,
      oauthStateHash: await sha256Hex('secure-state'),
    });
    expect(JSON.parse(stored)).not.toHaveProperty('oauthState');
    assign.mockRestore();
  });

  it('ignores a delayed OAuth start response after the Firebase actor changes', async () => {
    const h = await harness();
    h.select();
    h.connection.resolveOAuthRepository.mockReturnValue(
      throwError(() => ({
        status: 401,
        error: { error: { code: 'authorization_required' } },
      })),
    );
    h.component.create();
    h.userState.next({
      status: 'authenticated',
      user: { uid: 'actor-b' },
      record: { spaces: { space: { title: 'Other Space' } } },
    });
    h.startResult.next({
      authorizationURL:
        'https://github.com/login/oauth/authorize?state=secure-state',
    });

    expect(h.component['oauthStateHash']()).toBeUndefined();
    expect(h.component['isCreating']()).toBe(false);
    expect(sessionStorage.getItem('datatug:new-project:draft')).toBeNull();
  });

  it('keeps the draft and explains when OAuth is not configured for the environment', async () => {
    const h = await harness();
    h.select();
    h.connection.resolveOAuthRepository.mockReturnValue(
      throwError(() => ({
        status: 401,
        error: { error: { code: 'authorization_required' } },
      })),
    );
    h.component.create();
    h.startResult.error({
      status: 503,
      error: { error: { code: 'unavailable' } },
    });

    expect(h.component['formError']()).toContain(
      'not configured for this environment',
    );
    expect(h.component['isCreating']()).toBe(false);
    expect(
      JSON.parse(sessionStorage.getItem('datatug:new-project:draft') ?? 'null'),
    ).toMatchObject({
      actorID: 'actor',
      operationID: expect.any(String),
      oauthResumePending: false,
    });
  });

  it('ignores a delayed workflow-scope create error after the Firebase actor changes', async () => {
    const h = await harness();
    h.select();
    const pendingCreate = new Subject<typeof created>();
    h.create.mockReturnValue(pendingCreate as never);
    h.component.create();
    h.userState.next({
      status: 'authenticated',
      user: { uid: 'actor-b' },
      record: { spaces: { space: { title: 'Other Space' } } },
    });
    pendingCreate.error({
      status: 409,
      error: { error: { code: 'workflow_scope_required' } },
    });

    expect(h.connection.startOAuth).not.toHaveBeenCalled();
    expect(h.component['oauthResumePending']()).toBe(false);
  });

  it('does not navigate from a delayed merged status after the Firebase actor changes', async () => {
    const h = await harness();
    h.select();
    h.component.create();
    const status = new Subject<{
      operationID: string;
      status: 'merged_ready';
      projectID: string;
      setupPR: typeof created.setupPR;
    }>();
    h.createStatus.mockReturnValue(status as never);

    h.component['refreshSetupStatus']();
    h.userState.next({
      status: 'authenticated',
      user: { uid: 'actor-b' },
      record: { spaces: { space: { title: 'Other Space' } } },
    });
    status.next({
      ...created,
      status: 'merged_ready',
      projectID: 'internal-id',
    });

    expect(h.nav.goProject).not.toHaveBeenCalled();
    expect(h.component['setupStatus']()).toBeUndefined();
    expect(h.component['isRefreshingSetup']()).toBe(false);
  });

  it('keeps a proof mismatch in review and never opens it as a ready project', async () => {
    const h = await harness();
    h.select();
    h.component.create();
    const status = new Subject<{
      operationID: string;
      status: 'needs_review';
      setupPR: typeof created.setupPR;
    }>();
    h.createStatus.mockReturnValue(status as never);

    h.component['refreshSetupStatus']();
    status.next({ ...created, status: 'needs_review' });

    expect(h.nav.goProject).not.toHaveBeenCalled();
    expect(h.component['setupStatus']()).toBe('needs_review');
    expect(h.component['isSetupLocked']()).toBe(true);
    expect(h.component['setupStatusMessage']('needs_review')).toContain(
      'could not be verified',
    );
  });

  it('restores a submitted setup as locked while backend status is checked', async () => {
    sessionStorage.setItem(
      'datatug:new-project:draft',
      JSON.stringify({
        actorID: 'actor',
        store: 'github',
        title: 'Project',
        githubFolder: 'datatug',
        spaceID: 'space',
        spaceTitle: '',
        githubRepositoryURL: 'https://github.com/owner/repo',
        ciEnabled: true,
        operationID: '33333333-3333-4333-8333-333333333333',
        operationPayload: '{}',
        projectCreateSubmitted: true,
        setupPR: { url: 'https://github.com/owner/repo/pull/42', number: 42 },
      }),
    );
    const h = await harness(false, {}, true, true);
    h.fixture.detectChanges();

    h.component.create();

    expect(h.component['setupStatus']()).toBe('pending_merge');
    expect(h.component['isSetupLocked']()).toBe(true);
    expect(h.component['setupPR']()).toEqual({
      url: 'https://github.com/owner/repo/pull/42',
      number: 42,
    });
    expect(h.create).not.toHaveBeenCalled();
  });

  it('waits to resume a successful OAuth draft until Firebase restores the matching actor', async () => {
    sessionStorage.setItem(
      'datatug:new-project:draft',
      JSON.stringify({
        actorID: 'actor',
        store: 'github',
        title: 'Project',
        githubFolder: 'datatug',
        spaceID: 'space',
        spaceTitle: '',
        githubRepositoryURL: 'https://github.com/owner/repo',
        ciEnabled: true,
        operationID: '33333333-3333-4333-8333-333333333333',
        operationPayload: JSON.stringify({ title: 'Project' }),
        oauthResumePending: true,
      }),
    );
    const restored = await harness(
      false,
      { oauthResult: 'success' },
      false,
      true,
      'authenticating',
    );
    restored.fixture.detectChanges();
    expect(restored.connection.resolveOAuthRepository).not.toHaveBeenCalled();
    restored.userState.next({
      status: 'authenticated',
      user: { uid: 'actor' },
      record: { spaces: { space: { title: 'My Space' } } },
    });
    await Promise.resolve();
    expect(restored.connection.resolveOAuthRepository).toHaveBeenCalledWith(
      'owner',
      'repo',
    );
    expect(restored.create).toHaveBeenCalledTimes(1);
  });

  it('resumes the same actor-bound OAuth operation automatically and only once', async () => {
    const operationID = '33333333-3333-4333-8333-333333333333';
    const operationPayload = JSON.stringify({
      title: 'Project',
      spaceID: 'space',
      billingIntent: 'personal_pro',
      github: { owner: 'owner', name: 'repo', folder: 'datatug' },
      template: {
        id: 'demo-project-1',
        commit: '436350d41371103be11144ffa346c605f85e1342',
      },
      ciEnabled: true,
    });
    sessionStorage.setItem(
      'datatug:new-project:draft',
      JSON.stringify({
        actorID: 'actor',
        store: 'github',
        title: 'Project',
        githubFolder: 'datatug',
        spaceID: 'space',
        spaceTitle: '',
        githubRepositoryURL: 'https://github.com/owner/repo',
        ciEnabled: true,
        operationID,
        operationPayload,
        oauthResumePending: true,
      }),
    );
    const h = await harness(false, { oauthResult: 'success' }, true, true);
    h.fixture.detectChanges();
    await h.fixture.whenStable();

    expect(h.create).toHaveBeenCalledTimes(1);
    expect(h.create.mock.calls[0][0]).toMatchObject({ operationID });
    expect(
      JSON.parse(sessionStorage.getItem('datatug:new-project:draft') ?? 'null')
        .oauthResumePending,
    ).toBe(false);
  });

  it('forwards Business-only callback intent and its purchased Space to GitHub project creation', async () => {
    const h = await harness(
      false,
      { spaceID: 'A', billingIntent: 'space_business' },
      true,
      false,
      undefined,
      { A: { title: 'Business Space' } },
      'business-only-actor',
    );
    h.select('A');
    h.component.create();
    expect(h.create.mock.calls[0][0]).toMatchObject({
      spaceID: 'A',
      billingIntent: 'space_business',
    });
  });
  it.each([
    ['', 'repo@owner@datatug', 'datatug'],
    ['datatug', 'repo@owner@datatug', 'datatug'],
    ['Folder/Nested/', 'repo@owner@Folder/Nested', 'Folder/Nested'],
  ])(
    'loads branches for folder %s through the canonical project id',
    async (typedFolder, projectId, folder) => {
      const h = await harness();
      h.component.githubFolder.set(typedFolder);
      h.select();
      expect(h.branches).toHaveBeenCalledWith({
        storeId: 'github.com',
        projectId,
      });
      expect(readGithubProjectId(projectId)).toEqual({
        ok: true,
        id: { repo: 'repo', org: 'owner', folder },
      });
      h.component.create();
      expect(h.create.mock.calls[0][0]).toMatchObject({
        github: { folder, branch: 'work' },
      });
    },
  );
  it('requires an explicit Space but can use the verified repository default branch', async () => {
    const h = await harness();
    h.select();
    h.component.spaceID.set('');
    h.component.create();
    expect(h.create).not.toHaveBeenCalled();
    h.component.spaceID.set('space');
    h.component.branch.set('');
    h.component.create();
    expect(h.create).toHaveBeenCalledTimes(1);
  });
  it('never creates for an unsafe folder', async () => {
    const h = await harness();
    h.select();
    h.component.githubFolder.set('../other');
    h.component.create();
    expect(h.create).not.toHaveBeenCalled();
  });
  it.each([
    'my project',
    'é',
    '.hidden',
    'a'.repeat(129),
    'a'.repeat(128) + '/' + 'b'.repeat(128),
  ])(
    'refuses backend-unsupported creation folder %j before branch or project requests',
    async (folder) => {
      const h = await harness();
      h.component.githubFolder.set(folder);
      h.select();
      h.component.create();
      expect(h.branches).not.toHaveBeenCalled();
      expect(h.create).not.toHaveBeenCalled();
    },
  );
  it('handles an invalid repository identity before branch lookup without throwing', async () => {
    const h = await harness();
    h.connection.oauthRepositories.mockReturnValue(
      of({ repositories: [{ ...repo, owner: 'bad@owner' }] }),
    );
    expect(() => h.select()).not.toThrow();
    expect(h.branches).not.toHaveBeenCalled();
    expect(h.component['formError']()).toContain('Choose a repository');
  });
  it('reuses an ambiguous operation and refuses changed details until that outcome is recovered', async () => {
    const h = await harness();
    h.select();
    h.create.mockImplementation(() => throwError(() => ({ status: 0 })));
    h.component.create();
    const request = h.create.mock.calls[0][0];
    const branchCallsAfterResolve = h.branches.mock.calls.length;
    expect(
      JSON.parse(sessionStorage.getItem('datatug:new-project:draft') ?? 'null')
        .resolvedCreateRequest,
    ).toEqual(request);
    h.component.create();
    expect(h.create.mock.calls[1][0]).toEqual(request);
    expect(h.branches).toHaveBeenCalledTimes(branchCallsAfterResolve);
    h.component.title.set('Different');
    h.component.create();
    expect(h.create).toHaveBeenCalledTimes(2);
    expect(h.component['formError']()).toContain('Retry the saved operation');
  });
  it('starts a new request for a branch changed after a definitive create failure', async () => {
    const h = await harness();
    h.select();
    h.create.mockImplementationOnce(() =>
      throwError(() => ({
        status: 403,
        error: { error: { code: 'repository_denied' } },
      })),
    );
    h.component.create();
    const firstRequest = h.create.mock.calls[0][0] as CreateGithubProject;

    h.component.branchChanged('main');
    expect(h.component.branch()).toBe('main');
    h.component.create();

    const retryRequest = h.create.mock.calls[1][0] as CreateGithubProject;
    expect(retryRequest.github.branch).toBe('main');
    expect(retryRequest.github.expectedBranchHead).toBe('main-head');
    expect(retryRequest.operationID).not.toBe(firstRequest.operationID);
  });
  it('explains a bounded private-source refusal and offers the CLI path', async () => {
    const h = await harness();
    h.select();
    h.create.mockImplementationOnce(() =>
      throwError(() => ({
        status: 413,
        error: { error: { code: 'source_too_large' } },
      })),
    );
    h.component.create();
    expect(h.component['formError']()).toContain('DataTug CLI');
    expect(h.component['createNeedsSameOperationRetry']()).toBe(false);
  });

  it('unlocks a typed workflow conflict without reusing its stale branch request', async () => {
    const h = await harness();
    h.select();
    h.create.mockImplementationOnce(() =>
      throwError(() => ({
        status: 409,
        error: { error: { code: 'workflow_conflict' } },
      })),
    );
    h.component.create();
    const firstRequest = h.create.mock.calls[0][0] as CreateGithubProject;

    h.component.branchChanged('main');
    h.component.create();

    expect(
      (h.create.mock.calls[1][0] as CreateGithubProject).github,
    ).toMatchObject({
      branch: 'main',
      expectedBranchHead: 'main-head',
    });
    expect(
      (h.create.mock.calls[1][0] as CreateGithubProject).operationID,
    ).not.toBe(firstRequest.operationID);
  });
  it('re-resolves the same branch and operation after typed not-found status without unlocking intent', async () => {
    const h = await harness();
    h.select();
    h.create.mockImplementationOnce(() =>
      throwError(() => ({
        status: 409,
        error: { error: { code: 'conflict' } },
      })),
    );
    h.createStatus.mockReturnValue(
      throwError(() => ({
        status: 404,
        error: { error: { code: 'not_found' } },
      })) as never,
    );
    h.branches.mockReturnValue(
      of({
        branches: [
          { name: 'main', head: 'main-head' },
          { name: 'work', head: 'fresh-head' },
        ],
        defaultBranch: 'main',
      }),
    );
    h.component.create();
    const firstRequest = h.create.mock.calls[0][0] as CreateGithubProject;
    h.component.create();
    expect(h.create).toHaveBeenCalledTimes(1);

    h.component.branchChanged('main');
    expect(h.component.branch()).toBe('work');
    h.component.create();

    expect(
      (h.create.mock.calls[1][0] as CreateGithubProject).github,
    ).toMatchObject({
      branch: 'work',
      expectedBranchHead: 'fresh-head',
    });
    expect((h.create.mock.calls[1][0] as CreateGithubProject).operationID).toBe(
      firstRequest.operationID,
    );
  });
  it('keeps the original implicit default branch when the repository default changes during recovery', async () => {
    const h = await harness();
    h.select();
    h.component.branchChanged('');
    h.branches
      .mockReturnValueOnce(
        of({
          branches: [{ name: 'main', head: 'main-head' }],
          defaultBranch: 'main',
        }),
      )
      .mockReturnValueOnce(
        of({
          branches: [
            { name: 'main', head: 'fresh-main-head' },
            { name: 'other', head: 'other-head' },
          ],
          defaultBranch: 'other',
        }),
      );
    h.create.mockImplementationOnce(() =>
      throwError(() => ({
        status: 409,
        error: { error: { code: 'conflict' } },
      })),
    );
    h.createStatus.mockReturnValue(
      throwError(() => ({
        status: 404,
        error: { error: { code: 'not_found' } },
      })) as never,
    );
    h.branches.mockReturnValue(
      of({
        branches: [
          { name: 'main', head: 'fresh-main-head' },
          { name: 'other', head: 'other-head' },
        ],
        defaultBranch: 'other',
      }),
    );

    h.component.create();
    const firstRequest = h.create.mock.calls[0][0] as CreateGithubProject;
    expect(firstRequest.github.branch).toBe('main');
    h.component.create(); // conflict status lookup
    h.component.create(); // resolve fresh head on the same operation

    const recovered = h.create.mock.calls[1][0] as CreateGithubProject;
    expect(recovered.operationID).toBe(firstRequest.operationID);
    expect(recovered.github).toMatchObject({
      branch: 'main',
      expectedBranchHead: 'fresh-main-head',
    });
    expect(h.component.branch()).toBe('main');
  });
  it('rediscovers canonical pending inputs when the original request wins recovery status', async () => {
    const h = await harness();
    h.select();
    h.create.mockImplementationOnce(() =>
      throwError(() => ({
        status: 409,
        error: { error: { code: 'conflict' } },
      })),
    );
    h.component.create();
    h.createStatus.mockReturnValue(
      of({ ...created, status: 'initializing' }) as never,
    );
    h.pendingGithubProjectSetups.mockReturnValue(
      of({ setups: [pendingSetup], truncated: false }),
    );

    h.component.create();

    expect(h.pendingGithubProjectSetups).toHaveBeenCalled();
    expect(h.component['pendingGithubSetups']()).toEqual([pendingSetup]);
    expect(h.component['isCreateRetryLocked']()).toBe(true);
  });
  it('keeps a prior uncertain operation locked after a later definitive denial', async () => {
    const h = await harness();
    h.select();
    h.create.mockImplementationOnce(() => throwError(() => ({ status: 0 })));
    h.component.create();
    const firstRequest = h.create.mock.calls[0][0] as CreateGithubProject;
    h.create.mockImplementationOnce(() =>
      throwError(() => ({
        status: 409,
        error: { error: { code: 'workflow_conflict' } },
      })),
    );
    h.createStatus.mockReturnValue(
      of({ ...created, status: 'initializing' }) as never,
    );
    h.component.create();

    h.component.branchChanged('main');
    expect(h.component.branch()).toBe('work');
    h.component.create();
    expect(h.createStatus).toHaveBeenCalledWith({
      operationID: firstRequest.operationID,
      repositoryID: firstRequest.github.repositoryID,
      owner: firstRequest.github.owner,
      name: firstRequest.github.name,
    });
    expect(h.component['isCreateRetryLocked']()).toBe(true);
  });
  it('clears retry state after a closed operation so a fresh setup can start', async () => {
    const h = await harness();
    h.select();
    h.create.mockImplementationOnce(() => throwError(() => ({ status: 0 })));
    h.component.create();
    h.create.mockImplementationOnce(() =>
      throwError(() => ({
        status: 409,
        error: { error: { code: 'conflict' } },
      })),
    );
    h.component.create();
    h.createStatus.mockReturnValue(
      of({ ...created, status: 'closed_unmerged' }) as never,
    );
    h.component.create();
    expect(h.component['setupStatus']()).toBe('closed_unmerged');

    h.component['retryClosedSetup']();

    expect(h.create).toHaveBeenCalledTimes(3);
    expect(h.component['isCreateRetryLocked']()).toBe(false);
  });
  it('explains a restored uncertain copy without changing its retry identity', async () => {
    const source = {
      kind: 'github-project' as const,
      repositoryID: 42,
      owner: 'datatug',
      name: 'datatug-demo-project',
      folder: 'demo-project-1',
      branch: 'main',
      commit: 'a'.repeat(40),
      tree: 'b'.repeat(40),
    };
    const first = await harness(false, {
      store: 'github',
      source: JSON.stringify(source),
    });
    first.component.ngOnInit();
    first.select();
    first.create.mockImplementation(() => throwError(() => ({ status: 0 })));
    first.component.create();
    const request = first.create.mock.calls[0][0];
    const saved = sessionStorage.getItem('datatug:new-project:draft');

    const restored = await harness(false, { store: 'github' }, true, true);
    restored.fixture.detectChanges();
    await restored.fixture.whenStable();
    expect(restored.create).not.toHaveBeenCalled();
    expect(restored.component['formError']()).toBeUndefined();
    expect(
      restored.fixture.nativeElement.querySelector('[role="status"]')
        ?.textContent,
    ).toContain(
      'Your saved project request has not been confirmed. Retry the same operation before changing the destination.',
    );
    expect(restored.component.copySource()).toEqual(source);
    expect(restored.component['isCreateRetryLocked']()).toBe(true);
    expect(
      JSON.parse(sessionStorage.getItem('datatug:new-project:draft') ?? 'null')
        .resolvedCreateRequest,
    ).toEqual(JSON.parse(saved ?? 'null').resolvedCreateRequest);

    restored.create.mockReturnValue(new Subject<typeof created>());
    restored.component.create();
    await restored.fixture.whenStable();
    expect(restored.create.mock.calls[0][0]).toEqual(request);
    expect(
      restored.fixture.nativeElement.querySelector('[role="status"]'),
    ).toBeNull();
    expect(restored.component['isCreating']()).toBe(true);
  });
  it('does not show uncertainty guidance for a restored confirmed setup', async () => {
    const first = await harness();
    first.select();
    first.component.create();
    const restored = await harness(false, { store: 'github' }, true, true);
    restored.fixture.detectChanges();
    await restored.fixture.whenStable();
    expect(restored.component['setupStatus']()).toBe('pending_merge');
    expect(
      restored.fixture.nativeElement.querySelector('[role="status"]'),
    ).toBeNull();
  });
  it('does not show saved-outcome guidance on an ordinary form', async () => {
    const h = await harness();
    h.fixture.detectChanges();
    await h.fixture.whenStable();
    expect(h.fixture.nativeElement.querySelector('[role="status"]')).toBeNull();
  });
  it('locks branch and repository refresh until an uncertain operation is retried unchanged', async () => {
    const h = await harness();
    h.select();
    h.create.mockImplementation(() => throwError(() => ({ status: 0 })));
    h.component.create();
    const request = h.create.mock.calls[0][0] as CreateGithubProject;
    h.fixture.detectChanges();
    const repositoryCalls = h.connection.oauthRepositories.mock.calls.length;

    h.component.branchChanged('main');
    h.component.loadGithubRepos();
    expect(h.component.branch()).toBe('work');
    expect(h.connection.oauthRepositories).toHaveBeenCalledTimes(
      repositoryCalls,
    );
    const refresh = Array.from(
      h.fixture.nativeElement.querySelectorAll(
        'ion-button',
      ) as NodeListOf<HTMLElement>,
    ).find((button) =>
      button.textContent.includes('Refresh connected repositories'),
    ) as HTMLElement;
    expect((refresh as unknown as { disabled: boolean }).disabled).toBe(true);

    h.component.create();
    expect(h.create.mock.calls[1][0]).toEqual(request);
    h.component.cancel();
    expect(sessionStorage.getItem('datatug:new-project:draft')).not.toBeNull();
  });
  it('preserves the default-branch retry when restoration materializes its name', async () => {
    const h = await harness();
    h.select();
    h.component.branch.set('');
    h.create.mockImplementation(() => throwError(() => ({ status: 0 })));
    h.component.create();
    const request = h.create.mock.calls[0][0] as CreateGithubProject;
    expect(request.github.branch).toBe('main');

    h.component.branch.set('main');
    h.component.create();
    expect(h.create.mock.calls[1][0]).toEqual(request);
  });
  it('migrates a pre-branch-identity draft without changing its uncertain operation', async () => {
    const first = await harness();
    first.select();
    first.create.mockImplementation(() => throwError(() => ({ status: 0 })));
    first.component.create();
    const saved = JSON.parse(
      sessionStorage.getItem('datatug:new-project:draft') ?? 'null',
    );
    const request = first.create.mock.calls[0][0] as CreateGithubProject;
    delete saved.operationBranch;
    delete saved.createNeedsSameOperationRetry;
    const legacyIntent = JSON.parse(saved.operationPayload);
    delete legacyIntent.selectedBranch;
    saved.operationPayload = JSON.stringify(legacyIntent);
    // The restoring page reads the pre-branch-identity draft; serve it from the read, not a second write to storage.
    const legacyDraft = JSON.stringify(saved);
    const readStorage = sessionStorage.getItem.bind(sessionStorage);
    const legacyRead = vi
      .spyOn(sessionStorage, 'getItem')
      .mockImplementation((key: string) =>
        key === 'datatug:new-project:draft' ? legacyDraft : readStorage(key),
      );

    const restored = await harness(false, {}, true, true);
    restored.fixture.detectChanges();
    await restored.fixture.whenStable();
    legacyRead.mockRestore();
    restored.component.create();

    expect(restored.create).toHaveBeenCalledTimes(1);
    expect(restored.create.mock.calls[0][0]).toEqual(request);
    expect(
      (restored.create.mock.calls[0][0] as CreateGithubProject).operationID,
    ).toBe(request.operationID);
  });
  it('does not send the create mutation when persisting its in-flight lock fails', async () => {
    const h = await harness();
    h.select();
    const originalSetItem = sessionStorage.setItem.bind(sessionStorage);
    let writes = 0;
    vi.spyOn(sessionStorage, 'setItem').mockImplementation((key, value) => {
      writes++;
      if (writes === 3)
        throw new DOMException('storage blocked', 'SecurityError');
      originalSetItem(key, value);
    });

    h.component.create();

    expect(h.create).not.toHaveBeenCalled();
    expect(h.component['isCreating']()).toBe(false);
    expect(h.component['formError']()).toContain('could not be saved');
  });
  it.each([
    [
      { status: 403, error: { error: { code: 'repository_denied' } } },
      'GitHub access',
    ],
    [
      { status: 409, error: { error: { code: 'reauthorization_required' } } },
      'Reconnect GitHub',
    ],
    [
      { status: 409, error: { error: { code: 'github_not_connected' } } },
      'Connect GitHub, then try',
    ],
  ])(
    'explains a definitive create denial and preserves operation identity on retry',
    async (failure, notice) => {
      const h = await harness();
      h.select();
      h.fixture.detectChanges();
      const pending = new Subject();
      h.create.mockReturnValue(pending as never);
      h.component.create();
      const firstRequest = h.create.mock.calls[0][0];
      pending.error(failure);
      await h.fixture.whenStable();
      expect(h.fixture.nativeElement.textContent).toContain(notice);
      h.component.create();
      expect(h.create.mock.calls[1][0]).toEqual(firstRequest);
    },
  );
  it('keeps the same operation for an explicit uncertain outcome', async () => {
    const h = await harness();
    h.select();
    h.create.mockImplementation(() =>
      throwError(() => ({
        status: 409,
        error: { error: { code: 'outcome_uncertain' } },
      })),
    );
    h.component.create();
    const request = h.create.mock.calls[0][0] as CreateGithubProject;
    h.component.create();
    expect(h.create.mock.calls[1][0]).toEqual(request);
  });
  it.each([
    [
      { status: 409, error: { error: { code: 'conflict' } } },
      'branch, folder or shared-project limit',
    ],
    [{ status: 409 }, 'Creation was not confirmed'],
  ])(
    'retains the operation for a conflict that may follow a provider commit',
    async (failure, notice) => {
      const h = await harness();
      h.select();
      h.fixture.detectChanges();
      const pending = new Subject();
      h.create.mockReturnValue(pending as never);
      h.component.create();
      const request = h.create.mock.calls[0][0] as CreateGithubProject;
      pending.error(failure);
      await h.fixture.whenStable();
      expect(h.fixture.nativeElement.textContent).toContain(notice);
      h.component.create();
      if (failure && typeof failure === 'object' && 'error' in failure) {
        expect(h.create).toHaveBeenCalledTimes(1);
        expect(h.createStatus).toHaveBeenCalledWith({
          operationID: request.operationID,
          repositoryID: request.github.repositoryID,
          owner: request.github.owner,
          name: request.github.name,
        });
      } else {
        expect(h.create.mock.calls[1][0]).toEqual(request);
      }
    },
  );
  it('ignores out-of-order branch lists after repository selection changes', async () => {
    const h = await harness();
    h.select();
    const old = new Subject();
    h.branches.mockReturnValue(old as never);
    h.component.repositoryChanged(repo.id);
    h.component.repositoryChanged(999);
    old.next({ branches: [{ name: 'stale', head: 'stale' }] });
    h.component.branch.set('stale');
    h.component.create();
    expect(h.create).not.toHaveBeenCalled();
  });
  it('reenables the visible submit button on asynchronous failure without manual repaint', async () => {
    const h = await harness();
    h.select();
    const pending = new Subject();
    h.create.mockReturnValue(pending as never);
    h.fixture.detectChanges();
    h.component.create();
    await h.fixture.whenStable();
    pending.error({ status: 403 });
    await h.fixture.whenStable();
    expect(h.fixture.nativeElement.textContent).toContain(
      'Project creation was denied',
    );
    expect(
      h.fixture.nativeElement.querySelector(
        '[data-testid=new-project-submit] ion-label',
      ).textContent,
    ).toBe('Create new project');
  });
  it('does not let repository refresh invalidate an in-flight successful create', async () => {
    const h = await harness();
    h.select();
    const pendingCreate = new Subject<typeof created>();
    h.create.mockReturnValue(pendingCreate as never);
    const repositoryCalls = h.connection.oauthRepositories.mock.calls.length;

    h.component.create();
    expect(h.component['isCreating']()).toBe(true);
    h.component.loadGithubRepos();
    expect(h.connection.oauthRepositories).toHaveBeenCalledTimes(
      repositoryCalls,
    );

    pendingCreate.next(created);
    expect(h.component['isCreating']()).toBe(false);
    expect(h.component['setupStatus']()).toBe('pending_merge');
  });
  it('disables the connected repository refresh control while create is active', async () => {
    const h = await harness();
    h.component.store.set('github');
    h.fixture.detectChanges();
    h.component['isCreating'].set(true);
    h.fixture.detectChanges();

    const refresh = Array.from(
      h.fixture.nativeElement.querySelectorAll(
        'ion-button',
      ) as NodeListOf<HTMLElement>,
    ).find((button) =>
      button.textContent.includes('Refresh connected repositories'),
    ) as HTMLElement;
    expect((refresh as unknown as { disabled: boolean }).disabled).toBe(true);
  });
  it('does not render a direct provider repository-create/write flow', async () => {
    const h = await harness();
    h.select();
    h.fixture.detectChanges();
    expect(
      h.fixture.nativeElement.querySelector(
        'ion-select-option[value="__new__"]',
      ),
    ).toBeNull();
    expect(
      h.fixture.nativeElement.querySelector('a[href="https://github.com/new"]'),
    ).toBeTruthy();
  });
});

describe('isNewProjectFormValid', () => {
  const complete = {
    title: 'My project',
    store: 'github' as const,
    signedIn: true,
    hasRepository: true,
    folderValid: true,
    hasSpace: true,
  };
  it.each([
    ['a complete GitHub form', complete, true],
    [
      'a Cloud form with a title',
      {
        ...complete,
        store: 'cloud' as const,
        hasRepository: false,
        hasSpace: false,
      },
      true,
    ],
    ['a short title', { ...complete, title: ' a ' }, false],
    [
      'a title over 30 characters',
      { ...complete, title: 'x'.repeat(31) },
      false,
    ],
    ['no repository', { ...complete, hasRepository: false }, false],
    ['an invalid folder', { ...complete, folderValid: false }, false],
    ['no Space', { ...complete, hasSpace: false }, false],
    [
      'signed out on GitHub: the title alone, so Create can ask for sign-in',
      {
        ...complete,
        signedIn: false,
        hasRepository: false,
        folderValid: false,
        hasSpace: false,
      },
      true,
    ],
    [
      'signed out with no title',
      { ...complete, signedIn: false, title: '' },
      false,
    ],
  ])('%s → %s', (_name, form, valid) => {
    expect(isNewProjectFormValid(form)).toBe(valid);
  });
});

describe('Cloud create acknowledgement ownership', () => {
  const acknowledgement = {
    spaceID: 'space-new',
    projectID: 'cloud-id',
    environmentID: 'dev',
  };
  async function pendingCreate() {
    const h = await harness();
    const pending = new Subject<typeof acknowledgement>();
    h.createCloud.mockReturnValueOnce(pending);
    h.fixture.detectChanges();
    await h.fixture.whenStable();
    h.component.title.set('Original project');
    h.component.create();
    return { ...h, pending };
  }
  it('does not dispatch when the uncertain command cannot be persisted', async () => {
    const h = await harness();
    h.fixture.detectChanges();
    await h.fixture.whenStable();
    h.component.title.set('Original project');
    const save = vi.spyOn(sessionStorage, 'setItem').mockImplementation(() => {
      throw new Error('storage unavailable');
    });
    try {
      h.component.create();
      expect(h.createCloud).not.toHaveBeenCalled();
      expect(h.component['isCreating']()).toBe(false);
    } finally {
      save.mockRestore();
    }
  });
  it('does not dispatch when the saved uncertain command cannot be read', async () => {
    const h = await harness();
    h.fixture.detectChanges();
    await h.fixture.whenStable();
    h.component.title.set('Original project');
    const read = vi.spyOn(sessionStorage, 'getItem').mockImplementation(() => {
      throw new Error('storage unavailable');
    });
    try {
      expect(() => h.component.create()).not.toThrow();
      expect(h.createCloud).not.toHaveBeenCalled();
      expect(h.component['isCreating']()).toBe(false);
      expect(h.component['formError']()).toContain('could not be read');
    } finally {
      read.mockRestore();
    }
    const persistedDraft = sessionStorage.getItem('datatug:new-project:draft');
    if (persistedDraft === null)
      throw new Error('Expected the persisted project draft.');
    expect(JSON.parse(persistedDraft)).toMatchObject({
      actorID: 'actor',
      cloudRetryLocked: false,
      title: 'Original project',
    });
  });
  it.each([false, true])(
    'fails closed if saved command reads fail after dispatch (left=%s)',
    async (left) => {
      const h = await pendingCreate();
      const saved = sessionStorage.getItem('datatug:new-project:draft');
      if (left) {
        h.component.ionViewWillLeave();
        h.component.ionViewWillEnter();
      }
      const read = vi
        .spyOn(sessionStorage, 'getItem')
        .mockImplementation(() => {
          throw new Error('storage unavailable');
        });
      try {
        expect(() => h.pending.next(acknowledgement)).not.toThrow();
      } finally {
        read.mockRestore();
      }
      await h.fixture.whenStable();
      expect(h.nav.goProject).not.toHaveBeenCalled();
      expect(h.component['isCreating']()).toBe(false);
      expect(sessionStorage.getItem('datatug:new-project:draft')).toBe(saved);
      if (!left)
        expect(h.component['formError']()).toContain('could not be confirmed');
    },
  );
  it('accepts fresh GitHub authorization notices after a cached Cloud retry is refused', async () => {
    const h = await pendingCreate();
    const authorization = TestBed.inject(GithubAuthorizationStateService);
    const retry = new Subject<typeof acknowledgement>();
    h.createCloud.mockReturnValueOnce(retry);
    h.component.ionViewWillLeave();
    expect(h.component.githubRequestFloor()).toBe(Number.MAX_SAFE_INTEGER);
    authorization.beginRequest();
    h.router.url = '/new-project?store=github';
    h.component.ionViewWillEnter();
    expect(h.component.githubRequestFloor()).toBe(authorization.captureFloor());
    h.component.create();
    retry.error({ status: 400 });
    expect(h.component['isCreateRetryLocked']()).toBe(false);
    h.pendingGithubProjectSetups.mockReturnValue(
      of({ setups: [pendingSetup], truncated: false }),
    );
    h.component.storeChanged('github');
    await h.fixture.whenStable();
    const banner = h.fixture.debugElement.query(
      By.directive(GitHubReauthorizationBannerComponent),
    ).componentInstance as GitHubReauthorizationBannerComponent;
    expect(banner.required()).toBe(false);
    const notice = {
      ref: h.component['pendingSetupProjectRef'](pendingSetup),
      requiredScopes: ['repo'] as const,
      reason: 'access_denied' as const,
      operation: `setup:status:${pendingSetup.operationID}`,
      requestID: authorization.beginRequest(),
    };
    h.githubReauthorizationRequired.next(notice);
    await h.fixture.whenStable();
    expect(banner.required()).toBe(true);
    expect(h.component['isCreating']()).toBe(false);
    expect(h.nav.goProject).not.toHaveBeenCalled();
  });
  it.each([
    ['github', 'success'],
    ['github', 'error'],
    ['local', 'success'],
    ['local', 'error'],
    ['bogus', 'success'],
    ['bogus', 'error'],
  ] as const)(
    'settles cached Cloud recovery after entering %s (%s)',
    async (store, outcome) => {
      const h = await pendingCreate();
      const request = h.createCloud.mock.calls[0][0];
      const retry = new Subject<typeof acknowledgement>();
      h.createCloud.mockReturnValueOnce(retry);
      h.component.ionViewWillLeave();
      h.router.url = `/new-project?store=${store}&agentStore=localhost:1234`;
      h.component.ionViewWillEnter();
      expect(h.component.store()).toBe('cloud');
      expect(h.router.navigate).toHaveBeenCalledWith(
        [],
        expect.objectContaining({
          queryParams: { store: 'cloud', agentStore: null },
          replaceUrl: true,
        }),
      );
      h.component.create();
      expect(h.createCloud.mock.calls[1][0]).toEqual(request);
      h.pending.next(acknowledgement);
      expect(h.nav.goProject).not.toHaveBeenCalled();
      expect(h.component['isCreating']()).toBe(true);
      if (outcome === 'success') retry.next(acknowledgement);
      else retry.error({ status: 503 });
      await h.fixture.whenStable();
      expect(h.component['isCreating']()).toBe(false);
      expect(h.create).not.toHaveBeenCalled();
      expect(h.local.create).not.toHaveBeenCalled();
      if (outcome === 'success') expect(h.nav.goProject).toHaveBeenCalledOnce();
      else {
        expect(h.nav.goProject).not.toHaveBeenCalled();
        const persistedDraft = sessionStorage.getItem(
          'datatug:new-project:draft',
        );
        if (persistedDraft === null)
          throw new Error('Expected the persisted project draft.');
        expect(JSON.parse(persistedDraft)).toMatchObject({
          cloudCommandID: request.commandID,
          title: request.title,
          cloudRetryLocked: true,
        });
        expect(h.component['formError']()).toContain('could not confirm');
      }
    },
  );
  it.each(['github', 'local'])(
    'recovers an uncertain Cloud command before cold entry to %s',
    async (store) => {
      const original = await pendingCreate();
      const request = original.createCloud.mock.calls[0][0];
      const saved = sessionStorage.getItem('datatug:new-project:draft');
      original.fixture.destroy();
      const h = await harness(false, { store }, true, true);
      h.fixture.detectChanges();
      await h.fixture.whenStable();
      h.component.ionViewWillEnter();
      expect(h.component.store()).toBe('cloud');
      expect(h.component.title()).toBe('Original project');
      expect(h.component['formError']()).toContain('unconfirmed');
      expect(sessionStorage.getItem('datatug:new-project:draft')).toBe(saved);
      h.component.create();
      expect(h.createCloud).toHaveBeenCalledWith(request);
      expect(h.create).not.toHaveBeenCalled();
      expect(h.local.create).not.toHaveBeenCalled();
    },
  );
  it.each([false, true])(
    'restores the prior retry lock after a pre-dispatch save failure (locked=%s)',
    async (locked) => {
      const h = await harness();
      h.fixture.detectChanges();
      await h.fixture.whenStable();
      h.component.title.set('Original project');
      h.component['cloudRetryLocked'].set(locked);
      const command = h.component['cloudCommandID']();
      const save = vi
        .spyOn(sessionStorage, 'setItem')
        .mockImplementation(() => {
          throw new Error('storage unavailable');
        });
      try {
        h.component.create();
        expect(h.createCloud).not.toHaveBeenCalled();
        expect(h.component['cloudRetryLocked']()).toBe(locked);
        expect(h.component['cloudCommandID']()).toBe(command);
        expect(h.component['isCreating']()).toBe(false);
      } finally {
        save.mockRestore();
      }
    },
  );
  it.each([false, true])(
    'restores the prior persisted retry lock after a pre-dispatch read failure (locked=%s)',
    async (locked) => {
      const h = await harness();
      h.fixture.detectChanges();
      await h.fixture.whenStable();
      h.component.title.set('Original project');
      h.component['cloudRetryLocked'].set(locked);
      const command = h.component['cloudCommandID']();
      const read = vi
        .spyOn(sessionStorage, 'getItem')
        .mockImplementation(() => {
          throw new Error('storage unavailable');
        });
      try {
        h.component.create();
        expect(h.createCloud).not.toHaveBeenCalled();
        expect(h.component['cloudRetryLocked']()).toBe(locked);
        expect(h.component['isCreating']()).toBe(false);
      } finally {
        read.mockRestore();
      }
      const persistedDraft = sessionStorage.getItem(
        'datatug:new-project:draft',
      );
      if (persistedDraft === null)
        throw new Error('Expected the persisted project draft.');
      expect(JSON.parse(persistedDraft)).toMatchObject({
        cloudCommandID: command,
        cloudRetryLocked: locked,
      });
    },
  );
  it.each(['success', 'error'] as const)(
    'releases only its visible busy state after the saved draft changes (%s)',
    async (outcome) => {
      const h = await pendingCreate();
      const command = h.component['cloudCommandID']();
      const replacement = JSON.stringify({
        actorID: 'actor',
        store: 'cloud',
        title: 'Newer draft',
        cloudCommandID: 'replacement-command',
      });
      sessionStorage.setItem('datatug:new-project:draft', replacement);
      if (outcome === 'success') h.pending.next(acknowledgement);
      else h.pending.error({ status: 400 });
      await h.fixture.whenStable();
      expect(h.component['isCreating']()).toBe(false);
      expect(h.component['formError']()).toContain(
        'Saved project details changed',
      );
      expect(h.component['cloudCommandID']()).toBe(command);
      expect(h.component['cloudRetryLocked']()).toBe(true);
      expect(h.component.title()).toBe('Original project');
      expect(sessionStorage.getItem('datatug:new-project:draft')).toBe(
        replacement,
      );
      expect(h.nav.goProject).not.toHaveBeenCalled();
      expect(h.createCloud).toHaveBeenCalledOnce();
    },
  );
  it('explains the session boundary after an uncertain Cloud result', async () => {
    const h = await pendingCreate();
    h.pending.error({ status: 503 });
    await h.fixture.whenStable();
    expect(h.component['formError']()).toContain(
      'while this session continues',
    );
    expect(h.component['formError']()).toContain(
      'sign out or switch accounts, check My projects',
    );
    expect(h.component['cloudRetryLocked']()).toBe(true);
  });
  it('persists the actor-bound uncertain command before a delayed same-visit success', async () => {
    const h = await pendingCreate();
    const persistedDraft = sessionStorage.getItem('datatug:new-project:draft');
    if (persistedDraft === null)
      throw new Error('Expected the persisted project draft.');
    const saved = JSON.parse(persistedDraft);
    expect(saved).toMatchObject({
      actorID: 'actor',
      title: 'Original project',
      cloudRetryLocked: true,
      cloudCommandID: h.createCloud.mock.calls[0][0].commandID,
    });
    h.pending.next(acknowledgement);
    await h.fixture.whenStable();
    expect(h.nav.goProject).toHaveBeenCalledOnce();
    expect(sessionStorage.getItem('datatug:new-project:draft')).toBeNull();
    expect(h.component['isCreating']()).toBe(false);
    expect(h.component['isCreateRetryLocked']()).toBe(false);
    h.component.create();
    expect(h.createCloud.mock.calls[1][0].commandID).not.toBe(
      saved.cloudCommandID,
    );
  });
  it.each(['success', 'error'] as const)(
    'retains recovery without publishing a late %s into a cached reentry',
    async (outcome) => {
      const h = await pendingCreate();
      const saved = sessionStorage.getItem('datatug:new-project:draft');
      h.component.ionViewWillLeave();
      h.router.url = '/elsewhere';
      h.router.url = '/new-project?store=cloud';
      h.component.ionViewWillEnter();
      h.component['formError'].set('Current visit feedback');
      if (outcome === 'success') h.pending.next(acknowledgement);
      else h.pending.error({ status: 400 });
      await h.fixture.whenStable();
      expect(h.nav.goProject).not.toHaveBeenCalled();
      expect(h.component['formError']()).toBe('Current visit feedback');
      expect(h.component['isCreating']()).toBe(false);
      expect(sessionStorage.getItem('datatug:new-project:draft')).toBe(saved);
      h.component.create();
      expect(h.createCloud.mock.calls[1][0]).toEqual(
        h.createCloud.mock.calls[0][0],
      );
    },
  );
  it.each(['store', 'draft', 'actor'] as const)(
    'does not acknowledge after the owning %s changes',
    async (change) => {
      const h = await pendingCreate();
      if (change === 'store') h.component.store.set('github');
      if (change === 'draft')
        sessionStorage.setItem(
          'datatug:new-project:draft',
          JSON.stringify({ title: 'New draft' }),
        );
      if (change === 'actor') {
        h.userState.next({
          ...h.userState.value,
          user: { uid: 'replacement' },
        });
        await h.fixture.whenStable();
      }
      const saved = sessionStorage.getItem('datatug:new-project:draft');
      h.pending.next(acknowledgement);
      await h.fixture.whenStable();
      expect(h.nav.goProject).not.toHaveBeenCalled();
      expect(sessionStorage.getItem('datatug:new-project:draft')).toBe(saved);
    },
  );
});

describe('Cancel after an unconfirmed Cloud create', () => {
  it('keeps the draft, so reopening retries the same command instead of making a second Space', async () => {
    const h = await harness();
    h.createCloud.mockReturnValueOnce(throwError(() => ({ status: 503 })));
    h.component.title.set('My first project');
    h.component.create();
    const commandID = h.createCloud.mock.calls[0][0].commandID;
    h.component.cancel();
    const draft = JSON.parse(
      sessionStorage.getItem('datatug:new-project:draft') ?? '{}',
    );
    expect(draft).toMatchObject({
      cloudCommandID: commandID,
      cloudRetryLocked: true,
      title: 'My first project',
    });
  });
});
