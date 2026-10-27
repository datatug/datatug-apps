import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * The synthetic TEST project of the focused `/2` challenge loop.
 *
 * The challenge bytes themselves are the real published delete-duplicates
 * revision (manifest and all nine SQLite fixtures, copied byte-for-byte from
 * the lane's pinned checkout). Only their location is package-authored: the
 * manifest lives at `training/actual-challenge.json` and each fixture at
 * `training/fixtures/<fixtureId>.db`, exactly as the training package declares.
 * The canonical `challenges/delete-duplicates` folder is removed from the
 * scratch clone, so a canonical-path fallback cannot accidentally succeed.
 *
 * Everything else (declaration, package index, narrative and catalogue) is
 * authored here and its SHA-256/length pins are computed from the exact bytes
 * written to the clone. No engine pin, manifest byte, fixture byte or grading
 * rule is changed.
 */

export const DEMO_REPO = 'datatug/datatug-demo-project';
export const DEMO_FOLDER = 'demo-project-1';
export const TRAINING_WALKTHROUGH_ID = 'dedup-loop';
export const TRAINING_CHAPTER_ID = 'clean-duplicates';
export const TRAINING_FOLLOW_CHAPTER_ID = 'follow-up';
export const TRAINING_PACKAGE_ID = 'training-loop';
export const TRAINING_PACKAGE_REVISION = 1;
export const CHALLENGE_ID = 'delete-duplicates';
export const CHALLENGE_REVISION = 1;
export const DECLARED_MANIFEST_PATH = 'training/actual-challenge.json';
export const DECLARED_FIXTURE_FOLDER = 'training/fixtures';
export const PACKAGE_PATH = 'training/package.json';
export const DECLARATION_PATH = `walkthroughs/${TRAINING_WALKTHROUGH_ID}/walkthrough.json`;
export const NARRATIVE_PATH = `walkthroughs/${TRAINING_WALKTHROUGH_ID}/narrative.json`;
export const CATALOGUE_PATH = `walkthroughs/${TRAINING_WALKTHROUGH_ID}/messages.en.json`;

/** The authored explanation message the browser loop must observe. */
export const EXPLANATION_MESSAGE =
  'Duplicates must keep the lowest customer id; the corrected query passes every fixture.';

export interface TrainingLoopFixture {
  /** The scratch clone served as this repository's HEAD. */
  readonly dir: string;
  readonly commit: string;
  readonly declarationSha256: string;
  readonly packageSha256: string;
  readonly manifestSha256: string;
  readonly fixtureIds: readonly string[];
  readonly canonicalManifestPath: string;
}

const sha256 = (bytes: Buffer | string): string =>
  createHash('sha256').update(bytes).digest('hex');

const encode = (value: unknown): Buffer =>
  Buffer.from(`${JSON.stringify(value, null, 2)}\n`, 'utf8');

/** The package/declaration paths are project-folder-relative; the clone stores them under the folder. */
const repositoryPath = (relative: string): string =>
  `${DEMO_FOLDER}/${relative}`;

function write(root: string, relative: string, bytes: Buffer): void {
  const path = join(root, repositoryPath(relative));
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, bytes);
}

function assetReference(root: string, relative: string): {
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
} {
  const bytes = readFileSync(join(root, repositoryPath(relative)));
  return { path: relative, sha256: sha256(bytes), bytes: bytes.byteLength };
}

/**
 * Clones the lane's pinned checkout and authors the /2 training source there.
 * The caller owns the directory and must remove it after the run.
 */
