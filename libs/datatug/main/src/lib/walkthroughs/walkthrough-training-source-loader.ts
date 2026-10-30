/**
 * Loads one `/2` training walkthrough from its declaring GitHub project.
 *
 * This module is imported dynamically by `WalkthroughSourceReaderService`, so
 * the ordinary `/1` declaration read never pulls the large package, native and
 * narrative validators into its eager graph.
 *
 * The read starts from the caller's real project + walkthrough id, reuses the
 * existing exact-original-byte declaration read to resolve ONE commit, and then
 * reads only the paths the `/2` declaration and its pinned sidecar/package
 * declare, at that same commit. It never lists a directory, follows a URL,
 * resolves a branch per asset, or invents a cloud/local endpoint.
 *
 * The staging order is deliberate:
 *   1. declaration bytes -> explicit `/2` parse;
 *   2. package index and narrative sidecar (small, pinned);
 *   3. lossless advertised length/budget preflight from their pins;
 *   4. only then the declared catalogues and exact package/sidecar asset
 *      closure, at most two reads at a time, every read bounded by its pin and
 *      retained only for this operation (`cache: 'no-store'`);
 *   5. real `admitTrainingPackage`, `resolveWalkthroughTraining` and
 *      `admitWalkthroughNarrative` admission. Nothing is marked ready until
 *      every declared challenge/Check/proposal/presentation reference closes.
 *
 * The returned bundle is a source/admission result only. It carries typed
 * projections and pins, never raw fixture buffers, credentials or an executable
 * challenge runtime, and it establishes no whole-browser memory ceiling or
 * future execution budget.
 */
import type { IProjectRef } from '../core/project-context';
import {
  formatGithubProjectId,
  readGithubProjectIdDetail,
} from '../nav/github-project-address';
import { githubProjectAddressForRef } from '../services/project/project-assets-read.service';
import { GithubBinaryAssetError } from '../services/repo/github/github-project-binary-reader.service';
import {
  GITHUB_AUTHORITY_CHANGED_EVENT,
  GITHUB_SIGNED_OUT_EVENT,
  githubIdentity,
  usableGithubToken,
} from '../services/repo/github/github-user-token';
import {
  parseWalkthroughTrainingDeclaration,
} from './walkthrough-declaration';
import {
  jsonMember,
  parseWalkthroughJson,
  type WalkthroughJson,
} from './walkthrough-json';
import {
  PACKAGE_LIMITS,
  PACKAGE_SCHEMA_V1,
  PackageChecker,
  parsePackageRoot,
  type AdmittedTrainingPackage,
  type PackageIssue,
  type PackageRoot,
} from './walkthrough-package-contract';
import {
  packageBudgets,
  packagePaths,
  trustedNarrativeInventory,
  trustedPackageInventory,
  type TrainingPathPin,
} from './walkthrough-package-closure';
import {
  admitTrainingPackage,
  projectTrainingPackage,
} from './walkthrough-package';
import {
  WALKTHROUGH_NARRATIVE_LIMITS,
  parseWalkthroughNarrativeSidecar,
  type WalkthroughNarrativeIssue,
  type WalkthroughNarrativeSidecar,
} from './walkthrough-narrative';
import {
  accountWalkthroughNarrativeText,
  parseWalkthroughMessageCatalogue,
  type WalkthroughNarrativeTextItem,
} from './walkthrough-catalogue';
import {
  admitWalkthroughNarrative,
  type WalkthroughCheckBinding,
  type WalkthroughNarrativeAdmissionInput,
  type WalkthroughNarrativeOwnerContext,
  type WalkthroughOwnerBindingKey,
  type WalkthroughPresentationClosure,
  type WalkthroughPresentationTargetBinding,
  type WalkthroughProposalBinding,
} from './walkthrough-closure';
import {
  equalPackageReference,
  resolveWalkthroughTraining,
  verifyAssetReferenceBytes,
  type WalkthroughAdmittedTraining,
  type WalkthroughProjectAuthority,
  type WalkthroughProjectBinding,
  type WalkthroughProjectIdentity,
  type WalkthroughSourceContext,
} from './walkthrough-source';
import type {
  WalkthroughAssetReference,
  WalkthroughPackageReference,
  WalkthroughTrainingDeclaration,
  WalkthroughTrainingParseResult,
} from './walkthrough-contract';
import type {
  WalkthroughDeclarationSourceRead,
  WalkthroughDeclarationSourceRequest,
  WalkthroughSourceRefusalReason,
} from './walkthrough-source-reader.service';

/** What the caller asks for: a real project, a walkthrough id and no package DTO. */
export interface WalkthroughTrainingSourceRequest {
  readonly project: IProjectRef;
  readonly walkthroughId: string;
  /** Optional visitor locale for the later exact/primary/fallback catalogue choice. */
  readonly locale?: string;
  /** Cancels the whole multi-file read, not one transport call. */
  readonly signal?: AbortSignal;
}

export type WalkthroughTrainingSourceRefusalReason =
  | WalkthroughSourceRefusalReason
  | 'authority-changed'
  | 'not-training'
  | 'newer-client'
  | 'package-refused'
  | 'narrative-refused'
  | 'pin-mismatch';

