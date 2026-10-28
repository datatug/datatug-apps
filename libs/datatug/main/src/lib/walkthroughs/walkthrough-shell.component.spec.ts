import { ComponentFixture, TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  WalkthroughShellCommand,
  WalkthroughShellStep,
  WalkthroughShellView,
  WalkthroughTrainingCompletionView,
} from './walkthrough-shell-model';
import { WalkthroughShellComponent } from './walkthrough-shell.component';

function step(
  overrides: Partial<WalkthroughShellStep> = {},
): WalkthroughShellStep {
  return {
    id: 'open-order',
    title: 'Open order 11045',
    why: 'Start from the order the video showed.',
    hint: 'Find it in Orders under the customer name.',
    status: 'pending',
    ordinal: 2,
    total: 4,
    ...overrides,
  };
}

function view(
  overrides: Partial<WalkthroughShellView> = {},
): WalkthroughShellView {
  return {
    chapter: { title: 'Follow the order', why: 'Why the chapter matters.' },
    step: step(),
    mode: 'guided',
    boardAction: false,
    checklist: [
      {
        id: 'find-order',
        title: 'Find the order',
        status: 'complete',
        current: false,
      },
      {
        id: 'open-order',
        title: 'Open order 11045',
        status: 'pending',
        current: true,
      },
    ],
    busy: false,
    notice: null,
    canPrevious: true,
    canNext: true,
    acknowledgeEligible: false,
    focusRequest: 0,
    announcement: '',
    ...overrides,
  };
}

function completion(
  overrides: Partial<WalkthroughTrainingCompletionView> = {},
): WalkthroughTrainingCompletionView {
  return {
    solvedLabel: '1 of 2 challenge chapters solved',
    checkpointLabel: '1 of 2 mapped checkpoints accepted',
    assistanceLabel: 'Unassisted · every accepted validation was unaided',
    revisionLabel:
      'Story abcdef123456 · package revision 3 · content d6c7f7e',
    completionLabel:
      'Progress only · 1 of 2 challenge chapters solved. Nothing here claims a pass that was not accepted.',
    complete: false,
    endOffer: true,
    incomplete: [
      {
        chapterId: 'intro',
        title: 'Intro chapter',
        href: '/project/github.com/datatug/demo/datatug/-/walkthrough/tour/intro?mode=guided',
        statusLabel: 'Not completed',
      },
    ],
    ...overrides,
  };
}

