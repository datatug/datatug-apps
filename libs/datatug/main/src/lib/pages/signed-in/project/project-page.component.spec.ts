import { ImproveItFeedbackTrigger } from '@datatug/product-profiles';
import { By } from '@angular/platform-browser';
import { ErrorStateComponent } from '../../../components/error-state/error-state.component';
import { HttpClient } from '@angular/common/http';
import { CUSTOM_ELEMENTS_SCHEMA, Provider, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import {
  ActivatedRoute,
  DefaultUrlSerializer,
  Router,
  RouterLink,
  convertToParamMap,
} from '@angular/router';
import { NavController } from '@ionic/angular';
import { SneatAuthStateService, SneatUserService } from '@sneat/auth-core';
import { ErrorLogger } from '@sneat/core';
import { Firestore } from 'firebase/firestore';
import { Observable, of, Subject, throwError, map } from 'rxjs';
import { Window as BrowserWindow } from 'happy-dom';

import { QueriesService } from '../../../queries/queries.service';
import { ProjectPageComponent } from './project-page.component';
import { DatatugBoardService } from '../../../board/core/datatug-board.service';
import { IProjectSummary } from '../../../models/definition/project';
import { DatatugNavService } from '../../../services/nav/datatug-nav.service';
import { DatatugNavContextService } from '../../../services/nav/datatug-nav-context.service';
import type { ProjectSummaryStatus } from '../../../services/project/shared-project-summary.service';
import { ProjectService } from '../../../services/project/project.service';
import { SchemaService } from '../../../services/unsorted/schema.service';
import { EnvironmentService } from '../../../services/unsorted/environment.service';
import { EntityService } from '../../../services/unsorted/entity.service';
import { ProjectAssetsReadService } from '../../../services/project/project-assets-read.service';
import { QualifiedLocalReadVersionError } from '../../../services/project/project-query-api.service';

type SummaryWatch = ProjectService['watchProjectSummary'];
type SummaryWatchMock = ReturnType<typeof vi.fn<SummaryWatch>>;

interface TestDoubles {
  readonly logError: ReturnType<typeof vi.fn>;
  readonly watchProjectSummary: SummaryWatchMock;
  readonly watchProjectSummaryStatus?: ProjectService['watchProjectSummaryStatus'];
}

function baseProviders(
  doubles: TestDoubles,
  routeParams: Record<string, string> = {},
): Provider[] {
  const paramMap = convertToParamMap(routeParams);
  return [
    {
      provide: QueriesService,
      useValue: {
        getQueriesFolder: vi.fn(() => of({ id: '~', items: [], folders: [] })),
      },
    },
    {
      provide: ErrorLogger,
      useValue: {
        logError: doubles.logError,
        logErrorHandler: vi.fn(() => vi.fn()),
      },
    },
    {
      provide: SneatAuthStateService,
      useValue: {
        authState: of({ status: 'notAuthenticated', user: undefined }),
      },
    },
    {
      provide: ActivatedRoute,
      useValue: {
        queryParamMap: of(convertToParamMap({})),
        paramMap: of(paramMap),
        snapshot: {
          paramMap,
          queryParamMap: convertToParamMap({}),
          params: routeParams,
        },
      },
    },
    {
      provide: Router,
      useValue: {
        parseUrl: (url: string) => new DefaultUrlSerializer().parse(url),
        serializeUrl: (url: unknown) =>
          new DefaultUrlSerializer().serialize(url as never),
        navigateByUrl: vi.fn(() => Promise.resolve(true)),
        navigate: vi.fn(() => Promise.resolve(true)),
      },
    },
    {
      provide: DatatugNavService,
      useValue: {
        goEnvironment: vi.fn(),
        goEntity: vi.fn(),
        goBoard: vi.fn(),
        goProjPage: vi.fn(),
        goProject: vi.fn(),
        projectPageUrl: vi.fn(),
      },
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
      provide: ProjectService,
      useValue: {
        watchProjectSummary: doubles.watchProjectSummary,
        watchProjectSummaryStatus:
          doubles.watchProjectSummaryStatus ??
          ((ref: Parameters<SummaryWatch>[0]) =>
            doubles
              .watchProjectSummary(ref)
              .pipe(
                map((summary: IProjectSummary | undefined) =>
                  summary
                    ? { status: 'ready', summary }
                    : { status: 'pending' },
                ),
              )),
        getFull: vi.fn(() => of({ environments: [] })),
      },
    },
    { provide: SchemaService, useValue: {} },
    {
      provide: EnvironmentService,
      useValue: {
        getEnvSummary: vi.fn(),
        listEnvironments: vi.fn(() => of([])),
      },
    },
    {
      provide: EntityService,
      useValue: { getAllEntities: vi.fn(() => of([])) },
    },
    {
      provide: ProjectAssetsReadService,
      useValue: {
        boards: vi.fn(() => of([])),
        environments: vi.fn(() => of([])),
        entities: vi.fn(() => of([])),
      },
    },
    {
      provide: NavController,
      useValue: {
        navigateForward: vi.fn(() => Promise.resolve(true)),
        navigateRoot: vi.fn(),
      },
    },
  ];
}

describe('ProjectPage', () => {
  let component: ProjectPageComponent;
  let fixture: ComponentFixture<ProjectPageComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ProjectPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: baseProviders({
        logError: vi.fn(),
        watchProjectSummary: vi.fn<SummaryWatch>(() => of()),
      }),
    })
      .overrideComponent(ProjectPageComponent, {
        set: {
          imports: [],
          template: '',
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          providers: [],
        },
      })
      .compileComponents();

    fixture = TestBed.createComponent(ProjectPageComponent);
    component = fixture.componentInstance;
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
  it('clears the overview Quick Search text when the project changes', () => {
    const page = component as unknown as {
      setProjRef(ref: { storeId: string; projectId: string }): void;
    };
    page.setProjRef({ storeId: 'github.com', projectId: 'repo@owner@' });
    component.quickSearchQuery.set('Customers');
    page.setProjRef({ storeId: 'github.com', projectId: 'repo@owner@' });
    expect(component.quickSearchQuery()).toBe('Customers');
    page.setProjRef({ storeId: 'github.com', projectId: 'other@owner@' });
    expect(component.quickSearchQuery()).toBe('');
  });

  it('offers the private sandbox route only for the canonical DemoDB project', () => {
    const page = component as unknown as {
      setProjRef(ref: {
        storeId: string;
        projectId: string;
        spaceID?: string;
      }): void;
      sandboxHref(): string | undefined;
      activeTab(): string;
    };
    page.setProjRef({
      storeId: 'github.com',
      projectId: 'datatug-demo-project@datatug@demo-project-1',
    });
    expect(page.sandboxHref()).toBe(
      '/project/github.com/datatug/datatug-demo-project/demo-project-1/-/demo-db-sandbox',
    );
    expect(page.activeTab()).toBe('queries');
    page.setProjRef({
      storeId: 'github.com',
      projectId: 'datatug-demo-project@datatug@other',
    });
    expect(page.sandboxHref()).toBeUndefined();
    page.setProjRef({
      storeId: 'firestore',
      projectId: 'datatug-demo-project@datatug@demo-project-1',
      spaceID: 'space-1',
    });
    expect(page.sandboxHref()).toBeUndefined();
  });

  it('never asks Delete to confirm a Space project by its id while the title is unknown', () => {
    const page = component as unknown as {
      project: {
        set(project: {
          ref: Record<string, string>;
          brief?: { title?: string };
        }): void;
      };
      actionsProjectTitle(): string;
      projectTitle(): string;
    };
    page.project.set({
      ref: { storeId: 'firestore', projectId: 'proj-1', spaceID: 'space-1' },
    });
    expect(page.projectTitle()).toBe('proj-1');
    expect(page.actionsProjectTitle()).toBe('');
    page.project.set({
      ref: { storeId: 'firestore', projectId: 'proj-1', spaceID: 'space-1' },
      brief: { title: 'Sales' },
    });
    expect(page.actionsProjectTitle()).toBe('Sales');
    // Personal projects keep the existing fallback.
    page.project.set({
      ref: { storeId: 'firestore', projectId: 'personal-1' },
    });
    expect(page.actionsProjectTitle()).toBe('personal-1');
  });

  it('preserves project API and branch context in the public data URL tree', () => {
    const page = component as unknown as {
      project: { set(project: { ref: Record<string, string> }): void };
      publicDataHref(): { queryParams: Record<string, string> } | undefined;
    };
    page.project.set({
      ref: {
        storeId: 'github.com',
        projectId: 'owner@repo',
        projectApi: 'cloud',
        branch: 'feature/ref',
      },
    });

    expect(page.publicDataHref()?.queryParams).toEqual({
      projectApi: 'cloud',
      branch: 'feature/ref',
    });
  });

  // G-A1c: the page of a project's items folder is at the address `projectUrl()` writes (this method has no caller
  // yet; its old path, `project/<id>/<items>`, matched no route).
  describe('goProjFolder', () => {
    const goProjFolder = (item: string) =>
      (
        component as unknown as { goProjFolder(item: string): void }
      ).goProjFolder(item);
    const setProject = (ref: { storeId: string; projectId: string }) =>
      (
        component as unknown as {
          project: { set(project: { ref: typeof ref }): void };
        }
      ).project.set({ ref });

    it.each([
      [
        'an agent project',
        { storeId: 'localhost:8989', projectId: 'p1' },
        '/store/localhost:8989/project/p1/entitys',
      ],
      [
        'a GitHub project',
        { storeId: 'github.com', projectId: 'chinook-demo@datatug@' },
        '/project/github.com/datatug/chinook-demo/-/entitys',
      ],
    ])('opens the folder of %s at its address', (_name, ref, address) => {
      const navController = TestBed.inject(NavController) as unknown as {
        navigateForward: ReturnType<typeof vi.fn>;
      };
      setProject(ref);

      goProjFolder('entity');

      expect(navController.navigateForward).toHaveBeenCalledWith(address, {
        state: { project: { ref } },
      });
    });

    it('opens the shared Space query list at its own address', () => {
      const ref = { storeId: 'firestore', spaceID: 'S1', projectId: 'P1' };
      const navController = TestBed.inject(NavController) as unknown as {
        navigateForward: ReturnType<typeof vi.fn>;
      };
      setProject(ref);
      goProjFolder('query');
      expect(navController.navigateForward).toHaveBeenCalledWith(
        '/space/S1/store/firestore/project/P1/queries',
        { state: { project: { ref } } },
      );
    });

    it('navigates nowhere, and says so, for a project that has no exact address', () => {
      const navController = TestBed.inject(NavController) as unknown as {
        navigateForward: ReturnType<typeof vi.fn>;
      };
      setProject({ storeId: 'localhost:8989', projectId: '50%' });

      goProjFolder('entity');

      expect(navController.navigateForward).not.toHaveBeenCalled();
      expect(
        (
          TestBed.inject(ErrorLogger) as unknown as {
            logError: ReturnType<typeof vi.fn>;
          }
        ).logError,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining('no exact address'),
        }),
        'Failed to navigate to project item page: entity',
      );
    });

    it('does nothing for a page with no project', () => {
      const navController = TestBed.inject(NavController) as unknown as {
        navigateForward: ReturnType<typeof vi.fn>;
      };
      goProjFolder('entity');
      expect(navController.navigateForward).not.toHaveBeenCalled();
    });
  });
});

