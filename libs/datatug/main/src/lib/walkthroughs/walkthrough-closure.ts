/**
 * Pure narrative admission and reference closure for the /2 training profile.
 *
 * This module composes the accepted a2 trusted source/owner port with the
 * smallest additive narrative lookup extension. It verifies supplied bytes
 * before parsing, closes every declaration, catalogue, package and owner
 * reference, accounts text budgets and returns one defensive immutable
 * snapshot. It never loads a package, runs SQL/Checks, grades, mutates Work,
 * navigates or renders.
 */
import {
  equalAssetReference,
  equalContentPin,
  equalPackageReference,
  verifyAssetReferenceBytes,
  type WalkthroughAdmittedTraining,
  type WalkthroughPackageInventory,
  type WalkthroughProjectAuthority,
  type WalkthroughProjectIdentity,
  type WalkthroughTrainingOwnerContext,
} from './walkthrough-source';
import {
  narrativeSidecarProjection,
  parseWalkthroughNarrativeSidecar,
  type WalkthroughNarrativeIssue,
  type WalkthroughNarrativeSidecar,
} from './walkthrough-narrative';
import {
  accountWalkthroughNarrativeText,
  parseWalkthroughMessageCatalogue,
  selectWalkthroughNarrativeLocale,
  walkthroughCatalogueKeys,
  type WalkthroughMessageCatalogue,
  type WalkthroughNarrativeLocaleChoice,
  type WalkthroughNarrativeTextItem,
  type WalkthroughCatalogueResult,
} from './walkthrough-catalogue';
import {
  walkthroughPackageReferenceProjection,
  type WalkthroughAssetReference,
  type WalkthroughContentPin,
  type WalkthroughPackageReference,
} from './walkthrough-contract';

/** Ties one trusted lookup to the exact admitted project/source/package. */
export interface WalkthroughOwnerBindingKey {
  readonly project: WalkthroughProjectIdentity;
  readonly contentPin: WalkthroughContentPin;
  readonly declarationSha256: string;
  readonly package: WalkthroughPackageReference;
}

/** One owner-admitted package asset with reviewed codec kind and actual bytes. */
export interface WalkthroughPackageAssetBinding {
  readonly assetId: string;
  readonly kind: string;
  readonly reference: WalkthroughAssetReference;
  readonly bytes: string;
}

/** Coherent owner snapshot of one admitted package. */
export interface WalkthroughNarrativeInventory {
  readonly binding: WalkthroughOwnerBindingKey;
  readonly assets: readonly WalkthroughPackageAssetBinding[];
  readonly cases: readonly string[];
  readonly incidents: readonly string[];
  readonly checks: readonly string[];
  readonly queries: readonly string[];
  readonly proposals: readonly string[];
  readonly presentationTargets: readonly string[];
}

export interface WalkthroughCheckBinding {
  readonly binding: WalkthroughOwnerBindingKey;
  readonly checkId: string;
  readonly definitionAssetId: string;
}

export interface WalkthroughProposalBinding {
  readonly binding: WalkthroughOwnerBindingKey;
  readonly proposalId: string;
  readonly kind: 'query' | 'check' | 'watch';
  readonly definitionId: string;
  readonly evidenceIds: readonly string[];
  readonly rationale: string;
}

export interface WalkthroughPresentationClosure {
  readonly kind: string;
  readonly id: string;
  readonly check?: WalkthroughCheckBinding;
  readonly proposal?: WalkthroughProposalBinding;
}

export interface WalkthroughPresentationTargetBinding {
  readonly binding: WalkthroughOwnerBindingKey;
  readonly targetId: string;
  readonly kind: 'case' | 'incident' | 'evidence' | 'check' | 'proposal';
  readonly refId: string;
  readonly closure?: WalkthroughPresentationClosure;
}

/** Narrative-specific extension of the accepted a2 owner port. */
export interface WalkthroughNarrativeOwnerContext
  extends WalkthroughTrainingOwnerContext {
  admitNarrativeInventory(
    ref: WalkthroughPackageReference,
  ): WalkthroughNarrativeInventory;
  admitCheck(
    ref: WalkthroughPackageReference,
    checkId: string,
  ): WalkthroughCheckBinding;
  admitProposal(
    ref: WalkthroughPackageReference,
    proposalId: string,
  ): WalkthroughProposalBinding;
  admitPresentationTarget(
    ref: WalkthroughPackageReference,
    targetId: string,
  ): WalkthroughPresentationTargetBinding;
}

export interface WalkthroughNarrativeAssetBytes {
  readonly reference: WalkthroughAssetReference;
  readonly bytes: Uint8Array;
}

export interface WalkthroughNarrativeAdmissionInput {
  readonly sidecar: WalkthroughNarrativeAssetBytes;
  readonly catalogues: readonly WalkthroughNarrativeAssetBytes[];
  /** Undefined when the visitor made no explicit choice. */
  readonly request?: string;
}

export interface WalkthroughNarrativeCatalogues {
  readonly locale: string;
  readonly values: Readonly<Record<string, string>>;
}

export interface WalkthroughResolvedMessage {
  readonly key: string;
  readonly text: string;
  readonly locale: string;
  readonly fromFallback: boolean;
}

export interface WalkthroughResolvedNarrativeEvent {
  readonly id: string;
  readonly chapterId: string;
  readonly type: string;
  readonly message?: WalkthroughResolvedMessage;
  readonly check?: WalkthroughCheckBinding;
  readonly proposal?: WalkthroughProposalBinding;
  readonly presentationTarget?: WalkthroughPresentationTargetBinding;
}

export interface WalkthroughAdmittedNarrative {
  readonly sidecar: WalkthroughNarrativeSidecar;
  readonly package: WalkthroughPackageReference;
  readonly locale: WalkthroughNarrativeLocaleChoice;
  readonly textBytes: string;
  readonly catalogues: readonly WalkthroughNarrativeCatalogues[];
  readonly events: readonly WalkthroughResolvedNarrativeEvent[];
}