describe('WalkthroughShellComponent', () => {
  let fixture: ComponentFixture<WalkthroughShellComponent>;
  let commands: WalkthroughShellCommand[];
  let dialogueCommands: unknown[];

  function render(next: WalkthroughShellView): void {
    fixture.componentRef.setInput('view', next);
    fixture.detectChanges();
  }

  function control(testId: string): HTMLElement {
    const element = fixture.nativeElement.querySelector(
      `[data-testid="${testId}"]`,
    ) as HTMLElement | null;
    if (!element) throw new Error(`Missing ${testId}`);
    return element;
  }

  function maybe(testId: string): HTMLElement | null {
    return fixture.nativeElement.querySelector(`[data-testid="${testId}"]`);
  }

  function text(testId: string): string {
    return (control(testId).textContent ?? '').replace(/\s+/g, ' ').trim();
  }

  function disabled(element: HTMLElement): boolean {
    return (element as unknown as { disabled: boolean }).disabled;
  }

  /** A real control activation plus the zoneless re-render it causes. */
  function click(testId: string): void {
    control(testId).click();
    fixture.detectChanges();
  }

  function pressEscape(target: EventTarget): void {
    target.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      }),
    );
    fixture.detectChanges();
  }

  /** The bar keeps at most Details, one advance control and Exit on one line. */
  function barControls(): HTMLElement[] {
    return Array.from(
      fixture.nativeElement.querySelectorAll(
        '.bar button, .bar ion-button',
      ) as NodeListOf<HTMLElement>,
    );
  }

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [WalkthroughShellComponent] });
    fixture = TestBed.createComponent(WalkthroughShellComponent);
    commands = [];
    fixture.componentInstance.shellCommand.subscribe((command) =>
      commands.push(command),
    );
    dialogueCommands = [];
    fixture.componentInstance.dialogueCommand.subscribe((command) =>
      dialogueCommands.push(command),
    );
  });

  afterEach(() => {
    fixture.destroy();
  });

  it('renders the admitted scripted dialogue inside the same guide', () => {
    render(
      view({
        dialogue: {
          chapterId: 'retries',
          stepId: 'discussion',
          segmentId: 'discussion',
          mode: 'play',
          status: 'paused',
          speed: 1,
          reducedMotion: false,
          typingPreset: 'authored',
          firstIndex: 0,
          lastIndex: 1,
          cursor: 0,
          messageCount: 1,
          items: [
            {
              kind: 'message',
              id: 'line:0',
              actorId: 'guide',
              actorName: 'Guide',
              text: 'A real scripted line.',
              attachmentIds: [],
              prerequisite: false,
              timelineIndex: 0,
            },
          ],
          waiting: false,
          playable: true,
          canSeek: true,
          announcement: '',
        },
      }),
    );
    expect(control('walkthrough-dialogue')).not.toBeNull();
    expect(fixture.nativeElement.textContent).toContain(
      'A real scripted line.',
    );
    expect(dialogueCommands).toEqual([]);
  });

  it('renders the admitted chapter, step position, copy and explicit status', () => {
    render(view());

    const shell = control('walkthrough-shell');
    expect(shell.getAttribute('role')).toBe('region');
    expect(shell.getAttribute('aria-label')).toBe(
      'Walkthrough: Follow the order',
    );
    expect(text('walkthrough-shell-position')).toContain('Follow the order');
    expect(text('walkthrough-shell-position')).toContain('Step 2 of 4');
    expect(text('walkthrough-shell-position')).toContain('Not yet completed');
    expect(text('walkthrough-shell-heading')).toBe('Open order 11045');
    expect(fixture.nativeElement.textContent).toContain(
      'Start from the order the video showed.',
    );
    expect(text('walkthrough-shell-step-status')).toBe(
      'Status: Not yet completed',
    );
    expect(text('walkthrough-shell-previous-note')).toContain(
      'It does not undo anything you did in the project.',
    );
    const heading = control('walkthrough-shell-heading');
    expect(heading.tagName).toBe('H2');
    expect(heading.getAttribute('tabindex')).toBe('-1');
    // Guided never shows the Explore checklist affordance.
    expect(maybe('walkthrough-shell-checklist-toggle')).toBeNull();
    // Rendering alone is never an action.
    expect(commands).toEqual([]);
  });

  it('emits exactly one typed command per explicit control', () => {
    render(view());

    control('walkthrough-shell-show-target').click();
    control('walkthrough-shell-previous').click();
    control('walkthrough-shell-restart').click();
    control('walkthrough-shell-explore').click();
    control('walkthrough-shell-skip').click();
    control('walkthrough-shell-exit').click();

    expect(commands).toEqual([
      { kind: 'show-target' },
      { kind: 'previous' },
      { kind: 'restart' },
      { kind: 'explore' },
      { kind: 'skip' },
      { kind: 'exit' },
    ]);
  });

  it('names a training Case target action Show Case without changing its command', () => {
    render(view({ showTargetLabel: 'Show Case' }));
    expect(text('walkthrough-shell-show-target')).toBe('Show Case');
    click('walkthrough-shell-show-target');
    expect(commands).toEqual([{ kind: 'show-target' }]);

    render(view());
    expect(text('walkthrough-shell-show-target')).toBe('Show me');
  });

  it('swaps Skip for Next on completion without emitting anything itself', () => {
    render(view());
    expect(maybe('walkthrough-shell-skip')).not.toBeNull();
    expect(maybe('walkthrough-shell-next')).toBeNull();

    render(view({ step: step({ status: 'complete' }) }));
    expect(maybe('walkthrough-shell-skip')).toBeNull();
    const next = control('walkthrough-shell-next');
    expect(disabled(next)).toBe(false);
    // A signal-driven completion never presses Next, Skip or anything else.
    expect(commands).toEqual([]);
  });

  it('offers the explicit Got it only while the parent marks the step eligible', () => {
    render(view());
    expect(maybe('walkthrough-shell-acknowledge')).toBeNull();

    render(view({ acknowledgeEligible: true }));
    // One advance control in the bar: Got it replaces Skip there, while Skip
    // stays available as a separate pending action in the expanded body.
    expect(barControls().map((element) => element.dataset['testid'])).toEqual([
      'walkthrough-shell-disclosure',
      'walkthrough-shell-acknowledge',
      'walkthrough-shell-exit',
    ]);
    click('walkthrough-shell-skip');
    expect(commands).toEqual([{ kind: 'skip' }]);
    commands.length = 0;
    control('walkthrough-shell-acknowledge').click();
    expect(commands).toEqual([
      { kind: 'acknowledge', stepId: 'open-order' },
    ]);

    render(
      view({ acknowledgeEligible: true, step: step({ status: 'complete' }) }),
    );
    expect(maybe('walkthrough-shell-acknowledge')).toBeNull();
  });

  it('keeps exactly one advance control in the bar for every guided state', () => {
    render(view());
    expect(barControls().map((element) => element.dataset['testid'])).toEqual([
      'walkthrough-shell-disclosure',
      'walkthrough-shell-skip',
      'walkthrough-shell-exit',
    ]);

    render(view({ step: step({ status: 'complete' }) }));
    expect(barControls().map((element) => element.dataset['testid'])).toEqual([
      'walkthrough-shell-disclosure',
      'walkthrough-shell-next',
      'walkthrough-shell-exit',
    ]);

    render(view({ step: null }));
    expect(barControls().map((element) => element.dataset['testid'])).toEqual([
      'walkthrough-shell-disclosure',
      'walkthrough-shell-next',
      'walkthrough-shell-exit',
    ]);
  });

  it('names the chapter exit only where Next leaves the chapter', () => {
    const exitLabel = 'Next: Ask the carrier';

    // A Guided intermediate step keeps an ordinary Next even though the parent
    // names this chapter's exit.
    render(
      view({ nextExitLabel: exitLabel, step: step({ status: 'complete' }) }),
    );
    expect(text('walkthrough-shell-next')).toBe('Next');

    // The last Guided step is the chapter exit.
    render(
      view({
        nextExitLabel: exitLabel,
        step: step({ status: 'complete', ordinal: 4, total: 4 }),
      }),
    );
    expect(text('walkthrough-shell-next')).toBe(exitLabel);

    // A terminal Guided chapter without a current step is also the exit.
    render(view({ nextExitLabel: exitLabel, step: null }));
    expect(text('walkthrough-shell-next')).toBe(exitLabel);

    // Explore always leaves the chapter, checklist notwithstanding.
    render(view({ mode: 'explore', nextExitLabel: exitLabel, step: step() }));
    expect(text('walkthrough-shell-next')).toBe(exitLabel);
    click('walkthrough-shell-next');
    expect(commands.at(-1)).toEqual({ kind: 'next' });

    // No parent label keeps the plain Next.
    render(view({ mode: 'explore' }));
    expect(text('walkthrough-shell-next')).toBe('Next');
  });

  it('blocks acknowledge and checklist selection while the parent is busy', () => {
    render(view({ busy: true, acknowledgeEligible: true }));
    const acknowledge = control('walkthrough-shell-acknowledge');
    expect(disabled(acknowledge)).toBe(true);
    acknowledge.click();
    expect(commands).toEqual([]);

    render(view({ mode: 'explore', busy: true }));
    click('walkthrough-shell-checklist-toggle');
    const row = fixture.nativeElement.querySelector(
      '.checklist-row',
    ) as HTMLElement;
    expect((row as unknown as { disabled: boolean }).disabled).toBe(true);
    row.click();
    expect(commands).toEqual([]);
  });

  it('disables every command while busy but keeps Exit available', () => {
    render(view({ busy: true, canPrevious: false, canNext: false }));

    const blocked = [
      'walkthrough-shell-show-target',
      'walkthrough-shell-previous',
      'walkthrough-shell-restart',
      'walkthrough-shell-explore',
      'walkthrough-shell-skip',
    ];
    for (const testId of blocked) {
      expect(disabled(control(testId))).toBe(true);
      control(testId).click();
    }
    expect(commands).toEqual([]);

    const exit = control('walkthrough-shell-exit');
    expect(disabled(exit)).toBe(false);
    exit.click();
    expect(commands).toEqual([{ kind: 'exit' }]);
  });

  it('does not advance when the parent has no next step or no previous step', () => {
    render(view({ step: step({ status: 'complete' }), canNext: false }));
    const next = control('walkthrough-shell-next');
    expect(disabled(next)).toBe(true);
    next.click();

    render(
      view({
        step: step({ status: 'complete' }),
        canNext: true,
        canPrevious: false,
      }),
    );
    const previous = control('walkthrough-shell-previous');
    expect(disabled(previous)).toBe(true);
    previous.click();

    expect(commands).toEqual([]);
  });

  it('renders only position and Exit for a board-action step', () => {
    render(
      view({
        boardAction: true,
        busy: true,
        notice: { text: 'A notice the board tutorial owns.', tone: 'warning' },
        announcement: 'A board announcement.',
      }),
    );

    expect(control('walkthrough-shell').getAttribute('data-board-action')).toBe(
      'true',
    );
    expect(text('walkthrough-shell-position')).toContain('Follow the order');
    expect(text('walkthrough-shell-position')).toContain('Step 2 of 4');
    for (const testId of [
      'walkthrough-shell-disclosure',
      'walkthrough-shell-next',
      'walkthrough-shell-skip',
      'walkthrough-shell-show-target',
      'walkthrough-shell-previous',
      'walkthrough-shell-restart',
      'walkthrough-shell-explore',
      'walkthrough-shell-checklist-toggle',
      'walkthrough-shell-notice',
      'walkthrough-shell-announcement',
      'walkthrough-shell-heading',
    ]) {
      expect(maybe(testId), testId).toBeNull();
    }
    expect(
      fixture.nativeElement.querySelectorAll('button, ion-button'),
    ).toHaveLength(1);

    // Escape has nothing to collapse here and must stay inert.
    pressEscape(control('walkthrough-shell-exit'));
    expect(commands).toEqual([]);

    control('walkthrough-shell-exit').click();
    expect(commands).toEqual([{ kind: 'exit' }]);
  });

  it('explore strip expands an accessible checklist and emits each exact row id', () => {
    render(
      view({
        mode: 'explore',
        step: step({ status: 'pending' }),
        checklist: [
          {
            id: 'find-order',
            title: 'Find the order',
            status: 'complete',
            current: false,
          },
          {
            id: 'open-order',
            title: 'Open order 11045',
            status: 'pending',
            current: true,
          },
        ],
      }),
    );

    expect(text('walkthrough-shell-heading')).toBe('Follow the order');
    expect(fixture.nativeElement.textContent).toContain(
      'Why the chapter matters.',
    );
    // Next is available regardless of checklist completion, even for a pending
    // current step, and Explore never offers a synthetic Skip.
    expect(maybe('walkthrough-shell-skip')).toBeNull();
    const next = control('walkthrough-shell-next');
    expect(disabled(next)).toBe(false);
    expect(maybe('walkthrough-shell-show-target')).not.toBeNull();

    const toggle = control('walkthrough-shell-checklist-toggle');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-controls')).toBeNull();
    expect(toggle.textContent).toContain('Show steps (2)');
    click('walkthrough-shell-checklist-toggle');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.getAttribute('aria-controls')).toBe(
      'walkthrough-shell-checklist',
    );
    expect(
      document.getElementById('walkthrough-shell-checklist'),
    ).not.toBeNull();
    expect(toggle.textContent).toContain('Hide steps');

    const rows = fixture.nativeElement.querySelectorAll(
      '[data-testid="walkthrough-shell-checklist"] .checklist-row',
    ) as NodeListOf<HTMLElement>;
    expect(rows).toHaveLength(2);
    expect(rows[0].getAttribute('data-step-id')).toBe('find-order');
    expect(rows[1].getAttribute('aria-current')).toBe('step');
    expect(rows[1].textContent).toContain('Not yet completed');

    rows[0].click();
    rows[1].click();
    expect(commands).toEqual([
      { kind: 'select-step', stepId: 'find-order' },
      { kind: 'select-step', stepId: 'open-order' },
    ]);

    click('walkthrough-shell-copy-link');
    expect(commands.at(-1)).toEqual({ kind: 'copy-link' });

    next.click();
    expect(commands.at(-1)).toEqual({ kind: 'next' });
  });

  it('collapses to a bar that still reaches Next and Exit', () => {
    render(view({ step: step({ status: 'complete' }) }));

    const toggle = control('walkthrough-shell-disclosure');
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(toggle.getAttribute('aria-controls')).toBe('walkthrough-shell-body');
    click('walkthrough-shell-disclosure');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-controls')).toBeNull();
    expect(maybe('walkthrough-shell-body')).toBeNull();

    click('walkthrough-shell-next');
    click('walkthrough-shell-exit');
    expect(commands).toEqual([{ kind: 'next' }, { kind: 'exit' }]);
  });

  it('focuses the heading only on an explicit parent focus request', async () => {
    // A first render that already carries a counter value is not a request.
    render(view({ focusRequest: 4 }));
    await fixture.whenStable();
    expect(document.activeElement).not.toBe(
      control('walkthrough-shell-heading'),
    );

    const disclosure = control('walkthrough-shell-disclosure');
    disclosure.focus();
    expect(document.activeElement).toBe(disclosure);
    await fixture.whenStable();
    expect(document.activeElement).toBe(disclosure);
    expect(maybe('walkthrough-shell-body')).not.toBeNull();

    render(view({ focusRequest: 5 }));
    await fixture.whenStable();
    expect(document.activeElement).toBe(control('walkthrough-shell-heading'));

    // A refreshed/completed status with the same request keeps the visitor's focus.
    const toggle = control('walkthrough-shell-disclosure');
    toggle.focus();
    expect(document.activeElement).toBe(toggle);
    render(view({ focusRequest: 5, step: step({ status: 'complete' }) }));
    await fixture.whenStable();
    expect(document.activeElement).toBe(toggle);
  });

  it('reveals the heading before focusing it on a later explicit request', async () => {
    render(view());
    click('walkthrough-shell-disclosure');
    expect(maybe('walkthrough-shell-body')).toBeNull();

    render(view({ focusRequest: 2 }));
    await fixture.whenStable();

    expect(maybe('walkthrough-shell-body')).not.toBeNull();
    expect(document.activeElement).toBe(control('walkthrough-shell-heading'));
  });

  it('announces a completion politely and never acts on it', () => {
    render(view());
    const live = control('walkthrough-shell-announcement');
    expect(live.getAttribute('role')).toBe('status');
    expect(live.getAttribute('aria-live')).toBe('polite');
    expect(live.textContent?.trim()).toBe('');

    render(
      view({
        step: step({ status: 'complete' }),
        announcement: 'Step completed. Next step available.',
      }),
    );
    expect(control('walkthrough-shell-announcement').textContent).toContain(
      'Step completed. Next step available.',
    );
    expect(commands).toEqual([]);
  });

  it('renders hostile authored copy as text, never as markup', () => {
    render(
      view({
        chapter: {
          title: '<img src=x onerror="alert(1)">Follow',
          why: '<script>alert("chapter")</script>',
        },
        step: step({
          id: 'hostile',
          title: '<script>alert("step")</script>Open',
          hint: '<b>not bold</b>',
        }),
      }),
    );

    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('img')).toBeNull();
    expect(host.querySelector('script')).toBeNull();
    expect(host.querySelector('b')).toBeNull();
    expect(host.textContent).toContain('<img src=x onerror="alert(1)">');
    expect(host.textContent).toContain('<script>alert("step")</script>');

    control('walkthrough-shell-hint-toggle').click();
    fixture.detectChanges();
    expect(control('walkthrough-shell-hint').textContent).toContain(
      '<b>not bold</b>',
    );
    expect(host.querySelector('b')).toBeNull();
  });

  it('resets the hint disclosure when the current step changes', () => {
    render(view());
    const toggle = control('walkthrough-shell-hint-toggle');
    expect(toggle.textContent).toContain('Show hint');
    click('walkthrough-shell-hint-toggle');
    expect(toggle.textContent).toContain('Hide hint');
    expect(maybe('walkthrough-shell-hint')).not.toBeNull();

    render(view({ step: step({ id: 'next-step', title: 'Next step' }) }));
    expect(control('walkthrough-shell-hint-toggle').textContent).toContain(
      'Show hint',
    );
    expect(maybe('walkthrough-shell-hint')).toBeNull();
  });

  it('collapses on Escape only while focus is inside and no Ionic overlay is above', async () => {
    render(view());

    // No global shortcut: an Escape that never passed through the shell does nothing.
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await fixture.whenStable();
    expect(maybe('walkthrough-shell-body')).not.toBeNull();

    const overlay = document.createElement('ion-modal');
    document.body.appendChild(overlay);
    try {
      const hintToggle = control('walkthrough-shell-hint-toggle');
      hintToggle.focus();
      pressEscape(hintToggle);
      await fixture.whenStable();
      expect(maybe('walkthrough-shell-body')).not.toBeNull();

      overlay.classList.add('overlay-hidden');
      pressEscape(hintToggle);
      await fixture.whenStable();
      expect(maybe('walkthrough-shell-body')).toBeNull();
      expect(
        control('walkthrough-shell-disclosure').getAttribute('aria-expanded'),
      ).toBe('false');
      expect(document.activeElement).toBe(
        control('walkthrough-shell-disclosure'),
      );
      // The bar keeps the advance and exit reachable after a collapse.
      expect(maybe('walkthrough-shell-skip')).not.toBeNull();
      expect(maybe('walkthrough-shell-exit')).not.toBeNull();
    } finally {
      overlay.remove();
    }
  });

  it('renders genuine progress and maps the end offer to real actions', () => {
    render(view({ completion: completion() }));
    expect(text('walkthrough-training-progress-heading')).toBe(
      'Your training progress',
    );
    expect(text('walkthrough-training-progress-checkpoints')).toContain(
      '1 of 2 mapped checkpoints accepted',
    );
    expect(text('walkthrough-training-progress-assistance')).toContain(
      'Unassisted',
    );
    expect(text('walkthrough-training-progress-revision')).toContain(
      'content d6c7f7e',
    );
    expect(text('walkthrough-training-progress-statement')).toContain(
      'Nothing here claims a pass',
    );

    const link = control(
      'walkthrough-training-incomplete-intro',
    ) as HTMLAnchorElement;
    expect(link.tagName).toBe('A');
    expect(link.getAttribute('href')).toContain('/walkthrough/tour/intro');
    link.click();
    fixture.detectChanges();
    expect(commands).toContainEqual({
      kind: 'open-chapter',
      chapterId: 'intro',
    });

    click('walkthrough-training-replay');
    expect(commands).toContainEqual({ kind: 'restart' });
    click('walkthrough-training-finish');
    expect(commands).toContainEqual({ kind: 'exit' });

    // Full completion wording only when every genuine pass is accepted.
    render(
      view({
        completion: completion({
          complete: true,
          solvedLabel: '2 of 2 challenge chapters solved',
          completionLabel:
            'Story complete — every declared step and mapped checkpoint is accepted.',
          incomplete: [],
        }),
      }),
    );
    expect(text('walkthrough-training-progress-heading')).toBe('Story complete');
    expect(text('walkthrough-training-progress-statement')).toContain(
      'Story complete',
    );
    expect(maybe('walkthrough-training-no-incomplete')).not.toBeNull();
  });

  it('shows the parent busy and refusal notices as text', () => {
    render(
      view({
        notice: {
          text: 'This step is not available in this project.',
          tone: 'danger',
        },
      }),
    );

    const notice = control('walkthrough-shell-notice');
    expect(notice.getAttribute('role')).toBe('alert');
    expect(notice.textContent).toContain(
      'This step is not available in this project.',
    );

    render(view({ busy: true }));
    expect(control('walkthrough-shell-busy').getAttribute('role')).toBe(
      'status',
    );
    expect(text('walkthrough-shell-busy')).toContain('Working');
  });
});
