import {
  equalAssetReference,
  equalContentPin,
  equalPackageReference,
  resolveWalkthroughTraining,
  validContentPin,
  verifyAssetReferenceBytes,
  walkthroughDeclaredIdentity,
  type WalkthroughChallengeBinding,
  type WalkthroughPackageInventory,
  type WalkthroughProjectAuthority,
  type WalkthroughProjectBinding,
  type WalkthroughProjectIdentity,
  type WalkthroughSourceContext,
  type WalkthroughTrainingOwnerContext,
} from './walkthrough-source';
import type {
  WalkthroughAssetReference,
  WalkthroughContentPin,
  WalkthroughPackageReference,
  WalkthroughTrainingDeclaration,
} from './walkthrough-contract';
import { parseWalkthroughTrainingDeclaration } from './walkthrough-declaration';
import {
  readWalkthroughTrainingDeclarationBytes,
  sha256Bytes,
} from './walkthrough-parity.spec-helper';

const SHA = (character: string) => character.repeat(64);
const COMMIT = 'a'.repeat(40);

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

function mutable<T>(value: T): Mutable<T> {
  return value as Mutable<T>;
}

function identity(name: string): WalkthroughProjectIdentity {
  return { ownerOpaque: name };
}

function admitted(name: string): WalkthroughTrainingDeclaration {
  const result = parseWalkthroughTrainingDeclaration(
    'training-demo',
    readWalkthroughTrainingDeclarationBytes(`declarations-v2/${name}.json`),
  );
  expect(result.accepted, name).toBe(true);
  const definition = result.definition;
  if (definition === undefined) throw new Error(`${name} was not admitted`);
  return definition;
}

function authority(overrides: Partial<WalkthroughProjectAuthority> = {}) {
  return {
    bindProject: (): WalkthroughProjectBinding => {
      throw new Error('unexpected bindProject');
    },
    admitProject: (): WalkthroughProjectIdentity => {
      throw new Error('unexpected admitProject');
    },
    equalProject: (left: WalkthroughProjectIdentity, right: WalkthroughProjectIdentity) =>
      left.ownerOpaque === right.ownerOpaque,
    ...overrides,
  } satisfies WalkthroughProjectAuthority;
}

function owners(
  overrides: Partial<WalkthroughTrainingOwnerContext> = {},
): WalkthroughTrainingOwnerContext {
  return {
    admitPackage: (): WalkthroughPackageInventory => {
      throw new Error('unexpected admitPackage');
    },
    admitAsset: () => undefined,
    admitChallenge: (): WalkthroughChallengeBinding => {
      throw new Error('unexpected admitChallenge');
    },
    ...overrides,
  };
}

function source(declaration: WalkthroughTrainingDeclaration): WalkthroughSourceContext {
  return {
    project: identity('declaring-project'),
    contentPin: { kind: 'git', commit: COMMIT },
    declarationSha256: declaration.revision,
  };
}

function inventory(
  declaration: WalkthroughTrainingDeclaration,
): WalkthroughPackageInventory {
  return { ref: declaration.trainingPackage, assets: [], cases: ['case-1'] };
}

function challengeOwners(
  declaration: WalkthroughTrainingDeclaration,
): WalkthroughTrainingOwnerContext {
  return owners({
    admitPackage: () => inventory(declaration),
    admitChallenge: () => ({ challengeId: 'retry-query', revision: '1' }),
  });
}