export interface WalkthroughTrainingSourceReady {
  readonly kind: 'ready';
  /** The visited declaring ref, never the resolved commit. */
  readonly declaringProject: IProjectRef;
  /** The one commit every declaration, index, sidecar, catalogue and asset read used. */
  readonly commit: string;
  readonly walkthroughId: string;
  readonly declarationSha256: string;
  readonly packageId: string;
  readonly packageRevision: string;
  readonly packageTextBytes: string;
  readonly packageBinaryBytes: string;
  readonly narrativeTextBytes: string;
  /** Source-resolved and owner-admitted training identity; no runtime is constructed. */
  readonly training: WalkthroughAdmittedTraining;
  /** Sidecar, catalogues and every resolved Check/proposal/presentation binding. */
  readonly narrative: import('./walkthrough-closure').WalkthroughAdmittedNarrative;
  /**
   * The existing typed admitted package, retained for the read-only chapter/Case
   * presentation only. It is the already admitted projection, never a reparsed
   * `packageProjection`, a registry entry or a second scoped DTO.
   */
  readonly admittedPackage: AdmittedTrainingPackage;
  /** The deterministic typed package projection; never raw fixture bytes. */
  readonly packageProjection: unknown;
}

export interface WalkthroughTrainingSourceRefusal {
  readonly kind: 'unavailable';
  readonly reason: WalkthroughTrainingSourceRefusalReason;
  readonly message: string;
}

export type WalkthroughTrainingSourceRead =
  | WalkthroughTrainingSourceReady
  | WalkthroughTrainingSourceRefusal;

/** The narrow transport surface the service lends to this read. */
export interface WalkthroughTrainingSourceBinaryReader {
  read(request: {
    readonly projectId: string;
    readonly commit: string;
    readonly path: string;
    readonly maxBytes: number;
    readonly signal?: AbortSignal;
    readonly cache?: 'no-store';
  }): Promise<{ readonly bytes: Uint8Array }>;
}

export interface WalkthroughTrainingSourceDeps {
  readonly readDeclaration: (
    request: WalkthroughDeclarationSourceRequest,
  ) => Promise<WalkthroughDeclarationSourceRead>;
  readonly binary: WalkthroughTrainingSourceBinaryReader;
  /** Reads the tab's current credential authority; the same token the readers use. */
  readonly token: () => string | undefined;
}

type BudgetClass = 'text' | 'binary';

interface FetchPin {
  readonly path: string;
  readonly sha256: string;
  readonly bytes: string;
  readonly expectedBytes: number;
  readonly classes: readonly BudgetClass[];
}

interface BoundProjectOpaque {
  readonly storeId: string;
  readonly projectId: string;
  readonly commit: string;
}

interface BinaryPin {
  readonly path: string;
  readonly sha256: string;
  readonly bytes: string;
  readonly expectedBytes: number;
}

class TrainingSourceFailure extends Error {
  public constructor(
    public readonly reason: WalkthroughTrainingSourceRefusalReason,
    message: string,
  ) {
    super(message);
    this.name = 'TrainingSourceFailure';
  }
}

function refusal(
  reason: WalkthroughTrainingSourceRefusalReason,
  message: string,
): WalkthroughTrainingSourceRefusal {
  return { kind: 'unavailable', reason, message };
}

function fail(
  reason: WalkthroughTrainingSourceRefusalReason,
  message: string,
): never {
  throw new TrainingSourceFailure(reason, message);
}

function snapshotProject(ref: IProjectRef): IProjectRef {
  return {
    storeId: ref.storeId,
    projectId: ref.projectId,
    ...(ref.spaceID === undefined ? {} : { spaceID: ref.spaceID }),
    ...(ref.projectApi === undefined ? {} : { projectApi: ref.projectApi }),
    ...(ref.branch === undefined ? {} : { branch: ref.branch }),
  };
}

function issueMessage(
  issue: PackageIssue | WalkthroughNarrativeIssue | undefined,
): string {
  if (issue === undefined) return 'The training source was refused.';
  return `${issue.code} at ${issue.path || '/'}: ${issue.message}`;
}

/** A pinned byte count this read can bound, never a lossy float. */
function pinnedBytes(
  reference: { readonly path: string; readonly bytes: string },
  cap: number,
  label: string,
): number {
  if (!/^[1-9][0-9]*$/u.test(reference.bytes)) {
    fail(
      'pin-mismatch',
      `The ${label} ${reference.path} has no canonical positive byte count.`,
    );
  }
  const value = Number(reference.bytes);
  if (!Number.isSafeInteger(value) || value > cap) {
    fail(
      'too-large',
      `The ${label} ${reference.path} declares ${reference.bytes} bytes, above its ${cap}-byte limit.`,
    );
  }
  return value;
}

function assetKey(reference: {
  readonly path: string;
  readonly sha256: string;
  readonly bytes: string;
}): string {
  return `${reference.path}\u0000${reference.sha256}\u0000${reference.bytes}`;
}

/**
 * Reserves one advertised contribution before its transport read. Aliases of
 * one canonical path count once per logical class; a conflicting pin is refused
 * before any bytes are requested.
 */
class ByteLedger {
  private textBytes = 0;
  private binaryBytes = 0;
  private readonly reserved = new Set<string>();

