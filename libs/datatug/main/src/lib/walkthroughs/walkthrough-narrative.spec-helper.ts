/**
 * Test-only typed inventories and fixture construction for the narrative
 * contracts. These are declared test doubles: they prove pure closure against
 * supplied inputs, never package loading, authorization or native execution.
 */
import {
  WALKTHROUGH_SCHEMA_V2,
  type WalkthroughAssetReference,
  type WalkthroughPackageReference,
  type WalkthroughTrainingDeclaration,
} from './walkthrough-contract';
import { parseWalkthroughTrainingDeclaration } from './walkthrough-declaration';
import { sha256Hex } from './walkthrough-digest';
import {
  resolveWalkthroughTraining,
  type WalkthroughAdmittedTraining,
  type WalkthroughChallengeBinding,
  type WalkthroughPackageInventory,
  type WalkthroughProjectAuthority,
  type WalkthroughProjectBinding,
  type WalkthroughProjectIdentity,
  type WalkthroughSourceContext,
  type WalkthroughTrainingOwnerContext,
} from './walkthrough-source';
import {
  type WalkthroughCheckBinding,
  type WalkthroughNarrativeInventory,
  type WalkthroughNarrativeOwnerContext,
  type WalkthroughOwnerBindingKey,
  type WalkthroughPresentationTargetBinding,
  type WalkthroughProposalBinding,
  type WalkthroughPackageAssetBinding,
} from './walkthrough-closure';
import { parseWalkthroughNarrativeSidecar } from './walkthrough-narrative';
import type { WalkthroughNarrativeAssetBytes } from './walkthrough-closure';

export const FIXTURE_COMMIT = '0123456789abcdef0123456789abcdef01234567';

export const fakeAuthority: WalkthroughProjectAuthority = {
  bindProject(): WalkthroughProjectBinding {
    return {
      identity: { ownerOpaque: 'project-one' },
      canonicalUrl: 'https://example.test/project',
      public: true,
      commit: FIXTURE_COMMIT,
      digestAddressed: false,
    };
  },
  admitProject(): WalkthroughProjectIdentity {
    return { ownerOpaque: 'project-one' };
  },
  equalProject(left, right): boolean {
    return left.ownerOpaque === right.ownerOpaque;
  },
};

export function packageReferenceFixture(): WalkthroughPackageReference {
  return {
    id: 'training-demo',
    revision: '1',
    path: 'training/package.json',
    sha256: 'a'.repeat(64),
    bytes: '100',
  };
}

export function catalogueBytesFixture(messages?: string): Uint8Array {
  const body =
    messages ?? '"retry.explanation":"Repeated requests need an idempotency key."';
  return new TextEncoder().encode(
    `{"schemaVersion":1,"locale":"en","messages":{${body}}}`,
  );
}

export interface CatalogueFixture {
  readonly locale: string;
  readonly path: string;
  readonly data: Uint8Array;
}

export const DEFAULT_NARRATIVE_EVENTS = `{"id":"await-result","chapterId":"retries","type":"challenge.await_validation","payload":{"stepId":"solve","checkpointId":"result"}},
{"id":"explain","chapterId":"retries","type":"chat.message","payload":{"actorId":"guide","messageKey":"retry.explanation","attachmentIds":["photo"]},"presentation":{"delayBeforeMs":10,"pauseAfterMs":20,"typingSpeed":"fast","typingIndicator":true,"transition":"fade"}}`;

export const DEFAULT_NARRATIVE_EVENT_IDS = '["await-result","explain"]';

export const DEFAULT_NARRATIVE_SEGMENTS =
  '{"id":"discussion","chapterId":"retries","stepId":"discussion","eventIds":["await-result","explain"],"prerequisiteContextEventIds":[]}';

export function sidecarBytesWith(
  catalogues: readonly CatalogueFixture[],
  events: string,
  segments: string,
): Uint8Array {
  const references = catalogues
    .map(
      (catalogue) =>
        `{"locale":${JSON.stringify(catalogue.locale)},"path":${JSON.stringify(
          catalogue.path,
        )},"sha256":"${sha256Hex(catalogue.data)}","bytes":${
          catalogue.data.byteLength
        }}`,
    )
    .join(',');
  return new TextEncoder().encode(`{
  "schemaVersion": 1,
  "scenarioId": "training-demo",
  "revision": 1,
  "locale": "en",
  "fallbackLocale": "en",
  "messageCatalogues": [${references}],
  "chapterRefs": ["retries"],
  "actors": [{"id":"guide","name":"Guide"}],
  "assets": [{"id":"photo","mediaType":"image/png","path":"training/photo.png","sha256":"${'b'.repeat(64)}","bytes":5}],
  "segments": [${segments}],
  "events": [${events}]
}`);
}