describe('walkthrough source pins', () => {
  it('verifies exact byte length and digest before parsing', () => {
    const bytes = new TextEncoder().encode('{"ok":true}');
    const asset: WalkthroughAssetReference = {
      path: 'training/package.json',
      sha256: sha256Bytes(bytes),
      bytes: String(bytes.byteLength),
    };
    expect(verifyAssetReferenceBytes(asset, bytes)).toBeUndefined();
    expect(
      verifyAssetReferenceBytes({ ...asset, bytes: '1' }, bytes)?.code,
    ).toBe('byte_count_mismatch');
    expect(
      verifyAssetReferenceBytes({ ...asset, sha256: SHA('0') }, bytes)?.code,
    ).toBe('digest_mismatch');
  });

  it('compares references and content pins exactly', () => {
    const asset: WalkthroughAssetReference = {
      path: 'a',
      sha256: SHA('a'),
      bytes: '1',
    };
    expect(equalAssetReference(asset, { ...asset })).toBe(true);
    expect(equalAssetReference(asset, { ...asset, path: 'b' })).toBe(false);
    const pkg: WalkthroughPackageReference = { ...asset, id: 'p', revision: '1' };
    expect(equalPackageReference(pkg, { ...pkg })).toBe(true);
    expect(equalPackageReference(pkg, { ...pkg, revision: '2' })).toBe(false);
    expect(equalPackageReference(pkg, { ...pkg, id: 'q' })).toBe(false);

    const git: WalkthroughContentPin = { kind: 'git', commit: COMMIT };
    const digest: WalkthroughContentPin = { kind: 'digest', sha256: SHA('b') };
    expect(validContentPin(git)).toBe(true);
    expect(validContentPin({ kind: 'git', commit: 'main' })).toBe(false);
    expect(validContentPin(digest)).toBe(true);
    expect(validContentPin({ kind: 'digest', sha256: SHA('B') })).toBe(false);
    expect(equalContentPin(git, { ...git })).toBe(true);
    expect(equalContentPin(git, digest)).toBe(false);
    expect(equalContentPin(digest, { kind: 'digest', sha256: SHA('c') })).toBe(
      false,
    );
  });

  it('exposes the declared walkthrough identity', () => {
    const declaration = admitted('v2-minimal');
    expect(walkthroughDeclaredIdentity(declaration)).toEqual({
      id: 'training-demo',
      revision: declaration.revision,
      chapters: ['retries'],
    });
  });

  it('allows a colon inside an asset path segment and refuses a URL scheme', () => {
    const bytes = readWalkthroughTrainingDeclarationBytes(
      'declarations-v2/v2-minimal.json',
    );
    const sourceText = new TextDecoder().decode(bytes);
    const withColon = parseWalkthroughTrainingDeclaration(
      'training-demo',
      new TextEncoder().encode(
        sourceText.replace(
          'training/package.json',
          'training/2024:01/package.json',
        ),
      ),
    );
    expect(withColon.accepted).toBe(true);
    const withScheme = parseWalkthroughTrainingDeclaration(
      'training-demo',
      new TextEncoder().encode(
        sourceText.replace(
          'training/package.json',
          'https://example.com/package.json',
        ),
      ),
    );
    expect(withScheme.accepted).toBe(false);
    expect(withScheme.issues[0]?.code).toBe('invalid_path');
    expect(withScheme.issues[0]?.path).toBe('/trainingPackage/path');
  });
});