  public reserve(
    reference: { readonly path: string; readonly sha256: string; readonly bytes: string },
    expectedBytes: number,
    classes: readonly BudgetClass[],
  ): void {
    for (const classKind of classes) {
      const key = `${classKind}\u0000${reference.path}`;
      if (this.reserved.has(key)) continue;
      this.reserved.add(key);
      if (classKind === 'text') {
        this.textBytes += expectedBytes;
        if (this.textBytes > WALKTHROUGH_NARRATIVE_LIMITS.maxTextBytes) {
          fail(
            'too-large',
            'The training package, sidecar and catalogues declare more than 6 MiB of text.',
          );
        }
      } else {
        this.binaryBytes += expectedBytes;
        if (this.binaryBytes > PACKAGE_LIMITS.maxBinaryBytes) {
          fail(
            'too-large',
            'The training package and sidecar declare more than 64 MiB of unique binary assets.',
          );
        }
      }
    }
  }
}

interface ReadContext {
  readonly assetProjectId: string;
  readonly commit: string;
  readonly signal: AbortSignal;
  readonly binary: WalkthroughTrainingSourceBinaryReader;
  readonly ledger: ByteLedger;
  readonly fence: () => void;
}

/** One exact bounded read at the one authorized commit. */
async function readPinned(
  context: ReadContext,
  reference: { readonly path: string; readonly sha256: string; readonly bytes: string },
  expectedBytes: number,
  classes: readonly BudgetClass[],
): Promise<Uint8Array> {
  context.fence();
  context.ledger.reserve(reference, expectedBytes, classes);
  let bytes: Uint8Array;
  try {
    const read = await context.binary.read({
      projectId: context.assetProjectId,
      commit: context.commit,
      path: reference.path,
      maxBytes: expectedBytes,
      signal: context.signal,
      // Newly owned asset bytes are neither looked up in nor kept by the
      // binary reader's cache.
      cache: 'no-store',
    });
    bytes = read.bytes;
  } catch (error) {
    context.fence();
    throw binaryFailure(error, reference.path, expectedBytes);
  }
  context.fence();
  const issue = verifyAssetReferenceBytes(reference, bytes);
  if (issue !== undefined) {
    fail(
      'pin-mismatch',
      `The training asset ${reference.path} does not match its declared length and SHA-256 (${issue.code}).`,
    );
  }
  return bytes;
}

function binaryFailure(
  error: unknown,
  path: string,
  expectedBytes: number,
): TrainingSourceFailure {
  if (error instanceof GithubBinaryAssetError) {
    switch (error.reason) {
      case 'too-large':
        return new TrainingSourceFailure(
          'too-large',
          `The training asset ${path} is larger than its declared ${expectedBytes}-byte length.`,
        );
      case 'not-found':
        return new TrainingSourceFailure(
          'not-found',
          `The training asset ${path} is not present at the resolved commit.`,
        );
      case 'empty':
      case 'corrupt':
      case 'unavailable':
      case 'timeout':
      case 'rate-limited':
      case 'refused':
      case 'unauthorised':
        return new TrainingSourceFailure(
          'source-unavailable',
          `The training asset ${path} is unavailable (${error.reason}).`,
        );
      case 'cancelled':
        return new TrainingSourceFailure(
          'cancelled',
          'The training walkthrough read was cancelled.',
        );
      case 'invalid-project':
      case 'commit-required':
      case 'revision-mismatch':
      case 'invalid-path':
      case 'invalid-limit':
        return new TrainingSourceFailure(
          'source-unavailable',
          `The training asset ${path} cannot be read from this source (${error.reason}).`,
        );
    }
  }
  return new TrainingSourceFailure(
    'source-unavailable',
    `The training asset ${path} could not be read.`,
  );
}

/** At most two owned reads; the first failure cancels and settles the siblings. */
async function readAllPinned(
  context: ReadContext,
  pins: readonly FetchPin[],
  cancelOwned: () => void,
): Promise<Map<string, Uint8Array>> {
  const results = new Map<string, Uint8Array>();
  let next = 0;
  const worker = async (): Promise<void> => {
    for (;;) {
      context.fence();
      const index = next;
      next += 1;
      const pin = pins[index];
      if (pin === undefined) return;
      const bytes = await readPinned(
        context,
        pin,
        pin.expectedBytes,
        pin.classes,
      );
      context.fence();
      results.set(pin.path, bytes);
    }
  };
  const workers = Array.from(
    { length: Math.min(2, pins.length) },
    () => worker(),
  );
  try {
    await Promise.all(workers);
    return results;
  } catch (error) {
    cancelOwned();
    await Promise.allSettled(workers);
    throw error;
  }
}

function addFetchPin(
  pins: Map<string, FetchPin>,
  reference: { readonly path: string; readonly sha256: string; readonly bytes: string },
  expectedBytes: number,
  classes: readonly BudgetClass[],
): void {
  const existing = pins.get(reference.path);
  if (existing !== undefined) {
    if (
      existing.sha256 !== reference.sha256 ||
      existing.bytes !== reference.bytes
    ) {
      fail(
        'pin-mismatch',
        `Conflicting pins are declared for ${reference.path}.`,
      );
    }
    const merged = new Set<BudgetClass>([...existing.classes, ...classes]);
    pins.set(reference.path, {
      ...existing,
      classes: [...merged],
    });
    return;
  }
  pins.set(reference.path, {
    path: reference.path,
    sha256: reference.sha256,
    bytes: reference.bytes,
    expectedBytes,
    classes,
  });
}

