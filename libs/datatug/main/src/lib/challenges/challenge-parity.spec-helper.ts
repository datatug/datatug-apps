import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  ChallengeManifest,
  ChallengeTableState,
} from './challenge-contract';
import type {
  ChallengeObservation,
  ChallengeRecordset,
} from './challenge-grade';

/** The exact Core revision whose manifest/golden bytes are copied below. */
export const CHALLENGE_PARITY_CORE_COMMIT =
  '0f250aa56cb6187a9ef625d83c9181ab06be4b9f';

export const CHALLENGE_PARITY_ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'core-0f250aa',
);

/** The exact public revision copied from the sibling demo-project. */
export const CHALLENGE_PUBLIC_ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'public-demo-delete-duplicates',
);

export const CHALLENGE_PUBLIC_PROJECT_COMMIT =
  '2367ff86532b01bb2309a5b5b6e79713446e4862';
export const CHALLENGE_PUBLIC_CHALLENGE_ID = 'delete-duplicates';

export type ChallengeGoldenKind = 'sql' | 'check-observation';

export interface ChallengeGoldenObservation {
  readonly fixture: string;
  readonly fixtureSha256: string;
  readonly runs: number;
  readonly tables?: readonly ChallengeTableState[];
  readonly onceTables?: readonly ChallengeTableState[];
  readonly rows?: ChallengeRecordset;
}

export interface ChallengeGoldenAnswer {
  readonly id: string;
  readonly kind: ChallengeGoldenKind;
  readonly sql?: string;
  readonly fixtures: readonly ChallengeGoldenObservation[];
}

export interface ChallengeGoldenFile {
  readonly generatedWith: Readonly<Record<string, string>>;
  readonly challenge: string;
  readonly revision: number;
  readonly answers: readonly ChallengeGoldenAnswer[];
}

export function readChallengeManifestBytes(
  challengeId: string,
): Uint8Array {
  return new Uint8Array(
    readFileSync(
      join(CHALLENGE_PARITY_ROOT, 'challenges', challengeId, '1.json'),
    ),
  );
}

export function readChallengeFixtures(
  challengeId: string,
): Record<string, Uint8Array> {
  const directory = join(CHALLENGE_PARITY_ROOT, 'fixtures', challengeId);
  const fixtures: Record<string, Uint8Array> = {};
  for (const entry of readdirSync(directory)) {
    if (!entry.endsWith('.db')) continue;
    fixtures[entry.slice(0, -3)] = new Uint8Array(
      readFileSync(join(directory, entry)),
    );
  }
  return fixtures;
}

export function readPublicManifestBytes(): Uint8Array {
  return new Uint8Array(
    readFileSync(
      join(
        CHALLENGE_PUBLIC_ROOT,
        'challenges',
        CHALLENGE_PUBLIC_CHALLENGE_ID,
        '1.json',
      ),
    ),
  );
}

export function readPublicFixtures(): Record<string, Uint8Array> {
  const directory = join(CHALLENGE_PUBLIC_ROOT, 'fixtures');
  const fixtures: Record<string, Uint8Array> = {};
  for (const entry of readdirSync(directory)) {
    if (!entry.endsWith('.db')) continue;
    fixtures[entry.slice(0, -3)] = new Uint8Array(
      readFileSync(join(directory, entry)),
    );
  }
  return fixtures;
}

export interface ChallengeDigestGolden {
  readonly id: string;
  readonly digest: string;
}

export interface ChallengeDigestGoldenFile {
  readonly generatedWith: Readonly<Record<string, string>>;
  readonly entries: readonly ChallengeDigestGolden[];
}

export function readChallengeDigestGoldens(): ChallengeDigestGoldenFile {
  return JSON.parse(
    readFileSync(join(CHALLENGE_PARITY_ROOT, 'digest-goldens.json'), 'utf8'),
  ) as ChallengeDigestGoldenFile;
}

