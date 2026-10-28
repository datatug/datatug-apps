/**
 * Pure ordinary `/1` walkthrough access and readiness admission.
 *
 * A chapter's `requires` gate is enforced from the parsed declaration before
 * any target/readiness read, and a readiness failure only marks the steps that
 * declare `needs: readiness` — it never denies the whole chapter. This module
 * neither navigates nor reads a project: the caller supplies the current
 * viewer and the training-copy owner's answer.
 */
import { equalProjectRef, type IProjectRef } from '../core/project-context';
import type {
  WalkthroughChapter,
  WalkthroughCondition,
} from './walkthrough-contract';
import type { WalkthroughTrainingCopyAvailability } from './walkthrough-training-copy';

export type WalkthroughChapterRequirement =
  | 'anonymous'
  | 'signed-in'
  | 'training-copy'
  | 'unknown';

/** The declared gate of one chapter; an unknown value refuses rather than opens. */
export function walkthroughChapterRequirement(
  chapter: Pick<WalkthroughChapter, 'requires'>,
): WalkthroughChapterRequirement {
  return chapter.requires === 'anonymous' ||
    chapter.requires === 'signed-in' ||
    chapter.requires === 'training-copy'
    ? chapter.requires
    : 'unknown';
}

export interface WalkthroughAccessContext {
  readonly signedIn: boolean;
  readonly declaringProject: IProjectRef;
  /** The project this page is actually reading; the declaring project until a copy is admitted. */
  readonly resolvedProject: IProjectRef;
  /** Required only for a `training-copy` chapter; `{ kind: 'none' }` otherwise. */
  readonly trainingCopy: WalkthroughTrainingCopyAvailability;
}

export type WalkthroughAccessDecision =
  | {
      readonly kind: 'allowed';
      readonly resolvedProject: IProjectRef;
    }
  | {
      readonly kind: 'sign-in';
      readonly reason: string;
    }
  | {
      /** The chapter needs a genuine copy; the owner has no ready one for this tab. */
      readonly kind: 'training-copy';
      readonly reason: string;
      readonly availability: WalkthroughTrainingCopyAvailability;
    }
  | {
      /** A ready copy exists elsewhere: the caller continues there (never silently reads it here). */
      readonly kind: 'continue-to-copy';
      readonly reason: string;
      readonly resolvedProject: IProjectRef;
    }
  | {
      readonly kind: 'unknown-requirement';
      readonly requirement: string;
    };

/**
 * Admits one chapter from the declaration and the owner answers. A
 * `training-copy` chapter always requires an authenticated non-anonymous
 * visitor first, so an anonymous visitor is asked to sign in and the copy
 * owner is never consulted. On the declaring project, a `training-copy`
 * chapter may only continue to a copy the owner reports ready; on a resolved
 * copy, the same owner must confirm that very project is the ready same-origin
 * copy. A URL never grants that.
 */
export function evaluateWalkthroughChapterAccess(
  chapter: Pick<WalkthroughChapter, 'requires' | 'requiresReason'>,
  context: WalkthroughAccessContext,
): WalkthroughAccessDecision {
  const requirement = walkthroughChapterRequirement(chapter);
  switch (requirement) {
    case 'anonymous':
      return { kind: 'allowed', resolvedProject: context.resolvedProject };
    case 'signed-in':
      return context.signedIn
        ? { kind: 'allowed', resolvedProject: context.resolvedProject }
        : { kind: 'sign-in', reason: chapter.requiresReason };
    case 'training-copy': {
      // Copying is an explicit signed-in owner action: an anonymous visitor is
      // asked to sign in first, and the owner copy port is never consulted.
      if (!context.signedIn) {
        return { kind: 'sign-in', reason: chapter.requiresReason };
      }
      const availability = context.trainingCopy;
      const onDeclaring = equalProjectRef(
        context.resolvedProject,
        context.declaringProject,
      );
      if (
        availability.kind === 'ready' &&
        equalProjectRef(availability.resolvedProject, context.resolvedProject) &&
        !onDeclaring
      ) {
        return { kind: 'allowed', resolvedProject: context.resolvedProject };
      }
      if (availability.kind === 'ready' && onDeclaring) {
        if (equalProjectRef(availability.resolvedProject, context.declaringProject)) {
          // The origin can never be its own training copy.
          return {
            kind: 'training-copy',
            reason: chapter.requiresReason,
            availability: {
              kind: 'unavailable',
              message:
                'The project copy owner named the original project as a ready copy, so the chapter was not opened.',
              ownerDependency: 'training-copy-origin-verification',
            },
          };
        }
        return {
          kind: 'continue-to-copy',
          reason: chapter.requiresReason,
          resolvedProject: availability.resolvedProject,
        };
      }
      return {
        kind: 'training-copy',
        reason: chapter.requiresReason,
        availability,
      };
    }
    default:
      return { kind: 'unknown-requirement', requirement: chapter.requires };
  }
}

/** The chapter's readiness declaration, when it continues an earlier chapter. */
export function walkthroughReadiness(
  chapter: Pick<WalkthroughChapter, 'readiness' | 'continuesFrom'>,
): WalkthroughCondition | undefined {
  return chapter.continuesFrom !== '' &&
    chapter.readiness !== undefined &&
    chapter.readiness.kind === 'asset-exists'
    ? chapter.readiness
    : undefined;
}

/** The steps a failed readiness gate marks; never a completion or a skip. */
export function walkthroughReadinessBlockedStepIds(
  chapter: Pick<WalkthroughChapter, 'steps'>,
): readonly string[] {
  return chapter.steps
    .filter((step) => step.needs === 'readiness')
    .map((step) => step.id);
}

export type WalkthroughAssetExistenceKind =
  | 'exists'
  | 'missing'
  | 'unavailable';

/** The readiness answer. `missing` and `unavailable` both open the chapter with a notice. */
export interface WalkthroughAssetExistence {
  readonly kind: WalkthroughAssetExistenceKind;
  readonly message?: string;
  /** The exact owner seam when no real adapter exists for this asset kind. */
  readonly ownerDependency?: string;
}

/**
 * The notice a chapter shows after its readiness check, or `undefined` when
 * the prerequisite exists (or there is no readiness declaration at all).
 */
export function walkthroughReadinessNotice(
  chapter: Pick<WalkthroughChapter, 'readiness' | 'continuesFrom'>,
  result: WalkthroughAssetExistence | undefined,
): string | undefined {
  const readiness = walkthroughReadiness(chapter);
  if (readiness === undefined || result?.kind === 'exists') return undefined;
  const asset = readiness.asset ?? '';
  const id = readiness.id ?? '';
  const subject = `the ${asset} "${id}"`;
  if (result?.kind === 'missing') {
    return `The prerequisite for this chapter is missing: ${subject} is not in this project. Steps that need it are marked.`;
  }
  if (result?.kind === 'unavailable' && result.message) {
    return `${result.message} Steps that need ${subject} are marked.`;
  }
  return `The prerequisite for this chapter could not be checked: ${subject}. Steps that need it are marked.`;
}

/** One canonical chapter, by its current id or any declared former id. */
export function resolveWalkthroughChapter(
  chapters: readonly WalkthroughChapter[],
  chapterId: string,
): WalkthroughChapter | undefined {
  return (
    chapters.find((chapter) => chapter.id === chapterId) ??
    chapters.find((chapter) => chapter.formerIds.includes(chapterId))
  );
}