function addBinaryPin(
  pins: Map<string, BinaryPin>,
  reference: { readonly path: string; readonly sha256: string; readonly bytes: string },
): number {
  const expectedBytes = pinnedBytes(
    reference,
    PACKAGE_LIMITS.maxChallengeFixtureBytes,
    'binary asset',
  );
  const existing = pins.get(reference.path);
  if (existing !== undefined) {
    if (
      existing.sha256 !== reference.sha256 ||
      existing.bytes !== reference.bytes
    ) {
      fail(
        'pin-mismatch',
        `Conflicting pins are declared for the binary asset ${reference.path}.`,
      );
    }
    return 0;
  }
  pins.set(reference.path, {
    path: reference.path,
    sha256: reference.sha256,
    bytes: reference.bytes,
    expectedBytes,
  });
  return expectedBytes;
}

function isNewerPackageSchema(schema: string): boolean {
  const match = /^datatug-training-package\/(0|[1-9][0-9]*)$/u.exec(schema);
  if (match === null) return false;
  const major = match[1] ?? '';
  return major.length > 1 || major > '1';
}

/**
 * Strict lossless index preflight. `admitTrainingPackage` runs the same closed
 * schema again; this pass exists so advertised budgets are known before any
 * large fixture is requested.
 */
function parsePackageIndex(
  indexBytes: Uint8Array,
  reference: WalkthroughPackageReference,
): { readonly root: PackageRoot; readonly checker: PackageChecker } {
  if (indexBytes.byteLength > PACKAGE_LIMITS.maxIndexBytes) {
    fail(
      'too-large',
      `The training package index is larger than the ${PACKAGE_LIMITS.maxIndexBytes}-byte limit.`,
    );
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', {
      fatal: true,
      ignoreBOM: true,
    }).decode(indexBytes);
  } catch {
    fail('package-refused', 'The training package index is not valid UTF-8.');
  }
  let root: WalkthroughJson;
  try {
    root = parseWalkthroughJson(text);
  } catch {
    fail('package-refused', 'The training package index is not valid JSON.');
  }
  if (root.kind !== 'object') {
    fail(
      'package-refused',
      'The training package index root must be a JSON object.',
    );
  }
  const schema = jsonMember(root, 'schema');
  if (schema === undefined || schema.kind !== 'string') {
    fail(
      'package-refused',
      'The training package index must declare its schema.',
    );
  }
  if (schema.value !== PACKAGE_SCHEMA_V1) {
    if (isNewerPackageSchema(schema.value)) {
      fail(
        'newer-client',
        'This training package needs a newer DataTug.',
      );
    }
    fail(
      'package-refused',
      `The training package schema must be "${PACKAGE_SCHEMA_V1}".`,
    );
  }
  const checker = new PackageChecker();
  const parsed = parsePackageRoot(checker, root, reference);
  if (checker.issues.length > 0) {
    fail('package-refused', issueMessage(checker.issues[0]));
  }
  return { root: parsed, checker };
}

function parseSidecar(bytes: Uint8Array): WalkthroughNarrativeSidecar {
  const parsed = parseWalkthroughNarrativeSidecar(bytes);
  if (!parsed.accepted || parsed.sidecar === undefined) {
    fail('narrative-refused', issueMessage(parsed.issues[0]));
  }
  return parsed.sidecar;
}

function parseDeclaration(
  walkthroughId: string,
  bytes: Uint8Array,
): WalkthroughTrainingDeclaration {
  const parsed: WalkthroughTrainingParseResult =
    parseWalkthroughTrainingDeclaration(walkthroughId, bytes);
  if (!parsed.accepted || parsed.definition === undefined) {
    if (parsed.newerClient) {
      fail(
        'newer-client',
        'This walkthrough needs a newer DataTug.',
      );
    }
    fail(
      'not-training',
      parsed.issues.length > 0
        ? `The walkthrough is not a valid /2 training declaration: ${issueMessage(parsed.issues[0])}`
        : 'The walkthrough is not a valid /2 training declaration.',
    );
  }
  return parsed.definition;
}

/**
 * Preflights the advertised text total with the same pure accounting the
 * narrative admission uses, before any catalogue or package text is fetched.
 */
function preflightTextBudget(
  paths: ReadonlyMap<string, TrainingPathPin>,
  sidecar: WalkthroughNarrativeSidecar,
  sidecarReference: WalkthroughAssetReference,
  sidecarBytes: Uint8Array,
): void {
  const items: WalkthroughNarrativeTextItem[] = [];
  for (const pin of paths.values()) {
    if (!pin.text) continue;
    items.push({
      path: pin.path,
      sha256: pin.sha256,
      pinnedBytes: pin.bytes,
      actualBytes: pinnedBytes(pin, PACKAGE_LIMITS.maxTextAssetBytes, 'text asset'),
      perAssetLimit: true,
    });
  }
  for (const catalogue of sidecar.messageCatalogues) {
    items.push({
      path: catalogue.path,
      sha256: catalogue.sha256,
      pinnedBytes: catalogue.bytes,
      actualBytes: pinnedBytes(
        catalogue,
        WALKTHROUGH_NARRATIVE_LIMITS.maxCatalogueBytes,
        'catalogue',
      ),
      perAssetLimit: true,
    });
  }
  items.push({
    path: sidecarReference.path,
    sha256: sidecarReference.sha256,
    pinnedBytes: sidecarReference.bytes,
    actualBytes: sidecarBytes.byteLength,
    perAssetLimit: true,
  });
  const accounting = accountWalkthroughNarrativeText(items);
  if (accounting.issues.length > 0) {
    fail('too-large', issueMessage(accounting.issues[0]));
  }
}

