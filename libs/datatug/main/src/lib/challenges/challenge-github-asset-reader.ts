import type { IProjectRef } from '../core/project-context';
import {
  formatGithubProjectId,
  readGithubProjectIdDetail,
} from '@datatug/project-address';
import { githubProjectAddressForRef } from '../services/project/project-assets-read.service';
import {
  DEFAULT_PROJECT_ASSET_BYTES,
  GithubBinaryAssetError,
  MAX_PROJECT_ASSET_BYTES,
  type IGithubBinaryAsset,
  type IGithubBinaryAssetRequest,
} from '../services/repo/github/github-project-binary-reader.service';
import type {
  ChallengeAssetPin,
  ChallengeAssetReader,
  ChallengeAssetRequest,
  ChallengeDeclaredAssets,
} from './challenge-execution';
import { sha256Hex } from './challenge-fixture-pin';

/**
 * The Apps adapter from the Core coordinator's generic project-file port to
 * the reviewed bounded GitHub binary reader.
 *
 * An immutable challenge can be read only from an explicit GitHub commit. A
 * cloud/API or local project has no commit-addressed byte source in this
 * phase, so it fails recoverably instead of falling back to a branch, a
 * newest revision or an invented endpoint. The adapter checks that the route's
 * project reference and the challenge pin agree before any request.
 */

export type ChallengeGuidedAssetErrorCode =
  | 'unsupported-project-store'
  | 'project-pin-mismatch'
  | 'project-ref-mismatch'
  | 'asset-too-large'
  | 'cancelled'
  | 'asset-unavailable';

export class ChallengeGuidedAssetError extends Error {
  public readonly recoverable = true;
  public constructor(
    public readonly code: ChallengeGuidedAssetErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ChallengeGuidedAssetError';
  }
}

/** The exact reader surface the adapter uses; tests supply a deterministic double. */
export interface ChallengeBinaryAssetReaderLike {
  read(request: IGithubBinaryAssetRequest): Promise<IGithubBinaryAsset>;
}

export interface GithubChallengeAssetReaderOptions {
  readonly reader: ChallengeBinaryAssetReaderLike;
  readonly projectRef: IProjectRef;
  /** The route's pinned 40-hex commit. */
  readonly commit: string;
  /** The current load's cancellation signal; aborted on route changes and sign-out. */
  readonly signal: AbortSignal;
  /** A generation function used to fence a late answer of a previous load. */
  readonly generation?: () => number;
  /**
   * An admitted `/2` training package's exact manifest/fixture paths. When
   * present, only these paths may be read and their bytes must equal the
   * declared length and SHA-256; the canonical `challenges/...` paths are never
   * accepted as a fallback.
   */
  readonly declaredAssets?: ChallengeDeclaredAssets;
}

const GITHUB_STORE_IDS = new Set(['github', 'github.com']);
/** Detect a SHA ref case-insensitively, then compare and read it lower-cased. */
const GIT_COMMIT = /^[a-f0-9]{40}$/iu;

/** An immutable copy: a caller mutating its `IProjectRef` after a load starts cannot change it. */
export interface ChallengeProjectSource {
  readonly storeId: string;
  readonly projectId: string;
  readonly commit: string;
  /** The exact project id to read: the same repo/folder, addressed at the pinned commit. */
  readonly pinnedProjectId: string;
}

function snapshotRef(ref: IProjectRef): IProjectRef {
  return {
    storeId: ref.storeId,
    projectId: ref.projectId,
    ...(ref.spaceID === undefined ? {} : { spaceID: ref.spaceID }),
    ...(ref.projectApi === undefined ? {} : { projectApi: ref.projectApi }),
    ...(ref.branch === undefined ? {} : { branch: ref.branch }),
  };
}

