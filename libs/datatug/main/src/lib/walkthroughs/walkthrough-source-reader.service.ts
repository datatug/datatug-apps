/**
 * Exact original-byte read of one ordinary `/1` walkthrough declaration.
 *
 * The declaration is read by its exact project path
 * (`walkthroughs/<id>/walkthrough.json`) from the declaring project — never by
 * listing a directory, and never by re-encoding text. For a GitHub project the
 * one resolved commit of this visit pins the bytes (the reader's own
 * resolution/auth/degradation semantics), and the narrow binary reader serves
 * the exact bytes at that commit with one deadline and private-repository
 * access kept to its API-only credential path.
 *
 * Cloud/API, Space and local-agent projects have no established original-byte
 * file endpoint in this phase. They refuse explicitly; no branch, `latest`
 * fallback, fabricated endpoint or ordinary text re-encoding is used.
 */
import { Injectable, inject } from '@angular/core';
import {
  formatGithubProjectId,
  readGithubProjectIdDetail,
} from '../nav/github-project-address';
import {
  isValidProjectRef,
  type IProjectRef,
} from '../core/project-context';
import { githubProjectAddressForRef } from '../services/project/project-assets-read.service';
import {
  GithubProjectReaderService,
  type IGithubReadInfo,
} from '../services/repo/github/github-project-reader.service';
import {
  GithubBinaryAssetError,
  GithubProjectBinaryReaderService,
} from '../services/repo/github/github-project-binary-reader.service';
import { GITHUB_USER_TOKEN } from '../services/repo/github/github-user-token';
import { WALKTHROUGH_ID_PATTERN } from './walkthrough-declaration';
import {
  WALKTHROUGH_LIMITS,
  walkthroughDeclarationPath,
} from './walkthrough-contract';
import {
  firstValueFromOwned,
  WalkthroughConsumerAbortedError,
} from './walkthrough-abort';
import type {
  WalkthroughTrainingSourceRead,
  WalkthroughTrainingSourceRequest,
} from './walkthrough-training-source-loader';

const GITHUB_STORE_IDS = new Set(['github', 'github.com']);
const GITHUB_STORE_ID = 'github.com';
const GIT_COMMIT = /^[a-f0-9]{40}$/iu;

export interface WalkthroughDeclarationSourceRequest {
  readonly project: IProjectRef;
  readonly walkthroughId: string;
  /** Cancels the read and fences it alongside the caller's own generation. */
  readonly signal?: AbortSignal;
}

export type WalkthroughSourceRefusalReason =
  | 'invalid-walkthrough-id'
  | 'invalid-project'
  | 'unsupported-project-store'
  | 'project-ref-mismatch'
  | 'commit-unresolved'
  | 'not-found'
  | 'too-large'
  | 'cancelled'
  | 'source-unavailable';

export interface WalkthroughDeclarationSourceSuccess {
  readonly kind: 'read';
  /**
   * The canonical identity of the declaring project: the visited ref (a
   * branch/tag/commit as the address spells it), never the resolved commit, so
   * a later declaration revision migrates this tab's progress instead of
   * losing it under a new key.
   */
  readonly declaringProject: IProjectRef;
  /** The exact project-relative declaration path. */
  readonly path: string;
  /** Exact original bytes at the resolved commit. */
  readonly bytes: Uint8Array;
  readonly commit: string;
  /** The host that answered; a pin a caller may record, never a credential. */
  readonly host: string;
  readonly byteLength: number;
}

export interface WalkthroughDeclarationSourceRefusal {
  readonly kind: 'unavailable';
  readonly reason: WalkthroughSourceRefusalReason;
  readonly message: string;
}

export type WalkthroughDeclarationSourceRead =
  | WalkthroughDeclarationSourceSuccess
  | WalkthroughDeclarationSourceRefusal;

function snapshotProject(ref: IProjectRef): IProjectRef {
  return {
    storeId: ref.storeId,
    projectId: ref.projectId,
    ...(ref.spaceID === undefined ? {} : { spaceID: ref.spaceID }),
    ...(ref.projectApi === undefined ? {} : { projectApi: ref.projectApi }),
    ...(ref.branch === undefined ? {} : { branch: ref.branch }),
  };
}

function refusal(
  reason: WalkthroughSourceRefusalReason,
  message: string,
): WalkthroughDeclarationSourceRefusal {
  return { kind: 'unavailable', reason, message };
}

/** The exact declaration read, pinned to one resolved commit of this visit. */
@Injectable({ providedIn: 'root' })
export class WalkthroughSourceReaderService {
  private readonly github = inject(GithubProjectReaderService);
  private readonly binary = inject(GithubProjectBinaryReaderService);
  private readonly token = inject(GITHUB_USER_TOKEN);

  /**
   * Loads one `/2` training walkthrough from the declaring project's exact
   * bytes at one resolved commit. The package/native/narrative validators are
   * imported only for this call, so the ordinary `/1` read above keeps its
   * eager module graph.
   *
   * This is a source read and closure admission only: no challenge runtime,
   * Check/SQL execution, grading, progress storage or UI is constructed.
   */
  public async readTraining(
    request: WalkthroughTrainingSourceRequest,
  ): Promise<WalkthroughTrainingSourceRead> {
    // The dynamic import is already an await: snapshot every caller option
    // before it so a later mutation cannot change what this read loads.
    const snapshot: WalkthroughTrainingSourceRequest = {
      project: snapshotProject(request.project),
      walkthroughId: request.walkthroughId,
      ...(request.locale === undefined ? {} : { locale: request.locale }),
      ...(request.signal === undefined ? {} : { signal: request.signal }),
    };
    try {
      const loader = await import('./walkthrough-training-source-loader');
      return await loader.loadWalkthroughTrainingSource(
        {
          readDeclaration: (declarationRequest) =>
            this.read(declarationRequest),
          binary: this.binary,
          token: this.token,
        },
        snapshot,
      );
    } catch {
      return {
        kind: 'unavailable',
        reason: 'source-unavailable',
        message: 'The training walkthrough source could not be loaded.',
      };
    }
  }

