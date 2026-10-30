import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { prepareGithubPins } from '../helpers/github-pins-setup';
import { githubPinsDir, readGithubPins } from '../helpers/github-pins';
import {
  CORE_FEEDBACK_COMMIT,
  CORE_FEEDBACK_SHA256,
  DEDUP_SQL,
  PUBLIC_CHALLENGE_ID,
  PUBLIC_COMMIT,
  PUBLIC_FOLDER,
  PUBLIC_MANIFEST_BYTES,
  PUBLIC_MANIFEST_PATH,
  PUBLIC_MANIFEST_SHA256,
  QA_COMMIT,
  QA_FOLDER,
  QA_MANIFESTS,
  SQLITE_ENGINE,
} from './challenges-constants';

/**
 * Global setup for the focused Challenge Execution Task 4 lane.
 *
 * It refuses live transport, fetches the exact pins (shallow, once), and verifies the bytes the browser
 * will grade against: the public revision keeps its published manifest hash/size and all nine fixtures,
 * every QA manifest and its fixtures match the reviewed commit, and the suite's own mutation SQL is what
 * the specs submit. The result is written as a receipt next to the Playwright report.
 */
export default function globalSetup(): void {
  if (
    process.env['DEMODB_E2E_MODE'] !== 'fixture' ||
    process.env['GITHUB_E2E_MODE'] !== 'checkout'
  ) {
    throw new Error(
      'challenge acceptance is fixture-only; live DemoDB/GitHub transport is refused',
    );
  }
  process.env['DATATUG_E2E_GITHUB_PINS'] ??= 'demo-challenges';
  prepareGithubPins();

  const pins = readGithubPins();
  const pin = (id: string) => {
    const found = pins.find((entry) => entry.id === id);
    if (!found) throw new Error(`missing GitHub pin ${id}`);
    return found;
  };
  const publicPin = pin('demo-challenges-public');
  const qaPin = pin('demo-challenges');
  if (publicPin.sha !== PUBLIC_COMMIT || qaPin.sha !== QA_COMMIT) {
    throw new Error(
      `pin drift: public=${publicPin.sha} qa=${qaPin.sha}; expected ${PUBLIC_COMMIT}/${QA_COMMIT}`,
    );
  }
  for (const entry of [publicPin, qaPin]) {
    const head = execFileSync('git', ['-C', entry.dir, 'rev-parse', 'HEAD'], {
      encoding: 'utf8',
    }).trim();
    if (head !== entry.sha)
      throw new Error(`${entry.id}: checkout HEAD ${head} != ${entry.sha}`);
  }
  process.env['DATATUG_E2E_GITHUB_FAKE'] = qaPin.dir;

  const sha256 = (bytes: Buffer): string =>
    createHash('sha256').update(bytes).digest('hex');
  const read = (dir: string, path: string): Buffer => {
    try {
      return readFileSync(join(dir, path));
    } catch {
      throw new Error(`pinned asset missing at ${path} in ${dir}`);
    }
  };
  const verifyManifest = (
    dir: string,
    folder: string,
    path: string,
    expected?: { sha: string; bytes?: number },
  ): Record<string, unknown> => {
    const bytes = read(dir, path);
    const hash = sha256(bytes);
    if (expected && hash !== expected.sha)
      throw new Error(`${path}: SHA-256 ${hash} != ${expected.sha}`);
    if (expected?.bytes !== undefined && bytes.byteLength !== expected.bytes)
      throw new Error(
        `${path}: ${String(bytes.byteLength)} bytes != ${String(expected.bytes)}`,
      );
    const manifest = JSON.parse(bytes.toString('utf8')) as {
      challengeId: string;
      revision: number;
      engine: Record<string, unknown>;
      fixtureSuite: { fixtures: { id: string; bytes: number; sha256: string }[] };
    };
    if (
      manifest.engine?.['package'] !== SQLITE_ENGINE.package ||
      manifest.engine?.['version'] !== SQLITE_ENGINE.version ||
      manifest.engine?.['sqliteVersion'] !== SQLITE_ENGINE.sqliteVersion
    ) {
      throw new Error(`${path}: engine pin drifted`);
    }
    for (const fixture of manifest.fixtureSuite.fixtures) {
      const fixturePath = `${folder}/challenges/${manifest.challengeId}/fixtures/${fixture.id}.db`;
      const fixtureBytes = read(dir, fixturePath);
      if (
        fixtureBytes.byteLength !== fixture.bytes ||
        sha256(fixtureBytes) !== fixture.sha256
      ) {
        throw new Error(`${fixturePath}: bytes/hash disagree with ${path}`);
      }
    }
    return {
      path,
      sha256: hash,
      bytes: bytes.byteLength,
      challengeId: manifest.challengeId,
      revision: manifest.revision,
      fixtures: manifest.fixtureSuite.fixtures.map((fixture) => ({
        id: fixture.id,
        bytes: fixture.bytes,
        sha256: fixture.sha256,
      })),
    };
  };

  const publicManifest = verifyManifest(
    publicPin.dir,
    PUBLIC_FOLDER,
    PUBLIC_MANIFEST_PATH,
    {
      sha: PUBLIC_MANIFEST_SHA256,
      bytes: PUBLIC_MANIFEST_BYTES,
    },
  );
  const qaManifests = Object.entries(QA_MANIFESTS).map(([id, sha]) =>
    verifyManifest(qaPin.dir, QA_FOLDER, `${QA_FOLDER}/challenges/${id}/1.json`, {
      sha,
    }),
  );
  const qaProject = read(qaPin.dir, `${QA_FOLDER}/datatug-project.json`);
  for (const query of [
    'queries/check/duplicate-emails.query.json',
    'queries/check/duplicate-emails.query.sql',
    'queries/check/always-empty.query.json',
    'queries/check/always-empty.query.sql',
  ]) {
    read(qaPin.dir, `${QA_FOLDER}/${query}`);
  }

  // Independently hash the pinned Core feedback blob the UI parity copy was made from. The commit
  // cannot be re-fetched here, so the checked-in byte-for-byte copy is the pinned blob; a drift in
  // either the constant or the copy fails before any browser runs.
  const coreFeedbackPath = resolve(
    'libs/datatug/main/src/lib/challenges/fixtures/core-8238a2a/feedback-vectors.json',
  );
  const coreFeedbackBytes = readFileSync(coreFeedbackPath);
  const coreFeedbackSha256 = sha256(coreFeedbackBytes);
  if (coreFeedbackSha256 !== CORE_FEEDBACK_SHA256) {
    throw new Error(
      `core feedback blob ${coreFeedbackPath}: SHA-256 ${coreFeedbackSha256} != ${CORE_FEEDBACK_SHA256}`,
    );
  }
  const coreFeedback = JSON.parse(coreFeedbackBytes.toString('utf8')) as {
    gradingVersion: string;
    vectors: unknown[];
  };
  if (coreFeedback.vectors.length !== 7)
    throw new Error(
      `core feedback blob: ${String(coreFeedback.vectors.length)} vectors != 7`,
    );

  // The seven submitted mutations must be the suite's own SQL, not look-alikes.
  const suite = JSON.parse(
    read(
      publicPin.dir,
      `${PUBLIC_FOLDER}/challenges/${PUBLIC_CHALLENGE_ID}/suite.json`,
    ).toString('utf8'),
  ) as { mutations: { id: string; sql: string }[] };
  const suiteSql = new Map(suite.mutations.map((item) => [item.id, item.sql]));
  const expectedMutations: Record<string, string> = {
    'delete-all': DEDUP_SQL.deleteAll,
    'keep-highest-id': DEDUP_SQL.keepHighestId,
    'keep-earliest-created-at': DEDUP_SQL.keepEarliestCreatedAt,
    'ignore-null-group-equality': DEDUP_SQL.ignoreNullGroupEquality,
    'case-trim-collapse': DEDUP_SQL.caseTrimCollapse,
    'delete-one-duplicate': DEDUP_SQL.deleteOneDuplicate,
    'collateral-unrelated-delete': DEDUP_SQL.collateralUnrelatedDelete,
  };
  for (const [id, sql] of Object.entries(expectedMutations)) {
    if (suiteSql.get(id) !== sql)
      throw new Error(`mutation ${id} is not the reviewed suite SQL`);
  }
  if (suite.mutations.length !== 7)
    throw new Error(`suite has ${String(suite.mutations.length)} mutations`);

  const receipt = {
    kind: 'challenge-execution-task4-preflight/v1',
    generatedAt: new Date().toISOString(),
    pins: {
      'demo-challenges': { dir: qaPin.dir, sha: qaPin.sha },
      'demo-challenges-public': { dir: publicPin.dir, sha: publicPin.sha },
    },
    engine: SQLITE_ENGINE,
    coreFeedback: {
      commit: CORE_FEEDBACK_COMMIT,
      path: coreFeedbackPath,
      sha256: coreFeedbackSha256,
      bytes: coreFeedbackBytes.byteLength,
      vectors: coreFeedback.vectors.length,
      gradingVersion: coreFeedback.gradingVersion,
    },
    publicManifest,
    qaManifests,
    qaProject: { sha256: sha256(qaProject), bytes: qaProject.byteLength },
    mutations: suite.mutations.map((item) => item.id),
    pinsRoot: resolve(githubPinsDir()),
  };
  const out = resolve('coverage/apps/datatug-app-challenges-e2e');
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'preflight.json'), `${JSON.stringify(receipt, null, 2)}\n`);
  console.log(
    `[challenges] preflight OK: public ${PUBLIC_COMMIT.slice(0, 10)} (${String(PUBLIC_MANIFEST_BYTES)} bytes, ${PUBLIC_MANIFEST_SHA256.slice(0, 12)}…) and QA ${QA_COMMIT.slice(0, 10)}; engine ${SQLITE_ENGINE.version}`,
  );
}