function preflightBinaryBudget(
  paths: ReadonlyMap<string, TrainingPathPin>,
  sidecar: WalkthroughNarrativeSidecar,
): void {
  const pins = new Map<string, BinaryPin>();
  let total = 0;
  for (const pin of paths.values()) {
    if (!pin.fixture) continue;
    total += addBinaryPin(pins, pin);
  }
  for (const asset of sidecar.assets) {
    total += addBinaryPin(pins, asset);
  }
  if (total > PACKAGE_LIMITS.maxBinaryBytes) {
    fail(
      'too-large',
      'The training package and sidecar declare more than 64 MiB of unique binary assets.',
    );
  }
}

function presentationKind(
  kind: string,
): 'case' | 'incident' | 'evidence' | 'check' | 'proposal' | undefined {
  switch (kind) {
    case 'case':
    case 'incident':
    case 'evidence':
    case 'check':
    case 'proposal':
      return kind;
    default:
      return undefined;
  }
}

function boundOpaque(value: unknown): BoundProjectOpaque | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const candidate = value as Partial<BoundProjectOpaque>;
  if (
    typeof candidate.storeId !== 'string' ||
    typeof candidate.projectId !== 'string' ||
    typeof candidate.commit !== 'string'
  ) {
    return undefined;
  }
  return {
    storeId: candidate.storeId,
    projectId: candidate.projectId,
    commit: candidate.commit,
  };
}

/**
 * The narrow live owner for THIS admitted package. Every lookup resolves a real
 * package record; it is not a registry, a bare-id stub, or a public-repo grant.
 */
function narrativeOwner(
  pkg: import('./walkthrough-package-contract').AdmittedTrainingPackage,
  identity: WalkthroughProjectIdentity,
  contentPin: { readonly kind: 'git'; readonly commit: string },
  declarationSha256: string,
  knownAssets: ReadonlySet<string>,
): WalkthroughNarrativeOwnerContext {
  const ownerBinding = (): WalkthroughOwnerBindingKey => ({
    project: identity,
    contentPin: { ...contentPin },
    declarationSha256,
    package: { ...pkg.reference },
  });
  const checkFor = (checkId: string): WalkthroughCheckBinding => {
    const record = pkg.checks.find((item) => item.id === checkId);
    if (record === undefined) {
      throw new Error(`The training package does not declare Check ${checkId}.`);
    }
    return {
      binding: ownerBinding(),
      checkId,
      definitionAssetId: record.definitionAssetId,
    };
  };
  const proposalFor = (proposalId: string): WalkthroughProposalBinding => {
    const record = pkg.proposals.find((item) => item.id === proposalId);
    if (record === undefined) {
      throw new Error(
        `The training package does not declare proposal ${proposalId}.`,
      );
    }
    if (
      record.kind !== 'query' &&
      record.kind !== 'check' &&
      record.kind !== 'watch'
    ) {
      throw new Error(
        `The training proposal ${proposalId} has an unsupported kind.`,
      );
    }
    return {
      binding: ownerBinding(),
      proposalId,
      kind: record.kind,
      definitionId: record.definitionId,
      evidenceIds: [...record.evidenceIds],
      rationale: record.rationale,
    };
  };
  const targetFor = (
    targetId: string,
  ): WalkthroughPresentationTargetBinding => {
    const record = pkg.presentationTargets.find((item) => item.id === targetId);
    if (record === undefined) {
      throw new Error(
        `The training package does not declare presentation target ${targetId}.`,
      );
    }
    const kind = presentationKind(record.kind);
    if (kind === undefined) {
      throw new Error(
        `The training presentation target ${targetId} has an unsupported kind.`,
      );
    }
    let closure: WalkthroughPresentationClosure = {
      kind,
      id: record.refId,
    };
    if (kind === 'check') {
      closure = { ...closure, check: checkFor(record.refId) };
    } else if (kind === 'proposal') {
      closure = { ...closure, proposal: proposalFor(record.refId) };
    }
    return {
      binding: ownerBinding(),
      targetId,
      kind,
      refId: record.refId,
      closure,
    };
  };
  return {
    admitPackage(ref) {
      if (!equalPackageReference(ref, pkg.reference)) {
        throw new Error('The requested training package is not the admitted one.');
      }
      return trustedPackageInventory(pkg);
    },
    admitAsset(ref) {
      if (!knownAssets.has(assetKey(ref))) {
        throw new Error(
          `The training asset ${ref.path} was not loaded and verified for this package.`,
        );
      }
    },
    admitChallenge(challengeId, revision) {
      const record = pkg.challenges.find((item) => item.id === challengeId);
      if (record === undefined || record.revision !== revision) {
        throw new Error(
          `The training package does not declare challenge ${challengeId} at revision ${revision}.`,
        );
      }
      // The declared manifest and fixture bytes are already verified and closed
      // by package admission; expose only their exact references. The challenge
      // page reads these paths instead of the canonical challenge folder.
      const manifestAsset = pkg.assets.find(
        (asset) => asset.id === record.manifestAssetId,
      );
      if (manifestAsset?.kind !== 'challenge-manifest') {
        throw new Error(
          `The training package has no manifest asset for challenge ${challengeId}.`,
        );
      }
      const fixtures = record.fixtures.map((fixture) => {
        const asset = pkg.assets.find(
          (candidate) => candidate.id === fixture.assetId,
        );
        if (asset?.kind !== 'challenge-fixture') {
          throw new Error(
            `The training package has no fixture asset ${fixture.assetId} for challenge ${challengeId}.`,
          );
        }
        return {
          fixtureId: fixture.fixtureId,
          asset: { ...asset.reference },
        };
      });
      return {
        challengeId,
        revision,
        assets: {
          manifest: { ...manifestAsset.reference },
          fixtures,
        },
      };
    },
    admitNarrativeInventory(ref) {
      if (!equalPackageReference(ref, pkg.reference)) {
        throw new Error('The requested training package is not the admitted one.');
      }
      return trustedNarrativeInventory(pkg);
    },
    admitCheck(ref, checkId) {
      if (!equalPackageReference(ref, pkg.reference)) {
        throw new Error('The requested training package is not the admitted one.');
      }
      return checkFor(checkId);
    },
    admitProposal(ref, proposalId) {
      if (!equalPackageReference(ref, pkg.reference)) {
        throw new Error('The requested training package is not the admitted one.');
      }
      return proposalFor(proposalId);
    },
    admitPresentationTarget(ref, targetId) {
      if (!equalPackageReference(ref, pkg.reference)) {
        throw new Error('The requested training package is not the admitted one.');
      }
      return targetFor(targetId);
    },
  };
}