export type WalkthroughNarrativeResolution =
  | {
      readonly admitted: true;
      readonly narrative: WalkthroughAdmittedNarrative;
      readonly issues: readonly [];
    }
  | {
      readonly admitted: false;
      readonly issues: readonly WalkthroughNarrativeIssue[];
    };

const PACKAGE_CODEC_KINDS: ReadonlyMap<string, 'text' | 'binary'> = new Map<
  string,
  'text' | 'binary'
>([
  ['evidence-text', 'text'],
  ['evidence-records', 'text'],
  ['evidence-log', 'text'],
  ['query-metadata', 'text'],
  ['query-body-sql', 'text'],
  ['check-definition', 'text'],
  ['challenge-manifest', 'text'],
  ['challenge-fixture', 'binary'],
  ['watch-recommendation', 'text'],
]);

const EVIDENCE_KINDS = new Set([
  'evidence-text',
  'evidence-records',
  'evidence-log',
]);

export function admitWalkthroughNarrative(
  bundle: WalkthroughAdmittedTraining | undefined,
  authority: WalkthroughProjectAuthority | undefined,
  owners: WalkthroughNarrativeOwnerContext | undefined,
  input: WalkthroughNarrativeAdmissionInput,
): WalkthroughNarrativeResolution {
  if (bundle === undefined) {
    return narrativeRefusal('missing_context', '', 'an admitted training bundle is required');
  }
  if (authority === undefined) {
    return narrativeRefusal('missing_context', '', 'a trusted project authority is required');
  }
  if (owners === undefined) {
    return narrativeRefusal('missing_context', '', 'a trusted narrative owner context is required');
  }
  const sidecarIssue = verifyAssetReferenceBytes(
    bundle.narrative,
    input.sidecar.bytes,
  );
  if (sidecarIssue !== undefined) {
    return { admitted: false, issues: [{ ...sidecarIssue }] };
  }
  const parsed = parseWalkthroughNarrativeSidecar(input.sidecar.bytes);
  if (!parsed.accepted || parsed.sidecar === undefined) {
    return { admitted: false, issues: parsed.issues };
  }
  const sidecar = parsed.sidecar;
  const issues: WalkthroughNarrativeIssue[] = [];
  if (sidecar.scenarioId !== bundle.trainingPackage.id) {
    issues.push({
      code: 'mismatch',
      path: '/scenarioId',
      message: 'scenarioId must equal the admitted package id',
    });
  }
  if (sidecar.revision !== bundle.trainingPackage.revision) {
    issues.push({
      code: 'mismatch',
      path: '/revision',
      message: 'revision must equal the admitted package revision',
    });
  }
  const declaredChapters = bundle.declaration.chapters.map((chapter) => chapter.id);
  if (!stringArraysEqual(sidecar.chapterRefs, declaredChapters)) {
    issues.push({
      code: 'mismatch',
      path: '/chapterRefs',
      message: 'chapterRefs must equal the declared chapter ids in order',
    });
  }

  let a2Inventory: WalkthroughPackageInventory;
  try {
    a2Inventory = owners.admitPackage(bundle.trainingPackage);
  } catch (error) {
    issues.push({
      code: 'not_admitted',
      path: '/trainingPackage',
      message: errorMessage(error),
    });
    return { admitted: false, issues };
  }
  if (!equalPackageReference(a2Inventory.ref, bundle.trainingPackage)) {
    issues.push({
      code: 'mismatch',
      path: '/trainingPackage',
      message: 'the admitted package does not equal the declaration package',
    });
    return { admitted: false, issues };
  }
  let rawInventory: WalkthroughNarrativeInventory;
  try {
    rawInventory = owners.admitNarrativeInventory(bundle.trainingPackage);
  } catch (error) {
    issues.push({
      code: 'not_admitted',
      path: '/trainingPackage',
      message: errorMessage(error),
    });
    return { admitted: false, issues };
  }
  const inventory = snapshotNarrativeInventory(rawInventory);
  issues.push(
    ...validateNarrativeInventory(inventory, a2Inventory, bundle, authority),
  );
  if (issues.length > 0) {
    return { admitted: false, issues };
  }

  for (const [index, asset] of sidecar.assets.entries()) {
    try {
      owners.admitAsset(assetReference(asset));
    } catch (error) {
      issues.push({
        code: 'not_admitted',
        path: `/assets/${index}`,
        message: errorMessage(error),
      });
    }
  }

  const catalogueResult = admitCatalogues(sidecar, input.catalogues, owners);
  issues.push(...catalogueResult.issues);
  if (issues.length > 0) {
    return { admitted: false, issues };
  }
  const catalogues = catalogueResult.catalogues;
  if (!catalogues.has(sidecar.locale)) {
    issues.push({
      code: 'invalid_reference',
      path: '/locale',
      message: 'the sidecar default locale has no pinned catalogue',
    });
  }
  if (!catalogues.has(sidecar.fallbackLocale)) {
    issues.push({
      code: 'invalid_reference',
      path: '/fallbackLocale',
      message: 'the fallback locale has no pinned catalogue',
    });
  }
  const selection = selectWalkthroughNarrativeLocale(
    input.request,
    sidecar.messageCatalogues.map((reference) => reference.locale),
    sidecar.locale,
    sidecar.fallbackLocale,
  );
  if (!selection.accepted) {
    issues.push(...selection.issues);
  }

  const admission = new NarrativeAdmission(
    bundle,
    authority,
    owners,
    sidecar,
    inventory,
    catalogues,
  );
  issues.push(...admission.checkSegmentBindings());
  const events = admission.resolveEvents(selection.choice);
  issues.push(...admission.issues);
  if (issues.length > 0) {
    return { admitted: false, issues };
  }

  const texts: WalkthroughNarrativeTextItem[] = [
    {
      path: bundle.narrative.path,
      sha256: bundle.narrative.sha256,
      pinnedBytes: bundle.narrative.bytes,
      actualBytes: input.sidecar.bytes.byteLength,
      perAssetLimit: true,
    },
  ];
  for (const catalogue of input.catalogues) {
    texts.push({
      path: catalogue.reference.path,
      sha256: catalogue.reference.sha256,
      pinnedBytes: catalogue.reference.bytes,
      actualBytes: catalogue.bytes.byteLength,
      perAssetLimit: true,
    });
  }
  for (const asset of inventory.assets) {
    if (!isPackageTextKind(asset.kind)) continue;
    texts.push({
      path: asset.reference.path,
      sha256: asset.reference.sha256,
      pinnedBytes: asset.reference.bytes,
      actualBytes: Number(asset.bytes),
      perAssetLimit: true,
    });
  }
  const accounting = accountWalkthroughNarrativeText(texts);
  issues.push(...accounting.issues);

  let again: WalkthroughNarrativeInventory | undefined;
  try {
    again = snapshotNarrativeInventory(
      owners.admitNarrativeInventory(bundle.trainingPackage),
    );
  } catch (error) {
    issues.push({
      code: 'not_admitted',
      path: '/trainingPackage',
      message: errorMessage(error),
    });
  }
  if (
    again !== undefined &&
    !equalNarrativeInventory(inventory, again, authority)
  ) {
    issues.push({
      code: 'mismatch',
      path: '',
      message: 'the narrative owner inventory changed during admission',
    });
  }
  if (issues.length > 0) {
    return { admitted: false, issues };
  }
  return {
    admitted: true,
    narrative: {
      sidecar,
      package: bundle.trainingPackage,
      locale: selection.choice,
      textBytes: accounting.bytes,
      catalogues: catalogueSnapshots(catalogues),
      events,
    },
    issues: [],
  };
}