export function declarationBytesFixture(narrative: Uint8Array): Uint8Array {
  const packageRef = packageReferenceFixture();
  return new TextEncoder().encode(`{
  "schema": "${WALKTHROUGH_SCHEMA_V2}",
  "id": "training-demo",
  "version": 1,
  "title": "Retry investigation",
  "trainingPackage": {"id":"${packageRef.id}","revision":${packageRef.revision},"path":"${packageRef.path}","sha256":"${packageRef.sha256}","bytes":${packageRef.bytes}},
  "narrative": {"path":"walkthroughs/training-demo/narrative.json","sha256":"${sha256Hex(
    narrative,
  )}","bytes":${narrative.byteLength}},
  "chapters": [{
    "id": "retries",
    "title": "Inspect retries",
    "why": "Find repeated requests.",
    "steps": [
      {"id":"solve","kind":"challenge","title":"Inspect requests","why":"Validate the retry query.","target":{"kind":"challenge","challengeId":"retry-query","revision":1},"done":{"kind":"challenge-passed","checkpoints":[{"id":"result","completion":"whole-challenge"}]}},
      {"id":"discussion","kind":"scripted-dialogue","segmentId":"discussion","title":"Discuss","why":"Explain the result.","modes":["guided"],"target":{"kind":"none"},"done":{"kind":"dialogue-finished"}}
    ]
  }]
}`);
}

export class FakeNarrativeOwner
  implements WalkthroughTrainingOwnerContext, WalkthroughNarrativeOwnerContext
{
  ref: WalkthroughPackageReference = packageReferenceFixture();
  packageAssets: WalkthroughAssetReference[] = [];
  packageCases: string[] = [];
  admittedAssets = new Set<string>();
  challenge: WalkthroughChallengeBinding = {
    challengeId: 'retry-query',
    revision: '1',
  };
  narrative: WalkthroughNarrativeInventory;
  inventoryReads = 0;
  mutateOnSecondRead = false;
  mutateReturnedInventory = false;
  checks = new Map<string, WalkthroughCheckBinding>();
  proposals = new Map<string, WalkthroughProposalBinding>();
  targets = new Map<string, WalkthroughPresentationTargetBinding>();

  constructor(binding: WalkthroughOwnerBindingKey) {
    this.narrative = {
      binding,
      assets: [],
      cases: [],
      incidents: [],
      checks: [],
      queries: [],
      proposals: [],
      presentationTargets: [],
    };
  }

  admitPackage(ref: WalkthroughPackageReference): WalkthroughPackageInventory {
    if (!packageReferencesEqual(ref, this.ref)) throw new Error('package not admitted');
    return {
      ref: { ...this.ref },
      assets: this.packageAssets.map((asset) => ({ ...asset })),
      cases: [...this.packageCases],
    };
  }

  admitAsset(ref: WalkthroughAssetReference): void {
    if (!this.admittedAssets.has(assetReferenceKey(ref))) {
      throw new Error('asset not admitted');
    }
  }

  admitChallenge(challengeId: string, revision: string): WalkthroughChallengeBinding {
    if (
      this.challenge.challengeId === challengeId &&
      this.challenge.revision === revision
    ) {
      return { ...this.challenge };
    }
    throw new Error('challenge not admitted');
  }

  admitNarrativeInventory(ref: WalkthroughPackageReference): WalkthroughNarrativeInventory {
    if (!packageReferencesEqual(ref, this.ref)) throw new Error('package not admitted');
    this.inventoryReads += 1;
    let inventory = snapshotInventory(this.narrative);
    if (this.mutateOnSecondRead && this.inventoryReads > 1) {
      inventory = { ...inventory, cases: [...inventory.cases, 'late-case'] };
    }
    if (this.mutateReturnedInventory) {
      inventory = { ...inventory, cases: [...inventory.cases, 'mutated-by-owner'] };
    }
    return inventory;
  }

  admitCheck(ref: WalkthroughPackageReference, checkId: string): WalkthroughCheckBinding {
    if (!packageReferencesEqual(ref, this.ref)) throw new Error('package not admitted');
    const binding = this.checks.get(checkId);
    if (binding === undefined) throw new Error(`check ${checkId} not admitted`);
    return snapshotCheck(binding);
  }

  admitProposal(ref: WalkthroughPackageReference, proposalId: string): WalkthroughProposalBinding {
    if (!packageReferencesEqual(ref, this.ref)) throw new Error('package not admitted');
    const binding = this.proposals.get(proposalId);
    if (binding === undefined) throw new Error(`proposal ${proposalId} not admitted`);
    return snapshotProposal(binding);
  }

  admitPresentationTarget(
    ref: WalkthroughPackageReference,
    targetId: string,
  ): WalkthroughPresentationTargetBinding {
    if (!packageReferencesEqual(ref, this.ref)) throw new Error('package not admitted');
    const binding = this.targets.get(targetId);
    if (binding === undefined) throw new Error(`presentation target ${targetId} not admitted`);
    return snapshotTarget(binding);
  }
}

