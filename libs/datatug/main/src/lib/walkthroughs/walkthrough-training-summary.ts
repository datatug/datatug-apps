/**
 * Pure summary of one `/2` training session's genuine learner progress.
 *
 * It reads only the declaration, the existing `/1` progress record and the
 * bounded accepted native-completion receipts scoped to the current exact
 * source pins. Watching, seeking, skipped steps and acknowledged UI state can
 * never increase a count here.
 *
 * This module does not read storage, execute anything, navigate or award
 * anything. The parent runtime composes its labels and the real chapter links.
 */
import type {
  WalkthroughChapter,
  WalkthroughDeclaration,
  WalkthroughStep,
} from './walkthrough-contract';
import type {
  WalkthroughMode,
  WalkthroughProgress,
  WalkthroughTrainingPins,
} from './walkthrough-state';

/**
 * The accepted completion evidence a summary may count, with its exact pins.
 * The runtime keeps the opaque attempt identity out of this pure view.
 */
export interface WalkthroughTrainingScopedCompletion {
  readonly chapterId: string;
  readonly challengeStepId: string;
  readonly checkpointId: string;
  readonly outcome: 'passed';
  readonly complete: true;
  readonly assisted?: boolean;
  readonly contentPin: WalkthroughTrainingPins['contentPin'];
  readonly declarationSha256: string;
  readonly narrativeSha256: string;
  readonly trainingPackageSha256: string;
}

export type WalkthroughTrainingAssistance =
  | 'none'
  | 'unassisted'
  | 'assisted'
  | 'unknown';

export interface WalkthroughTrainingIncompleteChapter {
  readonly chapterId: string;
  readonly title: string;
  readonly href: string;
  readonly status: 'not-started' | 'skipped' | 'incomplete';
}

export interface WalkthroughTrainingSummary {
  readonly solvedChallengeChapters: number;
  readonly challengeChapterCount: number;
  readonly acceptedCheckpoints: number;
  readonly mappedCheckpoints: number;
  /**
   * True only when every step eligible in the active mode and every mapped
   * checkpoint is accepted. A step declared for the other mode is not required
   * here, and is never reported as completed on its behalf.
   */
  readonly storyComplete: boolean;
  readonly assistance: WalkthroughTrainingAssistance;
  readonly assistedCompletions: number;
  readonly unknownAssistedCompletions: number;
  readonly completionCount: number;
  readonly solvedLabel: string;
  readonly checkpointLabel: string;
  readonly assistanceLabel: string;
  readonly revisionLabel: string;
  readonly completionLabel: string;
  /**
   * Earlier chapters with an unfinished, skipped or not-started required step;
   * never the current one.
   */
  readonly incompleteEarlier: readonly WalkthroughTrainingIncompleteChapter[];
}

export interface WalkthroughTrainingSummaryInput {
  readonly declaration: WalkthroughDeclaration;
  readonly progress: WalkthroughProgress;
  readonly completions: readonly WalkthroughTrainingScopedCompletion[];
  readonly pins: WalkthroughTrainingPins;
  /** The active Guided/Explore mode whose declared steps are required. */
  readonly mode: WalkthroughMode;
  readonly currentChapterId: string;
  readonly contentCommit: string;
  readonly packageRevision: string;
  readonly chapterHref: (chapterId: string) => string;
}

interface MappedCheckpoint {
  readonly chapter: WalkthroughChapter;
  readonly step: WalkthroughStep;
  readonly checkpointId: string;
}

function mappedCheckpoints(
  chapter: WalkthroughChapter,
): readonly MappedCheckpoint[] {
  const mapped: MappedCheckpoint[] = [];
  for (const step of chapter.steps) {
    if (step.kind !== 'challenge' || step.done.kind !== 'challenge-passed') {
      continue;
    }
    const checkpoint = step.done.checkpoints?.[0];
    if (checkpoint === undefined || checkpoint.completion !== 'whole-challenge') {
      continue;
    }
    mapped.push({ chapter, step, checkpointId: checkpoint.id });
  }
  return mapped;
}

function pinsEqual(
  completion: WalkthroughTrainingScopedCompletion,
  pins: WalkthroughTrainingPins,
): boolean {
  const pin = pins.contentPin;
  const completionPin = completion.contentPin;
  const sameContentPin =
    pin.kind === 'git'
      ? completionPin.kind === 'git' && completionPin.commit === pin.commit
      : completionPin.kind === 'digest' && completionPin.sha256 === pin.sha256;
  return (
    sameContentPin &&
    completion.declarationSha256 === pins.declarationSha256 &&
    completion.narrativeSha256 === pins.narrativeSha256 &&
    completion.trainingPackageSha256 === pins.trainingPackageSha256
  );
}

function hasAcceptedCompletion(
  completions: readonly WalkthroughTrainingScopedCompletion[],
  mapped: MappedCheckpoint,
): boolean {
  return completions.some(
    (completion) =>
      completion.chapterId === mapped.chapter.id &&
      completion.challengeStepId === mapped.step.id &&
      completion.checkpointId === mapped.checkpointId &&
      completion.outcome === 'passed' &&
      completion.complete,
  );
}

function chapterComplete(
  chapter: WalkthroughChapter,
  progress: WalkthroughProgress,
  mode: WalkthroughMode,
): boolean {
  // Vacuously complete: a chapter that declares no step for this mode has
  // nothing unfinished in it. A step declared only for the other mode is not
  // required, and is never counted as completed.
  return chapter.steps
    .filter((step) => step.modes.includes(mode))
    .every((step) => progress.completed.includes(step.id));
}

