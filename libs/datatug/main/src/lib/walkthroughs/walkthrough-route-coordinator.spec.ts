import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Router, provideRouter, type Routes } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { SneatAuthStateService, type ISneatAuthState } from '@sneat/auth-core';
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
import { BehaviorSubject } from 'rxjs';
import type { IProjectRef } from '../core/project-context';
import { projectPageHref, withQuery } from '../nav/project-page-href';
import { githubProjectMatcher } from '../routes/github-project-routes';
import { GithubProjectBinaryReaderService } from '../services/repo/github/github-project-binary-reader.service';
import { GithubProjectReaderService } from '../services/repo/github/github-project-reader.service';
import { parseWalkthroughDeclaration } from './walkthrough-declaration';
import { WalkthroughPageComponent } from './walkthrough-page.component';
import { WalkthroughReadinessService } from './walkthrough-readiness.service';
import { WALKTHROUGH_TAB_STORE } from './walkthrough-route-coordinator';
import { WalkthroughSourceReaderService } from './walkthrough-source-reader.service';
import { WalkthroughStateStore } from './walkthrough-state';
import {
  WALKTHROUGH_TRAINING_COPY,
  type WalkthroughTrainingCopyAvailability,
} from './walkthrough-training-copy';
import {
  GITHUB_AUTHORITY_CHANGED_EVENT,
  GITHUB_SIGNED_OUT_EVENT,
} from '../services/repo/github/github-user-token';

// The app registers its icon set in main.ts. Mirror the icons this real
// template uses so happy-dom renders embedded SVGs instead of fetching them.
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

@Component({ template: '', standalone: true })
class LoginHarnessComponent {}

const COMMIT = 'a'.repeat(40);
const DECLARING: IProjectRef = {
  storeId: 'github.com',
  projectId: 'demo@datatug',
};
const COPY: IProjectRef = {
  storeId: 'github.com',
  projectId: 'demo-copy@datatug',
};

interface DeclarationOptions {
  readonly title?: string;
  readonly chapters?: readonly unknown[];
}

function defaultChapters(): unknown[] {
  return [
    {
      id: 'find',
      formerIds: ['find-old'],
      title: 'Find the customer',
      why: 'Find the customer first.',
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
    {
      id: 'follow',
      title: 'Follow the customer',
      why: 'Follow the orders.',
      requires: 'signed-in',
      requiresReason: 'Sign in to follow this customer.',
      continuesFrom: 'find',
      readiness: { kind: 'asset-exists', asset: 'board', id: 'b1' },
      steps: [
        {
          id: 'open',
          title: 'Open the board',
          why: 'Open it.',
          needs: 'readiness',
          target: { kind: 'board', boardId: 'b1' },
          done: { kind: 'route-reached' },
        },
      ],
    },
    {
      id: 'gated',
      title: 'Train on a copy',
      why: 'Practice in your own copy.',
      requires: 'training-copy',
      requiresReason: 'Copy the project to practice.',
      steps: [
        {
          id: 'copy-step',
          title: 'Copy step',
          why: 'Do it in the copy.',
          target: { kind: 'query', queryId: 'q1' },
          done: { kind: 'query-run' },
        },
      ],
    },
    {
      id: 'next',
      title: 'Next chapter',
      why: 'Continue.',
      steps: [
        {
          id: 'next-step',
          title: 'Next step',
          why: 'Keep going.',
          target: { kind: 'query', queryId: 'q1' },
          done: { kind: 'query-run' },
        },
      ],
    },
  ];
}

function declarationBytes(options: DeclarationOptions = {}): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({
      schema: 'datatug-walkthrough/1',
      id: 'tour',
      version: 1,
      title: options.title ?? 'Tour title',
      summary: 'Tour summary',
      chapters: options.chapters ?? defaultChapters(),
      finish: { index: true },
    }),
  );
}

function readResult(
  bytes: Uint8Array = declarationBytes(),
  declaringProject: IProjectRef = DECLARING,
): unknown {
  return {
    kind: 'read',
    declaringProject,
    path: 'walkthroughs/tour/walkthrough.json',
    bytes,
    commit: COMMIT,
    host: 'raw.githubusercontent.com',
    byteLength: bytes.byteLength,
  };
}

function step(id: string, modes?: readonly string[]): Record<string, unknown> {
  return {
    id,
    title: id,
    why: `${id} why`,
    ...(modes === undefined ? {} : { modes }),
    target: { kind: 'query', queryId: 'q1' },
    done: { kind: 'query-run' },
  };
}

function twoStepChapters(reverse = false): unknown[] {
  const alpha = {
    id: 'alpha',
    formerIds: ['alpha-old'],
    title: 'Alpha',
    why: 'Alpha why.',
    steps: [step('a1'), step('a2')],
  };
  const beta = {
    id: 'beta',
    title: 'Beta',
    why: 'Beta why.',
    steps: [step('b1'), step('b2')],
  };
  const exploreOnly = {
    id: 'explore-only',
    title: 'Explore only',
    why: 'No guided steps.',
    steps: [step('e1', ['explore'])],
  };
  return reverse ? [exploreOnly, alpha, beta] : [alpha, beta, exploreOnly];
}

function securedChapters(): unknown[] {
  return [
    {
      id: 'intro',
      title: 'Intro',
      why: 'Intro why.',
      steps: [step('i1')],
    },
    {
      id: 'secured',
      title: 'Secured',
      why: 'Secured why.',
      requires: 'signed-in',
      requiresReason: 'Sign in first.',
      steps: [step('s1'), step('s2')],
    },
  ];
}

function prerequisiteChapters(continuesFrom = 'intro'): unknown[] {
  return [
    {
      id: 'intro',
      title: 'Intro chapter',
      why: 'Intro why.',
      steps: [step('i1')],
    },
    {
      id: 'mid',
      title: 'Middle chapter',
      why: 'Middle why.',
      steps: [step('m1')],
    },
    {
      id: 'follow',
      title: 'Follow chapter',
      why: 'Follow why.',
      continuesFrom,
      readiness: { kind: 'asset-exists', asset: 'board', id: 'b1' },
      steps: [{ ...step('open'), needs: 'readiness' }],
    },
  ];
}

/** A chapter whose readiness can be deferred and whose steps differ by mode. */
function readinessModeChapters(): unknown[] {
  return [
    {
      id: 'intro',
      title: 'Intro chapter',
      why: 'Intro why.',
      steps: [step('i1')],
    },
    {
      id: 'ready',
      title: 'Ready chapter',
      why: 'Ready why.',
      continuesFrom: 'intro',
      readiness: { kind: 'asset-exists', asset: 'board', id: 'b1' },
      steps: [step('g1', ['guided']), step('e1', ['explore'])],
    },
  ];
}

/** One chapter whose eligible cursor differs per mode. */
function splitModeChapters(): unknown[] {
  return [
    {
      id: 'split',
      formerIds: ['split-old'],
      title: 'Split chapter',
      why: 'Split why.',
      steps: [step('g1', ['guided']), step('e1', ['explore'])],
    },
  ];
}

/** Two chapters, each reachable under a former id. */
function formerIdChapters(): unknown[] {
  return [
    {
      id: 'alpha',
      formerIds: ['alpha-old'],
      title: 'Alpha',
      why: 'Alpha why.',
      steps: [step('a1'), step('a2')],
    },
    {
      id: 'beta',
      formerIds: ['beta-old'],
      title: 'Beta',
      why: 'Beta why.',
      steps: [step('b1'), step('b2')],
    },
  ];
}

function revisionOf(bytes: Uint8Array): string {
  const parsed = parseWalkthroughDeclaration('tour', bytes);
  if (!parsed.accepted || !parsed.definition) {
    throw new Error('test declaration must be accepted');
  }
  return parsed.definition.revision;
}

function chapterUrl(
  project: IProjectRef,
  chapterId: string,
  mode: 'guided' | 'explore' = 'explore',
): string {
  return withQuery(
    projectPageHref(project, ['walkthrough', 'tour', chapterId]),
    `mode=${mode}`,
  );
}

function indexUrl(project: IProjectRef): string {
  return projectPageHref(project, ['walkthrough', 'tour']);
}

function walkthroughRoutes(): Routes {
  return [
    { path: 'walkthrough/:walkthroughId', component: WalkthroughPageComponent },
    {
      path: 'walkthrough/:walkthroughId/:chapterId',
      component: WalkthroughPageComponent,
    },
  ];
}

const ROUTES: Routes = [
  { matcher: githubProjectMatcher, children: walkthroughRoutes() },
  {
    path: 'store/:storeId/project/:projectId',
    children: walkthroughRoutes(),
  },
  {
    path: 'space/:spaceId/store/:storeId/project/:projectId',
    children: walkthroughRoutes(),
  },
  { path: 'login', component: LoginHarnessComponent },
];

/** Per-test tab storage: the production memory fallback is realm-global. */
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

function authenticated(uid: string): ISneatAuthState {
  return {
    status: 'authenticated',
    user: {
      uid,
      isAnonymous: false,
      emailVerified: true,
    } as unknown as NonNullable<ISneatAuthState['user']>,
  };
}

function pageOf(harness: RouterTestingHarness): WalkthroughPageComponent {
  const debug = harness.fixture.debugElement.query(
    By.directive(WalkthroughPageComponent),
  );
  if (!debug) throw new Error('walkthrough page is not rendered');
  return debug.componentInstance as WalkthroughPageComponent;
}

