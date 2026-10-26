import { describe, expect, it } from 'vitest';
import {
  admitWalkthroughNarrative,
  walkthroughAdmittedNarrativeProjection,
  type WalkthroughOwnerBindingKey,
} from './walkthrough-closure';
import {
  narrativeSidecarProjection,
  parseWalkthroughNarrativeSidecar,
} from './walkthrough-narrative';
import {
  parseWalkthroughMessageCatalogue,
  selectWalkthroughNarrativeLocale,
  walkthroughMessageCatalogueProjection,
} from './walkthrough-catalogue';
import { parseWalkthroughTrainingDeclaration } from './walkthrough-declaration';
import {
  resolveWalkthroughTraining,
  type WalkthroughSourceContext,
} from './walkthrough-source';
import {
  FakeNarrativeOwner,
  fakeAuthority,
} from './walkthrough-narrative.spec-helper';
import {
  WALKTHROUGH_NARRATIVE_PARITY_CORE_COMMIT,
  WALKTHROUGH_NARRATIVE_PARITY_SOURCE_PREFIX,
  readNarrativeBytes,
  readNarrativeCorpus,
  readNarrativeProvenance,
  sha256NarrativeBytes,
  sha256NarrativeFile,
} from './walkthrough-narrative-parity.spec-helper';
import type { WalkthroughNarrativeCorpusVector } from './walkthrough-narrative-parity.spec-helper';
import { sha256TrainingFile } from './walkthrough-parity.spec-helper';

interface CorpusSelectionInput {
  readonly request: string | null;
  readonly declared: readonly string[];
  readonly defaultLocale: string;
  readonly fallbackLocale: string;
}

interface CorpusOwnerAsset {
  readonly assetId: string;
  readonly kind: string;
  readonly path: string;
  readonly sha256: string;
  readonly bytes: string;
}

interface CorpusOwner {
  readonly assets: readonly CorpusOwnerAsset[];
  readonly cases: readonly string[];
  readonly incidents: readonly string[];
  readonly checks: readonly string[];
  readonly queries: readonly string[];
  readonly proposals: readonly string[];
  readonly presentationTargets: readonly string[];
  readonly checkBindings: readonly {
    readonly checkId: string;
    readonly definitionAssetId: string;
  }[];
  readonly proposalBindings: readonly {
    readonly proposalId: string;
    readonly kind: 'query' | 'check' | 'watch';
    readonly definitionId: string;
    readonly evidenceIds: readonly string[];
    readonly rationale: string;
  }[];
  readonly targetBindings: readonly {
    readonly targetId: string;
    readonly kind: 'case' | 'incident' | 'evidence' | 'check' | 'proposal';
    readonly refId: string;
    readonly closureKind: string;
    readonly closureId: string;
    readonly omitClosure?: boolean;
    readonly closureCheck?: {
      readonly checkId: string;
      readonly definitionAssetId: string;
      readonly wrongPackageBinding?: boolean;
    };
    readonly closureProposal?: {
      readonly proposalId: string;
      readonly kind: 'query' | 'check' | 'watch';
      readonly definitionId: string;
      readonly evidenceIds: readonly string[];
      readonly rationale: string;
      readonly wrongPackageBinding?: boolean;
    };
  }[];
  readonly mutateOnSecondRead: boolean;
  readonly wrongPackageBinding: boolean;
}

interface CorpusAdmissionCase {
  readonly declarationFile: string;
  readonly sidecarFile: string;
  readonly catalogueFiles: readonly string[];
  readonly request: string | null;
  readonly owner: CorpusOwner;
}

function issuesOf(issues: readonly { code: string; path: string }[]) {
  return issues.map((issue) => ({ code: issue.code, path: issue.path }));
}

function otherPackageBinding(binding: WalkthroughOwnerBindingKey): WalkthroughOwnerBindingKey {
  return {
    ...binding,
    package: {
      id: 'other-package',
      revision: '1',
      path: 'training/package.json',
      sha256: 'a'.repeat(64),
      bytes: '100',
    },
  };
}

