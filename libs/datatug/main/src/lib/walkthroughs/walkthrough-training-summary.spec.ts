import { describe, expect, it } from 'vitest';
import type {
  WalkthroughChapter,
  WalkthroughDeclaration,
  WalkthroughStep,
} from './walkthrough-contract';
import type {
  WalkthroughProgress,
  WalkthroughTrainingPins,
} from './walkthrough-state';
import {
  buildWalkthroughTrainingSummary,
  type WalkthroughTrainingScopedCompletion,
} from './walkthrough-training-summary';

/**
 * The declared chapters use the real six-case shape of the pinned Phantom
 * Orders declaration: a training Case that only Explore can open, a Guided-only
 * debrief dialogue, and a challenge required by both modes. The content itself
 * is not re-authored here; the pure summary only needs that declared shape.
 */
const CHAPTERS = [
  'duplicate-payments',
  'payment-impact',
  'failure-window',
  'retry-evidence',
  'root-cause',
  'prevention',
] as const;

const PINS: WalkthroughTrainingPins = {
  contentPin: { kind: 'git', commit: 'a'.repeat(40) },
  declarationSha256: 'b'.repeat(64),
  narrativeSha256: 'c'.repeat(64),
  trainingPackageSha256: 'd'.repeat(64),
};

function step(
  chapterId: string,
  kind: 'case' | 'debrief' | 'challenge',
): WalkthroughStep {
  const id = `${chapterId}-${kind}`;
  const modes =
    kind === 'case'
      ? ['explore']
      : kind === 'debrief'
        ? ['guided']
        : ['guided', 'explore'];
  return {
    id,
    kind:
      kind === 'debrief'
        ? 'scripted-dialogue'
        : kind === 'challenge'
          ? 'challenge'
          : 'standard',
    title: id,
    why: '',
    hint: '',
    modes,
    target: { kind: 'none', support: 'supported' },
    done:
      kind === 'challenge'
        ? {
            kind: 'challenge-passed',
            support: 'supported',
            checkpoints: [{ id: `${id}-result`, completion: 'whole-challenge' }],
          }
        : kind === 'debrief'
          ? { kind: 'dialogue-finished', support: 'supported' }
          : { kind: 'route-reached', support: 'supported' },
    capture: '',
    needs: '',
    support: 'supported',
  };
}

function chapters(): readonly WalkthroughChapter[] {
  return CHAPTERS.map((chapterId) => ({
    id: chapterId,
    formerIds: [],
    title: chapterId,
    why: '',
    requires: '',
    requiresReason: '',
    continuesFrom: '',
    entryStepId: `${chapterId}-debrief`,
    steps: [step(chapterId, 'case'), step(chapterId, 'debrief'), step(chapterId, 'challenge')],
  }));
}

function declaration(): WalkthroughDeclaration {
  return {
    schema: 'datatug-walkthrough/2',
    id: 'phantom-orders',
    version: '1',
    title: 'Phantom Orders',
    summary: '',
    chapters: chapters(),
    finish: { kind: 'index' },
    revision: 'b'.repeat(64),
  };
}

function progress(
  mode: 'guided' | 'explore',
  omit: readonly string[] = [],
): WalkthroughProgress {
  const completed = chapters().flatMap((chapter) =>
    chapter.steps
      .filter((candidate) => candidate.modes.includes(mode))
      .map((candidate) => candidate.id)
      .filter((id) => !omit.includes(id)),
  );
  return {
    namespace: 'datatug-walkthrough/2',
    version: 1,
    declaringProject: {
      storeId: 'github.com',
      projectId: 'phantom@datatug',
    },
    walkthroughId: 'phantom-orders',
    revision: '',
    cursor: null,
    completed,
    skipped: [],
    captures: [],
    emittedEventKeys: [],
  };
}

function completions(): readonly WalkthroughTrainingScopedCompletion[] {
  return chapters().flatMap((chapter) =>
    chapter.steps
      .filter((candidate) => candidate.kind === 'challenge')
      .map((candidate) => ({
        chapterId: chapter.id,
        challengeStepId: candidate.id,
        checkpointId: `${candidate.id}-result`,
        outcome: 'passed' as const,
        complete: true as const,
        assisted: false,
        ...PINS,
      })),
  );
}

function summary(
  mode: 'guided' | 'explore',
  options: {
    readonly omit?: readonly string[];
    readonly skip?: readonly string[];
    readonly omitCompletion?: string;
    readonly omitCompletions?: readonly string[];
    readonly currentChapterId?: string;
  } = {},
) {
  const base = progress(mode, options.omit);
  const skipped = options.skip ?? [];
  return buildWalkthroughTrainingSummary({
    declaration: declaration(),
    progress: {
      ...base,
      completed: base.completed.filter((id) => !skipped.includes(id)),
      skipped: [...skipped],
    },
    completions: completions().filter(
      (completion) =>
        completion.challengeStepId !== options.omitCompletion &&
        !(options.omitCompletions ?? []).includes(completion.challengeStepId),
    ),
    pins: PINS,
    mode,
    currentChapterId: options.currentChapterId ?? 'prevention',
    contentCommit: 'a'.repeat(40),
    packageRevision: '1',
    chapterHref: (chapterId) => `/walkthrough/phantom-orders/${chapterId}`,
  });
}

