/**
 * Immutable source pins and trusted owner-context admission for the /2
 * training declaration.
 *
 * This module is pure: it reads no project, loads no package and never invents
 * a canonical project serialization. Project identity is an opaque snapshot
 * owned by an injected adapter; package, Case, asset and challenge authority
 * comes from an injected validated-owner context. Test doubles prove wiring
 * only, never authority. An admitted bundle deep-snapshots the declaration and
 * pins so later caller mutation cannot change it.
 */
import {
  WalkthroughIssueCode,
  type WalkthroughIssue,
} from './walkthrough-error';
import {
  type WalkthroughAssetReference,
  type WalkthroughContentPin,
  type WalkthroughPackageReference,
  type WalkthroughTrainingDeclaration,
} from './walkthrough-contract';
import { sha256Hex } from './walkthrough-digest';
import {
  snapshotAssetReference,
  snapshotContentPin,
  snapshotPackageReference,
  snapshotProjectIdentity,
  snapshotTrainingDeclaration,
} from './walkthrough-snapshot';

/** The resolved declaring-project context; deliberately not a declaration field. */
export interface WalkthroughSourceContext {
  readonly project: WalkthroughProjectIdentity;
  readonly contentPin: WalkthroughContentPin;
  /** Exact verified SHA-256 of the declaration bytes. */
  readonly declarationSha256: string;
}

/** Opaque owner snapshot; this module never interprets it. */
export interface WalkthroughProjectIdentity {
  readonly ownerOpaque: unknown;
}

/** The owner's admission verdict for one project URL or reference. */
export interface WalkthroughProjectBinding {
  readonly identity: WalkthroughProjectIdentity;
  readonly canonicalUrl: string;
  /** Owner-established public-scope verdict; a URL spelling never implies it. */
  readonly public: boolean;
  /** Lowercase 40-hex commit pinned by the reference, or "" for a branch/HEAD. */
  readonly commit: string;
  /** True when the source serves exact bytes by content digest. */
  readonly digestAddressed: boolean;
}

/** Trusted opaque project-identity adapter port. */
export interface WalkthroughProjectAuthority {
  bindProject(raw: string): WalkthroughProjectBinding;
  admitProject(raw: string): WalkthroughProjectIdentity;
  equalProject(
    left: WalkthroughProjectIdentity,
    right: WalkthroughProjectIdentity,
  ): boolean;
}

/** Owner-established inventory of one admitted package. */
export interface WalkthroughPackageInventory {
  readonly ref: WalkthroughPackageReference;
  readonly assets: readonly WalkthroughAssetReference[];
  readonly cases: readonly string[];
}

/**
 * The exact package-declared bytes of one admitted challenge. It is an owner
 * projection of the verified training package, never a caller-loaded set of
 * paths: the manifest and every fixture are already pinned and closed there.
 */
export interface WalkthroughChallengeAssets {
  readonly manifest: WalkthroughAssetReference;
  readonly fixtures: readonly {
    readonly fixtureId: string;
    readonly asset: WalkthroughAssetReference;
  }[];
}

export interface WalkthroughChallengeBinding {
  readonly challengeId: string;
  readonly revision: string;
  readonly assets?: WalkthroughChallengeAssets;
}

/** Trusted validated-owner lookup port. It never falls back to an ordinary service. */
export interface WalkthroughTrainingOwnerContext {
  admitPackage(
    ref: WalkthroughPackageReference,
  ): WalkthroughPackageInventory;
  admitAsset(ref: WalkthroughAssetReference): void;
  admitChallenge(
    challengeId: string,
    revision: string,
  ): WalkthroughChallengeBinding;
}

export interface WalkthroughAdmittedChallengeStep {
  readonly chapterId: string;
  readonly stepId: string;
  readonly challengeId: string;
  readonly revision: string;
  readonly checkpointId: string;
  /** Present when the admitted package supplies its exact manifest/fixtures. */
  readonly assets?: WalkthroughChallengeAssets;
}

/** Resolved immutable training identity. No file has been read. */
export interface WalkthroughAdmittedTraining {
  readonly declaration: WalkthroughTrainingDeclaration;
  readonly project: WalkthroughProjectIdentity;
  readonly contentPin: WalkthroughContentPin;
  readonly declarationSha256: string;
  readonly narrative: WalkthroughAssetReference;
  readonly narrativeSha256: string;
  readonly trainingPackage: WalkthroughPackageReference;
  readonly trainingPackageSha256: string;
  readonly walkthroughId: string;
  readonly chapters: readonly string[];
  readonly challengeSteps: readonly WalkthroughAdmittedChallengeStep[];
  readonly cases: readonly string[];
}

