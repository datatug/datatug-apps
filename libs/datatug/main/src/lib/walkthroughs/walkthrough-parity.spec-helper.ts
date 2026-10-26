import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The exact Core revision whose ordinary /1 corpus bytes are copied below. */
export const WALKTHROUGH_PARITY_CORE_COMMIT =
  '73db604504fae84905ff3b1ce38944fffd490bf4';

export const WALKTHROUGH_PARITY_SOURCE_PREFIX = 'pkg/walkthrough/testdata/';

export const WALKTHROUGH_PARITY_ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'core-73db604',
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