describe('ProjectPage qualified summary errors', () => {
  it('renders trusted CLI guidance and clears it when the project ref changes', async () => {
    const lateFirstSummary$ = new Subject<IProjectSummary>();
    let repeatedRefCalls = 0;
    const watchProjectSummary = vi.fn<SummaryWatch>((ref) => {
      if (ref.projectId === 'old')
        return throwError(() => new QualifiedLocalReadVersionError());
      if (ref.projectId === 'repeat' && repeatedRefCalls++ === 0)
        return lateFirstSummary$.asObservable();
      const current: IProjectSummary = {
        id: ref.projectId,
        title: 'Current project',
        access: 'private',
      };
      return of(current);
    });
    await TestBed.configureTestingModule({
      imports: [ProjectPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: baseProviders({ logError: vi.fn(), watchProjectSummary }),
    })
      .overrideComponent(ProjectPageComponent, {
        set: {
          imports: [],
          template: '<p role="alert">{{ metadataReadError() || "" }}</p>',
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          providers: [],
        },
      })
      .compileComponents();

    const fixture = TestBed.createComponent(ProjectPageComponent);
    const page = fixture.componentInstance as unknown as {
      setProjRef(ref: {
        storeId: string;
        projectId: string;
        branch?: string;
      }): void;
    };
    page.setProjRef({
      storeId: 'localhost:8989',
      projectId: 'old',
      branch: 'feature',
    });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toMatch(
      /update DataTug CLI to v0\.97\.0 or later.*restart its agent/i,
    );

    page.setProjRef({ storeId: 'github.com', projectId: 'new' });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('v0.97.0');

    page.setProjRef({
      storeId: 'localhost:8989',
      projectId: 'repeat',
      branch: 'feature',
    });
    page.setProjRef({ storeId: 'github.com', projectId: 'latest' });
    page.setProjRef({
      storeId: 'localhost:8989',
      projectId: 'repeat',
      branch: 'feature',
    });
    lateFirstSummary$.error(new QualifiedLocalReadVersionError());
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('v0.97.0');
  });
});

/**
 * Regression for the blank project page against a local `datatug serve`
 * agent: `GET /datatug/projects/project_summary` succeeded and
 * `onProjectSummaryChanged()` received the title, yet nothing rendered,
 * because the page's `<sneat-datatug-folder>` child asked
 * `DatatugStoreServiceFactory` for the `localhost:<port>` store and it threw
 * `unknown store: ...` out of `ngOnChanges`, aborting the change-detection
 * pass that would have committed the title. This is the first assertion of
 * the e2e journey J1 (`apps/datatug-app/e2e/journey/journey.spec.ts`), here
 * with the real page template, the real folder child, the real
 * `DatatugFoldersService` and the real store-service factory — only the
 * leaf I/O (HTTP, Firestore) and unrelated services are doubles.
 */
describe('ProjectPage rendering a local-agent store project', () => {
  const summary: IProjectSummary = {
    id: 'datatug-demo-project',
    title: 'DataTug Demo Project 1',
    access: 'private',
  };
  let doubles: TestDoubles;

  const createPage = async (
    storeId: string,
    projectId = summary.id,
    authState: Observable<{
      status: string;
      user?: { uid?: string; isAnonymous?: boolean } | undefined;
    }> = of({ status: 'notAuthenticated', user: undefined }),
  ): Promise<ComponentFixture<ProjectPageComponent>> => {
    await TestBed.configureTestingModule({
      imports: [ProjectPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        ...baseProviders(doubles, { storeId, projectId }),
        { provide: SneatAuthStateService, useValue: { authState } },
        { provide: HttpClient, useValue: { get: vi.fn(() => of({})) } },
        { provide: Firestore, useValue: {} },
        { provide: DatatugBoardService, useValue: {} },
      ],
    })
      // Real page template; Ionic elements and the
      // card list render as unknown elements (no Ionic runtime needed).
      .overrideComponent(ProjectPageComponent, {
        set: {
          imports: [RouterLink],
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          providers: [],
        },
      })
      .compileComponents();
    return TestBed.createComponent(ProjectPageComponent);
  };

  beforeEach(() => {
    doubles = {
      logError: vi.fn(),
      watchProjectSummary: vi.fn<SummaryWatch>(() => of(summary)),
    };
  });

  it('renders contextual local metadata without fabricated title/access and clears it on pending replacement', async () => {
    const statuses = new Subject<ProjectSummaryStatus>();
    doubles = {
      ...doubles,
      watchProjectSummaryStatus: () => statuses.asObservable(),
    };
    const fixture = await createPage('http-localhost:18989', 'bound-project');
    fixture.detectChanges();
    statuses.next({
      status: 'contextual',
      projectId: 'bound-project',
      view: {
        contextualReadOnly: true,
        reason: 'Read-only context',
        items: [{ id: 'local', title: 'Local' }],
      },
    });
    await fixture.whenStable();
    expect(
      fixture.nativeElement.querySelector('h1.project-title').textContent,
    ).toContain('bound-project');
    expect(
      fixture.nativeElement.querySelector('.project-contextual-readonly')
        .textContent,
    ).toContain('Read-only local project view');
    expect(
      fixture.nativeElement.querySelector('.project-access-badge'),
    ).toBeNull();
    expect(
      fixture.nativeElement.querySelector('.project-metadata-unavailable'),
    ).toBeNull();
    const page = fixture.componentInstance as unknown as {
      environments(): unknown;
      project(): { summary?: unknown; brief?: unknown };
    };
    expect(page.project().summary).toBeUndefined();
    expect(page.project().brief).toBeUndefined();
    statuses.next({ status: 'pending' });
    await fixture.whenStable();
    expect(page.environments()).toBeUndefined();
    expect(
      fixture.nativeElement.querySelector('.project-contextual-readonly'),
    ).toBeNull();
    fixture.destroy();
  });

  it.each(['localhost:8989', '127.0.0.1:8989', 'http-localhost:8989'])(
    'renders the project title for store %s without throwing',
    async (storeId) => {
      const fixture = await createPage(storeId);
      expect(() => fixture.detectChanges()).not.toThrow();
      const title = fixture.nativeElement.querySelector('h1.project-title');
      expect(title.textContent).toContain('DataTug Demo Project 1');
      const context = fixture.nativeElement.querySelector(
        '.project-context-meta',
      ) as HTMLElement;
      expect(context).toBeTruthy();
      expect(doubles.logError).not.toHaveBeenCalled();
    },
  );

  it('always shows the feedback card, whose button follows the shared owner without collecting page context', async () => {
    // The shared setup stubs observers; Ionic needs real mutation delivery.
    const observerWindow = new BrowserWindow();
    onTestFinished(async () => {
      try {
        TestBed.resetTestingModule();
      } finally {
        vi.unstubAllGlobals();
        await observerWindow.happyDOM.close();
      }
    });
    vi.stubGlobal('MutationObserver', observerWindow.MutationObserver);
    const fixture = await createPage('localhost:8989');
    fixture.detectChanges();
    // The card is always there; with no widget the button says so and does nothing.
    const unavailable: HTMLElement = fixture.nativeElement.querySelector(
      '[data-testid="project-feedback"]',
    );
    expect(unavailable.textContent).toContain('Feedback is unavailable here');
    expect(unavailable.getAttribute('aria-disabled')).toBe('true');
    const port = {
      available: signal(true),
      loading: signal(false),
      failed: signal(false),
      label: signal('Suggest an improvement'),
      open: vi.fn(),
      retry: vi.fn(),
    };
    const disconnect = TestBed.inject(ImproveItFeedbackTrigger).connect(port);
    await fixture.whenStable();
    const button: HTMLElement = fixture.nativeElement.querySelector(
      '[data-testid="project-feedback"]',
    );
    expect(button.textContent).toContain('Suggest an improvement');
    // Ionic forwards ARIA attributes to its accessible native shadow button.
    const nativeButton = button.shadowRoot?.querySelector('button');
    expect(nativeButton).not.toBeNull();
    expect(nativeButton?.getAttribute('aria-haspopup')).toBe('dialog');
    button.click();
    expect(port.open).toHaveBeenCalledTimes(1);
    expect(port.open.mock.calls[0][0].target).toBe(button);
    port.loading.set(true);
    await fixture.whenStable();
    await vi.waitFor(() =>
      expect(nativeButton?.getAttribute('aria-busy')).toBe('true'),
    );
    button.click();
    expect(port.open).toHaveBeenCalledTimes(1);
    disconnect();
    await fixture.whenStable();
    expect(
      fixture.nativeElement.querySelector('[data-testid="project-feedback"]')
        .textContent,
    ).toContain('Feedback is unavailable here');
  });

  it('puts the instant Quick Search box on the overview, bound to the project', async () => {
    const fixture = await createPage('localhost:8989');
    fixture.detectChanges();
    const box = fixture.nativeElement.querySelector(
      'sneat-datatug-project-quick-search-box.overview-quick-search',
    );
    expect(box).not.toBeNull();
    // The old submit-only form is gone: suggestions come from the shared box.
    expect(
      fixture.nativeElement.querySelector('form.overview-quick-search'),
    ).toBeNull();
  });

  it('shows one set of four overview tabs and opens the selected content', async () => {
    const fixture = await createPage('localhost:8989');
    fixture.detectChanges();
    const segment = fixture.nativeElement.querySelector(
      'ion-segment.overview-tabs',
    ) as HTMLElement;
    expect(segment.getAttribute('aria-label')).toBe(
      'Project overview sections',
    );
    const buttons = Array.from(
      segment.querySelectorAll('ion-segment-button'),
    ) as HTMLElement[];
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Boards',
      'Queries',
      'Meanings',
      'Databases',
    ]);
    expect(buttons[1].querySelector('ion-badge')).toBeNull();
    expect(
      fixture.nativeElement.querySelector('.overview-tabs ion-chip'),
    ).toBeNull();
    segment.dispatchEvent(
      new CustomEvent('ionChange', { detail: { value: 'queries' } }),
    );
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector(
        'sneat-datatug-project-queries-preview',
      ),
    ).not.toBeNull();
  });

  it('updates the fragment when a tab changes and restores it on navigation', async () => {
    const fixture = await createPage('localhost:8989');
    const page = fixture.componentInstance as unknown as {
      selectTab(tab: string): void;
      applyFragment(fragment: string | null): void;
      activeTab(): string;
    };
    const router = TestBed.inject(Router);
    page.selectTab('databases');
    expect(page.activeTab()).toBe('databases');
    expect(router.navigate).toHaveBeenCalledWith(
      [],
      expect.objectContaining({
        fragment: 'tab=databases',
        queryParamsHandling: 'preserve',
      }),
    );
    page.applyFragment('tab=entities');
    expect(page.activeTab()).toBe('entities');
    page.applyFragment('tab=unknown');
    expect(page.activeTab()).toBe('boards');
  });

  it('shows Store and Access as badges in the header instead of a text line, with the public data link', async () => {
    const fixture = await createPage('localhost:8989');
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const badges = el.querySelector(
      'sneat-datatug-meta-badges',
    ) as HTMLElement & { items?: { label: string; value: string }[] };
    expect(badges).not.toBeNull();
    expect(badges.items?.map((item) => item.label)).toEqual(
      expect.arrayContaining(['Store']),
    );
    expect(badges.items?.every((item) => item.value.length > 0)).toBe(true);
    expect(el.querySelector('p.project-context-meta')).toBeNull();
    expect(el.querySelector('.public-data-link')).not.toBeNull();
  });

  it('has one project header menu and no Share or graph launch buttons in the page', async () => {
    const fixture = await createPage('localhost:8989');
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(
      el.querySelectorAll('ion-header sneat-datatug-project-header-menu'),
    ).toHaveLength(1);
    expect(el.querySelector('[data-testid="overview-share"]')).toBeNull();
    expect(el.querySelector('.overview-graph ion-button')).toBeNull();
  });

  it('credits ImproveIt on the feedback card', async () => {
    const fixture = await createPage('localhost:8989');
    TestBed.inject(ImproveItFeedbackTrigger).connect({
      available: signal(true),
      loading: signal(false),
      failed: signal(false),
      label: signal('Suggest an improvement'),
      open: vi.fn(),
      retry: vi.fn(),
    });
    await fixture.whenStable();
    const credit = fixture.nativeElement.querySelector(
      '[data-testid="project-feedback-credit"]',
    ) as HTMLAnchorElement;
    expect(credit.getAttribute('href')).toBe('https://improveit.now');
    // Only the name is the link; "by" is plain text beside it.
    expect(credit.textContent).toContain('ImproveIt.now');
    expect(credit.textContent).not.toContain('by');
    // The external-link arrow ends the link, hidden from assistive technology.
    const arrow = credit.querySelector('.external-arrow');
    expect(arrow?.textContent?.trim()).toBe('↗');
    expect(arrow?.getAttribute('aria-hidden')).toBe('true');
    expect(credit.parentElement?.textContent).toMatch(
      /^\s*by\s+ImproveIt\.now/,
    );
    // Next to the button, not in the card header.
    expect(credit.closest('ion-item-divider')).toBeNull();
    const button: HTMLElement = fixture.nativeElement.querySelector(
      '[data-testid="project-feedback"]',
    );
    expect(button.classList.contains('improveit-button')).toBe(true);
    expect(credit.closest('.improveit-row')).toBe(button.parentElement);
    // ImproveIt's ↗ mark sits in the button, hidden from assistive technology.
    const mark = button.querySelector('[data-testid="project-feedback-mark"]');
    expect(mark?.getAttribute('aria-hidden')).toBe('true');
  });

  it('puts the GitHub banner and the sandbox offer in one row container', async () => {
    const fixture = await createPage(
      'github.com',
      'datatug-demo-project@datatug@demo-project-1',
    );
    fixture.detectChanges();
    const row = fixture.nativeElement.querySelector('.overview-notices');
    expect(
      row?.querySelector('sneat-datatug-github-reauthorization-banner'),
    ).not.toBeNull();
    expect(row?.querySelector('sneat-datatug-notice-card')).not.toBeNull();
  });

  it('ends the page body with the Open in terminal card', async () => {
    const fixture = await createPage('localhost:8989');
    fixture.detectChanges();
    const body = fixture.nativeElement.querySelector(
      'ion-content > sneat-datatug-page-content',
    ) as HTMLElement;
    expect(body.lastElementChild?.tagName.toLowerCase()).toBe(
      'sneat-datatug-open-in-terminal',
    );
  });

  it('wraps the page body in the standard content wrapper', async () => {
    const fixture = await createPage('localhost:8989');
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector(
        'ion-content > sneat-datatug-page-content',
      ),
    ).not.toBeNull();
  });

  it('uses sandbox setup copy for an existing signed-in session', async () => {
    const fixture = await createPage(
      'github.com',
      'datatug-demo-project@datatug@demo-project-1',
      of({ status: 'authenticated', user: { uid: 'registered-user' } }),
    );
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain(
      'Create a private, writable clone',
    );
    expect(fixture.nativeElement.textContent).not.toContain(
      'Sign in to create',
    );
    expect(fixture.nativeElement.textContent).toContain(
      'Set up private sandbox',
    );
  });

  const expectSandboxSignInCopy = async (
    authState: Observable<{
      status: string;
      user?: { uid?: string; isAnonymous?: boolean } | undefined;
    }>,
  ): Promise<void> => {
    const fixture = await createPage(
      'github.com',
      'datatug-demo-project@datatug@demo-project-1',
      authState,
    );
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Sign in to create');
    expect(fixture.nativeElement.textContent).not.toContain(
      'Create a private, writable clone',
    );
  };

  it('keeps sign-in copy for an anonymous user', async () => {
    await expectSandboxSignInCopy(
      of({
        status: 'authenticated',
        user: { uid: 'anonymous-user', isAnonymous: true },
      }),
    );
  });

  it('keeps sign-in copy while authentication is still resolving', async () => {
    await expectSandboxSignInCopy(
      of({ status: 'authenticating', user: { uid: 'pending-user' } }),
    );
  });

  it('heads each overview card with a link to its full page and filters Boards and Entities client-side', async () => {
    const fixture = await createPage('localhost:8989');
    fixture.detectChanges();
    const assets = TestBed.inject(ProjectAssetsReadService);
    vi.mocked(assets.boards).mockReturnValue(
      of([
        { id: 'sales', title: 'Sales board' },
        { id: 'ops', title: 'Operations' },
      ]) as never,
    );
    vi.mocked(assets.entities).mockReturnValue(
      of([
        { id: 'customer', title: 'Customer' },
        { id: 'invoice', title: 'Invoice' },
      ]) as never,
    );
    const page = fixture.componentInstance as unknown as {
      retryMetadata(): void;
      selectTab(tab: string): void;
    };
    page.retryMetadata();
    fixture.detectChanges();
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    const base = `/store/localhost:8989/project/${summary.id}`;
    const card = () =>
      el.querySelector('sneat-datatug-list-card') as HTMLElement & {
        titleHref?: string;
        count?: number;
        matchCount?: number;
      };
    // happy-dom can report a stale empty textContent for projected nodes, so
    // read the rendered markup instead.
    const rows = () =>
      [...card().querySelectorAll('ion-list ion-label')].map((label) =>
        (
          new DOMParser().parseFromString(label.innerHTML, 'text/html').body
            .textContent ?? ''
        ).trim(),
      );
    expect(card().getAttribute('cardTitle')).toBe('Boards');
    expect(card().titleHref).toBe(`${base}/boards`);
    expect(rows()).toEqual(['Operations', 'Sales board']);
    fixture.componentInstance.boardFilter.set('SALES');
    await fixture.whenStable();
    expect(rows()).toEqual(['Sales board']);
    fixture.componentInstance.boardFilter.set('zzz');
    await fixture.whenStable();
    // The list card words the "no matches" state itself; the page reports the counts.
    expect(rows()).toEqual([]);
    expect(card().count).toBe(2);
    expect(card().matchCount).toBe(0);

    // A–Z by default; the direction toggle (a model on the card) reverses it.
    fixture.componentInstance.boardFilter.set('');
    await fixture.whenStable();
    expect(rows()).toEqual(['Operations', 'Sales board']);
    (
      fixture.componentInstance as unknown as {
        boardDirection: { set(value: 'asc' | 'desc'): void };
      }
    ).boardDirection.set('desc');
    await fixture.whenStable();
    expect(rows()).toEqual(['Sales board', 'Operations']);

    page.selectTab('entities');
    await fixture.whenStable();
    expect(card().getAttribute('cardTitle')).toBe('Meanings');
    expect(card().titleHref).toBe(`${base}/meanings`);
    fixture.componentInstance.entityFilter.set('inv');
    await fixture.whenStable();
    expect(rows()).toEqual(['Invoice']);

    page.selectTab('databases');
    await fixture.whenStable();
    const servers = el.querySelector(
      'sneat-datatug-project-database-servers-preview',
    );
    expect(servers).not.toBeNull();
  });

  it('places the DemoDB sandbox card above the environments and the tabs', async () => {
    const fixture = await createPage(
      'github.com',
      'datatug-demo-project@datatug@demo-project-1',
    );
    fixture.detectChanges();
    await fixture.whenStable();
    const el: HTMLElement = fixture.nativeElement;
    const sandbox = el.querySelector('.sandbox-summary');
    const environments = el.querySelector('.overview-environments');
    const tabs = el.querySelector('.overview-tabs');
    if (!sandbox || !environments || !tabs)
      throw new Error('The sandbox card, environments and tabs must render.');
    expect(sandbox.getAttribute('cardTitle')).toBe('Private DemoDB sandbox');
    expect(sandbox.tagName.toLowerCase()).toBe('sneat-datatug-notice-card');
    expect(
      sandbox.compareDocumentPosition(environments) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      sandbox.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('settles the Boards asset list out of its loading state for a local agent', async () => {
    const fixture = await createPage('localhost:8989');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(
      TestBed.inject(ProjectAssetsReadService).boards,
    ).toHaveBeenCalledWith({
      storeId: 'localhost:8989',
      projectId: summary.id,
    });
  });

  it('uses the asset reader after selecting a branch', async () => {
    const fixture = await createPage('localhost:8989');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('ion-list')).not.toBeNull();
    const getFull = TestBed.inject(ProjectService).getFull as ReturnType<
      typeof vi.fn
    >;
    const assets = TestBed.inject(ProjectAssetsReadService);
    const entityReads = (assets.entities as ReturnType<typeof vi.fn>).mock.calls
      .length;
    const fullReads = getFull.mock.calls.length;
    const summaryReads = doubles.watchProjectSummary.mock.calls.length;

    const page = fixture.componentInstance as unknown as {
      setProjRef(ref: {
        storeId: string;
        projectId: string;
        projectApi: 'local';
        branch: string;
      }): void;
    };
    page.setProjRef({
      storeId: 'localhost:8989',
      projectId: summary.id,
      projectApi: 'local',
      branch: 'feature',
    });
    await fixture.whenStable();
    expect(getFull).toHaveBeenCalledTimes(fullReads);
    expect(assets.entities).toHaveBeenCalledTimes(entityReads + 1);
    expect(doubles.watchProjectSummary).toHaveBeenCalledTimes(summaryReads + 1);
    expect(doubles.watchProjectSummary).toHaveBeenLastCalledWith({
      storeId: 'localhost:8989',
      projectId: summary.id,
      projectApi: 'local',
      branch: 'feature',
    });
    expect(
      fixture.nativeElement.querySelector('h1.project-title')?.textContent,
    ).toContain('DataTug Demo Project 1');
    expect(fixture.nativeElement.textContent).not.toContain(
      'Project metadata is unavailable',
    );
    expect(
      fixture.nativeElement.querySelector(
        '[aria-label="Loading environments"]',
      ),
    ).toBeNull();
    expect(fixture.nativeElement.textContent).toContain(
      'Environment shortcuts are unavailable',
    );

    expect(
      fixture.nativeElement.querySelector('sneat-datatug-folder'),
    ).toBeNull();
    expect(assets.boards).toHaveBeenCalledWith({
      storeId: 'localhost:8989',
      projectId: summary.id,
      projectApi: 'local',
      branch: 'feature',
    });

    for (const [tab, label] of [
      [2, 'Meanings'],
      [3, 'Databases'],
    ] as const) {
      fixture.nativeElement
        .querySelector('ion-segment.overview-tabs')
        .dispatchEvent(
          new CustomEvent('ionChange', {
            detail: {
              value: ['boards', 'queries', 'entities', 'databases'][tab],
            },
          }),
        );
      await fixture.whenStable();
      if (label === 'Databases') {
        expect(fixture.nativeElement.textContent).toContain(
          'Databases are unavailable',
        );
      } else {
        expect(fixture.nativeElement.textContent).not.toContain(
          `${label} are unavailable`,
        );
      }
    }
  });
});