function assertSidecar(vector: WalkthroughNarrativeCorpusVector, bytes: Uint8Array): void {
  const result = parseWalkthroughNarrativeSidecar(bytes);
  expect(result.accepted, vector.id).toBe(vector.want.accepted);
  expect(result.digest, vector.id).toBe(vector.want.digest);
  if (vector.want.accepted) {
    expect(result.issues, vector.id).toEqual([]);
    expect(result.sidecar, vector.id).toBeDefined();
    if (result.sidecar === undefined) return;
    expect(narrativeSidecarProjection(result.sidecar), vector.id).toEqual(
      vector.want.definition,
    );
    return;
  }
  expect(result.sidecar, vector.id).toBeUndefined();
  expect(issuesOf(result.issues), vector.id).toEqual(vector.want.issues);
}

function assertCatalogue(vector: WalkthroughNarrativeCorpusVector, bytes: Uint8Array): void {
  const result = parseWalkthroughMessageCatalogue(bytes);
  expect(result.accepted, vector.id).toBe(vector.want.accepted);
  expect(result.digest, vector.id).toBe(vector.want.digest);
  if (vector.want.accepted) {
    expect(result.issues, vector.id).toEqual([]);
    expect(result.catalogue, vector.id).toBeDefined();
    if (result.catalogue === undefined) return;
    expect(walkthroughMessageCatalogueProjection(result.catalogue), vector.id).toEqual(
      vector.want.definition,
    );
    return;
  }
  expect(result.catalogue, vector.id).toBeUndefined();
  expect(issuesOf(result.issues), vector.id).toEqual(vector.want.issues);
}

function assertSelection(vector: WalkthroughNarrativeCorpusVector, bytes: Uint8Array): void {
  const input = JSON.parse(new TextDecoder().decode(bytes)) as CorpusSelectionInput;
  const result = selectWalkthroughNarrativeLocale(
    input.request ?? undefined,
    input.declared,
    input.defaultLocale,
    input.fallbackLocale,
  );
  expect(result.accepted, vector.id).toBe(vector.want.accepted);
  if (vector.want.accepted) {
    expect(result.issues, vector.id).toEqual([]);
    expect({ ...result.choice }, vector.id).toEqual(vector.want.selection);
    return;
  }
  expect(issuesOf(result.issues), vector.id).toEqual(vector.want.issues);
}

