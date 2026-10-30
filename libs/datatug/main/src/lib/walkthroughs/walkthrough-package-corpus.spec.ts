import { describe, expect, it } from 'vitest';
import {
  admitTrainingPackage,
  projectTrainingPackage,
  trustedNarrativeInventory,
  trustedPackageInventory,
} from './walkthrough-package';
import type {
  WalkthroughTrainingPackageBinding,
  WalkthroughTrainingPackageInput,
} from './walkthrough-package';
import {
  PACKAGE_PARITY_CORE_COMMIT,
  PACKAGE_PARITY_PINNED_HASHES,
  PACKAGE_PARITY_SOURCE_PREFIX,
  goCanonicalJson,
  packageCaseFiles,
  readPackageCaseFile,
  readPackageCorpus,
  readPackageProvenance,
  readPackageRootFile,
  sha256PackageBytes,
  sha256PackageFile,
} from './walkthrough-package-parity.spec-helper';
import type { PackageCorpusVector } from './walkthrough-package-parity.spec-helper';

function inputFor(vector: PackageCorpusVector): WalkthroughTrainingPackageInput {
  const indexBytes = readPackageCaseFile(vector.directory, vector.indexPath);
  expect(sha256PackageBytes(indexBytes), vector.id).toBe(
    vector.reference.sha256,
  );
  expect(String(indexBytes.byteLength), vector.id).toBe(vector.reference.bytes);
  const assets = packageCaseFiles(vector.directory)
    .filter((relativePath) => relativePath !== vector.indexPath)
    .map((relativePath) => ({
      path: relativePath,
      bytes: readPackageCaseFile(vector.directory, relativePath),
    }));
  const binding: WalkthroughTrainingPackageBinding = {
    // Core models an empty witness project as a missing resolved identity.
    ...(vector.binding.project === ''
      ? {}
      : { project: { ownerOpaque: vector.binding.project } }),
    contentPin:
      vector.binding.contentPin.kind === 'git'
        ? { kind: 'git', commit: vector.binding.contentPin.commit ?? '' }
        : {
            kind: 'digest',
            sha256: vector.binding.contentPin.sha256 ?? '',
          },
    declarationSha256: vector.binding.declarationSha256,
    narrativeSha256: vector.binding.narrativeSha256,
    packageSha256: vector.binding.packageSha256,
    scenarioId: vector.binding.scenarioId,
    scenarioRevision: vector.binding.scenarioRevision,
  };
  return {
    reference: {
      id: vector.reference.id,
      revision: vector.reference.revision,
      path: vector.reference.path,
      sha256: vector.reference.sha256,
      bytes: vector.reference.bytes,
    },
    indexBytes,
    assets,
    binding,
  };
}