/**
 * Regression for the journey e2e title-load flake (S126 — datatug/datatug
 * spec/plans/2026-09-09-phase-1-core-investigation-loop.md Task 3's note;
 * journey.spec.ts J1 and epilogues.spec.ts Epilogue A both assert the Title
 * textbox's value). Unlike the suite above — which double-provides
 * `watchProjectSummary` with `of(summary)`, a SYNCHRONOUS observable that
 * already delivers the title before the very first `fixture.detectChanges()`
 * call, so that first (real, TestBed-driven) change-detection pass renders
 * the correct value regardless of whether the fix is present — this double
 * uses a `Subject` so the summary arrives strictly AFTER the page has
 * already rendered once (matching the real HTTP timing the e2e flake hit:
 * the response arrives after the address-derived project heading renders).
 * Deliberately never calls `fixture.detectChanges()` again
 * after that: this app is zoneless (`provideZonelessChangeDetection()`,
 * apps/datatug-app/src/main.ts), so a manual `detectChanges()` call would
 * force a check regardless of whether the underlying state is wired to
 * notify Angular's own scheduler — masking exactly the gap this test exists
 * to catch. `fixture.whenStable()` instead awaits only what Angular's own
 * zoneless scheduler has actually queued, the same idiom already used for
 * this identical class of gap elsewhere in this codebase
 * (context-panel.component.spec.ts, investigation-context-page.component
 * .spec.ts). Fails without the fix: with `project` as a plain mutable field,
 * `onProjectSummaryChanged()`'s assignment never schedules a repaint, so the
 * heading stays at its fallback identity even after `whenStable()` resolves.
 */