/**
 * The one authority/agreement check every challenge GitHub read and catalog
 * link uses.
 *
 * - only the GitHub store is a commit-addressed byte source in this phase;
 * - an authority-bearing transport (`projectApi: cloud|local`) or a Space id is
 *   refused explicitly: a GitHub-looking id must not silently bypass the API
 *   that actually owns those permissions;
 * - the encoded project id and the separate `branch` must agree (the shared
 *   `githubProjectAddressForRef` helper), and the result is frozen as a copy;
 * - only the route's exact 40-hex commit is read, never a branch or `latest`.
 */
export function challengeGithubSource(
  ref: IProjectRef,
  commit: string,
): ChallengeProjectSource {
  const source = snapshotRef(ref);
  if (!GITHUB_STORE_IDS.has(source.storeId) || source.spaceID !== undefined) {
    throw new ChallengeGuidedAssetError(
      'unsupported-project-store',
      'This challenge is declared by a project store that cannot serve immutable binary assets in this browser (only GitHub projects can). The challenge was not opened.',
    );
  }
  if (source.projectApi !== undefined) {
    throw new ChallengeGuidedAssetError(
      'unsupported-project-store',
      `This challenge is declared by a ${source.projectApi} project authority. Immutable challenge bytes are read from the pinned GitHub commit only, so the challenge was not opened.`,
    );
  }
  if (!GIT_COMMIT.test(commit)) {
    throw new ChallengeGuidedAssetError(
      'project-pin-mismatch',
      'This challenge link is not pinned to an exact 40-character commit. Open it from the project challenge list.',
    );
  }
  // The canonical parser preserves ref case (a branch name is case-sensitive),
  // so an uppercase SHA must be recognised case-insensitively and then read as
  // the same lower-case commit instead of being treated as a branch.
  const pinnedCommit = commit.toLowerCase();
  let addressed: string;
  try {
    addressed = githubProjectAddressForRef(source);
  } catch (error) {
    throw new ChallengeGuidedAssetError(
      'project-ref-mismatch',
      error instanceof Error
        ? error.message
        : 'The project address and its separate branch disagree.',
    );
  }
  const address = readGithubProjectIdDetail(addressed);
  if (!address.ok) {
    throw new ChallengeGuidedAssetError(
      'project-ref-mismatch',
      'The challenge project address is not a valid GitHub project.',
    );
  }
  if (
    address.id.ref !== undefined &&
    GIT_COMMIT.test(address.id.ref) &&
    address.id.ref.toLowerCase() !== pinnedCommit
  ) {
    throw new ChallengeGuidedAssetError(
      'project-ref-mismatch',
      'The project address is pinned to a different commit than this challenge link.',
    );
  }
  return Object.freeze({
    storeId: 'github.com',
    projectId: formatGithubProjectId(address.id),
    commit: pinnedCommit,
    pinnedProjectId: formatGithubProjectId({
      ...address.id,
      ref: pinnedCommit,
    }),
  });
}

/** The declared pin for exactly this request, or undefined (never a look-alike). */
function declaredPinFor(
  request: ChallengeAssetRequest,
  declared: ChallengeDeclaredAssets | undefined,
): ChallengeAssetPin | undefined {
  if (declared === undefined) return undefined;
  if (request.kind === 'manifest') {
    return request.assetPath === declared.manifest.path
      ? declared.manifest
      : undefined;
  }
  const fixture = declared.fixtures.find(
    (entry) =>
      entry.fixtureId === request.fixtureId &&
      entry.asset.path === request.assetPath,
  );
  return fixture?.asset;
}

