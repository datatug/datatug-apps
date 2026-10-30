import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { signal } from '@angular/core';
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
import { of } from 'rxjs';
import type { IProjectRef } from '../core/project-context';
import type {
  WalkthroughChapter,
  WalkthroughDeclaration,
} from './walkthrough-contract';
import { WalkthroughPageComponent } from './walkthrough-page.component';
import {
  WalkthroughRouteCoordinator,
  type WalkthroughChapterRow,
  type WalkthroughStepRow,
} from './walkthrough-route-coordinator';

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

const REF: IProjectRef = { storeId: 'github.com', projectId: 'demo@datatug' };

function stepRow(options: {
  readonly id: string;
  readonly title: string;
  readonly modes?: readonly string[];
  readonly needs?: string;
  readonly status?: WalkthroughStepRow['status'];
  readonly next?: boolean;
  readonly blocked?: boolean;
  readonly needsNewer?: boolean;
}): WalkthroughStepRow {
  return {
    step: {
      id: options.id,
      title: options.title,
      why: `${options.title} why`,
      hint: '',
      modes: options.modes ?? ['explore'],
      target: { kind: 'query', support: 'supported', queryId: 'q1' },
      done: { kind: 'query-run', support: 'supported' },
      capture: '',
      needs: options.needs ?? '',
      support: 'supported',
    },
    status: options.status ?? 'pending',
    next: options.next ?? false,
    blocked: options.blocked ?? false,
    needsNewer: options.needsNewer ?? false,
  };
}

function chapter(id: string, title: string): WalkthroughChapter {
  return {
    id,
    formerIds: [],
    title,
    why: `${title} why`,
    requires: 'anonymous',
    requiresReason: '',
    continuesFrom: '',
    steps: [],
    entryStepId: '',
  };
}

function coordinatorDouble(overrides: Record<string, unknown> = {}) {
  return {
    phase: signal('ready'),
    failure: signal(undefined),
    declaration: signal<WalkthroughDeclaration | undefined>(undefined),
    chapter: signal<WalkthroughChapter | undefined>(undefined),
    walkthroughId: signal('tour'),
    chapterId: signal(''),
    mode: signal<'guided' | 'explore'>('explore'),
    chapters: signal<readonly WalkthroughChapterRow[]>([]),
    steps: signal<readonly WalkthroughStepRow[]>([]),
    cursorStepId: signal(''),
    access: signal(undefined),
    readiness: signal(undefined),
    readinessNotice: signal<string | undefined>(undefined),
    trainingCopy: signal(undefined),
    trainingCopyBusy: signal(false),
    declaringProject: signal(REF),
    resolvedProject: signal(REF),
    storageWarning: signal<string | undefined>(undefined),
    resume: signal(undefined),
    trainingSummary: signal(undefined),
    identity: signal('anonymous'),
    prerequisiteChapter: signal<WalkthroughChapter | undefined>(undefined),
    terminal: signal(undefined),
    loading: signal(false),
    chapterRequirement: signal('anonymous'),
    guidedAvailable: signal(true),
    indexHref: signal(
      '/project/github.com/datatug/demo/datatug/-/walkthrough/tour',
    ),
    projectHref: signal('/project/github.com/datatug/demo/datatug/'),
    previousChapter: signal(undefined),
    nextChapter: signal(undefined),
    caseView: signal(undefined),
    caseRefusal: signal(undefined),
    caseGuideHref: signal('/chapter'),
    bindRoute: vi.fn(),
    enterRoute: vi.fn(() => Promise.resolve()),
    load: vi.fn(() => Promise.resolve()),
    setIdentity: vi.fn(),
    applyRouteMode: vi.fn(),
    applyRouteQuery: vi.fn(),
    suspend: vi.fn(),
    reenter: vi.fn(),
    setMode: vi.fn(),
    openChapter: vi.fn(),
    openIndex: vi.fn(),
    signIn: vi.fn(),
    requestTrainingCopy: vi.fn(),
    clearActivePointer: vi.fn(),
    destroy: vi.fn(),
    chapterHref: vi.fn(() => '/chapter'),
    caseHrefForStep: vi.fn(() => ''),
    ...overrides,
  };
}

async function render(
  state: ReturnType<typeof coordinatorDouble>,
): Promise<ComponentFixture<WalkthroughPageComponent>> {
  TestBed.overrideComponent(WalkthroughPageComponent, {
    set: {
      providers: [{ provide: WalkthroughRouteCoordinator, useValue: state }],
    },
  });
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      {
        provide: ActivatedRoute,
        useValue: {
          paramMap: of(
            convertToParamMap({ walkthroughId: 'tour', chapterId: 'find' }),
          ),
          queryParamMap: of(convertToParamMap({ mode: 'explore' })),
          snapshot: {
            paramMap: convertToParamMap({
              walkthroughId: 'tour',
              chapterId: 'find',
            }),
            queryParamMap: convertToParamMap({ mode: 'explore' }),
            pathFromRoot: [],
          },
        },
      },
    ],
  });
  const fixture = TestBed.createComponent(WalkthroughPageComponent);
  fixture.detectChanges();
  return fixture;
}