describe('walkthrough training summary: mode-aware completion', () => {
  it('completes a Guided story without requiring Explore-only Case steps', () => {
    const result = summary('guided');

    expect(result.solvedChallengeChapters).toBe(6);
    expect(result.acceptedCheckpoints).toBe(6);
    expect(result.storyComplete).toBe(true);
    expect(result.incompleteEarlier).toEqual([]);
    expect(result.completionLabel).toContain('Story complete');

    // The Explore-only Case steps stay honestly absent, not completed.
    const completed = progress('guided').completed;
    for (const chapterId of CHAPTERS) {
      expect(completed).not.toContain(`${chapterId}-case`);
      expect(completed).toContain(`${chapterId}-debrief`);
      expect(completed).toContain(`${chapterId}-challenge`);
    }
  });

  it('completes an Explore story without requiring Guided-only debrief steps', () => {
    const result = summary('explore');

    expect(result.storyComplete).toBe(true);
    expect(result.incompleteEarlier).toEqual([]);
    const completed = progress('explore').completed;
    for (const chapterId of CHAPTERS) {
      expect(completed).toContain(`${chapterId}-case`);
      expect(completed).not.toContain(`${chapterId}-debrief`);
    }
  });

  it('keeps a missing Guided step incomplete, and offers that earlier chapter', () => {
    const result = summary('guided', { omit: ['failure-window-debrief'] });

    expect(result.storyComplete).toBe(false);
    expect(result.incompleteEarlier).toEqual([
      {
        chapterId: 'failure-window',
        title: 'failure-window',
        href: '/walkthrough/phantom-orders/failure-window',
        status: 'incomplete',
      },
    ]);
  });

  it('keeps a chapter unsolved when its genuine checkpoint receipt is missing', () => {
    const result = summary('guided', {
      omitCompletion: 'retry-evidence-challenge',
    });

    expect(result.solvedChallengeChapters).toBe(5);
    expect(result.storyComplete).toBe(false);
    expect(result.incompleteEarlier.map((row) => row.chapterId)).toEqual([
      'retry-evidence',
    ]);
    expect(result.incompleteEarlier[0]?.status).toBe('incomplete');
  });

  it('reports earlier chapters the visitor never started as not started', () => {
    const untouched = [
      'duplicate-payments',
      'payment-impact',
      'failure-window',
    ] as const;
    const result = summary('guided', {
      omit: untouched.flatMap((chapterId) => [
        `${chapterId}-debrief`,
        `${chapterId}-challenge`,
      ]),
      omitCompletions: untouched.map((chapterId) => `${chapterId}-challenge`),
      currentChapterId: 'retry-evidence',
    });

    // A fresh direct Case 4 entry leaves chapters 1-3 genuinely untouched while
    // the three chapters it did complete still count honestly.
    expect(result.solvedChallengeChapters).toBe(3);
    expect(result.challengeChapterCount).toBe(6);
    expect(result.storyComplete).toBe(false);
    expect(
      result.incompleteEarlier.map((row) => ({
        chapterId: row.chapterId,
        status: row.status,
      })),
    ).toEqual([
      { chapterId: 'duplicate-payments', status: 'not-started' },
      { chapterId: 'payment-impact', status: 'not-started' },
      { chapterId: 'failure-window', status: 'not-started' },
    ]);
    // The direct chapter itself is never offered as an earlier incomplete one.
    expect(result.incompleteEarlier.map((row) => row.chapterId)).not.toContain(
      'retry-evidence',
    );
  });

  it('keeps a partially started chapter not completed, never not started', () => {
    const result = summary('guided', {
      omit: ['failure-window-challenge'],
      omitCompletions: ['failure-window-challenge'],
    });

    expect(result.incompleteEarlier).toEqual([
      {
        chapterId: 'failure-window',
        title: 'failure-window',
        href: '/walkthrough/phantom-orders/failure-window',
        status: 'incomplete',
      },
    ]);
  });

  it('labels an earlier chapter with a skipped required step as skipped', () => {
    const result = summary('guided', {
      skip: ['failure-window-debrief'],
      omit: ['failure-window-challenge'],
      omitCompletions: ['failure-window-challenge'],
    });

    expect(result.incompleteEarlier).toEqual([
      {
        chapterId: 'failure-window',
        title: 'failure-window',
        href: '/walkthrough/phantom-orders/failure-window',
        status: 'skipped',
      },
    ]);
  });

  it('does not turn the current chapter into an earlier skipped offer', () => {
    const result = summary('guided', { omit: ['prevention-debrief'] });

    expect(result.storyComplete).toBe(false);
    expect(result.incompleteEarlier).toEqual([]);
  });

  it('does not mark an Explore-only Case step complete on Guided progress', () => {
    const completed = progress('guided').completed;
    expect(completed.filter((id) => id.endsWith('-case'))).toEqual([]);
    // A visitor who completed all Guided steps is still not credited with the
    // Case route step.
    const result = summary('guided');
    expect(result.storyComplete).toBe(true);
    expect(completed).toHaveLength(12);
  });
});
