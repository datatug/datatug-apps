/**
 * Pure package-stage admission for the /2 training inventory.
 *
 * Authoritative Core implementation:
 * `datatug-core/pkg/walkthrough/training_package.go` (`AdmitTrainingPackage`) at
 * `3c9740899ab7d721ddb569c5173e3d9bba1be8e8`.
 *
 * The caller supplies the exact pinned index bytes, the declared child bytes
 * and a trusted external binding. The result is either one closed,
 * native-valid, locally reference-closed defensive snapshot with exact
 * text/binary contributions, or a precise recoverable refusal with no partial
 * package. No file is fetched and nothing executes.
 *
 * This stage proves neither reservation-before-read, concurrent-reader limits,
 * streaming/deadline/cache/copy/transfer ledgers, live authority, pin or
 * disposal revocation, nor production loading. Those remain transport and
 * orchestration gates.
 *
 * Ownership: every admitted string and typed value is an independent copy, the
 * caller's byte slices are not retained or aliased, and challenge fixture bytes
 * are verified without being kept, so no raw handle or executable capability is
 * exposed.
 */
import { WalkthroughIssueCode } from './walkthrough-error';
import { parseWalkthroughJson, type WalkthroughJson } from './walkthrough-json';
import type { WalkthroughPackageReference } from './walkthrough-contract';
import {
  PACKAGE_LIMITS,
  PACKAGE_SCHEMA_V1,
  PackageChecker,
  parsePackageRoot,
  validateTrainingPackageBinding,
  type AdmittedTrainingPackage,
  type AdmittedTrainingPackageBinding,
  type PackageIssue,
  type WalkthroughTrainingPackageInput,
  type WalkthroughTrainingPackageResult,
} from './walkthrough-package-contract';
import { parsePackageCodecs, utf8BytesValid } from './walkthrough-package-codecs';
import {
  snapshotContentPin,
  snapshotPackageReference,
  snapshotProjectIdentity,
} from './walkthrough-snapshot';
import {
  closeTrainingPackage,
  packageAssetBytes,
  packageBudgets,
  packagePaths,
  type TrainingPackageClosureView,
} from './walkthrough-package-closure';
import { sha256Hex } from './walkthrough-digest';

export type {
  AdmittedTrainingPackage,
  AdmittedTrainingPackageBinding,
  PackageIssue,
  WalkthroughTrainingPackageAssetBytes,
  WalkthroughTrainingPackageBinding,
  WalkthroughTrainingPackageInput,
  WalkthroughTrainingPackageResult,
} from './walkthrough-package-contract';
export {
  PACKAGE_LIMITS,
  PACKAGE_SCHEMA_V1,
  PACKAGE_CODEC_KINDS,
  PACKAGE_CODEC_MEDIA_TYPES,
  TrainingPackageRefusal,
  NewerTrainingPackage,
} from './walkthrough-package-contract';
export {
  projectTrainingPackage,
  trustedNarrativeInventory,
  trustedPackageInventory,
} from './walkthrough-package-closure';

/**
 * Core `AdmitTrainingPackage`: one pure admission request. The caller supplies
 * pinned bytes and trusted context; this function reads, fetches and executes
 * nothing.
 */
