import { Component } from '@angular/core';
import { Location } from '@angular/common';
import {
  ComponentFixture,
  DeferBlockState,
  TestBed,
} from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
  Router,
  RouterOutlet,
  provideRouter,
  withDisabledInitialNavigation,
  type ActivatedRoute,
  type Routes,
} from '@angular/router';
import { SneatAuthStateService, type ISneatAuthState } from '@sneat/auth-core';
import { BehaviorSubject } from 'rxjs';
import { addIcons } from 'ionicons';
import {
  alertCircleOutline,
  arrowBack,
  arrowBackOutline,
  arrowForwardCircleOutline,
  checkmarkCircle,
  chevronBack,
  chevronBackOutline,
  chevronForwardOutline,
  copyOutline,
  ellipse,
  ellipseOutline,
  logInOutline,
  lockClosedOutline,
  saveOutline,
  warningOutline,
} from 'ionicons/icons';
import type { IProjectRef } from '../core/project-context';
import { projectPageHref, withQuery } from '../nav/project-page-href';
import {
  WALKTHROUGH_ACTIVE_POINTER_KEY,
  WalkthroughStateStore,
} from './walkthrough-state';
import { WalkthroughPageComponent } from './walkthrough-page.component';
import { WalkthroughReadinessService } from './walkthrough-readiness.service';
import {
  WALKTHROUGH_TAB_STORE,
  WalkthroughRouteCoordinator,
} from './walkthrough-route-coordinator';
import { WalkthroughSessionHostComponent, deepestPrimaryRoute } from './walkthrough-session-host.component';
import { WalkthroughSourceReaderService } from './walkthrough-source-reader.service';
import { WALKTHROUGH_TRAINING_COPY } from './walkthrough-training-copy';
import { ProductActivityService } from '../services/product-activity.service';

const PROJECT: IProjectRef = {
  storeId: 'local-agent',
  projectId: 'demo-tour',
};
const OTHER_PROJECT: IProjectRef = {
  storeId: 'local-agent',
  projectId: 'other-tour',
};
const CLONE: IProjectRef = {
  storeId: 'local-agent',
  projectId: 'demo-tour-copy',
};
const SHADOW_STORE = 'incident-shadow-store';

// The app registers its icon set in main.ts; mirror the icons the real
// walkthrough page uses so happy-dom renders inline SVGs instead of fetching.
addIcons({
  alertCircleOutline,
  arrowBack,
  arrowBackOutline,
  arrowForwardCircleOutline,
  checkmarkCircle,
  chevronBack,
  chevronBackOutline,
  chevronForwardOutline,
  copyOutline,
  ellipse,
  ellipseOutline,
  logInOutline,
  lockClosedOutline,
  saveOutline,
  warningOutline,
});

function chapterDeclaration(): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({
      schema: 'datatug-walkthrough/1',
      id: 'tour',
      version: 1,
      title: 'Tour',
      chapters: [
        {
          id: 'find',
          formerIds: ['find-old'],
          title: 'Find the customer',
          why: 'Find them.',
          steps: [
            {
              id: 'pick',
              title: 'Pick a customer',
              why: 'Pick one.',
              target: { kind: 'query', queryId: 'q1' },
              done: { kind: 'query-run' },
            },
          ],
        },
      ],
    }),
  );
}

/**
 * Two chapters: the first has two acknowledged steps (so Guided has an
 * intermediate Next and then its real chapter exit), the second has its own
 * authored title — the title REQ:chapter-next-exit requires the exit to name.
 */
function twoChapterDeclaration(): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({
      schema: 'datatug-walkthrough/1',
      id: 'tour',
      version: 1,
      title: 'Tour',
      chapters: [
        {
          id: 'find',
          title: 'Find the customer',
          why: 'Find them.',
          steps: [
            {
              id: 'pick',
              title: 'Pick a customer',
              why: 'Pick one.',
              target: { kind: 'query', queryId: 'q1' },
              done: { kind: 'acknowledged' },
            },
            {
              id: 'inspect',
              title: 'Inspect the customer',
              why: 'Inspect one.',
              target: { kind: 'query', queryId: 'q1b' },
              done: { kind: 'acknowledged' },
            },
          ],
        },
        {
          id: 'follow',
          title: 'Follow the carrier',
          why: 'Follow it.',
          steps: [
            {
              id: 'read',
              title: 'Read the invoices',
              why: 'Read them.',
              target: { kind: 'query', queryId: 'q2' },
              done: { kind: 'query-run', minRows: 1 },
            },
          ],
        },
      ],
    }),
  );
}

/** Two ordinary steps: an explicit Got it, then an observable query run. */
function twoStepDeclaration(): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({
      schema: 'datatug-walkthrough/1',
      id: 'tour',
      version: 1,
      title: 'Tour',
      chapters: [
        {
          id: 'find',
          title: 'Find the customer',
          why: 'Find them.',
          steps: [
            {
              id: 'pick',
              title: 'Pick a customer',
              why: 'Pick one.',
              target: { kind: 'query', queryId: 'q1' },
              done: { kind: 'acknowledged' },
            },
            {
              id: 'read',
              title: 'Read the invoices',
              why: 'Read them.',
              target: { kind: 'query', queryId: 'q2' },
              done: { kind: 'query-run', minRows: 1 },
            },
          ],
        },
      ],
    }),
  );
}

@Component({
  selector: 'sneat-test-project-home',
  template: 'project home',
  standalone: true,
})
class ProjectHomeTargetComponent {}

@Component({
  selector: 'sneat-test-query-target',
  template: 'query target',
  standalone: true,
})
class QueryTargetComponent {}

@Component({
  selector: 'sneat-test-board-target',
  template: 'board target',
  standalone: true,
})
class BoardTargetComponent {}

@Component({
  selector: 'sneat-test-card-target',
  template: 'card target',
  standalone: true,
})
class CardTargetComponent {}

@Component({
  selector: 'sneat-test-check-target',
  template: 'check target',
  standalone: true,
})
class CheckTargetComponent {}

@Component({
  selector: 'sneat-test-incident-target',
  template: 'incident target',
  standalone: true,
})
class IncidentTargetComponent {}

@Component({
  selector: 'sneat-test-other-target',
  template: 'other target',
  standalone: true,
})
class OtherTargetComponent {}

@Component({
  selector: 'sneat-test-login-target',
  template: 'login',
  standalone: true,
})
class LoginTargetComponent {}

