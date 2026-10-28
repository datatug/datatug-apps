import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { Router } from '@angular/router';
import { IonButton } from '@ionic/angular';
import type {
  WalkthroughDialogueCommand,
  WalkthroughDialogueItem,
  WalkthroughDialogueView,
} from './walkthrough-dialogue-model';
import type {
  WalkthroughTrainingSpeed,
  WalkthroughTrainingTypingPreset,
} from './walkthrough-state';

const SPEEDS: readonly WalkthroughTrainingSpeed[] = [0.5, 1, 2, 4];

const TYPING_PRESETS: readonly {
  readonly value: WalkthroughTrainingTypingPreset;
  readonly label: string;
}[] = [
  { value: 'authored', label: 'Authored' },
  { value: 'natural', label: 'Natural · 30 cps' },
  { value: 'fast', label: 'Fast · 80 cps' },
  { value: 'deliberate', label: 'Deliberate · 15 cps' },
];

/** How often the transient typing reveal advances a character batch. */
const TYPING_FRAME_MS = 40;


/**
 * One scripted dialogue segment inside the persistent walkthrough guide.
 *
 * It renders the settled transcript the parent computed from the real
 * Chatwright timeline: actor-labelled plain messages, declared attachments and
 * inert event markers. It owns no timer, transport, chapter cursor, completion
 * or persistence; it emits one typed intent per explicit visitor action, and
 * the parent runtime decides what that intent may do.
 *
 * Play/Watch here are presentation modes only. They never change the existing
 * Guided/Explore navigation modes and never enable a Test namespace from a URL.
 */