describe('ProjectPage commits the title once it arrives asynchronously (zoneless)', () => {
  const summary: IProjectSummary = {
    id: 'datatug-demo-project',
    title: 'DataTug Demo Project 1',
    access: 'private',
  };

  it('updates the project heading with no explicit detectChanges() call after the summary arrives', async () => {
    const summary$ = new Subject<IProjectSummary>();
    const doubles: TestDoubles = {
      logError: vi.fn(),
      watchProjectSummary: vi.fn<SummaryWatch>(() => summary$.asObservable()),
    };

    await TestBed.configureTestingModule({
      imports: [ProjectPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        ...baseProviders(doubles, {
          storeId: 'localhost:8989',
          projectId: summary.id,
        }),
        { provide: HttpClient, useValue: { get: vi.fn(() => of({})) } },
        { provide: Firestore, useValue: {} },
        { provide: DatatugBoardService, useValue: {} },
      ],
    })
      .overrideComponent(ProjectPageComponent, {
        set: {
          imports: [RouterLink],
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          providers: [],
        },
      })
      .compileComponents();

    const fixture = TestBed.createComponent(ProjectPageComponent);
    fixture.detectChanges(); // initial render — no summary has arrived yet

    const title = fixture.nativeElement.querySelector('h1.project-title');
    expect(title.textContent).toContain(summary.id);

    // The summary arrives strictly after the initial render — the real
    // HTTP-response timing this flake reproduced.
    summary$.next(summary);

    // No `fixture.detectChanges()` here — see this describe block's own
    // header comment for why.
    await fixture.whenStable();

    expect(title.textContent).toContain('DataTug Demo Project 1');
    expect(doubles.logError).not.toHaveBeenCalled();
  });

  it('keeps the URL project summary live after a different history-state project emits first', async () => {
    const savedState = window.history.state;
    const savedUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    const historyRef = { storeId: 'github.com', projectId: 'cached-project' };
    const routeRef = { storeId: 'github.com', projectId: 'current-project' };
    const summary$ = new Subject<IProjectSummary>();
    const watchProjectSummary = vi.fn<SummaryWatch>((ref) =>
      ref.projectId === 'current-project'
        ? summary$.asObservable()
        : of(undefined),
    );
    let fixture: ComponentFixture<ProjectPageComponent> | undefined;
    window.history.replaceState({ project: { ref: historyRef } }, '', savedUrl);
    try {
      await TestBed.configureTestingModule({
        imports: [ProjectPageComponent],
        schemas: [CUSTOM_ELEMENTS_SCHEMA],
        providers: [
          ...baseProviders(
            { logError: vi.fn(), watchProjectSummary },
            routeRef,
          ),
          { provide: HttpClient, useValue: { get: vi.fn(() => of({})) } },
          { provide: Firestore, useValue: {} },
          { provide: DatatugBoardService, useValue: {} },
        ],
      })
        .overrideComponent(ProjectPageComponent, {
          set: {
            imports: [RouterLink],
            schemas: [CUSTOM_ELEMENTS_SCHEMA],
            providers: [],
          },
        })
        .compileComponents();
      fixture = TestBed.createComponent(ProjectPageComponent);
      fixture.detectChanges();
      expect(
        fixture.nativeElement.querySelector('h1.project-title')?.textContent,
      ).toContain('current-project');

      summary$.next({
        id: 'current-project',
        title: 'Current route project',
        access: 'private',
      });
      await fixture.whenStable();

      expect(watchProjectSummary).toHaveBeenCalledWith(routeRef);
      expect(
        fixture.nativeElement.querySelector('h1.project-title')?.textContent,
      ).toContain('Current route project');
    } finally {
      fixture?.destroy();
      window.history.replaceState(savedState, '', savedUrl);
    }
  });

  it.each([
    ['empty', () => of()],
    ['unavailable', () => of(undefined)],
    ['error', () => throwError(() => new Error('offline'))],
  ])(
    'shows the address identity when metadata is %s',
    async (_state, source) => {
      const ref = {
        storeId: 'github.com',
        projectId: 'datatug-demo-project@datatug@demo-project-1',
      };
      await TestBed.configureTestingModule({
        imports: [ProjectPageComponent],
        schemas: [CUSTOM_ELEMENTS_SCHEMA],
        providers: [
          ...baseProviders(
            {
              logError: vi.fn(),
              watchProjectSummary: vi.fn<SummaryWatch>(source),
            },
            ref,
          ),
          { provide: HttpClient, useValue: { get: vi.fn(() => of({})) } },
          { provide: Firestore, useValue: {} },
          { provide: DatatugBoardService, useValue: {} },
        ],
      })
        .overrideComponent(ProjectPageComponent, {
          set: {
            imports: [RouterLink, ErrorStateComponent],
            schemas: [CUSTOM_ELEMENTS_SCHEMA],
            providers: [],
          },
        })
        .compileComponents();
      const fixture = TestBed.createComponent(ProjectPageComponent);
      fixture.detectChanges();
      await fixture.whenStable();
      expect(
        fixture.nativeElement.querySelector('h1.project-title')?.textContent,
      ).toContain('demo-project-1');
      expect(fixture.nativeElement.textContent).not.toContain('Loading...');
      if (_state === 'empty' || _state === 'unavailable') {
        expect(fixture.nativeElement.textContent).toContain(
          'Project details are unavailable',
        );
      } else {
        expect(
          fixture.nativeElement.querySelector('[role="alert"]')?.textContent,
        ).toContain('Something went wrong');
      }
    },
  );
});