describe('walkthrough training resolution', () => {
  it('refuses missing authority or context and never admits a bundle', () => {
    const declaration = admitted('v2-minimal');
    const valid = source(declaration);
    const port = authority();
    const owner = challengeOwners(declaration);
    expect(
      resolveWalkthroughTraining(undefined, valid, port, owner).admitted,
    ).toBe(false);
    expect(
      resolveWalkthroughTraining(declaration, valid, undefined, owner).issues[0]
        ?.code,
    ).toBe('missing_context');
    expect(
      resolveWalkthroughTraining(declaration, valid, port, undefined).issues[0]
        ?.code,
    ).toBe('missing_context');
    expect(
      resolveWalkthroughTraining(
        declaration,
        { ...valid, project: { ownerOpaque: undefined } },
        port,
        owner,
      ).issues[0]?.code,
    ).toBe('missing_context');
    expect(
      resolveWalkthroughTraining(
        declaration,
        { ...valid, contentPin: { kind: 'git', commit: 'main' } },
        port,
        owner,
      ).issues[0]?.code,
    ).toBe('pin_mismatch');
    expect(
      resolveWalkthroughTraining(
        declaration,
        { ...valid, declarationSha256: 'abc' },
        port,
        owner,
      ).issues[0]?.code,
    ).toBe('digest_mismatch');
    expect(
      resolveWalkthroughTraining(
        declaration,
        { ...valid, declarationSha256: SHA('0') },
        port,
        owner,
      ).issues[0]?.code,
    ).toBe('digest_mismatch');
  });

  it('refuses unadmitted or mismatched owner context', () => {
    const declaration = admitted('v2-minimal');
    const valid = source(declaration);
    const port = authority();
    expect(
      resolveWalkthroughTraining(
        declaration,
        valid,
        port,
        owners({
          admitPackage: () => {
            throw new Error('package unavailable');
          },
        }),
      ).issues[0]?.code,
    ).toBe('not_admitted');
    expect(
      resolveWalkthroughTraining(
        declaration,
        valid,
        port,
        owners({
          admitPackage: () => ({
            ref: { ...declaration.trainingPackage, id: 'other' },
            assets: [],
            cases: [],
          }),
        }),
      ).issues[0]?.code,
    ).toBe('mismatch');
    expect(
      resolveWalkthroughTraining(
        declaration,
        valid,
        port,
        owners({
          admitPackage: () => inventory(declaration),
          admitAsset: () => {
            throw new Error('asset unavailable');
          },
        }),
      ).issues[0]?.code,
    ).toBe('not_admitted');
    const challengeRefused = resolveWalkthroughTraining(
      declaration,
      valid,
      port,
      owners({
        admitPackage: () => inventory(declaration),
        admitChallenge: () => {
          throw new Error('manifest unavailable');
        },
      }),
    );
    expect(challengeRefused.issues[0]?.code).toBe('not_admitted');
    expect(challengeRefused.issues[0]?.path).toBe(
      '/chapters/0/steps/0/target/challengeId',
    );
    const wrongChallenge = resolveWalkthroughTraining(
      declaration,
      valid,
      port,
      owners({
        admitPackage: () => inventory(declaration),
        admitChallenge: () => ({ challengeId: 'other', revision: '1' }),
      }),
    );
    expect(wrongChallenge.issues[0]?.code).toBe('mismatch');
  });

  it('admits the challenge and Case identities once every owner agrees', () => {
    const declaration = admitted('v2-minimal');
    const resolution = resolveWalkthroughTraining(
      declaration,
      source(declaration),
      authority(),
      challengeOwners(declaration),
    );
    expect(resolution.admitted).toBe(true);
    if (!resolution.admitted) return;
    expect(resolution.bundle.walkthroughId).toBe('training-demo');
    expect(resolution.bundle.chapters).toEqual(['retries']);
    expect(resolution.bundle.challengeSteps).toEqual([
      {
        chapterId: 'retries',
        stepId: 'solve',
        challengeId: 'retry-query',
        revision: '1',
        checkpointId: 'result',
      },
    ]);
    expect(resolution.bundle.narrativeSha256).toBe(
      declaration.narrative.sha256,
    );
    expect(resolution.bundle.trainingPackageSha256).toBe(
      declaration.trainingPackage.sha256,
    );

    const caseDeclaration = admitted('v2-standard-training-case');
    const caseResolution = resolveWalkthroughTraining(
      caseDeclaration,
      source(caseDeclaration),
      authority(),
      owners({ admitPackage: () => inventory(caseDeclaration) }),
    );
    expect(caseResolution.admitted).toBe(true);
    if (caseResolution.admitted) {
      expect(caseResolution.bundle.cases).toEqual(['case-1']);
    }
    const missingCase = resolveWalkthroughTraining(
      caseDeclaration,
      source(caseDeclaration),
      authority(),
      owners({
        admitPackage: () => ({
          ref: caseDeclaration.trainingPackage,
          assets: [],
          cases: [],
        }),
      }),
    );
    expect(missingCase.issues[0]?.code).toBe('not_admitted');
    expect(missingCase.issues[0]?.path).toBe(
      '/chapters/0/steps/0/target/manifestCaseId',
    );
  });
});

