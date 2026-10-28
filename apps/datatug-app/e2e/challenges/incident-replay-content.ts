import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page } from '@playwright/test';
import { readGithubPins } from '../helpers/github-pins';
import {
  challengeControl,
  chooseMultiSelect,
  chooseSelect,
  labelledSelect,
  setSql,
  submit,
} from './challenge-page';

/**
 * The one published Phantom Orders story, read only at its exact demo-project
 * commit. This file names no alternate manifest and no test-authored package:
 * every byte the browser reads is the checked-out content at this pin.
 */
export const INCIDENT_REPLAY_PIN_ID = 'demo-incident-replay';
export const INCIDENT_REPLAY_REPO = 'datatug/datatug-demo-project';
export const INCIDENT_REPLAY_COMMIT =
  '37eb65c4b529574104b94dbad3ca7bd5f3592697';
export const INCIDENT_REPLAY_FOLDER = 'demo-project-1';
export const INCIDENT_REPLAY_WALKTHROUGH_ID = 'phantom-orders';
export const ABSENT_CONFIG_WALKTHROUGH_ID = 'phantom-orders-absent-config';
export const INCIDENT_REPLAY_DECLARATION_PATH = `${INCIDENT_REPLAY_FOLDER}/walkthroughs/${INCIDENT_REPLAY_WALKTHROUGH_ID}/walkthrough.json`;
export const INCIDENT_REPLAY_DECLARATION_SHA256 =
  '86f29de725a5999412cc1196267695720a2f41445fda0ad5498fad4567a4d599';
export const INCIDENT_REPLAY_DECLARATION_BYTES = 14_256;
export const INCIDENT_REPLAY_PACKAGE_PATH = `${INCIDENT_REPLAY_FOLDER}/training/phantom-orders/1/package.json`;
export const INCIDENT_REPLAY_PACKAGE_SHA256 =
  'f999a2b90d9f0d9aa236c5c79711a25b2898681a4c6deaa413f3c81751d327e3';
export const INCIDENT_REPLAY_PACKAGE_BYTES = 25_729;
export const ABSENT_CONFIG_DECLARATION_PATH = `${INCIDENT_REPLAY_FOLDER}/walkthroughs/${ABSENT_CONFIG_WALKTHROUGH_ID}/walkthrough.json`;

export const INCIDENT_REPLAY_CHAPTER_IDS = [
  'duplicate-payments',
  'payment-impact',
  'failure-window',
  'retry-evidence',
  'root-cause',
  'prevention',
] as const;

export type IncidentReplayChapterId =
  (typeof INCIDENT_REPLAY_CHAPTER_IDS)[number];

export const INCIDENT_REPLAY_CHAPTER_TITLES: Readonly<
  Record<IncidentReplayChapterId, string>
> = {
  'duplicate-payments': 'Find duplicate successful payments',
  'payment-impact': 'Connect payments and orders',
  'failure-window': 'Find when the bug began',
  'retry-evidence': 'Investigate retries and logs',
  'root-cause': 'Prove the root cause',
  prevention: 'Prevent recurrence',
};

export interface IncidentReplayPin {
  readonly dir: string;
  readonly sha: string;
}

/** The exact checkout of the story pin, refusing a moved or missing commit. */
export function incidentReplayPin(): IncidentReplayPin {
  const pin = readGithubPins().find(
    (candidate) => candidate.id === INCIDENT_REPLAY_PIN_ID,
  );
  if (pin === undefined) {
    throw new Error(
      `e2e/github-pins.json has no ${INCIDENT_REPLAY_PIN_ID} pin`,
    );
  }
  if (pin.sha !== INCIDENT_REPLAY_COMMIT) {
    throw new Error(
      `${INCIDENT_REPLAY_PIN_ID} moved to ${pin.sha}; expected ${INCIDENT_REPLAY_COMMIT}`,
    );
  }
  return { dir: pin.dir, sha: pin.sha };
}

const sha256 = (bytes: Buffer): string =>
  createHash('sha256').update(bytes).digest('hex');

/**
 * Proves the checkout is exactly the reviewed content before the browser runs:
 * one declaration digest/length, one package digest/length, all six chapters
 * and the absent-config declaration present.
 */