/**
 * The declaring project's opaque identity for this one read. It is a local
 * object, not a new serialized project/scope DTO.
 */
function trainingAuthority(
  addressed: string,
  identity: WalkthroughProjectIdentity,
  commit: string,
  org: string,
  repo: string,
): WalkthroughProjectAuthority {
  return {
    bindProject(raw: string): WalkthroughProjectBinding {
      if (raw !== addressed) {
        throw new Error(
          'This training read is bound to one declaring project address.',
        );
      }
      return {
        identity,
        canonicalUrl: `https://github.com/${org}/${repo}`,
        // This read establishes no public-scope verdict; a URL never grants
        // authorization here.
        public: false,
        commit,
        digestAddressed: false,
      };
    },
    admitProject(raw: string): WalkthroughProjectIdentity {
      if (raw !== addressed) {
        throw new Error(
          'This training read is bound to one declaring project address.',
        );
      }
      return identity;
    },
    equalProject(left, right): boolean {
      const leftOpaque = boundOpaque(left.ownerOpaque);
      const rightOpaque = boundOpaque(right.ownerOpaque);
      return (
        leftOpaque !== undefined &&
        rightOpaque !== undefined &&
        leftOpaque.storeId === rightOpaque.storeId &&
        leftOpaque.projectId === rightOpaque.projectId &&
        leftOpaque.commit === rightOpaque.commit
      );
    },
  };
}

interface RunContext {
  readonly deps: WalkthroughTrainingSourceDeps;
  readonly project: IProjectRef;
  readonly walkthroughId: string;
  readonly locale: string | undefined;
  readonly signal: AbortSignal;
  readonly cancelOwned: () => void;
  readonly fence: () => void;
}

