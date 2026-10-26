import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
  Router,
  provideRouter,
  type Routes,
} from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { IProjectRef } from '../core/project-context';
import { projectPageHref, withQuery } from '../nav/project-page-href';
import { githubProjectMatcher } from '../routes/github-project-routes';
import { GithubProjectBinaryReaderService } from '../services/repo/github/github-project-binary-reader.service';
import { GithubProjectReaderService } from '../services/repo/github/github-project-reader.service';
import { parseWalkthroughDeclaration } from './walkthrough-declaration';
import { WalkthroughPageComponent } from './walkthrough-page.component';
import { WalkthroughReadinessService } from './walkthrough-readiness.service';
import {
  WALKTHROUGH_TAB_STORE,
} from './walkthrough-route-coordinator';
import { WalkthroughSourceReaderService } from './walkthrough-source-reader.service';
import { WalkthroughStateStore } from './walkthrough-state';
import {
  WALKTHROUGH_TRAINING_COPY,
  type WalkthroughTrainingCopyAvailability,
} from './walkthrough-training-copy';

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
];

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
  let store: WalkthroughStateStore;

  beforeEach(() => {
    vi.clearAllMocks();
    store = new WalkthroughStateStore(undefined);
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
  });

  async function open(
    url: string,
  ): Promise<{ harness: RouterTestingHarness; page: WalkthroughPageComponent }> {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(url, WalkthroughPageComponent);
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(pageOf(harness).state.phase()).not.toBe('loading');
    });
    harness.detectChanges();
    return { harness, page: pageOf(harness) };
  }

  function routerOf(): Router {
    return TestBed.inject(Router);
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
    expect(harness.fixture.nativeElement.querySelector('[data-testid="walkthrough-chapter"]')).toBeTruthy();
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

    expect(page.state.chapters().map((row) => [row.chapter.id, row.status])).toEqual([
      ['find', 'complete'],
      ['follow', 'not-started'],
      ['gated', 'not-started'],
      ['next', 'not-started'],
    ]);
    expect(page.state.access()).toBeUndefined();
    expect(readinessCheck).not.toHaveBeenCalled();
    expect(harness.fixture.nativeElement.querySelector('[data-testid="walkthrough-index"]')).toBeTruthy();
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

    await page.state.setSignedIn(true);
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(page.state.access()?.kind).toBe('allowed');
    });

    expect(readinessCheck).toHaveBeenCalledTimes(1);
    expect(readinessCheck).toHaveBeenCalledWith(
      expect.objectContaining({
        resolvedProject: DECLARING,
        readiness: { kind: 'asset-exists', support: 'supported', asset: 'board', id: 'b1' },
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
    const { harness, page } = await open(chapterUrl(DECLARING, 'find', 'guided'));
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
    resolveCopy.mockImplementation(async (): Promise<WalkthroughTrainingCopyAvailability> =>
      ready ? { kind: 'ready', resolvedProject: COPY } : { kind: 'none' },
    );
    requestCopy.mockImplementation(async () => {
      ready = true;
      return { kind: 'ready', resolvedProject: COPY };
    });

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
    await harness.navigateByUrl(chapterUrl(COPY, 'gated'), WalkthroughPageComponent);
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
  });

  it('fences a late declaration answer of an older load', async () => {
    const { page } = await open(chapterUrl(DECLARING, 'find'));
    const pending: Array<{
      resolve: (value: unknown) => void;
      signal?: AbortSignal;
    }> = [];
    read.mockImplementation(
      (request: { signal?: AbortSignal }) =>
        new Promise((resolve) => pending.push({ resolve, signal: request.signal })),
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
    void page.state.setSignedIn(true);
    await vi.waitFor(() => expect(readinessCheck).toHaveBeenCalledTimes(1));
    await page.state.setSignedIn(false);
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
        { provide: WalkthroughReadinessService, useValue: { check: readinessCheck } },
        { provide: WALKTHROUGH_TRAINING_COPY, useValue: { resolve: resolveCopy, requestCopy } },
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
        { provide: WalkthroughReadinessService, useValue: { check: readiness } },
        {
          provide: WALKTHROUGH_TRAINING_COPY,
          useValue: { resolve: vi.fn(), requestCopy: vi.fn() },
        },
        { provide: WALKTHROUGH_TAB_STORE, useValue: new WalkthroughStateStore(undefined) },
        { provide: GithubProjectReaderService, useValue: { readInfo } },
        { provide: GithubProjectBinaryReaderService, useValue: { read: binaryRead } },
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
