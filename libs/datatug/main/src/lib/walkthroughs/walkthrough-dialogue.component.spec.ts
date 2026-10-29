import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { WalkthroughDialogueComponent } from './walkthrough-dialogue.component';
import type {
  WalkthroughDialogueCommand,
  WalkthroughDialogueView,
} from './walkthrough-dialogue-model';

function view(
  overrides: Partial<WalkthroughDialogueView> = {},
): WalkthroughDialogueView {
  return {
    chapterId: 'chapter',
    stepId: 'discussion',
    segmentId: 'discussion',
    mode: 'play',
    status: 'paused',
    speed: 1,
    reducedMotion: false,
    typingPreset: 'authored',
    firstIndex: 0,
    lastIndex: 3,
    cursor: 1,
    messageCount: 1,
    items: [
      {
        kind: 'message',
        id: 'line:0',
        actorId: 'guide',
        actorName: 'Guide',
        text: 'A plain actor-labelled line.',
        attachmentIds: ['photo'],
        prerequisite: true,
        timelineIndex: 0,
      },
      {
        kind: 'message',
        id: 'line:1',
        actorId: 'analyst',
        actorName: 'Analyst',
        text: 'The current explanation.',
        attachmentIds: [],
        prerequisite: false,
        timelineIndex: 1,
      },
    ],
    waiting: false,
    playable: true,
    canSeek: true,
    announcement: '',
    ...overrides,
  };
}

