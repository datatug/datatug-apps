import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { DOCUMENT } from '@angular/common';
import {
  IonButton,
  IonCard,
  IonCardContent,
  IonItemDivider,
  IonLabel,
  IonSpinner,
} from '@ionic/angular';
import type { WalkthroughStepStatus } from './walkthrough-route-coordinator';
import type {
  WalkthroughShellCommand,
  WalkthroughShellView,
} from './walkthrough-shell-model';
import { WalkthroughDialogueComponent } from './walkthrough-dialogue.component';
import type { WalkthroughDialogueCommand } from './walkthrough-dialogue-model';

/**
 * The live Ionic overlays whose presence means Escape belongs to them, not to
 * this shell. Ionic hides a dismissed overlay with `overlay-hidden` before
 * removing it, so only an unhidden element counts as "open above" the shell.
 */
const IONIC_OVERLAY_SELECTOR =
  'ion-modal, ion-popover, ion-alert, ion-action-sheet';

/**
 * The presentational Guided/Explore controls for an admitted walkthrough
 * chapter. It renders authored copy, step status and this tab's admitted rows,
 * and emits one typed command per explicit user action.
 *
 * It never navigates, executes a target, subscribes to activity, records
 * progress, persists anything or focuses itself on a status change; the parent
 * runtime owns all of that. In a board-action step it renders only the position
 * strip and Exit, because the board tutorial is the sole control owner there.
 */
@Component({
  selector: 'sneat-datatug-walkthrough-shell',
  templateUrl: './walkthrough-shell.component.html',
  styleUrls: ['./walkthrough-shell.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    IonButton,
    IonCard,
    IonCardContent,
    IonItemDivider,
    IonLabel,
    IonSpinner,
    WalkthroughDialogueComponent,
  ],
})
export class WalkthroughShellComponent {
  readonly view = input.required<WalkthroughShellView>();
  readonly shellCommand = output<WalkthroughShellCommand>();
  readonly dialogueCommand = output<WalkthroughDialogueCommand>();

  private readonly document = inject(DOCUMENT);
  private readonly injector = inject(Injector);
  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');
  private readonly collapseToggle =
    viewChild<ElementRef<HTMLElement>>('collapseToggle');

  /** Local disclosure state only; it is never reported to the parent. */
  protected readonly collapsed = signal(false);
  protected readonly checklistOpen = signal(false);

  /** A hint belongs to one step, so expanding it does not leak to the next. */
  protected readonly hintOpen = linkedSignal<string, boolean>({
    source: () => this.view().step?.id ?? '',
    computation: () => false,
  });

  protected readonly landmarkLabel = computed(
    () => `Walkthrough: ${this.view().chapter.title}`,
  );

  /**
   * The single advance affordance. Guided offers `Skip step` while the current
   * step is pending and `Next` once it is completed or skipped; Explore always
   * offers `Next`, because Explore never records a synthetic skip and its exit
   * is never gated on the checklist. A missing current step still offers `Next`.
   */
  protected readonly advance = computed<'next' | 'skip'>(() => {
    const view = this.view();
    if (view.mode === 'explore') return 'next';
    return view.step && view.step.status === 'pending' ? 'skip' : 'next';
  });

  /**
   * The advance control leaves the chapter in Explore always, and in Guided on
   * its last (or honest empty) step. Only then is its label the parent's chapter
   * exit (REQ:chapter-next-exit); an intermediate Guided Next stays plain `Next`.
   */
  protected readonly advanceLabel = computed(() => {
    const view = this.view();
    const step = view.step;
    const exitsChapter =
      view.mode === 'explore' || step === null || step.ordinal === step.total;
    return exitsChapter && view.nextExitLabel ? view.nextExitLabel : 'Next';
  });

  /** Explicit `Got it` only for a pending step the parent marked eligible. */
  protected readonly acknowledgeEligible = computed(() => {
    const view = this.view();
    return view.acknowledgeEligible === true && view.step?.status === 'pending';
  });

  private focusGeneration = 0;
  private focusRequestSeen = false;
  private lastFocusRequest = 0;