async function runTrainingRead(
  context: RunContext,
): Promise<WalkthroughTrainingSourceRead> {
  const declarationRead = await context.deps.readDeclaration({
    project: context.project,
    walkthroughId: context.walkthroughId,
    signal: context.signal,
  });
  context.fence();
  if (declarationRead.kind !== 'read') {
    if (declarationRead.reason === 'cancelled') {
      // Distinguishes a caller abort from a credential change that also
      // cancelled the declaration read.
      context.fence();
    }
    return refusal(declarationRead.reason, declarationRead.message);
  }

  const declaration = parseDeclaration(
    context.walkthroughId,
    declarationRead.bytes,
  );
  const declaringProject = declarationRead.declaringProject;
  let addressed: string;
  try {
    addressed = githubProjectAddressForRef(declaringProject);
  } catch (error) {
    fail(
      'project-ref-mismatch',
      error instanceof Error
        ? error.message
        : 'The project address and its separate branch disagree.',
    );
  }
  const detail = readGithubProjectIdDetail(addressed);
  if (!detail.ok) {
    fail('invalid-project', 'This address is not a valid GitHub project.');
  }
  const commit = declarationRead.commit;
  const assetProjectId = formatGithubProjectId({ ...detail.id, ref: commit });
  const opaque = Object.freeze({
    storeId: declaringProject.storeId,
    projectId: declaringProject.projectId,
    commit,
  });
  const identity: WalkthroughProjectIdentity = { ownerOpaque: opaque };
  const authority = trainingAuthority(
    addressed,
    identity,
    commit,
    detail.id.org,
    detail.id.repo,
  );
  const contentPin = { kind: 'git', commit } as const;
  const ledger = new ByteLedger();
  const readContext: ReadContext = {
    assetProjectId,
    commit,
    signal: context.signal,
    binary: context.deps.binary,
    ledger,
    fence: context.fence,
  };

  const packageReference = declaration.trainingPackage;
  const indexBytes = await readPinned(
    readContext,
    packageReference,
    pinnedBytes(packageReference, PACKAGE_LIMITS.maxIndexBytes, 'package index'),
    [],
  );
  const parsedIndex = parsePackageIndex(indexBytes, packageReference);
  const paths = packagePaths(
    parsedIndex.checker,
    parsedIndex.root.assets,
    packageReference,
  );
  if (parsedIndex.checker.issues.length > 0) {
    fail('package-refused', issueMessage(parsedIndex.checker.issues[0]));
  }
  const budgets = packageBudgets(
    parsedIndex.checker,
    parsedIndex.root.assets,
    paths,
  );
  if (
    budgets === undefined ||
    parsedIndex.checker.issues.length > 0
  ) {
    fail('too-large', issueMessage(parsedIndex.checker.issues[0]));
  }

  const sidecarReference = declaration.narrative;
  const sidecarBytes = await readPinned(
    readContext,
    sidecarReference,
    pinnedBytes(
      sidecarReference,
      WALKTHROUGH_NARRATIVE_LIMITS.maxSidecarBytes,
      'narrative sidecar',
    ),
    ['text'],
  );
  const sidecar = parseSidecar(sidecarBytes);

  preflightTextBudget(paths, sidecar, sidecarReference, sidecarBytes);
  preflightBinaryBudget(paths, sidecar);

  const fetchPins = new Map<string, FetchPin>();
  for (const pin of paths.values()) {
    const classes: BudgetClass[] = [];
    if (pin.text) classes.push('text');
    if (pin.fixture) classes.push('binary');
    addFetchPin(
      fetchPins,
      pin,
      pinnedBytes(
        pin,
        classes.includes('text')
          ? PACKAGE_LIMITS.maxTextAssetBytes
          : PACKAGE_LIMITS.maxChallengeFixtureBytes,
        classes.includes('text') ? 'text asset' : 'binary asset',
      ),
      classes,
    );
  }
  for (const asset of sidecar.assets) {
    addFetchPin(
      fetchPins,
      asset,
      pinnedBytes(
        asset,
        PACKAGE_LIMITS.maxChallengeFixtureBytes,
        'sidecar asset',
      ),
      ['binary'],
    );
  }
  const cataloguePaths = new Set<string>();
  for (const catalogue of sidecar.messageCatalogues) {
    cataloguePaths.add(catalogue.path);
    addFetchPin(
      fetchPins,
      catalogue,
      pinnedBytes(
        catalogue,
        WALKTHROUGH_NARRATIVE_LIMITS.maxCatalogueBytes,
        'catalogue',
      ),
      ['text'],
    );
  }

  const cataloguePins = [...fetchPins.values()].filter((pin) =>
    cataloguePaths.has(pin.path),
  );
  const catalogueBytes = await readAllPinned(
    readContext,
    cataloguePins,
    context.cancelOwned,
  );
  for (const catalogue of sidecar.messageCatalogues) {
    const bytes = catalogueBytes.get(catalogue.path);
    if (bytes === undefined) {
      fail(
        'narrative-refused',
        `The declared catalogue ${catalogue.path} was not read.`,
      );
    }
    const parsed = parseWalkthroughMessageCatalogue(bytes);
    if (!parsed.accepted || parsed.catalogue === undefined) {
      fail('narrative-refused', issueMessage(parsed.issues[0]));
    }
    if (parsed.catalogue.locale !== catalogue.locale) {
      fail(
        'narrative-refused',
        `The catalogue document locale does not equal its pinned reference for ${catalogue.path}.`,
      );
    }
  }

  const assetPins = [...fetchPins.values()].filter(
    (pin) => !cataloguePaths.has(pin.path),
  );
  const assetBytes = await readAllPinned(
    readContext,
    assetPins,
    context.cancelOwned,
  );
  const bytesByPath = new Map<string, Uint8Array>([
    ...catalogueBytes,
    ...assetBytes,
  ]);

  const packageAssetSupplies: { readonly path: string; readonly bytes: Uint8Array }[] =
    [];
  const suppliedPaths = new Set<string>();
  for (const asset of parsedIndex.root.assets) {
    if (suppliedPaths.has(asset.reference.path)) continue;
    suppliedPaths.add(asset.reference.path);
    const bytes = bytesByPath.get(asset.reference.path);
    if (bytes === undefined) {
      fail(
        'source-unavailable',
        `The declared package asset ${asset.reference.path} was not read.`,
      );
    }
    packageAssetSupplies.push({ path: asset.reference.path, bytes });
  }

  const admitted = admitTrainingPackage({
    reference: packageReference,
    indexBytes,
    assets: packageAssetSupplies,
    binding: {
      project: identity,
      contentPin,
      declarationSha256: declaration.revision,
      narrativeSha256: sidecarReference.sha256,
      packageSha256: packageReference.sha256,
      scenarioId: sidecar.scenarioId,
      scenarioRevision: sidecar.revision,
    },
  });
  if (!admitted.admitted || admitted.package === undefined) {
    if (admitted.newerClient) {
      fail('newer-client', 'This training package needs a newer DataTug.');
    }
    fail('package-refused', issueMessage(admitted.issues[0]));
  }
  const pkg = admitted.package;

  const knownAssets = new Set<string>();
  knownAssets.add(assetKey(sidecarReference));
  for (const catalogue of sidecar.messageCatalogues) {
    knownAssets.add(assetKey(catalogue));
  }
  for (const asset of sidecar.assets) {
    knownAssets.add(assetKey(asset));
  }
  for (const asset of pkg.assets) {
    knownAssets.add(assetKey(asset.reference));
  }

  const owner = narrativeOwner(
    pkg,
    identity,
    contentPin,
    declaration.revision,
    knownAssets,
  );
  const source: WalkthroughSourceContext = {
    project: identity,
    contentPin,
    declarationSha256: declaration.revision,
  };
  const resolution = resolveWalkthroughTraining(
    declaration,
    source,
    authority,
    owner,
  );
  if (!resolution.admitted) {
    fail('package-refused', issueMessage(resolution.issues[0]));
  }
  const bundle = resolution.bundle;

  const narrativeInput: WalkthroughNarrativeAdmissionInput = {
    sidecar: { reference: sidecarReference, bytes: sidecarBytes },
    catalogues: sidecar.messageCatalogues.map((catalogue) => {
      const bytes = bytesByPath.get(catalogue.path);
      if (bytes === undefined) {
        fail(
          'narrative-refused',
          `The declared catalogue ${catalogue.path} was not read.`,
        );
      }
      return {
        reference: {
          path: catalogue.path,
          sha256: catalogue.sha256,
          bytes: catalogue.bytes,
        },
        bytes,
      };
    }),
    ...(context.locale === undefined ? {} : { request: context.locale }),
  };
  const narrativeAdmission = admitWalkthroughNarrative(
    bundle,
    authority,
    owner,
    narrativeInput,
  );
  if (!narrativeAdmission.admitted) {
    fail('narrative-refused', issueMessage(narrativeAdmission.issues[0]));
  }
  context.fence();

  // The admitted snapshots retain typed projections and pins; the transported
  // fixture/text buffers are not part of the result and are dropped here.
  bytesByPath.clear();
  catalogueBytes.clear();
  assetBytes.clear();

  return {
    kind: 'ready',
    declaringProject,
    commit,
    walkthroughId: declaration.id,
    declarationSha256: declaration.revision,
    packageId: pkg.id,
    packageRevision: pkg.revision,
    packageTextBytes: pkg.textBytes,
    packageBinaryBytes: pkg.binaryBytes,
    narrativeTextBytes: narrativeAdmission.narrative.textBytes,
    training: bundle,
    narrative: narrativeAdmission.narrative,
    admittedPackage: pkg,
    packageProjection: projectTrainingPackage(pkg),
  };
}

