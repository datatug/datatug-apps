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
import { DatabaseSync } from 'node:sqlite';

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
export const TRAINING_PREVENTION_CHAPTER_ID = 'prevent-recurrence';
export const TRAINING_PACKAGE_ID = 'training-loop';
export const TRAINING_PACKAGE_REVISION = 1;
export const CHALLENGE_ID = 'delete-duplicates';
export const CHALLENGE_REVISION = 1;
export const PREVENTION_CHALLENGE_ID = 'prevention';
export const PREVENTION_CHALLENGE_REVISION = 1;
export const PREVENTION_CHAPTER_ID = TRAINING_PREVENTION_CHAPTER_ID;
export const DECLARED_MANIFEST_PATH = 'training/actual-challenge.json';
export const DECLARED_FIXTURE_FOLDER = 'training/fixtures';
export const PREVENTION_DECLARED_MANIFEST_PATH =
  'training/prevention-challenge.json';
export const PREVENTION_DECLARED_FIXTURE_FOLDER = 'training/prevention';
export const PACKAGE_PATH = 'training/package.json';
export const DECLARATION_PATH = `walkthroughs/${TRAINING_WALKTHROUGH_ID}/walkthrough.json`;
export const NARRATIVE_PATH = `walkthroughs/${TRAINING_WALKTHROUGH_ID}/narrative.json`;
export const CATALOGUE_PATH = `walkthroughs/${TRAINING_WALKTHROUGH_ID}/messages.en.json`;

/** The authored explanation message the browser loop must observe. */
export const EXPLANATION_MESSAGE =
  'Duplicates must keep the lowest customer id; the corrected query passes every fixture.';

/** The authored explanation after the learner-authored prevention Check passes. */
export const PREVENTION_EXPLANATION_MESSAGE =
  'The authored Check fails on broken data and on a different affected order, and passes after repair.';

/**
 * The declared saved reference query. A `/2` training Check must never grade
 * this body: only the learner's own disposable draft may earn the pass.
 */
export const PREVENTION_REFERENCE_SQL =
  'SELECT order_id FROM payments WHERE status = \'succeeded\' GROUP BY order_id HAVING COUNT(*) > 1;';

/** The learner's exact authored Check query. */
export const PREVENTION_AUTHORED_SQL = PREVENTION_REFERENCE_SQL;

/** A wrong hardcoded query that only names order 1002. */
export const PREVENTION_HARDCODED_SQL =
  "SELECT order_id FROM payments WHERE status = 'succeeded' AND order_id = 1002 GROUP BY order_id HAVING COUNT(*) > 1;";

/** A wrong query that is always empty. */
export const PREVENTION_ALWAYS_EMPTY_SQL =
  'SELECT order_id FROM payments WHERE 1 = 0;';

/** The exact canonical prevention paths a package-declared read must never use. */
export const PREVENTION_CANONICAL_MANIFEST_PATH = `${DEMO_FOLDER}/challenges/${PREVENTION_CHALLENGE_ID}/1.json`;

