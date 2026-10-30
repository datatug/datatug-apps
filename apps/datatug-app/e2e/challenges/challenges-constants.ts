/**
 * Exact pins and addresses of the Challenge Execution Task 4 browser acceptance lane.
 *
 * Nothing here is a policy override: both commits are the reviewed demo-project assets, the public
 * delete-duplicates revision keeps its published bytes/hash, and every QA revision is a normal project
 * asset read through the app's normal commit-pinned contract path.
 */
export const DEMO_REPO = 'datatug/datatug-demo-project';

/** Public demo-project revision the delete-duplicates challenge was published at. */
export const PUBLIC_COMMIT = '2367ff86532b01bb2309a5b5b6e79713446e4862';
export const PUBLIC_FOLDER = 'demo-project-1';
export const PUBLIC_CHALLENGE_ID = 'delete-duplicates';
export const PUBLIC_MANIFEST_PATH = `${PUBLIC_FOLDER}/challenges/${PUBLIC_CHALLENGE_ID}/1.json`;
export const PUBLIC_MANIFEST_BYTES = 63_746;
export const PUBLIC_MANIFEST_SHA256 =
  '6d533e46569eddde4566f0215e20e548bf8c744da3bbfb86518a6a197bb89ebb';

/** Reviewed QA project: authored off/required/optional + mixed-answer revisions. */
export const QA_COMMIT = '508415c039d9b7b5ab6b3cb742c69c82755f73a6';
export const QA_FOLDER = 'testdata/challenge-e2e-project';
export const QA_MANIFESTS = {
  'qa-timing-off-select1':
    '59916f1a6f1188102e0f457801d4cfeef5ac9faebedcf17217a6991a06ba6f71',
  'qa-timing-required-select1':
    'd6d08ea3e602ef6023364facbe1c54b82363513d699e2338590e7379b2d84be1',
  'qa-timing-optional-shared-sql':
    '74f95dcbae82b741a4ec9a5d33edbf7a3b5a45aa9d169dd2e8e9047cde1802fd',
  'qa-mixed-answer-kinds':
    '3d4af37ec507a87b9052e905c84b9cca1492b7901a65ce3c6110bc73bde6e2e7',
} as const;

/** Core feedback commit whose 7 shared vectors and hash the UI copy must agree with. */
export const CORE_FEEDBACK_COMMIT = '8238a2aacdf837500f9da69f89204051b6cbe8db';
/**
 * SHA-256 of the pinned Core `feedback-vectors.json` (7 vectors), hashed from the byte-for-byte
 * fixture copy at `libs/datatug/main/src/lib/challenges/fixtures/core-8238a2a/feedback-vectors.json`
 * and re-hashed by the lane's globalSetup before the receipt is written.
 */
export const CORE_FEEDBACK_SHA256 =
  '3420382fdcdcf2e127ee9bbdb8fdefeb8ee67cdf365417273487729219ae3a88';
export const SQLITE_ENGINE = {
  package: '@sqlite.org/sqlite-wasm',
  version: '3.54.1-build1',
  sqliteVersion: '3.54.1',
} as const;

export const PROJECT_BASE = `/project/github.com/datatug/datatug-demo-project`;

export const projectQueriesHref = (folder: string): string =>
  `${PROJECT_BASE}/${folder}/-/queries`;

export const challengeHref = (
  folder: string,
  challengeId: string,
  commit: string,
  revision = 1,
): string =>
  `${PROJECT_BASE}/${folder}/-/challenge/${challengeId}/v/${String(revision)}?commit=${commit}`;

export const publicChallengeHref = (
  challengeId = PUBLIC_CHALLENGE_ID,
): string => challengeHref(PUBLIC_FOLDER, challengeId, PUBLIC_COMMIT);

export const qaChallengeHref = (challengeId: string): string =>
  challengeHref(QA_FOLDER, challengeId, QA_COMMIT);

/**
 * The reviewed reference and the suite's OWN seven mutation SQL statements
 * (`demo-project-1/challenges/delete-duplicates/suite.json`, "mutations"), not invented look-alikes.
 * `lowestIdExists` is the feature's declared NULL-safe reference (IS + explicit BINARY collation).
 */
export const DEDUP_SQL = {
  /** NULL-safe lowest-id EXISTS (the declared reference formulation). */
  lowestIdExists:
    'DELETE FROM customers\nWHERE EXISTS (\n  SELECT 1 FROM customers AS keeper\n  WHERE keeper.email IS customers.email COLLATE BINARY\n    AND keeper.id < customers.id\n);',
  /** A second independent correct formulation: grouped MIN(id) with NOT IN. */
  lowestIdInSubquery:
    'DELETE FROM customers\nWHERE id NOT IN (SELECT MIN(id) FROM customers GROUP BY email);',
  // The suite's seven authored mutations, verbatim.
  deleteAll: 'DELETE FROM customers;\n',
  keepHighestId:
    'DELETE FROM customers\nWHERE EXISTS (\n    SELECT 1\n    FROM customers AS keeper\n    WHERE keeper.email IS customers.email COLLATE BINARY\n      AND keeper.id > customers.id\n);\n',
  keepEarliestCreatedAt:
    'DELETE FROM customers\nWHERE EXISTS (\n    SELECT 1\n    FROM customers AS keeper\n    WHERE keeper.email IS customers.email COLLATE BINARY\n      AND keeper.created_at < customers.created_at\n);\n',
  ignoreNullGroupEquality:
    'DELETE FROM customers\nWHERE EXISTS (\n    SELECT 1\n    FROM customers AS keeper\n    WHERE keeper.email = customers.email COLLATE BINARY\n      AND keeper.id < customers.id\n);\n',
  caseTrimCollapse:
    'DELETE FROM customers\nWHERE EXISTS (\n    SELECT 1\n    FROM customers AS keeper\n    WHERE keeper.email IS NOT NULL\n      AND customers.email IS NOT NULL\n      AND lower(trim(keeper.email)) = lower(trim(customers.email))\n      AND keeper.id < customers.id\n);\n',
  deleteOneDuplicate:
    'DELETE FROM customers\nWHERE id = (\n    SELECT MAX(candidate.id)\n    FROM customers AS candidate\n    WHERE EXISTS (\n        SELECT 1\n        FROM customers AS other\n        WHERE other.email IS candidate.email COLLATE BINARY\n          AND other.id <> candidate.id\n    )\n);\n',
  /**
   * The suite records this mutation as two statements: correct customer deduplication followed by
   * `DELETE FROM unrelated_records`. The browser runtime's one-statement rule refuses it before
   * execution, a stricter outcome than the suite's collateral-grading failure and never a pass.
   */
  collateralUnrelatedDelete:
    'DELETE FROM customers\nWHERE EXISTS (\n    SELECT 1\n    FROM customers AS keeper\n    WHERE keeper.email IS customers.email COLLATE BINARY\n      AND keeper.id < customers.id\n);\n\nDELETE FROM unrelated_records;\n',
} as const;