export type WalkthroughResolution =
  | {
      readonly admitted: true;
      readonly bundle: WalkthroughAdmittedTraining;
      readonly issues: readonly [];
    }
  | {
      readonly admitted: false;
      readonly issues: readonly WalkthroughIssue[];
    };

export function equalAssetReference(
  left: WalkthroughAssetReference,
  right: WalkthroughAssetReference,
): boolean {
  return (
    left.path === right.path &&
    left.sha256 === right.sha256 &&
    left.bytes === right.bytes
  );
}

export function equalPackageReference(
  left: WalkthroughPackageReference,
  right: WalkthroughPackageReference,
): boolean {
  return (
    left.id === right.id &&
    left.revision === right.revision &&
    equalAssetReference(left, right)
  );
}

export function validContentPin(pin: WalkthroughContentPin): boolean {
  if (pin.kind === 'git') {
    return /^[0-9a-fA-F]{40}$/u.test(pin.commit);
  }
  return /^[0-9a-f]{64}$/u.test(pin.sha256);
}

export function equalContentPin(
  left: WalkthroughContentPin,
  right: WalkthroughContentPin,
): boolean {
  if (left.kind !== right.kind) return false;
  return left.kind === 'git' && right.kind === 'git'
    ? left.commit === right.commit
    : left.kind === 'digest' &&
        right.kind === 'digest' &&
        left.sha256 === right.sha256;
}

/**
 * Verifies supplied bytes against an asset or package reference before any
 * parse: exact length and SHA-256. Returns undefined when they agree.
 */
export function verifyAssetReferenceBytes(
  ref: WalkthroughAssetReference,
  bytes: Uint8Array,
): WalkthroughIssue | undefined {
  if (String(bytes.byteLength) !== ref.bytes) {
    return {
      code: WalkthroughIssueCode.byteCountMismatch,
      path: '',
      message: `asset ${ref.path} byte length does not match its pin`,
    };
  }
  if (sha256Hex(bytes) !== ref.sha256) {
    return {
      code: WalkthroughIssueCode.digestMismatch,
      path: '',
      message: `asset ${ref.path} SHA-256 does not match its pin`,
    };
  }
  return undefined;
}

function refusal(
  code: WalkthroughIssueCode,
  path: string,
  message: string,
): WalkthroughResolution {
  return { admitted: false, issues: [{ code, path, message }] };
}

function snapshotChallengeAssets(
  source: WalkthroughChallengeAssets,
): WalkthroughChallengeAssets {
  return {
    manifest: snapshotAssetReference(source.manifest),
    fixtures: source.fixtures.map((fixture) => ({
      fixtureId: fixture.fixtureId,
      asset: snapshotAssetReference(fixture.asset),
    })),
  };
}

/**
 * Binds a structurally valid /2 declaration to the resolved declaring-project
 * context and to its owner-admitted package, asset, Case and challenge
 * identities. Missing authority or context refuses; nothing is read.
 */
