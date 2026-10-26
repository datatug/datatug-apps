import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The exact Core revision whose ordinary /1 corpus bytes are copied below. */
export const WALKTHROUGH_PARITY_CORE_COMMIT =
  '704501dd1b46b2da330574b6bf8aa53a07a25a4d';

/** The exact Core revision whose /2 training corpus bytes are copied below. */
export const WALKTHROUGH_TRAINING_PARITY_CORE_COMMIT =
  '943053767769e9b44dda9eb701bd25703b03a574';

export const WALKTHROUGH_PARITY_SOURCE_PREFIX = 'pkg/walkthrough/testdata/';

export const WALKTHROUGH_PARITY_ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'core-704501d',
);

export const WALKTHROUGH_TRAINING_PARITY_ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'core-9430537',
);

export interface WalkthroughCorpusIssue {
  readonly code: string;
  readonly path: string;
}

export interface WalkthroughCorpusWant {
  readonly accepted: boolean;
  readonly newerClient: boolean;
  readonly digest: string;
  readonly definition?: Record<string, unknown>;
  readonly issues?: readonly WalkthroughCorpusIssue[];
}

export interface WalkthroughCorpusVector {
  readonly id: string;
  readonly description: string;
  readonly operation: string;
  readonly inputFile: string;
  readonly directoryId: string;
  readonly want: WalkthroughCorpusWant;
}

export interface WalkthroughCorpus {
  readonly corpusVersion: string;
  readonly vectors: readonly WalkthroughCorpusVector[];
}

export interface WalkthroughProvenance {
  readonly corpusVersion: string;
  readonly corpusSha256: string;
  readonly files: Readonly<Record<string, string>>;
}

export function readWalkthroughCorpus(): WalkthroughCorpus {
  return JSON.parse(
    readFileSync(join(WALKTHROUGH_PARITY_ROOT, 'corpus.json'), 'utf8'),
  ) as WalkthroughCorpus;
}

export function readWalkthroughProvenance(): WalkthroughProvenance {
  return JSON.parse(
    readFileSync(join(WALKTHROUGH_PARITY_ROOT, 'provenance.json'), 'utf8'),
  ) as WalkthroughProvenance;
}

export function readWalkthroughDeclarationBytes(
  relativePath: string,
): Uint8Array {
  return new Uint8Array(
    readFileSync(join(WALKTHROUGH_PARITY_ROOT, ...relativePath.split('/'))),
  );
}

export function sha256File(relativePath: string): string {
  return createHash('sha256')
    .update(readFileSync(join(WALKTHROUGH_PARITY_ROOT, ...relativePath.split('/'))))
    .digest('hex');
}

export function sha256Bytes(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export interface WalkthroughTrainingProvenance extends WalkthroughProvenance {
  readonly baseCorpusVersion: string;
  readonly baseCorpusSha256: string;
}

export function readWalkthroughTrainingCorpus(): WalkthroughCorpus {
  return JSON.parse(
    readFileSync(join(WALKTHROUGH_TRAINING_PARITY_ROOT, 'corpus-v2.json'), 'utf8'),
  ) as WalkthroughCorpus;
}

export function readWalkthroughTrainingProvenance(): WalkthroughTrainingProvenance {
  return JSON.parse(
    readFileSync(
      join(WALKTHROUGH_TRAINING_PARITY_ROOT, 'provenance-v2.json'),
      'utf8',
    ),
  ) as WalkthroughTrainingProvenance;
}

export function readWalkthroughTrainingDeclarationBytes(
  relativePath: string,
): Uint8Array {
  return new Uint8Array(
    readFileSync(
      join(WALKTHROUGH_TRAINING_PARITY_ROOT, ...relativePath.split('/')),
    ),
  );
}

export function sha256TrainingFile(relativePath: string): string {
  return createHash('sha256')
    .update(
      readFileSync(
        join(WALKTHROUGH_TRAINING_PARITY_ROOT, ...relativePath.split('/')),
      ),
    )
    .digest('hex');
}