function assertAdmission(vector: WalkthroughNarrativeCorpusVector, bytes: Uint8Array): void {
  const admissionCase = JSON.parse(
    new TextDecoder().decode(bytes),
  ) as CorpusAdmissionCase;
  const declarationBytes = readNarrativeBytes(admissionCase.declarationFile);
  const declaration = parseWalkthroughTrainingDeclaration(
    'training-demo',
    declarationBytes,
  );
  expect(declaration.accepted, vector.id).toBe(true);
  if (declaration.definition === undefined) return;
  const sidecarBytes = readNarrativeBytes(admissionCase.sidecarFile);
  const sidecar = parseWalkthroughNarrativeSidecar(sidecarBytes);
  expect(sidecar.accepted, vector.id).toBe(true);
  if (sidecar.sidecar === undefined) return;

  const source: WalkthroughSourceContext = {
    project: { ownerOpaque: 'project-one' },
    contentPin: {
      kind: 'git',
      commit: '0123456789abcdef0123456789abcdef01234567',
    },
    declarationSha256: sha256NarrativeBytes(declarationBytes),
  };
  const binding: WalkthroughOwnerBindingKey = {
    project: source.project,
    contentPin: source.contentPin,
    declarationSha256: source.declarationSha256,
    package: declaration.definition.trainingPackage,
  };
  const owner = new FakeNarrativeOwner(binding);
  owner.ref = declaration.definition.trainingPackage;
  owner.packageAssets = admissionCase.owner.assets.map((asset) => ({
    path: asset.path,
    sha256: asset.sha256,
    bytes: asset.bytes,
  }));
  owner.packageCases = [...admissionCase.owner.cases];
  owner.narrative = {
    binding,
    assets: admissionCase.owner.assets.map((asset) => ({
      assetId: asset.assetId,
      kind: asset.kind,
      reference: {
        path: asset.path,
        sha256: asset.sha256,
        bytes: asset.bytes,
      },
      bytes: asset.bytes,
    })),
    cases: [...admissionCase.owner.cases],
    incidents: [...admissionCase.owner.incidents],
    checks: [...admissionCase.owner.checks],
    queries: [...admissionCase.owner.queries],
    proposals: [...admissionCase.owner.proposals],
    presentationTargets: [...admissionCase.owner.presentationTargets],
  };
  owner.mutateOnSecondRead = admissionCase.owner.mutateOnSecondRead;
  owner.admittedAssets.add(
    `walkthroughs/training-demo/narrative.json\u0000${sha256NarrativeBytes(
      sidecarBytes,
    )}\u0000${sidecarBytes.byteLength}`,
  );
  for (const reference of sidecar.sidecar.messageCatalogues) {
    owner.admittedAssets.add(
      `${reference.path}\u0000${reference.sha256}\u0000${reference.bytes}`,
    );
  }
  for (const asset of sidecar.sidecar.assets) {
    owner.admittedAssets.add(
      `${asset.path}\u0000${asset.sha256}\u0000${asset.bytes}`,
    );
  }
  for (const chapter of declaration.definition.chapters) {
    for (const step of chapter.steps) {
      if (step.target.kind === 'challenge' && step.target.challengeId !== undefined) {
        owner.challenge = {
          challengeId: step.target.challengeId,
          revision: step.target.revision ?? '',
        };
      }
    }
  }
  for (const fixture of admissionCase.owner.checkBindings) {
    const checkBinding = admissionCase.owner.wrongPackageBinding
      ? {
          ...binding,
          package: {
            id: 'other-package',
            revision: '1',
            path: 'training/package.json',
            sha256: 'a'.repeat(64),
            bytes: '100',
          },
        }
      : binding;
    owner.checks.set(fixture.checkId, {
      binding: checkBinding,
      checkId: fixture.checkId,
      definitionAssetId: fixture.definitionAssetId,
    });
  }
  for (const fixture of admissionCase.owner.proposalBindings) {
    owner.proposals.set(fixture.proposalId, {
      binding,
      proposalId: fixture.proposalId,
      kind: fixture.kind,
      definitionId: fixture.definitionId,
      evidenceIds: [...fixture.evidenceIds],
      rationale: fixture.rationale,
    });
  }
  for (const fixture of admissionCase.owner.targetBindings) {
    const checkBinding =
      fixture.closureCheck === undefined
        ? undefined
        : {
            binding: fixture.closureCheck.wrongPackageBinding
              ? otherPackageBinding(binding)
              : binding,
            checkId: fixture.closureCheck.checkId,
            definitionAssetId: fixture.closureCheck.definitionAssetId,
          };
    const proposalBinding =
      fixture.closureProposal === undefined
        ? undefined
        : {
            binding: fixture.closureProposal.wrongPackageBinding
              ? otherPackageBinding(binding)
              : binding,
            proposalId: fixture.closureProposal.proposalId,
            kind: fixture.closureProposal.kind,
            definitionId: fixture.closureProposal.definitionId,
            evidenceIds: [...fixture.closureProposal.evidenceIds],
            rationale: fixture.closureProposal.rationale,
          };
    owner.targets.set(fixture.targetId, {
      binding,
      targetId: fixture.targetId,
      kind: fixture.kind,
      refId: fixture.refId,
      closure: fixture.omitClosure
        ? undefined
        : {
            kind: fixture.closureKind,
            id: fixture.closureId,
            ...(checkBinding === undefined ? {} : { check: checkBinding }),
            ...(proposalBinding === undefined ? {} : { proposal: proposalBinding }),
          },
    });
  }

  const resolution = resolveWalkthroughTraining(
    declaration.definition,
    source,
    fakeAuthority,
    owner,
  );
  expect(resolution.admitted, vector.id).toBe(true);
  if (!resolution.admitted) return;
  const catalogues = admissionCase.catalogueFiles.map((file, index) => {
    const reference = sidecar.sidecar?.messageCatalogues[index];
    if (reference === undefined) throw new Error(`missing catalogue ${index}`);
    return {
      reference: {
        path: reference.path,
        sha256: reference.sha256,
        bytes: reference.bytes,
      },
      bytes: readNarrativeBytes(`narrative/catalogues/${file}.json`),
    };
  });
  const result = admitWalkthroughNarrative(
    resolution.bundle,
    fakeAuthority,
    owner,
    {
      sidecar: { reference: resolution.bundle.narrative, bytes: sidecarBytes },
      catalogues,
      request: admissionCase.request ?? undefined,
    },
  );
  expect(result.admitted, vector.id).toBe(vector.want.accepted);
  if (result.admitted) {
    expect(result.issues, vector.id).toEqual([]);
    expect(walkthroughAdmittedNarrativeProjection(result.narrative), vector.id).toEqual(
      vector.want.admission,
    );
    return;
  }
  expect(issuesOf(result.issues), vector.id).toEqual(vector.want.issues);
}