export function verifyIncidentReplayCheckout(dir: string): void {
  const declaration = readFileSync(join(dir, INCIDENT_REPLAY_DECLARATION_PATH));
  expect(sha256(declaration)).toBe(INCIDENT_REPLAY_DECLARATION_SHA256);
  expect(declaration.byteLength).toBe(INCIDENT_REPLAY_DECLARATION_BYTES);
  const declared = JSON.parse(declaration.toString('utf8')) as {
    id: string;
    trainingPackage: { path: string };
    chapters: { id: string }[];
  };
  expect(declared.id).toBe(INCIDENT_REPLAY_WALKTHROUGH_ID);
  expect(declared.chapters.map((chapter) => chapter.id)).toEqual([
    ...INCIDENT_REPLAY_CHAPTER_IDS,
  ]);
  expect(
    readFileSync(
      join(dir, INCIDENT_REPLAY_FOLDER, declared.trainingPackage.path),
    ),
  ).toBeTruthy();
  const pkg = readFileSync(join(dir, INCIDENT_REPLAY_PACKAGE_PATH));
  expect(sha256(pkg)).toBe(INCIDENT_REPLAY_PACKAGE_SHA256);
  expect(pkg.byteLength).toBe(INCIDENT_REPLAY_PACKAGE_BYTES);
  const absent = readFileSync(join(dir, ABSENT_CONFIG_DECLARATION_PATH));
  expect(
    (JSON.parse(absent.toString('utf8')) as { id: string }).id,
  ).toBe(ABSENT_CONFIG_WALKTHROUGH_ID);
}

/** The exact evidence ids the chapter Case must show, read from the pinned package. */
export function caseEvidenceIds(dir: string, caseId: string): readonly string[] {
  const pkg = JSON.parse(
    readFileSync(join(dir, INCIDENT_REPLAY_PACKAGE_PATH), 'utf8'),
  ) as { cases: { id: string; evidenceIds: string[] }[] };
  const trainingCase = pkg.cases.find((candidate) => candidate.id === caseId);
  if (trainingCase === undefined) {
    throw new Error(`pinned package has no Case ${caseId}`);
  }
  return trainingCase.evidenceIds;
}

export const CHAPTER_SQL = {
  'duplicate-payments': `SELECT order_id, COUNT(*) AS successful_count
FROM payments
WHERE status='succeeded'
GROUP BY order_id
HAVING COUNT(*)>1`,
  'payment-impact': `SELECT o.id AS order_id,o.customer_id,SUM(p.amount_cents)-o.total_cents AS excess_cents
FROM orders o
JOIN payments p ON p.order_id=o.id AND p.status='succeeded'
GROUP BY o.id,o.customer_id,o.total_cents
HAVING COUNT(*)>1`,
  'failure-window': `WITH ranked AS (
  SELECT order_id,created_at,ROW_NUMBER() OVER(PARTITION BY order_id ORDER BY created_at,id) AS n
  FROM payments
  WHERE status='succeeded'
)
SELECT MIN(created_at) AS first_duplicate_at
FROM ranked
WHERE n=2`,
  'retry-evidence': `SELECT r.request_id,COUNT(*) AS successes
FROM retry_events r
JOIN payments p ON p.attempt_id=r.attempt_id
WHERE p.status='succeeded'
GROUP BY r.request_id
HAVING COUNT(*)>1`,
  'root-cause': `WITH duplicate_requests AS (
  SELECT r.request_id
  FROM retry_events r
  JOIN payments p ON p.attempt_id=r.attempt_id
  WHERE p.status='succeeded' AND r.idempotency_key IS NULL
  GROUP BY r.request_id
  HAVING COUNT(*)>1
)
SELECT request_id FROM duplicate_requests`,
  prevention: `SELECT order_id
FROM payments
WHERE status='succeeded'
GROUP BY order_id
HAVING COUNT(*)>1`,
} as const;

/** The exact authored Check query the learner types for Case 6. */
export const PREVENTION_CHECK_SQL = CHAPTER_SQL.prevention;

/** A wrong query that only names order 1002, so the mutated fixture fails it. */
export const PREVENTION_SINGLE_ORDER_SQL = `SELECT order_id
FROM payments
WHERE status='succeeded' AND order_id=1002
GROUP BY order_id
HAVING COUNT(*)>1`;

/** A query that can never detect the broken fixture. */
export const PREVENTION_ALWAYS_EMPTY_SQL =
  'SELECT order_id FROM payments WHERE 1=0;';

interface StructuredChoice {
  readonly label: string;
  readonly option: string;
  readonly multi?: boolean;
}

const STRUCTURED: Readonly<
  Record<string, readonly StructuredChoice[]>
