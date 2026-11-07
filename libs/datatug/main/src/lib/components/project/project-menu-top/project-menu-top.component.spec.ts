import { By } from '@angular/platform-browser';
import { provideRouter, Router, RouterLink } from '@angular/router';
import { Component, CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, Subject } from 'rxjs';

import { PRODUCT_PROFILE, PRODUCT_PROFILES } from '@datatug/product-profiles';
import { ProjectMenuTopComponent } from './project-menu-top.component';
import { DatatugNavContextService } from '../../../services/nav/datatug-nav-context.service';
import { DatatugNavService } from '../../../services/nav/datatug-nav.service';
import { DatatugUserService } from '../../../services/base/datatug-user-service';
import { datatugProjectRoutes } from '../../../routes/datatug-routing-proj';
import { DEMO_PROJECT_REF } from '@datatug/project-address';
import { projectPageHref } from '../../../nav/project-page-href';
import { provideMockErrorLogger } from '../../../testing/error-logger.spec-helper';

describe('ProjectContextMenuComponent', () => {
  let component: ProjectMenuTopComponent;
  let fixture: ComponentFixture<ProjectMenuTopComponent>;
  let router: {
    url: string;
    events: ReturnType<typeof of>;
    parseUrl: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    router = {
      url: '/',
      events: of(),
      parseUrl: vi.fn((url: string) => ({ url })),
    };
    await TestBed.configureTestingModule({
      imports: [ProjectMenuTopComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        { provide: Router, useValue: router },
        provideMockErrorLogger(),
        {
          provide: DatatugNavContextService,
          useValue: {
            currentProject: of(undefined),
            currentStoreId: of(undefined),
            currentEnv: of(undefined),
            currentFolder: of(undefined),
            setCurrentEnvironment: vi.fn(),
          },
        },
        { provide: PRODUCT_PROFILE, useValue: PRODUCT_PROFILES.datatug },
        { provide: DatatugNavService, useValue: { goProjPage: vi.fn() } },
        {
          provide: DatatugUserService,
          useValue: {
            datatugUserState: of({ status: undefined, record: null }),
          },
        },
      ],
    })
      .overrideComponent(ProjectMenuTopComponent, {
        set: {
          imports: [],
          template: '',
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
          providers: [],
        },
      })
      .compileComponents();

    fixture = TestBed.createComponent(ProjectMenuTopComponent);
    component = fixture.componentInstance;
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('has no project Teams destination and preserves a cloud project owning Space in its target', () => {
    component.project = {
      ref: { storeId: 'firestore', projectId: 'p', spaceID: 'owner_space' },
    };
    expect(
      component.projTopLevelPages.some(
        (page) => (page.path as string) === 'teams',
      ),
    ).toBe(false);
    expect(component.projectPageUrl('menu')).toBe(
      '/space/owner_space/store/firestore/project/p/menu',
    );
  });

  it.each([
    [
      { storeId: 'localhost:8989', projectId: 'p1' },
      '/store/localhost:8989/project/p1',
    ],
    [
      { storeId: 'firestore', spaceID: 'S1', projectId: 'p1' },
      '/space/S1/store/firestore/project/p1',
    ],
  ])(
    'builds visible menu links in the admitted project/session scopes for %j',
    (ref, base) => {
      component.project = { ref };
      router.url = `${base}/sessions/session-a/overview`;
      expect(component.projectPageUrl('queries')).toBe(
        `${base}/sessions/session-a/queries`,
      );
      expect(component.projectPageUrl('overview')).toBe(
        `${base}/sessions/session-a/overview`,
      );
      expect(component.projectPageUrl('checks')).toBe(`${base}/checks`);
      expect(component.projectPageUrl('watch')).toBe(`${base}/watch`);
      expect(component.projectPageUrl('work')).toBe(`${base}/work`);
      expect(
        component.projTopLevelPages.find((page) => page.path === 'work')?.title,
      ).toBe('Work items');
      expect(
        component.projTopLevelPages.find((page) => page.path === 'watch')
          ?.title,
      ).toBe('Watch');
      expect(component.projectPageUrl('detective')).toBe(`${base}/detective`);
      expect(component.projectPageUrl('sessions')).toBe(`${base}/sessions`);
      if (!('spaceID' in ref))
        expect(component.projectPageUrl('variables')).toBe(
          `${base}/sessions/session-a/variables`,
        );
      router.url =
        '/store/localhost:8989/project/other/sessions/session-b/overview';
      expect(component.projectPageUrl('queries')).toBe(`${base}/queries`);
    },
  );

  it('keeps Investigation Context out of the project menu while preserving its deep-link route', () => {
    expect(
      component.projTopLevelPages.some((page) => page.path === 'variables'),
    ).toBe(false);
    expect(
      datatugProjectRoutes.some((route) => route.path === 'variables'),
    ).toBe(true);
  });

  it('places Meanings alphabetically after the fixed Overview entry', () => {
    const titles = component.projTopLevelPages.map((page) => page.title);
    expect(titles[0]).toBe('Overview');
    expect(titles.slice(1)).toEqual(
      titles.slice(1).toSorted((a, b) => a.localeCompare(b)),
    );
    expect(
      component.projTopLevelPages.find((page) => page.path === 'meanings')
        ?.title,
    ).toBe('Meanings');
  });
  it('has a distinct logical Data models menu item while keeping physical DB models on their existing path', () => {
    expect(
      component.projTopLevelPages.find((page) => page.path === 'data-models')
        ?.title,
    ).toBe('Data models');
    const physicalModels = component.projTopLevelPages.find(
      (page) => page.path === 'dbmodels',
    );
    if (physicalModels) expect(physicalModels.title).toBe('DB models');
    expect(datatugProjectRoutes.map((route) => route.path)).toEqual(
      expect.arrayContaining([
        'data-models',
        'data-models/:modelId/versions/:commit',
      ]),
    );
  });
  it('places Cards alphabetically between Boards and Chat, with routes for the list, new card and a card', () => {
    const titles = component.projTopLevelPages.map((page) => page.title);
    const cards = titles.indexOf('Cards');
    expect(cards).toBeGreaterThan(0);
    expect(titles[cards - 1]).toBe('Boards');
    expect(titles[cards + 1]).toBe('Chat');
    const page = component.projTopLevelPages[cards];
    expect(page.path).toBe('cards');
    expect(page.icon).toBe('id-card-outline');
    const paths = datatugProjectRoutes.map((route) => route.path);
    expect(paths).toEqual(
      expect.arrayContaining(['cards', 'cards/new', 'card/:cardId']),
    );
  });
  it('keeps the Sandbox route for deep links without duplicating it in the project menu', () => {
    expect(
      component.projTopLevelPages.some(
        (page) => page.path === 'demo-db-sandbox',
      ),
    ).toBe(false);
    expect(
      datatugProjectRoutes.some((route) => route.path === 'demo-db-sandbox'),
    ).toBe(true);
  });

  // Regression coverage for the founder-reported NG04002 ("Overview" 404):
  // every item actually rendered in the side menu must resolve to a route
  // under `store/:storeId/project/:projectId/*` — a menu entry with no
  // matching route is exactly the class of bug this test catches, without
  // booting the router (imports the routes array directly and matches
  // paths, per the task brief).
  it('every rendered projTopLevelPages entry has a matching datatugProjectRoutes path', () => {
    const routePaths = new Set(datatugProjectRoutes.map((r) => r.path));
    for (const page of component.projTopLevelPages) {
      expect(
        routePaths.has(page.path),
        `no route for menu item "${page.path}"`,
      ).toBe(true);
    }
  });

  // Any `buttons` shortcut (e.g. a former "+" add button) must itself
  // resolve too — a shortcut to nowhere is the same class of bug as a
  // top-level menu item to nowhere (see the removed "query" add button,
  // which routed to a bare 'query' segment with no matching route: only
  // 'query/:queryId', requiring an id, exists).
  it('every projTopLevelPages button target has a matching datatugProjectRoutes path', () => {
    const routePaths = new Set(datatugProjectRoutes.map((r) => r.path));
    for (const page of component.projTopLevelPages) {
      for (const button of page.buttons ?? []) {
        expect(
          routePaths.has(button.path),
          `no route for button "${button.path}" on menu item "${page.path}"`,
        ).toBe(true);
      }
    }
  });
});

describe('ProjectMenuTopComponent — Incidents link (UX brief §13)', () => {
  @Component({ selector: 'sneat-menu-route-test', template: '' })
  class MenuRoutePage {}
  let storeId$: Subject<string | undefined>;
  let project$: Subject<unknown>;
  let env$: Subject<unknown>;

  interface IncidentInternals {
    incidentQueryParams(): Readonly<Record<string, string>> | undefined;
  }

  const render = (
    profile: (typeof PRODUCT_PROFILES)[keyof typeof PRODUCT_PROFILES],
  ): ComponentFixture<ProjectMenuTopComponent> => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [ProjectMenuTopComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        // Real Router (no override): the Investigation Context child reads
        // RouterSnapshotService, which a stubbed Router token would break.
        provideRouter([]),
        provideMockErrorLogger(),
        {
          provide: DatatugNavContextService,
          useValue: {
            currentProject: project$,
            currentStoreId: storeId$,
            currentEnv: env$,
            currentFolder: new Subject(),
            setCurrentEnvironment: vi.fn(),
          },
        },
        { provide: PRODUCT_PROFILE, useValue: profile },
        { provide: DatatugNavService, useValue: { goProjPage: vi.fn() } },
        {
          provide: DatatugUserService,
          useValue: {
            datatugUserState: of({ status: undefined, record: null }),
          },
        },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(ProjectMenuTopComponent);
    fixture.detectChanges();
    return fixture;
  };

  beforeEach(() => {
    storeId$ = new Subject();
    project$ = new Subject();
    env$ = new Subject();
  });

  it('renders the Incidents row with the standard non-colored menu icon under the datatug profile', () => {
    const fixture = render(PRODUCT_PROFILES.datatug);
    const item = fixture.nativeElement.querySelector(
      '[data-testid="incidents-project-menu-item"]',
    );
    expect(item).toBeTruthy();
    expect(item.innerHTML).toContain('Incidents');
    const icon = item.querySelector('ion-icon');
    expect(icon.getAttribute('name')).toBe('warning-outline');
    expect(icon.getAttribute('color')).toBeNull();
  });

  it('is omitted when the profile declares showIncidentsMenuItem: false', () => {
    const fixture = render(PRODUCT_PROFILES.incidentius);
    expect(
      fixture.nativeElement.querySelector(
        '[data-testid="incidents-project-menu-item"]',
      ),
    ).toBeNull();
  });

  it('builds the incidents context link from the current agent, project, and environment', () => {
    const fixture = render(PRODUCT_PROFILES.datatug);
    storeId$.next('localhost:8989');
    project$.next({
      ref: { projectId: 'billing', storeId: 'localhost:8989' },
    });
    env$.next({ id: 'prod' });
    const internals = fixture.componentInstance as unknown as IncidentInternals;
    expect(internals.incidentQueryParams()).toEqual({
      agent: 'localhost:8989',
      storeId: 'billing',
      project: 'billing',
      environment: 'prod',
    });
  });

  it('preserves an explicit independent Incident store and project transport after real navigation', async () => {
    const fixture = render(PRODUCT_PROFILES.datatug);
    const router = TestBed.inject(Router);
    router.resetConfig([{ path: '**', component: MenuRoutePage }]);
    storeId$.next('http-localhost:8989');
    project$.next({
      ref: {
        storeId: 'http-localhost:8989',
        projectId: 'billing',
        projectApi: 'local',
        branch: 'develop',
      },
    });
    env$.next({ id: 'prod' });
    await router.navigateByUrl(
      '/store/http-localhost:8989/project/billing/incidents/ops/INC-1?agent=http-localhost:8989&storeId=ops&project=billing&environment=prod&projectApi=local&branch=develop',
    );
    const internals = fixture.componentInstance as unknown as IncidentInternals;
    expect(internals.incidentQueryParams()).toEqual({
      agent: 'http-localhost:8989',
      storeId: 'ops',
      project: 'billing',
      environment: 'prod',
      projectApi: 'local',
      branch: 'develop',
    });
    await router.navigateByUrl(
      '/store/http-localhost:8989/project/billing/incidents/ops/INC-1?agent=http-other:8989&storeId=ops&project=billing&environment=prod',
    );
    expect(internals.incidentQueryParams()).toBeUndefined();
  });

  it('drops the context params when any part of the scope is unknown', () => {
    const fixture = render(PRODUCT_PROFILES.datatug);
    storeId$.next('localhost:8989');
    project$.next({
      ref: { projectId: 'billing', storeId: 'localhost:8989' },
    });
    const internals = fixture.componentInstance as unknown as IncidentInternals;
    expect(internals.incidentQueryParams()).toBeUndefined();
  });
  it('renders GitHub Sessions navigation with real query parameters, never encoded pathname text', async () => {
    const fixture = render(PRODUCT_PROFILES.datatug);
    storeId$.next('github.com');
    project$.next({
      ref: {
        storeId: 'github.com',
        projectId: 'repo@owner@datatug',
        projectApi: 'cloud',
        branch: 'release/context',
      },
    });
    await fixture.whenStable();
    const item = fixture.debugElement
      .queryAll(By.directive(RouterLink))
      .find((item) => item.nativeElement.textContent.includes('Sessions'));
    if (!item) throw new Error('Missing rendered Sessions link.');
    const tree = item.injector.get(RouterLink).urlTree;
    expect(tree?.queryParams).toMatchObject({
      projectApi: 'cloud',
      branch: 'release/context',
    });
    expect(tree?.toString()).not.toContain('%3F');

    storeId$.next('github.com');
    env$.next({ id: 'prod' });
    const internals = fixture.componentInstance as unknown as IncidentInternals;
    expect(fixture.componentInstance.incidentsProjectRoute()).not.toContain(
      '?',
    );
    expect(internals.incidentQueryParams()).toEqual({
      projectApi: 'cloud',
      branch: 'release/context',
      agent: 'github.com',
      storeId: 'repo@owner@datatug',
      project: 'repo@owner@datatug',
      environment: 'prod',
    });
  });

  it.each([
    [
      {
        storeId: 'github.com',
        projectId: 'datatug-demo-project@datatug@demo-project-1',
      },
      '/project/github.com/datatug/datatug-demo-project/demo-project-1/-',
      '',
    ],
    [
      {
        storeId: 'github.com',
        projectId: 'repo@owner@folder/deep@release/context',
      },
      '/project/github.com/owner/repo/folder/deep/-',
      '?ref=release%2Fcontext',
    ],
  ])(
    'keeps rendered sample Session sidebar links in the full project scope for %j',
    async (ref, base, query) => {
      const fixture = render(PRODUCT_PROFILES.datatug);
      const router = TestBed.inject(Router);
      router.resetConfig([{ path: '**', component: MenuRoutePage }]);
      storeId$.next(ref.storeId);
      project$.next({ ref });
      const linkTree = (title: string) => {
        const item = fixture.debugElement
          .queryAll(By.directive(RouterLink))
          .find(
            (item) =>
              item.nativeElement
                .querySelector('ion-label')
                ?.textContent.trim() === title,
          );
        if (!item) throw new Error(`Missing rendered ${title} project link.`);
        const tree = item.injector.get(RouterLink).urlTree;
        if (!tree) throw new Error(`Missing ${title} project URL.`);
        return tree;
      };
      for (const source of [
        'sessions/examples/customer-coverage-investigation',
        'sessions',
      ]) {
        await router.navigateByUrl(`${base}/${source}${query}`);
        await fixture.whenStable();
        for (const [title, page] of [
          ['Queries', 'queries'],
          ['Overview', 'overview'],
        ]) {
          const tree = linkTree(title);
          expect(router.serializeUrl(tree)).toBe(`${base}/${page}${query}`);
          await router.navigateByUrl(tree);
          expect(router.url).toBe(`${base}/${page}${query}`);
          await router.navigateByUrl(`${base}/${source}${query}`);
          await fixture.whenStable();
        }
      }
    },
  );

  it('keeps every project Incident link project-qualified, including an agent project without an environment', () => {
    const fixture = render(PRODUCT_PROFILES.datatug);
    project$.next({ ref: DEMO_PROJECT_REF });
    expect(fixture.componentInstance.isDemoProject()).toBe(true);
    expect(fixture.componentInstance.incidentsProjectRoute().toString()).toBe(
      projectPageHref(DEMO_PROJECT_REF, 'incidents'),
    );
    const privateRef = {
      storeId: 'firestore',
      spaceID: 'private-space',
      projectId: 'private-project',
    };
    project$.next({ ref: privateRef });
    expect(fixture.componentInstance.incidentsProjectRoute().toString()).toBe(
      projectPageHref(privateRef, 'incidents'),
    );
    project$.next({
      ref: { storeId: 'localhost:8989', projectId: 'shop' },
    });
    expect(fixture.componentInstance.isDemoProject()).toBe(false);
    expect(fixture.componentInstance.incidentsProjectRoute().toString()).toBe(
      projectPageHref(
        { storeId: 'localhost:8989', projectId: 'shop' },
        'incidents',
      ),
    );
    expect(
      (
        fixture.componentInstance as unknown as IncidentInternals
      ).incidentQueryParams(),
    ).toBeUndefined();
  });
  it('distinguishes static sample Session menu chrome from a real Session workspace', async () => {
    const fixture = render(PRODUCT_PROFILES.datatug);
    const router = TestBed.inject(Router);
    router.resetConfig([{ path: '**', component: MenuRoutePage }]);
    // Exercise the existing dormant label branch without adding a production menu item.
    fixture.componentInstance.projTopLevelPages.push({
      path: 'variables',
      title: 'Variables',
      icon: 'list-outline',
    });
    project$.next({ ref: DEMO_PROJECT_REF });
    const base =
      '/project/github.com/datatug/datatug-demo-project/demo-project-1/-';
    await router.navigateByUrl(
      `${base}/sessions/examples/customer-coverage-investigation`,
    );
    await fixture.whenStable();
    expect(fixture.componentInstance.inSessionWorkspace()).toBe(false);
    expect(
      fixture.nativeElement.querySelector(
        'sneat-datatug-investigation-context-bar',
      ),
    ).not.toBeNull();
    const labels = () =>
      Array.from(
        (fixture.nativeElement as HTMLElement).querySelectorAll('ion-label'),
      ).map((item) => item.textContent?.trim());
    expect(labels()).toContain('Variables');
    expect(labels()).not.toContain('Context Bag');
    await router.navigateByUrl(`${base}/sessions/session-a/overview`);
    await fixture.whenStable();
    expect(fixture.componentInstance.inSessionWorkspace()).toBe(true);
    expect(
      fixture.nativeElement.querySelector(
        'sneat-datatug-investigation-context-bar',
      ),
    ).toBeNull();
    expect(labels()).toContain('Context Bag');
    await router.navigateByUrl(`${base}/sessions`);
    await fixture.whenStable();
    expect(fixture.componentInstance.inSessionWorkspace()).toBe(false);
    expect(labels()).toContain('Variables');
  });

  it('updates Session workspace chrome when the selected project no longer owns the route', async () => {
    const fixture = render(PRODUCT_PROFILES.datatug);
    const router = TestBed.inject(Router);
    router.resetConfig([{ path: '**', component: MenuRoutePage }]);
    project$.next({ ref: DEMO_PROJECT_REF });
    await router.navigateByUrl(
      '/project/github.com/datatug/datatug-demo-project/demo-project-1/-/sessions/session-a/overview',
    );
    await fixture.whenStable();
    expect(fixture.componentInstance.inSessionWorkspace()).toBe(true);
    project$.next({
      ref: { storeId: 'github.com', projectId: 'another@owner@folder' },
    });
    await fixture.whenStable();
    expect(fixture.componentInstance.inSessionWorkspace()).toBe(false);
    expect(
      fixture.nativeElement.querySelector(
        'sneat-datatug-investigation-context-bar',
      ),
    ).not.toBeNull();
    expect(fixture.componentInstance.projectPageUrl('queries')).toBe(
      '/project/github.com/owner/another/folder/-/queries',
    );
  });
});