describe('WalkthroughRouteCoordinator', () => {
  const read = vi.fn();
  const readinessCheck = vi.fn();
  const resolveCopy = vi.fn();
  const requestCopy = vi.fn();
  const authState$ = new BehaviorSubject<ISneatAuthState>(NOT_AUTHENTICATED);
  let store: WalkthroughStateStore;

  function signInAs(uid: string): void {
    authState$.next(authenticated(uid));
  }

  function signOut(): void {
    authState$.next(NOT_AUTHENTICATED);
  }

  function configureTestBed(): void {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(ROUTES),
        { provide: WalkthroughSourceReaderService, useValue: { read } },
        {
          provide: WalkthroughReadinessService,
          useValue: { check: readinessCheck },
        },
        {
          provide: WALKTHROUGH_TRAINING_COPY,
          useValue: { resolve: resolveCopy, requestCopy },
        },
        { provide: WALKTHROUGH_TAB_STORE, useValue: store },
        { provide: SneatAuthStateService, useValue: { authState: authState$ } },
      ],
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    authState$.next(NOT_AUTHENTICATED);
    store = new WalkthroughStateStore(new MemoryTabStorage());
    read.mockImplementation(async () => ({
      kind: 'read',
      declaringProject: DECLARING,
      path: 'walkthroughs/tour/walkthrough.json',
      bytes: declarationBytes(),
      commit: COMMIT,
      host: 'raw.githubusercontent.com',
      byteLength: declarationBytes().byteLength,
    }));
    readinessCheck.mockResolvedValue({ kind: 'exists' });
    resolveCopy.mockResolvedValue({ kind: 'none' });
    requestCopy.mockResolvedValue({ kind: 'none' });
    configureTestBed();
  });

  async function open(
    url: string,
  ): Promise<{
    harness: RouterTestingHarness;
    page: WalkthroughPageComponent;
  }> {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, WalkthroughPageComponent);
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(pageOf(harness).state.phase()).not.toBe('loading');
    });
    harness.detectChanges();
    return { harness, page: pageOf(harness) };
  }

  /**
   * Replaces the source reader with a queue of deferred declaration answers so
   * a real RouterTestingHarness case can change the route while the source wait
   * is genuinely pending.
   */
  function deferReads(): Array<{
    resolve: (value: unknown) => void;
    signal?: AbortSignal;
  }> {
    const pending: Array<{
      resolve: (value: unknown) => void;
      signal?: AbortSignal;
    }> = [];
    read.mockImplementation(
      (request: { signal?: AbortSignal }) =>
        new Promise((resolve) =>
          pending.push({ resolve, signal: request.signal }),
        ),
    );
    return pending;
  }

  function routerOf(): Router {
    return TestBed.inject(Router);
  }

  /** Enters a URL without waiting for the deferred owner answer to settle. */
  async function enter(
    url: string,
  ): Promise<{
    harness: RouterTestingHarness;
    page: WalkthroughPageComponent;
  }> {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, WalkthroughPageComponent);
    return { harness, page: pageOf(harness) };
  }

  /**
   * Holds the first navigation to an exact URL so a test can change the
   * presentation while a real canonicalization navigation is in flight.
   */
  function deferNavigationTo(url: string): {
    readonly whenHeld: Promise<void>;
    release: () => Promise<boolean>;
  } {
    const router = routerOf();
    const original = router.navigateByUrl.bind(router);
    let deferred = false;
    let releaseHeld: () => void = () => undefined;
    let markHeld: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (releaseHeld = resolve));
    const whenHeld = new Promise<void>((resolve) => (markHeld = resolve));
    let settled: Promise<boolean> = Promise.resolve(false);
    // The real router call receives the exact extras the coordinator passed,
    // transient `info` token included: this seam only delays a navigation, it
    // never fabricates or replaces its identity.
    vi.spyOn(router, 'navigateByUrl').mockImplementation((target, extras) => {
      if (!deferred && target === url) {
        deferred = true;
        markHeld();
        settled = held.then(() => original(target, extras));
        return settled;
      }
      return original(target, extras);
    });
    return {
      whenHeld,
      release: () => {
        releaseHeld();
        return settled;
      },
    };
  }

  function pointerMode(): string | undefined {
    const pointer = store.readActivePointer();
    return pointer.status === 'found' ? pointer.pointer.mode : undefined;
  }

  function activePointer():
    | {
        readonly walkthroughId: string;
        readonly chapterId: string;
        readonly mode: string;
        readonly declaringProject: IProjectRef;
        readonly resolvedProject: IProjectRef;
      }
    | undefined {
    const pointer = store.readActivePointer();
    return pointer.status === 'found' ? pointer.pointer : undefined;
  }

  /**
   * Puts the page in the exact shape R4-A1/A2 describe: a real canonicalization
   * of the invalid `mode=bogus` address is held in flight in project A, and a
   * genuine Guided choice is retained while it is pending. Every destination
   * navigated next must start from its own address, never from that carry.
   */
  async function heldCanonicalizationWithRetainedChoice(
    chapters: readonly unknown[],
    origin: IProjectRef = DECLARING,
  ): Promise<{
    readonly harness: RouterTestingHarness;
    readonly deferral: {
      readonly whenHeld: Promise<void>;
      release: () => Promise<boolean>;
    };
    readonly reads: number;
  }> {
    const bytes = declarationBytes({ chapters });
    read.mockImplementation(async (request: { project: IProjectRef }) =>
      readResult(bytes, request.project),
    );
    const deferral = deferNavigationTo(chapterUrl(origin, 'split', 'explore'));
    const { harness } = await enter(
      withQuery(
        projectPageHref(origin, ['walkthrough', 'tour', 'split']),
        'mode=bogus',
      ),
    );
    await deferral.whenHeld;
    await harness.navigateByUrl(
      chapterUrl(origin, 'split', 'guided'),
      WalkthroughPageComponent,
    );
    return { harness, deferral, reads: read.mock.calls.length };
  }

  /** Asserts one settled destination follows exactly its own address. */
  function expectSettledDestination(
    harness: RouterTestingHarness,
    destination: IProjectRef,
    mode: 'guided' | 'explore',
    cursor: string,
  ): void {
    const settled = pageOf(harness);
    expect(routerOf().url).toBe(chapterUrl(destination, 'split', mode));
    expect(settled.state.mode()).toBe(mode);
    expect(settled.state.cursorStepId()).toBe(cursor);
    expect(settled.state.declaringProject()).toEqual(destination);
    expect(settled.state.resolvedProject()).toEqual(destination);
    const pointer = activePointer();
    expect(pointer?.walkthroughId).toBe('tour');
    expect(pointer?.chapterId).toBe('split');
    expect(pointer?.mode).toBe(mode);
    expect(pointer?.declaringProject).toEqual(destination);
    expect(pointer?.resolvedProject).toEqual(destination);
  }

  it('reads the exact declaration path from the child route and canonicalizes a former chapter id', async () => {
    const { harness, page } = await open(chapterUrl(DECLARING, 'find-old'));

    expect(routerOf().url).toBe(chapterUrl(DECLARING, 'find'));
    expect(page.state.chapter()?.id).toBe('find');
    expect(page.state.declaringProject()).toEqual(DECLARING);
    expect(read).toHaveBeenCalledWith(
      expect.objectContaining({
        project: DECLARING,
        walkthroughId: 'tour',
      }),
    );
    expect(readinessCheck).not.toHaveBeenCalled();
    const pointer = store.readActivePointer();
    expect(pointer.status).toBe('found');
    if (pointer.status !== 'found') return;
    expect(pointer.pointer).toEqual({
      declaringProject: DECLARING,
      walkthroughId: 'tour',
      chapterId: 'find',
      mode: 'explore',
      resolvedProject: DECLARING,
    });
    expect(
      harness.fixture.nativeElement.querySelector(
        '[data-testid="walkthrough-chapter"]',
      ),
    ).toBeTruthy();
  });

  it('lists chapters and their progress at the walkthrough index without gating the index', async () => {
    const bytes = declarationBytes();
    const seed = store.openProgress({
      declaringProject: DECLARING,
      walkthroughId: 'tour',
      revision: revisionOf(bytes),
      stepIds: ['pick', 'open', 'copy-step', 'next-step'],
    });
    seed.complete('pick');

    const { harness, page } = await open(indexUrl(DECLARING));

    expect(
      page.state.chapters().map((row) => [row.chapter.id, row.status]),
    ).toEqual([
      ['find', 'complete'],
      ['follow', 'not-started'],
      ['gated', 'not-started'],
      ['next', 'not-started'],
    ]);
    expect(page.state.access()).toBeUndefined();
    expect(readinessCheck).not.toHaveBeenCalled();
    expect(
      harness.fixture.nativeElement.querySelector(
        '[data-testid="walkthrough-index"]',
      ),
    ).toBeTruthy();
  });

  it('enforces the chapter access gate before any readiness read', async () => {
    readinessCheck.mockResolvedValue({ kind: 'missing' });
    const { harness, page } = await open(chapterUrl(DECLARING, 'follow'));

    expect(page.state.access()).toEqual({
      kind: 'sign-in',
      reason: 'Sign in to follow this customer.',
    });
    expect(readinessCheck).not.toHaveBeenCalled();
    expect(page.state.steps()).toEqual([]);
    expect(
      harness.fixture.nativeElement.querySelector(
        '[data-testid="walkthrough-access-signin"]',
      ),
    ).toBeTruthy();

    signInAs('user-a');
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(page.state.access()?.kind).toBe('allowed');
    });

    expect(readinessCheck).toHaveBeenCalledTimes(1);
    expect(readinessCheck).toHaveBeenCalledWith(
      expect.objectContaining({
        resolvedProject: DECLARING,
        readiness: {
          kind: 'asset-exists',
          support: 'supported',
          asset: 'board',
          id: 'b1',
        },
      }),
    );
    expect(page.state.readiness()).toEqual({ kind: 'missing' });
    expect(page.state.readinessNotice()).toContain('is not in this project');
    const step = page.state.steps().find((row) => row.step.id === 'open');
    expect(step?.blocked).toBe(true);
    expect(page.state.access()).toEqual({
      kind: 'allowed',
      resolvedProject: DECLARING,
    });
  });

  it('keeps a chapter-constrained guided cursor without mutating another chapter or deleting its progress', async () => {
    const bytes = declarationBytes();
    const seed = store.openProgress({
      declaringProject: DECLARING,
      walkthroughId: 'tour',
      revision: revisionOf(bytes),
      stepIds: ['pick', 'open', 'copy-step', 'next-step'],
    });
    seed.moveTo('next-step');

    const { page } = await open(chapterUrl(DECLARING, 'find', 'guided'));

    expect(page.state.cursorStepId()).toBe('pick');
    expect(page.state.mode()).toBe('guided');
    const reopened = store.openProgress({
      declaringProject: DECLARING,
      walkthroughId: 'tour',
      revision: revisionOf(bytes),
      stepIds: ['pick', 'open', 'copy-step', 'next-step'],
    });
    // The other chapter's cursor is retained; opening a chapter never rewrote it.
    expect(reopened.progress.cursor).toBe('next-step');
  });

  it('restores the pointer mode on a refresh without a mode query parameter', async () => {
    const { harness, page } = await open(
      chapterUrl(DECLARING, 'find', 'guided'),
    );
    expect(page.state.mode()).toBe('guided');

    // Leave the page, then open the chapter again without `?mode=`: a refresh
    // of the same tab recovers the mode from the pointer.
    await harness.navigateByUrl(indexUrl(DECLARING), WalkthroughPageComponent);
    await harness.navigateByUrl(
      projectPageHref(DECLARING, ['walkthrough', 'tour', 'find']),
      WalkthroughPageComponent,
    );
    const refreshed = pageOf(harness);
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(refreshed.state.phase()).toBe('ready');
    });
    expect(refreshed.state.mode()).toBe('guided');
  });

  it('settles Explore when a settled address drops the mode it had named', async () => {
    const { harness } = await open(chapterUrl(DECLARING, 'find', 'guided'));
    expect(pageOf(harness).state.mode()).toBe('guided');
    const calls = read.mock.calls.length;

    // Same chapter with no `?mode=` at all: the address had named Guided, so
    // its absence is a deliberate removal, not a bookmarked no-mode address.
    await harness.navigateByUrl(
      projectPageHref(DECLARING, ['walkthrough', 'tour', 'find']),
      WalkthroughPageComponent,
    );
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(pageOf(harness).state.mode()).toBe('explore');
    });
    expect(read).toHaveBeenCalledTimes(calls);
    const pointer = store.readActivePointer();
    expect(pointer.status).toBe('found');
    if (pointer.status === 'found') {
      expect(pointer.pointer.mode).toBe('explore');
    }
  });

  it('ignores a pointer that names another resolved project', async () => {
    const other: IProjectRef = {
      storeId: 'github.com',
      projectId: 'other@datatug',
    };
    store.writeActivePointer({
      declaringProject: other,
      walkthroughId: 'tour',
      chapterId: 'find',
      mode: 'guided',
      resolvedProject: other,
    });

    const { page } = await open(chapterUrl(DECLARING, 'find'));

    expect(page.state.declaringProject()).toEqual(DECLARING);
    expect(page.state.mode()).toBe('explore');
    expect(read).toHaveBeenLastCalledWith(
      expect.objectContaining({ project: DECLARING }),
    );
  });

  it('switches mode, persists it in the pointer and canonicalizes an invalid mode', async () => {
    const { harness, page } = await open(chapterUrl(DECLARING, 'find'));
    page.state.setMode('guided');
    await vi.waitFor(() => {
      expect(routerOf().url).toBe(chapterUrl(DECLARING, 'find', 'guided'));
    });
    expect(page.state.mode()).toBe('guided');
    const pointer = store.readActivePointer();
    expect(pointer.status).toBe('found');
    if (pointer.status === 'found') {
      expect(pointer.pointer.mode).toBe('guided');
    }

    await harness.navigateByUrl(
      withQuery(
        projectPageHref(DECLARING, ['walkthrough', 'tour', 'find']),
        'mode=bogus',
      ),
      WalkthroughPageComponent,
    );
    const canonical = pageOf(harness);
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(canonical.state.phase()).toBe('ready');
    });
    expect(routerOf().url).toBe(chapterUrl(DECLARING, 'find'));
    expect(canonical.state.mode()).toBe('explore');
  });

  it('offers the pointer chapter on the walkthrough index', async () => {
    const { harness } = await open(chapterUrl(DECLARING, 'find', 'guided'));
    await harness.navigateByUrl(indexUrl(DECLARING), WalkthroughPageComponent);
    const index = pageOf(harness);
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(index.state.phase()).toBe('ready');
    });
    expect(index.state.resume()).toEqual({
      chapterId: 'find',
      title: 'Find the customer',
      mode: 'guided',
    });
    expect(
      harness.fixture.nativeElement.querySelector(
        '[data-testid="walkthrough-resume"]',
      ),
    ).toBeTruthy();
  });

  it('passes the exact bytes to the strict parser and refuses the 64 KiB bound', async () => {
    read.mockResolvedValue({
      kind: 'read',
      declaringProject: DECLARING,
      path: 'walkthroughs/tour/walkthrough.json',
      bytes: new Uint8Array(64 * 1024 + 1),
      commit: COMMIT,
      host: 'raw.githubusercontent.com',
      byteLength: 64 * 1024 + 1,
    });
    const { page } = await open(chapterUrl(DECLARING, 'find'));

    expect(page.state.failure()).toMatchObject({ kind: 'declaration' });
    const failure = page.state.failure();
    if (failure?.kind !== 'declaration') return;
    expect(failure.issues[0]?.code).toBe('too_large');
    expect(readinessCheck).not.toHaveBeenCalled();
  });

  it('refuses declaration bytes that are not valid UTF-8', async () => {
    read.mockResolvedValue({
      kind: 'read',
      declaringProject: DECLARING,
      path: 'walkthroughs/tour/walkthrough.json',
      bytes: new Uint8Array([0xff, 0xfe]),
      commit: COMMIT,
      host: 'raw.githubusercontent.com',
      byteLength: 2,
    });
    const { page } = await open(chapterUrl(DECLARING, 'find'));

    const failure = page.state.failure();
    expect(failure).toMatchObject({ kind: 'declaration' });
    if (failure?.kind !== 'declaration') return;
    expect(failure.issues[0]?.code).toBe('invalid_utf8');
  });

  it('shows the explicit training-copy prompt and continues to the ready copy the owner names', async () => {
    let ready = false;
    resolveCopy.mockImplementation(
      async (): Promise<WalkthroughTrainingCopyAvailability> =>
        ready ? { kind: 'ready', resolvedProject: COPY } : { kind: 'none' },
    );
    requestCopy.mockImplementation(async () => {
      ready = true;
      return { kind: 'ready', resolvedProject: COPY };
    });
    signInAs('user-a');

    const { harness, page } = await open(chapterUrl(DECLARING, 'gated'));
    expect(page.state.access()?.kind).toBe('training-copy');
    if (page.state.access()?.kind !== 'training-copy') return;
    expect(page.state.access()).toMatchObject({
      reason: 'Copy the project to practice.',
      availability: { kind: 'none' },
    });
    expect(readinessCheck).not.toHaveBeenCalled();

    const pending = page.state.requestTrainingCopy();
    await vi.waitFor(() => {
      expect(routerOf().url).toBe(chapterUrl(COPY, 'gated'));
    });
    await pending;
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(pageOf(harness).state.access()?.kind).toBe('allowed');
    });

    expect(requestCopy).toHaveBeenCalledWith({
      declaringProject: DECLARING,
      walkthroughId: 'tour',
      chapterId: 'gated',
    });
    const clonePage = pageOf(harness);
    expect(clonePage.state.declaringProject()).toEqual(DECLARING);
    expect(clonePage.state.resolvedProject()).toEqual(COPY);

    // A same-tab refresh of the copy route recovers the declaring project from
    // the pointer and rechecks the owner before anything opens.
    await harness.navigateByUrl(
      chapterUrl(COPY, 'gated'),
      WalkthroughPageComponent,
    );
    const refreshed = pageOf(harness);
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(refreshed.state.phase()).toBe('ready');
    });
    expect(refreshed.state.access()?.kind).toBe('allowed');
    expect(refreshed.state.declaringProject()).toEqual(DECLARING);
    expect(read).toHaveBeenLastCalledWith(
      expect.objectContaining({ project: DECLARING, walkthroughId: 'tour' }),
    );

    // A sign-in continuation from the copy names the declaring project, never
    // the resolved copy and never the current (possibly hostile) URL.
    refreshed.state.signIn();
    await vi.waitFor(() =>
      expect(routerOf().url.startsWith('/login?')).toBe(true),
    );
    const returnTo = new URLSearchParams(routerOf().url.split('?')[1]).get(
      'returnTo',
    );
    expect(returnTo).toContain(
      projectPageHref(DECLARING, ['walkthrough', 'tour', 'gated']),
    );
    expect(returnTo).not.toContain(COPY.projectId);
    expect(returnTo).not.toContain('/query');
  });

  it('fences a late declaration answer of an older load', async () => {
    const { page } = await open(chapterUrl(DECLARING, 'find'));
    const pending: Array<{
      resolve: (value: unknown) => void;
      signal?: AbortSignal;
    }> = [];
    read.mockImplementation(
      (request: { signal?: AbortSignal }) =>
        new Promise((resolve) =>
          pending.push({ resolve, signal: request.signal }),
        ),
    );

    const first = page.state.load();
    const second = page.state.load();
    expect(pending).toHaveLength(2);
    expect(pending[0]?.signal?.aborted).toBe(true);

    pending[1]?.resolve({
      kind: 'read',
      declaringProject: DECLARING,
      path: 'walkthroughs/tour/walkthrough.json',
      bytes: declarationBytes({ title: 'Second answer' }),
      commit: COMMIT,
      host: 'raw.githubusercontent.com',
      byteLength: 1,
    });
    await second;
    pending[0]?.resolve({
      kind: 'read',
      declaringProject: DECLARING,
      path: 'walkthroughs/tour/walkthrough.json',
      bytes: declarationBytes({ title: 'First answer' }),
      commit: COMMIT,
      host: 'raw.githubusercontent.com',
      byteLength: 1,
    });
    await first;

    expect(page.state.declaration()?.title).toBe('Second answer');
  });

  it('drops a late readiness answer when the access gate changes', async () => {
    read.mockResolvedValueOnce({
      kind: 'read',
      declaringProject: DECLARING,
      path: 'walkthroughs/tour/walkthrough.json',
      bytes: declarationBytes(),
      commit: COMMIT,
      host: 'raw.githubusercontent.com',
      byteLength: 1,
    });
    let resolveReadiness: (value: unknown) => void = () => undefined;
    readinessCheck.mockImplementation(
      () => new Promise((resolve) => (resolveReadiness = resolve)),
    );

    const { page } = await open(chapterUrl(DECLARING, 'follow'));
    signInAs('user-a');
    await vi.waitFor(() => expect(readinessCheck).toHaveBeenCalledTimes(1));
    signOut();
    await vi.waitFor(() => expect(page.state.access()?.kind).toBe('sign-in'));

    resolveReadiness({ kind: 'exists' });
    await Promise.resolve();
    await Promise.resolve();

    expect(page.state.access()?.kind).toBe('sign-in');
    expect(page.state.readiness()).toBeUndefined();
  });

  it('reports the source refusal without reading any target', async () => {
    read.mockResolvedValue({
      kind: 'unavailable',
      reason: 'unsupported-project-store',
      message: 'This project store has no original-byte source.',
    });
    const { harness, page } = await open(chapterUrl(DECLARING, 'find'));

    expect(page.state.failure()).toEqual({
      kind: 'source',
      reason: 'unsupported-project-store',
      message: 'This project store has no original-byte source.',
    });
    expect(readinessCheck).not.toHaveBeenCalled();
    expect(
      harness.fixture.nativeElement.querySelector(
        '[data-testid="walkthrough-failure"]',
      ),
    ).toBeTruthy();
  });

  it('reports a newer declaration format and an unknown chapter explicitly', async () => {
    const newer = new TextEncoder().encode(
      JSON.stringify({
        schema: 'datatug-walkthrough/3',
        id: 'tour',
        version: 3,
        title: 'Future',
        chapters: [],
        finish: { index: true },
      }),
    );
    read.mockResolvedValueOnce({
      kind: 'read',
      declaringProject: DECLARING,
      path: 'walkthroughs/tour/walkthrough.json',
      bytes: newer,
      commit: COMMIT,
      host: 'raw.githubusercontent.com',
      byteLength: newer.byteLength,
    });
    const first = await open(chapterUrl(DECLARING, 'find'));
    expect(first.page.state.failure()).toMatchObject({
      kind: 'declaration',
      newerClient: true,
    });

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter(ROUTES),
        { provide: WalkthroughSourceReaderService, useValue: { read } },
        {
          provide: WalkthroughReadinessService,
          useValue: { check: readinessCheck },
        },
        {
          provide: WALKTHROUGH_TRAINING_COPY,
          useValue: { resolve: resolveCopy, requestCopy },
        },
        { provide: WALKTHROUGH_TAB_STORE, useValue: store },
      ],
    });
    read.mockResolvedValue({
      kind: 'read',
      declaringProject: DECLARING,
      path: 'walkthroughs/tour/walkthrough.json',
      bytes: declarationBytes(),
      commit: COMMIT,
      host: 'raw.githubusercontent.com',
      byteLength: 1,
    });
    const second = await open(chapterUrl(DECLARING, 'missing'));
    expect(second.page.state.failure()).toMatchObject({
      kind: 'chapter-not-found',
      chapterId: 'missing',
    });
  });

  it('refuses an invalid walkthrough address before reading a declaration', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(
      projectPageHref(DECLARING, ['walkthrough', 'Tour']),
      WalkthroughPageComponent,
    );
    const page = pageOf(harness);
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(page.state.phase()).toBe('error');
    });
    expect(page.state.failure()).toMatchObject({ kind: 'invalid-address' });
    expect(read).not.toHaveBeenCalled();
  });

  it('loads an explicit validated address through the same admission pipeline', async () => {
    const { page } = await open(indexUrl(DECLARING));
    await vi.waitFor(() => {
      expect(page.state.phase()).toBe('ready');
    });

    await page.state.load({
      project: DECLARING,
      walkthroughId: 'tour',
      chapterId: 'find',
      mode: 'guided',
    });
    await vi.waitFor(() => {
      expect(page.state.phase()).toBe('ready');
      expect(page.state.chapter()?.id).toBe('find');
    });
    expect(page.state.mode()).toBe('guided');
    expect(page.state.declaringProject()).toEqual(DECLARING);
    expect(page.state.resolvedProject()).toEqual(DECLARING);
    expect(pointerMode()).toBe('guided');
    expect(read).toHaveBeenLastCalledWith(
      expect.objectContaining({
        project: DECLARING,
        walkthroughId: 'tour',
      }),
    );
  });

  it('refuses every invalid full project address before any read and clears the surface', async () => {
    const { page } = await open(chapterUrl(DECLARING, 'find'));
    await vi.waitFor(() => {
      expect(page.state.phase()).toBe('ready');
    });
    const calls = read.mock.calls.length;

    const invalid: IProjectRef[] = [
      // A Space id only belongs to a firestore-owned shared project.
      { storeId: 'github.com', projectId: 'demo@datatug', spaceID: 'space' },
      // A transport qualifier is only complete with its branch.
      { storeId: 'github.com', projectId: 'demo@datatug', projectApi: 'cloud' },
      // A cloud transport is only valid for a GitHub store.
      {
        storeId: 'local-agent',
        projectId: 'demo',
        projectApi: 'cloud',
        branch: 'main',
      },
      // A local transport never belongs to firestore.
      {
        storeId: 'firestore',
        projectId: 'demo',
        projectApi: 'local',
        branch: 'main',
      },
    ];
    for (const project of invalid) {
      await page.state.load({
        project,
        walkthroughId: 'tour',
        chapterId: 'find',
      });
      expect(page.state.failure()).toMatchObject({ kind: 'invalid-address' });
      expect(page.state.chapter()).toBeUndefined();
      expect(page.state.declaration()).toBeUndefined();
      expect(page.state.access()).toBeUndefined();
      expect(page.state.resolvedProject()).toBeUndefined();
      expect(page.state.declaringProject()).toBeUndefined();
    }
    expect(read).toHaveBeenCalledTimes(calls);
  });

  it('reloads on a query-only source/transport change and refuses an invalid qualifier', async () => {
    read.mockImplementation(async (request: { project: IProjectRef }) =>
      request.project.projectApi === undefined
        ? readResult()
        : {
            kind: 'unavailable',
            reason: 'unsupported-project-store',
            message: 'The project API transport has no original-byte source.',
          },
    );
    const { harness, page } = await open(chapterUrl(DECLARING, 'find'));
    expect(page.state.access()?.kind).toBe('allowed');
    expect(read).toHaveBeenCalledTimes(1);

    // Same path and same path params; only the source/transport query changed.
    await harness.navigateByUrl(
      withQuery(chapterUrl(DECLARING, 'find'), 'projectApi=cloud&branch=main'),
      WalkthroughPageComponent,
    );
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(page.state.phase()).toBe('error');
    });
    expect(page.state.failure()).toMatchObject({
      kind: 'source',
      reason: 'unsupported-project-store',
    });
    expect(page.state.chapter()).toBeUndefined();
    expect(page.state.access()).toBeUndefined();
    expect(read).toHaveBeenLastCalledWith(
      expect.objectContaining({
        project: expect.objectContaining({
          projectApi: 'cloud',
          branch: 'main',
        }),
      }),
    );

    // The reverse transition admits fresh bytes again, not the old surface.
    await harness.navigateByUrl(
      chapterUrl(DECLARING, 'find'),
      WalkthroughPageComponent,
    );
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(page.state.access()?.kind).toBe('allowed');
    });
    expect(page.state.chapter()?.id).toBe('find');
    expect(read).toHaveBeenCalledTimes(3);

    // A malformed half-qualifier refuses instead of falling back anonymously.
    await harness.navigateByUrl(
      withQuery(chapterUrl(DECLARING, 'find'), 'projectApi=cloud'),
      WalkthroughPageComponent,
    );
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(page.state.phase()).toBe('error');
    });
    expect(page.state.failure()).toMatchObject({ kind: 'invalid-address' });
    expect(page.state.chapter()).toBeUndefined();
  });

  it('keeps a mode-only query navigation from re-reading the declaration', async () => {
    const { harness, page } = await open(chapterUrl(DECLARING, 'find'));
    const calls = read.mock.calls.length;

    await harness.navigateByUrl(
      chapterUrl(DECLARING, 'find', 'guided'),
      WalkthroughPageComponent,
    );
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(page.state.mode()).toBe('guided');
    });
    expect(routerOf().url).toBe(chapterUrl(DECLARING, 'find', 'guided'));
    expect(read).toHaveBeenCalledTimes(calls);
  });

  it('retains a Guided base-index query change during the pending declaration read', async () => {
    const bytes = declarationBytes({ chapters: twoStepChapters() });
    const pending = deferReads();
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(indexUrl(DECLARING), WalkthroughPageComponent);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));

    // Same path, query-only navigation while the declaration is still pending.
    await harness.navigateByUrl(
      withQuery(indexUrl(DECLARING), 'mode=guided'),
      WalkthroughPageComponent,
    );
    // A mode-only change never starts a duplicate source read.
    expect(read).toHaveBeenCalledTimes(1);

    pending[0]?.resolve(readResult(bytes));
    // The admitted base entry opens the first unfinished chapter, whose
    // canonical address performs its own (not duplicated) read.
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    pending[1]?.resolve(readResult(bytes));
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(pageOf(harness).state.phase()).toBe('ready');
    });

    const settled = pageOf(harness);
    expect(routerOf().url).toBe(chapterUrl(DECLARING, 'alpha', 'guided'));
    expect(settled.state.mode()).toBe('guided');
    expect(settled.state.chapter()?.id).toBe('alpha');
    expect(settled.state.cursorStepId()).toBe('a1');
    const pointer = store.readActivePointer();
    expect(pointer.status).toBe('found');
    if (pointer.status === 'found') {
      expect(pointer.pointer.chapterId).toBe('alpha');
      expect(pointer.pointer.mode).toBe('guided');
    }
  });

  it('retains an Explore base-index query change during the pending declaration read', async () => {
    const bytes = declarationBytes({ chapters: twoStepChapters() });
    const pending = deferReads();
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(
      withQuery(indexUrl(DECLARING), 'mode=guided'),
      WalkthroughPageComponent,
    );
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));

    await harness.navigateByUrl(
      withQuery(indexUrl(DECLARING), 'mode=explore'),
      WalkthroughPageComponent,
    );
    expect(read).toHaveBeenCalledTimes(1);

    pending[0]?.resolve(readResult(bytes));
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(pageOf(harness).state.phase()).toBe('ready');
    });

    const settled = pageOf(harness);
    expect(routerOf().url).toBe(withQuery(indexUrl(DECLARING), 'mode=explore'));
    expect(settled.state.mode()).toBe('explore');
    expect(settled.state.chapter()).toBeUndefined();
    expect(settled.state.chapters().map((row) => row.chapter.id)).toEqual([
      'alpha',
      'beta',
      'explore-only',
    ]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('retains a Guided named-chapter query change during the pending declaration read without a second read', async () => {
    const bytes = declarationBytes({ chapters: twoStepChapters() });
    const revision = revisionOf(bytes);
    const stepIds = ['a1', 'a2', 'b1', 'b2', 'e1'];
    const seed = store.openProgress({
      declaringProject: DECLARING,
      walkthroughId: 'tour',
      revision,
      stepIds,
    });
    seed.moveTo('a2');

    const pending = deferReads();
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(
      chapterUrl(DECLARING, 'alpha', 'explore'),
      WalkthroughPageComponent,
    );
    const page = pageOf(harness);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));

    await harness.navigateByUrl(
      chapterUrl(DECLARING, 'alpha', 'guided'),
      WalkthroughPageComponent,
    );
    expect(read).toHaveBeenCalledTimes(1);

    pending[0]?.resolve(readResult(bytes));
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(page.state.phase()).toBe('ready');
    });

    expect(routerOf().url).toBe(chapterUrl(DECLARING, 'alpha', 'guided'));
    expect(page.state.mode()).toBe('guided');
    expect(page.state.chapter()?.id).toBe('alpha');
    expect(page.state.cursorStepId()).toBe('a2');
    expect(read).toHaveBeenCalledTimes(1);
    const reopened = store.openProgress({
      declaringProject: DECLARING,
      walkthroughId: 'tour',
      revision,
      stepIds,
    });
    expect(reopened.progress.cursor).toBe('a2');
    const pointer = store.readActivePointer();
    expect(pointer.status).toBe('found');
    if (pointer.status === 'found') {
      expect(pointer.pointer.chapterId).toBe('alpha');
      expect(pointer.pointer.mode).toBe('guided');
    }
  });

  it('retains an Explore named-chapter query change during the pending declaration read without a second read', async () => {
    const bytes = declarationBytes({ chapters: twoStepChapters() });
    const revision = revisionOf(bytes);
    const stepIds = ['a1', 'a2', 'b1', 'b2', 'e1'];
    const seed = store.openProgress({
      declaringProject: DECLARING,
      walkthroughId: 'tour',
      revision,
      stepIds,
    });
    seed.moveTo('a2');

    const pending = deferReads();
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(
      chapterUrl(DECLARING, 'alpha', 'guided'),
      WalkthroughPageComponent,
    );
    const page = pageOf(harness);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));

    await harness.navigateByUrl(
      chapterUrl(DECLARING, 'alpha', 'explore'),
      WalkthroughPageComponent,
    );
    expect(read).toHaveBeenCalledTimes(1);

    pending[0]?.resolve(readResult(bytes));
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(page.state.phase()).toBe('ready');
    });

    expect(routerOf().url).toBe(chapterUrl(DECLARING, 'alpha', 'explore'));
    expect(page.state.mode()).toBe('explore');
    expect(page.state.chapter()?.id).toBe('alpha');
    expect(page.state.cursorStepId()).toBe('a2');
    expect(read).toHaveBeenCalledTimes(1);
    const reopened = store.openProgress({
      declaringProject: DECLARING,
      walkthroughId: 'tour',
      revision,
      stepIds,
    });
    expect(reopened.progress.cursor).toBe('a2');
  });

  it('continues to a ready copy in the Guided presentation chosen while the training-copy check was pending', async () => {
    signInAs('user-a');
    const copy: { answer?: WalkthroughTrainingCopyAvailability } = {};
    let resolveCheck: (
      value: WalkthroughTrainingCopyAvailability,
    ) => void = () => undefined;
    resolveCopy.mockImplementation(() =>
      copy.answer === undefined
        ? new Promise<WalkthroughTrainingCopyAvailability>((resolve) => {
            resolveCheck = resolve;
          })
        : Promise.resolve(copy.answer),
    );

    const { harness } = await enter(chapterUrl(DECLARING, 'gated', 'explore'));
    await vi.waitFor(() => expect(resolveCopy).toHaveBeenCalledTimes(1));
    const reads = read.mock.calls.length;

    await harness.navigateByUrl(
      chapterUrl(DECLARING, 'gated', 'guided'),
      WalkthroughPageComponent,
    );
    // A same-source presentation change cannot re-read the declaration.
    expect(read).toHaveBeenCalledTimes(reads);

    copy.answer = { kind: 'ready', resolvedProject: COPY };
    resolveCheck(copy.answer);

    await vi.waitFor(() =>
      expect(routerOf().url).toBe(chapterUrl(COPY, 'gated', 'guided')),
    );
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(pageOf(harness).state.phase()).toBe('ready');
    });

    const settled = pageOf(harness);
    expect(settled.state.access()?.kind).toBe('allowed');
    expect(settled.state.mode()).toBe('guided');
    expect(settled.state.resolvedProject()).toEqual(COPY);
    expect(pointerMode()).toBe('guided');
    // One canonical read of the copy continuation, never one for the mode.
    expect(read).toHaveBeenCalledTimes(reads + 1);
  });

  it('continues to a ready copy in the Explore presentation chosen while the training-copy check was pending', async () => {
    signInAs('user-a');
    const copy: { answer?: WalkthroughTrainingCopyAvailability } = {};
    let resolveCheck: (
      value: WalkthroughTrainingCopyAvailability,
    ) => void = () => undefined;
    resolveCopy.mockImplementation(() =>
      copy.answer === undefined
        ? new Promise<WalkthroughTrainingCopyAvailability>((resolve) => {
            resolveCheck = resolve;
          })
        : Promise.resolve(copy.answer),
    );

    const { harness } = await enter(chapterUrl(DECLARING, 'gated', 'guided'));
    await vi.waitFor(() => expect(resolveCopy).toHaveBeenCalledTimes(1));
    const reads = read.mock.calls.length;

    await harness.navigateByUrl(
      chapterUrl(DECLARING, 'gated', 'explore'),
      WalkthroughPageComponent,
    );
    expect(read).toHaveBeenCalledTimes(reads);

    copy.answer = { kind: 'ready', resolvedProject: COPY };
    resolveCheck(copy.answer);

    await vi.waitFor(() =>
      expect(routerOf().url).toBe(chapterUrl(COPY, 'gated', 'explore')),
    );
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(pageOf(harness).state.phase()).toBe('ready');
    });

    const settled = pageOf(harness);
    expect(settled.state.access()?.kind).toBe('allowed');
    expect(settled.state.mode()).toBe('explore');
    expect(settled.state.resolvedProject()).toEqual(COPY);
    expect(pointerMode()).toBe('explore');
    expect(read).toHaveBeenCalledTimes(reads + 1);
  });

  it('settles readiness with the Guided presentation chosen while the check was pending', async () => {
    const bytes = declarationBytes({ chapters: readinessModeChapters() });
    read.mockResolvedValue(readResult(bytes));
    let resolveReadiness: (value: unknown) => void = () => undefined;
    readinessCheck.mockImplementationOnce(
      () => new Promise((resolve) => (resolveReadiness = resolve)),
    );

    const { harness, page } = await enter(
      chapterUrl(DECLARING, 'ready', 'explore'),
    );
    await vi.waitFor(() => expect(readinessCheck).toHaveBeenCalledTimes(1));
    const reads = read.mock.calls.length;

    await harness.navigateByUrl(
      chapterUrl(DECLARING, 'ready', 'guided'),
      WalkthroughPageComponent,
    );
    expect(read).toHaveBeenCalledTimes(reads);

    resolveReadiness({ kind: 'exists' });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(page.state.phase()).toBe('ready');
    });

    expect(routerOf().url).toBe(chapterUrl(DECLARING, 'ready', 'guided'));
    expect(page.state.mode()).toBe('guided');
    expect(page.state.cursorStepId()).toBe('g1');
    expect(page.state.steps().find((row) => row.step.id === 'g1')?.next).toBe(
      true,
    );
    expect(page.state.steps().find((row) => row.step.id === 'e1')?.next).toBe(
      false,
    );
    expect(pointerMode()).toBe('guided');
    expect(readinessCheck).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(reads);
  });

  it('settles readiness with the Explore presentation chosen while the check was pending', async () => {
    const bytes = declarationBytes({ chapters: readinessModeChapters() });
    read.mockResolvedValue(readResult(bytes));
    let resolveReadiness: (value: unknown) => void = () => undefined;
    readinessCheck.mockImplementationOnce(
      () => new Promise((resolve) => (resolveReadiness = resolve)),
    );

    const { harness, page } = await enter(
      chapterUrl(DECLARING, 'ready', 'guided'),
    );
    await vi.waitFor(() => expect(readinessCheck).toHaveBeenCalledTimes(1));
    const reads = read.mock.calls.length;

    await harness.navigateByUrl(
      chapterUrl(DECLARING, 'ready', 'explore'),
      WalkthroughPageComponent,
    );
    expect(read).toHaveBeenCalledTimes(reads);

    resolveReadiness({ kind: 'exists' });
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(page.state.phase()).toBe('ready');
    });

    expect(routerOf().url).toBe(chapterUrl(DECLARING, 'ready', 'explore'));
    expect(page.state.mode()).toBe('explore');
    expect(page.state.cursorStepId()).toBe('e1');
    expect(page.state.steps().find((row) => row.step.id === 'e1')?.next).toBe(
      true,
    );
    expect(page.state.steps().find((row) => row.step.id === 'g1')?.next).toBe(
      false,
    );
    expect(pointerMode()).toBe('explore');
    expect(readinessCheck).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(reads);
  });

  it('keeps the Guided presentation chosen while an invalid-mode canonicalization was in flight', async () => {
    read.mockResolvedValue(
      readResult(declarationBytes({ chapters: splitModeChapters() })),
    );
    const deferral = deferNavigationTo(
      chapterUrl(DECLARING, 'split', 'explore'),
    );

    const { harness, page } = await enter(
      withQuery(
        projectPageHref(DECLARING, ['walkthrough', 'tour', 'split']),
        'mode=bogus',
      ),
    );
    await deferral.whenHeld;
    const reads = read.mock.calls.length;

    await harness.navigateByUrl(
      chapterUrl(DECLARING, 'split', 'guided'),
      WalkthroughPageComponent,
    );
    expect(read).toHaveBeenCalledTimes(reads);

    await deferral.release();
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(page.state.phase()).toBe('ready');
    });

    expect(routerOf().url).toBe(chapterUrl(DECLARING, 'split', 'guided'));
    expect(page.state.mode()).toBe('guided');
    expect(page.state.cursorStepId()).toBe('g1');
    expect(pointerMode()).toBe('guided');
    expect(read).toHaveBeenCalledTimes(reads);
  });

  it('does not let a deferred former-id canonicalization restore the Explore mode', async () => {
    const bytes = declarationBytes({ chapters: splitModeChapters() });
    read.mockResolvedValue(readResult(bytes));
    const deferral = deferNavigationTo(
      chapterUrl(DECLARING, 'split', 'guided'),
    );

    const { harness } = await enter(
      chapterUrl(DECLARING, 'split-old', 'guided'),
    );
    await deferral.whenHeld;
    const reads = read.mock.calls.length;

    await harness.navigateByUrl(
      chapterUrl(DECLARING, 'split-old', 'explore'),
      WalkthroughPageComponent,
    );
    expect(read).toHaveBeenCalledTimes(reads);

    await deferral.release();
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(pageOf(harness).state.phase()).toBe('ready');
    });

    const settled = pageOf(harness);
    expect(routerOf().url).toBe(chapterUrl(DECLARING, 'split', 'explore'));
    expect(settled.state.mode()).toBe('explore');
    expect(settled.state.chapter()?.id).toBe('split');
    expect(settled.state.cursorStepId()).toBe('e1');
    expect(pointerMode()).toBe('explore');
    // The former-id canonicalization reloads once; the mode change itself and
    // the query canonicalization add no source read.
    expect(read).toHaveBeenCalledTimes(reads + 1);
  });

  it('keeps the newest of two genuine mode choices while an invalid-mode canonicalization is held', async () => {
    read.mockResolvedValue(
      readResult(declarationBytes({ chapters: splitModeChapters() })),
    );
    const deferral = deferNavigationTo(
      chapterUrl(DECLARING, 'split', 'explore'),
    );

    const { harness } = await enter(
      withQuery(
        projectPageHref(DECLARING, ['walkthrough', 'tour', 'split']),
        'mode=bogus',
      ),
    );
    await deferral.whenHeld;
    const reads = read.mock.calls.length;

    // Two genuine visitor navigations while the coordinator's canonicalization
    // to Explore is still held. The second one names the held target address,
    // exactly like a real visitor returning to the mode they just left.
    await harness.navigateByUrl(
      chapterUrl(DECLARING, 'split', 'guided'),
      WalkthroughPageComponent,
    );
    await harness.navigateByUrl(
      chapterUrl(DECLARING, 'split', 'explore'),
      WalkthroughPageComponent,
    );
    expect(read).toHaveBeenCalledTimes(reads);

    // Releasing the held navigation is then the router's own same-address
    // navigation: it is ignored, not treated as a failure or as the choice.
    await deferral.release();
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(pageOf(harness).state.phase()).toBe('ready');
    });

    const settled = pageOf(harness);
    expect(routerOf().url).toBe(chapterUrl(DECLARING, 'split', 'explore'));
    expect(settled.state.mode()).toBe('explore');
    expect(settled.state.cursorStepId()).toBe('e1');
    expect(
      settled.state.steps().find((row) => row.step.id === 'g1')?.next,
    ).toBe(false);
    expect(pointerMode()).toBe('explore');
    expect(read).toHaveBeenCalledTimes(reads);
  });

  it('keeps the newest of two genuine mode choices across a deferred former-id canonicalization', async () => {
    read.mockResolvedValue(
      readResult(declarationBytes({ chapters: splitModeChapters() })),
    );
    const deferral = deferNavigationTo(
      chapterUrl(DECLARING, 'split', 'guided'),
    );

    const { harness } = await enter(
      chapterUrl(DECLARING, 'split-old', 'guided'),
    );
    await deferral.whenHeld;
    const reads = read.mock.calls.length;

    // The visitor changes to Explore and back to Guided, the held target mode:
    // the second navigation is a genuine router navigation, never an echo.
    await harness.navigateByUrl(
      chapterUrl(DECLARING, 'split-old', 'explore'),
      WalkthroughPageComponent,
    );
    await harness.navigateByUrl(
      chapterUrl(DECLARING, 'split-old', 'guided'),
      WalkthroughPageComponent,
    );
    expect(read).toHaveBeenCalledTimes(reads);

    await deferral.release();
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(pageOf(harness).state.phase()).toBe('ready');
    });

    const settled = pageOf(harness);
    expect(routerOf().url).toBe(chapterUrl(DECLARING, 'split', 'guided'));
    expect(settled.state.mode()).toBe('guided');
    expect(settled.state.chapter()?.id).toBe('split');
    expect(settled.state.cursorStepId()).toBe('g1');
    expect(pointerMode()).toBe('guided');
    // Only the former-id canonicalization reloads once; the two mode choices
    // and the query canonicalization add no source read.
    expect(read).toHaveBeenCalledTimes(reads + 1);
  });

  it('does not carry a retained presentation into a different project identity', async () => {
    const destination: IProjectRef = {
      storeId: 'github.com',
      projectId: 'other@datatug',
    };
    const { harness, reads } =
      await heldCanonicalizationWithRetainedChoice(splitModeChapters());

    await harness.navigateByUrl(
      chapterUrl(destination, 'split', 'explore'),
      WalkthroughPageComponent,
    );
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(pageOf(harness).state.phase()).toBe('ready');
    });

    expectSettledDestination(harness, destination, 'explore', 'e1');
    expect(read).toHaveBeenCalledTimes(reads + 1);
    expect(read.mock.calls.at(-1)?.[0]?.project).toEqual(destination);
  });

  it('does not carry a retained presentation into a different store identity', async () => {
    // Both addresses use the same store route, so one page component and one
    // coordinator see the store identity change as the only difference.
    const origin: IProjectRef = { storeId: 'sqlite', projectId: 'p1' };
    const destination: IProjectRef = { storeId: 'sqlite-2', projectId: 'p1' };
    const { harness, reads } = await heldCanonicalizationWithRetainedChoice(
      splitModeChapters(),
      origin,
    );

    await harness.navigateByUrl(
      chapterUrl(destination, 'split', 'explore'),
      WalkthroughPageComponent,
    );
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(pageOf(harness).state.phase()).toBe('ready');
    });

    expectSettledDestination(harness, destination, 'explore', 'e1');
    expect(read).toHaveBeenCalledTimes(reads + 1);
    expect(read.mock.calls.at(-1)?.[0]?.project).toEqual(destination);
  });

  it('does not carry a retained presentation into a different Space identity', async () => {
    // One Space route remains mounted, so only the Space identity changes.
    const origin: IProjectRef = {
      storeId: 'firestore',
      projectId: 'p1',
      spaceID: 'space-1',
    };
    const destination: IProjectRef = { ...origin, spaceID: 'space-2' };
    const { harness, reads } = await heldCanonicalizationWithRetainedChoice(
      splitModeChapters(),
      origin,
    );

    await harness.navigateByUrl(
      chapterUrl(destination, 'split', 'explore'),
      WalkthroughPageComponent,
    );
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(pageOf(harness).state.phase()).toBe('ready');
    });

    expectSettledDestination(harness, destination, 'explore', 'e1');
    const resolved = pageOf(harness).state.resolvedProject();
    expect(resolved?.spaceID).toBe('space-2');
    expect(read).toHaveBeenCalledTimes(reads + 1);
    expect(read.mock.calls.at(-1)?.[0]?.project).toEqual(destination);
  });

  it('does not carry a retained presentation across an absent-versus-explicit transport difference', async () => {
    const destination: IProjectRef = {
      ...DECLARING,
      projectApi: 'cloud',
      branch: 'main',
    };
    const { harness, reads } =
      await heldCanonicalizationWithRetainedChoice(splitModeChapters());

    await harness.navigateByUrl(
      chapterUrl(destination, 'split', 'explore'),
      WalkthroughPageComponent,
    );
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(pageOf(harness).state.phase()).toBe('ready');
    });

    expectSettledDestination(harness, destination, 'explore', 'e1');
    const resolved = pageOf(harness).state.resolvedProject();
    expect(resolved?.projectApi).toBe('cloud');
    expect(resolved?.branch).toBe('main');
    expect(read).toHaveBeenCalledTimes(reads + 1);
  });

  it('does not carry a retained presentation into another chapter', async () => {
    read.mockResolvedValue(
      readResult(declarationBytes({ chapters: formerIdChapters() })),
    );
    const deferral = deferNavigationTo(
      chapterUrl(DECLARING, 'alpha', 'guided'),
    );
    const { harness } = await enter(
      chapterUrl(DECLARING, 'alpha-old', 'guided'),
    );
    await deferral.whenHeld;
    const reads = read.mock.calls.length;

    await harness.navigateByUrl(
      chapterUrl(DECLARING, 'alpha-old', 'explore'),
      WalkthroughPageComponent,
    );
    await harness.navigateByUrl(
      chapterUrl(DECLARING, 'beta-old', 'guided'),
      WalkthroughPageComponent,
    );
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(pageOf(harness).state.phase()).toBe('ready');
    });

    const settled = pageOf(harness);
    expect(routerOf().url).toBe(chapterUrl(DECLARING, 'beta', 'guided'));
    expect(settled.state.chapter()?.id).toBe('beta');
    expect(settled.state.mode()).toBe('guided');
    expect(settled.state.cursorStepId()).toBe('b1');
    expect(pointerMode()).toBe('guided');
    // The beta load and its former-id canonicalization reload, nothing else.
    expect(read).toHaveBeenCalledTimes(reads + 2);
  });

  it('drops a retained presentation when the principal changes during a held canonicalization', async () => {
    read.mockResolvedValue(
      readResult(declarationBytes({ chapters: formerIdChapters() })),
    );
    const deferral = deferNavigationTo(
      chapterUrl(DECLARING, 'alpha', 'guided'),
    );
    const { harness } = await enter(
      chapterUrl(DECLARING, 'alpha-old', 'guided'),
    );
    await deferral.whenHeld;
    const reads = read.mock.calls.length;

    await harness.navigateByUrl(
      chapterUrl(DECLARING, 'alpha-old', 'explore'),
      WalkthroughPageComponent,
    );

    signInAs('user-a');
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(pageOf(harness).state.identity()).toBe('user:user-a');
      expect(pageOf(harness).state.phase()).toBe('ready');
    });
    expect(pageOf(harness).state.mode()).toBe('explore');
    expect(pointerMode()).toBe('explore');

    await deferral.release();
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(pageOf(harness).state.phase()).toBe('ready');
    });

    const settled = pageOf(harness);
    expect(routerOf().url).toBe(chapterUrl(DECLARING, 'alpha', 'guided'));
    // The reload's own address owns the mode; the pre-switch Guided value was
    // retained under the previous principal and never carries.
    expect(settled.state.mode()).toBe('guided');
    expect(settled.state.cursorStepId()).toBe('a1');
    expect(settled.state.identity()).toBe('user:user-a');
    expect(pointerMode()).toBe('guided');
    expect(read).toHaveBeenCalledTimes(reads + 2);
  });

  it('drops a retained presentation on a same-uid credential authority change', async () => {
    read.mockResolvedValue(
      readResult(declarationBytes({ chapters: formerIdChapters() })),
    );
    const deferral = deferNavigationTo(
      chapterUrl(DECLARING, 'alpha', 'guided'),
    );
    const { harness } = await enter(
      chapterUrl(DECLARING, 'alpha-old', 'guided'),
    );
    await deferral.whenHeld;
    const reads = read.mock.calls.length;

    await harness.navigateByUrl(
      chapterUrl(DECLARING, 'alpha-old', 'explore'),
      WalkthroughPageComponent,
    );

    globalThis.dispatchEvent(new Event(GITHUB_AUTHORITY_CHANGED_EVENT));
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(pageOf(harness).state.phase()).toBe('ready');
      // The credential reload re-reads, and its former-id address then
      // canonicalizes once; the credential event adds no other read.
      expect(read).toHaveBeenCalledTimes(reads + 2);
    });
    expect(pageOf(harness).state.mode()).toBe('explore');

    await deferral.release();
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(pageOf(harness).state.phase()).toBe('ready');
    });

    const settled = pageOf(harness);
    expect(routerOf().url).toBe(chapterUrl(DECLARING, 'alpha', 'guided'));
    expect(settled.state.mode()).toBe('guided');
    expect(settled.state.cursorStepId()).toBe('a1');
    expect(pointerMode()).toBe('guided');
    // The release itself is a presentation-only navigation: no further read.
    expect(read).toHaveBeenCalledTimes(reads + 2);
  });

  it('never resurrects a held canonicalization after the page is suspended', async () => {
    read.mockResolvedValue(
      readResult(declarationBytes({ chapters: splitModeChapters() })),
    );
    const deferral = deferNavigationTo(
      chapterUrl(DECLARING, 'split', 'guided'),
    );
    const { harness, page } = await enter(
      chapterUrl(DECLARING, 'split-old', 'guided'),
    );
    await deferral.whenHeld;
    const reads = read.mock.calls.length;

    await harness.navigateByUrl(
      chapterUrl(DECLARING, 'split-old', 'explore'),
      WalkthroughPageComponent,
    );
    page.state.suspend();
    harness.detectChanges();
    expect(page.state.phase()).toBe('loading');
    expect(page.state.declaration()).toBeUndefined();

    await deferral.release();
    await new Promise((resolve) => setTimeout(resolve, 0));
    harness.detectChanges();

    expect(read).toHaveBeenCalledTimes(reads);
    expect(page.state.phase()).toBe('loading');
    expect(page.state.declaration()).toBeUndefined();
    expect(page.state.access()).toBeUndefined();
    expect(page.state.resolvedProject()).toBeUndefined();
    expect(page.state.mode()).toBe('explore');
  });

  it('does not relabel a newer project context when the superseded navigation completes', async () => {
    const bytes = declarationBytes({ chapters: splitModeChapters() });
    read.mockImplementation(async (request: { project: IProjectRef }) =>
      readResult(bytes, request.project),
    );
    const deferral = deferNavigationTo(
      chapterUrl(DECLARING, 'split', 'explore'),
    );
    const { harness } = await enter(
      withQuery(
        projectPageHref(DECLARING, ['walkthrough', 'tour', 'split']),
        'mode=bogus',
      ),
    );
    await deferral.whenHeld;
    await harness.navigateByUrl(
      chapterUrl(DECLARING, 'split', 'guided'),
      WalkthroughPageComponent,
    );

    const other: IProjectRef = {
      storeId: 'github.com',
      projectId: 'other@datatug',
    };
    await harness.navigateByUrl(
      chapterUrl(other, 'split', 'explore'),
      WalkthroughPageComponent,
    );
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(pageOf(harness).state.phase()).toBe('ready');
    });
    expectSettledDestination(harness, other, 'explore', 'e1');

    // The superseded canonicalization completes only after the newer context:
    // it may open its own address, but never restore the old carry into it.
    await deferral.release();
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(pageOf(harness).state.phase()).toBe('ready');
    });

    expectSettledDestination(harness, DECLARING, 'explore', 'e1');
  });

  it('does not carry a pending presentation into a different source', async () => {
    const bytes = declarationBytes({ chapters: splitModeChapters() });
    const pending = deferReads();
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(
      chapterUrl(DECLARING, 'split', 'guided'),
      WalkthroughPageComponent,
    );
    const page = pageOf(harness);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));

    // A query-only Explore change is retained for the admitted load...
    await harness.navigateByUrl(
      chapterUrl(DECLARING, 'split', 'explore'),
      WalkthroughPageComponent,
    );
    expect(read).toHaveBeenCalledTimes(1);

    // ...but a real source change must drop it and obey its own address mode.
    await harness.navigateByUrl(
      withQuery(
        chapterUrl(DECLARING, 'split', 'guided'),
        'projectApi=cloud&branch=main',
      ),
      WalkthroughPageComponent,
    );
    expect(read).toHaveBeenCalledTimes(2);

    pending[0]?.resolve(readResult(bytes));
    pending[1]?.resolve(readResult(bytes));
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(page.state.phase()).toBe('ready');
    });

    expect(page.state.mode()).toBe('guided');
    expect(routerOf().url).toContain('projectApi=cloud');
    expect(routerOf().url).toContain('mode=guided');
  });

  it('reloads private context for an authenticated user A → user B switch', async () => {
    signInAs('user-a');
    const { harness, page } = await open(chapterUrl(DECLARING, 'follow'));
    expect(page.state.identity()).toBe('user:user-a');
    expect(page.state.access()?.kind).toBe('allowed');
    expect(read).toHaveBeenCalledTimes(1);
    expect(readinessCheck).toHaveBeenCalledTimes(1);

    readinessCheck.mockResolvedValue({ kind: 'missing' });
    signInAs('user-b');
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(page.state.identity()).toBe('user:user-b');
      expect(page.state.readiness()).toEqual({ kind: 'missing' });
    });
    expect(read).toHaveBeenCalledTimes(2);
    expect(readinessCheck).toHaveBeenCalledTimes(2);
    expect(page.state.access()?.kind).toBe('allowed');
  });

  it('fences and reloads on a same-uid credential authority change', async () => {
    signInAs('user-a');
    const { harness, page } = await open(chapterUrl(DECLARING, 'follow'));
    expect(read).toHaveBeenCalledTimes(1);

    globalThis.dispatchEvent(new Event(GITHUB_AUTHORITY_CHANGED_EVENT));
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(read).toHaveBeenCalledTimes(2);
      expect(page.state.access()?.kind).toBe('allowed');
    });
    expect(page.state.identity()).toBe('user:user-a');
    expect(readinessCheck).toHaveBeenCalledTimes(2);
  });

  it('clears and fences a pending source read when the user signs out', async () => {
    signInAs('user-a');
    let resolveFirst: (value: unknown) => void = () => undefined;
    let firstSignal: AbortSignal | undefined;
    read.mockImplementationOnce((request: { signal?: AbortSignal }) => {
      firstSignal = request.signal;
      return new Promise((resolve) => (resolveFirst = resolve));
    });

    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(
      chapterUrl(DECLARING, 'follow'),
      WalkthroughPageComponent,
    );
    const page = pageOf(harness);
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1));

    signOut();
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(page.state.access()?.kind).toBe('sign-in');
    });
    expect(firstSignal?.aborted).toBe(true);
    harness.detectChanges();
    expect((harness.fixture.nativeElement as HTMLElement).innerHTML).toContain(
      'Sign in to follow this customer.',
    );

    resolveFirst(readResult());
    await Promise.resolve();
    await Promise.resolve();
    expect(page.state.access()?.kind).toBe('sign-in');
    expect(page.state.identity()).toBe('anonymous');
  });

  it('fences and clears a pending readiness answer on sign-out after admission', async () => {
    signInAs('user-a');
    let resolveReadiness: (value: unknown) => void = () => undefined;
    readinessCheck.mockImplementationOnce(
      () => new Promise((resolve) => (resolveReadiness = resolve)),
    );

    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(
      chapterUrl(DECLARING, 'follow'),
      WalkthroughPageComponent,
    );
    const page = pageOf(harness);
    await vi.waitFor(() => expect(readinessCheck).toHaveBeenCalledTimes(1));
    expect(page.state.access()?.kind).toBe('allowed');

    signOut();
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(page.state.access()?.kind).toBe('sign-in');
    });
    resolveReadiness({ kind: 'exists' });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(page.state.access()?.kind).toBe('sign-in');
    expect(page.state.readiness()).toBeUndefined();
    expect(readinessCheck).toHaveBeenCalledTimes(1);
  });

  it('clears a pending readiness answer on a same-uid credential refusal', async () => {
    signInAs('user-a');
    let resolveReadiness: (value: unknown) => void = () => undefined;
    readinessCheck.mockImplementationOnce(
      () => new Promise((resolve) => (resolveReadiness = resolve)),
    );

    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(
      chapterUrl(DECLARING, 'follow'),
      WalkthroughPageComponent,
    );
    const page = pageOf(harness);
    await vi.waitFor(() => expect(readinessCheck).toHaveBeenCalledTimes(1));

    globalThis.dispatchEvent(new Event(GITHUB_AUTHORITY_CHANGED_EVENT));
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(readinessCheck).toHaveBeenCalledTimes(2);
      expect(page.state.access()?.kind).toBe('allowed');
    });
    resolveReadiness({ kind: 'missing' });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(page.state.readiness()).toEqual({ kind: 'exists' });
    expect(page.state.readinessNotice()).toBeUndefined();
    expect(page.state.identity()).toBe('user:user-a');
  });

  it('keeps the admitted chapter across an Ionic cached leave and does not ghost-reload the same reentry', async () => {
    signInAs('user-a');
    const { harness, page } = await open(chapterUrl(DECLARING, 'follow'));
    const calls = read.mock.calls.length;

    // Ionic hides (but does not destroy) the page when a same-project target
    // route takes over: the root session stays admitted.
    page.ionViewDidLeave();
    harness.detectChanges();
    expect(page.state.chapter()?.id).toBe('follow');
    expect(page.state.access()?.kind).toBe('allowed');
    expect(page.state.identity()).toBe('user:user-a');

    // Re-entering the very same address is the same admission, not a ghost read.
    page.ionViewWillEnter();
    await new Promise((resolve) => setTimeout(resolve, 0));
    harness.detectChanges();
    expect(read).toHaveBeenCalledTimes(calls);
    expect(page.state.chapter()?.id).toBe('follow');
    expect(page.state.access()?.kind).toBe('allowed');
  });

  it('observes an identity change in the root owner while the page is hidden', async () => {
    signInAs('user-a');
    const { harness, page } = await open(chapterUrl(DECLARING, 'follow'));
    const calls = read.mock.calls.length;

    page.ionViewDidLeave();
    signInAs('user-b');
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(page.state.identity()).toBe('user:user-b');
      expect(page.state.access()?.kind).toBe('allowed');
    });
    expect(read.mock.calls.length).toBeGreaterThan(calls);
    expect(page.state.chapter()?.id).toBe('follow');
  });

  it('suspends an explicitly suspended session with no fetch, then reenters fresh', async () => {
    signInAs('user-a');
    const { harness, page } = await open(chapterUrl(DECLARING, 'follow'));
    const calls = read.mock.calls.length;

    page.state.suspend();
    harness.detectChanges();
    const html = (): string =>
      (harness.fixture.nativeElement as HTMLElement).innerHTML ?? '';
    expect(html()).not.toContain('Follow the customer');
    expect(page.state.declaration()).toBeUndefined();
    expect(page.state.access()).toBeUndefined();
    expect(page.state.readiness()).toBeUndefined();

    signInAs('user-b');
    globalThis.dispatchEvent(new Event(GITHUB_AUTHORITY_CHANGED_EVENT));
    await new Promise((resolve) => setTimeout(resolve, 0));
    harness.detectChanges();

    expect(read).toHaveBeenCalledTimes(calls);
    expect(html()).not.toContain('Follow the customer');
    expect(page.state.declaration()).toBeUndefined();
    expect(page.state.access()).toBeUndefined();

    page.state.reenter();
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(page.state.access()?.kind).toBe('allowed');
    });
    expect(page.state.identity()).toBe('user:user-b');
    expect(read.mock.calls.length).toBeGreaterThan(calls);
    expect(html()).toContain('Follow the customer');
  });

  it('keeps the root owner listening after the page dies, and destroy removes its listeners', async () => {
    const { harness } = await open(chapterUrl(DECLARING, 'find'));
    const page = pageOf(harness);
    const calls = read.mock.calls.length;

    harness.fixture.destroy();
    globalThis.dispatchEvent(new Event(GITHUB_AUTHORITY_CHANGED_EVENT));
    await new Promise((resolve) => setTimeout(resolve, 0));
    // The root owner observes the credential authority even though the page
    // that once bound it is gone.
    expect(read.mock.calls.length).toBeGreaterThan(calls);

    const afterPageDeath = read.mock.calls.length;
    page.state.destroy();
    globalThis.dispatchEvent(new Event(GITHUB_AUTHORITY_CHANGED_EVENT));
    globalThis.dispatchEvent(new Event(GITHUB_SIGNED_OUT_EVENT));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(read).toHaveBeenCalledTimes(afterPageDeath);
  });

  it('asks an anonymous visitor to sign in before any training-copy owner call', async () => {
    const { harness, page } = await open(chapterUrl(DECLARING, 'gated'));

    expect(page.state.access()).toEqual({
      kind: 'sign-in',
      reason: 'Copy the project to practice.',
    });
    expect(resolveCopy).not.toHaveBeenCalled();
    await page.state.requestTrainingCopy();
    expect(requestCopy).not.toHaveBeenCalled();
    expect(readinessCheck).not.toHaveBeenCalled();
    harness.detectChanges();
    expect(
      harness.fixture.nativeElement.querySelector(
        '[data-testid="walkthrough-access-signin"]',
      ),
    ).toBeTruthy();

    signInAs('user-a');
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(page.state.access()?.kind).toBe('training-copy');
    });
    expect(resolveCopy).toHaveBeenCalledTimes(1);
  });

  it('ignores a direct copy request outside an admitted training-copy context', async () => {
    signInAs('user-a');
    const { page } = await open(chapterUrl(DECLARING, 'find'));
    await page.state.requestTrainingCopy();
    expect(requestCopy).not.toHaveBeenCalled();

    page.ionViewDidLeave();
    await page.state.requestTrainingCopy();
    expect(requestCopy).not.toHaveBeenCalled();
  });

  it('resolves a fresh Guided base URL to the first unfinished chapter', async () => {
    read.mockResolvedValue(
      readResult(declarationBytes({ chapters: twoStepChapters() })),
    );

    const root = await open(withQuery(indexUrl(DECLARING), 'mode=guided'));
    expect(routerOf().url).toBe(chapterUrl(DECLARING, 'alpha', 'guided'));
    expect(root.page.state.mode()).toBe('guided');
    expect(root.page.state.cursorStepId()).toBe('a1');
  });

  it('opens a Guided base URL at the chapter owning the stored cursor, independently of the active pointer', async () => {
    const bytes = declarationBytes({ chapters: twoStepChapters() });
    read.mockResolvedValue(readResult(bytes));
    const revision = revisionOf(bytes);
    const stepIds = ['a1', 'a2', 'b1', 'b2', 'e1'];
    const seed = store.openProgress({
      declaringProject: DECLARING,
      walkthroughId: 'tour',
      revision,
      stepIds,
    });
    seed.moveTo('b1');

    // No active pointer at all: the retained cursor alone selects beta even
    // though declaration order would open the still-unfinished alpha chapter.
    const absent = await open(withQuery(indexUrl(DECLARING), 'mode=guided'));
    expect(routerOf().url).toBe(chapterUrl(DECLARING, 'beta', 'guided'));
    expect(absent.page.state.cursorStepId()).toBe('b1');
    expect(
      store.openProgress({
        declaringProject: DECLARING,
        walkthroughId: 'tour',
        revision,
        stepIds,
      }).progress.completed,
    ).toEqual([]); // alpha/a1 is still pending, so it is not the fallback here.

    // A pointer naming another walkthrough must not replace the cursor.
    TestBed.resetTestingModule();
    configureTestBed();
    store.writeActivePointer({
      declaringProject: DECLARING,
      walkthroughId: 'other-tour',
      chapterId: 'alpha',
      mode: 'guided',
      resolvedProject: DECLARING,
    });
    const other = await open(withQuery(indexUrl(DECLARING), 'mode=guided'));
    expect(routerOf().url).toBe(chapterUrl(DECLARING, 'beta', 'guided'));
    expect(other.page.state.cursorStepId()).toBe('b1');

    // A stale pointer chapter for this walkthrough must not replace the cursor.
    TestBed.resetTestingModule();
    configureTestBed();
    store.writeActivePointer({
      declaringProject: DECLARING,
      walkthroughId: 'tour',
      chapterId: 'alpha',
      mode: 'guided',
      resolvedProject: DECLARING,
    });
    const stale = await open(withQuery(indexUrl(DECLARING), 'mode=guided'));
    expect(routerOf().url).toBe(chapterUrl(DECLARING, 'beta', 'guided'));
    expect(stale.page.state.cursorStepId()).toBe('b1');

    // Opening the entry never rewrote the retained cursor or another chapter.
    expect(
      store.openProgress({
        declaringProject: DECLARING,
        walkthroughId: 'tour',
        revision,
        stepIds,
      }).progress.cursor,
    ).toBe('b1');
  });

  it('falls back to the first unconsumed Guided step for an explore-only cursor', async () => {
    const bytes = declarationBytes({ chapters: twoStepChapters() });
    read.mockResolvedValue(readResult(bytes));
    const revision = revisionOf(bytes);
    const stepIds = ['a1', 'a2', 'b1', 'b2', 'e1'];
    const seed = store.openProgress({
      declaringProject: DECLARING,
      walkthroughId: 'tour',
      revision,
      stepIds,
    });
    seed.moveTo('e1');

    const { page } = await open(withQuery(indexUrl(DECLARING), 'mode=guided'));
    expect(routerOf().url).toBe(chapterUrl(DECLARING, 'alpha', 'guided'));
    expect(page.state.mode()).toBe('guided');
    expect(page.state.cursorStepId()).toBe('a1');
    expect(
      store.openProgress({
        declaringProject: DECLARING,
        walkthroughId: 'tour',
        revision,
        stepIds,
      }).progress.cursor,
    ).toBe('e1');
  });

  it('shows the honest all-consumed terminal when no eligible Guided cursor remains', async () => {
    const bytes = declarationBytes({ chapters: twoStepChapters() });
    read.mockResolvedValue(readResult(bytes));
    const revision = revisionOf(bytes);
    const stepIds = ['a1', 'a2', 'b1', 'b2', 'e1'];
    const progress = store.openProgress({
      declaringProject: DECLARING,
      walkthroughId: 'tour',
      revision,
      stepIds,
    });
    // The only stored cursor is explore-only, so no eligible Guided cursor
    // exists and every Guided step is already completed.
    progress.moveTo('e1');
    progress.complete('a1');
    progress.complete('a2');
    progress.complete('b1');
    progress.complete('b2');

    const { harness, page } = await open(
      withQuery(indexUrl(DECLARING), 'mode=guided'),
    );
    expect(routerOf().url).toBe(chapterUrl(DECLARING, 'alpha', 'guided'));
    expect(page.state.cursorStepId()).toBe('');
    expect(page.state.terminal()).toBe('complete');
    harness.detectChanges();
    expect((harness.fixture.nativeElement as HTMLElement).innerHTML).toContain(
      'All steps in this mode are completed.',
    );

    const reopened = store.openProgress({
      declaringProject: DECLARING,
      walkthroughId: 'tour',
      revision,
      stepIds,
    });
    expect(reopened.progress.cursor).toBe('e1');
    expect(reopened.progress.completed).toEqual(['a1', 'a2', 'b1', 'b2']);
  });

  it('shows an honest all-consumed (not complete) terminal for skipped Guided steps', async () => {
    const bytes = declarationBytes({ chapters: twoStepChapters() });
    read.mockResolvedValue(readResult(bytes));
    const revision = revisionOf(bytes);
    const stepIds = ['a1', 'a2', 'b1', 'b2', 'e1'];
    const progress = store.openProgress({
      declaringProject: DECLARING,
      walkthroughId: 'tour',
      revision,
      stepIds,
    });
    progress.moveTo('e1');
    progress.skip('a1');
    progress.skip('a2');
    progress.skip('b1');
    progress.skip('b2');

    const { harness, page } = await open(
      withQuery(indexUrl(DECLARING), 'mode=guided'),
    );
    expect(routerOf().url).toBe(chapterUrl(DECLARING, 'alpha', 'guided'));
    expect(page.state.cursorStepId()).toBe('');
    expect(page.state.terminal()).toBe('consumed');
    harness.detectChanges();
    expect((harness.fixture.nativeElement as HTMLElement).innerHTML).toContain(
      'skipped steps are not completed',
    );
  });

  it('skips a chapter without guided steps at a Guided base URL', async () => {
    read.mockResolvedValue(
      readResult(declarationBytes({ chapters: twoStepChapters(true) })),
    );
    const { page } = await open(withQuery(indexUrl(DECLARING), 'mode=guided'));
    expect(routerOf().url).toBe(chapterUrl(DECLARING, 'alpha', 'guided'));
    expect(page.state.chapter()?.id).toBe('alpha');
  });

  it('preserves an explicit completed or skipped stored cursor in a named chapter', async () => {
    const bytes = declarationBytes({ chapters: twoStepChapters() });
    read.mockResolvedValue(readResult(bytes));
    const revision = revisionOf(bytes);
    const stepIds = ['a1', 'a2', 'b1', 'b2', 'e1'];

    const completed = store.openProgress({
      declaringProject: DECLARING,
      walkthroughId: 'tour',
      revision,
      stepIds,
    });
    completed.moveTo('a1');
    completed.complete('a1');

    const first = await open(chapterUrl(DECLARING, 'alpha', 'guided'));
    // The stored cursor on the completed entry step is preserved: completion
    // never silently advances past an explicit revisit position.
    expect(first.page.state.cursorStepId()).toBe('a1');
    expect(
      first.page.state.steps().find((row) => row.step.id === 'a1')?.status,
    ).toBe('complete');
    expect(first.page.state.terminal()).toBeUndefined();

    completed.moveTo('a2');
    completed.skip('a2');
    await first.page.state.load();
    await vi.waitFor(() => {
      first.harness.detectChanges();
      expect(first.page.state.phase()).toBe('ready');
    });
    // a1 is completed and a2 skipped with the cursor on a2: the chapter is
    // consumed, not complete, and the explicit skipped cursor is preserved.
    expect(first.page.state.cursorStepId()).toBe('a2');
    expect(first.page.state.terminal()).toBe('consumed');
    const row = first.page.state
      .chapters()
      .find((item) => item.chapter.id === 'alpha');
    expect(row?.status).not.toBe('complete');
    expect(
      first.page.state.steps().find((item) => item.step.id === 'a2')?.status,
    ).toBe('skipped');
    first.harness.detectChanges();
    expect(
      (first.harness.fixture.nativeElement as HTMLElement).innerHTML,
    ).toContain('Skipped');
  });

  it('keeps terminal completion mode-appropriate', async () => {
    const bytes = declarationBytes({
      chapters: [
        {
          id: 'mixed',
          title: 'Mixed modes',
          why: 'Mixed.',
          steps: [step('g1', ['guided']), step('e1', ['explore'])],
        },
      ],
    });
    read.mockResolvedValue(readResult(bytes));
    const progress = store.openProgress({
      declaringProject: DECLARING,
      walkthroughId: 'tour',
      revision: revisionOf(bytes),
      stepIds: ['g1', 'e1'],
    });
    progress.complete('g1');

    const { page } = await open(chapterUrl(DECLARING, 'mixed', 'guided'));
    expect(page.state.terminal()).toBe('complete');
    page.state.setMode('explore');
    await vi.waitFor(() => expect(page.state.mode()).toBe('explore'));
    expect(page.state.terminal()).toBeUndefined();
    expect(page.state.steps().find((row) => row.step.id === 'e1')?.status).toBe(
      'pending',
    );
  });

  it('falls back to Explore when a named chapter excludes Guided mode', async () => {
    const bytes = declarationBytes({ chapters: twoStepChapters() });
    read.mockResolvedValue(readResult(bytes));
    store.openProgress({
      declaringProject: DECLARING,
      walkthroughId: 'tour',
      revision: revisionOf(bytes),
      stepIds: ['a1', 'a2', 'b1', 'b2', 'e1'],
    });

    const { page } = await open(
      chapterUrl(DECLARING, 'explore-only', 'guided'),
    );
    expect(page.state.mode()).toBe('explore');
    expect(page.state.cursorStepId()).toBe('e1');
    expect(routerOf().url).toBe(
      chapterUrl(DECLARING, 'explore-only', 'explore'),
    );
  });

  it('resolves a former chapter id and refuses a missing chapter at a Guided base URL', async () => {
    read.mockResolvedValue(
      readResult(declarationBytes({ chapters: twoStepChapters() })),
    );
    const former = await open(chapterUrl(DECLARING, 'alpha-old', 'guided'));
    expect(former.page.state.chapter()?.id).toBe('alpha');
    expect(routerOf().url).toBe(chapterUrl(DECLARING, 'alpha', 'guided'));

    await former.harness.navigateByUrl(
      chapterUrl(DECLARING, 'missing', 'guided'),
      WalkthroughPageComponent,
    );
    const missing = pageOf(former.harness);
    await vi.waitFor(() => {
      former.harness.detectChanges();
      expect(missing.state.phase()).toBe('error');
    });
    expect(missing.state.failure()).toMatchObject({
      kind: 'chapter-not-found',
      chapterId: 'missing',
    });
    expect(missing.state.access()).toBeUndefined();
  });

  it('keeps completed progress through a /1 revision migration and re-derives the cursor', async () => {
    const firstBytes = declarationBytes({ chapters: twoStepChapters() });
    const firstRevision = revisionOf(firstBytes);
    const seed = store.openProgress({
      declaringProject: DECLARING,
      walkthroughId: 'tour',
      revision: firstRevision,
      stepIds: ['a1', 'a2', 'b1', 'b2', 'e1'],
    });
    seed.complete('a1');
    seed.moveTo('b2');

    const migratedBytes = declarationBytes({
      title: 'Migrated title',
      chapters: twoStepChapters(),
    });
    read.mockResolvedValue(readResult(migratedBytes));
    const { page } = await open(chapterUrl(DECLARING, 'alpha', 'guided'));

    expect(page.state.declaration()?.title).toBe('Migrated title');
    expect(page.state.cursorStepId()).toBe('a2');
    const reopened = store.openProgress({
      declaringProject: DECLARING,
      walkthroughId: 'tour',
      revision: revisionOf(migratedBytes),
      stepIds: ['a1', 'a2', 'b1', 'b2', 'e1'],
    });
    expect(reopened.progress.completed).toEqual(['a1']);
    expect(reopened.progress.cursor).toBe('a2');
    expect(reopened.openResult.status).toBe('restored');
  });

  it('presents an honest all-consumed terminal without navigating', async () => {
    const bytes = declarationBytes({ chapters: twoStepChapters() });
    read.mockResolvedValue(readResult(bytes));
    const progress = store.openProgress({
      declaringProject: DECLARING,
      walkthroughId: 'tour',
      revision: revisionOf(bytes),
      stepIds: ['a1', 'a2', 'b1', 'b2', 'e1'],
    });
    // The cursor is outside alpha, so no eligible cursor remains in this
    // chapter and the all-consumed fallback is the honest empty cursor.
    progress.moveTo('b1');
    progress.complete('a1');
    progress.complete('a2');

    const { harness, page } = await open(
      chapterUrl(DECLARING, 'alpha', 'guided'),
    );
    expect(routerOf().url).toBe(chapterUrl(DECLARING, 'alpha', 'guided'));
    expect(page.state.cursorStepId()).toBe('');
    expect(page.state.terminal()).toBe('complete');
    harness.detectChanges();
    const text = (harness.fixture.nativeElement as HTMLElement).innerHTML ?? '';
    expect(text).toContain('All steps in this mode are completed.');

    TestBed.resetTestingModule();
    configureTestBed();
    const consumed = store.openProgress({
      declaringProject: DECLARING,
      walkthroughId: 'tour',
      revision: revisionOf(bytes),
      stepIds: ['a1', 'a2', 'b1', 'b2', 'e1'],
    });
    consumed.moveTo('b1');
    consumed.skip('a1');
    consumed.skip('a2');

    const skipped = await open(chapterUrl(DECLARING, 'alpha', 'guided'));
    expect(skipped.page.state.cursorStepId()).toBe('');
    expect(skipped.page.state.terminal()).toBe('consumed');
    skipped.harness.detectChanges();
    expect(
      (skipped.harness.fixture.nativeElement as HTMLElement).innerHTML,
    ).toContain('skipped steps are not completed');
  });

  it('renders honest all-skipped, mixed and all-completed index rows', async () => {
    const bytes = declarationBytes();
    read.mockResolvedValue(readResult(bytes));
    const revision = revisionOf(bytes);
    const stepIds = ['pick', 'open', 'copy-step', 'next-step'];

    const allSkipped = store.openProgress({
      declaringProject: DECLARING,
      walkthroughId: 'tour',
      revision,
      stepIds,
    });
    for (const id of stepIds) allSkipped.skip(id);
    const skippedIndex = await open(indexUrl(DECLARING));
    expect(skippedIndex.page.state.chapters().map((row) => row.status)).toEqual(
      ['in-progress', 'in-progress', 'in-progress', 'in-progress'],
    );
    skippedIndex.harness.detectChanges();
    const skippedText =
      (skippedIndex.harness.fixture.nativeElement as HTMLElement).innerHTML ??
      '';
    expect(skippedText).not.toContain('Complete');
    expect(skippedText).toContain('No steps completed');

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter(ROUTES),
        { provide: WalkthroughSourceReaderService, useValue: { read } },
        {
          provide: WalkthroughReadinessService,
          useValue: { check: readinessCheck },
        },
        {
          provide: WALKTHROUGH_TRAINING_COPY,
          useValue: { resolve: resolveCopy, requestCopy },
        },
        { provide: WALKTHROUGH_TAB_STORE, useValue: store },
        { provide: SneatAuthStateService, useValue: { authState: authState$ } },
      ],
    });
    const mixed = store.openProgress({
      declaringProject: DECLARING,
      walkthroughId: 'tour',
      revision,
      stepIds,
    });
    mixed.complete('pick');
    mixed.skip('next-step');
    const mixedIndex = await open(indexUrl(DECLARING));
    const follow = mixedIndex.page.state
      .chapters()
      .find((row) => row.chapter.id === 'follow');
    expect(follow).toMatchObject({
      status: 'in-progress',
      completedStepCount: 0,
      skippedStepCount: 1,
    });
    mixedIndex.harness.detectChanges();
    expect(
      (mixedIndex.harness.fixture.nativeElement as HTMLElement).innerHTML,
    ).toContain('1 skipped');

    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter(ROUTES),
        { provide: WalkthroughSourceReaderService, useValue: { read } },
        {
          provide: WalkthroughReadinessService,
          useValue: { check: readinessCheck },
        },
        {
          provide: WALKTHROUGH_TRAINING_COPY,
          useValue: { resolve: resolveCopy, requestCopy },
        },
        { provide: WALKTHROUGH_TAB_STORE, useValue: store },
        { provide: SneatAuthStateService, useValue: { authState: authState$ } },
      ],
    });
    const allCompleted = store.openProgress({
      declaringProject: DECLARING,
      walkthroughId: 'tour',
      revision,
      stepIds,
    });
    for (const id of stepIds) allCompleted.complete(id);
    const completedIndex = await open(indexUrl(DECLARING));
    expect(
      completedIndex.page.state.chapters().map((row) => row.status),
    ).toEqual(['complete', 'complete', 'complete', 'complete']);
    completedIndex.harness.detectChanges();
    expect(
      (completedIndex.harness.fixture.nativeElement as HTMLElement).innerHTML,
    ).toContain('Complete');
  });

  it('builds an IDs-only sign-in continuation and consumes its step once', async () => {
    const bytes = declarationBytes({ chapters: securedChapters() });
    read.mockResolvedValue(readResult(bytes));
    const progress = store.openProgress({
      declaringProject: DECLARING,
      walkthroughId: 'tour',
      revision: revisionOf(bytes),
      stepIds: ['i1', 's1', 's2'],
    });
    progress.moveTo('s2');

    const hostile = `${chapterUrl(
      DECLARING,
      'secured',
      'guided',
    )}&q=DROP%20TABLE&captured=secret&token=abc&referrer=https%3A%2F%2Fevil.test#fragment`;
    const { harness, page } = await open(hostile);
    expect(page.state.access()).toEqual({
      kind: 'sign-in',
      reason: 'Sign in first.',
    });
    expect(page.state.cursorStepId()).toBe('s2');

    page.state.signIn();
    await vi.waitFor(() => {
      expect(routerOf().url.startsWith('/login?')).toBe(true);
    });
    const returnTo = new URLSearchParams(routerOf().url.split('?')[1]).get(
      'returnTo',
    );
    expect(returnTo).toBe(
      withQuery(
        projectPageHref(DECLARING, ['walkthrough', 'tour', 'secured']),
        'mode=guided&step=s2',
      ),
    );
    expect(returnTo).not.toContain('q=');
    expect(returnTo).not.toContain('captured');
    expect(returnTo).not.toContain('token');
    expect(returnTo).not.toContain('referrer');
    expect(returnTo).not.toContain('%23');
    expect(returnTo).not.toContain('#');

    // Same-tab progress is retained across the sign-in round trip.
    expect(
      store.openProgress({
        declaringProject: DECLARING,
        walkthroughId: 'tour',
        revision: revisionOf(bytes),
        stepIds: ['i1', 's1', 's2'],
      }).progress.cursor,
    ).toBe('s2');

    signInAs('user-a');
    await harness.navigateByUrl(returnTo ?? '/', WalkthroughPageComponent);
    const resumed = pageOf(harness);
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(resumed.state.access()?.kind).toBe('allowed');
    });
    expect(resumed.state.cursorStepId()).toBe('s2');
    await vi.waitFor(() => {
      expect(routerOf().url).toBe(chapterUrl(DECLARING, 'secured', 'guided'));
    });
  });

  it('retains the sign-in continuation step for a revisited completed cursor', async () => {
    const bytes = declarationBytes({ chapters: securedChapters() });
    read.mockResolvedValue(readResult(bytes));
    const revision = revisionOf(bytes);
    const stepIds = ['i1', 's1', 's2'];
    const progress = store.openProgress({
      declaringProject: DECLARING,
      walkthroughId: 'tour',
      revision,
      stepIds,
    });
    progress.moveTo('s1');
    progress.complete('s1');

    const { harness, page } = await open(
      chapterUrl(DECLARING, 'secured', 'guided'),
    );
    expect(page.state.access()).toEqual({
      kind: 'sign-in',
      reason: 'Sign in first.',
    });
    // The explicit cursor on the completed step survives the access gate.
    expect(page.state.cursorStepId()).toBe('s1');

    page.state.signIn();
    await vi.waitFor(() => {
      expect(routerOf().url.startsWith('/login?')).toBe(true);
    });
    const returnTo = new URLSearchParams(routerOf().url.split('?')[1]).get(
      'returnTo',
    );
    expect(returnTo).toBe(
      withQuery(
        projectPageHref(DECLARING, ['walkthrough', 'tour', 'secured']),
        'mode=guided&step=s1',
      ),
    );

    signInAs('user-a');
    await harness.navigateByUrl(returnTo ?? '/', WalkthroughPageComponent);
    const resumed = pageOf(harness);
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(resumed.state.access()?.kind).toBe('allowed');
    });
    expect(resumed.state.cursorStepId()).toBe('s1');
  });

  it('uses the declaring project and legitimate transport in the sign-in continuation', async () => {
    const transport: IProjectRef = {
      ...DECLARING,
      projectApi: 'cloud',
      branch: 'main',
    };
    read.mockImplementation(async (request: { project: IProjectRef }) =>
      readResult(declarationBytes(), request.project),
    );
    const { page } = await open(
      withQuery(
        projectPageHref(transport, ['walkthrough', 'tour', 'follow']),
        'mode=explore',
      ),
    );
    expect(page.state.access()?.kind).toBe('sign-in');

    page.state.signIn();
    await vi.waitFor(() =>
      expect(routerOf().url.startsWith('/login?')).toBe(true),
    );
    const returnTo = new URLSearchParams(routerOf().url.split('?')[1]).get(
      'returnTo',
    );
    expect(returnTo).toBe(
      withQuery(
        projectPageHref(transport, ['walkthrough', 'tour', 'follow']),
        'mode=explore&step=open',
      ),
    );
    expect(returnTo).toContain('projectApi=cloud');
    expect(returnTo).toContain('branch=main');
  });

  it('keeps a legitimate Space project address in the sign-in continuation', async () => {
    const spaceRef: IProjectRef = {
      storeId: 'firestore',
      projectId: 'p1',
      spaceID: 'space-1',
    };
    read.mockImplementation(async (request: { project: IProjectRef }) =>
      readResult(declarationBytes(), request.project),
    );
    const { page } = await open(
      withQuery(
        projectPageHref(spaceRef, ['walkthrough', 'tour', 'follow']),
        'mode=explore',
      ),
    );
    expect(page.state.access()?.kind).toBe('sign-in');

    page.state.signIn();
    await vi.waitFor(() =>
      expect(routerOf().url.startsWith('/login?')).toBe(true),
    );
    const returnTo = new URLSearchParams(routerOf().url.split('?')[1]).get(
      'returnTo',
    );
    expect(returnTo).toContain('/space/space-1/store/firestore/project/p1/');
    expect(returnTo).toBe(
      withQuery(
        projectPageHref(spaceRef, ['walkthrough', 'tour', 'follow']),
        'mode=explore&step=open',
      ),
    );
  });

  it('renders the declared prerequisite chapter, not simply the previous chapter', async () => {
    const bytes = declarationBytes({ chapters: prerequisiteChapters() });
    read.mockResolvedValue(readResult(bytes));
    readinessCheck.mockResolvedValue({ kind: 'missing' });

    const { harness, page } = await open(chapterUrl(DECLARING, 'follow'));
    expect(page.state.prerequisiteChapter()?.id).toBe('intro');
    expect(page.state.readinessNotice()).toContain('is not in this project');
    const step = page.state.steps().find((row) => row.step.id === 'open');
    expect(step?.status).toBe('pending');
    expect(step?.blocked).toBe(true);

    harness.detectChanges();
    const readinessCard = harness.fixture.nativeElement.querySelector(
      '[data-testid="walkthrough-readiness"]',
    ) as HTMLElement | null;
    expect(readinessCard?.textContent).toContain('Intro chapter');
    const link = readinessCard?.querySelector('a') as HTMLAnchorElement | null;
    expect(link?.getAttribute('href')).toContain('/walkthrough/tour/intro');
    const text = (harness.fixture.nativeElement as HTMLElement).innerHTML ?? '';
    expect(text).toContain('Waiting for the chapter prerequisite');
    expect(text).not.toContain('Completed');
  });

  it('shows an unavailable prerequisite notice and keeps the blocked step incomplete', async () => {
    const bytes = declarationBytes({ chapters: prerequisiteChapters() });
    read.mockResolvedValue(readResult(bytes));
    readinessCheck.mockResolvedValue({
      kind: 'unavailable',
      message: 'No readiness adapter exists.',
    });

    const { harness, page } = await open(chapterUrl(DECLARING, 'follow'));
    expect(page.state.prerequisiteChapter()?.id).toBe('intro');
    harness.detectChanges();
    const text = (harness.fixture.nativeElement as HTMLElement).innerHTML ?? '';
    expect(text).toContain('No readiness adapter exists.');
    expect(text).toContain('Intro chapter');
    const readinessCard = harness.fixture.nativeElement.querySelector(
      '[data-testid="walkthrough-readiness"]',
    ) as HTMLElement | null;
    expect(readinessCard?.querySelectorAll('a').length).toBe(2);
    const blocked = page.state.steps().find((row) => row.step.id === 'open');
    expect(blocked?.status).toBe('pending');
    expect(blocked?.blocked).toBe(true);
    expect(blocked?.status).not.toBe('complete');
  });
});

