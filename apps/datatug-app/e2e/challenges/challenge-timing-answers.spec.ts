import { expect, test } from '../helpers/demodb-guard';
import {
  chooseMultiSelect,
  chooseSelect,
  confirmReset,
  continueUntimed,
  editorOf,
  installTransportAudit,
  installWorkerProbe,
  labelledSelect,
  openSelect,
  openChallenge,
  outcome,
  readEditorText,
  screenshot,
  setSql,
  startTimed,
  submit,
  waitChallengeReady,
} from './challenge-page';
import {
  qaChallengeHref,
  DEDUP_SQL,
} from './challenges-constants';

/**
 * Timing policies, progressive assistance and all three answer kinds, driven through the real authored QA
 * revisions at the reviewed commit. No URL policy override: the manifest's own `timing` is what the page
 * reads, and the mixed challenge's structured/Check answers are learner-authored through real Ionic selects.
 */

test.describe('timing policies', () => {
  test.beforeEach(async ({ context }) => {
    await installWorkerProbe(context);
  });

  test('timing=off opens immediately and records no solve time', async ({ page, context }) => {
    const audit = await installTransportAudit(context);
    await openChallenge(page, qaChallengeHref('qa-timing-off-select1'));
    await expect(editorOf(page)).toBeVisible();
    await expect(page.getByTestId('challenge-start-timed')).toHaveCount(0);
    await expect(page.getByTestId('challenge-continue-untimed')).toHaveCount(0);
    await expect(page.getByTestId('challenge-timing')).toContainText('Untimed attempt');
    await setSql(page, 'SELECT 1 AS value');
    await submit(page);
    await expect(page.getByTestId('challenge-feedback')).toContainText('Attempt complete');
    await expect(page.getByTestId('challenge-timer-digits')).toHaveCount(0);
    await screenshot(
      test.info(),
      page,
      '08-timing-off-complete',
      'A timing=off revision opens the editor with no Start/Continue choice and records no solve timer.',
      'The editor is visible immediately, the timing note says Untimed attempt, and completion shows no timer digits.',
    );
    expect(audit.unexpected).toEqual([]);
  });

  test('timing=required masks the editor until Start timed and blocks an untimed attempt', async ({
    page,
    context,
  }) => {
    const audit = await installTransportAudit(context);
    await openChallenge(page, qaChallengeHref('qa-timing-required-select1'));
    await expect(editorOf(page)).toHaveCount(0);
    await expect(page.getByTestId('challenge-masked')).toContainText('Start the timed attempt');
    await expect(page.getByTestId('challenge-continue-untimed')).toHaveCount(0);
    await expect(page.getByTestId('challenge-submit')).toHaveAttribute('aria-disabled', 'true');
    await screenshot(
      test.info(),
      page,
      '09-required-masked',
      'timing=required keeps the real editor unmounted until Start timed; there is no untimed path.',
      'Only Start timed is offered, the mask names it, Submit is aria-disabled, and no CodeMirror editor exists.',
    );

    await startTimed(page);
    await expect(editorOf(page)).toBeVisible();
    await expect(page.getByTestId('challenge-timer')).toContainText('Timed');

    // Pause masks every solving control and blocks direct Submit.
    await page.getByTestId('challenge-pause').click();
    await expect(editorOf(page)).toHaveCount(0);
    await expect(page.getByTestId('challenge-masked')).toContainText('paused');
    await expect(page.getByTestId('challenge-submit')).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getByTestId('challenge-resume')).toBeVisible();
    await page.getByTestId('challenge-resume').click();
    await expect(editorOf(page)).toBeVisible();

    await setSql(page, 'SELECT 1 AS value');
    await submit(page);
    await expect(page.getByTestId('challenge-feedback')).toContainText('Attempt complete');
    await screenshot(
      test.info(),
      page,
      '10-required-timed-complete',
      'Resume restores the editor and a correct timed submission completes with a frozen solve time.',
      `Feedback says Attempt complete; the timer note is frozen; editor draft was ${(await readEditorText(page)).length} characters.`,
    );
    expect(audit.unexpected).toEqual([]);
  });

  test('timing=optional Continue untimed fixes the mode for the attempt', async ({
    page,
    context,
  }) => {
    const audit = await installTransportAudit(context);
    await openChallenge(page, qaChallengeHref('qa-timing-optional-shared-sql'));
    await continueUntimed(page);
    await expect(page.getByTestId('challenge-start-timed')).toHaveCount(0);
    await expect(page.getByTestId('challenge-timer')).toContainText('Untimed');
    // Two independent required SQL parts share one editor but retain separate drafts.
    await expect(page.getByTestId('challenge-edit-sql-value-one')).toBeVisible();
    await setSql(page, 'SELECT 1 AS value');
    await page.getByTestId('challenge-edit-sql-value-two').click();
    await expect(editorOf(page)).toHaveText('');
    await setSql(page, 'SELECT 2 AS value');
    await submit(page);
    await expect(page.getByTestId('challenge-feedback')).toContainText('Attempt complete');
    await expect(page.getByTestId('challenge-completed-history')).toContainText(
      '1 completed attempt',
    );
    // A completed attempt is immutable: Reset and a fresh untimed attempt are required before the
    // negative shared-SQL submission. Editing the completed attempt is not a product path.
    await confirmReset(page, true);
    await continueUntimed(page);
    // One shared SQL cannot satisfy both parts.
    await setSql(page, 'SELECT 1 AS value');
    await page.getByTestId('challenge-edit-sql-value-two').click();
    await setSql(page, 'SELECT 1 AS value');
    await submit(page);
    await expect(page.getByTestId('challenge-feedback')).toContainText('Attempt incomplete');
    await expect(outcome(page, 'value-one')).toContainText('pass');
    await expect(outcome(page, 'value-two')).toContainText('fail');
    await expect(page.getByTestId('challenge-completed-history')).toContainText(
      '1 completed attempt',
    );
    expect(audit.unexpected).toEqual([]);
  });
});