export function githubChallengeAssetReader(
  options: GithubChallengeAssetReaderOptions,
): ChallengeAssetReader {
  const { reader, signal } = options;
  // Snapshot and validate before any request. Later mutation of the caller's
  // object cannot retarget this load.
  const source = challengeGithubSource(options.projectRef, options.commit);
  return {
    read: async (request: ChallengeAssetRequest): Promise<Uint8Array | undefined> => {
      const generation = options.generation?.();
      if (signal.aborted) {
        throw new ChallengeGuidedAssetError(
          'cancelled',
          'The challenge asset load was cancelled.',
        );
      }
      if (request.projectPin.kind !== 'git-commit') {
        throw new ChallengeGuidedAssetError(
          'project-pin-mismatch',
          'A GitHub challenge revision needs a git-commit pin; a content digest has no GitHub asset source.',
        );
      }
      if (request.projectPin.commit !== source.commit) {
        throw new ChallengeGuidedAssetError(
          'project-pin-mismatch',
          'The challenge definition pin disagrees with this challenge link.',
        );
      }
      if (request.projectId !== source.projectId) {
        // The request may spell the same repository/folder with or without an
        // encoded ref; only the exact parts are compared, and only the pinned
        // commit is ever read.
        const requestAddress = readGithubProjectIdDetail(request.projectId);
        const sourceAddress = readGithubProjectIdDetail(source.projectId);
        if (
          !sourceAddress.ok ||
          !requestAddress.ok ||
          sourceAddress.id.repo !== requestAddress.id.repo ||
          sourceAddress.id.org !== requestAddress.id.org ||
          sourceAddress.id.folder !== requestAddress.id.folder
        ) {
          throw new ChallengeGuidedAssetError(
            'project-ref-mismatch',
            'The challenge definition belongs to a different project than this route.',
          );
        }
      }
      const declaredPin = declaredPinFor(request, options.declaredAssets);
      if (options.declaredAssets !== undefined) {
        if (declaredPin === undefined) {
          throw new ChallengeGuidedAssetError(
            'asset-unavailable',
            'The challenge asset path is not declared by the admitted training package.',
          );
        }
      } else if (
        !request.assetPath.startsWith(`challenges/${request.challengeId}/`)
      ) {
        throw new ChallengeGuidedAssetError(
          'asset-unavailable',
          'The challenge asset path is outside its declaring project asset folder.',
        );
      }
      const maxBytes =
        request.kind === 'manifest'
          ? DEFAULT_PROJECT_ASSET_BYTES
          : MAX_PROJECT_ASSET_BYTES;
      try {
        const asset = await reader.read({
          projectId: source.pinnedProjectId,
          commit: source.commit,
          path: request.assetPath,
          maxBytes,
          signal,
        });
        if (signal.aborted || (generation !== undefined && generation !== options.generation?.())) {
          throw new ChallengeGuidedAssetError(
            'cancelled',
            'The challenge asset load was cancelled.',
          );
        }
        if (declaredPin !== undefined) {
          const observed =
            asset.bytes.byteLength === declaredPin.bytes
              ? await sha256Hex(asset.bytes)
              : '';
          if (observed !== declaredPin.sha256) {
            throw new ChallengeGuidedAssetError(
              'project-pin-mismatch',
              `The declared challenge asset ${declaredPin.path} does not match its length and SHA-256.`,
            );
          }
        }
        return asset.bytes;
      } catch (error) {
        if (error instanceof ChallengeGuidedAssetError) throw error;
        if (signal.aborted) {
          throw new ChallengeGuidedAssetError(
            'cancelled',
            'The challenge asset load was cancelled.',
          );
        }
        if (error instanceof GithubBinaryAssetError) {
          if (error.reason === 'cancelled')
            throw new ChallengeGuidedAssetError(
              'cancelled',
              'The challenge asset load was cancelled.',
            );
          if (error.reason === 'too-large')
            throw new ChallengeGuidedAssetError(
              'asset-too-large',
              error.limitBytes !== undefined
                ? `A challenge ${request.kind} is larger than its ${String(error.limitBytes)}-byte limit.`
                : 'A challenge asset is larger than its read limit.',
            );
          throw new ChallengeGuidedAssetError(
            'asset-unavailable',
            `The pinned challenge ${request.kind} is unavailable (${error.reason}).`,
          );
        }
        throw new ChallengeGuidedAssetError(
          'asset-unavailable',
          error instanceof Error
            ? error.message
            : 'The pinned challenge asset could not be read.',
        );
      }
    },
  };
}