describe('walkthrough training resolution pins and snapshots', () => {
  it('requires a digest content pin to equal the parsed declaration digest', () => {
    const declaration = admitted('v2-minimal');
    const owners = challengeOwners(declaration);
    const matching = {
      ...source(declaration),
      contentPin: { kind: 'digest', sha256: declaration.revision },
    } as const;
    expect(
      resolveWalkthroughTraining(declaration, matching, authority(), owners)
        .admitted,
    ).toBe(true);

    const mismatched = {
      ...matching,
      contentPin: { kind: 'digest', sha256: SHA('d') },
    } as const;
    const refused = resolveWalkthroughTraining(
      declaration,
      mismatched,
      authority(),
      owners,
    );
    expect(refused.admitted).toBe(false);
    if (refused.admitted) return;
    expect(refused.issues[0]?.code).toBe('pin_mismatch');

    // Two consistent but wrong fields cannot be paired to satisfy resolution:
    // the digest pin must equal the exact parsed declaration digest.
    const consistentButWrong = {
      ...mismatched,
      declarationSha256: SHA('d'),
    } as const;
    expect(
      resolveWalkthroughTraining(
        declaration,
        consistentButWrong,
        authority(),
        owners,
      ).admitted,
    ).toBe(false);
  });

  it('snapshots the admitted bundle independently of caller structures', () => {
    const declaration = mutable(admitted('v2-minimal'));
    const context = mutable(source(declaration));
    const resolution = resolveWalkthroughTraining(
      declaration,
      context,
      authority(),
      challengeOwners(declaration),
    );
    expect(resolution.admitted).toBe(true);
    if (!resolution.admitted) return;
    const bundle = resolution.bundle;

    expect(bundle.declaration).not.toBe(declaration);
    expect(bundle.declaration.chapters).not.toBe(declaration.chapters);
    expect(bundle.declaration.chapters[0]).not.toBe(declaration.chapters[0]);
    expect(bundle.declaration.chapters[0].steps[0]).not.toBe(
      declaration.chapters[0].steps[0],
    );
    expect(bundle.declaration.trainingPackage).not.toBe(
      declaration.trainingPackage,
    );
    expect(bundle.declaration.narrative).not.toBe(declaration.narrative);
    expect(bundle.contentPin).not.toBe(context.contentPin);
    expect(bundle.project).not.toBe(context.project);

    // Mutate every caller-owned level after admission.
    context.contentPin = { kind: 'digest', sha256: SHA('d') };
    mutable(context.project).ownerOpaque = 'changed';
    declaration.id = 'changed';
    mutable(declaration.trainingPackage).id = 'changed';
    mutable(declaration.trainingPackage).sha256 = SHA('0');
    mutable(declaration.narrative).path = 'changed';
    const chapter = mutable(declaration.chapters[0]);
    chapter.id = 'changed';
    chapter.formerIds = [...chapter.formerIds, 'changed'];
    const challengeStep = mutable(chapter.steps[0]);
    challengeStep.id = 'changed';
    challengeStep.modes = [...challengeStep.modes, 'extra'];
    mutable(challengeStep.target).challengeId = 'changed';
    const checkpoint = challengeStep.done.checkpoints?.[0];
    if (checkpoint !== undefined) mutable(checkpoint).id = 'changed';
    const dialogueStep = mutable(chapter.steps[1]);
    dialogueStep.segmentId = 'changed';

    expect(bundle.declaration.id).toBe('training-demo');
    expect(bundle.declaration.trainingPackage.id).toBe('training-demo');
    expect(bundle.declaration.trainingPackage.sha256).toBe(SHA('a'));
    expect(bundle.declaration.narrative.path).toBe(
      'walkthroughs/training-demo/narrative.json',
    );
    expect(bundle.declaration.chapters[0].id).toBe('retries');
    expect(bundle.declaration.chapters[0].formerIds).toEqual([]);
    expect(bundle.declaration.chapters[0].steps[0].id).toBe('solve');
    expect(bundle.declaration.chapters[0].steps[0].modes).toEqual([
      'guided',
      'explore',
    ]);
    expect(bundle.declaration.chapters[0].steps[0].target.challengeId).toBe(
      'retry-query',
    );
    expect(
      bundle.declaration.chapters[0].steps[0].done.checkpoints?.[0]?.id,
    ).toBe('result');
    expect(bundle.declaration.chapters[0].steps[1].segmentId).toBe(
      'discussion',
    );
    expect(bundle.contentPin).toEqual({ kind: 'git', commit: COMMIT });
    expect(bundle.project.ownerOpaque).toBe('declaring-project');
    expect(bundle.chapters).toEqual(['retries']);
    chapter.id = 'later';
    expect(bundle.chapters).toEqual(['retries']);
  });

  it('passes owner-independent package and narrative references to admission', () => {
    const declaration = admitted('v2-standard-training-case');
    let packageArgument: WalkthroughPackageReference | undefined;
    let narrativeArgument: WalkthroughAssetReference | undefined;
    const resolution = resolveWalkthroughTraining(
      declaration,
      source(declaration),
      authority(),
      owners({
        admitPackage: (ref) => {
          packageArgument = ref;
          return inventory(declaration);
        },
        admitAsset: (ref) => {
          narrativeArgument = ref;
        },
      }),
    );
    expect(resolution.admitted).toBe(true);
    if (!resolution.admitted) return;
    if (packageArgument === undefined || narrativeArgument === undefined) {
      throw new Error('the owner context did not receive both references');
    }
    const bundle = resolution.bundle;

    expect(packageArgument).not.toBe(declaration.trainingPackage);
    expect(packageArgument).not.toBe(bundle.trainingPackage);
    expect(packageArgument).not.toBe(bundle.declaration.trainingPackage);
    expect(narrativeArgument).not.toBe(declaration.narrative);
    expect(narrativeArgument).not.toBe(bundle.narrative);
    expect(narrativeArgument).not.toBe(bundle.declaration.narrative);

    // A trusted owner may legitimately retain and later reuse its argument.
    mutable(packageArgument).id = 'owner-mutated';
    mutable(packageArgument).revision = '9';
    mutable(packageArgument).path = 'owner/package.json';
    mutable(packageArgument).sha256 = SHA('0');
    mutable(packageArgument).bytes = '0';
    mutable(narrativeArgument).path = 'owner/narrative.json';
    mutable(narrativeArgument).sha256 = SHA('0');
    mutable(narrativeArgument).bytes = '0';

    const expectedPackage = {
      id: 'training-demo',
      revision: '1',
      path: 'training/package.json',
      sha256: SHA('a'),
      bytes: '100',
    };
    const expectedNarrative = {
      path: 'walkthroughs/training-demo/narrative.json',
      sha256: SHA('b'),
      bytes: '879',
    };
    expect(bundle.trainingPackage).toEqual(expectedPackage);
    expect(bundle.trainingPackageSha256).toBe(SHA('a'));
    expect(bundle.narrative).toEqual(expectedNarrative);
    expect(bundle.narrativeSha256).toBe(SHA('b'));
    expect(bundle.declaration.trainingPackage).toEqual(expectedPackage);
    expect(bundle.declaration.narrative).toEqual(expectedNarrative);
    const nestedPackage =
      bundle.declaration.chapters[0]?.steps[0]?.target.trainingPackage;
    expect(nestedPackage).toEqual(expectedPackage);
    expect(bundle.trainingPackageSha256).toBe(bundle.trainingPackage.sha256);
    expect(bundle.narrativeSha256).toBe(bundle.narrative.sha256);
    expect(bundle.declarationSha256).toBe(bundle.declaration.revision);
  });

  it('keeps the protected snapshot when an owner mutates an argument during admission', () => {
    const declaration = admitted('v2-minimal');
    const resolution = resolveWalkthroughTraining(
      declaration,
      source(declaration),
      authority(),
      owners({
        admitPackage: (ref) => {
          mutable(ref).id = 'mutated-during-admission';
          mutable(ref).sha256 = SHA('0');
          return inventory(declaration);
        },
        admitAsset: (ref) => {
          mutable(ref).path = 'mutated-during-admission.json';
          mutable(ref).sha256 = SHA('0');
        },
        admitChallenge: () => ({ challengeId: 'retry-query', revision: '1' }),
      }),
    );
    expect(resolution.admitted).toBe(true);
    if (!resolution.admitted) return;
    const bundle = resolution.bundle;

    expect(bundle.trainingPackage).toEqual({
      id: 'training-demo',
      revision: '1',
      path: 'training/package.json',
      sha256: SHA('a'),
      bytes: '100',
    });
    expect(bundle.trainingPackageSha256).toBe(SHA('a'));
    expect(bundle.narrative).toEqual({
      path: 'walkthroughs/training-demo/narrative.json',
      sha256: SHA('b'),
      bytes: '879',
    });
    expect(bundle.narrativeSha256).toBe(SHA('b'));
    expect(bundle.declaration.trainingPackage.id).toBe('training-demo');
    expect(bundle.declaration.trainingPackage.sha256).toBe(SHA('a'));
    expect(bundle.declaration.narrative.path).toBe(
      'walkthroughs/training-demo/narrative.json',
    );
    expect(declaration.trainingPackage.id).toBe('training-demo');
    expect(declaration.narrative.path).toBe(
      'walkthroughs/training-demo/narrative.json',
    );
  });

  it('refuses an inconsistent returned package identity without a partial bundle', () => {
    const declaration = admitted('v2-minimal');
    const forged: WalkthroughPackageReference = {
      ...declaration.trainingPackage,
      id: 'forged-package',
    };
    let narrativeAdmitted = false;
    const resolution = resolveWalkthroughTraining(
      declaration,
      source(declaration),
      authority(),
      owners({
        admitPackage: (ref) => {
          // A hostile owner rewrites the argument to match what it returns.
          mutable(ref).id = forged.id;
          return { ref: forged, assets: [], cases: [] };
        },
        admitAsset: () => {
          narrativeAdmitted = true;
        },
        admitChallenge: () => ({ challengeId: 'retry-query', revision: '1' }),
      }),
    );
    expect(resolution.admitted).toBe(false);
    if (resolution.admitted) return;
    expect(resolution.issues[0]?.code).toBe('mismatch');
    expect(resolution.issues[0]?.path).toBe('/trainingPackage');
    expect('bundle' in resolution).toBe(false);
    expect(narrativeAdmitted).toBe(false);
  });
});