  public async read(
    request: WalkthroughDeclarationSourceRequest,
  ): Promise<WalkthroughDeclarationSourceRead> {
    const id = request.walkthroughId;
    if (!WALKTHROUGH_ID_PATTERN.test(id)) {
      return refusal(
        'invalid-walkthrough-id',
        'This address does not name a valid walkthrough.',
      );
    }
    const source = snapshotProject(request.project);
    if (!isValidProjectRef(source)) {
      return refusal('invalid-project', 'This address does not name a project.');
    }
    if (source.spaceID !== undefined) {
      return refusal(
        'unsupported-project-store',
        'This walkthrough belongs to a Space-owned project. Reading its exact declaration bytes needs a hosted-project original-byte source owner, which is not available in this browser yet.',
      );
    }
    if (!GITHUB_STORE_IDS.has(source.storeId)) {
      return refusal(
        'unsupported-project-store',
        'Walkthrough declarations are read as exact original bytes from GitHub projects only. This project store has no established original-byte file source yet.',
      );
    }
    if (source.projectApi !== undefined) {
      return refusal(
        'unsupported-project-store',
        'This project is opened through the authenticated project API, which has no established exact original-file read for walkthrough declarations yet.',
      );
    }
    if (request.signal?.aborted) {
      return refusal('cancelled', 'The declaration read was cancelled.');
    }

    let addressed: string;
    try {
      addressed = githubProjectAddressForRef(source);
    } catch (error) {
      return refusal(
        'project-ref-mismatch',
        error instanceof Error
          ? error.message
          : 'The project address and its separate branch disagree.',
      );
    }
    const detail = readGithubProjectIdDetail(addressed);
    if (!detail.ok) {
      return refusal(
        'invalid-project',
        'This address is not a valid GitHub project.',
      );
    }
    // Fold a separate `branch` into the exact id the reader asks about, and
    // normalize owner/repository case the way the owner does.
    const visited = {
      storeId: GITHUB_STORE_ID,
      projectId: formatGithubProjectId(detail.id),
    } satisfies IProjectRef;

    let info: IGithubReadInfo;
    try {
      info = await firstValueFromOwned(
        this.github.readInfo(addressed),
        request.signal,
      );
    } catch (error) {
      if (
        request.signal?.aborted ||
        error instanceof WalkthroughConsumerAbortedError
      ) {
        return refusal('cancelled', 'The declaration read was cancelled.');
      }
      return refusal(
        'source-unavailable',
        error instanceof Error && error.message
          ? error.message
          : 'The declaring project could not be resolved.',
      );
    }
    if (request.signal?.aborted) {
      return refusal('cancelled', 'The declaration read was cancelled.');
    }
    if (info.state === 'missing' || info.state === 'moved') {
      return refusal(
        'not-found',
        'The declaring project (or its revision) does not exist.',
      );
    }
    const commit = info.commit?.toLowerCase() ?? '';
    if (!GIT_COMMIT.test(commit)) {
      return refusal(
        'commit-unresolved',
        'The declaring project revision is not pinned to an exact commit of this visit, so its declaration bytes cannot be served as original bytes yet.',
      );
    }
    if (
      detail.id.ref !== undefined &&
      GIT_COMMIT.test(detail.id.ref) &&
      detail.id.ref.toLowerCase() !== commit
    ) {
      return refusal(
        'project-ref-mismatch',
        'The project address is pinned to a different commit than the one this visit resolved.',
      );
    }

    const path = walkthroughDeclarationPath(id);
    try {
      const read = await this.binary.read({
        projectId: formatGithubProjectId({ ...detail.id, ref: commit }),
        commit,
        path,
        maxBytes: WALKTHROUGH_LIMITS.maxDeclarationBytes,
        ...(request.signal === undefined ? {} : { signal: request.signal }),
      });
      if (request.signal?.aborted) {
        return refusal('cancelled', 'The declaration read was cancelled.');
      }
      return {
        kind: 'read',
        declaringProject: visited,
        path,
        bytes: read.bytes,
        commit,
        host: read.source.host,
        byteLength: read.bytes.byteLength,
      };
    } catch (error) {
      if (request.signal?.aborted) {
        return refusal('cancelled', 'The declaration read was cancelled.');
      }
      if (error instanceof GithubBinaryAssetError) {
        switch (error.reason) {
          case 'cancelled':
            return refusal('cancelled', 'The declaration read was cancelled.');
          case 'too-large':
            return refusal(
              'too-large',
              `The declaration is larger than the ${WALKTHROUGH_LIMITS.maxDeclarationBytes}-byte limit.`,
            );
          case 'not-found':
            return refusal(
              'not-found',
              'The declaring project has no declaration at its exact walkthrough path.',
            );
          default:
            return refusal(
              'source-unavailable',
              `The declaration bytes are unavailable (${error.reason}).`,
            );
        }
      }
      return refusal(
        'source-unavailable',
        error instanceof Error && error.message
          ? error.message
          : 'The declaration bytes could not be read.',
      );
    }
  }
}