export interface NarrativeFixture {
  readonly declarationBytes: Uint8Array;
  readonly declaration: WalkthroughTrainingDeclaration;
  readonly sidecarBytes: Uint8Array;
  readonly catalogueBytes: Uint8Array;
  readonly packageRef: WalkthroughPackageReference;
  readonly owner: FakeNarrativeOwner;
  readonly authority: WalkthroughProjectAuthority;
  readonly bundle: WalkthroughAdmittedTraining;
  readonly source: WalkthroughSourceContext;
}

export function newNarrativeFixture(
  catalogues?: readonly CatalogueFixture[],
  events: string = DEFAULT_NARRATIVE_EVENTS,
  segments: string = DEFAULT_NARRATIVE_SEGMENTS,
): NarrativeFixture {
  const catalogueList = catalogues ?? [
    {
      locale: 'en',
      path: 'walkthroughs/training-demo/messages.en.json',
      data: catalogueBytesFixture(),
    },
  ];
  const sidecarBytes = sidecarBytesWith(catalogueList, events, segments);
  const declarationBytes = declarationBytesFixture(sidecarBytes);
  const parsed = parseWalkthroughTrainingDeclaration('training-demo', declarationBytes);
  if (!parsed.accepted || parsed.definition === undefined) {
    throw new Error(`fixture declaration refused: ${JSON.stringify(parsed.issues)}`);
  }
  const packageRef = packageReferenceFixture();
  const source: WalkthroughSourceContext = {
    project: { ownerOpaque: 'project-one' },
    contentPin: { kind: 'git', commit: FIXTURE_COMMIT },
    declarationSha256: sha256Hex(declarationBytes),
  };
  const admitted = new Set<string>();
  const catalogueRefs = catalogueList.map((catalogue) => ({
    path: catalogue.path,
    sha256: sha256Hex(catalogue.data),
    bytes: String(catalogue.data.byteLength),
  }));
  for (const ref of catalogueRefs) admitted.add(assetReferenceKey(ref));
  const narrativeRef = {
    path: 'walkthroughs/training-demo/narrative.json',
    sha256: sha256Hex(sidecarBytes),
    bytes: String(sidecarBytes.byteLength),
  };
  const photoRef = {
    path: 'training/photo.png',
    sha256: 'b'.repeat(64),
    bytes: '5',
  };
  const evidenceRef = {
    path: 'training/evidence.txt',
    sha256: 'c'.repeat(64),
    bytes: '10',
  };
  const checkRef = { path: 'training/check.json', sha256: 'd'.repeat(64), bytes: '20' };
  admitted.add(assetReferenceKey(narrativeRef));
  admitted.add(assetReferenceKey(photoRef));
  const binding: WalkthroughOwnerBindingKey = {
    project: source.project,
    contentPin: source.contentPin,
    declarationSha256: source.declarationSha256,
    package: packageRef,
  };
  const owner = new FakeNarrativeOwner(binding);
  owner.packageAssets = [evidenceRef, checkRef];
  owner.packageCases = ['case-one'];
  owner.admittedAssets = admitted;
  owner.narrative = {
    binding,
    assets: [
      {
        assetId: 'evidence',
        kind: 'evidence-text',
        reference: evidenceRef,
        bytes: evidenceRef.bytes,
      },
      {
        assetId: 'owner-check-definition',
        kind: 'check-definition',
        reference: checkRef,
        bytes: checkRef.bytes,
      },
    ],
    cases: ['case-one'],
    incidents: ['incident-one'],
    checks: [],
    queries: [],
    proposals: [],
    presentationTargets: [],
  };
  const resolution = resolveWalkthroughTraining(
    parsed.definition,
    source,
    fakeAuthority,
    owner,
  );
  if (!resolution.admitted) {
    throw new Error(`fixture bundle refused: ${JSON.stringify(resolution.issues)}`);
  }
  return {
    declarationBytes,
    declaration: parsed.definition,
    sidecarBytes,
    catalogueBytes: catalogueList[0]?.data ?? new Uint8Array(),
    packageRef,
    owner,
    authority: fakeAuthority,
    bundle: resolution.bundle,
    source,
  };
}

export function catalogueReferenceAt(
  sidecarBytes: Uint8Array,
  index: number,
): WalkthroughAssetReference {
  const parsed = parseWalkthroughNarrativeSidecar(sidecarBytes);
  if (!parsed.accepted || parsed.sidecar === undefined) {
    throw new Error(`sidecar refused: ${JSON.stringify(parsed.issues)}`);
  }
  const reference = parsed.sidecar.messageCatalogues[index];
  if (reference === undefined) throw new Error(`no catalogue at ${index}`);
  return {
    path: reference.path,
    sha256: reference.sha256,
    bytes: reference.bytes,
  };
}

