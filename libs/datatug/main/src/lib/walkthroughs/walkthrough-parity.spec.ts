import { walkthroughProjection } from './walkthrough-contract';
import { parseWalkthroughDeclaration } from './walkthrough-declaration';
import {
  WALKTHROUGH_PARITY_CORE_COMMIT,
  WALKTHROUGH_PARITY_SOURCE_PREFIX,
  readWalkthroughCorpus,
  readWalkthroughDeclarationBytes,
  readWalkthroughProvenance,
  sha256Bytes,
  sha256File,
} from './walkthrough-parity.spec-helper';

describe('walkthrough /1 shared conformance corpus', () => {
  it('pins byte-identical Core fixture provenance', () => {
    expect(WALKTHROUGH_PARITY_CORE_COMMIT).toMatch(/^[0-9a-f]{40}$/u);
    expect(WALKTHROUGH_PARITY_SOURCE_PREFIX).toBe('pkg/walkthrough/testdata/');
    const provenance = readWalkthroughProvenance();
    expect(provenance.corpusVersion).toBe('walkthrough-contracts-v1');
    expect(provenance.corpusSha256).toBe(sha256File('corpus.json'));
    expect(Object.keys(provenance.files).length).toBeGreaterThan(0);
    for (const [relativePath, expected] of Object.entries(provenance.files)) {
      expect(sha256File(relativePath), relativePath).toBe(expected);
    }
  });

  it('declares a nonempty, unique vector inventory', () => {
    const corpus = readWalkthroughCorpus();
    expect(corpus.corpusVersion).toBe('walkthrough-contracts-v1');
    expect(corpus.vectors.length).toBeGreaterThan(0);
    const ids = corpus.vectors.map((vector) => vector.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const vector of corpus.vectors) {
      expect(vector.id).not.toBe('');
      expect(vector.description).not.toBe('');
      expect(vector.operation).toBe('declaration');
      expect(vector.inputFile).not.toBe('');
      expect(vector.directoryId).not.toBe('');
    }
  });

  it('matches every shared vector independently', () => {
    const corpus = readWalkthroughCorpus();
    for (const vector of corpus.vectors) {
      const bytes = readWalkthroughDeclarationBytes(vector.inputFile);
      const result = parseWalkthroughDeclaration(vector.directoryId, bytes);
      expect(result.digest, vector.id).toBe(sha256Bytes(bytes));
      expect(result.digest, vector.id).toBe(vector.want.digest);
      expect(result.accepted, vector.id).toBe(vector.want.accepted);
      expect(result.newerClient, vector.id).toBe(vector.want.newerClient);

      if (vector.want.accepted) {
        expect(result.definition, vector.id).toBeDefined();
        expect(result.issues, vector.id).toEqual([]);
        const definition = result.definition;
        expect(definition, vector.id).toBeDefined();
        if (definition === undefined) continue;
        expect(
          walkthroughProjection(definition),
          vector.id,
        ).toEqual(vector.want.definition);
        continue;
      }

      expect(result.definition, vector.id).toBeUndefined();
      if (vector.want.newerClient) {
        expect(result.issues, vector.id).toEqual([]);
        continue;
      }
      expect(
        result.issues.map((issue) => ({
          code: issue.code,
          path: issue.path,
        })),
        vector.id,
      ).toEqual(vector.want.issues);
    }
  });
});