export function resolveWalkthroughTraining(
  declaration: WalkthroughTrainingDeclaration | undefined,
  source: WalkthroughSourceContext,
  authority: WalkthroughProjectAuthority | undefined,
  owners: WalkthroughTrainingOwnerContext | undefined,
): WalkthroughResolution {
  if (declaration === undefined) {
    return refusal(
      WalkthroughIssueCode.missingContext,
      '',
      'a training declaration is required',
    );
  }
  if (authority === undefined || owners === undefined) {
    return refusal(
      WalkthroughIssueCode.missingContext,
      '',
      'a trusted project authority and training owner context are required',
    );
  }
  if (source.project === undefined || source.project.ownerOpaque === undefined) {
    return refusal(
      WalkthroughIssueCode.missingContext,
      '',
      'the resolved declaring project identity is required',
    );
  }
  if (!validContentPin(source.contentPin)) {
    return refusal(
      WalkthroughIssueCode.pinMismatch,
      '',
      'the resolved content pin is not one exact immutable pin',
    );
  }
  if (!/^[0-9a-fA-F]{64}$/u.test(source.declarationSha256)) {
    return refusal(
      WalkthroughIssueCode.digestMismatch,
      '',
      'the resolved declaration digest is not a 64-hex digest',
    );
  }
  if (source.declarationSha256.toLowerCase() !== declaration.revision) {
    return refusal(
      WalkthroughIssueCode.digestMismatch,
      '',
      'the resolved declaration digest does not match the declaration bytes',
    );
  }
  // A digest source pins the exact declaration bytes, so its content digest
  // must be the parsed declaration digest itself rather than a second,
  // independently supplied value.
  if (
    source.contentPin.kind === 'digest' &&
    source.contentPin.sha256 !== declaration.revision
  ) {
    return refusal(
      WalkthroughIssueCode.pinMismatch,
      '',
      'a digest content pin must equal the exact declaration digest',
    );
  }

  // Snapshot before asking any owner to admit anything: the parsed declaration
  // and source context stay caller-owned and mutable, while the admitted bundle
  // must never borrow them.
  const snapshot = snapshotTrainingDeclaration(declaration);

  let inventory: WalkthroughPackageInventory;
  try {
    // Owners receive independent copies as well: an owner may retain and later
    // mutate its argument, which must never reach the protected snapshot or the
    // returned bundle while the cached digests stay pinned to the declaration.
    inventory = owners.admitPackage(
      snapshotPackageReference(snapshot.trainingPackage),
    );
  } catch (error) {
    return refusal(
      WalkthroughIssueCode.notAdmitted,
      '/trainingPackage',
      error instanceof Error ? error.message : 'package not admitted',
    );
  }
  if (!equalPackageReference(inventory.ref, snapshot.trainingPackage)) {
    return refusal(
      WalkthroughIssueCode.mismatch,
      '/trainingPackage',
      'the admitted package does not equal the declared package reference',
    );
  }
  try {
    owners.admitAsset(snapshotAssetReference(snapshot.narrative));
  } catch (error) {
    return refusal(
      WalkthroughIssueCode.notAdmitted,
      '/narrative',
      error instanceof Error ? error.message : 'asset not admitted',
    );
  }

  const challengeSteps: WalkthroughAdmittedChallengeStep[] = [];
  const cases: string[] = [];
  const issues: WalkthroughIssue[] = [];
  for (const [chapterIndex, chapter] of snapshot.chapters.entries()) {
    for (const [stepIndex, step] of chapter.steps.entries()) {
      const path = `/chapters/${chapterIndex}/steps/${stepIndex}`;
      if (step.target.kind === 'training-case') {
        const caseId = step.target.manifestCaseId ?? '';
        if (!inventory.cases.includes(caseId)) {
          issues.push({
            code: WalkthroughIssueCode.notAdmitted,
            path: `${path}/target/manifestCaseId`,
            message: `the training package does not declare Case ${caseId}`,
          });
          continue;
        }
        if (!cases.includes(caseId)) cases.push(caseId);
      }
      if (step.target.kind !== 'challenge') continue;
      const challengeId = step.target.challengeId ?? '';
      const revision = step.target.revision ?? '';
      let binding: WalkthroughChallengeBinding;
      try {
        binding = owners.admitChallenge(challengeId, revision);
      } catch (error) {
        issues.push({
          code: WalkthroughIssueCode.notAdmitted,
          path: `${path}/target/challengeId`,
          message:
            error instanceof Error ? error.message : 'challenge not admitted',
        });
        continue;
      }
      if (
        binding.challengeId !== challengeId ||
        binding.revision !== revision
      ) {
        issues.push({
          code: WalkthroughIssueCode.mismatch,
          path: `${path}/target/challengeId`,
          message:
            'the admitted challenge does not equal the declared challenge target',
        });
        continue;
      }
      const checkpoints = step.done.checkpoints ?? [];
      challengeSteps.push({
        chapterId: chapter.id,
        stepId: step.id,
        challengeId,
        revision,
        checkpointId:
          step.done.kind === 'challenge-passed' && checkpoints.length === 1
            ? (checkpoints[0]?.id ?? '')
            : '',
        ...(binding.assets === undefined
          ? {}
          : { assets: snapshotChallengeAssets(binding.assets) }),
      });
    }
  }
  if (issues.length > 0) {
    return { admitted: false, issues };
  }
  return {
    admitted: true,
    bundle: {
      declaration: snapshot,
      project: snapshotProjectIdentity(source.project),
      contentPin: snapshotContentPin(source.contentPin),
      declarationSha256: snapshot.revision,
      narrative: snapshot.narrative,
      narrativeSha256: snapshot.narrative.sha256,
      trainingPackage: snapshot.trainingPackage,
      trainingPackageSha256: snapshot.trainingPackage.sha256,
      walkthroughId: snapshot.id,
      chapters: snapshot.chapters.map((chapter) => chapter.id),
      challengeSteps,
      cases,
    },
    issues: [],
  };
}

/** The declared walkthrough identity used by registry admission. */
export interface WalkthroughDeclaredWalkthrough {
  readonly id: string;
  readonly revision: string;
  readonly chapters: readonly string[];
}

export function walkthroughDeclaredIdentity(
  declaration: WalkthroughTrainingDeclaration,
): WalkthroughDeclaredWalkthrough {
  return {
    id: declaration.id,
    revision: declaration.revision,
    chapters: declaration.chapters.map((chapter) => chapter.id),
  };
}
