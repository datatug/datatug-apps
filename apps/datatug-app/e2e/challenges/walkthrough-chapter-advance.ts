import { expect, type Page } from '@playwright/test';

/**
 * The pinned 37eb declaration gives every Phantom Orders chapter two Guided
 * steps: the scripted debrief and the challenge it waits for. The Explore-only
 * `*-case` step is not part of the Guided walk, so the shell reports
 * `Step 1 of 2` and `Step 2 of 2`.
 */
export const INCIDENT_REPLAY_GUIDED_STEPS = 2;

export interface CompletedChapterAdvance {
  /** The exact authored title of the chapter being left. */
  readonly chapterTitle: string;
  /** The chapter's declared Guided step count, from the pinned declaration. */
  readonly guidedSteps: number;
  /** The following chapter's exact authored title; `null` for the last one. */
  readonly nextChapterTitle: string | null;
}

/**
 * Leaves a chapter through its authored controls after a genuine pass.
 *
 * A validated challenge releases the waiting debrief, but that debrief still
 * plays the remaining authored messages before its step is credited. Waiting
 * for the dialogue wait to disappear is therefore not the same as the dialogue
 * finishing, and one Next is not the whole chapter: an intermediate Next moves
 * to the next declared step, and only the final step's Next names the chapter
 * exit. This walks the declared completed steps one real Next at a time, never
 * Skip, and proves the exit label names the actual destination before it is
 * clicked.
 */
export async function advanceCompletedChapter(
  page: Page,
  expected: CompletedChapterAdvance,
): Promise<void> {
  const dialogue = page.getByTestId('walkthrough-dialogue');
  const wait = page.getByTestId('walkthrough-dialogue-wait');
  const position = page.getByTestId('walkthrough-shell-position');
  const status = page.getByTestId('walkthrough-shell-step-status');
  const next = page.getByTestId('walkthrough-shell-next');
  const skip = page.getByTestId('walkthrough-shell-skip');

  // The pass releases the debrief; it must actually reach its authored segment
  // end before the debrief step can be complete.
  await expect(dialogue).toHaveAttribute(
    'data-status',
    /(?:segment-end|ended)/u,
    { timeout: 60_000 },
  );
  await expect(wait).toBeHidden();
  await expect(status).toHaveAttribute('data-status', 'complete', {
    timeout: 60_000,
  });

  // Advance only across the chapter's declared completed steps, each through
  // the one real Next control. Nothing is skipped and nothing is double-clicked.
  for (let ordinal = 1; ordinal < expected.guidedSteps; ordinal++) {
    await expect(position).toContainText(expected.chapterTitle);
    await expect(position).toContainText(
      `Step ${String(ordinal)} of ${String(expected.guidedSteps)}`,
    );
    await expect(skip).toHaveCount(0);
    await expect(next).toHaveText('Next');
    await next.click();
    await expect(position).toContainText(
      `Step ${String(ordinal + 1)} of ${String(expected.guidedSteps)}`,
      { timeout: 60_000 },
    );
    await expect(status).toHaveAttribute('data-status', 'complete', {
      timeout: 60_000,
    });
  }

  await expect(position).toContainText(
    `Step ${String(expected.guidedSteps)} of ${String(expected.guidedSteps)}`,
  );
  await expect(status).toHaveAttribute('data-status', 'complete');
  await expect(skip).toHaveCount(0);

  // Before leaving, the real Next label must name the real destination: the
  // following chapter's authored title, or the declaration's Finish exit.
  const exitLabel =
    expected.nextChapterTitle === null
      ? 'Finish'
      : `Next: ${expected.nextChapterTitle}`;
  await expect(next).toHaveText(exitLabel, { timeout: 60_000 });

  if (expected.nextChapterTitle === null) {
    // The final step's completion already exposes the story summary card with
    // its checkpoints, Replay and Finish. The declaration finishes with
    // `{ kind: 'index' }`, so the shell's own Finish leaves the walkthrough via
    // `#leaveChapter` and discards that offer; the caller must assert the
    // summary here, while it is still on screen, and this helper must not click
    // Finish.
    await expect(page.getByTestId('walkthrough-training-progress')).toBeVisible(
      {
        timeout: 90_000,
      },
    );
    return;
  }

  // Leaving a non-final chapter really clicks its authored Next.
  await next.click();

  // The following chapter is reached at its own first Guided step.
  await expect(position).toContainText(expected.nextChapterTitle, {
    timeout: 60_000,
  });
  await expect(position).toContainText(
    `Step 1 of ${String(expected.guidedSteps)}`,
    { timeout: 60_000 },
  );
}
