import type {
  WalkthroughTrainingPresentationMode,
  WalkthroughTrainingSpeed,
  WalkthroughTrainingTypingPreset,
} from './walkthrough-state';

/**
 * The render model of one admitted scripted-dialogue segment.
 *
 * It is presentation only: the parent runtime has already resolved the locale,
 * built the real Chatwright timeline, filtered the settled transcript to the
 * declared segment, and decided whether a challenge barrier is waiting. The
 * view never carries an executable capability, a learner result or a second
 * copy of chapter navigation; Play/Watch here never change Guided/Explore.
 */
export type WalkthroughDialogueStatus =
  | 'paused'
  | 'playing'
  | 'waiting'
  | 'ended';

export interface WalkthroughDialogueMessageView {
  readonly kind: 'message';
  /** Stable occurrence identity, never a content or grading ID. */
  readonly id: string;
  readonly actorId: string;
  readonly actorName: string;
  readonly text: string;
  readonly attachmentIds: readonly string[];
  /**
   * Supplied fiction from an earlier chapter, declared by this segment. It is
   * visible as context and never completes anything there.
   */
  readonly prerequisite: boolean;
  readonly timelineIndex: number;
}

export interface WalkthroughDialogueMarkerView {
  readonly kind: 'marker';
  readonly id: string;
  readonly timelineIndex: number;
  /** Human label of the declared event, for example "Evidence revealed". */
  readonly label: string;
  readonly detail?: string;
  /**
   * Only an explicit visitor action may open the pinned native target or the
   * current chapter's supplied Case.
   */
  readonly action?:
    | {
        readonly kind: 'open-challenge';
        readonly stepId: string;
        readonly label: string;
      }
    | {
        readonly kind: 'view-case';
        readonly stepId: string;
        /** The already admitted chapter Case address, or a guarded real href. */
        readonly href: string;
        readonly label: string;
      };
}

export type WalkthroughDialogueItem =
  | WalkthroughDialogueMessageView
  | WalkthroughDialogueMarkerView;

export interface WalkthroughDialogueView {
  readonly chapterId: string;
  readonly stepId: string;
  readonly segmentId: string;
  readonly mode: WalkthroughTrainingPresentationMode;
  readonly status: WalkthroughDialogueStatus;
  readonly speed: WalkthroughTrainingSpeed;
  readonly reducedMotion: boolean;
  readonly typingPreset: WalkthroughTrainingTypingPreset;
  /**
   * The one message currently revealing itself during continuous forward
   * playback. Absent for a seek, a direct reconstruction, reduced motion or a
   * settled transcript, so those always show the complete text immediately.
   * The component never writes this back into content or state.
   */
  readonly typing?: {
    readonly itemId: string;
    readonly durationMs: number;
    readonly characterCount: number;
    readonly transition: 'none' | 'fade';
  };
  /** Inclusive segment range, 0-based; both are -1 for an empty segment. */
  readonly firstIndex: number;
  readonly lastIndex: number;
  readonly cursor: number;
  readonly messageCount: number;
  /** Rendered messages and inert markers up to and including the cursor. */
  readonly items: readonly WalkthroughDialogueItem[];
  /** True when a live challenge barrier blocks forward Play. */
  readonly waiting: boolean;
  /** The challenge step and checkpoint of the blocking barrier, when waiting. */
  readonly wait?: {
    readonly stepId: string;
    readonly checkpointId: string;
    readonly label: string;
  };
  readonly playable: boolean;
  readonly canSeek: boolean;
  readonly announcement: string;
}

/** Every explicit dialogue intent. The parent owns the resulting effects. */
export type WalkthroughDialogueCommand =
  | { readonly kind: 'play' }
  | { readonly kind: 'pause' }
  | { readonly kind: 'seek'; readonly index: number }
  | { readonly kind: 'mode'; readonly mode: WalkthroughTrainingPresentationMode }
  | { readonly kind: 'speed'; readonly speed: WalkthroughTrainingSpeed }
  | { readonly kind: 'reduced-motion'; readonly enabled: boolean }
  | {
      readonly kind: 'typing';
      readonly preset: WalkthroughTrainingTypingPreset;
    }
  | {
      readonly kind: 'open-challenge';
      readonly stepId: string;
    };