function narrativeRefusal(
  code: string,
  path: string,
  message: string,
): WalkthroughNarrativeResolution {
  return { admitted: false, issues: [{ code, path, message }] };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function assetReference(asset: {
  readonly path: string;
  readonly sha256: string;
  readonly bytes: string;
}): WalkthroughAssetReference {
  return { path: asset.path, sha256: asset.sha256, bytes: asset.bytes };
}

function expectedBinding(
  bundle: WalkthroughAdmittedTraining,
): WalkthroughOwnerBindingKey {
  return {
    project: bundle.project,
    contentPin: bundle.contentPin,
    declarationSha256: bundle.declarationSha256,
    package: bundle.trainingPackage,
  };
}

function equalOwnerBindingKey(
  left: WalkthroughOwnerBindingKey,
  right: WalkthroughOwnerBindingKey,
  authority: WalkthroughProjectAuthority,
): boolean {
  if (
    !equalContentPin(left.contentPin, right.contentPin) ||
    left.declarationSha256 !== right.declarationSha256 ||
    !equalPackageReference(left.package, right.package)
  ) {
    return false;
  }
  if (left.project.ownerOpaque === undefined || right.project.ownerOpaque === undefined) {
    return false;
  }
  return authority.equalProject(left.project, right.project);
}

function equalCheckBinding(
  left: WalkthroughCheckBinding,
  right: WalkthroughCheckBinding,
  authority: WalkthroughProjectAuthority,
): boolean {
  return (
    equalOwnerBindingKey(left.binding, right.binding, authority) &&
    left.checkId === right.checkId &&
    left.definitionAssetId === right.definitionAssetId
  );
}

function equalProposalBinding(
  left: WalkthroughProposalBinding,
  right: WalkthroughProposalBinding,
  authority: WalkthroughProjectAuthority,
): boolean {
  return (
    equalOwnerBindingKey(left.binding, right.binding, authority) &&
    left.proposalId === right.proposalId &&
    left.kind === right.kind &&
    left.definitionId === right.definitionId &&
    stringArraysEqual(left.evidenceIds, right.evidenceIds) &&
    left.rationale === right.rationale
  );
}

function validateNarrativeInventory(
  inventory: WalkthroughNarrativeInventory,
  a2: WalkthroughPackageInventory,
  bundle: WalkthroughAdmittedTraining,
  authority: WalkthroughProjectAuthority,
): WalkthroughNarrativeIssue[] {
  const issues: WalkthroughNarrativeIssue[] = [];
  if (!equalOwnerBindingKey(inventory.binding, expectedBinding(bundle), authority)) {
    issues.push({
      code: 'mismatch',
      path: '',
      message: 'the narrative inventory is not bound to the current project, source and package',
    });
  }
  if (!sortedEqual(inventory.cases, a2.cases)) {
    issues.push({
      code: 'mismatch',
      path: '',
      message: 'the narrative inventory Case set disagrees with the admitted package',
    });
  }
  const assetIds = new Set<string>();
  const referenceCounts = new Map<string, number>();
  for (const reference of a2.assets) {
    const key = assetReferenceKey(reference);
    referenceCounts.set(key, (referenceCounts.get(key) ?? 0) + 1);
  }
  for (const asset of inventory.assets) {
    if (asset.assetId === '' || !/^[a-z0-9][a-z0-9-]{0,47}$/u.test(asset.assetId)) {
      issues.push({
        code: 'invalid_value',
        path: '',
        message: 'package asset id must match the walkthrough ID grammar',
      });
      continue;
    }
    if (assetIds.has(asset.assetId)) {
      issues.push({
        code: 'duplicate_id',
        path: '',
        message: `package asset id ${asset.assetId} is repeated`,
      });
      continue;
    }
    assetIds.add(asset.assetId);
    if (!PACKAGE_CODEC_KINDS.has(asset.kind)) {
      issues.push({
        code: 'invalid_value',
        path: '',
        message: `package asset ${asset.assetId} has an unknown codec kind`,
      });
    }
    if (
      !validAssetPath(asset.reference.path) ||
      !/^[0-9a-f]{64}$/u.test(asset.reference.sha256) ||
      !/^[1-9][0-9]*$/u.test(asset.reference.bytes)
    ) {
      issues.push({
        code: 'invalid_value',
        path: '',
        message: `package asset ${asset.assetId} has an invalid reference pin`,
      });
    }
    if (asset.bytes !== asset.reference.bytes) {
      issues.push({
        code: 'byte_count_mismatch',
        path: '',
        message: `package asset ${asset.assetId} actual bytes disagree with its pin`,
      });
    }
    const key = assetReferenceKey(asset.reference);
    referenceCounts.set(key, (referenceCounts.get(key) ?? 0) - 1);
  }
  for (const key of [...referenceCounts.keys()].sort()) {
    if (referenceCounts.get(key) !== 0) {
      issues.push({
        code: 'mismatch',
        path: '',
        message: `package asset inventory does not cover reference ${key}`,
      });
    }
  }
  const inventories: readonly [string, readonly string[]][] = [
    ['cases', inventory.cases],
    ['incidents', inventory.incidents],
    ['checks', inventory.checks],
    ['queries', inventory.queries],
    ['proposals', inventory.proposals],
    ['presentationTargets', inventory.presentationTargets],
  ];
  for (const [name, values] of inventories) {
    if (!uniqueStrings(values)) {
      issues.push({
        code: 'duplicate_id',
        path: '',
        message: `the package ${name} inventory repeats an id`,
      });
    }
  }
  return issues;
}

function isPackageTextKind(kind: string): boolean {
  return PACKAGE_CODEC_KINDS.get(kind) === 'text';
}

function isEvidenceKind(kind: string): boolean {
  return EVIDENCE_KINDS.has(kind);
}

class NarrativeAdmission {
  readonly issues: WalkthroughNarrativeIssue[] = [];
  private readonly checks = new Map<string, WalkthroughCheckBinding>();
  private readonly proposals = new Map<string, WalkthroughProposalBinding>();
  private readonly targets = new Map<string, WalkthroughPresentationTargetBinding>();

  constructor(
    private readonly bundle: WalkthroughAdmittedTraining,
    private readonly authority: WalkthroughProjectAuthority,
    private readonly owners: WalkthroughNarrativeOwnerContext,
    private readonly sidecar: WalkthroughNarrativeSidecar,
    private readonly inventory: WalkthroughNarrativeInventory,
    private readonly catalogues: ReadonlyMap<string, WalkthroughMessageCatalogue>,
  ) {}

  checkSegmentBindings(): WalkthroughNarrativeIssue[] {
    const issues: WalkthroughNarrativeIssue[] = [];
    const expected = new Map<string, { chapterId: string; stepId: string }>();
    for (const chapter of this.bundle.declaration.chapters) {
      for (const step of chapter.steps) {
        if (step.kind !== 'scripted-dialogue') continue;
        expected.set(step.segmentId ?? '', { chapterId: chapter.id, stepId: step.id });
      }
    }
    const seen = new Set<string>();
    for (const [index, segment] of this.sidecar.segments.entries()) {
      const path = `/segments/${index}`;
      const want = expected.get(segment.id);
      if (want === undefined) {
        issues.push({
          code: 'invalid_reference',
          path: `${path}/id`,
          message: 'segment does not bind a declared scripted-dialogue step',
        });
        continue;
      }
      seen.add(segment.id);
      if (
        segment.chapterId !== want.chapterId ||
        segment.stepId !== want.stepId
      ) {
        issues.push({
          code: 'mismatch',
          path,
          message: 'segment chapter/step does not equal its declared dialogue step',
        });
      }
    }
    for (const segmentId of expected.keys()) {
      if (!seen.has(segmentId)) {
        issues.push({
          code: 'invalid_reference',
          path: '/segments',
          message: `declared dialogue segment ${segmentId} has no sidecar segment`,
        });
      }
    }
    issues.sort((left, right) =>
      left.path === right.path
        ? left.message.localeCompare(right.message)
        : left.path.localeCompare(right.path),
    );
    return issues;
  }

  resolveEvents(
    choice: WalkthroughNarrativeLocaleChoice,
  ): WalkthroughResolvedNarrativeEvent[] {
    const resolved: WalkthroughResolvedNarrativeEvent[] = [];
    const actors = new Set(this.sidecar.actors.map((actor) => actor.id));
    const assets = new Set(this.sidecar.assets.map((asset) => asset.id));
    const selected = this.catalogues.get(choice.selectedLocale);
    const fallback = this.catalogues.get(choice.fallbackLocale);
    for (const [index, event] of this.sidecar.events.entries()) {
      const path = `/events/${index}`;
      const payloadPath = `${path}/payload`;
      const entry: {
        -readonly [K in keyof WalkthroughResolvedNarrativeEvent]: WalkthroughResolvedNarrativeEvent[K];
      } = {
        id: event.id,
        chapterId: event.chapterId,
        type: event.type,
      };
      if (event.chatMessage !== undefined) {
        const payload = event.chatMessage;
        if (!actors.has(payload.actorId)) {
          this.issue('invalid_reference', `${payloadPath}/actorId`, 'actor does not resolve');
        }
        for (const [attachmentIndex, attachmentId] of payload.attachmentIds.entries()) {
          if (!assets.has(attachmentId)) {
            this.issue(
              'invalid_reference',
              `${payloadPath}/attachmentIds/${attachmentIndex}`,
              'attachment asset does not resolve',
            );
          }
        }
        if (fallback !== undefined && fallback.values[payload.messageKey] === undefined) {
          this.issue(
            'invalid_reference',
            `${payloadPath}/messageKey`,
            'messageKey has no fallback catalogue message',
          );
        }
        if (selected !== undefined && fallback !== undefined) {
          const selectedText = selected.values[payload.messageKey];
          if (selectedText !== undefined) {
            entry.message = {
              key: payload.messageKey,
              text: selectedText,
              locale: choice.selectedLocale,
              fromFallback: false,
            };
          } else {
            const fallbackText = fallback.values[payload.messageKey];
            if (fallbackText !== undefined) {
              entry.message = {
                key: payload.messageKey,
                text: fallbackText,
                locale: choice.fallbackLocale,
                fromFallback: true,
              };
            }
          }
        }
      } else if (event.detective !== undefined) {
        if (!this.inventory.cases.includes(event.detective.manifestCaseId)) {
          this.issue(
            'not_admitted',
            `${payloadPath}/manifestCaseId`,
            'package Case does not resolve',
          );
        }
      } else if (event.evidenceReveal !== undefined) {
        if (!assets.has(event.evidenceReveal.assetId)) {
          this.issue(
            'invalid_reference',
            `${payloadPath}/assetId`,
            'declared sidecar asset does not resolve',
          );
        }
      } else if (event.challengePrompt !== undefined) {
        this.requireChallengeStep(event.challengePrompt.stepId, '', `${payloadPath}/stepId`);
      } else if (event.challengeAwaitValidation !== undefined) {
        this.requireChallengeStep(
          event.challengeAwaitValidation.stepId,
          event.challengeAwaitValidation.checkpointId,
          payloadPath,
        );
      } else if (event.checkRun !== undefined) {
        const binding = this.checkBinding(event.checkRun.checkId, `${payloadPath}/checkId`);
        if (binding !== undefined) entry.check = snapshotCheckBinding(binding);
      } else if (event.postmortemRecommend !== undefined) {
        const binding = this.proposalBinding(
          event.postmortemRecommend.proposalId,
          `${payloadPath}/proposalId`,
        );
        if (binding !== undefined) entry.proposal = snapshotProposalBinding(binding);
      } else if (event.cameraFocus !== undefined) {
        const binding = this.targetBinding(
          event.cameraFocus.targetId,
          `${payloadPath}/targetId`,
        );
        if (binding !== undefined) {
          entry.presentationTarget = snapshotPresentationTargetBinding(binding);
        }
      } else if (event.branch !== undefined) {
        this.requireChallengeStep(event.branch.stepId, event.branch.checkpointId, payloadPath);
      }
      if (
        event.presentation !== undefined &&
        event.presentation.cameraTargetId !== ''
      ) {
        this.targetBinding(event.presentation.cameraTargetId, `${path}/presentation/cameraTargetId`);
      }
      resolved.push(entry);
    }
    return resolved;
  }

  private issue(code: string, path: string, message: string): void {
    this.issues.push({ code, path, message });
  }

  private requireChallengeStep(stepId: string, checkpointId: string, path: string): void {
    for (const step of this.bundle.challengeSteps) {
      if (step.stepId !== stepId) continue;
      if (checkpointId !== '' && step.checkpointId !== checkpointId) {
        this.issue(
          'mismatch',
          path,
          "checkpointId must equal the step's single whole-challenge mapping",
        );
      }
      return;
    }
    this.issue('invalid_reference', path, 'challenge step does not resolve');
  }

  private checkBinding(checkId: string, path: string): WalkthroughCheckBinding | undefined {
    const binding = this.resolveCheck(checkId, path);
    return binding;
  }

  private resolveCheck(checkId: string, path: string): WalkthroughCheckBinding | undefined {
    const cached = this.checks.get(checkId);
    if (cached !== undefined) return cached;
    let raw: WalkthroughCheckBinding;
    try {
      raw = this.owners.admitCheck(this.bundle.trainingPackage, checkId);
    } catch (error) {
      this.issue('not_admitted', path, errorMessage(error));
      return undefined;
    }
    const binding = snapshotCheckBinding(raw);
    const issues = this.validateCheckBinding(binding, checkId, path);
    if (issues.length > 0) {
      this.issues.push(...issues);
      return undefined;
    }
    this.checks.set(checkId, binding);
    return binding;
  }

  private validateCheckBinding(
    binding: WalkthroughCheckBinding,
    checkId: string,
    path: string,
  ): WalkthroughNarrativeIssue[] {
    const issues: WalkthroughNarrativeIssue[] = [];
    if (!equalOwnerBindingKey(binding.binding, expectedBinding(this.bundle), this.authority)) {
      issues.push({
        code: 'mismatch',
        path,
        message: 'the Check binding is not tied to the current project, source and package',
      });
    }
    if (binding.checkId !== checkId) {
      issues.push({
        code: 'mismatch',
        path,
        message: 'the admitted Check id does not equal the requested id',
      });
    }
    if (!this.inventory.checks.includes(binding.checkId)) {
      issues.push({
        code: 'not_admitted',
        path,
        message: 'the Check is not in the admitted package inventory',
      });
    }
    const asset = this.packageAsset(binding.definitionAssetId);
    if (asset === undefined || asset.kind !== 'check-definition') {
      issues.push({
        code: 'not_admitted',
        path,
        message: 'the Check definition asset does not resolve as a check-definition',
      });
    }
    return issues;
  }

  private proposalBinding(
    proposalId: string,
    path: string,
  ): WalkthroughProposalBinding | undefined {
    const binding = this.resolveProposal(proposalId, path);
    return binding;
  }

  private resolveProposal(
    proposalId: string,
    path: string,
  ): WalkthroughProposalBinding | undefined {
    const cached = this.proposals.get(proposalId);
    if (cached !== undefined) return cached;
    let raw: WalkthroughProposalBinding;
    try {
      raw = this.owners.admitProposal(this.bundle.trainingPackage, proposalId);
    } catch (error) {
      this.issue('not_admitted', path, errorMessage(error));
      return undefined;
    }
    const binding = snapshotProposalBinding(raw);
    const issues = this.validateProposalBinding(binding, proposalId, path);
    if (issues.length > 0) {
      this.issues.push(...issues);
      return undefined;
    }
    this.proposals.set(proposalId, binding);
    return binding;
  }

  private validateProposalBinding(
    binding: WalkthroughProposalBinding,
    proposalId: string,
    path: string,
  ): WalkthroughNarrativeIssue[] {
    const issues: WalkthroughNarrativeIssue[] = [];
    if (!equalOwnerBindingKey(binding.binding, expectedBinding(this.bundle), this.authority)) {
      issues.push({
        code: 'mismatch',
        path,
        message: 'the proposal binding is not tied to the current project, source and package',
      });
    }
    if (binding.proposalId !== proposalId) {
      issues.push({
        code: 'mismatch',
        path,
        message: 'the admitted proposal id does not equal the requested id',
      });
    }
    if (!this.inventory.proposals.includes(binding.proposalId)) {
      issues.push({
        code: 'not_admitted',
        path,
        message: 'the proposal is not in the admitted package inventory',
      });
    }
    switch (binding.kind) {
      case 'query':
        if (!this.inventory.queries.includes(binding.definitionId)) {
          issues.push({
            code: 'invalid_reference',
            path,
            message: 'the proposal query definition does not resolve',
          });
        }
        break;
      case 'check':
        if (!this.inventory.checks.includes(binding.definitionId)) {
          issues.push({
            code: 'invalid_reference',
            path,
            message: 'the proposal Check definition does not resolve',
          });
        } else {
          const before = this.issues.length;
          if (this.resolveCheck(binding.definitionId, path) === undefined) {
            issues.push(...this.issues.splice(before));
          }
        }
        break;
      case 'watch': {
        const asset = this.packageAsset(binding.definitionId);
        if (asset === undefined || asset.kind !== 'watch-recommendation') {
          issues.push({
            code: 'invalid_reference',
            path,
            message: 'the watch recommendation asset does not resolve',
          });
        }
        break;
      }
      default:
        issues.push({
          code: 'invalid_value',
          path,
          message: 'the proposal kind must be query, check or watch',
        });
    }
    if (!uniqueStrings(binding.evidenceIds)) {
      issues.push({
        code: 'duplicate_id',
        path,
        message: 'the proposal evidence ids repeat',
      });
    }
    for (const evidenceId of binding.evidenceIds) {
      const asset = this.packageAsset(evidenceId);
      if (asset === undefined || !isEvidenceKind(asset.kind)) {
        issues.push({
          code: 'invalid_reference',
          path,
          message: 'the proposal evidence asset does not resolve',
        });
      }
    }
    if (Array.from(binding.rationale).length > 400) {
      issues.push({
        code: 'too_long',
        path,
        message: 'the proposal rationale is too long',
      });
    }
    return issues;
  }

  private targetBinding(
    targetId: string,
    path: string,
  ): WalkthroughPresentationTargetBinding | undefined {
    const binding = this.resolveTarget(targetId, path);
    return binding;
  }

  private resolveTarget(
    targetId: string,
    path: string,
  ): WalkthroughPresentationTargetBinding | undefined {
    const cached = this.targets.get(targetId);
    if (cached !== undefined) return cached;
    let raw: WalkthroughPresentationTargetBinding;
    try {
      raw = this.owners.admitPresentationTarget(
        this.bundle.trainingPackage,
        targetId,
      );
    } catch (error) {
      this.issue('not_admitted', path, errorMessage(error));
      return undefined;
    }
    const binding = snapshotPresentationTargetBinding(raw);
    const validated = this.validateTargetBinding(binding, targetId, path);
    if (validated.issues.length > 0) {
      this.issues.push(...validated.issues);
      return undefined;
    }
    this.targets.set(targetId, validated.binding);
    return validated.binding;
  }

  private validateTargetBinding(
    binding: WalkthroughPresentationTargetBinding,
    targetId: string,
    path: string,
  ): {
    readonly binding: WalkthroughPresentationTargetBinding;
    readonly issues: WalkthroughNarrativeIssue[];
  } {
    const issues: WalkthroughNarrativeIssue[] = [];
    if (!equalOwnerBindingKey(binding.binding, expectedBinding(this.bundle), this.authority)) {
      issues.push({
        code: 'mismatch',
        path,
        message: 'the presentation target is not tied to the current project, source and package',
      });
    }
    if (binding.targetId !== targetId) {
      issues.push({
        code: 'mismatch',
        path,
        message: 'the admitted presentation target id does not equal the requested id',
      });
    }
    if (!this.inventory.presentationTargets.includes(binding.targetId)) {
      issues.push({
        code: 'not_admitted',
        path,
        message: 'the presentation target is not in the admitted package inventory',
      });
    }
    const closure = binding.closure;
    if (
      closure === undefined ||
      closure.kind !== binding.kind ||
      closure.id !== binding.refId
    ) {
      issues.push({
        code: 'mismatch',
        path,
        message: 'the presentation target has no matching typed closure',
      });
      return { binding, issues };
    }
    let validatedClosure: WalkthroughPresentationClosure = {
      kind: closure.kind,
      id: closure.id,
    };
    switch (binding.kind) {
      case 'case':
        if (closure.check !== undefined || closure.proposal !== undefined) {
          issues.push({
            code: 'mismatch',
            path,
            message: 'the presentation Case closure carries an unrelated typed binding',
          });
        }
        if (!this.inventory.cases.includes(binding.refId)) {
          issues.push({
            code: 'invalid_reference',
            path,
            message: 'the presentation Case does not resolve',
          });
        }
        break;
      case 'incident':
        if (closure.check !== undefined || closure.proposal !== undefined) {
          issues.push({
            code: 'mismatch',
            path,
            message: 'the presentation incident closure carries an unrelated typed binding',
          });
        }
        if (!this.inventory.incidents.includes(binding.refId)) {
          issues.push({
            code: 'invalid_reference',
            path,
            message: 'the presentation incident does not resolve',
          });
        }
        break;
      case 'evidence': {
        if (closure.check !== undefined || closure.proposal !== undefined) {
          issues.push({
            code: 'mismatch',
            path,
            message: 'the presentation evidence closure carries an unrelated typed binding',
          });
        }
        const asset = this.packageAsset(binding.refId);
        if (asset === undefined || !isEvidenceKind(asset.kind)) {
          issues.push({
            code: 'invalid_reference',
            path,
            message: 'the presentation evidence does not resolve',
          });
        }
        break;
      }
      case 'check': {
        if (!this.inventory.checks.includes(binding.refId)) {
          issues.push({
            code: 'invalid_reference',
            path,
            message: 'the presentation Check does not resolve',
          });
          break;
        }
        const before = this.issues.length;
        const resolved = this.resolveCheck(binding.refId, path);
        if (resolved === undefined) {
          issues.push(...this.issues.splice(before));
          break;
        }
        if (closure.check === undefined) {
          issues.push({
            code: 'mismatch',
            path,
            message: 'the presentation Check closure is absent',
          });
          break;
        }
        if (closure.proposal !== undefined) {
          issues.push({
            code: 'mismatch',
            path,
            message: 'the presentation Check closure carries a proposal binding',
          });
          break;
        }
        if (!equalCheckBinding(closure.check, resolved, this.authority)) {
          issues.push({
            code: 'mismatch',
            path,
            message: 'the presentation Check closure does not match the resolved binding',
          });
          break;
        }
        validatedClosure = {
          kind: closure.kind,
          id: closure.id,
          check: snapshotCheckBinding(resolved),
        };
        break;
      }
      case 'proposal': {
        if (!this.inventory.proposals.includes(binding.refId)) {
          issues.push({
            code: 'invalid_reference',
            path,
            message: 'the presentation proposal does not resolve',
          });
          break;
        }
        const before = this.issues.length;
        const resolved = this.resolveProposal(binding.refId, path);
        if (resolved === undefined) {
          issues.push(...this.issues.splice(before));
          break;
        }
        if (closure.proposal === undefined) {
          issues.push({
            code: 'mismatch',
            path,
            message: 'the presentation proposal closure is absent',
          });
          break;
        }
        if (closure.check !== undefined) {
          issues.push({
            code: 'mismatch',
            path,
            message: 'the presentation proposal closure carries a Check binding',
          });
          break;
        }
        if (!equalProposalBinding(closure.proposal, resolved, this.authority)) {
          issues.push({
            code: 'mismatch',
            path,
            message: 'the presentation proposal closure does not match the resolved binding',
          });
          break;
        }
        validatedClosure = {
          kind: closure.kind,
          id: closure.id,
          proposal: snapshotProposalBinding(resolved),
        };
        break;
      }
      default:
        issues.push({
          code: 'invalid_value',
          path,
          message: 'the presentation target kind must be case, incident, evidence, check or proposal',
        });
    }
    return { binding: { ...binding, closure: validatedClosure }, issues };
  }

  private packageAsset(assetId: string): WalkthroughPackageAssetBinding | undefined {
    return this.inventory.assets.find((asset) => asset.assetId === assetId);
  }
}

function admitCatalogues(
  sidecar: WalkthroughNarrativeSidecar,
  supplied: readonly WalkthroughNarrativeAssetBytes[],
  owners: WalkthroughNarrativeOwnerContext,
): {
  readonly catalogues: ReadonlyMap<string, WalkthroughMessageCatalogue>;
  readonly issues: readonly WalkthroughNarrativeIssue[];
} {
  const issues: WalkthroughNarrativeIssue[] = [];
  const catalogues = new Map<string, WalkthroughMessageCatalogue>();
  const matched = sidecar.messageCatalogues.map(() => false);
  for (const [supplyIndex, item] of supplied.entries()) {
    let referenceIndex = -1;
    for (const [index, reference] of sidecar.messageCatalogues.entries()) {
      if (matched[index] === true) continue;
      if (equalAssetReference(assetReference(reference), item.reference)) {
        referenceIndex = index;
        break;
      }
    }
    if (referenceIndex < 0) {
      issues.push({
        code: 'mismatch',
        path: `/catalogues/${supplyIndex}`,
        message: 'supplied catalogue bytes do not match a pinned catalogue reference',
      });
      continue;
    }
    matched[referenceIndex] = true;
    const reference = sidecar.messageCatalogues[referenceIndex] as {
      readonly locale: string;
      readonly path: string;
      readonly sha256: string;
      readonly bytes: string;
    };
    const verifyIssue = verifyAssetReferenceBytes(
      assetReference(reference),
      item.bytes,
    );
    if (verifyIssue !== undefined) {
      issues.push({ ...verifyIssue, path: `/catalogues/${supplyIndex}` });
      continue;
    }
    try {
      owners.admitAsset(assetReference(reference));
    } catch (error) {
      issues.push({
        code: 'not_admitted',
        path: `/catalogues/${supplyIndex}`,
        message: errorMessage(error),
      });
      continue;
    }
    const parsed: WalkthroughCatalogueResult = parseWalkthroughMessageCatalogue(
      item.bytes,
    );
    if (!parsed.accepted || parsed.catalogue === undefined) {
      issues.push(...parsed.issues);
      continue;
    }
    if (parsed.catalogue.locale !== reference.locale) {
      issues.push({
        code: 'mismatch',
        path: `/catalogues/${supplyIndex}`,
        message: 'the catalogue document locale does not equal its pinned reference',
      });
      continue;
    }
    catalogues.set(parsed.catalogue.locale, parsed.catalogue);
  }
  for (const [index, wasMatched] of matched.entries()) {
    if (!wasMatched) {
      issues.push({
        code: 'missing_context',
        path: `/catalogues/${index}`,
        message: 'pinned catalogue bytes were not supplied',
      });
    }
  }
  return { catalogues, issues };
}

function catalogueSnapshots(
  catalogues: ReadonlyMap<string, WalkthroughMessageCatalogue>,
): readonly WalkthroughNarrativeCatalogues[] {
  return [...catalogues.keys()].sort().map((locale) => {
    const catalogue = catalogues.get(locale) as WalkthroughMessageCatalogue;
    const values: Record<string, string> = {};
    for (const key of walkthroughCatalogueKeys(catalogue)) {
      values[key] = catalogue.values[key] as string;
    }
    return { locale, values };
  });
}

function snapshotNarrativeInventory(
  source: WalkthroughNarrativeInventory,
): WalkthroughNarrativeInventory {
  return {
    binding: snapshotOwnerBindingKey(source.binding),
    assets: source.assets.map((asset) => ({
      assetId: asset.assetId,
      kind: asset.kind,
      reference: { ...asset.reference },
      bytes: asset.bytes,
    })),
    cases: [...source.cases],
    incidents: [...source.incidents],
    checks: [...source.checks],
    queries: [...source.queries],
    proposals: [...source.proposals],
    presentationTargets: [...source.presentationTargets],
  };
}

function equalNarrativeInventory(
  left: WalkthroughNarrativeInventory,
  right: WalkthroughNarrativeInventory,
  authority: WalkthroughProjectAuthority,
): boolean {
  if (
    !stringArraysEqual(left.cases, right.cases) ||
    !stringArraysEqual(left.incidents, right.incidents) ||
    !stringArraysEqual(left.checks, right.checks) ||
    !stringArraysEqual(left.queries, right.queries) ||
    !stringArraysEqual(left.proposals, right.proposals) ||
    !stringArraysEqual(left.presentationTargets, right.presentationTargets) ||
    !equalOwnerBindingKey(left.binding, right.binding, authority) ||
    left.assets.length !== right.assets.length
  ) {
    return false;
  }
  for (const [index, asset] of left.assets.entries()) {
    const other = right.assets[index];
    if (
      other === undefined ||
      asset.assetId !== other.assetId ||
      asset.kind !== other.kind ||
      asset.bytes !== other.bytes ||
      !equalAssetReference(asset.reference, other.reference)
    ) {
      return false;
    }
  }
  return true;
}

function snapshotOwnerBindingKey(
  source: WalkthroughOwnerBindingKey,
): WalkthroughOwnerBindingKey {
  return {
    project: { ownerOpaque: source.project.ownerOpaque },
    contentPin: { ...source.contentPin },
    declarationSha256: source.declarationSha256,
    package: { ...source.package },
  };
}

function snapshotCheckBinding(
  source: WalkthroughCheckBinding,
): WalkthroughCheckBinding {
  return {
    binding: snapshotOwnerBindingKey(source.binding),
    checkId: source.checkId,
    definitionAssetId: source.definitionAssetId,
  };
}

function snapshotProposalBinding(
  source: WalkthroughProposalBinding,
): WalkthroughProposalBinding {
  return {
    binding: snapshotOwnerBindingKey(source.binding),
    proposalId: source.proposalId,
    kind: source.kind,
    definitionId: source.definitionId,
    evidenceIds: [...source.evidenceIds],
    rationale: source.rationale,
  };
}

function snapshotPresentationTargetBinding(
  source: WalkthroughPresentationTargetBinding,
): WalkthroughPresentationTargetBinding {
  return {
    binding: snapshotOwnerBindingKey(source.binding),
    targetId: source.targetId,
    kind: source.kind,
    refId: source.refId,
    closure:
      source.closure === undefined
        ? undefined
        : {
            kind: source.closure.kind,
            id: source.closure.id,
            check:
              source.closure.check === undefined
                ? undefined
                : snapshotCheckBinding(source.closure.check),
            proposal:
              source.closure.proposal === undefined
                ? undefined
                : snapshotProposalBinding(source.closure.proposal),
          },
  };
}

function assetReferenceKey(reference: WalkthroughAssetReference): string {
  return `${reference.path}\u0000${reference.sha256}\u0000${reference.bytes}`;
}

function uniqueStrings(values: readonly string[]): boolean {
  return new Set(values).size === values.length;
}

function sortedEqual(
  left: readonly string[],
  right: readonly string[],
): boolean {
  return stringArraysEqual([...left].sort(), [...right].sort());
}

function stringArraysEqual(
  left: readonly string[],
  right: readonly string[],
): boolean {
  if (left.length !== right.length) return false;
  return left.every((value, index) => value === right[index]);
}

function validAssetPath(path: string): boolean {
  if (
    path === '' ||
    path.startsWith('/') ||
    /[\\?#]/u.test(path) ||
    /^[a-zA-Z][a-zA-Z0-9+.-]*:/u.test(path)
  ) {
    return false;
  }
  for (const char of path) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) return false;
  }
  return path
    .split('/')
    .every((segment) => segment !== '' && segment !== '.' && segment !== '..' && segment === segment.trim());
}