function revisionLabel(input: WalkthroughTrainingSummaryInput): string {
  const story = input.declaration.revision.slice(0, 12);
  const commit = input.contentCommit.slice(0, 7);
  const parts = [`Story ${story}`, `package revision ${input.packageRevision}`];
  if (commit !== '') parts.push(`content ${commit}`);
  return parts.join(' · ');
}

export function buildWalkthroughTrainingSummary(
  input: WalkthroughTrainingSummaryInput,
): WalkthroughTrainingSummary {
  // Scope every count to the exact pins of this admission. A record retained
  // under another pin can never be read as current progress.
  const completions = input.completions.filter((completion) =>
    pinsEqual(completion, input.pins),
  );
  const challengeChapters = input.declaration.chapters
    .map((chapter) => ({
      chapter,
      checkpoints: mappedCheckpoints(chapter),
    }))
    .filter((entry) => entry.checkpoints.length > 0);
  const mappedCheckpointsCount = challengeChapters.reduce(
    (count, entry) => count + entry.checkpoints.length,
    0,
  );
  let acceptedCheckpoints = 0;
  let solvedChallengeChapters = 0;
  for (const entry of challengeChapters) {
    const accepted = entry.checkpoints.filter((checkpoint) =>
      hasAcceptedCompletion(completions, checkpoint),
    ).length;
    acceptedCheckpoints += accepted;
    if (accepted === entry.checkpoints.length) solvedChallengeChapters += 1;
  }

  const assistedCompletions = completions.filter(
    (completion) => completion.assisted === true,
  ).length;
  const unknownAssistedCompletions = completions.filter(
    (completion) => completion.assisted === undefined,
  ).length;
  const assistance: WalkthroughTrainingAssistance =
    completions.length === 0
      ? 'none'
      : unknownAssistedCompletions > 0
        ? 'unknown'
        : assistedCompletions > 0
          ? 'assisted'
          : 'unassisted';

  const allStepsComplete = input.declaration.chapters.every((chapter) =>
    chapterComplete(chapter, input.progress, input.mode),
  );
  const storyComplete =
    challengeChapters.length > 0 &&
    solvedChallengeChapters === challengeChapters.length &&
    allStepsComplete;

  const currentIndex = input.declaration.chapters.findIndex(
    (chapter) => chapter.id === input.currentChapterId,
  );
  const incompleteEarlier: WalkthroughTrainingIncompleteChapter[] = [];
  for (const chapter of input.declaration.chapters) {
    const index = input.declaration.chapters.indexOf(chapter);
    if (currentIndex >= 0 && index >= currentIndex) continue;
    const checkpoints = mappedCheckpoints(chapter);
    const unsolved = checkpoints.some(
      (checkpoint) => !hasAcceptedCompletion(completions, checkpoint),
    );
    const incomplete = !chapterComplete(chapter, input.progress, input.mode);
    if (!unsolved && !incomplete) continue;
    const requiredSteps = chapter.steps.filter((step) =>
      step.modes.includes(input.mode),
    );
    const skipped = requiredSteps.some((step) =>
      input.progress.skipped.includes(step.id),
    );
    // Nothing in this chapter was started in the active mode and no mapped
    // checkpoint was accepted: the visitor entered at a later chapter and never
    // touched it. A completed step without a receipt is still only partially
    // started, never "not started".
    const started = requiredSteps.some(
      (step) =>
        input.progress.completed.includes(step.id) ||
        input.progress.skipped.includes(step.id),
    );
    const status =
      skipped
        ? 'skipped'
        : !started &&
            !checkpoints.some((checkpoint) =>
              hasAcceptedCompletion(completions, checkpoint),
            )
          ? 'not-started'
          : 'incomplete';
    incompleteEarlier.push({
      chapterId: chapter.id,
      title: chapter.title,
      href: input.chapterHref(chapter.id),
      status,
    });
  }

  const assistanceLabel =
    assistance === 'none'
      ? 'No accepted validations yet'
      : assistance === 'unknown'
        ? `${String(unknownAssistedCompletions)} of ${String(
            completions.length,
          )} accepted validations have unknown assistance (older record)`
        : assistance === 'assisted'
          ? `Assisted · ${String(assistedCompletions)} of ${String(
              completions.length,
            )} accepted validations declared help`
          : 'Unassisted · every accepted validation was unaided';

  const completionLabel = storyComplete
    ? 'Story complete — every step available in this mode and mapped checkpoint is accepted.'
    : `Progress only · ${String(solvedChallengeChapters)} of ${String(
        challengeChapters.length,
      )} challenge chapters solved. Nothing here claims a pass that was not accepted.`;

  return {
    solvedChallengeChapters,
    challengeChapterCount: challengeChapters.length,
    acceptedCheckpoints,
    mappedCheckpoints: mappedCheckpointsCount,
    storyComplete,
    assistance,
    assistedCompletions,
    unknownAssistedCompletions,
    completionCount: completions.length,
    solvedLabel: `${String(solvedChallengeChapters)} of ${String(
      challengeChapters.length,
    )} challenge chapters solved`,
    checkpointLabel: `${String(acceptedCheckpoints)} of ${String(
      mappedCheckpointsCount,
    )} mapped checkpoints accepted`,
    assistanceLabel,
    revisionLabel: revisionLabel(input),
    completionLabel,
    incompleteEarlier,
  };
}