describe('ProjectPage overview lists', () => {
  it('settles empty environments and reports an entity read error without leaving a spinner', async () => {
    const logError = vi.fn();
    await TestBed.configureTestingModule({
      imports: [ProjectPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        ...baseProviders({
          logError,
          watchProjectSummary: vi.fn<SummaryWatch>(() => of()),
        }),
        {
          provide: ProjectAssetsReadService,
          useValue: {
            boards: vi.fn(() => of([])),
            environments: vi.fn(() => of([])),
            entities: vi.fn(() => throwError(() => new Error('offline'))),
          },
        },
      ],
    })
      .overrideComponent(ProjectPageComponent, {
        set: {
          imports: [],
          template: '',
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          providers: [],
        },
      })
      .compileComponents();
    const page = TestBed.createComponent(ProjectPageComponent)
      .componentInstance as unknown as {
      setProjRef(ref: { storeId: string; projectId: string }): void;
      environments: { (): { id: string }[] | undefined };
      entities: { (): { id: string }[] | undefined };
      entityError: { (): boolean };
      environmentError: { (): boolean };
    };
    page.setProjRef({ storeId: 'github.com', projectId: 'empty' });
    expect(page.environments()).toEqual([]);
    expect(page.environmentError()).toBe(false);
    expect(page.entities()).toBeUndefined();
    expect(page.entityError()).toBe(true);
    expect(logError).toHaveBeenCalledWith(
      expect.any(Error),
      'Failed to load overview entities',
      { show: false },
    );
  });

  it.each([
    ['a 401', { status: 401 }, 'Sign in to see environments.', false],
    [
      'a 403',
      { status: 403 },
      'Seeing environments needs access to this project in DataTug.',
      true,
    ],
    ['an outage', { status: 503 }, undefined, true],
  ])(
    'words %s on the overview environments read before the shared mapping, and logs only real failures',
    async (_name, error, hint, logged) => {
      const logError = vi.fn();
      await TestBed.configureTestingModule({
        imports: [ProjectPageComponent],
        schemas: [CUSTOM_ELEMENTS_SCHEMA],
        providers: [
          ...baseProviders({
            logError,
            watchProjectSummary: vi.fn<SummaryWatch>(() => of()),
          }),
          {
            provide: ProjectAssetsReadService,
            useValue: {
              boards: vi.fn(() => of([])),
              environments: vi.fn(() => throwError(() => error)),
              entities: vi.fn(() => of([])),
            },
          },
        ],
      })
        .overrideComponent(ProjectPageComponent, {
          set: {
            imports: [],
            template: '',
            schemas: [CUSTOM_ELEMENTS_SCHEMA],
            providers: [],
          },
        })
        .compileComponents();
      const page = TestBed.createComponent(ProjectPageComponent)
        .componentInstance as unknown as {
        setProjRef(ref: { storeId: string; projectId: string }): void;
        environmentErrorMessage: { (): string | undefined };
      };
      page.setProjRef({ storeId: 'github.com', projectId: 'empty' });
      expect(page.environmentErrorMessage()).toBe(hint);
      expect(
        logError.mock.calls.some(
          ([, what]) => what === 'Failed to load overview environments',
        ),
      ).toBe(logged);
    },
  );

  it('drops delayed data from the previous project and navigates using the current project', async () => {
    const oldEnvironments = new Subject<{ id: string; title: string }[]>();
    const oldEntities = new Subject<{ id: string; title: string }[]>();
    const listEnvironments = vi.fn((ref: { projectId: string }) =>
      ref.projectId === 'old'
        ? oldEnvironments.asObservable()
        : of([{ id: 'qa', title: 'QA' }]),
    );
    const getAllEntities = vi.fn((ref: { projectId: string }) =>
      ref.projectId === 'old'
        ? oldEntities.asObservable()
        : of([{ id: 'Album', title: 'Album' }]),
    );
    const nav = {
      goEnvironment: vi.fn(),
      goEntity: vi.fn(),
      goBoard: vi.fn(),
      goProjPage: vi.fn(),
      goProject: vi.fn(),
    };
    await TestBed.configureTestingModule({
      imports: [ProjectPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        ...baseProviders({
          logError: vi.fn(),
          watchProjectSummary: vi.fn<SummaryWatch>(() => of()),
        }),
        {
          provide: ProjectAssetsReadService,
          useValue: {
            boards: vi.fn(() => of([])),
            environments: listEnvironments,
            entities: getAllEntities,
          },
        },
        { provide: DatatugNavService, useValue: nav },
      ],
    })
      .overrideComponent(ProjectPageComponent, {
        set: {
          imports: [],
          template: '',
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          providers: [],
        },
      })
      .compileComponents();
    const page = TestBed.createComponent(ProjectPageComponent)
      .componentInstance as unknown as {
      setProjRef(ref: { storeId: string; projectId: string }): void;
      environments: { (): { id: string }[] | undefined };
      entities: { (): { id: string }[] | undefined };
      goEnvironment(value: { id: string }): void;
      goEntity(value: { id: string }): void;
    };
    page.setProjRef({ storeId: 'github.com', projectId: 'old' });
    page.setProjRef({ storeId: 'github.com', projectId: 'new' });
    oldEnvironments.next([{ id: 'stale', title: 'Stale' }]);
    oldEntities.next([{ id: 'Stale', title: 'Stale' }]);
    expect(page.environments()?.map((value) => value.id)).toEqual(['qa']);
    expect(page.entities()?.map((value) => value.id)).toEqual(['Album']);
    page.goEnvironment({ id: 'qa' });
    page.goEntity({ id: 'Album' });
    expect(nav.goEnvironment).toHaveBeenCalledWith(
      expect.objectContaining({
        ref: { storeId: 'github.com', projectId: 'new' },
      }),
      { id: 'qa' },
    );
    expect(nav.goEntity).toHaveBeenCalledWith(
      expect.objectContaining({
        ref: { storeId: 'github.com', projectId: 'new' },
      }),
      { id: 'Album' },
    );
  });
});