export function walkthroughAdmittedNarrativeProjection(
  narrative: WalkthroughAdmittedNarrative,
): Record<string, unknown> {
  const messages: unknown[] = [];
  const checks: unknown[] = [];
  const proposals: unknown[] = [];
  const targets: unknown[] = [];
  const seenChecks = new Set<string>();
  const seenProposals = new Set<string>();
  const seenTargets = new Set<string>();
  for (const event of narrative.events) {
    if (event.message !== undefined) {
      messages.push({
        eventId: event.id,
        key: event.message.key,
        text: event.message.text,
        locale: event.message.locale,
        fromFallback: event.message.fromFallback,
      });
    }
    if (event.check !== undefined && !seenChecks.has(event.check.checkId)) {
      seenChecks.add(event.check.checkId);
      checks.push({
        checkId: event.check.checkId,
        definitionAssetId: event.check.definitionAssetId,
      });
    }
    if (event.proposal !== undefined && !seenProposals.has(event.proposal.proposalId)) {
      seenProposals.add(event.proposal.proposalId);
      proposals.push(projectProposalBinding(event.proposal));
    }
    if (
      event.presentationTarget !== undefined &&
      !seenTargets.has(event.presentationTarget.targetId)
    ) {
      seenTargets.add(event.presentationTarget.targetId);
      targets.push({
        targetId: event.presentationTarget.targetId,
        kind: event.presentationTarget.kind,
        refId: event.presentationTarget.refId,
      });
    }
  }
  return {
    scenarioId: narrative.sidecar.scenarioId,
    revision: narrative.sidecar.revision,
    package: walkthroughPackageReferenceProjection(narrative.package),
    locale: { ...narrative.locale },
    textBytes: narrative.textBytes,
    catalogueLocales: narrative.catalogues.map((catalogue) => catalogue.locale),
    messages,
    checks,
    proposals,
    presentationTargets: targets,
  };
}

function projectProposalBinding(
  binding: WalkthroughProposalBinding,
): Record<string, unknown> {
  return {
    proposalId: binding.proposalId,
    kind: binding.kind,
    definitionId: binding.definitionId,
    evidenceIds: [...binding.evidenceIds],
    rationale: binding.rationale,
  };
}

export { narrativeSidecarProjection };
