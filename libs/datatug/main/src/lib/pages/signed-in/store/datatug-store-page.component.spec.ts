import {
  CUSTOM_ELEMENTS_SCHEMA,
  provideZonelessChangeDetection,
} from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, RouterLink, provideRouter } from '@angular/router';
import { provideIonicAngular } from '@ionic/angular/provide';
import { addIcons } from 'ionicons';
import { add, hourglassOutline } from 'ionicons/icons';
import {
  IonBackButton,
  IonButton,
  IonButtons,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
  IonContent,
  IonHeader,
  IonIcon,
  IonInput,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonList,
  IonMenuButton,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';
import { SneatErrorCardComponent } from '@sneat/components';
import { ErrorLogger } from '@sneat/core';
import { BehaviorSubject, Subject, map, of, type Observable } from 'rxjs';

import {
  DatatugStorePageComponent,
  GITHUB_DEMO_PROJECTS,
} from './datatug-store-page.component';
import { DatatugStoreService } from '../../../services/repo/datatug-store.service';
import { DatatugNavService } from '../../../services/nav/datatug-nav.service';
import {
  AgentStateService,
  IAgentState,
} from '../../../services/repo/agent-state.service';
import { NewProjectService } from '../../../project/new-project/new-project.service';
import {
  DatatugUserService,
  IDatatugUserState,
} from '../../../services/base/datatug-user-service';
import { provideMockErrorLogger } from '../../../testing/error-logger.spec-helper';

// The app registers its icon set in main.ts. Register only those used by the
// real store template so happy-dom embeds SVGs without network fetches.
addIcons({ add, hourglassOutline });

// The one shared demo project listed under the GitHub store (G-A1c; the home page's entry).
const DEMO_PROJECT_ID = 'datatug-demo-project@datatug@demo-project-1';
// What the "Open a GitHub project" form is pre-filled with (datatug/datatug-demo-project, folder demo-project-1).
const FORM_DEFAULT_PROJECT_ID = 'datatug-demo-project@datatug@demo-project-1';

// Real-template imports for the `describe('project list gating ...')` block
// below, minus `DatatugServicesStoreModule` (the real component's own
// import): that module's `providers` — `DatatugStoreService`,
// `AgentStateService`, `DatatugStoreServiceFactory`,
// `DatatugStoreFirestoreService` (which itself needs a real `Firestore`
// injectable, `provideFirestore()`, not set up in any spec here), ... — are
// scoped to the component's own injector and would shadow the root-level
// mocks configured per test below. Every other real template dependency
// (Ionic components, `RouterLink`, `SneatErrorCardComponent`) is kept so the
// actual template (not a stand-in) is what's under test.
const REAL_TEMPLATE_IMPORTS = [
  SneatErrorCardComponent,
  RouterLink,
  IonHeader,
  IonToolbar,
  IonButtons,
  IonMenuButton,
  IonBackButton,
  IonTitle,
  IonContent,
  IonCard,
  IonList,
  IonItemDivider,
  IonLabel,
  IonButton,
  IonIcon,
  IonItem,
  IonCardHeader,
  IonCardTitle,
  IonCardContent,
  IonInput,
];

/** Matches `db-model-page.component.spec.ts`'s own `window.history` mock
 * pattern (this file's `store` is the analogue of that spec's `dbmodel`). */
function setHistoryState(state: unknown): void {
  Object.defineProperty(window, 'history', {
    value: { ...window.history, state },
    writable: true,
    configurable: true,
  });
}

describe('StorePageComponent', () => {
  let component: DatatugStorePageComponent;
  let fixture: ComponentFixture<DatatugStorePageComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DatatugStorePageComponent],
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
        { provide: DatatugStoreService, useValue: { getProjects: vi.fn() } },
        {
          provide: DatatugNavService,
          useValue: { goProject: vi.fn(), goStore: vi.fn() },
        },
        {
          provide: AgentStateService,
          useValue: { watchAgentInfo: vi.fn(() => of()) },
        },
        {
          provide: NewProjectService,
          useValue: { navigateToNewProjectPage: vi.fn() },
        },
        {
          provide: DatatugUserService,
          useValue: {
            datatugUserState: of({ status: undefined, record: undefined }),
          },
        },
      ],
    })
      .overrideComponent(DatatugStorePageComponent, {
        set: {
          imports: [],
          template: '',
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          providers: [],
        },
      })
      .compileComponents();

    fixture = TestBed.createComponent(DatatugStorePageComponent);
    component = fixture.componentInstance;
  });

  afterEach(() => {
    // `window.history` is a shared global — clear it after every test so a
    // state left behind here can't leak into an unrelated test/spec file.
    setHistoryState(null);
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  describe('storeDisplayId', () => {
    it('shows an http- prefixed host:port storeId as a real URL', () => {
      component.storeId.set('http-localhost:8989');
      expect(component.storeDisplayId).toBe('http://localhost:8989');
    });

    it('shows a bare host:port storeId unchanged, with no scheme to display', () => {
      component.storeId.set('localhost:8989');
      expect(component.storeDisplayId).toBe('localhost:8989');
    });

    it('shows firestore unchanged, which has no url', () => {
      component.storeId.set('firestore');
      expect(component.storeDisplayId).toBe('firestore');
    });

    it('is empty when storeId is not yet set', () => {
      component.storeId.set(undefined);
      expect(component.storeDisplayId).toBe('');
    });
  });

  describe('processStoreId', () => {
    it('applies the agentState watchAgentInfo emits (a bare-array merge() argument makes takeUntil complete before the source ever subscribes, e2e/journey/store-id-scheme.spec.ts)', () => {
      const emittedState: IAgentState = {
        isNotAvailable: true,
        lastCheckedAt: new Date(),
      };
      const agentStateService = TestBed.inject(AgentStateService) as {
        watchAgentInfo: (storeId: string) => Observable<IAgentState>;
      };
      agentStateService.watchAgentInfo = () => of(emittedState);

      component.processStoreId('http-localhost:8989');

      expect(component.agentState()).toEqual(emittedState);
    });
  });

  describe('constructor with a GitHub store passed via window.history.state', () => {
    // Reproduces the founder's report: the home page's "Project stores" card
    // (`MyStoresComponent.goStore()`) navigates with
    // `state: { store: { ref, brief } }`; the constructor used to
    // unconditionally `throw new Error('Not implemented yet')` for ANY
    // truthy `store`, matching the reported
    // `ErrorLoggerService.logError: Failed to navigate to store page`.
    beforeEach(() => {
      setHistoryState({
        store: {
          ref: { type: 'github', id: 'github.com' },
          brief: { type: 'github', title: 'GitHub.com', projects: {} },
        },
      });
      fixture = TestBed.createComponent(DatatugStorePageComponent);
      component = fixture.componentInstance;
    });

    it('does not throw and sets storeId to github.com', () => {
      expect(component.storeId()).toBe('github.com');
    });

    it('lists the known GitHub demo project', () => {
      expect(component.projects()?.some((p) => p.id === DEMO_PROJECT_ID)).toBe(
        true,
      );
    });

    it('also lists a project carried in the state brief, merged alongside the demo project', () => {
      setHistoryState({
        store: {
          ref: { type: 'github', id: 'github.com' },
          brief: {
            type: 'github',
            title: 'GitHub.com',
            projects: {
              'my-repo@my-org@my-folder': {
                title: 'My repo',
                access: 'public',
              },
            },
          },
        },
      });
      const f = TestBed.createComponent(DatatugStorePageComponent);
      const c = f.componentInstance;
      const ids = c.projects()?.map((p) => p.id);
      expect(ids).toContain('my-repo@my-org@my-folder');
      expect(ids).toContain(DEMO_PROJECT_ID);
    });
  });

  describe('constructor with a firestore store passed via window.history.state', () => {
    it('does not throw and sets projects from the state brief, without the GitHub demo project', () => {
      setHistoryState({
        store: {
          ref: { type: 'firestore' },
          brief: {
            type: 'firestore',
            title: 'DataTug cloud',
            projects: {
              'my-project': { title: 'My project', access: 'private' },
            },
          },
        },
      });
      expect(() => {
        fixture = TestBed.createComponent(DatatugStorePageComponent);
        component = fixture.componentInstance;
      }).not.toThrow();
      expect(component.storeId()).toBe('firestore');
      const ids = component.projects()?.map((p) => p.id);
      expect(ids).toContain('my-project');
      expect(ids).not.toContain(DEMO_PROJECT_ID);
    });
  });

  describe('archived cloud projects', () => {
    it('are kept out of the main list and listed apart as archived', () => {
      setHistoryState({
        store: {
          ref: { type: 'firestore' },
          brief: {
            type: 'firestore',
            title: 'DataTug cloud',
            projects: {
              live: { title: 'Live' },
              old: { title: 'Old', archived: true },
            },
          },
        },
      });
      fixture = TestBed.createComponent(DatatugStorePageComponent);
      component = fixture.componentInstance;
      const view = component as unknown as {
        activeProjects(): { id: string }[] | undefined;
        archivedProjects(): { id: string }[];
      };
      expect(view.activeProjects()?.map((p) => p.id)).toEqual(['live']);
      expect(view.archivedProjects().map((p) => p.id)).toEqual(['old']);
    });
  });

  describe('constructor with an agent store passed via window.history.state', () => {
    // Agent stores are explicitly unchanged: their project list has to come
    // from the live agent (the existing `watchAgentInfo`/`loadProjects` path
    // in `processStoreId`), not from state, so the constructor must not
    // throw for one but also must not fabricate a project list for it.
    beforeEach(() => {
      setHistoryState({
        store: {
          ref: { type: 'agent', url: 'http://localhost:8989' },
          brief: { type: 'agent', title: 'localhost:8989', projects: {} },
        },
      });
    });

    it('does not throw, and leaves storeId/projects unset for route-driven tracking to fill in', () => {
      expect(() => {
        fixture = TestBed.createComponent(DatatugStorePageComponent);
        component = fixture.componentInstance;
      }).not.toThrow();
      expect(component.storeId()).toBeUndefined();
      expect(component.projects()).toBeUndefined();
    });
  });

  describe('isGithubStore', () => {
    it('is true for the canonical github.com id', () => {
      component.storeId.set('github.com');
      expect(component.isGithubStore).toBe(true);
    });

    it('is true for the bare github id (the route sometimes carries this instead — see MyStoresComponent.goStore())', () => {
      component.storeId.set('github');
      expect(component.isGithubStore).toBe(true);
    });

    it('is false for firestore and agent ids', () => {
      component.storeId.set('firestore');
      expect(component.isGithubStore).toBe(false);
      component.storeId.set('http-localhost:8989');
      expect(component.isGithubStore).toBe(false);
    });
  });

  // G-A1c: the link of a project row is the address `projectUrl()` writes for it.
  describe('projectLink', () => {
    const linkOf = (storeId: string | null, id: string): string => {
      component.storeId.set(storeId);
      return (
        component as unknown as {
          projectLink(project: { id: string }): string;
        }
      ).projectLink({ id });
    };

    it.each([
      [
        'github.com',
        'chinook-demo@datatug@',
        '/project/github.com/datatug/chinook-demo',
      ],
      [
        'github',
        'chinook-demo@datatug@',
        '/project/github.com/datatug/chinook-demo',
      ],
      [
        'github.com',
        'datatug-demo-projects@datatug@demo-project-1',
        '/project/github.com/datatug/datatug-demo-projects/demo-project-1',
      ],
      ['firestore', 'p1', '/store/firestore/project/p1'],
      [
        'http-localhost:8989',
        'datatug-demo-project',
        '/store/http-localhost:8989/project/datatug-demo-project',
      ],
      [
        'localhost:8989',
        'datatug-demo-project',
        '/store/localhost:8989/project/datatug-demo-project',
      ],
      // Nothing to link to: no store yet, or a project with no exact address.
      [null, 'p1', '/'],
      ['localhost:8989', '50%', '/'],
    ])('the row of %s project %s links to %s', (storeId, id, link) => {
      expect(linkOf(storeId, id)).toBe(link);
    });

    it('opens a Space project brief at its Space address, not its brief key', () => {
      component.storeId.set('firestore');
      const project = { id: 'space-1_proj-1', spaceID: 'space-1', projectID: 'proj-1', title: 'T', access: 'private' };
      const view = component as unknown as {
        projectLink(project: unknown): string;
        goProject(project: unknown, event: Event): void;
      };
      expect(view.projectLink(project)).toBe('/space/space-1/store/firestore/project/proj-1/overview');
      view.goProject(project, new Event('click'));
      const nav = TestBed.inject(DatatugNavService);
      expect(vi.mocked(nav.goProject).mock.lastCall?.[0]?.ref).toEqual({
        storeId: 'firestore',
        projectId: 'proj-1',
        spaceID: 'space-1',
      });
    });
  });

  describe('openGithubProject', () => {
    beforeEach(() => {
      component.storeId.set('github.com');
    });

    it('builds the project id of <repository>, <owner> and <folder> from the form fields (defaults) and navigates to the project page', () => {
      const nav = TestBed.inject(DatatugNavService);

      component.openGithubProject(new Event('submit'));

      const goProject = vi.mocked(nav.goProject);
      expect(goProject).toHaveBeenCalledTimes(1);
      const call = goProject.mock.lastCall;
      if (!call) throw new Error('Expected project navigation');
      const projectContext = call[0];
      if (!projectContext) throw new Error('Expected project context');
      expect(projectContext.ref).toEqual({
        projectId: FORM_DEFAULT_PROJECT_ID,
        storeId: 'github.com',
      });
      expect(component.githubFormError()).toBeUndefined();
    });

    it('builds the id from edited owner/repository/folder fields', () => {
      const nav = TestBed.inject(DatatugNavService);

      component.updateGithubField('owner', 'my-org');
      component.updateGithubField('repository', 'my-repo');
      component.updateGithubField('folder', 'my-folder');
      component.openGithubProject(new Event('submit'));

      const call = vi.mocked(nav.goProject).mock.lastCall;
      if (!call) throw new Error('Expected project navigation');
      const projectContext = call[0];
      if (!projectContext) throw new Error('Expected project context');
      expect(projectContext.ref.projectId).toBe('my-repo@my-org@my-folder');
    });

    it.each([
      // [owner, repository, folder, the project id]: the one id of the project (owner and repo in lower case,
      // the default folder dropped), whatever the form was filled with.
      ['My-Org', 'My-Repo', 'My-Folder', 'my-repo@my-org@My-Folder'],
      ['datatug', 'chinook-demo', 'datatug', 'chinook-demo@datatug'],
    ])(
      'writes the one id of the project for %s/%s in %s',
      (owner, repo, folder, id) => {
        const nav = TestBed.inject(DatatugNavService);

        component.updateGithubField('owner', owner);
        component.updateGithubField('repository', repo);
        component.updateGithubField('folder', folder);
        component.openGithubProject(new Event('submit'));

        const call = vi.mocked(nav.goProject).mock.lastCall;
        if (!call) throw new Error('Expected project navigation');
        if (!call[0]) throw new Error('Expected project context');
        expect(call[0].ref.projectId).toBe(id);
      },
    );

    it('rejects an empty field without navigating', () => {
      const nav = TestBed.inject(DatatugNavService);

      component.updateGithubField('owner', '');
      component.openGithubProject(new Event('submit'));

      expect(vi.mocked(nav.goProject)).not.toHaveBeenCalled();
      expect(component.githubFormError()).toBeTruthy();
    });

    it('rejects a field containing "@" without navigating', () => {
      const nav = TestBed.inject(DatatugNavService);

      component.updateGithubField('repository', 'bad@repo');
      component.openGithubProject(new Event('submit'));

      expect(vi.mocked(nav.goProject)).not.toHaveBeenCalled();
      expect(component.githubFormError()).toBeTruthy();
    });
  });

  // Founder ruling 2026-09-11 (post-PR-#102 production check): GitHub is a
  // public, read-only store — its known projects (the demo project, merged
  // in by `withGithubDemoProjects()`) and the "Open a GitHub project" form
  // must render for anonymous visitors, not sit behind "Please sign in to
  // see projects". firestore (DataTug Cloud) and agent stores are
  // unchanged. Every other `describe` above overrides the component to an
  // empty template (`set: { template: '' }`), which cannot catch a
  // template-level gating regression like this one — that gap is exactly
  // how the bug shipped in #102. These render the real, un-stubbed
  // template instead.
  describe('project list gating in the real template', () => {
    let authState: BehaviorSubject<IDatatugUserState>;
    let routeStore: BehaviorSubject<string | null>;

    beforeEach(async () => {
      // The outer `describe`'s own `beforeEach` (runs before this one, per
      // Jasmine/Vitest nesting order) already calls
      // `TestBed.createComponent()`, which instantiates the module — after
      // that, `TestBed.configureTestingModule()` throws ("test module has
      // already been instantiated"). Reset first so this block can
      // configure its own module from a clean slate.
      TestBed.resetTestingModule();

      routeStore = new BehaviorSubject<string | null>(null);
      authState = new BehaviorSubject<IDatatugUserState>({
        status: 'notAuthenticated',
        record: undefined,
      });

      await TestBed.configureTestingModule({
        imports: [DatatugStorePageComponent],
        schemas: [CUSTOM_ELEMENTS_SCHEMA],
        providers: [
          provideZonelessChangeDetection(),
          provideRouter([]),
          provideIonicAngular(),
          provideMockErrorLogger(),
          {
            provide: ActivatedRoute,
            useValue: {
              queryParamMap: of({ get: () => null }),
              paramMap: routeStore.pipe(map((id) => ({ get: () => id }))),
              snapshot: { paramMap: { get: () => null }, params: {} },
            },
          },
          { provide: DatatugStoreService, useValue: { getProjects: vi.fn() } },
          {
            provide: DatatugNavService,
            useValue: { goProject: vi.fn(), goStore: vi.fn() },
          },
          {
            provide: AgentStateService,
            useValue: { watchAgentInfo: vi.fn(() => of()) },
          },
          {
            provide: NewProjectService,
            useValue: { navigateToNewProjectPage: vi.fn() },
          },
          {
            provide: DatatugUserService,
            useValue: { datatugUserState: authState },
          },
        ],
      })
        .overrideComponent(DatatugStorePageComponent, {
          set: {
            imports: REAL_TEMPLATE_IMPORTS,
            providers: [],
            schemas: [CUSTOM_ELEMENTS_SCHEMA],
          },
        })
        .compileComponents();
    });

    function render(
      storeId: string,
      projects: typeof GITHUB_DEMO_PROJECTS | undefined,
    ): ComponentFixture<DatatugStorePageComponent> {
      const f = TestBed.createComponent(DatatugStorePageComponent);
      f.componentInstance.storeId.set(storeId);
      f.componentInstance.projects.set(projects);
      f.detectChanges();
      return f;
    }

    // `ion-label`'s real Stencil shadow-DOM implementation does not reliably
    // surface a BARE text-node child (e.g. "Please sign in to see
    // projects") through `Element.textContent` read on any ancestor in this
    // vitest/happy-dom environment — verified empirically: the same text is
    // present in `innerHTML`'s serialized markup, and an ELEMENT child
    // inside an `ion-label` (e.g. this template's project-title `<h3>`) DOES
    // come through `textContent` fine, so this is specifically a bare-text-
    // node-in-`ion-label` quirk of this test environment, not a real
    // rendering bug. `innerHTML` is unaffected (it's a markup serialization,
    // not the same runtime aggregation), so assert against it instead.
    const html = (f: ComponentFixture<DatatugStorePageComponent>): string =>
      (f.nativeElement as HTMLElement).innerHTML;

    it('renders deferred CLI projects and later polling state without a forced change-detection event', async () => {
      const agent = new Subject<IAgentState>();
      const projects = new Subject<typeof GITHUB_DEMO_PROJECTS>();
      vi.mocked(
        TestBed.inject(AgentStateService).watchAgentInfo,
      ).mockReturnValue(agent);
      vi.mocked(
        TestBed.inject(DatatugStoreService).getProjects,
      ).mockReturnValue(projects);
      routeStore.next('http-127.0.0.1:44082');
      const f = TestBed.createComponent(DatatugStorePageComponent);
      f.detectChanges();
      await f.whenStable();
      expect(f.nativeElement.querySelector('h3')).toBeNull();
      agent.next({ lastCheckedAt: new Date(), isNotAvailable: false });
      await f.whenStable();
      expect(html(f)).toContain('Loading...');
      projects.next([
        {
          id: 'datatug-demo-project',
          title: 'DataTug Demo',
          access: 'private',
        },
      ]);
      await f.whenStable();
      expect(f.nativeElement.querySelector('h3')?.textContent).toBe(
        'DataTug Demo',
      );
      expect(html(f)).not.toContain('Loading...');
      agent.next({ lastCheckedAt: new Date(), isNotAvailable: true });
      await f.whenStable();
      expect(html(f)).toContain('Agent is offline or not available');
      f.destroy();
      expect(agent.observed).toBe(false);
      expect(projects.observed).toBe(false);
      expect(authState.observed).toBe(false);
    });

    it.each([0, 503, null])(
      'renders a deferred project failure (%s) without a manual event',
      async (status) => {
        const agent = new Subject<IAgentState>();
        const projects = new Subject<typeof GITHUB_DEMO_PROJECTS>();
        vi.mocked(
          TestBed.inject(AgentStateService).watchAgentInfo,
        ).mockReturnValue(agent);
        vi.mocked(
          TestBed.inject(DatatugStoreService).getProjects,
        ).mockReturnValue(projects);
        routeStore.next('http-127.0.0.1:44082');
        const f = TestBed.createComponent(DatatugStorePageComponent);
        f.detectChanges();
        await f.whenStable();
        agent.next({ lastCheckedAt: new Date(), isNotAvailable: false });
        await f.whenStable();
        expect(html(f)).toContain('Loading...');
        const failure =
          status === null
            ? null
            : { name: 'HttpErrorResponse', ok: false, status };
        projects.error(failure);
        await f.whenStable();
        expect(html(f)).not.toContain('Loading...');
        if (status === 0)
          expect(html(f)).toContain('Agent is offline or not available');
        else {
          expect(
            f.nativeElement.querySelector('sneat-datatug-error-card')
              ?.textContent,
          ).toContain('Could not load projects from this store.');
          expect(TestBed.inject(ErrorLogger).logError).toHaveBeenCalledWith(
            failure,
            expect.any(String),
            { show: false },
          );
        }
        f.destroy();
      },
    );

    it('repaints a delayed cloud auth transition without a manual event', async () => {
      const f = render('firestore', []);
      await f.whenStable();
      expect(html(f)).toContain('Please sign in to see projects');
      authState.next({ status: 'authenticated', record: undefined });
      await f.whenStable();
      expect(html(f)).not.toContain('Please sign in to see projects');
      expect(html(f)).toContain('No projects yet');
      f.destroy();
      expect(authState.observed).toBe(false);
    });

    it('anonymous + GitHub store: lists the demo project and shows the "Open a GitHub project" form, no sign-in prompt', () => {
      authState.next({ status: 'notAuthenticated', record: undefined });

      const f = render('github.com', [...GITHUB_DEMO_PROJECTS]);

      expect(html(f)).not.toContain('Please sign in to see projects');
      expect(f.nativeElement.querySelector('h3')?.textContent).toBe(
        'DataTug Demo Project @ GitHub',
      );
      expect(
        f.nativeElement.querySelector('ion-card-title')?.textContent,
      ).toContain('Open a GitHub project');
      expect(f.nativeElement.querySelectorAll('ion-input').length).toBe(3);
    });

    it('offers the supported GitHub project creation route from the real store template', () => {
      const f = render('github.com', [...GITHUB_DEMO_PROJECTS]);
      const add = f.nativeElement.querySelector(
        'ion-button[title="New project"]',
      ) as HTMLElement | null;

      expect(add).toBeTruthy();
      expect(add?.hasAttribute('disabled')).toBe(false);
      expect(html(f)).toContain(
        'Add creates a DataTug project from the demo template',
      );
      add?.click();
      expect(
        TestBed.inject(NewProjectService).navigateToNewProjectPage,
      ).toHaveBeenCalledExactlyOnceWith('github', undefined, undefined, undefined, undefined, undefined);
    });

    it('anonymous + firestore: still shows "Please sign in to see projects" (unchanged)', () => {
      authState.next({ status: 'notAuthenticated', record: undefined });

      const f = render('firestore', undefined);

      expect(html(f)).toContain('Please sign in to see projects');
      expect(html(f)).not.toContain('Open a GitHub project');
      expect(f.nativeElement.querySelector('h3')).toBeNull();
    });

    it('anonymous + explicit loopback CLI: displays its authorized project list', () => {
      authState.next({ status: 'notAuthenticated', record: undefined });
      const f = render('http-localhost:8989', [
        { id: 'local-project', title: 'Local project', access: 'private' },
      ]);
      expect(html(f)).not.toContain('Please sign in to see projects');
      expect(html(f)).not.toContain('Open a GitHub project');
      expect(f.nativeElement.querySelector('h3')?.textContent).toBe(
        'Local project',
      );
    });

    it.each([
      'http-agent.example:8989',
      'http-localhost.evil.example:8989',
      'http-localhost:8989@evil.example',
      'http-localhost:99999',
      'unknown-store',
    ])('anonymous + %s retains the cloud sign-in gate', (storeId) => {
      authState.next({ status: 'notAuthenticated', record: undefined });
      const f = render(storeId, undefined);
      expect(html(f)).toContain('Please sign in to see projects');
      expect(f.nativeElement.querySelector('h3')).toBeNull();
    });

    it('authenticated + firestore: shows the project list, not the sign-in prompt (sanity check the gate still opens)', () => {
      authState.next({ status: 'authenticated', record: undefined });

      const f = render('firestore', []);

      expect(html(f)).not.toContain('Please sign in to see projects');
      expect(html(f)).toContain('No projects yet');
    });
  });
});