describe('WalkthroughPageComponent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the walkthrough index with declaration content and chapter status', async () => {
    const declaration = {
      schema: 'datatug-walkthrough/1',
      id: 'tour',
      version: '1',
      title: 'Tour title',
      summary: 'Tour summary',
      chapters: [],
      finish: { kind: 'index' as const },
      revision: 'a'.repeat(64),
    };
    const state = coordinatorDouble({
      declaration: signal<WalkthroughDeclaration | undefined>(declaration),
      chapters: signal<readonly WalkthroughChapterRow[]>([
        {
          chapter: chapter('find', 'Find the customer'),
          requirement: 'anonymous',
          status: 'complete',
          stepCount: 1,
          completedStepCount: 1,
          skippedStepCount: 0,
        },
      ]),
    });
    const fixture = await render(state);

    const html = (fixture.nativeElement as HTMLElement).innerHTML;
    expect(html).toContain('Tour title');
    expect(html).toContain('Tour summary');
    expect(html).toContain('Find the customer');
    expect(html).toContain('Complete');
    expect(
      fixture.nativeElement.querySelector('[data-testid="walkthrough-index"]'),
    ).toBeTruthy();
  });

  it('renders the genuine /2 progress summary on the index', async () => {
    const declaration = {
      schema: 'datatug-walkthrough/2',
      id: 'tour',
      version: '1',
      title: 'Guided tour',
      summary: '',
      chapters: [],
      finish: { kind: 'index' as const },
      revision: 'b'.repeat(64),
    };
    const state = coordinatorDouble({
      declaration: signal<WalkthroughDeclaration | undefined>(declaration),
      trainingSummary: signal({
        solvedLabel: '2 of 6 challenge chapters solved',
        checkpointLabel: '2 of 6 mapped checkpoints accepted',
        assistanceLabel:
          'Assisted · 1 of 2 accepted validations declared help',
        revisionLabel: 'Story abcdef123456 · package revision 4 · content 1234567',
        completionLabel:
          'Progress only · 2 of 6 challenge chapters solved. Nothing here claims a pass that was not accepted.',
        storyComplete: false,
      }),
    });
    const fixture = await render(state);
    const card = (fixture.nativeElement as HTMLElement).querySelector(
      '[data-testid="walkthrough-training-summary"]',
    );
    expect(card).not.toBeNull();
    // The divider's label is its own light DOM; read the rendered markup so a
    // header-only value is asserted too.
    const markup = (card as HTMLElement).innerHTML;
    expect(markup).toContain('2 of 6 challenge chapters solved');
    expect(markup).toContain('2 of 6 mapped checkpoints accepted');
    expect(markup).toContain('Assisted');
    expect(markup).toContain('package revision 4');
    expect(markup).toContain('Nothing here claims a pass');
  });

  it('renders the chapter mode, next step and readiness-blocked steps', async () => {
    const state = coordinatorDouble({
      chapter: signal<WalkthroughChapter | undefined>(
        chapter('follow', 'Follow the customer'),
      ),
      access: signal({
        kind: 'allowed' as const,
        resolvedProject: REF,
      }),
      readinessNotice: signal(
        'The prerequisite for this chapter is missing: the board "b1" is not in this project. Steps that need it are marked.',
      ),
      steps: signal<readonly WalkthroughStepRow[]>([
        stepRow({
          id: 'pick',
          title: 'Pick a customer',
          modes: ['guided', 'explore'],
          status: 'complete',
        }),
        stepRow({
          id: 'open',
          title: 'Open the board',
          modes: ['guided', 'explore'],
          next: true,
          blocked: true,
          needs: 'readiness',
        }),
      ]),
    });
    const fixture = await render(state);

    const html = (fixture.nativeElement as HTMLElement).innerHTML;
    expect(html).toContain('Follow the customer');
    expect(html).toContain('Pick a customer');
    expect(html).toContain('Open the board');
    expect(html).toContain('Waiting for the chapter prerequisite');
    expect(html).toContain('Completed');
    expect(fixture.nativeElement.querySelector('ion-segment')).toBeTruthy();
    expect(
      fixture.nativeElement.querySelector(
        '[data-testid="walkthrough-readiness"]',
      ),
    ).toBeTruthy();
  });

  it('renders the sign-in prompt with the declared reason and calls signIn', async () => {
    const state = coordinatorDouble({
      chapter: signal<WalkthroughChapter | undefined>({
        ...chapter('follow', 'Follow the customer'),
        requires: 'signed-in',
        requiresReason: 'Sign in to follow this customer.',
      }),
      access: signal({
        kind: 'sign-in' as const,
        reason: 'Sign in to follow this customer.',
      }),
    });
    const fixture = await render(state);

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Sign in to follow this customer.');
    expect(text).not.toContain('Open the board');
    const button = fixture.nativeElement.querySelector(
      '[data-testid="walkthrough-access-signin"] ion-button',
    ) as HTMLButtonElement | null;
    expect(button).toBeTruthy();
    button?.click();
    expect(state.signIn).toHaveBeenCalledTimes(1);
  });

  it('labels all-skipped chapters honestly, never as complete', async () => {
    const declaration = {
      schema: 'datatug-walkthrough/1',
      id: 'tour',
      version: '1',
      title: 'Tour title',
      summary: '',
      chapters: [],
      finish: { kind: 'index' as const },
      revision: 'a'.repeat(64),
    };
    const state = coordinatorDouble({
      declaration: signal<WalkthroughDeclaration | undefined>(declaration),
      chapters: signal<readonly WalkthroughChapterRow[]>([
        {
          chapter: chapter('skipped', 'All skipped'),
          requirement: 'anonymous',
          status: 'in-progress',
          stepCount: 2,
          completedStepCount: 0,
          skippedStepCount: 2,
        },
        {
          chapter: chapter('mixed', 'Mixed'),
          requirement: 'anonymous',
          status: 'in-progress',
          stepCount: 2,
          completedStepCount: 1,
          skippedStepCount: 1,
        },
      ]),
    });
    const fixture = await render(state);
    const text = (fixture.nativeElement as HTMLElement).innerHTML ?? '';
    expect(text).not.toContain('Complete');
    expect(text).toContain('No steps completed · 2 skipped');
    expect(text).toContain('1 of 2 completed · 1 skipped');
  });

  it('renders the declared prerequisite chapter link and title', async () => {
    const prerequisite = chapter('intro', 'Intro chapter');
    const state = coordinatorDouble({
      chapter: signal<WalkthroughChapter | undefined>({
        ...chapter('follow', 'Follow the customer'),
        continuesFrom: 'intro',
      }),
      access: signal({ kind: 'allowed' as const, resolvedProject: REF }),
      prerequisiteChapter: signal<WalkthroughChapter | undefined>(prerequisite),
      readinessNotice: signal(
        'The prerequisite for this chapter is missing: the board "b1" is not in this project.',
      ),
      steps: signal<readonly WalkthroughStepRow[]>([
        stepRow({
          id: 'open',
          title: 'Open the board',
          needs: 'readiness',
          blocked: true,
        }),
      ]),
      chapterHref: vi.fn(() => '/walkthrough/tour/intro?mode=explore'),
    });
    const fixture = await render(state);
    const card = fixture.nativeElement.querySelector(
      '[data-testid="walkthrough-readiness"]',
    ) as HTMLElement | null;
    expect(card?.textContent).toContain('Intro chapter');
    expect(card?.querySelector('a')?.getAttribute('href')).toContain(
      '/walkthrough/tour/intro',
    );
    const step = fixture.nativeElement.querySelector(
      '[data-testid="walkthrough-step-open"]',
    ) as HTMLElement | null;
    expect(step?.innerHTML).toContain('Waiting for the chapter prerequisite');
    expect(step?.innerHTML).toContain('Intro chapter');
    expect(step?.innerHTML).not.toContain('Completed');
  });

  it('renders the honest all-consumed terminal note without navigation', async () => {
    const state = coordinatorDouble({
      chapter: signal<WalkthroughChapter | undefined>(
        chapter('follow', 'Follow the customer'),
      ),
      access: signal({ kind: 'allowed' as const, resolvedProject: REF }),
      terminal: signal('consumed' as const),
      steps: signal<readonly WalkthroughStepRow[]>([
        stepRow({ id: 'one', title: 'One', status: 'skipped' }),
      ]),
    });
    const fixture = await render(state);
    const terminal = fixture.nativeElement.querySelector(
      '[data-testid="walkthrough-terminal"]',
    ) as HTMLElement | null;
    expect(terminal?.textContent).toContain('skipped steps are not completed');
    expect(state.openChapter).not.toHaveBeenCalled();
  });

  it('renders a declaration refusal and its issues', async () => {
    const state = coordinatorDouble({
      phase: signal('error'),
      failure: signal({
        kind: 'declaration' as const,
        newerClient: false,
        issues: [
          {
            code: 'missing_field',
            path: '/chapters/0/title',
            message: 'required field is missing',
          },
        ],
      }),
    });
    const fixture = await render(state);

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('This walkthrough declaration was refused.');
    expect(text).toContain('/chapters/0/title');
    expect(text).toContain('required field is missing');
  });
});
