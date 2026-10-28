import { walkthroughTrainingProjection } from './walkthrough-contract';
import { parseWalkthroughTrainingDeclaration } from './walkthrough-declaration';
import {
  parseWalkthroughCheckpointEnvelope,
  parseWalkthroughStoryRegistryEntry,
  projectWalkthroughEnvelopeDraft,
  projectWalkthroughStoryRegistryEntry,
} from './walkthrough-envelope';
import {
  WALKTHROUGH_PARITY_SOURCE_PREFIX,
  WALKTHROUGH_TRAINING_PARITY_CORE_COMMIT,
  readWalkthroughTrainingCorpus,
  readWalkthroughTrainingDeclarationBytes,
  readWalkthroughTrainingProvenance,
  sha256Bytes,
  sha256File,
  sha256TrainingFile,
} from './walkthrough-parity.spec-helper';
import type { WalkthroughCorpusVector } from './walkthrough-parity.spec-helper';

function issuesOf(issues: readonly { code: string; path: string }[]) {
  return issues.map((issue) => ({ code: issue.code, path: issue.path }));
}

function assertTrainingDeclarationVector(
  vector: WalkthroughCorpusVector,
  bytes: Uint8Array,
): void {
  const result = parseWalkthroughTrainingDeclaration(
    vector.directoryId,
    bytes,
  );
  expect(result.digest, vector.id).toBe(sha256Bytes(bytes));
  expect(result.digest, vector.id).toBe(vector.want.digest);
  expect(result.accepted, vector.id).toBe(vector.want.accepted);
  expect(result.newerClient, vector.id).toBe(vector.want.newerClient);
  if (vector.want.accepted) {
    const definition = result.definition;
    expect(definition, vector.id).toBeDefined();
    expect(result.issues, vector.id).toEqual([]);
    if (definition === undefined) return;
    expect(walkthroughTrainingProjection(definition), vector.id).toEqual(
      vector.want.definition,
    );
    return;
  }
  expect(result.definition, vector.id).toBeUndefined();
  if (vector.want.newerClient) {
    expect(result.issues, vector.id).toEqual([]);
    return;
  }
  expect(issuesOf(result.issues), vector.id).toEqual(vector.want.issues);
}

function assertEnvelopeVector(
  vector: WalkthroughCorpusVector,
  bytes: Uint8Array,
): void {
  const result = parseWalkthroughCheckpointEnvelope(bytes);
  if (vector.want.accepted) {
    expect(result.draft, vector.id).toBeDefined();
    expect(result.issues, vector.id).toEqual([]);
    if (result.draft === undefined) return;
    expect(projectWalkthroughEnvelopeDraft(result.draft), vector.id).toEqual(
      vector.want.definition,
    );
    return;
  }
  expect(result.draft, vector.id).toBeUndefined();
  expect(issuesOf(result.issues), vector.id).toEqual(vector.want.issues);
}

function assertRegistryVector(
  vector: WalkthroughCorpusVector,
  bytes: Uint8Array,
): void {
  const result = parseWalkthroughStoryRegistryEntry(bytes);
  if (vector.want.accepted) {
    expect(result.entry, vector.id).toBeDefined();
    expect(result.issues, vector.id).toEqual([]);
    if (result.entry === undefined) return;
    expect(projectWalkthroughStoryRegistryEntry(result.entry), vector.id).toEqual(
      vector.want.definition,
    );
    return;
  }
  expect(result.entry, vector.id).toBeUndefined();
  expect(issuesOf(result.issues), vector.id).toEqual(vector.want.issues);
}

describe('walkthrough /2 training conformance corpus', () => {
  it('pins byte-identical Core training fixture provenance', () => {
    expect(WALKTHROUGH_TRAINING_PARITY_CORE_COMMIT).toMatch(/^[0-9a-f]{40}$/u);
    expect(WALKTHROUGH_PARITY_SOURCE_PREFIX).toBe('pkg/walkthrough/testdata/');
    const provenance = readWalkthroughTrainingProvenance();
    expect(provenance.corpusVersion).toBe('walkthrough-contracts-v2');
    expect(provenance.baseCorpusVersion).toBe('walkthrough-contracts-v1');
    expect(provenance.corpusSha256).toBe(sha256TrainingFile('corpus-v2.json'));
    // The unchanged /1 corpus keeps its own original provenance.
    expect(provenance.baseCorpusSha256).toBe(sha256File('corpus.json'));
    expect(Object.keys(provenance.files).length).toBeGreaterThan(0);
    for (const [relativePath, expected] of Object.entries(provenance.files)) {
      expect(sha256TrainingFile(relativePath), relativePath).toBe(expected);
    }
  });

  it('declares a nonempty, unique, entrypoint-aware vector inventory', () => {
    const corpus = readWalkthroughTrainingCorpus();
    expect(corpus.corpusVersion).toBe('walkthrough-contracts-v2');
    expect(corpus.vectors.length).toBeGreaterThan(0);
    const ids = corpus.vectors.map((vector) => vector.id);
    expect(new Set(ids).size).toBe(ids.length);
    const operations = new Set<string>();
    for (const vector of corpus.vectors) {
      expect(vector.id).not.toBe('');
      expect(vector.description).not.toBe('');
      expect(vector.inputFile).not.toBe('');
      operations.add(vector.operation);
      if (vector.operation === 'training-declaration') {
        expect(vector.directoryId).not.toBe('');
      } else {
        expect(['checkpoint-envelope', 'story-registry-entry']).toContain(
          vector.operation,
        );
        expect(vector.directoryId).toBe('');
      }
    }
    expect(operations.has('training-declaration')).toBe(true);
    expect(operations.has('checkpoint-envelope')).toBe(true);
    expect(operations.has('story-registry-entry')).toBe(true);
  });

  it('matches every shared training vector independently', () => {
    const corpus = readWalkthroughTrainingCorpus();
    for (const vector of corpus.vectors) {
      const bytes = readWalkthroughTrainingDeclarationBytes(vector.inputFile);
      expect(sha256Bytes(bytes), vector.id).toBe(vector.want.digest);
      switch (vector.operation) {
        case 'training-declaration':
          assertTrainingDeclarationVector(vector, bytes);
          break;
        case 'checkpoint-envelope':
          assertEnvelopeVector(vector, bytes);
          break;
        case 'story-registry-entry':
          assertRegistryVector(vector, bytes);
          break;
        default:
          throw new Error(`unknown corpus operation ${vector.operation}`);
      }
    }
  });
});