export function createTrainingLoopCheckout(pinDir: string): TrainingLoopFixture {
  const publicRoot = join(
    pinDir,
    DEMO_FOLDER,
    'challenges',
    CHALLENGE_ID,
  );
  const canonicalManifestPath = `${DEMO_FOLDER}/challenges/${CHALLENGE_ID}/1.json`;
  const manifestBytes = readFileSync(join(publicRoot, '1.json'));
  const manifest = JSON.parse(manifestBytes.toString('utf8')) as {
    readonly challengeId: string;
    readonly revision: number;
    readonly fixtureSuite: {
      readonly fixtures: readonly {
        readonly id: string;
        readonly sha256: string;
        readonly bytes: number;
      }[];
    };
  };
  if (
    manifest.challengeId !== CHALLENGE_ID ||
    manifest.revision !== CHALLENGE_REVISION
  ) {
    throw new Error('the pinned manifest is not the expected challenge revision');
  }

  const dir = mkdtempSync(join(tmpdir(), 'datatug-training-loop-'));
  execFileSync('git', ['clone', '--quiet', '--shared', pinDir, dir]);

  // The synthetic clone must not retain the canonical challenge manifest or
  // fixture paths: the loop would only pass if the package-declared paths were
  // really used.
  rmSync(join(dir, DEMO_FOLDER, 'challenges', CHALLENGE_ID), {
    recursive: true,
    force: true,
  });

  write(dir, DECLARED_MANIFEST_PATH, manifestBytes);
  for (const fixture of manifest.fixtureSuite.fixtures) {
    write(
      dir,
      `${DECLARED_FIXTURE_FOLDER}/${fixture.id}.db`,
      readFileSync(join(publicRoot, 'fixtures', `${fixture.id}.db`)),
    );
  }

  const manifestReference = assetReference(dir, DECLARED_MANIFEST_PATH);
  if (
    manifestReference.sha256 !== sha256(manifestBytes) ||
    manifestReference.bytes !== manifestBytes.byteLength
  ) {
    throw new Error('the declared manifest bytes changed while staging');
  }
  const fixtureReferences = manifest.fixtureSuite.fixtures.map((fixture) => {
    const relative = `${DECLARED_FIXTURE_FOLDER}/${fixture.id}.db`;
    const reference = assetReference(dir, relative);
    if (
      reference.bytes !== fixture.bytes ||
      reference.sha256 !== fixture.sha256
    ) {
      throw new Error(
        `the staged fixture ${fixture.id} does not equal its published pin`,
      );
    }
    return { fixtureId: fixture.id, asset: reference };
  });

  const packageBytes = encode({
    schema: 'datatug-training-package/1',
    id: TRAINING_PACKAGE_ID,
    revision: TRAINING_PACKAGE_REVISION,
    assets: [
      {
        id: 'dedup-manifest',
        kind: 'challenge-manifest',
        mediaType: 'application/json',
        ...manifestReference,
      },
      ...fixtureReferences.map(({ fixtureId, asset }) => ({
        id: `dedup-fixture-${fixtureId}`,
        kind: 'challenge-fixture',
        mediaType: 'application/vnd.sqlite3',
        ...asset,
      })),
    ],
    fictionalActors: [{ id: 'guide', name: 'Guide' }],
    sources: [],
    cases: [],
    incidents: [],
    checks: [],
    queries: [],
    challenges: [
      {
        id: CHALLENGE_ID,
        revision: CHALLENGE_REVISION,
        manifestAssetId: 'dedup-manifest',
        fixtures: fixtureReferences.map(({ fixtureId }) => ({
          fixtureId,
          assetId: `dedup-fixture-${fixtureId}`,
        })),
      },
    ],
    proposals: [],
    presentationTargets: [],
  });
  write(dir, PACKAGE_PATH, packageBytes);

  const catalogueBytes = encode({
    schemaVersion: 1,
    locale: 'en',
    messages: {
      'loop.explanation': EXPLANATION_MESSAGE,
      'loop.prompt': 'Validate the duplicate-customer cleanup in the real editor.',
    },
  });
  write(dir, CATALOGUE_PATH, catalogueBytes);

  const narrativeBytes = encode({
    schemaVersion: 1,
    scenarioId: TRAINING_PACKAGE_ID,
    revision: TRAINING_PACKAGE_REVISION,
    locale: 'en',
    fallbackLocale: 'en',
    messageCatalogues: [
      {
        locale: 'en',
        ...assetReference(dir, CATALOGUE_PATH),
      },
    ],
    chapterRefs: [TRAINING_CHAPTER_ID, TRAINING_FOLLOW_CHAPTER_ID],
    actors: [{ id: 'guide', name: 'Guide' }],
    assets: [],
    segments: [
      {
        id: 'discussion',
        chapterId: TRAINING_CHAPTER_ID,
        stepId: 'discussion',
        eventIds: ['prompt', 'await-result', 'explain'],
        prerequisiteContextEventIds: [],
      },
    ],
    events: [
      {
        id: 'prompt',
        chapterId: TRAINING_CHAPTER_ID,
        type: 'challenge.prompt',
        payload: { stepId: 'solve' },
      },
      {
        id: 'await-result',
        chapterId: TRAINING_CHAPTER_ID,
        type: 'challenge.await_validation',
        payload: { stepId: 'solve', checkpointId: 'result' },
      },
      {
        id: 'explain',
        chapterId: TRAINING_CHAPTER_ID,
        type: 'chat.message',
        payload: {
          actorId: 'guide',
          messageKey: 'loop.explanation',
          attachmentIds: [],
        },
        presentation: {
          delayBeforeMs: 10,
          pauseAfterMs: 20,
          typingSpeed: 'fast',
          typingIndicator: true,
          transition: 'fade',
        },
      },
    ],
  });
  write(dir, NARRATIVE_PATH, narrativeBytes);

  const declarationBytes = encode({
    schema: 'datatug-walkthrough/2',
    id: TRAINING_WALKTHROUGH_ID,
    version: 1,
    title: 'Duplicate customer cleanup',
    trainingPackage: {
      id: TRAINING_PACKAGE_ID,
      revision: TRAINING_PACKAGE_REVISION,
      ...assetReference(dir, PACKAGE_PATH),
    },
    narrative: assetReference(dir, NARRATIVE_PATH),
    chapters: [
      {
        id: TRAINING_CHAPTER_ID,
        title: 'Clean duplicates',
        why: 'Validate one real pinned challenge, then explain the result.',
        steps: [
          {
            id: 'solve',
            kind: 'challenge',
            title: 'Remove duplicate customers',
            why: 'Use the real DataTug editor and grade against every pinned fixture.',
            target: {
              kind: 'challenge',
              challengeId: CHALLENGE_ID,
              revision: CHALLENGE_REVISION,
            },
            done: {
              kind: 'challenge-passed',
              checkpoints: [
                { id: 'result', completion: 'whole-challenge' },
              ],
            },
          },
          {
            id: 'discussion',
            kind: 'scripted-dialogue',
            segmentId: 'discussion',
            title: 'Explain the result',
            why: 'Resume the dialogue only after the native pass.',
            modes: ['guided'],
            target: { kind: 'none' },
            done: { kind: 'dialogue-finished' },
          },
        ],
      },
      {
        id: TRAINING_FOLLOW_CHAPTER_ID,
        title: 'Follow up',
        why: 'A later chapter exists only so explicit Next can be observed.',
        steps: [
          {
            id: 'open-follow-up-query',
            title: 'Open the follow-up query',
            why: 'This step is never auto-opened by the exercise.',
            target: { kind: 'query', queryId: 'chinook-invoice-author' },
            done: { kind: 'acknowledged' },
          },
        ],
      },
    ],
  });
  write(dir, DECLARATION_PATH, declarationBytes);

  execFileSync('git', ['-C', dir, 'add', '.']);
  execFileSync('git', [
    '-C',
    dir,
    '-c',
    'user.name=DataTug challenge loop e2e',
    '-c',
    'user.email=challenge-loop-e2e@example.invalid',
    'commit',
    '--quiet',
    '-m',
    'test fixture: add the synthetic /2 challenge training source',
  ]);
  const commit = execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], {
    encoding: 'utf8',
  }).trim();

  return {
    dir,
    commit,
    declarationSha256: sha256(declarationBytes),
    packageSha256: sha256(packageBytes),
    manifestSha256: manifestReference.sha256,
    fixtureIds: fixtureReferences.map((fixture) => fixture.fixtureId),
    canonicalManifestPath,
  };
}

/** The exact canonical path that must never be requested by this loop. */
export function canonicalFixturePaths(
  fixtureIds: readonly string[],
): readonly string[] {
  return [
    `challenges/${CHALLENGE_ID}/1.json`,
    ...fixtureIds.map(
      (fixtureId) => `challenges/${CHALLENGE_ID}/fixtures/${fixtureId}.db`,
    ),
  ];
}

export function removeTrainingLoopCheckout(fixture: TrainingLoopFixture): void {
  rmSync(fixture.dir, { recursive: true, force: true });
}