describe('ProjectPage of a DataTug Cloud project in its own Space (first-cloud-project-journey)', () => {
  const summary: IProjectSummary = {
    id: 'proj-1',
    title: 'My first project',
    access: 'private',
    dedicatedSpace: true,
  };

  const createSpacePage = async (
    boards = vi.fn(
      (...args: unknown[]): Observable<{ id: string; title: string }[]> => {
        void args;
        return of([]);
      },
    ),
    spaceSummary: IProjectSummary = summary,
    boardsChanged = new Subject<void>(),
  ) => {
    const doubles: TestDoubles = {
      logError: vi.fn(),
      watchProjectSummary: vi.fn<SummaryWatch>(() => of(spaceSummary)),
    };
    const getQueriesFolder = vi.fn(() =>
      of({ id: '~', items: [], folders: [] }),
    );
    await TestBed.configureTestingModule({
      imports: [ProjectPageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        ...baseProviders(doubles, {
          spaceId: 'space-1',
          storeId: 'firestore',
          projectId: 'proj-1',
        }),
        { provide: QueriesService, useValue: { getQueriesFolder } },
        {
          provide: ProjectAssetsReadService,
          useValue: {
            boards,
            boardsChanged: vi.fn(() => boardsChanged),
            environments: vi.fn(() => of([])),
            entities: vi.fn(() => of([])),
          },
        },
        {
          provide: SneatUserService,
          useValue: {
            userState: of({
              status: 'authenticated',
              record: {
                spaces: { 'space-1': { title: 'My first project Space' } },
              },
            }),
          },
        },
        { provide: HttpClient, useValue: { get: vi.fn(() => of({})) } },
        { provide: Firestore, useValue: {} },
        { provide: DatatugBoardService, useValue: {} },
      ],
    })
      .overrideComponent(ProjectPageComponent, {
        set: {
          imports: [RouterLink],
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          providers: [],
        },
      })
      .compileComponents();
    const fixture = TestBed.createComponent(ProjectPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    return { fixture, doubles, boards, getQueriesFolder };
  };

  it('shows the tab strip, opens on an empty Databases tab and no longer shows the single Shared project card', async () => {
    const { fixture, doubles } = await createSpacePage();
    const html = fixture.nativeElement.innerHTML as string;
    expect(
      fixture.nativeElement.querySelector('ion-segment.overview-tabs'),
    ).not.toBeNull();
    expect(html).not.toContain('Shared project');
    const databases = fixture.nativeElement.querySelector(
      'sneat-datatug-space-project-databases',
    );
    expect(databases).not.toBeNull();
    // Environments stay a personal/GitHub section; a Space project has no environment strip.
    expect(
      fixture.nativeElement.querySelector('.overview-environments'),
    ).toBeNull();
    expect(doubles.logError).not.toHaveBeenCalled();
  });

  it('has no page-level Data access link: it is Manage access on each database row', async () => {
    const { fixture } = await createSpacePage();
    expect(fixture.nativeElement.querySelector('.data-access-link')).toBeNull();
  });

  it("hands the Databases tab's first database to the intro panel, for this project only", async () => {
    const { fixture } = await createSpacePage();
    const panel = () =>
      fixture.nativeElement.querySelector(
        'sneat-datatug-project-intro-panel',
      ) as { firstConnectionId?: string };
    const databases = fixture.debugElement.query(
      By.css('sneat-datatug-space-project-databases'),
    );
    expect(panel().firstConnectionId).toBeUndefined();
    databases.triggerEventHandler('firstConnection', {
      projectRef: {
        storeId: 'firestore',
        projectId: 'proj-1',
        spaceID: 'space-1',
      },
      connectionId: 'chinook-sqlite',
    });
    await fixture.whenStable();
    expect(panel().firstConnectionId).toBe('chinook-sqlite');
    // A late read of another project never leaks into this one's panel.
    databases.triggerEventHandler('firstConnection', {
      projectRef: {
        storeId: 'firestore',
        projectId: 'other',
        spaceID: 'space-1',
      },
      connectionId: 'northwind-sqlite',
    });
    await fixture.whenStable();
    expect(panel().firstConnectionId).toBeUndefined();
  });

  it('reads Boards from the dev environment and Queries from the shared tree', async () => {
    const { boards, getQueriesFolder } = await createSpacePage();
    expect(boards).toHaveBeenCalledWith(
      { storeId: 'firestore', projectId: 'proj-1', spaceID: 'space-1' },
      'dev',
    );
    expect(getQueriesFolder).toHaveBeenCalledWith(
      { storeId: 'firestore', projectId: 'proj-1', spaceID: 'space-1' },
      '~',
      'shared',
    );
  });

  it('reads the boards again when one is saved, so the Overview count and list follow with no reload', async () => {
    const saved = { id: 'sales', title: 'Sales dashboard' };
    const changed = new Subject<void>();
    let stored: { id: string; title: string }[] = [];
    const boards = vi.fn((...args: unknown[]) => {
      void args;
      return of([...stored]);
    });
    const { fixture } = await createSpacePage(boards, summary, changed);
    const page = fixture.componentInstance as unknown as {
      selectTab(tab: string): void;
      boards(): unknown[] | undefined;
    };
    page.selectTab('boards');
    await fixture.whenStable();
    expect(page.boards()).toEqual([]);
    expect(fixture.nativeElement.innerHTML).toContain(
      'No boards have been created yet.',
    );
    // "Add to dashboard" saves a board: the list is read again.
    stored = [saved];
    changed.next();
    await fixture.whenStable();
    expect(boards).toHaveBeenCalledTimes(2);
    expect(page.boards()).toEqual([saved]);
    expect(fixture.nativeElement.innerHTML).toContain('Sales dashboard');
    expect(fixture.nativeElement.innerHTML).not.toContain(
      'No boards have been created yet.',
    );
  });

  it('keeps the boards that loaded on screen when a later re-read fails, and shows the error beside them', async () => {
    const saved = { id: 'sales', title: 'Sales dashboard' };
    const changed = new Subject<void>();
    let fail = false;
    const boards = vi.fn(
      (...args: unknown[]): Observable<{ id: string; title: string }[]> => {
        void args;
        return fail ? throwError(() => ({ status: 503 })) : of([saved]);
      },
    );
    const { fixture } = await createSpacePage(boards, summary, changed);
    const page = fixture.componentInstance as unknown as {
      selectTab(tab: string): void;
      boards(): unknown[] | undefined;
      boardError(): boolean;
    };
    page.selectTab('boards');
    await fixture.whenStable();
    expect(page.boards()).toEqual([saved]);
    fail = true;
    changed.next();
    await fixture.whenStable();
    expect(page.boardError()).toBe(true);
    expect(page.boards()).toEqual([saved]);
    expect(fixture.nativeElement.innerHTML).toContain('Sales dashboard');
    expect(
      fixture.nativeElement.querySelector(
        '[data-testid="overview-boards-stale"]',
      ),
    ).not.toBeNull();
    // The next successful read clears the error.
    fail = false;
    changed.next();
    await fixture.whenStable();
    expect(page.boardError()).toBe(false);
    expect(
      fixture.nativeElement.querySelector(
        '[data-testid="overview-boards-stale"]',
      ),
    ).toBeNull();
  });

  it('offers Retry on the stale-boards error, above the list, and the retry reads the boards again', async () => {
    const saved = { id: 'sales', title: 'Sales dashboard' };
    const changed = new Subject<void>();
    let fail = false;
    const boards = vi.fn(
      (...args: unknown[]): Observable<{ id: string; title: string }[]> => {
        void args;
        return fail ? throwError(() => ({ status: 503 })) : of([saved]);
      },
    );
    const { fixture } = await createSpacePage(boards, summary, changed);
    const page = fixture.componentInstance as unknown as {
      selectTab(tab: string): void;
      boardError(): boolean;
    };
    page.selectTab('boards');
    await fixture.whenStable();
    fail = true;
    changed.next();
    await fixture.whenStable();
    const stale: HTMLElement = fixture.nativeElement.querySelector(
      '[data-testid="overview-boards-stale"]',
    );
    expect(stale.tagName.toLowerCase()).toBe('sneat-datatug-error-state');
    expect(stale.hasAttribute('compact')).toBe(true);
    // One error pattern, in the Boards list card before the rows that stay listed, never a card inside it.
    const panel = stale.parentElement as HTMLElement;
    expect(panel.tagName.toLowerCase()).toBe('sneat-datatug-list-card');
    const rows = panel.querySelector('ion-list[listRows]') as HTMLElement;
    expect(
      stale.compareDocumentPosition(rows) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(panel.querySelector('ion-card')).toBeNull();
    expect(rows.textContent).toContain('Sales dashboard');
    const calls = boards.mock.calls.length;
    fail = false;
    // The error state's Retry output.
    stale.dispatchEvent(new CustomEvent('retry'));
    await fixture.whenStable();
    expect(boards.mock.calls.length).toBe(calls + 1);
    expect(page.boardError()).toBe(false);
    expect(
      fixture.nativeElement.querySelector(
        '[data-testid="overview-boards-stale"]',
      ),
    ).toBeNull();
    expect(fixture.nativeElement.textContent).toContain('Sales dashboard');
  });

  it('shows the project access beside the title and no Space badge', async () => {
    const { fixture } = await createSpacePage();
    const page = fixture.componentInstance as unknown as {
      projectMetadata(): readonly { label: string; value: string }[];
    };
    expect(page.projectMetadata().map((item) => item.label)).not.toContain(
      'Space',
    );
    expect(page.projectMetadata().map((item) => item.label)).not.toContain(
      'Access',
    );
    expect(
      fixture.nativeElement.querySelector('ion-title .project-access-badge')
        ?.textContent,
    ).toContain('private');
  });

  it('keeps a legacy Space project (no dedicatedSpace mark) on its previous default and reads', async () => {
    const legacy: IProjectSummary = {
      id: 'proj-1',
      title: 'Detective demo',
      access: 'protected',
    };
    const { fixture, boards } = await createSpacePage(undefined, legacy);
    const page = fixture.componentInstance as unknown as {
      activeTab(): string;
      cloudProject(): boolean;
      addItem(kind: string): void;
    };
    expect(page.cloudProject()).toBe(false);
    expect(page.activeTab()).toBe('boards');
    expect(boards).not.toHaveBeenCalled();
    expect(fixture.nativeElement.innerHTML).toContain('Boards are unavailable');
    expect(
      fixture.nativeElement.querySelector(
        'sneat-datatug-space-project-databases',
      ),
    ).toBeNull();
  });

  it('shows a boards read failure on the Boards tab instead of the old unavailable note', async () => {
    const { fixture } = await createSpacePage(
      vi.fn(() => throwError(() => ({ status: 503 }))),
    );
    const page = fixture.componentInstance as unknown as {
      selectTab(tab: string): void;
      boardError(): boolean;
    };
    page.selectTab('boards');
    await fixture.whenStable();
    expect(page.boardError()).toBe(true);
    expect(fixture.nativeElement.innerHTML).not.toContain(
      'Boards are unavailable',
    );
  });
});