@Component({
  selector: 'sneat-datatug-walkthrough-dialogue',
  templateUrl: './walkthrough-dialogue.component.html',
  styleUrls: ['./walkthrough-dialogue.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonButton],
})
export class WalkthroughDialogueComponent {
  readonly view = input.required<WalkthroughDialogueView>();
  readonly dialogueCommand = output<WalkthroughDialogueCommand>();

  private readonly router = inject(Router);

  protected readonly speeds = SPEEDS;
  protected readonly typingPresets = TYPING_PRESETS;

  /**
   * Transient reveal progress for the one message the parent marked as typing.
   * It is presentation only and never leaves this component.
   */
  private readonly revealedCharacters = signal(0);
  private typingKey = '';

  public constructor() {
    // One timer, scoped to the active typing message. Pausing removes the timer
    // and keeps the revealed prefix frozen; a seek or settled view removes the
    // typing mark entirely, so those always show the complete text.
    effect((onCleanup) => {
      const view = this.view();
      const typing = view.typing;
      const key = typing?.itemId ?? '';
      if (key !== this.typingKey) {
        this.typingKey = key;
        this.revealedCharacters.set(0);
      }
      if (typing === undefined || view.status !== 'playing') return;
      const characters = typing.characterCount;
      if (characters <= 0) return;
      const durationMs = Math.max(1, typing.durationMs);
      const step = Math.max(
        1,
        Math.ceil((characters * TYPING_FRAME_MS) / durationMs),
      );
      const timer = setInterval(() => {
        this.revealedCharacters.update((revealed) => {
          const next = Math.min(characters, revealed + step);
          if (next >= characters) clearInterval(timer);
          return next;
        });
      }, TYPING_FRAME_MS);
      onCleanup(() => clearInterval(timer));
    });
  }

  protected readonly playing = computed(
    () => this.view().status === 'playing',
  );
  protected readonly ended = computed(() => this.view().status === 'ended');
  protected readonly empty = computed(
    () => this.view().firstIndex < 0 || this.view().lastIndex < 0,
  );
  protected readonly playDisabled = computed(() => {
    const view = this.view();
    return view.waiting || view.status === 'playing' || view.status === 'ended';
  });
  protected readonly pauseDisabled = computed(
    () => this.view().status !== 'playing',
  );
  protected readonly positionLabel = computed(() => {
    const view = this.view();
    if (view.firstIndex < 0) return 'No scripted events';
    return `Event ${String(view.cursor - view.firstIndex + 1)} of ${String(
      view.lastIndex - view.firstIndex + 1,
    )}`;
  });
  protected readonly statusLabel = computed(() => {
    const view = this.view();
    switch (view.status) {
      case 'playing':
        return view.mode === 'watch' ? 'Watching' : 'Playing';
      case 'waiting':
        return 'Waiting for your validation';
      case 'ended':
        return view.mode === 'watch'
          ? 'Reference playback ended · choose Play to complete this step'
          : 'Dialogue complete';
      default:
        return view.mode === 'watch' ? 'Paused (Watch)' : 'Paused';
    }
  });

  protected itemId(item: WalkthroughDialogueItem): string {
    return item.id;
  }

  protected isMessage(item: WalkthroughDialogueItem): boolean {
    return item.kind === 'message';
  }

  /**
   * The visible prefix of one message. A message that is not the active typing
   * target always shows its settled text; the accessible full text is rendered
   * separately by the template.
   */
  protected visibleText(item: WalkthroughDialogueItem): string {
    if (item.kind !== 'message') return '';
    const typing = this.view().typing;
    if (typing === undefined || typing.itemId !== item.id) return item.text;
    const characters = Array.from(item.text);
    return characters
      .slice(0, Math.min(characters.length, this.revealedCharacters()))
      .join('');
  }

  protected typingFor(item: WalkthroughDialogueItem): boolean {
    return item.kind === 'message' && this.view().typing?.itemId === item.id;
  }

  protected play(): void {
    if (this.playDisabled()) return;
    this.emit({ kind: 'play' });
  }

  protected pause(): void {
    if (this.pauseDisabled()) return;
    this.emit({ kind: 'pause' });
  }

  protected setMode(mode: 'play' | 'watch'): void {
    if (this.view().mode === mode) return;
    this.emit({ kind: 'mode', mode });
  }

  protected setSpeed(event: Event): void {
    const value = Number((event.target as HTMLSelectElement | null)?.value);
    const speed = SPEEDS.find((candidate) => candidate === value);
    if (speed === undefined) return;
    this.emit({ kind: 'speed', speed });
  }

  protected setTypingPreset(event: Event): void {
    const value = (event.target as HTMLSelectElement | null)?.value;
    const preset = TYPING_PRESETS.find(
      (candidate) => candidate.value === value,
    )?.value;
    if (preset === undefined) return;
    if (preset === this.view().typingPreset) return;
    this.emit({ kind: 'typing', preset });
  }

  protected setReducedMotion(event: Event): void {
    const enabled = Boolean(
      (event.target as HTMLInputElement | null)?.checked,
    );
    this.emit({ kind: 'reduced-motion', enabled });
  }

  protected seekTo(event: Event): void {
    const relative = Number((event.target as HTMLInputElement | null)?.value);
    const view = this.view();
    if (!Number.isSafeInteger(relative) || !view.canSeek || view.firstIndex < 0)
      return;
    const index = Math.min(view.lastIndex, view.firstIndex + relative);
    if (index === view.cursor) return;
    this.emit({ kind: 'seek', index });
  }

  protected stepBy(delta: number): void {
    const view = this.view();
    if (!view.canSeek || view.firstIndex < 0) return;
    const index = Math.min(
      view.lastIndex,
      Math.max(view.firstIndex, view.cursor + delta),
    );
    if (index === view.cursor) return;
    this.emit({ kind: 'seek', index });
  }

  protected seekStart(): void {
    const view = this.view();
    if (!view.canSeek || view.firstIndex < 0) return;
    this.emit({ kind: 'seek', index: view.firstIndex });
  }

  protected seekEnd(): void {
    const view = this.view();
    if (!view.canSeek || view.lastIndex < 0) return;
    this.emit({ kind: 'seek', index: view.lastIndex });
  }

  protected openChallenge(stepId: string): void {
    this.emit({ kind: 'open-challenge', stepId });
  }

  /**
   * The Case link keeps its guarded canonical href; a plain left click stays
   * in-app, exactly like the guide's existing Show Case link. A modified click
   * is left to the browser.
   */
  protected openCase(event: MouseEvent, href: string): void {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    void this.router.navigateByUrl(href);
  }

  /**
   * Keyboard shortcuts are available only while focus is on the player itself
   * (or its transcript), never globally and never on a status change. Typing in
   * a form control keeps its own keys.
   */
  protected onKeydown(event: KeyboardEvent): void {
    const target = event.target;
    if (
      target instanceof HTMLElement &&
      (target.closest('button, select, input, a, ion-button') !== null ||
        target !== event.currentTarget)
    ) {
      return;
    }
    switch (event.key) {
      case ' ':
      case 'Spacebar':
        event.preventDefault();
        if (this.playing()) this.pause();
        else if (!this.playDisabled()) this.play();
        return;
      case 'ArrowRight':
        event.preventDefault();
        this.stepBy(1);
        return;
      case 'ArrowLeft':
        event.preventDefault();
        this.stepBy(-1);
        return;
      case 'Home':
        event.preventDefault();
        this.seekStart();
        return;
      case 'End':
        event.preventDefault();
        this.seekEnd();
        return;
      default:
        return;
    }
  }

  private emit(command: WalkthroughDialogueCommand): void {
    this.dialogueCommand.emit(command);
  }
}
