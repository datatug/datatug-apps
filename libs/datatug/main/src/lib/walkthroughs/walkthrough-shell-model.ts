import type { WalkthroughStepStatus } from './walkthrough-route-coordinator';
import type { WalkthroughMode } from './walkthrough-state';
import type { WalkthroughDialogueView } from './walkthrough-dialogue-model';

/**
 * The authored chapter content the Guided/Explore shell renders. It carries no
 * project identity, resolved route, capture value or target parameters: the
 * parent runtime owns admission, validation, navigation and progress.
 */
export interface WalkthroughShellChapter {
  readonly title: string;
  readonly why: string;
}

/**
 * The current step as the parent has admitted it.
 *
 * `ordinal` is 1-based; `ordinal` and `total` count the chapter's steps in the
 * current mode, not every declared step.
 */
export interface WalkthroughShellStep {
  readonly id: string;
  readonly title: string;
  readonly why: string;
  /** Authored plaintext; the shell shows it only behind the hint disclosure. */
  readonly hint: string;
  readonly status: WalkthroughStepStatus;
  readonly ordinal: number;
  readonly total: number;
}

/**
 * One checklist row the parent has already filtered to the available steps of
 * this chapter and mode. Clicking a row emits only its own step ID; the shell
 * never marks it complete, skipped or current.
 */
export interface WalkthroughShellChecklistRow {
  readonly id: string;
  readonly title: string;
  readonly status: WalkthroughStepStatus;
  readonly current: boolean;
}

/**
 * Genuine training progress composed by the parent from accepted completions
 * and completed steps only. It never counts Watch, seek, skip or acknowledgement
 * as learner credit.
 */
export interface WalkthroughTrainingCompletionView {
  readonly solvedLabel: string;
  readonly checkpointLabel: string;
  readonly assistanceLabel: string;
  readonly revisionLabel: string;
  readonly completionLabel: string;
  readonly complete: boolean;
  /** Earlier chapters with unfinished or skipped work, as real guide links. */
  readonly incomplete: readonly {
    readonly chapterId: string;
    readonly title: string;
    readonly href: string;
    readonly statusLabel: string;
  }[];
  /** True on the final declared chapter, where the end offer belongs. */
  readonly endOffer: boolean;
}

/** A parent-composed busy/refusal notice, rendered as plain text. */
export interface WalkthroughShellNotice {
  readonly text: string;
  readonly tone: 'info' | 'warning' | 'danger';
}

/**
 * The narrow render model for one admitted chapter state.
 *
 * A body-action step (`boardAction`) renders only its position and **Exit**:
 * the board tutorial owns every other control for that step, so the shell must
 * not duplicate Next/Previous/Show me/Restart/Explore/checklist, and it does not
 * render `notice`/`busy` either — the board tutorial reports those itself.
 */
export interface WalkthroughShellView {
  readonly chapter: WalkthroughShellChapter;
  /** `null` when no declared step is current (for example a terminal state). */
  readonly step: WalkthroughShellStep | null;
  readonly mode: WalkthroughMode;
  /** True only while the current step is an admitted board-action step. */
  readonly boardAction: boolean;
  /**
   * The complete visible label of the target action when the current step's
   * admitted target has a more specific real name (for example `Show Case`).
   * Absent keeps the ordinary `Show me`.
   */
  readonly showTargetLabel?: string;
  readonly checklist: readonly WalkthroughShellChecklistRow[];
  readonly busy: boolean;
  readonly notice?: WalkthroughShellNotice | null;
  readonly canPrevious: boolean;
  readonly canNext: boolean;
  /**
   * The complete visible label of the advance control when that control leaves
   * this chapter: `Next: <following chapter title>`, or the declaration's
   * `Finish` exit. `undefined` when the chapter declares no exit label; the
   * shell then keeps the ordinary `Next`, and it shows a label only where Next
   * really is the chapter exit (Explore always, Guided past its last step).
   */
  readonly nextExitLabel?: string;
  /** Parent marks a read-and-acknowledge step eligible for the explicit Got it. */
  readonly acknowledgeEligible: boolean;
  /**
   * An explicit focus request. The parent increments it after a manual step
   * change; the shell then focuses its heading. An unchanged value never moves
   * focus, so a refreshed or network-delivered status cannot steal it.
   */
  readonly focusRequest?: number;
  /** Parent-composed polite announcement, for example a completion from a signal. */
  readonly announcement?: string;
  /** `/2` genuine progress and, on the final chapter, the end offer. */
  readonly completion?: WalkthroughTrainingCompletionView;
  /**
   * The admitted scripted-dialogue segment of the current step, when it is a
   * `/2` dialogue step. Absent for `/1` and for every non-dialogue step, so the
   * ordinary guide keeps exactly its former model.
   */
  readonly dialogue?: WalkthroughDialogueView;
}

/**
 * Every explicit user intent the shell can emit. It never navigates, executes,
 * records progress or acknowledges on its own: the parent runtime decides what
 * each command means.
 */
export type WalkthroughShellCommand =
  | { readonly kind: 'show-target' }
  | { readonly kind: 'previous' }
  | { readonly kind: 'next' }
  | { readonly kind: 'skip' }
  | { readonly kind: 'acknowledge'; readonly stepId: string }
  | { readonly kind: 'restart' }
  | { readonly kind: 'explore' }
  | { readonly kind: 'exit' }
  | { readonly kind: 'copy-link' }
  | { readonly kind: 'select-step'; readonly stepId: string }
  | { readonly kind: 'open-chapter'; readonly chapterId: string };