describe('WalkthroughRouteCoordinator on a Space-owned (shared) project address', () => {
  it('does not read the declaration and reports the hosted original-byte owner gap', async () => {
    const readInfo = vi.fn();
    const binaryRead = vi.fn();
    const readiness = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        provideRouter(ROUTES),
        WalkthroughSourceReaderService,
        {
          provide: WalkthroughReadinessService,
          useValue: { check: readiness },
        },
        {
          provide: WALKTHROUGH_TRAINING_COPY,
          useValue: { resolve: vi.fn(), requestCopy: vi.fn() },
        },
        {
          provide: WALKTHROUGH_TAB_STORE,
          useValue: new WalkthroughStateStore(undefined),
        },
        { provide: GithubProjectReaderService, useValue: { readInfo } },
        {
          provide: GithubProjectBinaryReaderService,
          useValue: { read: binaryRead },
        },
      ],
    });
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(
      '/space/space-1/store/firestore/project/p1/walkthrough/tour/find',
      WalkthroughPageComponent,
    );
    const page = pageOf(harness);
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(page.state.phase()).toBe('error');
    });
    expect(page.state.failure()).toMatchObject({
      kind: 'source',
      reason: 'unsupported-project-store',
    });
    expect(page.state.declaringProject()).toEqual({
      storeId: 'firestore',
      projectId: 'p1',
      spaceID: 'space-1',
    });
    expect(readInfo).not.toHaveBeenCalled();
    expect(binaryRead).not.toHaveBeenCalled();
    expect(readiness).not.toHaveBeenCalled();
  });
});