export function admitTrainingPackage(
  input: WalkthroughTrainingPackageInput,
): WalkthroughTrainingPackageResult {
  // Core copies the reference value into the result; snapshot it once so no
  // admitted or refused result aliases the caller's object.
  const reference = snapshotPackageReference(input.reference);
  const refused = (
    issues: readonly PackageIssue[],
  ): WalkthroughTrainingPackageResult => ({
    admitted: false,
    newerClient: false,
    reference,
    issues,
  });

  const bindingIssues = validateTrainingPackageBinding(input);
  if (bindingIssues.length > 0) return refused(bindingIssues);

  const data = input.indexBytes;
  if (data.byteLength > PACKAGE_LIMITS.maxIndexBytes) {
    return refused([
      {
        code: WalkthroughIssueCode.tooLarge,
        path: '',
        message: 'package index exceeds 1 MiB',
      },
    ]);
  }
  const referenceIssue = verifyReferenceBytes(reference, data);
  if (referenceIssue !== undefined) return refused([referenceIssue]);
  if (!utf8BytesValid(data)) {
    return refused([
      {
        code: WalkthroughIssueCode.invalidUtf8,
        path: '',
        message: 'package index must be valid UTF-8',
      },
    ]);
  }
  let root: WalkthroughJson;
  try {
    root = parseWalkthroughJson(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data));
  } catch (error) {
    if (error instanceof Error && 'issue' in error) {
      return refused([
        (error as { issue: PackageIssue }).issue,
      ]);
    }
    throw error;
  }
  if (root.kind !== 'object') {
    return refused([
      {
        code: WalkthroughIssueCode.notObject,
        path: '',
        message: 'package index root must be a JSON object',
      },
    ]);
  }
  const schemaValue = root.members.find((member) => member.key === 'schema')
    ?.value;
  if (schemaValue === undefined) {
    return refused([
      {
        code: WalkthroughIssueCode.missingField,
        path: '/schema',
        message: 'required field is missing',
      },
    ]);
  }
  if (schemaValue.kind !== 'string') {
    return refused([
      {
        code: WalkthroughIssueCode.invalidType,
        path: '/schema',
        message: 'schema must be a string',
      },
    ]);
  }
  if (schemaValue.value !== PACKAGE_SCHEMA_V1) {
    if (newerSchemaMajor(schemaValue.value)) {
      return {
        admitted: false,
        newerClient: true,
        reference,
        issues: [],
      };
    }
    return refused([
      {
        code: WalkthroughIssueCode.invalidValue,
        path: '/schema',
        message: `schema must be "${PACKAGE_SCHEMA_V1}"`,
      },
    ]);
  }

  const checker = new PackageChecker();
  const parsedRoot = parsePackageRoot(checker, root, reference);
  if (parsedRoot.id !== input.binding.scenarioId) {
    checker.report(
      WalkthroughIssueCode.mismatch,
      '/binding/scenarioId',
      'the package id must equal the admitted narrative scenarioId',
    );
  }
  if (parsedRoot.revision !== input.binding.scenarioRevision) {
    checker.report(
      WalkthroughIssueCode.mismatch,
      '/binding/scenarioRevision',
      'the package revision must equal the admitted narrative revision',
    );
  }
  if (checker.issues.length > 0) return refused(checker.issues);

  const project = input.binding.project;
  if (project === undefined) {
    // `validateTrainingPackageBinding` already refused a missing project.
    return refused([
      {
        code: WalkthroughIssueCode.missingContext,
        path: '/binding/project',
        message: 'the resolved declaring project identity is required',
      },
    ]);
  }
  const binding: AdmittedTrainingPackageBinding = {
    project: snapshotProjectIdentity(project),
    contentPin: snapshotContentPin(input.binding.contentPin),
    declarationSha256: input.binding.declarationSha256,
    narrativeSha256: input.binding.narrativeSha256,
    packageSha256: input.binding.packageSha256,
    scenarioId: input.binding.scenarioId,
    scenarioRevision: input.binding.scenarioRevision,
  };

  const paths = packagePaths(checker, parsedRoot.assets, reference);
  if (checker.issues.length > 0) return refused(checker.issues);

  const budgets = packageBudgets(checker, parsedRoot.assets, paths);
  if (budgets === undefined || checker.issues.length > 0) {
    return refused(checker.issues);
  }

  const bytesByPath = packageAssetBytes(
    checker,
    parsedRoot.assets,
    paths,
    input.assets,
  );
  if (bytesByPath === undefined || checker.issues.length > 0) {
    return refused(checker.issues);
  }

  const actors = new Set(parsedRoot.fictionalActors.map((actor) => actor.id));
  const parsedAssets = parsePackageCodecs(
    checker,
    parsedRoot.assets,
    bytesByPath,
    actors,
  );
  if (checker.issues.length > 0) return refused(checker.issues);

  const view: TrainingPackageClosureView = {
    schema: parsedRoot.schema,
    id: parsedRoot.id,
    revision: parsedRoot.revision,
    reference,
    binding,
    assets: parsedAssets,
    fictionalActors: parsedRoot.fictionalActors,
    sources: parsedRoot.sources,
    cases: parsedRoot.cases,
    incidents: parsedRoot.incidents,
    checks: parsedRoot.checks,
    queries: parsedRoot.queries,
    challenges: parsedRoot.challenges,
    proposals: parsedRoot.proposals,
    presentationTargets: parsedRoot.presentationTargets,
    textBytes: budgets.textBytes,
    binaryBytes: budgets.binaryBytes,
    contributions: budgets.contributions,
  };
  const queries = closeTrainingPackage(checker, view, bytesByPath);
  if (checker.issues.length > 0) return refused(checker.issues);

  const admitted: AdmittedTrainingPackage = {
    schema: view.schema,
    id: view.id,
    revision: view.revision,
    reference: view.reference,
    binding,
    assets: view.assets,
    fictionalActors: view.fictionalActors,
    sources: view.sources,
    cases: view.cases,
    incidents: view.incidents,
    checks: view.checks,
    queries,
    challenges: view.challenges,
    proposals: view.proposals,
    presentationTargets: view.presentationTargets,
    textBytes: view.textBytes,
    binaryBytes: view.binaryBytes,
    contributions: view.contributions,
  };
  return {
    admitted: true,
    newerClient: false,
    reference,
    package: admitted,
    issues: [],
  };
}

function verifyReferenceBytes(
  reference: WalkthroughPackageReference,
  bytes: Uint8Array,
): PackageIssue | undefined {
  if (String(bytes.byteLength) !== reference.bytes) {
    return {
      code: WalkthroughIssueCode.byteCountMismatch,
      path: '',
      message: `asset ${reference.path} byte length does not match its pin`,
    };
  }
  if (sha256Hex(bytes) !== reference.sha256) {
    return {
      code: WalkthroughIssueCode.digestMismatch,
      path: '',
      message: `asset ${reference.path} SHA-256 does not match its pin`,
    };
  }
  return undefined;
}

const SCHEMA_PATTERN = /^datatug-training-package\/(0|[1-9][0-9]*)$/u;

/** Core `packageSchemaMajor` + `majorGreater`. */
function newerSchemaMajor(schema: string): boolean {
  const match = SCHEMA_PATTERN.exec(schema);
  if (match === null) return false;
  const major = match[1] ?? '';
  return major.length > 1 || major > '1';
}
