import type { IProjectRef } from '../core/project-context';
import type { WalkthroughChapter } from './walkthrough-contract';
import {
  evaluateWalkthroughChapterAccess,
  resolveWalkthroughChapter,
  walkthroughChapterRequirement,
  walkthroughReadiness,
  walkthroughReadinessBlockedStepIds,
  walkthroughReadinessNotice,
} from './walkthrough-access';
import type { WalkthroughTrainingCopyAvailability } from './walkthrough-training-copy';

const DECLARING: IProjectRef = {
  storeId: 'github.com',
  projectId: 'demo@datatug',
};
const COPY: IProjectRef = {
  storeId: 'github.com',
  projectId: 'demo-copy@datatug',
};

function chapter(
  overrides: Partial<WalkthroughChapter> = {},
): Pick<WalkthroughChapter, 'requires' | 'requiresReason'> {
  return {
    requires: 'anonymous',
    requiresReason: '',
    ...overrides,
  };
}

function context(
  overrides: Partial<{
    signedIn: boolean;
    declaringProject: IProjectRef;
    resolvedProject: IProjectRef;
    trainingCopy: WalkthroughTrainingCopyAvailability;
  }> = {},
) {
  return {
    signedIn: true,
    declaringProject: DECLARING,
    resolvedProject: DECLARING,
    trainingCopy: { kind: 'none' } as WalkthroughTrainingCopyAvailability,
    ...overrides,
  };
}

describe('evaluateWalkthroughChapterAccess', () => {
  it('opens an anonymous chapter to everyone', () => {
    expect(
      evaluateWalkthroughChapterAccess(chapter(), context({ signedIn: false })),
    ).toEqual({ kind: 'allowed', resolvedProject: DECLARING });
  });

  it('gates a signed-in chapter before any target read', () => {
    expect(
      evaluateWalkthroughChapterAccess(
        chapter({
          requires: 'signed-in',
          requiresReason: 'Sign in to follow this customer.',
        }),
        context({ signedIn: false }),
      ),
    ).toEqual({
      kind: 'sign-in',
      reason: 'Sign in to follow this customer.',
    });
  });

  it('asks an anonymous visitor to sign in before a training-copy answer is considered', () => {
    const copyChapter = chapter({
      requires: 'training-copy',
      requiresReason: 'Copy it first.',
    });
    for (const trainingCopy of [
      { kind: 'none' },
      { kind: 'unavailable', message: 'Not yet.', ownerDependency: 'owner' },
      { kind: 'ready', resolvedProject: COPY },
    ] as WalkthroughTrainingCopyAvailability[]) {
      expect(
        evaluateWalkthroughChapterAccess(copyChapter, {
          signedIn: false,
          declaringProject: DECLARING,
          resolvedProject: COPY,
          trainingCopy,
        }),
      ).toEqual({ kind: 'sign-in', reason: 'Copy it first.' });
    }
  });

  it('opens a training-copy chapter only in the copy the owner reports ready', () => {
    expect(
      evaluateWalkthroughChapterAccess(
        chapter({ requires: 'training-copy', requiresReason: 'Copy it first.' }),
        context({
          resolvedProject: COPY,
          trainingCopy: { kind: 'ready', resolvedProject: COPY },
        }),
      ),
    ).toEqual({ kind: 'allowed', resolvedProject: COPY });
  });

  it('continues to a ready copy from the declaring project instead of reading it in place', () => {
    expect(
      evaluateWalkthroughChapterAccess(
        chapter({ requires: 'training-copy', requiresReason: 'Copy it first.' }),
        context({
          trainingCopy: { kind: 'ready', resolvedProject: COPY },
        }),
      ),
    ).toEqual({
      kind: 'continue-to-copy',
      reason: 'Copy it first.',
      resolvedProject: COPY,
    });
  });

  it('never admits a copy the owner did not confirm for this route', () => {
    expect(
      evaluateWalkthroughChapterAccess(
        chapter({ requires: 'training-copy', requiresReason: 'Copy it first.' }),
        context({
          resolvedProject: COPY,
          trainingCopy: { kind: 'none' },
        }),
      ),
    ).toEqual({
      kind: 'training-copy',
      reason: 'Copy it first.',
      availability: { kind: 'none' },
    });
  });

  it('refuses an owner answer that calls the origin its own copy', () => {
    const decision = evaluateWalkthroughChapterAccess(
      chapter({ requires: 'training-copy', requiresReason: 'Copy it first.' }),
      context({ trainingCopy: { kind: 'ready', resolvedProject: DECLARING } }),
    );
    expect(decision.kind).toBe('training-copy');
    if (decision.kind !== 'training-copy') return;
    expect(decision.availability.kind).toBe('unavailable');
  });

  it('carries the explicit unavailable owner dependency into the prompt', () => {
    const availability: WalkthroughTrainingCopyAvailability = {
      kind: 'unavailable',
      message: 'Not yet.',
      ownerDependency: 'backend-origin-listing',
    };
    expect(
      evaluateWalkthroughChapterAccess(
        chapter({ requires: 'training-copy', requiresReason: 'Copy it first.' }),
        context({ trainingCopy: availability }),
      ),
    ).toEqual({
      kind: 'training-copy',
      reason: 'Copy it first.',
      availability,
    });
  });

  it('refuses an unknown requirement rather than opening the chapter', () => {
    expect(
      evaluateWalkthroughChapterAccess(
        chapter({ requires: 'sneatgo-member' }),
        context(),
      ),
    ).toEqual({ kind: 'unknown-requirement', requirement: 'sneatgo-member' });
    expect(walkthroughChapterRequirement(chapter({ requires: 'sneatgo-member' }))).toBe(
      'unknown',
    );
  });
});