test.describe('assistance and answer kinds', () => {
  test.beforeEach(async ({ context }) => {
    await installWorkerProbe(context);
  });

  test('progressive hints and Reveal mark assistance, survive reload and never complete alone', async ({
    page,
    context,
  }) => {
    const audit = await installTransportAudit(context);
    await openChallenge(page, qaChallengeHref('qa-timing-off-select1'));
    await expect(page.getByTestId('challenge-hint-hint-1')).toHaveCount(0);
    await page.getByTestId('challenge-hint').click();
    await expect(page.getByTestId('challenge-hint-hint-1')).toBeVisible();
    await expect(page.getByTestId('challenge-hint-hint-2')).toHaveCount(0);
    await page.getByTestId('challenge-reveal').click();
    await expect(page.getByTestId('challenge-reference-select-one')).toContainText('SELECT 1 AS value');
    await expect(page.getByTestId('challenge-assisted')).toContainText('Assisted');
    await expect(page.getByTestId('challenge-completed-history')).toHaveCount(0);
    await expect(page.getByTestId('challenge-announcement')).not.toContainText('complete.');
    await screenshot(
      test.info(),
      page,
      '11-hint-and-reveal-assisted',
      'Hints arrive one at a time, Reveal shows the reference, both mark the attempt assisted, and neither completes it.',
      'Hint 1 is present and hint 2 is not; the reference text is visible; an Assisted badge is shown; no completion exists.',
    );

    await page.reload();
    await waitChallengeReady(page);
    await expect(page.getByTestId('challenge-assisted')).toBeVisible();
    await expect(page.getByTestId('challenge-hint-hint-1')).toBeVisible();
    await expect(page.getByTestId('challenge-reference-select-one')).toBeVisible();

    // Completion still requires the passing submission itself.
    await setSql(page, 'SELECT 1 AS value');
    await submit(page);
    await expect(page.getByTestId('challenge-feedback')).toContainText('Attempt complete');
    await expect(page.getByTestId('challenge-assisted')).toBeVisible();
    expect(audit.unexpected).toEqual([]);
  });

  test('mixed SQL + structured + Check answers: wrong or missing parts stay incomplete', async ({
    page,
    context,
  }, testInfo) => {
    const audit = await installTransportAudit(context);
    await openChallenge(page, qaChallengeHref('qa-mixed-answer-kinds'));
    await startTimed(page);
    await expect(page.getByTestId('challenge-part-duplicate-groups')).toBeVisible();
    await setSql(
      page,
      'SELECT email, COUNT(*) AS duplicate_count FROM customers GROUP BY email HAVING COUNT(*) > 1 ORDER BY email',
    );

    // Missing structured + Check: correct SQL alone is incomplete.
    await submit(page);
    await expect(page.getByTestId('challenge-feedback')).toContainText('Attempt incomplete');
    await expect(outcome(page, 'duplicate-groups')).toContainText('pass');
    // A required answer that was never supplied is reported as a failing/unknown part, never a pass.
    await expect(outcome(page, 'diagnosis')).toContainText(/fail|unknown/);
    await expect(outcome(page, 'recurrence-check')).toContainText(/fail|unknown/);
    await expect(outcome(page, 'diagnosis')).not.toContainText('pass');
    await expect(outcome(page, 'recurrence-check')).not.toContainText('pass');

    // Wrong structured choice with a correct Check still fails.
    const rootCause = labelledSelect(page, 'Root cause');
    await chooseSelect(page, rootCause, 'Only a missing unique index');
    await chooseMultiSelect(page, labelledSelect(page, 'Remediation'), [
      'Deduplicate, then constrain exact email values',
    ]);
    await chooseSelect(
      page,
      page
        .getByTestId('challenge-check-scope-recurrence-check')
        .getByRole('button'),
      'set',
    );
    await chooseSelect(
      page,
      page
        .getByTestId('challenge-check-kind-recurrence-check')
        .getByRole('button'),
      'row-count',
    );
    await chooseSelect(
      page,
      page
        .getByTestId('challenge-check-severity-recurrence-check')
        .getByRole('button'),
      'critical',
    );
    await page.getByTestId('challenge-check-count-recurrence-check').fill('0');
    await chooseSelect(
      page,
      labelledSelect(page, 'Saved training query'),
      'check/duplicate-emails',
    );
    await submit(page);
    await expect(page.getByTestId('challenge-feedback')).toContainText('Attempt incomplete');
    await expect(outcome(page, 'diagnosis')).toContainText('fail');
    await expect(outcome(page, 'recurrence-check')).toContainText('pass');
    await screenshot(
      testInfo,
      page,
      '12-mixed-wrong-structured',
      'Correct SQL and a correct Check definition do not compensate for a wrong closed structured answer.',
      'Diagnosis reports fail; SQL and recurrence Check report pass; the attempt stays incomplete.',
    );

    // Wrong Check query (negative control) with an otherwise correct answer still fails.
    await chooseSelect(page, rootCause, 'Duplicate customer rows for one exact email');
    await chooseSelect(
      page,
      labelledSelect(page, 'Saved training query'),
      'check/always-empty',
    );
    await submit(page);
    await expect(page.getByTestId('challenge-feedback')).toContainText('Attempt incomplete');
    await expect(outcome(page, 'recurrence-check')).toContainText('fail');
    await expect(outcome(page, 'diagnosis')).toContainText('pass');

    // Correct all three required parts.
    await chooseSelect(
      page,
      labelledSelect(page, 'Saved training query'),
      'check/duplicate-emails',
    );
    await submit(page);
    await expect(page.getByTestId('challenge-feedback')).toContainText('Attempt complete');
    await expect(outcome(page, 'duplicate-groups')).toContainText('pass');
    await expect(outcome(page, 'diagnosis')).toContainText('pass');
    await expect(outcome(page, 'recurrence-check')).toContainText('pass');
    await screenshot(
      testInfo,
      page,
      '13-mixed-correct-all-parts',
      'Only all three required parts passing completes the mixed challenge through the real selects and typed Check expectation.',
      'SQL, structured diagnosis and recurrence Check all report pass; the feedback says Attempt complete.',
    );
    expect(audit.unexpected).toEqual([]);
  });

  test('Pause dismisses an open IonSelect popover and masks its owning fields', async ({
    page,
    context,
  }) => {
    const audit = await installTransportAudit(context);
    await openChallenge(page, qaChallengeHref('qa-mixed-answer-kinds'));
    await startTimed(page);
    const rootCause = labelledSelect(page, 'Root cause');
    const popover = await openSelect(page, rootCause);
    const pause = page.getByTestId('challenge-pause');
    await expect(pause).toBeVisible();
    // Controlled action: the open owned IonSelect popover's backdrop owns pointer input, so this
    // directly activates the real Pause control. It is not proof of ordinary user hit-testing.
    await pause.evaluate((element) => (element as HTMLElement).click());
    await expect(popover).toBeHidden();
    await expect(page.getByTestId('challenge-masked')).toContainText('paused');
    // Masking unmounts the solving controls via @if, so the accessibility contract is absence, not
    // a disabled attribute: nothing masked may remain focusable or present.
    await expect(rootCause).toHaveCount(0);
    await expect(page.getByTestId('challenge-check-count-recurrence-check')).toHaveCount(0);
    await expect(page.getByTestId('challenge-parts')).toHaveCount(0);
    await expect(page.getByTestId('challenge-assistance')).toHaveCount(0);
    await expect(editorOf(page)).toHaveCount(0);
    await expect(page.getByTestId('challenge-submit')).toHaveAttribute('aria-disabled', 'true');
    await page.getByTestId('challenge-resume').click();
    await expect(page.getByTestId('challenge-masked')).toHaveCount(0);
    await expect(rootCause).toBeVisible();
    await expect(page.getByTestId('challenge-check-count-recurrence-check')).toBeEnabled();
    expect(audit.unexpected).toEqual([]);
  });
});
