/**
 * The narrow training-copy owner port of the ordinary walkthrough runtime.
 *
 * A `training-copy` chapter may only open in a genuine, same-origin copy that
 * the owner reports as ready. The real project-copy flow already exists
 * (`datatug/projects/create_project` plus setup-PR readiness polling and the
 * server's `SharedProjectCreateReceipt.GitHub.Project`), but there is not yet
 * an authorized origin-listing / most-recent-opened / generic chapter
 * continuation contract for it. This port is that seam: an implementation
 * must use the real owner flow, never a client writable flag, an ID remap or a
 * fabricated endpoint.
 *
 * Until such an implementation exists, the root provider answers with the
 * exact outstanding owner dependency instead of pretending a copy is ready or
 * that the feature is absent altogether.
 */
import { InjectionToken } from '@angular/core';
import type { IProjectRef } from '../core/project-context';

export interface WalkthroughTrainingCopyRequest {
  /** The project the declaration is read from; the copy's recorded origin. */
  readonly declaringProject: IProjectRef;
  readonly walkthroughId: string;
  readonly chapterId: string;
}

export type WalkthroughTrainingCopyAvailability =
  | {
      /** A genuine, currently authorized, ready copy of exactly this origin. */
      readonly kind: 'ready';
      readonly resolvedProject: IProjectRef;
    }
  | {
      /** No copy is ready for this origin and tab. */
      readonly kind: 'none';
    }
  | {
      /** No owner capability can answer yet; the chapter must not open. */
      readonly kind: 'unavailable';
      readonly message: string;
      readonly ownerDependency: string;
    };

export interface WalkthroughTrainingCopyPort {
  /** The copy currently ready for this origin, without creating one. */
  resolve(
    request: WalkthroughTrainingCopyRequest,
  ): Promise<WalkthroughTrainingCopyAvailability>;
  /** The person's explicit Clone action; never called on route enter. */
  requestCopy(
    request: WalkthroughTrainingCopyRequest,
  ): Promise<WalkthroughTrainingCopyAvailability>;
}

/**
 * The owner work still required before a training copy can be admitted:
 * canonical exact-origin projection, current permission/ready checks,
 * most-recently-opened selection, generic chapter return continuation and the
 * clone file/budget coverage for walkthrough declarations.
 */
export const WALKTHROUGH_TRAINING_COPY_OWNER_DEPENDENCY =
  'datatug/backend training-copy origin projection, ready/permission check and generic chapter continuation';

/** Answers explicitly unavailable until the owner contract above exists. */
export class UnavailableWalkthroughTrainingCopyPort
  implements WalkthroughTrainingCopyPort
{
  public resolve(): Promise<WalkthroughTrainingCopyAvailability> {
    return Promise.resolve(this.#unavailable());
  }

  public requestCopy(): Promise<WalkthroughTrainingCopyAvailability> {
    return Promise.resolve(this.#unavailable());
  }

  #unavailable(): WalkthroughTrainingCopyAvailability {
    return {
      kind: 'unavailable',
      message:
        'This chapter needs a training copy of its project, and automatic project copying is not available in this build.',
      ownerDependency: WALKTHROUGH_TRAINING_COPY_OWNER_DEPENDENCY,
    };
  }
}

/** One implementation per app; the page never chooses an origin or a writable project. */
export const WALKTHROUGH_TRAINING_COPY =
  new InjectionToken<WalkthroughTrainingCopyPort>('WALKTHROUGH_TRAINING_COPY', {
    providedIn: 'root',
    factory: () => new UnavailableWalkthroughTrainingCopyPort(),
  });
