import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { SneatAuthStateService } from '@sneat/auth-core';
import { Subject, of } from 'rxjs';
import { Router } from '@angular/router';

import { MyDatatugProjectsComponent } from './my-datatug-projects.component';
import { DatatugNavService } from '../../../services/nav/datatug-nav.service';
import { DatatugUserService } from '../../../services/base/datatug-user-service';
import { NewProjectService } from '../../../project/new-project/new-project.service';
import { rememberedProjectCount, rememberProjectCount } from '../home-memory';
import { DetectiveClientService } from '../../../detective/detective-client.service';
import { provideMockErrorLogger } from '../../../testing/error-logger.spec-helper';

describe('MyProjectsComponent', () => {
  let component: MyDatatugProjectsComponent;
  let fixture: ComponentFixture<MyDatatugProjectsComponent>;
  let userState$: Subject<{ status: string; record: null }>;
  const router = {
    url: '/home',
    createUrlTree: vi.fn((commands: unknown[], options?: unknown) => ({
      commands,
      options,
    })),
    serializeUrl: vi.fn(() => '/new-project?returnUrl=%2Fhome'),
    navigateByUrl: vi.fn(),
  };
  const newProjectService = { navigateToNewProjectPage: vi.fn() };

  beforeEach(async () => {
    vi.clearAllMocks();
    userState$ = new Subject();
    await TestBed.configureTestingModule({
      imports: [MyDatatugProjectsComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        provideMockErrorLogger(),
        { provide: DatatugNavService, useValue: { goProject: vi.fn() } },
        { provide: Router, useValue: router },
        {
          provide: SneatAuthStateService,
          useValue: {
            authState: of({ status: undefined }),
            authStatus: of(undefined),
          },
        },
        {
          provide: DatatugUserService,
          useValue: {
            datatugUserState: userState$.asObservable(),
          },
        },
        {
          provide: NewProjectService,
          useValue: newProjectService,
        },
        { provide: DetectiveClientService, useValue: {} },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(MyDatatugProjectsComponent);
    component = fixture.componentInstance;
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('always shows Add and routes unsigned users through login to new project', () => {
    component.authState = { status: 'notAuthenticated' } as never;
    fixture.detectChanges();

    const addButton = fixture.nativeElement.querySelector('ion-button');
    expect(addButton).toBeTruthy();
    addButton.click();

    expect(router.createUrlTree).toHaveBeenNthCalledWith(1, ['/new-project'], {
      queryParams: { returnUrl: '/home' },
    });
    expect(router.serializeUrl).toHaveBeenCalledTimes(1);
    expect(router.createUrlTree).toHaveBeenNthCalledWith(2, ['/login'], {
      queryParams: { returnTo: '/new-project?returnUrl=%2Fhome' },
    });
    expect(router.navigateByUrl).toHaveBeenCalledTimes(1);
    expect(newProjectService.navigateToNewProjectPage).not.toHaveBeenCalled();
  });

  it('shows the empty state after an authenticated user record has loaded', async () => {
    userState$.next({ status: 'authenticated', record: null });
    expect(component.authState?.status).toBe('authenticated');
    expect(component.userRecordLoaded).toBe(true);
    expect(component.projects).toEqual([]);
    await fixture.whenStable();

    expect(fixture.nativeElement.textContent).toContain(
      'You have no personal or shared projects yet.',
    );
    expect(
      fixture.nativeElement
        .querySelector('.empty-project-visual')
        ?.getAttribute('src'),
    ).toBe('assets/home/empty-harbour-pencil.webp');
  });

  it('offers "Create your first DataTug project" only to a signed-in user with no projects', async () => {
    userState$.next({ status: 'notAuthenticated', record: null });
    await fixture.whenStable();
    expect(
      fixture.nativeElement.querySelector(
        '[data-testid="create-first-project"]',
      ),
    ).toBeNull();

    userState$.next({ status: 'authenticated', record: null });
    await fixture.whenStable();
    const cta = fixture.nativeElement.querySelector(
      '[data-testid="create-first-project"]',
    ) as HTMLElement | null;
    expect(cta?.textContent).toContain('Create your first DataTug project');
    expect(cta?.querySelector('ion-icon')?.getAttribute('name')).toBe(
      'add-circle-outline',
    );

    const addProject = vi
      .spyOn(component, 'addProject')
      .mockImplementation(() => undefined);
    cta?.click();
    expect(addProject).toHaveBeenCalledTimes(1);
  });

  it('shows the empty-project illustration only for signed-out or loaded-empty states', async () => {
    userState$.next({ status: 'authenticating', record: null });
    await fixture.whenStable();
    expect(
      fixture.nativeElement.querySelector('.empty-project-visual'),
    ).toBeNull();

    userState$.next({ status: 'notAuthenticated', record: null });
    await fixture.whenStable();
    expect(
      fixture.nativeElement.querySelector('.empty-project-visual'),
    ).toBeTruthy();

    userState$.next({ status: 'authenticated', record: undefined } as never);
    await fixture.whenStable();
    expect(
      fixture.nativeElement.querySelector('.empty-project-visual'),
    ).toBeNull();

    userState$.next({ status: 'authenticated', record: null });
    await fixture.whenStable();
    expect(
      fixture.nativeElement.querySelector('.empty-project-visual'),
    ).toBeTruthy();

    userState$.next({
      status: 'authenticated',
      record: {
        datatug: {
          stores: {
            github: {
              title: 'GitHub',
              type: 'github',
              projects: { demo: { title: 'Demo project' } },
            },
          },
        },
      },
    } as never);
    await fixture.whenStable();
    expect(
      fixture.nativeElement.querySelector('.empty-project-visual'),
    ).toBeNull();
  });

  it('lists archived projects apart, under a collapsed Archived row', async () => {
    userState$.next({
      status: 'authenticated',
      record: {
        datatug: {
          stores: {
            firestore: {
              title: 'DataTug cloud',
              type: 'firestore',
              projects: {
                live: { title: 'Live project' },
                old: { title: 'Old project', archived: true },
              },
            },
          },
        },
      },
    } as never);
    await fixture.whenStable();
    const text = () => fixture.nativeElement.textContent as string;
    expect(text()).toContain('Live project');
    expect(text()).toContain('Archived (1)');
    expect(text()).not.toContain('Old project');
    (
      fixture.nativeElement.querySelector(
        '[data-testid="archived-projects-toggle"]',
      ) as HTMLElement
    ).click();
    await fixture.whenStable();
    expect(text()).toContain('Old project');
  });

  it('lists Space projects next to personal ones, archived ones under Archived, and opens them at their Space', async () => {
    userState$.next({
      status: 'authenticated',
      record: {
        datatug: {
          stores: {
            firestore: {
              title: 'DataTug cloud',
              type: 'firestore',
              projects: {
                'space-1_proj-1': { spaceID: 'space-1', projectID: 'proj-1', title: 'My first project', role: 'owner', archived: false },
                'space-2_proj-2': { spaceID: 'space-2', projectID: 'proj-2', title: 'Old shared', role: 'viewer', archived: true },
                personal: { title: 'Personal' },
              },
            },
          },
        },
      },
    } as never);
    await fixture.whenStable();
    const text = () => fixture.nativeElement.textContent as string;
    expect(text()).toContain('My first project');
    expect(text()).toContain('Personal');
    expect(text()).toContain('Archived (1)');
    expect(text()).not.toContain('Old shared');
    const view = component as unknown as { projects?: { ref: unknown; project: { title: string } }[] };
    const first = view.projects?.find((item) => item.project.title === 'My first project');
    expect(first?.ref).toEqual({ storeId: 'firestore', projectId: 'proj-1', spaceID: 'space-1' });
    component.goProject(first as never);
    const nav = TestBed.inject(DatatugNavService) as unknown as { goProject: ReturnType<typeof vi.fn> };
    expect(nav.goProject.mock.lastCall?.[0]?.ref).toEqual({ storeId: 'firestore', projectId: 'proj-1', spaceID: 'space-1' });
  });

  it('says all projects are archived instead of offering a first project', async () => {
    userState$.next({
      status: 'authenticated',
      record: {
        datatug: {
          stores: {
            firestore: {
              title: 'DataTug cloud',
              type: 'firestore',
              projects: { old: { title: 'Old project', archived: true } },
            },
          },
        },
      },
    } as never);
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain(
      'All your projects are archived.',
    );
  });

  it('uses the existing new-project navigation for authenticated users', () => {
    component.authState = { status: 'authenticated' } as never;
    component.addProject();

    expect(newProjectService.navigateToNewProjectPage).toHaveBeenCalledTimes(1);
    expect(router.navigateByUrl).not.toHaveBeenCalled();
  });

  it('gives each demo the same visual structure and one action', () => {
    fixture.detectChanges();

    const divider = fixture.nativeElement.querySelector(
      '.demo-list ion-item-divider',
    );
    const entries = fixture.nativeElement.querySelectorAll(
      '.demo-details[data-demo-slot]',
    );
    expect(divider.getAttribute('color')).toBe('light');
    expect(entries).toHaveLength(component.demoOptions.length);

    const entry = entries[0] as HTMLElement;
    expect(entry.querySelector('.demo-copy h3')?.textContent).toContain(
      'DataTug public demo',
    );
    expect(entry.querySelector('.demo-provider')?.textContent).toContain(
      'Public · GitHub',
    );
    expect(entry.querySelector('.demo-summary')?.textContent).toContain(
      'Browse the project and three saved Chinook SQL examples.',
    );
    expect(entry.querySelectorAll('ion-button')).toHaveLength(1);
    expect(
      entry.querySelector('[data-testid="open-demo-github"]'),
    ).toBeTruthy();
    expect(entry.querySelector('ion-item[button]')).toBeNull();
    expect(entry.querySelector('.demo-visual')).toBeTruthy();
    const privateDemo = fixture.nativeElement.querySelector(
      '.private-demo-entry',
    );
    expect(privateDemo?.querySelector('h3')?.textContent).toContain(
      'Detective demo',
    );
    expect(privateDemo?.querySelector('.demo-summary')?.textContent).toContain(
      'Create a private Detective project and explore its case workflow.',
    );
    expect(privateDemo?.querySelectorAll('ion-button')).toHaveLength(1);
    expect(
      privateDemo?.querySelector('sneat-datatug-detective-demo-starter'),
    ).toBeTruthy();
    expect(privateDemo?.closest('.demo-list')).toBeTruthy();
    expect(privateDemo?.querySelector('.demo-visual')).toBeTruthy();
    expect(fixture.nativeElement.textContent).not.toContain(
      'Try Detective with real checks',
    );
  });

  it('opens the public demo from its single CTA', () => {
    fixture.detectChanges();
    const nav = TestBed.inject(DatatugNavService) as unknown as {
      goProject: ReturnType<typeof vi.fn>;
    };

    fixture.nativeElement
      .querySelector('[data-testid="open-demo-github"]')
      .click();

    expect(nav.goProject).toHaveBeenCalledTimes(1);
    expect(nav.goProject.mock.calls[0][0].brief.title).toBe(
      'DataTug public demo',
    );
  });

  // G-A1c: the demo entry opens the one shared nested project; the nav service writes its canonical path.
  it('opens the shared demo project, whose title is unchanged', () => {
    const nav = TestBed.inject(DatatugNavService) as unknown as {
      goProject: ReturnType<typeof vi.fn>;
    };
    expect(component.demoProjects).toHaveLength(2);
    const [demo] = component.demoProjects;
    expect(demo.title).toBe('DataTug public demo');

    component.goDemoProject(demo);

    expect(nav.goProject).toHaveBeenCalledTimes(1);
    expect(nav.goProject.mock.calls[0][0]).toMatchObject({
      ref: {
        storeId: 'github',
        projectId: 'datatug-demo-project@datatug@demo-project-1',
      },
      brief: { title: 'DataTug public demo', access: 'public' },
    });
  });
  it('lists My DataTug Data, which opens the datatug/my-data project', () => {
    fixture.detectChanges();
    const nav = TestBed.inject(DatatugNavService) as unknown as {
      goProject: ReturnType<typeof vi.fn>;
    };
    const entry = fixture.nativeElement.querySelector(
      '.demo-details[data-demo-slot="Account"]',
    ) as HTMLElement;
    expect(entry.querySelector('.demo-copy h3')?.textContent).toContain(
      'My DataTug Data',
    );
    expect(entry.querySelector('.demo-summary')?.textContent).toContain(
      'View your DataTug data with DataTug',
    );
    expect(entry.querySelector('.demo-visual')?.getAttribute('src')).toBe(
      'assets/home/demo-my-data-pencil.webp',
    );

    (
      entry.querySelector('[data-testid="open-demo-account"]') as HTMLElement
    ).click();

    expect(nav.goProject).toHaveBeenCalledTimes(1);
    expect(nav.goProject.mock.calls[0][0]).toMatchObject({
      ref: { storeId: 'github', projectId: 'my-data@datatug' },
      brief: { title: 'My DataTug Data', access: 'public' },
    });
  });
});

describe('MyProjectsComponent — reserves the list height for a returning user', () => {
  let userState$: Subject<{
    status: string;
    user?: { uid: string };
    record?: unknown;
  }>;

  const render = async () => {
    userState$ = new Subject();
    await TestBed.configureTestingModule({
      imports: [MyDatatugProjectsComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        provideMockErrorLogger(),
        { provide: DatatugNavService, useValue: { goProject: vi.fn() } },
        { provide: Router, useValue: { url: '/home' } },
        {
          provide: SneatAuthStateService,
          useValue: {
            authState: of({ status: undefined }),
            authStatus: of(undefined),
          },
        },
        {
          provide: DatatugUserService,
          useValue: { datatugUserState: userState$.asObservable() },
        },
        { provide: NewProjectService, useValue: {} },
        { provide: DetectiveClientService, useValue: {} },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(MyDatatugProjectsComponent);
    fixture.detectChanges();
    return fixture;
  };

  const remember = rememberProjectCount;

  const threeProjects = {
    datatug: {
      stores: {
        'github.com': {
          type: 'github',
          title: 'GitHub.com',
          projects: { a: { title: 'A' }, b: { title: 'B' }, c: { title: 'C' } },
        },
      },
    },
  };

  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('shows as many skeleton rows as the user had projects while the record loads, then the same number of real rows', async () => {
    remember('u1', 3);
    const fixture = await render();
    const el: HTMLElement = fixture.nativeElement;

    userState$.next({ status: 'authenticated', user: { uid: 'u1' } });
    fixture.detectChanges();
    expect(el.querySelectorAll('.project-list .project-skeleton')).toHaveLength(
      3,
    );
    expect(el.querySelector('sneat-datatug-loading-items')).toBeNull();

    userState$.next({
      status: 'authenticated',
      user: { uid: 'u1' },
      record: threeProjects,
    });
    fixture.detectChanges();
    expect(el.querySelectorAll('.project-skeleton')).toHaveLength(0);
    expect(el.querySelectorAll('.project-list ion-item[button]')).toHaveLength(
      3,
    );
    expect(rememberedProjectCount('u1')).toBe(3);
  });

  it('keeps the usual loading row when nothing is remembered, and remembers the count once loaded', async () => {
    const fixture = await render();
    const el: HTMLElement = fixture.nativeElement;

    userState$.next({ status: 'authenticated', user: { uid: 'u1' } });
    fixture.detectChanges();
    expect(el.querySelectorAll('.project-skeleton')).toHaveLength(0);
    expect(el.querySelector('sneat-datatug-loading-items')).not.toBeNull();

    userState$.next({
      status: 'authenticated',
      user: { uid: 'u1' },
      record: threeProjects,
    });
    fixture.detectChanges();
    expect(rememberedProjectCount('u1')).toBe(3);
  });

  it('forgets the count when the user is signed out', async () => {
    remember('u1', 3);
    const fixture = await render();
    userState$.next({ status: 'notAuthenticated' });
    fixture.detectChanges();
    expect(rememberedProjectCount()).toBe(0);
  });

  it('shows the remembered count before auth settles, but not for a different signed-in user', async () => {
    remember('u1', 3);
    const fixture = await render();
    const el: HTMLElement = fixture.nativeElement;

    userState$.next({ status: 'authenticating' });
    fixture.detectChanges();
    expect(el.querySelectorAll('.project-skeleton')).toHaveLength(3);

    userState$.next({ status: 'authenticated', user: { uid: 'someone-else' } });
    fixture.detectChanges();
    expect(el.querySelectorAll('.project-skeleton')).toHaveLength(0);
    expect(el.querySelector('sneat-datatug-loading-items')).not.toBeNull();
  });

  it('does not overwrite a remembered count when the user document read yields no projects', async () => {
    remember('u1', 3);
    const fixture = await render();
    userState$.next({
      status: 'authenticated',
      user: { uid: 'u1' },
      record: { datatug: { stores: {} } },
    });
    fixture.detectChanges();
    expect(rememberedProjectCount('u1')).toBe(3);
  });

  it('labels the skeleton for assistive technology', async () => {
    remember('u1', 2);
    const fixture = await render();
    userState$.next({ status: 'authenticated', user: { uid: 'u1' } });
    fixture.detectChanges();
    const busy = fixture.nativeElement.querySelector('[aria-busy="true"]');
    expect(busy?.textContent).toContain('Loading your projects');
  });
});
