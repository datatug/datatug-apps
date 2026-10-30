import { expect, test } from '../helpers/demodb-guard';
import {
  cases,
  continueUntimed,
  installTransportAudit,
  installWorkerProbe,
  openChallenge,
  outcome,
  screenshot,
  setSql,
  submit,
} from './challenge-page';
import { DEDUP_SQL, publicChallengeHref } from './challenges-constants';

/**
 * The fixture suite's OWN seven wrong-answer mutations (suite.json "mutations"), submitted through the real
 * grading path on the public revision. Every one must stay incomplete. The collateral mutation is two
 * statements in the suite; the browser runtime's one-statement rule refuses it before execution, which is
 * stricter than failing its collateral check and can never award completion.
 */
const MUTANTS = [
  { id: 'delete-all', sql: DEDUP_SQL.deleteAll, expectText: /expected|missing|row count|final state|rows/i },
  { id: 'keep-highest-id', sql: DEDUP_SQL.keepHighestId, expectText: /keep-lowest-id/i },
  { id: 'keep-earliest-created-at', sql: DEDUP_SQL.keepEarliestCreatedAt, expectText: /keep-lowest-id/i },
  { id: 'ignore-null-group-equality', sql: DEDUP_SQL.ignoreNullGroupEquality, expectText: /final state|rows|expected/i },
  { id: 'case-trim-collapse', sql: DEDUP_SQL.caseTrimCollapse, expectText: /final state|rows|expected/i },
  { id: 'delete-one-duplicate', sql: DEDUP_SQL.deleteOneDuplicate, expectText: /final state|rows|expected/i },
  {
    id: 'collateral-unrelated-delete',
    sql: DEDUP_SQL.collateralUnrelatedDelete,
    expectText: /sql_multiple|exactly one SQL statement/i,
  },
] as const;

for (const mutant of MUTANTS) {
  test(`suite mutant ${mutant.id} never completes`, async ({ page, context }) => {
    const audit = await installTransportAudit(context);
    await installWorkerProbe(context);
    await openChallenge(page, publicChallengeHref());
    await continueUntimed(page);
    await setSql(page, mutant.sql);
    await submit(page);
    await expect(page.getByTestId('challenge-feedback')).toContainText('Attempt incomplete');
    await expect(page.getByTestId('challenge-completed-history')).toHaveCount(0);
    await expect(page.getByTestId('challenge-feedback')).toContainText(mutant.expectText);
    if (mutant.id === 'collateral-unrelated-delete') {
      await expect(page.getByTestId('challenge-feedback')).toContainText('sql_multiple');
      await expect(outcome(page, 'delete-duplicates')).toContainText(/fail|unknown/);
      await expect(cases(page)).toHaveCount(9);
    } else {
      await expect(outcome(page, 'delete-duplicates')).toContainText('fail');
      await expect(cases(page)).toHaveCount(9);
      await expect(cases(page).filter({ hasText: 'fail' })).not.toHaveCount(0);
    }
    expect(audit.unexpected).toEqual([]);
  });
}

test('the wrong-answer matrix leaves no truncated or partial completion', async ({
  page,
  context,
}, testInfo) => {
  const audit = await installTransportAudit(context);
  await openChallenge(page, publicChallengeHref());
  await continueUntimed(page);
  // A >1,000-row result must be refused, not truncated and graded as rows.
  await setSql(
    page,
    'WITH RECURSIVE c(x) AS (VALUES(1) UNION ALL SELECT x + 1 FROM c WHERE x < 1001) SELECT x FROM c;',
  );
  await submit(page);
  await expect(page.getByTestId('challenge-feedback')).toContainText('Attempt incomplete');
  await expect(page.getByTestId('challenge-feedback')).toContainText(
    /result_rows|1,000-row|1000-row/i,
  );
  await expect(page.getByTestId('challenge-completed-history')).toHaveCount(0);
  await screenshot(
    testInfo,
    page,
    '07-truncated-output-not-graded',
    'A result over the 1,000-row limit is an explicit error; it is never truncated and accepted by grading.',
    'Feedback reports Attempt incomplete with the result_rows limit and no completed attempt.',
  );
  expect(audit.unexpected).toEqual([]);
});