describe('WalkthroughDialogueComponent', () => {
  async function render(
    input: WalkthroughDialogueView,
  ): Promise<{
    fixture: ReturnType<typeof TestBed.createComponent<WalkthroughDialogueComponent>>;
    element: HTMLElement;
    commands: WalkthroughDialogueCommand[];
  }> {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [WalkthroughDialogueComponent],
      providers: [provideRouter([])],
    });
    const fixture = TestBed.createComponent(WalkthroughDialogueComponent);
    fixture.componentRef.setInput('view', input);
    const commands: WalkthroughDialogueCommand[] = [];
    fixture.componentInstance.dialogueCommand.subscribe((command) =>
      commands.push(command),
    );
    fixture.detectChanges();
    await fixture.whenStable();
    return { fixture, element: fixture.nativeElement as HTMLElement, commands };
  }

  it('renders actor-labelled plain messages and marks supplied context', async () => {
    const { element } = await render(view());
    const text = element.textContent ?? '';
    expect(text).toContain('Guide');
    expect(text).toContain('Fictional context · supplied');
    expect(text).toContain('A plain actor-labelled line.');
    expect(text).toContain('Analyst');
    expect(text).toContain('The current explanation.');
    expect(text).toContain('Attachments:');
    expect(text).toContain('photo');
    expect(element.querySelectorAll('script').length).toBe(0);
  });

  it('shows an inert marker and emits only an explicit challenge request', async () => {
    const { fixture, element, commands } = await render(
      view({
        items: [
          {
            kind: 'marker',
            id: 'prompt:0',
            timelineIndex: 0,
            label: 'Challenge: Validate the query',
            detail: 'Checkpoint result',
            action: {
              kind: 'open-challenge',
              stepId: 'solve',
              label: 'Open the challenge',
            },
          },
        ],
      }),
    );
    const button = element.querySelector<HTMLButtonElement>(
      '[data-testid="walkthrough-dialogue-open-challenge"]',
    );
    expect(button).not.toBeNull();
    button?.click();
    fixture.detectChanges();
    expect(commands).toEqual([{ kind: 'open-challenge', stepId: 'solve' }]);
  });

  it('renders the admitted Case as a real guarded link, not a command', async () => {
    const { element, commands } = await render(
      view({
        items: [
          {
            kind: 'marker',
            id: 'detective:0',
            timelineIndex: 0,
            label: 'Training case: retry-case',
            detail: 'Fictional training projection; no Work record is created.',
            action: {
              kind: 'view-case',
              stepId: 'follow-case',
              href: '/project/github.com/demo/demo/demo-project-1/-/walkthrough/replay/follow?ref=abc&mode=guided&case=retry-case',
              label: 'View the Case',
            },
          },
        ],
      }),
    );
    const link = element.querySelector<HTMLAnchorElement>(
      '[data-testid="walkthrough-dialogue-view-case"]',
    );
    expect(link).not.toBeNull();
    expect(link?.getAttribute('href')).toContain('case=retry-case');
    expect(link?.textContent).toContain('View the Case');
    expect(commands).toEqual([]);
  });

  it('offers play, pause, speed and reduced motion as explicit intents', async () => {
    const { fixture, element, commands } = await render(view());
    element
      .querySelector<HTMLElement>('[data-testid="walkthrough-dialogue-play"]')
      ?.click();
    const select = element.querySelector<HTMLSelectElement>(
      '[data-testid="walkthrough-dialogue-speed"]',
    );
    if (select !== null) {
      select.value = '4';
      select.dispatchEvent(new Event('change'));
    }
    const reduced = element.querySelector<HTMLInputElement>(
      '[data-testid="walkthrough-dialogue-reduced-motion"]',
    );
    if (reduced !== null) {
      reduced.checked = true;
      reduced.dispatchEvent(new Event('change'));
    }
    fixture.detectChanges();
    expect(commands).toContainEqual({ kind: 'play' });
    expect(commands).toContainEqual({ kind: 'speed', speed: 4 });
    expect(commands).toContainEqual({ kind: 'reduced-motion', enabled: true });

    const playing = await render(view({ status: 'playing' }));
    playing.element
      .querySelector<HTMLElement>('[data-testid="walkthrough-dialogue-pause"]')
      ?.click();
    playing.fixture.detectChanges();
    expect(playing.commands).toContainEqual({ kind: 'pause' });
  });

  it('cannot play while a real challenge barrier is waiting', async () => {
    const { fixture, element, commands } = await render(
      view({
        status: 'waiting',
        waiting: true,
        playable: false,
        wait: { stepId: 'solve', checkpointId: 'result', label: 'Solve' },
      }),
    );
    const play = element.querySelector<HTMLButtonElement>(
      '[data-testid="walkthrough-dialogue-play"]',
    );
    expect(play?.disabled).toBe(true);
    play?.click();
    fixture.detectChanges();
    expect(commands).not.toContainEqual({ kind: 'play' });
    expect(element.textContent).toContain('Play is waiting');
  });

  it('seeks within the declared segment range and never past it', async () => {
    const { fixture, element, commands } = await render(view());
    const range = element.querySelector<HTMLInputElement>(
      '[data-testid="walkthrough-dialogue-seek"]',
    );
    expect(range?.min).toBe('0');
    expect(range?.max).toBe('3');
    expect(range?.value).toBe('1');
    if (range !== null) {
      range.value = '3';
      range.dispatchEvent(new Event('input'));
    }
    element
      .querySelector<HTMLElement>('[data-testid="walkthrough-dialogue-start"]')
      ?.click();
    fixture.detectChanges();
    expect(commands).toContainEqual({ kind: 'seek', index: 3 });
    expect(commands).toContainEqual({ kind: 'seek', index: 0 });
  });

  it('offers the typing presets as an explicit presentation intent', async () => {
    const { fixture, element, commands } = await render(view());
    const select = element.querySelector<HTMLSelectElement>(
      '[data-testid="walkthrough-dialogue-typing"]',
    );
    expect(select).not.toBeNull();
    expect(select?.options.length).toBe(4);
    if (select !== null) {
      select.value = 'deliberate';
      select.dispatchEvent(new Event('change'));
    }
    fixture.detectChanges();
    expect(commands).toContainEqual({ kind: 'typing', preset: 'deliberate' });
  });

  it('reveals the active message progressively, freezes on pause and settles on seek', async () => {
    const { fixture, element } = await render(view());
    const full = 'The current explanation.';
    const typingView = (
      status: 'playing' | 'paused' | 'ended',
      typing = true,
    ): WalkthroughDialogueView =>
      view({
        status,
        typing: typing
          ? {
              itemId: 'line:1',
              durationMs: 2000,
              characterCount: Array.from(full).length,
              transition: 'fade',
            }
          : undefined,
      });
    const message = (): HTMLElement | null =>
      element.querySelector<HTMLElement>(
        '[data-testid="walkthrough-dialogue-message-line:1"]',
      );
    const visible = (): string =>
      message()?.querySelector<HTMLElement>('.text span[aria-hidden="true"]')
        ?.textContent ?? '';

    vi.useFakeTimers();
    try {
      fixture.componentRef.setInput('view', typingView('playing'));
      fixture.detectChanges();
      expect(visible()).toBe('');
      expect(message()?.querySelector('.text')?.getAttribute('data-transition')).toBe(
        'fade',
      );
      // The accessible text is complete from the first frame.
      expect(message()?.textContent).toContain(full);

      vi.advanceTimersByTime(200);
      fixture.detectChanges();
      const partial = visible();
      expect(partial.length).toBeGreaterThan(0);
      expect(partial.length).toBeLessThan(full.length);
      expect(full.startsWith(partial)).toBe(true);

      fixture.componentRef.setInput('view', typingView('paused'));
      fixture.detectChanges();
      await Promise.resolve();
      fixture.detectChanges();
      const frozen = visible();
      vi.advanceTimersByTime(1000);
      fixture.detectChanges();
      expect(visible()).toBe(frozen);

      fixture.componentRef.setInput('view', typingView('playing'));
      fixture.detectChanges();
      vi.advanceTimersByTime(400);
      fixture.detectChanges();
      expect(visible().length).toBeGreaterThan(frozen.length);
      expect(full.startsWith(visible())).toBe(true);

      // A seek or any settled reconstruction shows the complete text at once.
      fixture.componentRef.setInput('view', typingView('ended', false));
      fixture.detectChanges();
      expect(visible()).toBe(full);

      // Destroy cancels the one component timer.
      fixture.componentRef.setInput('view', typingView('playing'));
      fixture.detectChanges();
      vi.advanceTimersByTime(100);
      fixture.detectChanges();
      const pending = vi.getTimerCount();
      expect(pending).toBeGreaterThan(0);
      fixture.destroy();
      expect(vi.getTimerCount()).toBeLessThan(pending);
    } finally {
      fixture.destroy();
      vi.useRealTimers();
      TestBed.resetTestingModule();
    }
  });

  it('supports keyboard play and stepping without stealing focus', async () => {
    const { element, commands } = await render(view());
    const region = element.querySelector<HTMLElement>(
      '[data-testid="walkthrough-dialogue"]',
    );
    region?.dispatchEvent(
      new KeyboardEvent('keydown', { key: ' ', bubbles: true }),
    );
    region?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
    );
    region?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }),
    );
    expect(commands).toContainEqual({ kind: 'play' });
    expect(commands).toContainEqual({ kind: 'seek', index: 2 });
    expect(commands).toContainEqual({ kind: 'seek', index: 0 });
  });
});
