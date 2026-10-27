/**
 * Readiness (`asset-exists`) admission for one ordinary `/1` chapter.
 *
 * The chapter declares the prerequisite and the `continuesFrom` chapter; this
 * service evaluates the prerequisite in the resolved project only after the
 * access gate has been admitted. It never denies the chapter: a missing asset
 * or an asset kind with no real adapter is returned as data, and the page marks
 * the `needs: readiness` steps. Boards, cards and saved queries have a real
 * browser source; a query check reads its saved definition through
 * `QueriesService.getQuery()` and never runs or writes it. The wait is owned by
 * this consumer's signal: an abort settles it as cancelled and unsubscribes, so
 * a late owner value can never turn an abandoned check into `exists`.
 */
import { Injectable, Injector, inject } from '@angular/core';
import {
  isProjectItemNotFound,
  ProjectItemNotFoundError,
} from '../core/project-item-not-found.error';
import type { IProjectRef } from '../core/project-context';
import {
  CardNotFoundError,
  ProjectCardsService,
} from '../cards/project-cards.service';
import { QueriesService } from '../queries/queries.service';
import { ProjectAssetsReadService } from '../services/project/project-assets-read.service';
import type { WalkthroughCondition } from './walkthrough-contract';
import type { WalkthroughAssetExistence } from './walkthrough-access';
import {
  firstValueFromOwned,
  WalkthroughConsumerAbortedError,
} from './walkthrough-abort';

export interface WalkthroughReadinessRequest {
  /** The resolved project of the admitted chapter (a verified training copy when there is one). */
  readonly resolvedProject: IProjectRef;
  readonly readiness: WalkthroughCondition;
  readonly signal?: AbortSignal;
}

/** Asset kinds with a real browser source in this slice. */
const READABLE_ASSET_KINDS = new Set(['board', 'card', 'query']);

@Injectable({ providedIn: 'root' })
export class WalkthroughReadinessService {
  private readonly assets = inject(ProjectAssetsReadService);
  private readonly cards = inject(ProjectCardsService);
  // `QueriesService` eagerly builds the store/reader stack. Resolve it only
  // for a query readiness check so board/card consumers keep their startup
  // cost; this is the existing root `Injector`, not another service seam.
  private readonly injector = inject(Injector);

  public async check(
    request: WalkthroughReadinessRequest,
  ): Promise<WalkthroughAssetExistence> {
    if (request.signal?.aborted) {
      return { kind: 'unavailable', message: 'The readiness check was cancelled.' };
    }
    const asset = request.readiness.asset ?? '';
    const id = request.readiness.id ?? '';
    if (!id) {
      return {
        kind: 'unavailable',
        message: 'The chapter readiness declaration names no asset id.',
      };
    }
    if (!READABLE_ASSET_KINDS.has(asset)) {
      return {
        kind: 'unavailable',
        ownerDependency: `walkthrough-readiness-${asset}`,
        message: `No readiness adapter exists yet for ${asset} assets.`,
      };
    }
    try {
      if (asset === 'board') {
        await firstValueFromOwned(
          this.assets.board(request.resolvedProject, id, undefined, {
            requireExisting: true,
          }),
          request.signal,
        );
      } else if (asset === 'card') {
        await firstValueFromOwned(
          this.cards.getCard(request.resolvedProject, id),
          request.signal,
        );
      } else {
        // The native getter owns the transport, full-ref, branch and actor
        // checks; it reads the saved definition only (never runs it).
        const queries = this.injector.get(QueriesService);
        await firstValueFromOwned(
          queries.getQuery(request.resolvedProject, id),
          request.signal,
        );
      }
      return { kind: 'exists' };
    } catch (error) {
      if (
        request.signal?.aborted ||
        error instanceof WalkthroughConsumerAbortedError
      ) {
        return {
          kind: 'unavailable',
          message: 'The readiness check was cancelled.',
        };
      }
      if (
        (asset === 'board' && isProjectItemNotFound(error)) ||
        (asset === 'card' && error instanceof CardNotFoundError) ||
        (asset === 'query' &&
          error instanceof ProjectItemNotFoundError &&
          error.itemKind === 'query') ||
        (typeof error === 'object' &&
          error !== null &&
          (error as { status?: unknown }).status === 404)
      ) {
        return { kind: 'missing' };
      }
      return {
        kind: 'unavailable',
        message: `The ${asset} "${id}" could not be checked in this project.`,
      };
    }
  }
}