const PROJECT_ROUTES: Routes = [
  { path: '', component: ProjectHomeTargetComponent },
  {
    path: 'walkthrough/:walkthroughId',
    component: WalkthroughPageComponent,
  },
  {
    path: 'walkthrough/:walkthroughId/:chapterId',
    component: WalkthroughPageComponent,
  },
  { path: 'query/:queryId', component: QueryTargetComponent },
  { path: 'board/:boardId', component: BoardTargetComponent },
  { path: 'card/:cardId', component: CardTargetComponent },
  { path: 'checks/:checkId', component: CheckTargetComponent },
  {
    // It reuses `storeId` for the incident's own record, exactly as the real
    // Incidents routes do; the project scope must remain the outer one.
    path: 'incidents/:storeId/:incidentId',
    component: IncidentTargetComponent,
  },
];

const ROUTES: Routes = [
  {
    path: 'store/:storeId/project/:projectId',
    children: PROJECT_ROUTES,
  },
  {
    path: 'other/store/:storeId/project/:projectId/query/:queryId',
    component: OtherTargetComponent,
  },
  {
    path: 'blocked',
    canActivate: [() => false],
    component: OtherTargetComponent,
  },
  { path: 'login', component: LoginTargetComponent },
];

@Component({
  standalone: true,
  imports: [RouterOutlet, WalkthroughSessionHostComponent],
  template: `
    <router-outlet />
    <sneat-datatug-walkthrough-session-host />
  `,
})
class SessionRootComponent {}

@Component({
  standalone: true,
  imports: [RouterOutlet, WalkthroughSessionHostComponent],
  template: `
    <router-outlet />
    @defer (on idle) {
      <sneat-datatug-walkthrough-session-host />
    }
  `,
})
class DeferredHostRootComponent {}

class MemoryTabStorage {
  readonly #values = new Map<string, string>();

  public getItem(key: string): string | null {
    return this.#values.get(key) ?? null;
  }

  public setItem(key: string, value: string): void {
    this.#values.set(key, value);
  }

  public removeItem(key: string): void {
    this.#values.delete(key);
  }
}

const NOT_AUTHENTICATED: ISneatAuthState = { status: 'notAuthenticated' };

interface Receipt {
  readonly read: ReturnType<typeof vi.fn>;
  readonly readiness: ReturnType<typeof vi.fn>;
  readonly resolveCopy: ReturnType<typeof vi.fn>;
  readonly store: WalkthroughStateStore;
  readonly auth: BehaviorSubject<ISneatAuthState>;
  readonly storage: MemoryTabStorage;
}

function receipt(storage = new MemoryTabStorage()): Receipt {
  const read = vi.fn();
  const readiness = vi.fn().mockResolvedValue({ kind: 'exists' });
  const resolveCopy = vi.fn().mockResolvedValue({ kind: 'none' });
  const store = new WalkthroughStateStore(storage);
  read.mockImplementation(async (request: { project: IProjectRef }) => ({
    kind: 'read',
    declaringProject: request.project,
    path: 'walkthroughs/tour/walkthrough.json',
    bytes: chapterDeclaration(),
    commit: 'a'.repeat(40),
    host: 'raw.githubusercontent.com',
    byteLength: chapterDeclaration().byteLength,
  }));
  return {
    read,
    readiness,
    resolveCopy,
    store,
    auth: new BehaviorSubject<ISneatAuthState>(NOT_AUTHENTICATED),
    storage,
  };
}

function providersFor(
  state: Receipt,
  config: {
    readonly routes?: Routes;
    readonly disabledInitialNavigation?: boolean;
  } = {},
) {
  const routes = config.routes ?? ROUTES;
  return [
    config.disabledInitialNavigation
      ? provideRouter(routes, withDisabledInitialNavigation())
      : provideRouter(routes),
    { provide: WalkthroughSourceReaderService, useValue: { read: state.read } },
    {
      provide: WalkthroughReadinessService,
      useValue: { check: state.readiness },
    },
    {
      provide: WALKTHROUGH_TRAINING_COPY,
      useValue: {
        resolve: state.resolveCopy,
        requestCopy: vi.fn().mockResolvedValue({ kind: 'none' }),
      },
    },
    { provide: WALKTHROUGH_TAB_STORE, useValue: state.store },
    { provide: SneatAuthStateService, useValue: { authState: state.auth } },
  ];
}

/**
 * The declared project routes plus one outside-project navigation whose guard
 * stays pending until the test releases it.
 */
function routesWithPendingOutside(gate: Promise<boolean>): Routes {
  return [
    {
      path: 'store/:storeId/project/:projectId',
      children: PROJECT_ROUTES,
    },
    {
      path: 'login-pending',
      canActivate: [() => gate],
      component: LoginTargetComponent,
    },
  ];
}

/** The declared project routes behind one pending lazy-style guard. */
function routesWithPendingProject(gate: Promise<boolean>): Routes {
  return [
    {
      path: 'store/:storeId/project/:projectId',
      canActivate: [() => gate],
      children: PROJECT_ROUTES,
    },
    { path: 'login', component: LoginTargetComponent },
  ];
}