export interface ChallengeGradingVector {
  readonly id: string;
  readonly description: string;
  readonly options: {
    readonly ordering: string;
    readonly requireColumnNames?: boolean;
    readonly numericTolerance?: string;
  };
  readonly expected: {
    readonly columns: readonly { readonly name: string; readonly type: string }[];
    readonly rows: readonly (readonly unknown[])[];
  };
  readonly observed: {
    readonly columns: readonly { readonly name: string; readonly type: string }[];
    readonly rows: readonly (readonly unknown[])[];
  };
  readonly want: {
    readonly match: boolean;
    readonly problem?: string;
    readonly missing?: number;
    readonly unexpected?: number;
  };
}

export interface ChallengeGradingVectorFile {
  readonly gradingVersion: string;
  readonly vectors: readonly ChallengeGradingVector[];
}

export function readChallengeGradingVectors(): ChallengeGradingVectorFile {
  return JSON.parse(
    readFileSync(join(CHALLENGE_PARITY_ROOT, 'grading-vectors.json'), 'utf8'),
  ) as ChallengeGradingVectorFile;
}

/**
 * The Core commit that made the bounded row-feedback metadata authoritative.
 * Its fixture is copied byte-for-byte below (see {@link CHALLENGE_FEEDBACK_FIXTURE_SHA256}).
 */
export const CHALLENGE_FEEDBACK_CORE_COMMIT =
  '8238a2aacdf837500f9da69f89204051b6cbe8db';
export const CHALLENGE_FEEDBACK_FIXTURE_SHA256 =
  '3420382fdcdcf2e127ee9bbdb8fdefeb8ee67cdf365417273487729219ae3a88';

const CHALLENGE_FEEDBACK_ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  'fixtures',
  'core-8238a2a',
);

export const CHALLENGE_FEEDBACK_FIXTURE_PATH = join(
  CHALLENGE_FEEDBACK_ROOT,
  'feedback-vectors.json',
);

export interface ChallengeFeedbackVectorWant {
  readonly match: boolean;
  readonly problem?: string;
  readonly missing?: number;
  readonly unexpected?: number;
  readonly examples?: readonly string[];
}

export interface ChallengeFeedbackVector {
  readonly id: string;
  readonly description: string;
  readonly options: ChallengeGradingVector['options'];
  readonly expected: ChallengeGradingVector['expected'];
  readonly observed: ChallengeGradingVector['observed'];
  readonly want: ChallengeFeedbackVectorWant;
}

export interface ChallengeFeedbackVectorFile {
  readonly gradingVersion: string;
  readonly vectors: readonly ChallengeFeedbackVector[];
}

export function readChallengeFeedbackVectors(): ChallengeFeedbackVectorFile {
  return JSON.parse(
    readFileSync(CHALLENGE_FEEDBACK_FIXTURE_PATH, 'utf8'),
  ) as ChallengeFeedbackVectorFile;
}

export function readChallengeGolden(
  challengeId: string,
): ChallengeGoldenFile {
  return JSON.parse(
    readFileSync(
      join(CHALLENGE_PARITY_ROOT, 'goldens', `${challengeId}.json`),
      'utf8',
    ),
  ) as ChallengeGoldenFile;
}

export function goldenObservations(
  manifest: ChallengeManifest,
  answer: ChallengeGoldenAnswer,
): Record<string, ChallengeObservation> {
  const pins = new Map(
    manifest.fixtureSuite.fixtures.map((fixture) => [fixture.id, fixture]),
  );
  const observations: Record<string, ChallengeObservation> = {};
  for (const fixture of answer.fixtures) {
    const pin = pins.get(fixture.fixture);
    observations[fixture.fixture] = {
      ...(fixture.rows === undefined ? {} : { rows: fixture.rows }),
      ...(fixture.tables === undefined ? {} : { tables: fixture.tables }),
      ...(fixture.onceTables === undefined
        ? {}
        : { onceTables: fixture.onceTables }),
      runs: pin?.runs ?? fixture.runs,
    };
  }
  return observations;
}

export function goldenAnswer(
  golden: ChallengeGoldenFile,
  id: string,
): ChallengeGoldenAnswer {
  const answer = golden.answers.find((entry) => entry.id === id);
  if (answer === undefined) {
    throw new Error(`golden answer "${id}" is missing`);
  }
  return answer;
}