> = {
  'failure-window': [
    {
      label: 'What does the timestamp establish?',
      option: 'First observed duplicate',
    },
  ],
  'retry-evidence': [
    {
      label: 'Select the exact duplicate request evidence pairs',
      option: '(r2, a2, a3, trace-r2)',
      multi: true,
    },
    {
      label: 'Select the exact duplicate request evidence pairs',
      option: '(r4, a6, a7, trace-r4)',
      multi: true,
    },
  ],
  'root-cause': [
    { label: 'Cause', option: 'Missing retry idempotency safeguard' },
    { label: 'Deployment', option: 'Release pay-17' },
    {
      label: 'Citations',
      option: 'Reviewed configuration diff for pay-17',
      multi: true,
    },
    {
      label: 'Citations',
      option: 'Trace r2 (a2/a3 duplicate request)',
      multi: true,
    },
    {
      label: 'Citations',
      option: 'Trace r4 (a6/a7 duplicate request)',
      multi: true,
    },
  ],
  prevention: [
    {
      label: 'Cite the evidence required by the postmortem',
      option: 'Reviewed configuration diff for pay-17',
      multi: true,
    },
    {
      label: 'Cite the evidence required by the postmortem',
      option: 'Trace r2 (a2/a3 duplicate request)',
      multi: true,
    },
    {
      label: 'Cite the evidence required by the postmortem',
      option: 'Trace r4 (a6/a7 duplicate request)',
      multi: true,
    },
  ],
};

/**
 * Authors the real 37eb prevention Check expectation (`check` part) through
 * its own UI controls. It never fills the disposable Check draft.
 */
export async function fillPreventionCheckExpectation(page: Page): Promise<void> {
  const part = 'check';
  await chooseSelect(
    page,
    challengeControl(page, `challenge-check-scope-${part}`).getByRole('button'),
    'set',
  );
  await chooseSelect(
    page,
    challengeControl(page, `challenge-check-kind-${part}`).getByRole('button'),
    'row-count',
  );
  await chooseSelect(
    page,
    challengeControl(page, `challenge-check-severity-${part}`).getByRole('button'),
    'error',
  );
  await challengeControl(page, `challenge-check-count-${part}`).fill('0');
}

/**
 * Fills one chapter's real challenge through its own controls. SQL parts use
 * the authored reference example as learner input; structured answers select
 * the declared options by their visible labels. Nothing is injected.
 */
export async function fillChapterAnswers(
  page: Page,
  chapterId: IncidentReplayChapterId,
  options: {
    readonly structured?: boolean;
    readonly check?: boolean;
  } = {},
): Promise<void> {
  const sqlPartIds: Readonly<Record<IncidentReplayChapterId, string>> = {
    'duplicate-payments': 'duplicate-payments',
    'payment-impact': 'payment-impact',
    'failure-window': 'failure-window',
    'retry-evidence': 'requests',
    'root-cause': 'cohort',
    prevention: 'affected-orders',
  };
  const sqlPartId = sqlPartIds[chapterId];
  // Wait for this chapter's own authored part instead of inferring readiness
  // from a count: after a chapter transition the previously cached panel can
  // still be the visible one for a frame, and typing into its completed,
  // still-mounted editor would silently retain nothing. A one-SQL-part
  // manifest (duplicate-payments and payment-impact at the pinned revision)
  // already has that part selected and renders no Edit control.
  await expect(
    challengeControl(page, `challenge-part-${sqlPartId}`),
  ).toBeVisible({ timeout: 45_000 });
  const editSql = challengeControl(page, `challenge-edit-sql-${sqlPartId}`);
  if ((await editSql.count()) > 0) await editSql.click();
  await setSql(page, CHAPTER_SQL[chapterId]);

  if (options.structured !== false) {
    const choices = STRUCTURED[chapterId] ?? [];
    const grouped = new Map<string, string[]>();
    for (const choice of choices) {
      const current = grouped.get(choice.label) ?? [];
      current.push(choice.option);
      grouped.set(choice.label, current);
    }
    for (const [label, chosen] of grouped) {
      const trigger = labelledSelect(page, label);
      if (chosen.length === 1) {
        await chooseSelect(page, trigger, chosen[0] as string);
      } else {
        await chooseMultiSelect(page, trigger, chosen);
      }
    }
  }

  if (options.check === true) {
    await fillPreventionCheckExpectation(page);
    await challengeControl(page, 'challenge-edit-check-check').click();
    await setSql(page, PREVENTION_CHECK_SQL);
  }
}

export async function submitAndExpectIncomplete(page: Page): Promise<void> {
  await submit(page);
  await expect(
    challengeControl(page, 'challenge-feedback'),
  ).toContainText('Attempt incomplete');
}

export async function submitAndExpectComplete(page: Page): Promise<void> {
  await submit(page);
  await expect(
    challengeControl(page, 'challenge-feedback'),
  ).toContainText('Attempt complete');
}