async function bootstrap(
  state: Receipt,
  config: {
    readonly routes?: Routes;
    readonly disabledInitialNavigation?: boolean;
  } = {},
): Promise<{
  fixture: ComponentFixture<SessionRootComponent>;
  router: Router;
  coordinator: WalkthroughRouteCoordinator;
}> {
  await TestBed.configureTestingModule({
    imports: [SessionRootComponent],
    providers: providersFor(state, config),
  }).compileComponents();
  const fixture = TestBed.createComponent(SessionRootComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  return {
    fixture,
    router: TestBed.inject(Router),
    coordinator: TestBed.inject(WalkthroughRouteCoordinator),
  };
}

async function go(
  fixture: ComponentFixture<SessionRootComponent>,
  router: Router,
  url: string,
): Promise<void> {
  await router.navigateByUrl(url);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
}

function pointerOf(state: Receipt) {
  const read = state.store.readActivePointer();
  return read.status === 'found' ? read.pointer : undefined;
}

function readResult(project: IProjectRef = PROJECT) {
  const bytes = chapterDeclaration();
  return {
    kind: 'read' as const,
    declaringProject: project,
    path: 'walkthroughs/tour/walkthrough.json',
    bytes,
    commit: 'a'.repeat(40),
    host: 'raw.githubusercontent.com',
    byteLength: bytes.byteLength,
  };
}

const chapterAt = (chapterId = 'find'): string =>
  projectPageHref(PROJECT, ['walkthrough', 'tour', chapterId]);
const queryAt = (queryId: string): string =>
  withQuery(projectPageHref(PROJECT, ['query', queryId]), `id=${queryId}`);
const guidedAt = withQuery(chapterAt(), 'mode=guided');

function twoStepReceipt(): Receipt {
  const state = receipt();
  const bytes = twoStepDeclaration();
  state.read.mockImplementation(async (request: { project: IProjectRef }) => ({
    kind: 'read',
    declaringProject: request.project,
    path: 'walkthroughs/tour/walkthrough.json',
    bytes,
    commit: 'a'.repeat(40),
    host: 'raw.githubusercontent.com',
    byteLength: bytes.byteLength,
  }));
  return state;
}

function twoChapterReceipt(): Receipt {
  const state = receipt();
  const bytes = twoChapterDeclaration();
  state.read.mockImplementation(async (request: { project: IProjectRef }) => ({
    kind: 'read',
    declaringProject: request.project,
    path: 'walkthroughs/tour/walkthrough.json',
    bytes,
    commit: 'a'.repeat(40),
    host: 'raw.githubusercontent.com',
    byteLength: bytes.byteLength,
  }));
  return state;
}

function shellControl(
  fixture: ComponentFixture<SessionRootComponent>,
  testId: string,
): HTMLElement {
  const element = fixture.nativeElement.querySelector(
    `[data-testid="${testId}"]`,
  ) as HTMLElement | null;
  if (element === null) throw new Error(`Missing ${testId}`);
  return element;
}

describe('WalkthroughSessionHostComponent', () => {
  beforeEach(() => {
    // Ionicons falls back to an HTTP SVG load for an unregistered name. No
    // test here is asserting the icon asset itself; answer that fallback with
    // an empty SVG instead of reaching a server.
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response('<svg xmlns="http://www.w3.org/2000/svg"></svg>', {
            status: 200,
            headers: { 'content-type': 'image/svg+xml' },
          }),
      ),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    TestBed.resetTestingModule();
  });

  it('renders once, only when its idle defer block completes', async () => {
    const state = receipt();
    await TestBed.configureTestingModule({
      imports: [DeferredHostRootComponent],
      providers: providersFor(state),
    }).compileComponents();
    const fixture = TestBed.createComponent(DeferredHostRootComponent);
    fixture.detectChanges();

    expect(
      fixture.nativeElement.querySelector(
        'sneat-datatug-walkthrough-session-host',
      ),
    ).toBeNull();
    const blocks = await fixture.getDeferBlocks();
    expect(blocks).toHaveLength(1);
    await blocks[0]?.render(DeferBlockState.Complete);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(
      fixture.nativeElement.querySelectorAll(
        'sneat-datatug-walkthrough-session-host',
      ),
    ).toHaveLength(1);
    expect(
      fixture.debugElement.queryAll(
        By.directive(WalkthroughSessionHostComponent),
      ),
    ).toHaveLength(1);
  });

  it('one root coordinator serves the page and the host; a chapter opens with one read', async () => {
    const state = receipt();
    const { fixture, router, coordinator } = await bootstrap(state);
    await go(
      fixture,
      router,
      withQuery(
        projectPageHref(PROJECT, ['walkthrough', 'tour', 'find']),
        'mode=guided',
      ),
    );
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });

    expect(state.read).toHaveBeenCalledTimes(1);
    const page = fixture.debugElement.query(
      By.directive(WalkthroughPageComponent),
    )?.componentInstance as WalkthroughPageComponent | undefined;
    expect(page?.state).toBe(coordinator);
    expect(coordinator.chapter()?.id).toBe('find');
    expect(pointerOf(state)?.chapterId).toBe('find');
  });

  it('does not construct the guide runtime on a non-project route', async () => {
    const state = receipt();
    await TestBed.configureTestingModule({
      imports: [SessionRootComponent],
      providers: providersFor(state),
    }).compileComponents();
    const fixture = TestBed.createComponent(SessionRootComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const router = TestBed.inject(Router);
    await go(fixture, router, '/login');
    fixture.detectChanges();

    const host = fixture.debugElement.query(
      By.directive(WalkthroughSessionHostComponent),
    )?.componentInstance as
      | { owner(): WalkthroughRouteCoordinator | undefined }
      | undefined;
    expect(host?.owner()).toBeUndefined();
    expect(state.read).not.toHaveBeenCalled();
  });

  it('binds the same root owner into the real host component', async () => {
    const state = receipt();
    const { fixture, router, coordinator } = await bootstrap(state);
    await go(fixture, router, chapterAt());
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });

    const hostElement = fixture.debugElement.query(
      By.directive(WalkthroughSessionHostComponent),
    );
    expect(hostElement).toBeTruthy();
    expect(
      fixture.debugElement.queryAll(
        By.directive(WalkthroughSessionHostComponent),
      ),
    ).toHaveLength(1);
    expect(hostElement.injector.get(WalkthroughRouteCoordinator)).toBe(
      coordinator,
    );
  });

  it('keeps a pre-boot pointer through idle host init while the initial lazy guard is pending', async () => {
    let release!: (allowed: boolean) => void;
    const gate = new Promise<boolean>((resolve) => {
      release = resolve;
    });
    const state = receipt();
    // Written before the app boots, exactly as a previous visit left it.
    state.store.writeActivePointer({
      declaringProject: PROJECT,
      walkthroughId: 'tour',
      chapterId: 'find',
      mode: 'explore',
      resolvedProject: PROJECT,
    });

    await TestBed.configureTestingModule({
      imports: [DeferredHostRootComponent],
      providers: providersFor(state, {
        routes: routesWithPendingProject(gate),
        disabledInitialNavigation: true,
      }),
    }).compileComponents();
    const fixture = TestBed.createComponent(DeferredHostRootComponent);
    fixture.detectChanges();
    const router = TestBed.inject(Router);
    const coordinator = TestBed.inject(WalkthroughRouteCoordinator);
    const target = projectPageHref(PROJECT, ['query', 'q1']);
    // The initial (non-blocking) navigation is still behind a lazy guard while
    // the idle defer block instantiates the host.
    const navigation = router.navigateByUrl(target);
    const blocks = await fixture.getDeferBlocks();
    await blocks[0]?.render(DeferBlockState.Complete);
    fixture.detectChanges();
    // Do not await `whenStable()`: the deliberately pending router navigation
    // is exactly what keeps the app unstable while the host initializes.
    await Promise.resolve();
    fixture.detectChanges();

    // An unactivated/empty root is not an outside-project settlement.
    expect(pointerOf(state)).toBeDefined();
    expect(state.read).not.toHaveBeenCalled();
    expect(coordinator.phase()).not.toBe('idle');

    release(true);
    await navigation;
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });

    expect(coordinator.chapter()?.id).toBe('find');
    expect(state.read).toHaveBeenCalledTimes(1);
    expect(state.read).toHaveBeenCalledWith(
      expect.objectContaining({ project: PROJECT, walkthroughId: 'tour' }),
    );
    expect(router.url).toBe(target);
  });

  it('never treats a named menu outlet as the deepest primary route', () => {
    const menu = {
      outlet: 'menu',
      children: [],
    } as unknown as ActivatedRoute;
    const primary = {
      outlet: 'primary',
      children: [menu],
    } as unknown as ActivatedRoute;
    const root = {
      outlet: 'primary',
      children: [primary],
    } as unknown as ActivatedRoute;

    expect(deepestPrimaryRoute(root)).toBe(primary);
    expect(
      deepestPrimaryRoute({
        outlet: 'primary',
        children: [menu],
      } as unknown as ActivatedRoute),
    ).toBeUndefined();
  });

  it("does not start a second admission for the coordinator's own mode query", async () => {
    const state = receipt();
    const { fixture, router, coordinator } = await bootstrap(state);
    await go(fixture, router, chapterAt());
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });
    const reads = state.read.mock.calls.length;
    const readinessCalls = state.readiness.mock.calls.length;
    const copyCalls = state.resolveCopy.mock.calls.length;

    // The Explore entry resolved to its native target; a mode switch on that
    // target is presentation only and never rewrites the target's address.
    expect(router.url).toBe(
      withQuery(projectPageHref(PROJECT, ['query', 'q1']), 'id=q1'),
    );
    coordinator.setMode('guided');
    await fixture.whenStable();
    fixture.detectChanges();

    expect(coordinator.mode()).toBe('guided');
    expect(coordinator.chapter()?.id).toBe('find');
    expect(router.url).toBe(
      withQuery(projectPageHref(PROJECT, ['query', 'q1']), 'id=q1'),
    );
    expect(state.read).toHaveBeenCalledTimes(reads);
    expect(state.readiness).toHaveBeenCalledTimes(readinessCalls);
    expect(state.resolveCopy).toHaveBeenCalledTimes(copyCalls);

    // Removing a mode named by the guide's own chapter address is still a
    // deliberate change; returning to the native target keeps the guide.
    coordinator.openChapter('find', 'guided');
    await fixture.whenStable();
    fixture.detectChanges();
    await go(fixture, router, chapterAt());
    expect(coordinator.mode()).toBe('explore');
    expect(pointerOf(state)?.mode).toBe('explore');
    expect(state.read).toHaveBeenCalledTimes(reads);
  });

  it('retains an externally chosen mode during a host-backed pending read without a second read', async () => {
    const state = receipt();
    const pending: Array<{ resolve: (value: unknown) => void }> = [];
    state.read.mockImplementation(
      () =>
        new Promise((resolve) => {
          pending.push({
            resolve: (value) => resolve(value),
          });
        }),
    );
    const { fixture, router, coordinator } = await bootstrap(state);
    await go(fixture, router, chapterAt());
    await vi.waitFor(() => expect(pending).toHaveLength(1));

    await router.navigateByUrl(withQuery(chapterAt(), 'mode=guided'));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(state.read).toHaveBeenCalledTimes(1);

    pending[0]?.resolve(readResult());
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });

    expect(coordinator.mode()).toBe('guided');
    expect(coordinator.chapter()?.id).toBe('find');
    expect(state.read).toHaveBeenCalledTimes(1);
  });

  it('keeps a host-backed former-id canonicalization to a single re-admission', async () => {
    const state = receipt();
    const { fixture, router, coordinator } = await bootstrap(state);
    await go(fixture, router, chapterAt('find-old'));
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });

    expect(coordinator.chapter()?.id).toBe('find');
    // The canonical chapter admission resolves its declared Explore entry and
    // replaces the former-id address; the self-issued target transfer does not
    // add a third declaration read.
    expect(router.url).toBe(
      withQuery(projectPageHref(PROJECT, ['query', 'q1']), 'id=q1'),
    );
    expect(state.read).toHaveBeenCalledTimes(2);
  });

  it('keeps the one-shot step cleanup inside the original host-backed admission', async () => {
    const state = receipt();
    const { fixture, router, coordinator } = await bootstrap(state);
    await go(fixture, router, withQuery(chapterAt(), 'step=pick'));
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });

    expect(coordinator.cursorStepId()).toBe('pick');
    expect(router.url).toBe(chapterAt());
    expect(state.read).toHaveBeenCalledTimes(1);
  });

  it('keeps a genuine external mode navigation lightweight and regates a source change', async () => {
    const state = receipt();
    const { fixture, router, coordinator } = await bootstrap(state);
    await go(fixture, router, chapterAt());
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });
    const reads = state.read.mock.calls.length;

    // A real visitor Back/Forward to the same address with only `?mode=`.
    await router.navigateByUrl(withQuery(chapterAt(), 'mode=guided'));
    fixture.detectChanges();
    await fixture.whenStable();
    expect(coordinator.mode()).toBe('guided');
    expect(state.read).toHaveBeenCalledTimes(reads);

    // A source/transport qualifier is part of the full project identity.
    const qualified = withQuery(
      chapterAt(),
      'projectApi=local&branch=main',
    );
    await router.navigateByUrl(qualified);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.resolvedProject()).toEqual({
        ...PROJECT,
        projectApi: 'local',
        branch: 'main',
      });
    });
    expect(state.read).toHaveBeenCalledTimes(reads + 1);
    expect(state.read).toHaveBeenLastCalledWith(
      expect.objectContaining({
        project: { ...PROJECT, projectApi: 'local', branch: 'main' },
      }),
    );
    expect(router.url).toBe(qualified);
  });

  it('deactivates a pointer whose chapter left the declaration without rewriting the native target', async () => {
    const state = receipt();
    state.store.writeActivePointer({
      declaringProject: PROJECT,
      walkthroughId: 'tour',
      chapterId: 'gone',
      mode: 'explore',
      resolvedProject: PROJECT,
    });
    const { fixture, router, coordinator } = await bootstrap(state);
    const target = projectPageHref(PROJECT, ['query', 'q1']);
    await go(fixture, router, target);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('idle');
    });

    expect(state.read).toHaveBeenCalledTimes(1);
    expect(coordinator.failure()).toBeUndefined();
    expect(coordinator.chapter()).toBeUndefined();
    expect(pointerOf(state)).toBeUndefined();
    expect(router.url).toBe(target);

    // Several real project navigations must neither re-read nor pin an error.
    for (const path of [
      ['board', 'b1'],
      ['card', 'c1'],
      ['checks', 'k1'],
      ['query', 'q1'],
    ]) {
      const next = projectPageHref(PROJECT, path);
      await go(fixture, router, next);
      expect(router.url).toBe(next);
      expect(coordinator.phase()).toBe('idle');
      expect(coordinator.failure()).toBeUndefined();
      expect(coordinator.chapter()).toBeUndefined();
      expect(state.read).toHaveBeenCalledTimes(1);
    }
  });

  it('still reports a genuine walkthrough URL whose chapter is missing', async () => {
    const state = receipt();
    const { fixture, router, coordinator } = await bootstrap(state);
    const target = chapterAt('gone');
    await go(fixture, router, target);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('error');
    });

    expect(coordinator.failure()).toMatchObject({
      kind: 'chapter-not-found',
    });
    expect(router.url).toBe(target);
  });

  it('keeps an existing durable-storage warning when Exit clears the pointer', async () => {
    const storage = new MemoryTabStorage();
    storage.setItem = () => {
      throw new Error('storage denied');
    };
    const state = receipt(storage);
    const { fixture, router, coordinator } = await bootstrap(state);
    await go(fixture, router, chapterAt());
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });
    expect(coordinator.storageWarning()).toBeDefined();
    const warning = coordinator.storageWarning();

    coordinator.clearActivePointer();
    expect(coordinator.storageWarning()).toBe(warning);
  });

  it('fences the private surface when a real outside navigation starts and restores it on cancel', async () => {
    let release!: (allowed: boolean) => void;
    const gate = new Promise<boolean>((resolve) => {
      release = resolve;
    });
    const state = receipt();
    const { fixture, router, coordinator } = await bootstrap(state, {
      routes: routesWithPendingOutside(gate),
    });
    await go(fixture, router, chapterAt());
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });
    expect(pointerOf(state)).toBeDefined();

    const navigation = router.navigateByUrl('/login-pending');
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('idle');
    });

    // Fenced before the outside target activates, but the pointer survives so
    // a cancelled navigation can re-admit the actually visible chapter.
    expect(coordinator.chapter()).toBeUndefined();
    expect(coordinator.declaration()).toBeUndefined();
    expect(coordinator.resolvedProject()).toBeUndefined();
    expect(pointerOf(state)).toBeDefined();
    expect(router.url).toBe(
      withQuery(projectPageHref(PROJECT, ['query', 'q1']), 'id=q1'),
    );

    release(false);
    await navigation;
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });
    expect(coordinator.chapter()?.id).toBe('find');
    expect(router.url).toBe(
      withQuery(projectPageHref(PROJECT, ['query', 'q1']), 'id=q1'),
    );
  });

  it('keeps the admitted chapter and declaring origin across same-project native targets', async () => {
    const state = receipt();
    const { fixture, router, coordinator } = await bootstrap(state);
    await go(
      fixture,
      router,
      projectPageHref(PROJECT, ['walkthrough', 'tour', 'find']),
    );
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });
    const calls = state.read.mock.calls.length;

    for (const page of ['query/q1', 'board/b1', 'card/c1', 'checks/k1']) {
      await go(fixture, router, projectPageHref(PROJECT, page.split('/')));
      await vi.waitFor(() => {
        fixture.detectChanges();
        expect(coordinator.phase()).toBe('ready');
      });
      expect(coordinator.chapter()?.id).toBe('find');
      expect(coordinator.declaringProject()).toEqual(PROJECT);
      expect(coordinator.resolvedProject()).toEqual(PROJECT);
      expect(pointerOf(state)).toEqual({
        declaringProject: PROJECT,
        walkthroughId: 'tour',
        chapterId: 'find',
        mode: 'explore',
        resolvedProject: PROJECT,
      });
      expect(fixture.nativeElement.textContent).not.toContain(
        'Project not found',
      );
    }
    // Each native entry re-admitted the same chapter under the actual visible
    // project; the pointer was never lost.
    expect(state.read.mock.calls.length).toBeGreaterThan(calls);

    // Returning to the walkthrough route re-binds that actual route, so an
    // explicit presentation switch owns its own URL again.
    await go(
      fixture,
      router,
      projectPageHref(PROJECT, ['walkthrough', 'tour', 'find']),
    );
    coordinator.setMode('guided');
    await vi.waitFor(() => {
      expect(router.url).toContain('mode=guided');
    });
  });

  it('keeps the pointer-restored Guided mode when a no-mode chapter address settles again', async () => {
    const state = receipt();
    // The previous visit left Guided in the tab pointer; this chapter address is
    // a bookmark/history entry that names no mode of its own.
    state.store.writeActivePointer({
      declaringProject: PROJECT,
      walkthroughId: 'tour',
      chapterId: 'find',
      mode: 'guided',
      resolvedProject: PROJECT,
    });
    const { fixture, router, coordinator } = await bootstrap(state);
    await go(fixture, router, chapterAt());
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });
    expect(coordinator.mode()).toBe('guided');

    // The admitted chapter lifetime transfers to a real native target of the
    // same project, which resumes the pointer and the Guided presentation...
    await go(fixture, router, projectPageHref(PROJECT, ['query', 'q1']));
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });
    expect(coordinator.mode()).toBe('guided');
    const reads = state.read.mock.calls.length;

    // ...and returning to the same no-mode chapter address re-enters the page
    // and settles the host again. That settlement presents no mode, so it is
    // presentation-only: the restored Guided mode and the pointer it came from
    // must stand, with no declaration read.
    await go(fixture, router, chapterAt());
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });
    expect(coordinator.mode()).toBe('guided');
    expect(pointerOf(state)?.mode).toBe('guided');
    expect(state.read).toHaveBeenCalledTimes(reads);
  });

  it('normalizes a former chapter id in retained state without rewriting the native target URL', async () => {
    const declared = chapterDeclaration();
    const state = receipt();
    state.read.mockResolvedValue({
      kind: 'read',
      declaringProject: PROJECT,
      path: 'walkthroughs/tour/walkthrough.json',
      bytes: declared,
      commit: 'a'.repeat(40),
      host: 'raw.githubusercontent.com',
      byteLength: declared.byteLength,
    });
    const { fixture, router, coordinator } = await bootstrap(state);
    state.store.writeActivePointer({
      declaringProject: PROJECT,
      walkthroughId: 'tour',
      // The declaration's `find` chapter keeps an old id that still resolves.
      chapterId: 'find-old',
      mode: 'explore',
      resolvedProject: PROJECT,
    });

    const target = projectPageHref(PROJECT, ['query', 'q1']);
    await go(fixture, router, target);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });

    expect(router.url).toBe(target);
    expect(coordinator.chapter()?.id).toBe('find');
    expect(pointerOf(state)?.chapterId).toBe('find');
  });

  it('switches presentation on a native target without rewriting that target', async () => {
    const state = receipt();
    const { fixture, router, coordinator } = await bootstrap(state);
    state.store.writeActivePointer({
      declaringProject: PROJECT,
      walkthroughId: 'tour',
      chapterId: 'find',
      mode: 'explore',
      resolvedProject: PROJECT,
    });
    const target = projectPageHref(PROJECT, ['query', 'q1']);
    await go(fixture, router, target);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });

    coordinator.setMode('guided');
    await fixture.whenStable();
    fixture.detectChanges();

    expect(router.url).toBe(target);
    expect(coordinator.mode()).toBe('guided');
    expect(pointerOf(state)?.mode).toBe('guided');
  });

  it('keeps the outer project scope when a target child route reuses storeId', async () => {
    const state = receipt();
    const { fixture, router, coordinator } = await bootstrap(state);
    await go(
      fixture,
      router,
      projectPageHref(PROJECT, ['walkthrough', 'tour', 'find']),
    );
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });

    await go(
      fixture,
      router,
      projectPageHref(PROJECT, ['incidents', SHADOW_STORE, 'inc-1']),
    );
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });

    expect(coordinator.chapter()?.id).toBe('find');
    expect(coordinator.resolvedProject()).toEqual(PROJECT);
    expect(coordinator.resolvedProject()?.storeId).not.toBe(SHADOW_STORE);
    expect(state.read).toHaveBeenLastCalledWith(
      expect.objectContaining({ project: PROJECT }),
    );
  });

  it('does not resume a pointer whose five-field project differs only by optional absence', async () => {
    const state = receipt();
    const { fixture, router, coordinator } = await bootstrap(state);
    state.store.writeActivePointer({
      declaringProject: PROJECT,
      walkthroughId: 'tour',
      chapterId: 'find',
      mode: 'explore',
      // Same store/project, but an explicit branch the visible route lacks.
      resolvedProject: { ...PROJECT, branch: 'main' },
    });

    await go(fixture, router, projectPageHref(PROJECT, ['query', 'q1']));
    await fixture.whenStable();

    expect(state.read).not.toHaveBeenCalled();
    expect(coordinator.phase()).toBe('idle');
    expect(coordinator.chapter()).toBeUndefined();
    expect(pointerOf(state)).toBeUndefined();
  });

  it('re-reads the declaring source before exposing the chapter on a cold generic refresh', async () => {
    const storage = new MemoryTabStorage();
    const state = receipt(storage);
    state.read.mockImplementation(
      (request: { project: IProjectRef; signal?: AbortSignal }) =>
        new Promise((resolve) =>
          pending.push({
            project: request.project,
            resolve: (value) => resolve(value),
          }),
        ),
    );

    const pending: Array<{
      resolve: (value: unknown) => void;
      project: IProjectRef;
    }> = [];
    const { fixture, router, coordinator } = await bootstrap(state);
    state.store.writeActivePointer({
      declaringProject: PROJECT,
      walkthroughId: 'tour',
      chapterId: 'find',
      mode: 'explore',
      resolvedProject: PROJECT,
    });
    await go(fixture, router, projectPageHref(PROJECT, ['query', 'q1']));
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(pending).toHaveLength(1);
    });

    expect(pending[0]?.project).toEqual(PROJECT);
    expect(coordinator.phase()).toBe('loading');
    expect(coordinator.chapter()).toBeUndefined();
    expect(coordinator.declaration()).toBeUndefined();
    expect(coordinator.access()).toBeUndefined();

    pending[0]?.resolve({
      kind: 'read',
      declaringProject: PROJECT,
      path: 'walkthroughs/tour/walkthrough.json',
      bytes: chapterDeclaration(),
      commit: 'a'.repeat(40),
      host: 'raw.githubusercontent.com',
      byteLength: chapterDeclaration().byteLength,
    });
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });
    expect(coordinator.chapter()?.id).toBe('find');
    expect(pointerOf(state)?.chapterId).toBe('find');
    expect(router.url).toBe(projectPageHref(PROJECT, ['query', 'q1']));
  });

  it('resumes a clone pointer from the declaring origin and never reads the clone declaration', async () => {
    const storage = new MemoryTabStorage();
    const state = receipt(storage);
    const { fixture, router, coordinator } = await bootstrap(state);
    state.store.writeActivePointer({
      declaringProject: PROJECT,
      walkthroughId: 'tour',
      chapterId: 'find',
      mode: 'explore',
      resolvedProject: CLONE,
    });
    await go(fixture, router, projectPageHref(CLONE, ['query', 'q1']));
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });

    expect(state.read).toHaveBeenCalledTimes(1);
    expect(state.read).toHaveBeenCalledWith(
      expect.objectContaining({ project: PROJECT, walkthroughId: 'tour' }),
    );
    expect(state.read).not.toHaveBeenCalledWith(
      expect.objectContaining({ project: CLONE }),
    );
    expect(coordinator.declaringProject()).toEqual(PROJECT);
    expect(coordinator.resolvedProject()).toEqual(CLONE);
    expect(coordinator.chapter()?.id).toBe('find');
    expect(pointerOf(state)?.declaringProject).toEqual(PROJECT);
  });

  it('reports the declaring-origin refusal without reading the visible clone', async () => {
    const storage = new MemoryTabStorage();
    const state = receipt(storage);
    state.read.mockResolvedValue({
      kind: 'unavailable',
      reason: 'unsupported-project-store',
      message: 'No source.',
    });
    const { fixture, router, coordinator } = await bootstrap(state);
    state.store.writeActivePointer({
      declaringProject: PROJECT,
      walkthroughId: 'tour',
      chapterId: 'find',
      mode: 'explore',
      resolvedProject: CLONE,
    });
    await go(fixture, router, projectPageHref(CLONE, ['query', 'q1']));
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('error');
    });

    expect(state.read).toHaveBeenCalledTimes(1);
    expect(state.read).toHaveBeenCalledWith(
      expect.objectContaining({ project: PROJECT }),
    );
    expect(state.read).not.toHaveBeenCalledWith(
      expect.objectContaining({ project: CLONE }),
    );
    expect(coordinator.chapter()).toBeUndefined();
  });

  it('does not read or expose anything for a missing or invalid pointer', async () => {
    const state = receipt();
    const { fixture, router, coordinator } = await bootstrap(state);
    await go(fixture, router, projectPageHref(PROJECT, ['query', 'q1']));
    await fixture.whenStable();
    expect(state.read).not.toHaveBeenCalled();
    expect(coordinator.phase()).toBe('idle');
    expect(coordinator.chapter()).toBeUndefined();

    state.storage.setItem(WALKTHROUGH_ACTIVE_POINTER_KEY, '{}');
    TestBed.resetTestingModule();
    const invalid = receipt(state.storage);
    const second = await bootstrap(invalid);
    invalid.storage.setItem(WALKTHROUGH_ACTIVE_POINTER_KEY, '{}');
    await go(
      second.fixture,
      second.router,
      projectPageHref(PROJECT, ['query', 'q1']),
    );
    await second.fixture.whenStable();
    expect(invalid.read).not.toHaveBeenCalled();
    expect(second.coordinator.phase()).toBe('idle');
    expect(second.coordinator.chapter()).toBeUndefined();
    expect(second.coordinator.storageWarning()).toBeDefined();
  });

  it('clears the pointer and presentation when the visitor leaves the resolved project', async () => {
    const state = receipt();
    const { fixture, router, coordinator } = await bootstrap(state);
    await go(
      fixture,
      router,
      projectPageHref(PROJECT, ['walkthrough', 'tour', 'find']),
    );
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });
    expect(pointerOf(state)).toBeDefined();

    await go(fixture, router, projectPageHref(OTHER_PROJECT, ['query', 'q1']));
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('idle');
    });
    expect(coordinator.chapter()).toBeUndefined();
    expect(coordinator.declaration()).toBeUndefined();
    expect(pointerOf(state)).toBeUndefined();
  });

  it('clears on an invalid full project/qualifier address', async () => {
    const state = receipt();
    const { fixture, router, coordinator } = await bootstrap(state);
    await go(
      fixture,
      router,
      projectPageHref(PROJECT, ['walkthrough', 'tour', 'find']),
    );
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });

    // `projectApi` without its mandatory branch is not a full project ref.
    await go(
      fixture,
      router,
      withQuery(projectPageHref(PROJECT, ['query', 'q1']), 'projectApi=cloud'),
    );
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('idle');
    });
    expect(coordinator.chapter()).toBeUndefined();
    expect(pointerOf(state)).toBeUndefined();
  });

  it('restores the actually visible chapter when an outside navigation is cancelled', async () => {
    const state = receipt();
    const { fixture, router, coordinator } = await bootstrap(state);
    state.store.writeActivePointer({
      declaringProject: PROJECT,
      walkthroughId: 'tour',
      chapterId: 'find',
      mode: 'explore',
      resolvedProject: PROJECT,
    });
    await go(fixture, router, projectPageHref(PROJECT, ['query', 'q1']));
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });

    await router.navigateByUrl('/blocked');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(router.url).toBe(projectPageHref(PROJECT, ['query', 'q1']));
    expect(coordinator.chapter()?.id).toBe('find');
    expect(pointerOf(state)).toBeDefined();
  });

  it('Explore cold chapter link opens the declared entry target once and Back leaves', async () => {
    const state = receipt();
    const { fixture, router, coordinator } = await bootstrap(state);
    await go(fixture, router, projectPageHref(PROJECT));
    await go(fixture, router, chapterAt());

    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
      expect(router.url).toBe(queryAt('q1'));
    });
    expect(state.read).toHaveBeenCalledTimes(1);
    expect(
      shellControl(fixture, 'walkthrough-shell-position').textContent,
    ).toContain('Find the customer');
    expect(
      shellControl(fixture, 'walkthrough-shell').getAttribute('data-mode'),
    ).toBe('explore');

    TestBed.inject(Location).back();
    await vi.waitFor(() =>
      expect(TestBed.inject(Location).path()).toBe(projectPageHref(PROJECT)),
    );
  });

  it('Guided shell controls act on the admitted cursor and open only on Show me', async () => {
    const state = twoStepReceipt();
    const { fixture, router, coordinator } = await bootstrap(state);
    await go(fixture, router, guidedAt);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });

    expect(coordinator.cursorStepId()).toBe('pick');
    expect(router.url).toBe(guidedAt);

    // Got it is the explicit acknowledged condition of the displayed step.
    shellControl(fixture, 'walkthrough-shell-acknowledge').click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(
      coordinator.steps().find((row) => row.step.id === 'pick')?.status,
    ).toBe('complete');
    expect(coordinator.cursorStepId()).toBe('pick');
    expect(router.url).toBe(guidedAt);

    // Next moves the cursor only: no completion and no navigation.
    shellControl(fixture, 'walkthrough-shell-next').click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(coordinator.cursorStepId()).toBe('read');
    expect(router.url).toBe(guidedAt);

    // Show me opens the admitted step target through the native route.
    shellControl(fixture, 'walkthrough-shell-show-target').click();
    await vi.waitFor(() => expect(router.url).toBe(queryAt('q2')));

    // Previous moves back and opens that step's target without undoing work.
    shellControl(fixture, 'walkthrough-shell-previous').click();
    await vi.waitFor(() => expect(router.url).toBe(queryAt('q1')));
    expect(coordinator.cursorStepId()).toBe('pick');
    expect(
      coordinator.steps().find((row) => row.step.id === 'pick')?.status,
    ).toBe('complete');
  });

  it('Skip records a skip then advances; Restart clears progress to the first step', async () => {
    const state = twoStepReceipt();
    const { fixture, router, coordinator } = await bootstrap(state);
    await go(fixture, router, guidedAt);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });

    shellControl(fixture, 'walkthrough-shell-skip').click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(coordinator.cursorStepId()).toBe('read');
    expect(
      coordinator.steps().find((row) => row.step.id === 'pick')?.status,
    ).toBe('skipped');
    expect(router.url).toBe(guidedAt);

    shellControl(fixture, 'walkthrough-shell-restart').click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
      expect(coordinator.cursorStepId()).toBe('pick');
      expect(
        coordinator.steps().every((row) => row.status === 'pending'),
      ).toBe(true);
    });
    expect(router.url).toBe(guidedAt);
    expect(pointerOf(state)?.chapterId).toBe('find');
  });

  it('Explore checklist opens that step target without completing it', async () => {
    const state = twoStepReceipt();
    const { fixture, router, coordinator } = await bootstrap(state);
    await go(fixture, router, chapterAt());
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(router.url).toBe(queryAt('q1'));
      expect(coordinator.phase()).toBe('ready');
    });

    shellControl(fixture, 'walkthrough-shell-checklist-toggle').click();
    fixture.detectChanges();
    const row = fixture.nativeElement.querySelector(
      '[data-testid="walkthrough-shell-checklist"] [data-step-id="read"]',
    ) as HTMLElement | null;
    expect(row).not.toBeNull();
    row?.click();
    await vi.waitFor(() => expect(router.url).toBe(queryAt('q2')));
    expect(coordinator.cursorStepId()).toBe('read');
    expect(
      coordinator.steps().find((candidate) => candidate.step.id === 'read')
        ?.status,
    ).toBe('pending');
  });

  it('Explore Next uses the declaration finish exit, not the checklist', async () => {
    const state = twoStepReceipt();
    const { fixture, router, coordinator } = await bootstrap(state);
    await go(fixture, router, chapterAt());
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(router.url).toBe(queryAt('q1'));
      expect(coordinator.phase()).toBe('ready');
    });

    // No checklist item is complete, and the exit is still available.
    expect(
      coordinator.steps().every((row) => row.status === 'pending'),
    ).toBe(true);
    // The last chapter's exit is the declaration's finish exit, and says so.
    const exit = shellControl(fixture, 'walkthrough-shell-next');
    expect(exit.textContent?.replace(/\s+/g, ' ').trim()).toBe('Finish');
    exit.click();
    await vi.waitFor(() => {
      expect(router.url).toBe(
        projectPageHref(PROJECT, ['walkthrough', 'tour']),
      );
    });
    fixture.detectChanges();
    expect(
      fixture.nativeElement.querySelector(
        '[data-testid="walkthrough-shell"]',
      ),
    ).toBeNull();
  });

  it('names the next chapter in Explore and opens that real chapter', async () => {
    const state = twoChapterReceipt();
    const { fixture, router, coordinator } = await bootstrap(state);
    await go(fixture, router, chapterAt());
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(router.url).toBe(queryAt('q1'));
      expect(coordinator.phase()).toBe('ready');
    });

    // Explore always shows the chapter exit, never gated on the checklist.
    const exit = shellControl(fixture, 'walkthrough-shell-next');
    expect(exit.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'Next: Follow the carrier',
    );

    exit.click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.chapterId()).toBe('follow');
      // The labelled exit performs the declared navigation: the following
      // chapter opens and its own entry target is the address it resolves to.
      expect(router.url).toBe(queryAt('q2'));
    });
  });

  it('labels only the Guided chapter exit, keeping a step Next plain', async () => {
    const state = twoChapterReceipt();
    const { fixture, router, coordinator } = await bootstrap(state);
    await go(fixture, router, guidedAt);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });

    // Step 1 of 2 completes explicitly; its Next still advances a step only.
    shellControl(fixture, 'walkthrough-shell-acknowledge').click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.steps()[0]?.status).toBe('complete');
    });
    const intermediate = shellControl(fixture, 'walkthrough-shell-next');
    expect(intermediate.textContent?.replace(/\s+/g, ' ').trim()).toBe('Next');

    intermediate.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(coordinator.cursorStepId()).toBe('inspect');
    expect(router.url).toBe(guidedAt);

    // The last step completes; its Next is the chapter exit and names it.
    shellControl(fixture, 'walkthrough-shell-acknowledge').click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.steps()[1]?.status).toBe('complete');
    });
    const exit = shellControl(fixture, 'walkthrough-shell-next');
    expect(exit.textContent?.replace(/\s+/g, ' ').trim()).toBe(
      'Next: Follow the carrier',
    );
    // A completed chapter still never auto-advances: the visitor presses Next.
    expect(router.url).toBe(guidedAt);

    exit.click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.chapterId()).toBe('follow');
      expect(router.url).toBe(
        withQuery(
          projectPageHref(PROJECT, ['walkthrough', 'tour', 'follow']),
          'mode=guided',
        ),
      );
    });
  });

  it('a completion from activity announces without advancing the cursor', async () => {
    const state = twoStepReceipt();
    const { fixture, router, coordinator } = await bootstrap(state);
    await go(fixture, router, guidedAt);
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });

    // Skip the read-and-acknowledge first step so the observable query step
    // is current, then publish its ordinary completion signal.
    shellControl(fixture, 'walkthrough-shell-skip').click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(coordinator.cursorStepId()).toBe('read');

    TestBed.inject(ProductActivityService).publish({
      signal: 'query.completed',
      project: { storeId: PROJECT.storeId, projectId: PROJECT.projectId },
      queryId: 'q2',
      ok: true,
      rowCount: 1,
    });
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(
        coordinator.steps().find((row) => row.step.id === 'read')?.status,
      ).toBe('complete');
    });
    expect(coordinator.cursorStepId()).toBe('read');
    expect(router.url).toBe(guidedAt);
    expect(
      shellControl(fixture, 'walkthrough-shell-announcement').textContent,
    ).toContain('Read the invoices');
    // The completed last step's Next is this chapter's finish exit.
    const exit = shellControl(fixture, 'walkthrough-shell-next');
    expect(exit.textContent?.replace(/\s+/g, ' ').trim()).toBe('Finish');
  });

  it('Copy link uses the declaring chapter address and Exit keeps a native target', async () => {
    const state = receipt();
    state.store.writeActivePointer({
      declaringProject: PROJECT,
      walkthroughId: 'tour',
      chapterId: 'find',
      mode: 'explore',
      resolvedProject: CLONE,
    });
    const { fixture, router, coordinator } = await bootstrap(state);
    await go(fixture, router, projectPageHref(CLONE, ['query', 'q1']));
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });
    expect(coordinator.resolvedProject()).toEqual(CLONE);

    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    shellControl(fixture, 'walkthrough-shell-copy-link').click();
    await vi.waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });

    // A complete URL on this app's actual origin, so a paste outside the app
    // still opens the chapter.
    const copied = String(writeText.mock.calls[0]?.[0]);
    const origin = globalThis.location.origin;
    expect(copied).toBe(new URL(chapterAt(), origin).href);
    expect(new URL(copied).origin).toBe(origin);
    // The DECLARING chapter address only: no mode, no resolved clone, no
    // captured step or other query content.
    expect(new URL(copied).pathname).toBe(chapterAt());
    expect(new URL(copied).search).toBe('');
    expect(copied).not.toContain('mode=');
    expect(copied).not.toContain('step=');
    expect(copied).not.toContain(CLONE.projectId);

    shellControl(fixture, 'walkthrough-shell-exit').click();
    fixture.detectChanges();
    expect(pointerOf(state)).toBeUndefined();
    expect(coordinator.chapter()).toBeUndefined();
    expect(router.url).toBe(projectPageHref(CLONE, ['query', 'q1']));
  });

  it('keeps the copy warning when the clipboard rejects the full link', async () => {
    const state = receipt();
    const { fixture, router, coordinator } = await bootstrap(state);
    await go(fixture, router, chapterAt());
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });

    const writeText = vi.fn().mockRejectedValue(new Error('denied'));
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    shellControl(fixture, 'walkthrough-shell-copy-link').click();
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(
        shellControl(fixture, 'walkthrough-shell-notice').textContent,
      ).toContain('This browser did not allow copying the chapter link.');
    });
    expect(writeText).toHaveBeenCalledWith(
      new URL(chapterAt(), globalThis.location.origin).href,
    );
  });

  it('removes its router subscription with the host', async () => {
    const state = receipt();
    const { fixture, router, coordinator } = await bootstrap(state);
    await go(
      fixture,
      router,
      projectPageHref(PROJECT, ['walkthrough', 'tour', 'find']),
    );
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(coordinator.phase()).toBe('ready');
    });
    const calls = state.read.mock.calls.length;

    fixture.destroy();
    await router.navigateByUrl(projectPageHref(PROJECT, ['query', 'q1']));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(state.read).toHaveBeenCalledTimes(calls);
  });
});