describe('walkthrough readiness helpers', () => {
  const readiness: WalkthroughChapter['readiness'] = {
    kind: 'asset-exists',
    support: 'supported',
    asset: 'board',
    id: 'b1',
  };

  it('requires continuesFrom before a readiness condition is used', () => {
    expect(
      walkthroughReadiness({
        continuesFrom: 'find',
        readiness,
      }),
    ).toBe(readiness);
    expect(
      walkthroughReadiness({ continuesFrom: '', readiness }),
    ).toBeUndefined();
  });

  it('marks only needs:readiness steps', () => {
    const steps = [
      { needs: 'readiness', id: 'a' },
      { needs: '', id: 'b' },
      { needs: 'readiness', id: 'c' },
    ] as unknown as WalkthroughChapter['steps'];
    expect(walkthroughReadinessBlockedStepIds({ steps })).toEqual(['a', 'c']);
  });

  it('opens the chapter with a notice for a missing or unchecked prerequisite', () => {
    expect(
      walkthroughReadinessNotice(
        { continuesFrom: 'find', readiness },
        { kind: 'exists' },
      ),
    ).toBeUndefined();
    expect(
      walkthroughReadinessNotice(
        { continuesFrom: 'find', readiness },
        { kind: 'missing' },
      ),
    ).toContain('is not in this project');
    expect(
      walkthroughReadinessNotice(
        { continuesFrom: 'find', readiness },
        { kind: 'unavailable', message: 'No adapter.' },
      ),
    ).toContain('No adapter.');
  });
});

describe('resolveWalkthroughChapter', () => {
  const chapters = [
    { id: 'find', formerIds: ['find-old'] },
    { id: 'follow', formerIds: [] },
  ] as unknown as WalkthroughChapter[];

  it('resolves the current id and every declared former id', () => {
    expect(resolveWalkthroughChapter(chapters, 'follow')?.id).toBe('follow');
    expect(resolveWalkthroughChapter(chapters, 'find-old')?.id).toBe('find');
    expect(resolveWalkthroughChapter(chapters, 'missing')).toBeUndefined();
  });
});