describe('training package inventory corpus', () => {
  it('pins the byte-identical landed Core corpus', () => {
    expect(PACKAGE_PARITY_CORE_COMMIT).toMatch(/^[0-9a-f]{40}$/u);
    expect(PACKAGE_PARITY_SOURCE_PREFIX).toBe(
      'pkg/walkthrough/testdata/package-corpus-v1/',
    );
    for (const [name, expected] of Object.entries(PACKAGE_PARITY_PINNED_HASHES)) {
      expect(sha256PackageFile(name), name).toBe(expected);
    }
  });

  it('matches the committed provenance for every copied case file', () => {
    const provenance = readPackageProvenance();
    expect(provenance.corpusVersion).toBe('training-package-corpus-v1');
    expect(provenance.corpusSha256).toBe(sha256PackageFile('corpus.json'));
    expect(sha256PackageFile('generate.py')).toBe(provenance.generatorSha256);
    expect(sha256PackageFile('verify.py')).toBe(provenance.verifierSha256);
    expect(Object.keys(provenance.files).length).toBe(1860);
    expect(Object.keys(provenance.files).length).toBe(
      Object.keys(provenance.fileBytes).length,
    );
    for (const [relativePath, expected] of Object.entries(provenance.files)) {
      expect(sha256PackageFile(relativePath), relativePath).toBe(expected);
      expect(readPackageRootFile(relativePath).byteLength, relativePath).toBe(
        provenance.fileBytes[relativePath],
      );
    }
  });

  it('declares a nonempty, unique vector inventory', () => {
    const corpus = readPackageCorpus();
    expect(corpus.corpusVersion).toBe('training-package-corpus-v1');
    expect(corpus.vectors.length).toBe(198);
    const ids = corpus.vectors.map((vector) => vector.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const vector of corpus.vectors) {
      expect(vector.id).not.toBe('');
      expect(vector.description).not.toBe('');
      expect(vector.directory).not.toBe('');
      expect(vector.indexPath).not.toBe('');
    }
  });

  it('matches every admitted projection and every refusal independently', () => {
    const corpus = readPackageCorpus();
    let admitted = 0;
    let newer = 0;
    let refused = 0;
    for (const vector of corpus.vectors) {
      const result = admitTrainingPackage(inputFor(vector));
      expect(result.admitted, vector.id).toBe(vector.want.admitted);
      expect(result.newerClient, vector.id).toBe(
        vector.want.newerClient === true,
      );
      if (vector.want.admitted) {
        admitted += 1;
        expect(result.issues, vector.id).toEqual([]);
        expect(result.package, vector.id).toBeDefined();
        const snapshot = result.package;
        if (snapshot === undefined) continue;
        const projection = projectTrainingPackage(snapshot);
        if (vector.want.definition !== undefined) {
          expect(projection, vector.id).toEqual(vector.want.definition);
        }
        if (vector.want.definitionSha256 !== undefined) {
          expect(
            sha256PackageBytes(
              new TextEncoder().encode(goCanonicalJson(projection)),
            ),
            `${vector.id} definition sha256`,
          ).toBe(vector.want.definitionSha256);
        }
        continue;
      }
      expect(result.package, vector.id).toBeUndefined();
      if (vector.want.newerClient === true) {
        newer += 1;
        expect(result.issues, vector.id).toEqual([]);
        continue;
      }
      refused += 1;
      expect(
        result.issues.map((issue) => ({
          code: issue.code,
          path: issue.path,
        })),
        vector.id,
      ).toEqual(vector.want.issues ?? []);
    }
    expect(admitted).toBe(21);
    expect(newer).toBe(1);
    expect(refused).toBe(176);
    // 198 vectors, each read from disk and admitted through the production admission path, which checks each pinned
    // reference's bytes with the pure-JS SHA-256 (walkthrough-digest.ts) by design: about 1 s on a workstation, 4.6 s for the
    // whole file on a 2-vCPU CI runner, and over Vitest's default 5 s for this test alone under runner load. The work is
    // the parity check itself (no repeated reads or hashing to drop), so the budget is explicit instead.
  }, 30_000);

  it('exposes the accepted trusted port shapes from an admitted snapshot', () => {
    const corpus = readPackageCorpus();
    const full = corpus.vectors.find((vector) => vector.id === 'full');
    expect(full).toBeDefined();
    if (full === undefined) return;
    const result = admitTrainingPackage(inputFor(full));
    expect(result.admitted).toBe(true);
    const snapshot = result.package;
    expect(snapshot).toBeDefined();
    if (snapshot === undefined) return;
    const inventory = trustedPackageInventory(snapshot);
    expect(inventory.ref).toEqual(snapshot.reference);
    expect(inventory.assets.length).toBe(snapshot.assets.length);
    expect(inventory.cases).toEqual(snapshot.cases.map((item) => item.id));
    const narrative = trustedNarrativeInventory(snapshot);
    expect(narrative.binding.declarationSha256).toBe(
      snapshot.binding.declarationSha256,
    );
    expect(narrative.binding.project).toBe(snapshot.binding.project);
    expect(narrative.assets.length).toBe(snapshot.assets.length);
    expect(narrative.checks).toEqual(snapshot.checks.map((item) => item.id));
  });

  it('isolates an admitted snapshot from caller bytes and returned views', () => {
    const corpus = readPackageCorpus();
    const full = corpus.vectors.find((vector) => vector.id === 'full');
    if (full === undefined) throw new Error('missing full vector');
    const input = inputFor(full);
    const result = admitTrainingPackage(input);
    expect(result.admitted).toBe(true);
    const snapshot = result.package;
    if (snapshot === undefined) throw new Error('missing snapshot');
    const before = goCanonicalJson(projectTrainingPackage(snapshot));
    const trustedBefore = goCanonicalJson(trustedPackageInventory(snapshot));
    const narrativeBefore = goCanonicalJson(trustedNarrativeInventory(snapshot));

    input.indexBytes.fill(0x78);
    for (const asset of input.assets) asset.bytes.fill(0x79);
    expect(goCanonicalJson(projectTrainingPackage(snapshot))).toBe(before);

    const projection = projectTrainingPackage(snapshot);
    projection['id'] = 'mutated';
    const assets = projection['assets'] as Record<string, unknown>[];
    const first = assets[0];
    if (first !== undefined) first['kind'] = 'mutated';
    const codecs = projection['codecs'] as Record<string, unknown>[];
    const firstCodec = codecs[0];
    if (firstCodec !== undefined) firstCodec['text'] = 'mutated';
    const trusted = trustedPackageInventory(snapshot);
    Object.assign(trusted.assets[0] ?? {}, { path: 'mutated' });
    const narrative = trustedNarrativeInventory(snapshot);
    Object.assign(narrative.assets[0] ?? {}, { assetId: 'mutated' });

    expect(goCanonicalJson(projectTrainingPackage(snapshot))).toBe(before);
    expect(goCanonicalJson(trustedPackageInventory(snapshot))).toBe(
      trustedBefore,
    );
    expect(goCanonicalJson(trustedNarrativeInventory(snapshot))).toBe(
      narrativeBefore,
    );
  });
});