describe('walkthrough narrative/catalogue/closure corpus', () => {
  it('pins byte-identical Core narrative fixture provenance', () => {
    expect(WALKTHROUGH_NARRATIVE_PARITY_CORE_COMMIT).toMatch(/^[0-9a-f]{40}$/u);
    expect(WALKTHROUGH_NARRATIVE_PARITY_SOURCE_PREFIX).toBe(
      'pkg/walkthrough/testdata/',
    );
    const provenance = readNarrativeProvenance();
    expect(provenance.corpusVersion).toBe('walkthrough-contracts-v3');
    expect(provenance.baseCorpusVersion).toBe('walkthrough-contracts-v2');
    expect(provenance.corpusSha256).toBe(sha256NarrativeFile('corpus-v3.json'));
    expect(provenance.baseCorpusSha256).toBe(
      sha256TrainingFile('corpus-v2.json'),
    );
    expect(Object.keys(provenance.files).length).toBeGreaterThan(0);
    for (const [relativePath, expected] of Object.entries(provenance.files)) {
      expect(sha256NarrativeFile(relativePath), relativePath).toBe(expected);
    }
  });

  it('declares a nonempty, unique, entrypoint-aware vector inventory', () => {
    const corpus = readNarrativeCorpus();
    expect(corpus.corpusVersion).toBe('walkthrough-contracts-v3');
    expect(corpus.vectors.length).toBeGreaterThan(0);
    const ids = corpus.vectors.map((vector) => vector.id);
    expect(new Set(ids).size).toBe(ids.length);
    const operations = new Set<string>();
    for (const vector of corpus.vectors) {
      expect(vector.id).not.toBe('');
      expect(vector.description).not.toBe('');
      expect(vector.inputFile).not.toBe('');
      operations.add(vector.operation);
    }
    expect(operations).toEqual(
      new Set([
        'narrative-sidecar',
        'message-catalogue',
        'locale-selection',
        'narrative-admission',
      ]),
    );
  });

  it('matches every shared narrative vector independently', () => {
    const corpus = readNarrativeCorpus();
    for (const vector of corpus.vectors) {
      const bytes = readNarrativeBytes(vector.inputFile);
      expect(sha256NarrativeBytes(bytes), vector.id).toBe(vector.want.digest);
      switch (vector.operation) {
        case 'narrative-sidecar':
          assertSidecar(vector, bytes);
          break;
        case 'message-catalogue':
          assertCatalogue(vector, bytes);
          break;
        case 'locale-selection':
          assertSelection(vector, bytes);
          break;
        case 'narrative-admission':
          assertAdmission(vector, bytes);
          break;
        default:
          throw new Error(`unknown narrative operation ${vector.operation}`);
      }
    }
  });
});