  public constructor() {
    // A focus request is the only reason this component ever moves focus to its
    // heading. The first observed value is the parent's current counter, not a
    // request: an initial render (or a refreshed status) must not steal focus.
    effect(() => {
      const request = this.view().focusRequest ?? 0;
      if (!this.focusRequestSeen) {
        this.focusRequestSeen = true;
        this.lastFocusRequest = request;
        return;
      }
      if (request === this.lastFocusRequest) return;
      this.lastFocusRequest = request;
      // An explicit request means the visitor changed step; reveal the heading
      // it is about before moving focus to it.
      this.collapsed.set(false);
      this.focusAfterRender(() => this.heading()?.nativeElement);
    });

    inject(DestroyRef).onDestroy(() => {
      // Fence a scheduled focus so it cannot land after the component is gone.
      this.focusGeneration++;
    });
  }

  protected stepStatusLabel(status: WalkthroughStepStatus): string {
    switch (status) {
      case 'complete':
        return 'Completed';
      case 'skipped':
        return 'Skipped';
      default:
        return 'Not yet completed';
    }
  }

  protected toggleCollapsed(): void {
    this.collapsed.update((collapsed) => !collapsed);
  }

  protected toggleChecklist(): void {
    this.checklistOpen.update((open) => !open);
  }

  protected toggleHint(): void {
    this.hintOpen.update((open) => !open);
  }

  /**
   * Escape collapses the shell only while focus is inside it (the binding is on
   * the shell element, never on the document) and only when no Ionic overlay is
   * open above it.
   */
  protected collapseOnEscape(event: Event): void {
    const view = this.view();
    if (view.boardAction || this.collapsed()) return;
    if (this.ionicOverlayAbove()) return;
    event.preventDefault();
    this.collapsed.set(true);
    // The pressed control may be inside the body that just left the DOM.
    this.focusAfterRender(() => this.collapseToggle()?.nativeElement);
  }

  protected showTarget(): void {
    this.emit({ kind: 'show-target' });
  }

  protected previous(): void {
    this.emit({ kind: 'previous' });
  }

  protected next(): void {
    this.emit({ kind: 'next' });
  }

  protected skip(): void {
    this.emit({ kind: 'skip' });
  }

  /**
   * The displayed step id is part of the command: a stale DOM that survived a
   * manual step change cannot acknowledge the step that is current now.
   */
  protected acknowledge(): void {
    const stepId = this.view().step?.id;
    if (stepId === undefined) return;
    this.emit({ kind: 'acknowledge', stepId });
  }

  protected copyLink(): void {
    this.emit({ kind: 'copy-link' });
  }

  protected restart(): void {
    this.emit({ kind: 'restart' });
  }

  protected explore(): void {
    this.emit({ kind: 'explore' });
  }

  protected exit(): void {
    this.emit({ kind: 'exit' });
  }

  protected selectStep(stepId: string): void {
    this.emit({ kind: 'select-step', stepId });
  }

  /**
   * The progress card's earlier-chapter link keeps its canonical href; a plain
   * left click stays an in-app chapter change through the parent runtime.
   */
  protected openChapter(event: MouseEvent, chapterId: string): void {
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
    this.emit({ kind: 'open-chapter', chapterId });
  }

  protected dialogue(command: WalkthroughDialogueCommand): void {
    this.dialogueCommand.emit(command);
  }

  /**
   * One guard for every emitted intent: a busy parent accepts nothing but
   * Exit, a board-action step accepts nothing but Exit because the board
   * tutorial owns the rest, and a disabled advance/return never fires even if
   * something activates it programmatically.
   */
  private emit(command: WalkthroughShellCommand): void {
    const view = this.view();
    if (command.kind === 'exit') {
      this.shellCommand.emit(command);
      return;
    }
    if (view.busy || view.boardAction) return;
    switch (command.kind) {
      case 'next':
        if (!view.canNext) return;
        break;
      case 'previous':
        if (!view.canPrevious) return;
        break;
      case 'acknowledge':
        if (!this.acknowledgeEligible()) return;
        break;
      default:
        break;
    }
    this.shellCommand.emit(command);
  }

  private focusAfterRender(target: () => HTMLElement | undefined): void {
    const generation = ++this.focusGeneration;
    afterNextRender(
      () => {
        if (generation !== this.focusGeneration) return;
        const element = target();
        // The body is the guide's own scroll region, so focus is moved without
        // letting the browser scroll the page behind the dock; the target is
        // then revealed inside that region (a no-op when it is already visible).
        element?.focus({ preventScroll: true });
        element?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      },
      { injector: this.injector },
    );
  }

  private ionicOverlayAbove(): boolean {
    return Array.from(
      this.document.querySelectorAll(IONIC_OVERLAY_SELECTOR),
    ).some((overlay) => !overlay.classList.contains('overlay-hidden'));
  }
}
