import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The exact Core revision whose narrative corpus bytes are copied below. */
export const WALKTHROUGH_NARRATIVE_PARITY_CORE_COMMIT =
  '6697f2190ba8d16ec1cc7083bf3035d6664bee6a';

export const WALKTHROUGH_NARRATIVE_PARITY_SOURCE_PREFIX =
  'pkg/walkthrough/testdata/';

export const WALKTHROUGH_NARRATIVE_PARITY_ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'core-narrative-6697f21',
);

export interface WalkthroughNarrativeCorpusIssue {
  readonly code: string;
  readonly path: string;
}

export interface WalkthroughNarrativeCorpusWant {
  readonly accepted: boolean;
  readonly digest: string;
  readonly definition?: Record<string, unknown>;
  readonly selection?: Record<string, unknown>;
  readonly admission?: Record<string, unknown>;
  readonly issues?: readonly WalkthroughNarrativeCorpusIssue[];
}

export interface WalkthroughNarrativeCorpusVector {
  readonly id: string;
  readonly description: string;
  readonly operation: string;
  readonly inputFile: string;
  readonly want: WalkthroughNarrativeCorpusWant;
}

export interface WalkthroughNarrativeCorpus {
  readonly corpusVersion: string;
  readonly vectors: readonly WalkthroughNarrativeCorpusVector[];
}

export interface WalkthroughNarrativeProvenance {
  readonly corpusVersion: string;
  readonly baseCorpusVersion: string;
  readonly baseCorpusSha256: string;
  readonly corpusSha256: string;
  readonly files: Readonly<Record<string, string>>;
}

export function readNarrativeCorpus(): WalkthroughNarrativeCorpus {
  return JSON.parse(
    readFileSync(join(WALKTHROUGH_NARRATIVE_PARITY_ROOT, 'corpus-v3.json'), 'utf8'),
  ) as WalkthroughNarrativeCorpus;
}

export function readNarrativeProvenance(): WalkthroughNarrativeProvenance {
  return JSON.parse(
    readFileSync(
      join(WALKTHROUGH_NARRATIVE_PARITY_ROOT, 'provenance-v3.json'),
      'utf8',
    ),
  ) as WalkthroughNarrativeProvenance;
}

export function readNarrativeBytes(relativePath: string): Uint8Array {
  return new Uint8Array(
    readFileSync(
      join(WALKTHROUGH_NARRATIVE_PARITY_ROOT, ...relativePath.split('/')),
    ),
  );
}

export function sha256NarrativeFile(relativePath: string): string {
  return createHash('sha256')
    .update(
      readFileSync(
        join(WALKTHROUGH_NARRATIVE_PARITY_ROOT, ...relativePath.split('/')),
      ),
    )
    .digest('hex');
}

export function sha256NarrativeBytes(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}