export function admissionInput(
  fixture: NarrativeFixture,
  sidecar: Uint8Array,
  catalogue: Uint8Array,
  referenceIndex = 0,
): {
  readonly sidecar: WalkthroughNarrativeAssetBytes;
  readonly catalogues: readonly WalkthroughNarrativeAssetBytes[];
} {
  return {
    sidecar: { reference: fixture.bundle.narrative, bytes: sidecar },
    catalogues: [
      {
        reference: catalogueReferenceAt(fixture.sidecarBytes, referenceIndex),
        bytes: catalogue,
      },
    ],
  };
}

export function targetFixture(): NarrativeFixture {
  const events = `${DEFAULT_NARRATIVE_EVENTS},
{"id":"check-event","chapterId":"retries","type":"check.run","payload":{"checkId":"owner-check","referenceOutcome":"passed","referenceAssisted":false}},
{"id":"recommend-event","chapterId":"retries","type":"postmortem.recommend","payload":{"proposalId":"patch"}},
{"id":"focus-event","chapterId":"retries","type":"camera.focus","payload":{"targetId":"case-panel"}}`;
  const segments =
    '{"id":"discussion","chapterId":"retries","stepId":"discussion","eventIds":["await-result","explain","check-event","recommend-event","focus-event"],"prerequisiteContextEventIds":[]}';
  const fixture = newNarrativeFixture(undefined, events, segments);
  const binding = fixture.owner.narrative.binding;
  fixture.owner.narrative = {
    ...fixture.owner.narrative,
    checks: ['owner-check'],
    queries: ['queries/retries'],
    proposals: ['patch'],
    presentationTargets: ['case-panel'],
  };
  fixture.owner.checks.set('owner-check', {
    binding,
    checkId: 'owner-check',
    definitionAssetId: 'owner-check-definition',
  });
  fixture.owner.proposals.set('patch', {
    binding,
    proposalId: 'patch',
    kind: 'query',
    definitionId: 'queries/retries',
    evidenceIds: ['evidence'],
    rationale: 'Try the idempotency key.',
  });
  fixture.owner.targets.set('case-panel', {
    binding,
    targetId: 'case-panel',
    kind: 'case',
    refId: 'case-one',
    closure: { kind: 'case', id: 'case-one' },
  });
  return fixture;
}

export function snapshotInventory(
  source: WalkthroughNarrativeInventory,
): WalkthroughNarrativeInventory {
  return {
    binding: {
      project: { ownerOpaque: source.binding.project.ownerOpaque },
      contentPin: { ...source.binding.contentPin },
      declarationSha256: source.binding.declarationSha256,
      package: { ...source.binding.package },
    },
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

export function snapshotCheck(source: WalkthroughCheckBinding): WalkthroughCheckBinding {
  return {
    binding: {
      project: { ownerOpaque: source.binding.project.ownerOpaque },
      contentPin: { ...source.binding.contentPin },
      declarationSha256: source.binding.declarationSha256,
      package: { ...source.binding.package },
    },
    checkId: source.checkId,
    definitionAssetId: source.definitionAssetId,
  };
}

export function snapshotProposal(
  source: WalkthroughProposalBinding,
): WalkthroughProposalBinding {
  return {
    binding: {
      project: { ownerOpaque: source.binding.project.ownerOpaque },
      contentPin: { ...source.binding.contentPin },
      declarationSha256: source.binding.declarationSha256,
      package: { ...source.binding.package },
    },
    proposalId: source.proposalId,
    kind: source.kind,
    definitionId: source.definitionId,
    evidenceIds: [...source.evidenceIds],
    rationale: source.rationale,
  };
}

export function snapshotTarget(
  source: WalkthroughPresentationTargetBinding,
): WalkthroughPresentationTargetBinding {
  return {
    binding: {
      project: { ownerOpaque: source.binding.project.ownerOpaque },
      contentPin: { ...source.binding.contentPin },
      declarationSha256: source.binding.declarationSha256,
      package: { ...source.binding.package },
    },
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
                : snapshotCheck(source.closure.check),
            proposal:
              source.closure.proposal === undefined
                ? undefined
                : snapshotProposal(source.closure.proposal),
          },
  };
}

function assetReferenceKey(reference: WalkthroughAssetReference): string {
  return `${reference.path}\u0000${reference.sha256}\u0000${reference.bytes}`;
}

function packageReferencesEqual(
  left: WalkthroughPackageReference,
  right: WalkthroughPackageReference,
): boolean {
  return (
    left.id === right.id &&
    left.revision === right.revision &&
    left.path === right.path &&
    left.sha256 === right.sha256 &&
    left.bytes === right.bytes
  );
}

export type { WalkthroughPackageAssetBinding };