/**
 * One whole training source read. Caller abort and GitHub credential-authority
 * changes fence the entire operation (not one file read), and no ready result
 * is returned after either.
 */
export async function loadWalkthroughTrainingSource(
  deps: WalkthroughTrainingSourceDeps,
  request: WalkthroughTrainingSourceRequest,
): Promise<WalkthroughTrainingSourceRead> {
  // Snapshot every caller option before the first await.
  const project = snapshotProject(request.project);
  const walkthroughId = request.walkthroughId;
  const locale = request.locale;
  const callerSignal = request.signal;
  if (callerSignal?.aborted) {
    return refusal('cancelled', 'The training walkthrough read was cancelled.');
  }

  const owned = new AbortController();
  let authorityChanged = false;
  const cancelOwned = (): void => {
    if (!owned.signal.aborted) owned.abort();
  };
  const onAuthority = (): void => {
    authorityChanged = true;
    cancelOwned();
  };
  const onCallerAbort = (): void => cancelOwned();
  callerSignal?.addEventListener('abort', onCallerAbort, { once: true });
  globalThis.addEventListener?.(GITHUB_SIGNED_OUT_EVENT, onAuthority);
  globalThis.addEventListener?.(GITHUB_AUTHORITY_CHANGED_EVENT, onAuthority);

  const identityAtStart = githubIdentity(usableGithubToken(deps.token()));
  const fence = (): void => {
    if (callerSignal?.aborted) {
      fail('cancelled', 'The training walkthrough read was cancelled.');
    }
    if (authorityChanged) {
      fail(
        'authority-changed',
        'The GitHub credential changed during the training walkthrough read.',
      );
    }
    if (owned.signal.aborted) {
      fail('cancelled', 'The training walkthrough read was cancelled.');
    }
    if (githubIdentity(usableGithubToken(deps.token())) !== identityAtStart) {
      fail(
        'authority-changed',
        'The GitHub credential changed during the training walkthrough read.',
      );
    }
  };

  try {
    return await runTrainingRead({
      deps,
      project,
      walkthroughId,
      locale,
      signal: owned.signal,
      cancelOwned,
      fence,
    });
  } catch (error) {
    if (error instanceof TrainingSourceFailure) {
      return refusal(error.reason, error.message);
    }
    return refusal(
      'source-unavailable',
      'The training walkthrough source could not be read.',
    );
  } finally {
    callerSignal?.removeEventListener('abort', onCallerAbort);
    globalThis.removeEventListener?.(GITHUB_SIGNED_OUT_EVENT, onAuthority);
    globalThis.removeEventListener?.(
      GITHUB_AUTHORITY_CHANGED_EVENT,
      onAuthority,
    );
  }
}