export interface TrainingLoopFixture {
  /** The scratch clone served as this repository's HEAD. */
  readonly dir: string;
  readonly commit: string;
  readonly declarationSha256: string;
  readonly packageSha256: string;
  readonly manifestSha256: string;
  readonly fixtureIds: readonly string[];
  readonly canonicalManifestPath: string;
  readonly preventionManifestSha256: string;
  readonly preventionFixtureIds: readonly string[];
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

type PaymentRow = readonly [
  id: number,
  orderId: number,
  attemptId: string,
  status: string,
  amountCents: number,
  createdAt: string,
];

const PREVENTION_ORDERS = [
  [1001, 11, 5000],
  [1002, 12, 3000],
  [1003, 13, 2000],
  [1004, 14, 8000],
] as const;

/** The broken fixture exactly follows the Case 6 data oracle. */
const PREVENTION_BROKEN_PAYMENTS: readonly PaymentRow[] = [
  [1, 1001, 'a1', 'succeeded', 5000, '2026-01-12T09:58:00Z'],
  [2, 1002, 'a2', 'succeeded', 3000, '2026-01-12T10:01:00Z'],
  [3, 1002, 'a3', 'succeeded', 3000, '2026-01-12T10:01:03Z'],
  [4, 1003, 'a4', 'failed', 2000, '2026-01-12T10:02:00Z'],
  [5, 1003, 'a5', 'succeeded', 2000, '2026-01-12T10:02:05Z'],
  [6, 1004, 'a6', 'succeeded', 8000, '2026-01-12T10:03:00Z'],
  [7, 1004, 'a7', 'succeeded', 8000, '2026-01-12T10:03:02Z'],
  [8, 1004, 'a8', 'refunded', 8000, '2026-01-12T10:05:00Z'],
];

/** Fictional prevention: the second successes are blocked, not refunded. */
const PREVENTION_REPAIRED_PAYMENTS: readonly PaymentRow[] =
  PREVENTION_BROKEN_PAYMENTS.map((row): PaymentRow =>
    row[0] === 3 || row[0] === 7
      ? [row[0], row[1], row[2], 'blocked_duplicate', row[4], row[5]]
      : row,
  );

/** A repaired fixture mutated to reintroduce a duplicate for a DIFFERENT order. */
const PREVENTION_MUTATED_PAYMENTS: readonly PaymentRow[] = [
  ...PREVENTION_REPAIRED_PAYMENTS,
  [9, 1003, 'a9', 'succeeded', 2000, '2026-01-12T10:02:09Z'],
];

function writePreventionDatabase(
  root: string,
  relative: string,
  payments: readonly PaymentRow[],
): void {
  const path = join(root, repositoryPath(relative));
  mkdirSync(join(path, '..'), { recursive: true });
  const db = new DatabaseSync(path);
  try {
    db.exec(`
      CREATE TABLE orders (
        id INTEGER PRIMARY KEY,
        customer_id INTEGER NOT NULL,
        total_cents INTEGER NOT NULL
      );
      CREATE TABLE payments (
        id INTEGER PRIMARY KEY,
        order_id INTEGER NOT NULL,
        attempt_id TEXT NOT NULL,
        status TEXT NOT NULL,
        amount_cents INTEGER NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
    const insertOrder = db.prepare(
      'INSERT INTO orders (id, customer_id, total_cents) VALUES (?, ?, ?)',
    );
    for (const [id, customerId, totalCents] of PREVENTION_ORDERS) {
      insertOrder.run(id, customerId, totalCents);
    }
    const insertPayment = db.prepare(
      'INSERT INTO payments (id, order_id, attempt_id, status, amount_cents, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    );
    for (const row of payments) insertPayment.run(...row);
  } finally {
    db.close();
  }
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

  const preventionInputs = [
    {
      id: 'broken',
      label:
        'Broken: orders 1002 and 1004 each have two successful charges',
      payments: PREVENTION_BROKEN_PAYMENTS,
    },
    {
      id: 'repaired',
      label:
        'Repaired: the second successes are blocked_duplicate, so the Check must pass',
      payments: PREVENTION_REPAIRED_PAYMENTS,
    },
    {
      id: 'mutated-broken',
      label:
        'Mutated broken: a duplicate remains for a DIFFERENT order (1003)',
      payments: PREVENTION_MUTATED_PAYMENTS,
    },
  ] as const;
  const preventionReferences = preventionInputs.map((input) => {
    const relative = `${PREVENTION_DECLARED_FIXTURE_FOLDER}/${input.id}.db`;
    writePreventionDatabase(dir, relative, input.payments);
    return {
      fixtureId: input.id,
      label: input.label,
      asset: assetReference(dir, relative),
    };
  });
  const preventionManifest = {
    schemaVersion: 1,
    gradingVersion: 'challenge-grading-v1',
    challengeId: PREVENTION_CHALLENGE_ID,
    revision: PREVENTION_CHALLENGE_REVISION,
    title: 'Prevent duplicate charges',
    objective:
      'Author a Check that returns affected order ids, expect zero rows, and prove it detects broken data without hardcoding an order.',
    difficulty: 'advanced',
    dialect: 'sqlite',
    allowedOperation: 'read',
    timing: 'optional',
    engine: {
      package: '@sqlite.org/sqlite-wasm',
      version: '3.54.1-build1',
      sqliteVersion: '3.54.1',
    },
    fixtureSuite: {
      id: 'phantom-orders-prevention-v1',
      fixtures: preventionReferences.map(({ fixtureId, label, asset }) => ({
        id: fixtureId,
        label,
        sha256: asset.sha256,
        bytes: asset.bytes,
        runs: 1,
      })),
    },
    visibleSchema: {
      tables: [
        {
          name: 'orders',
          columns: [
            { name: 'id', type: 'integer', primaryKey: true, notNull: true },
            { name: 'customer_id', type: 'integer', notNull: true },
            { name: 'total_cents', type: 'integer', notNull: true },
          ],
        },
        {
          name: 'payments',
          columns: [
            { name: 'id', type: 'integer', primaryKey: true, notNull: true },
            { name: 'order_id', type: 'integer', notNull: true },
            { name: 'attempt_id', type: 'string', notNull: true },
            { name: 'status', type: 'string', notNull: true },
            { name: 'amount_cents', type: 'integer', notNull: true },
            { name: 'created_at', type: 'datetime', notNull: true },
          ],
        },
      ],
    },
    parts: [
      {
        id: 'check',
        title: 'Duplicate-charge Check',
        required: true,
        answerKind: 'check-definition',
        checkDefinition: {
          queryIds: ['prevention'],
          expectation: {
            id: 'no-duplicates',
            scope: 'set',
            kind: 'row-count',
            severity: 'critical',
            expected: { type: 'integer', value: '0' },
          },
          cases: [
            { fixture: 'broken', expectedOutcome: 'fail' },
            { fixture: 'repaired', expectedOutcome: 'pass' },
            { fixture: 'mutated-broken', expectedOutcome: 'fail' },
          ],
        },
      },
      {
        id: 'postmortem-citations',
        title: 'Postmortem citations',
        required: true,
        answerKind: 'structured',
        structured: {
          fields: [
            {
              id: 'citations',
              label: 'Postmortem citations',
              cardinality: 'multi',
              required: true,
              minSelections: 3,
              maxSelections: 3,
              options: [
                { id: 'config-pay-17', label: 'Configuration diff pay-17' },
                { id: 'trace-r2', label: 'Retry trace r2' },
                { id: 'trace-r4', label: 'Retry trace r4' },
                { id: 'trace-r3', label: 'Retry trace r3 (distractor)' },
              ],
            },
          ],
          expected: {
            selections: {
              citations: ['config-pay-17', 'trace-r2', 'trace-r4'],
            },
          },
        },
      },
    ],
    hints: [
      {
        id: 'filter-success',
        text: 'Filter to succeeded payments before grouping by order_id.',
      },
    ],
    referenceSolutions: [
      {
        partId: 'check',
        answer: {
          checkDefinition: {
            queryId: 'prevention',
            expectation: {
              id: 'no-duplicates',
              scope: 'set',
              kind: 'row-count',
              severity: 'critical',
              expected: { type: 'integer', value: '0' },
            },
          },
        },
      },
      {
        partId: 'postmortem-citations',
        answer: {
          structured: {
            selections: {
              citations: ['config-pay-17', 'trace-r2', 'trace-r4'],
            },
          },
        },
      },
    ],
  };
  const preventionManifestBytes = encode(preventionManifest);
  write(dir, PREVENTION_DECLARED_MANIFEST_PATH, preventionManifestBytes);
  const preventionManifestReference = assetReference(
    dir,
    PREVENTION_DECLARED_MANIFEST_PATH,
  );

  // The declared saved query binding exists in the project and its body is the
  // correct reference. A `/2` Check must never execute it instead of the draft.
  write(
    dir,
    'queries/prevention.query.json',
    encode({ id: 'prevention', type: 'SQL', title: 'Prevention Check' }),
  );
  write(
    dir,
    'queries/prevention.query.sql',
    Buffer.from(PREVENTION_REFERENCE_SQL, 'utf8'),
  );

  // The native package must declare the same saved-query id the manifest binds.
  // Its body is the correct reference, which makes the negative browser case
  // meaningful: only the learner draft may be graded in a `/2` Check.
  const preventionQueryMetadataPath = 'training/queries/prevention.query.json';
  const preventionQueryBodyPath = 'training/queries/prevention.query.sql';
  write(
    dir,
    preventionQueryMetadataPath,
    encode({
      id: 'prevention',
      title: 'Prevention Check',
      type: 'SQL',
      connectionId: 'prevention-source',
      parameters: [],
    }),
  );
  write(
    dir,
    preventionQueryBodyPath,
    Buffer.from(PREVENTION_REFERENCE_SQL, 'utf8'),
  );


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
      {
        id: 'prevention-manifest',
        kind: 'challenge-manifest',
        mediaType: 'application/json',
        ...preventionManifestReference,
      },
      ...preventionReferences.map(({ fixtureId, asset }) => ({
        id: `prevention-fixture-${fixtureId}`,
        kind: 'challenge-fixture',
        mediaType: 'application/vnd.sqlite3',
        ...asset,
      })),
      {
        id: 'prevention-query-metadata',
        kind: 'query-metadata',
        mediaType: 'application/json',
        ...assetReference(dir, preventionQueryMetadataPath),
      },
      {
        id: 'prevention-query-body',
        kind: 'query-body-sql',
        mediaType: 'application/sql',
        ...assetReference(dir, preventionQueryBodyPath),
      },
    ],
    fictionalActors: [{ id: 'guide', name: 'Guide' }],
    sources: [
      {
        id: 'prevention-source',
        fixtureAssetId: 'prevention-fixture-broken',
      },
    ],
    cases: [],
    incidents: [],
    checks: [],
    queries: [
      {
        id: 'prevention',
        metadataAssetId: 'prevention-query-metadata',
        bodyAssetId: 'prevention-query-body',
        sourceId: 'prevention-source',
      },
    ],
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
      {
        id: PREVENTION_CHALLENGE_ID,
        revision: PREVENTION_CHALLENGE_REVISION,
        manifestAssetId: 'prevention-manifest',
        fixtures: preventionReferences.map(({ fixtureId }) => ({
          fixtureId,
          assetId: `prevention-fixture-${fixtureId}`,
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
      'loop.prevention-explanation': PREVENTION_EXPLANATION_MESSAGE,
      'loop.prevention-prompt':
        'Author the prevention Check in the real editor and cite the evidence.',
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
    chapterRefs: [
      TRAINING_CHAPTER_ID,
      TRAINING_FOLLOW_CHAPTER_ID,
      TRAINING_PREVENTION_CHAPTER_ID,
    ],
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
      {
        id: 'prevention-discussion',
        chapterId: TRAINING_PREVENTION_CHAPTER_ID,
        stepId: 'prevention-discussion',
        eventIds: [
          'prevention-prompt',
          'prevention-await-result',
          'prevention-explain',
        ],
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
      {
        id: 'prevention-prompt',
        chapterId: TRAINING_PREVENTION_CHAPTER_ID,
        type: 'challenge.prompt',
        payload: { stepId: 'prevent' },
      },
      {
        id: 'prevention-await-result',
        chapterId: TRAINING_PREVENTION_CHAPTER_ID,
        type: 'challenge.await_validation',
        payload: { stepId: 'prevent', checkpointId: 'result' },
      },
      {
        id: 'prevention-explain',
        chapterId: TRAINING_PREVENTION_CHAPTER_ID,
        type: 'chat.message',
        payload: {
          actorId: 'guide',
          messageKey: 'loop.prevention-explanation',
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
      {
        id: TRAINING_PREVENTION_CHAPTER_ID,
        title: 'Prevent recurrence',
        why: 'Author an executable Check, cite the evidence, and explain the result.',
        steps: [
          {
            id: 'prevent',
            kind: 'challenge',
            title: 'Author the duplicate-charge Check',
            why: 'Prove the Check detects broken data and accepts repaired data.',
            target: {
              kind: 'challenge',
              challengeId: PREVENTION_CHALLENGE_ID,
              revision: PREVENTION_CHALLENGE_REVISION,
            },
            done: {
              kind: 'challenge-passed',
              checkpoints: [{ id: 'result', completion: 'whole-challenge' }],
            },
          },
          {
            id: 'prevention-discussion',
            kind: 'scripted-dialogue',
            segmentId: 'prevention-discussion',
            title: 'Explain the prevention',
            why: 'Resume the dialogue only after the authored Check passes.',
            modes: ['guided'],
            target: { kind: 'none' },
            done: { kind: 'dialogue-finished' },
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
    preventionManifestSha256: preventionManifestReference.sha256,
    preventionFixtureIds: preventionReferences.map(
      (fixture) => fixture.fixtureId,
    ),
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
