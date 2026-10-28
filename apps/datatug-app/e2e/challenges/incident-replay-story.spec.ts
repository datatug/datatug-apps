import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { installFakeGithub } from '../helpers/fake-github';
import {
  attachJson,
  type BlockedAuthBootstrap,
  challengeControl,
  challengePanel,
  chooseMultiSelect,
  chooseSelect,
  installTransportAudit,
  installWorkerProbe,
  labelledSelect,
  readEditorText,
  screenshot,
  setSql,
  waitChallengeReady,
  workerActivity,
} from './challenge-page';
import {
  ABSENT_CONFIG_WALKTHROUGH_ID,
  INCIDENT_REPLAY_CHAPTER_IDS,
  INCIDENT_REPLAY_CHAPTER_TITLES,
  INCIDENT_REPLAY_COMMIT,
  INCIDENT_REPLAY_FOLDER,
  INCIDENT_REPLAY_WALKTHROUGH_ID,
  PREVENTION_ALWAYS_EMPTY_SQL,
  PREVENTION_CHECK_SQL,
  PREVENTION_SINGLE_ORDER_SQL,
  caseEvidenceIds,
  fillChapterAnswers,
  fillPreventionCheckExpectation,
  incidentReplayPin,
  submitAndExpectComplete,
  submitAndExpectIncomplete,
  verifyIncidentReplayCheckout,
  type IncidentReplayChapterId,
} from './incident-replay-content';
import {
  advanceCompletedChapter,
  INCIDENT_REPLAY_GUIDED_STEPS,
} from './walkthrough-chapter-advance';

/**
 * The actual, published Phantom Orders replay.
 *
 * Every byte is read from the exact `demo-incident-replay` checkout
 * (`37eb65c4…`): the real declaration, training package, narratives, evidence
 * and SQLite fixtures. GitHub transport is the lane's checkout-backed fake at
 * that immutable commit; grading, SQLite, the native worker and every control
 * are the production ones. Nothing here injects a completion, a manifest or a
 * validation message.
 */

const PIN = incidentReplayPin();
const PROJECT_PAGE = `/project/github.com/datatug/datatug-demo-project/${INCIDENT_REPLAY_FOLDER}/-`;
const alias = (chapterId: string): string =>
  `/stories/${INCIDENT_REPLAY_WALKTHROUGH_ID}/v/1/cases/${chapterId}`;
const chapterUrl = (chapterId: string, mode: 'guided' | 'explore' = 'guided') =>
  `${PROJECT_PAGE}/walkthrough/${INCIDENT_REPLAY_WALKTHROUGH_ID}/${chapterId}?ref=${INCIDENT_REPLAY_COMMIT}&mode=${mode}`;
const absentConfigUrl = `${PROJECT_PAGE}/walkthrough/${ABSENT_CONFIG_WALKTHROUGH_ID}/root-cause?ref=${INCIDENT_REPLAY_COMMIT}&mode=guided`;

const CHAPTER_INDEX: Readonly<Record<IncidentReplayChapterId, number>> = {
  'duplicate-payments': 1,
  'payment-impact': 2,
  'failure-window': 3,
  'retry-evidence': 4,
  'root-cause': 5,
  prevention: 6,
};

/** The authored chapter after this one, or `null` for the story's last chapter. */
function followingChapterTitle(
  chapterId: IncidentReplayChapterId,
): string | null {
  const nextIndex = CHAPTER_INDEX[chapterId];
  if (nextIndex >= INCIDENT_REPLAY_CHAPTER_IDS.length) return null;
  return INCIDENT_REPLAY_CHAPTER_TITLES[INCIDENT_REPLAY_CHAPTER_IDS[nextIndex]];
}

test.beforeAll(() => {
  verifyIncidentReplayCheckout(PIN.dir);
});

function decodeRequests(requests: readonly string[]): string[] {
  return requests.map((request) => {
    try {
      return decodeURIComponent(request);
    } catch {
      return request;
    }
  });
}

function assertPinnedGithubTransport(
  decoded: readonly string[],
): void {
  const github = decoded.filter((request) =>
    /https:\/\/(?:api\.github\.com|raw\.githubusercontent\.com|cdn\.jsdelivr\.net)\//u.test(
      request,
    ),
  );
  expect(github.length).toBeGreaterThan(0);
  for (const request of github) {
    if (
      request.startsWith(
        'GET https://api.github.com/repos/datatug/datatug-demo-project',
      )
    ) {
      continue;
    }
    expect(
      request,
      'every GitHub asset read must be the exact immutable story commit',
    ).toContain(`/${INCIDENT_REPLAY_COMMIT}/`);
  }
  const canonicalChallenge =
    /\/demo-project-1\/challenges\/(?:duplicate-payments|payment-impact|failure-window|retry-evidence|root-cause|prevention|root-cause-absent-config)\//u;
  expect(
    decoded.filter((request) => canonicalChallenge.test(request)),
    'no canonical challenge manifest or fixture may be read as a fallback',
  ).toEqual([]);
}

/**
 * Accepted foundation (challenge-execution implementation, 2026-10-25): the production Firebase
 * Auth SDK may attempt its static gapi bootstrap, which the audit aborts locally. That is a blocked
 * static-asset attempt, never a completed auth exchange; an empty ledger is valid.
 */
function expectBlockedAuthBootstrap(
  ledger: readonly BlockedAuthBootstrap[],
): void {
  for (const entry of ledger) {
    expect(entry).toEqual({
      url: `https://apis.google.com/js/api.js?onload=${entry.callback}`,
      method: 'GET',
      resourceType: 'script',
      callback: expect.stringMatching(/^__iframefcb[0-9]{1,6}$/u),
      disposition: 'aborted-blockedbyclient',
    });
  }
}

async function installStoryTransport(
  context: Parameters<typeof installFakeGithub>[0],
): Promise<void> {
  await installFakeGithub(context, [
    {
      fullName: 'datatug/datatug-demo-project',
      dir: PIN.dir,
      sha: PIN.sha,
      refs: ['HEAD', 'main'],
    },
  ]);
}

async function expectShellChapter(
  page: Page,
  chapterId: IncidentReplayChapterId,
): Promise<void> {
  await expect(page.getByTestId('walkthrough-shell')).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByTestId('walkthrough-shell-position')).toContainText(
    INCIDENT_REPLAY_CHAPTER_TITLES[chapterId],
    { timeout: 60_000 },
  );
}

async function playDialogueToWait(page: Page): Promise<void> {
  const dialogue = page.getByTestId('walkthrough-dialogue');
  const wait = page.getByTestId('walkthrough-dialogue-wait');
  await expect(dialogue).toBeVisible({ timeout: 60_000 });
  await page.getByTestId('walkthrough-dialogue-play').click();
  await expect(wait).toBeVisible({ timeout: 60_000 });
  await expect(dialogue).toHaveAttribute('data-status', 'waiting');
}

async function openWaitingChallenge(page: Page): Promise<void> {
  await page.getByTestId('walkthrough-dialogue-wait-open').click();
  // The chapter route can leave the previous query page cached (hidden) behind the active one,
  // so the panel is the one visible panel, never "any panel with this test id".
  await expect(challengePanel(page)).toBeVisible({
    timeout: 45_000,
  });
  await waitChallengeReady(page);
}

async function viewCurrentCase(
  page: Page,
  chapterId: IncidentReplayChapterId,
  testInfo: TestInfo,
): Promise<void> {
  const wait = page.getByTestId('walkthrough-dialogue-wait');
  await page.getByTestId('walkthrough-dialogue-view-case').click();
  await expect(page).toHaveURL(new RegExp(`case=${chapterId}`, 'u'), {
    timeout: 45_000,
  });
  const panel = page.getByTestId('training-case-view');
  await expect(panel).toBeVisible({ timeout: 45_000 });
  for (const evidenceId of caseEvidenceIds(PIN.dir, chapterId)) {
    await expect(panel).toContainText(evidenceId);
  }
  await expect(page.getByTestId('training-case-fiction-note')).toContainText(
    'fictional',
  );
  await screenshot(
    testInfo,
    page,
    `case-${String(CHAPTER_INDEX[chapterId])}-inspected`,
    `The Guided dialogue's View the Case action opens the current chapter's admitted ${chapterId} Case and its own evidence`,
    `Observed the ${chapterId} panel with ${String(caseEvidenceIds(PIN.dir, chapterId).length)} linked evidence ids and a fictional-content note while the guide stayed waiting`,
  );
  await page.getByTestId('training-case-back').click();
  await expect(wait).toBeVisible({ timeout: 45_000 });
  await expect(page.getByTestId('walkthrough-shell-position')).toContainText(
    INCIDENT_REPLAY_CHAPTER_TITLES[chapterId],
  );
}

/**
 * The actual 37eb prevention Check matrix, all through the real UI and worker.
 * The correct saved reference body and a complete expectation still fail with
 * no authored Check draft; an always-empty query and an order-1002-only query
 * fail their declared fixture cases. The caller then authors the exact Check
 * SQL and must pass broken→fail, repaired→pass and mutated→fail.
 */
async function exercisePreventionCheckNegatives(
  page: Page,
  testInfo: TestInfo,
): Promise<void> {
  // The real declared parts: the `affected-orders` SQL answer and the `check`
  // Check-definition answer. A synthetic fixture can never stand in for them.
  await expect(
    challengeControl(page, 'challenge-edit-sql-affected-orders'),
  ).toBeVisible();
  await fillChapterAnswers(page, 'prevention');
  await fillPreventionCheckExpectation(page);

  const binding = challengeControl(page, 'challenge-check-binding-check');
  await expect(binding).toBeVisible();
  await expect(binding).toContainText('prevention');
  await expect(binding).toContainText(/saved body is not used/iu);
  await expect(challengeControl(page, 'challenge-check-query-check')).toHaveCount(0);

  const feedback = challengeControl(page, 'challenge-feedback');
  const wait = page.getByTestId('walkthrough-dialogue-wait');
  const status = page.getByTestId('walkthrough-shell-step-status');

  // Correct SQL, citations and expectation, but no authored Check draft. The
  // bound saved reference body is correct and still cannot pass on its behalf.
  await submitAndExpectIncomplete(page);
  await expect(feedback).toContainText('has no SQL to execute');
  await expect(wait).toBeVisible();
  await expect(status).toHaveAttribute('data-status', 'pending');

  await challengeControl(page, 'challenge-edit-check-check').click();
  await expect(
    challengeControl(page, 'challenge-check-draft-empty'),
  ).toBeVisible();
  expect((await readEditorText(page)).trim()).toBe('');

  // A query that can never see the broken base fixture cannot be a prevention
  // Check.
  await setSql(page, PREVENTION_ALWAYS_EMPTY_SQL);
  await submitAndExpectIncomplete(page);
  await expect(feedback).toContainText(
    'fixture "base" expected fail, observed pass',
  );
  await expect(wait).toBeVisible();
  await expect(status).toHaveAttribute('data-status', 'pending');

  // A query that only names order 1002 cannot detect the different affected
  // order in the mutated fixture, which must still fail.
  await setSql(page, PREVENTION_SINGLE_ORDER_SQL);
  await submitAndExpectIncomplete(page);
  await expect(feedback).toContainText(
    'fixture "mutated" expected fail, observed pass',
  );
  await expect(wait).toBeVisible();
  await expect(status).toHaveAttribute('data-status', 'pending');

  await screenshot(
    testInfo,
    page,
    '08-prevention-check-negatives',
    'The actual 37eb prevention Check rejects the correct saved reference body without an authored draft, an always-empty query and an order-1002-only query',
    'Observed three incomplete attempts on the real worker with the Check step still pending',
  );
}

/**
 * Completes the current chapter's dialogue and challenge through the real UI,
 * then advances with the guide's Next control. No direct URL jump is used to
 * move between chapters.
 */
async function runChapter(
  page: Page,
  chapterId: IncidentReplayChapterId,
  options: {
    readonly wrongFirst?: boolean;
    readonly inspectCase?: boolean;
    readonly check?: boolean;
    readonly structured?: boolean;
    readonly beforeAnswers?: (page: Page) => Promise<void>;
    readonly testInfo?: TestInfo;
  } = {},
): Promise<void> {
  await expectShellChapter(page, chapterId);
  await playDialogueToWait(page);
  if (options.inspectCase === true && options.testInfo !== undefined) {
    await viewCurrentCase(page, chapterId, options.testInfo);
  }
  await openWaitingChallenge(page);

  if (options.wrongFirst === true) {
    await setSql(page, 'SELECT 0 AS order_id, 0 AS successful_count;');
    await submitAndExpectIncomplete(page);
    await expect(page.getByTestId('walkthrough-dialogue-wait')).toBeVisible();
  }

  if (options.beforeAnswers !== undefined) {
    await options.beforeAnswers(page);
  }

  await fillChapterAnswers(page, chapterId, {
    check: options.check === true,
    ...(options.structured === undefined
      ? {}
      : { structured: options.structured }),
  });
  if (chapterId === 'prevention' && options.check === true) {
    // The Check draft is the learner-authored SQL, not the saved reference.
    expect((await readEditorText(page)).trim()).toBe(
      PREVENTION_CHECK_SQL.trim(),
    );
  }
  await submitAndExpectComplete(page);
  if (chapterId === 'prevention' && options.check === true) {
    // The authored Check passes only when the native worker observes the real
    // broken→fail, repaired→pass and mutated→fail matrix.
    await expect(
      challengeControl(page, 'challenge-outcome-check').locator('ion-badge'),
    ).toHaveText('pass');
    const feedback = challengeControl(page, 'challenge-feedback');
    for (const fixtureId of ['base', 'repaired', 'mutated'] as const) {
      await expect(feedback).toContainText(`(${fixtureId}) · pass`);
    }
  }
  // The pass releases the authored debrief. Advance through the chapter's
  // declared completed steps one real Next at a time so the exit label names
  // the chapter it actually opens.
  await advanceCompletedChapter(page, {
    chapterTitle: INCIDENT_REPLAY_CHAPTER_TITLES[chapterId],
    guidedSteps: INCIDENT_REPLAY_GUIDED_STEPS,
    nextChapterTitle: followingChapterTitle(chapterId),
  });
}

test.describe('published Phantom Orders replay', () => {
  test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'the complete six-chapter real-worker story runs once in Chromium; the direct-case journey proves the same worker cross-browser',
  );

  test('A: public alias Case 1 → Guided six chapters → genuine 6/6 with version and assistance', async ({
    context,
    page,
  }, testInfo) => {
    test.setTimeout(900_000);
    await installWorkerProbe(context);
    await installStoryTransport(context);
    const audit = await installTransportAudit(context);
    await page.setViewportSize({ width: 1280, height: 900 });

    await page.goto(alias('duplicate-payments'));
    // The router may normalize the query order (mode first, ref last), so
    // assert the exact story chapter, pinned ref and Guided mode on the parsed
    // URL instead of a brittle parameter-order regular expression.
    await page.waitForURL(
      (url) =>
        url.pathname ===
          `${PROJECT_PAGE}/walkthrough/${INCIDENT_REPLAY_WALKTHROUGH_ID}/duplicate-payments` &&
        url.searchParams.get('ref') === INCIDENT_REPLAY_COMMIT &&
        url.searchParams.get('mode') === 'guided',
      { timeout: 60_000 },
    );
    await screenshot(
      testInfo,
      page,
      '00-public-alias-admitted',
      'The anonymous public alias /stories/phantom-orders/v/1/cases/duplicate-payments resolves to the canonical pinned chapter in Guided mode',
      `Observed ${page.url()} after the real metadata + declaration reads at ${INCIDENT_REPLAY_COMMIT.slice(0, 10)}`,
    );

    for (const [index, chapterId] of INCIDENT_REPLAY_CHAPTER_IDS.entries()) {
      await runChapter(page, chapterId, {
        wrongFirst: index === 0,
        inspectCase: index === 0,
        check: chapterId === 'prevention',
        ...(chapterId === 'prevention'
          ? {
              // The negative matrix above already authored the real citations;
              // re-opening the multi-select would toggle them off.
              structured: false,
              beforeAnswers: (current: Page) =>
                exercisePreventionCheckNegatives(current, testInfo),
            }
          : {}),
        testInfo,
      });
    }

    const progress = page.getByTestId('walkthrough-training-progress');
    await expect(progress).toBeVisible({ timeout: 90_000 });
    await expect(progress).toHaveAttribute('data-complete', 'true');
    await expect(
      page.getByTestId('walkthrough-training-progress-heading'),
    ).toHaveText('Story complete');
    await expect(progress).toContainText('6 of 6 challenge chapters solved');
    await expect(
      page.getByTestId('walkthrough-training-progress-checkpoints'),
    ).toContainText('6 of 6 mapped checkpoints accepted');
    await expect(
      page.getByTestId('walkthrough-training-progress-revision'),
    ).toContainText(INCIDENT_REPLAY_COMMIT.slice(0, 7));
    await expect(
      page.getByTestId('walkthrough-training-progress-revision'),
    ).toContainText('package revision 1');
    const assistance = page.getByTestId(
      'walkthrough-training-progress-assistance',
    );
    await expect(assistance).toContainText(/accepted validation/u);
    await expect(assistance).not.toContainText('unknown assistance');
    const statement = page.getByTestId(
      'walkthrough-training-progress-statement',
    );
    await expect(statement).toContainText('Story complete');
    await expect(statement).toContainText(
      'every step available in this mode and mapped checkpoint is accepted',
    );
    await expect(statement).not.toContainText('Progress only');
    await expect(page.getByTestId('walkthrough-training-no-incomplete')).toBeVisible();
    await expect(page.getByTestId('walkthrough-training-replay')).toBeEnabled();
    await expect(page.getByTestId('walkthrough-training-finish')).toBeEnabled();
    await screenshot(
      testInfo,
      page,
      '09-six-of-six-story-complete',
      'All six Guided chapters show a genuine 6/6 story completion with exact pins, honest assistance and a usable Replay/Finish offer',
      `Observed Story complete, 6 of 6 challenge chapters and 6 of 6 mapped checkpoints at content ${INCIDENT_REPLAY_COMMIT.slice(0, 7)}`,
    );

    const decoded = decodeRequests(audit.requests);
    assertPinnedGithubTransport(decoded);
    expect(audit.unexpected).toEqual([]);
    expect(audit.blockedTelemetry).toEqual([]);
    expectBlockedAuthBootstrap(audit.blockedAuthBootstrap);
    const workers = await workerActivity(page);
    expect(workers.workers).toBeGreaterThan(0);
    // Six authored chapter submissions were graded by the native worker; a
    // rendering-only summary can never produce these reply counts.
    expect(workers.replies).toBeGreaterThanOrEqual(6);
    expect(workers.memoryBytes.some((bytes) => bytes > 0)).toBe(true);

    attachJson(testInfo, 'incident-replay-six-case', {
      kind: 'incident-replay-six-case/v1',
      pin: { id: 'demo-incident-replay', commit: PIN.sha },
      chapters: [...INCIDENT_REPLAY_CHAPTER_IDS],
      summary: {
        solved: 6,
        challengeChapters: 6,
        checkpoints: 6,
        assistance: (await assistance.textContent()) ?? '',
      },
      transport: {
        requests: audit.requests.length,
        unexpected: audit.unexpected,
        blockedTelemetry: audit.blockedTelemetry,
        blockedAuthBootstrap: audit.blockedAuthBootstrap,
      },
      workers: {
        workers: workers.workers,
        replies: workers.replies,
        maxMemoryBytes: Math.max(...workers.memoryBytes),
      },
    });
  });
});

test.describe('published Phantom Orders direct Case 4 journey', () => {
  test('B: direct public Case 4 → cold reload → 4-6 → honest 3/6 and earlier not-started links', async ({
    context,
    page,
  }, testInfo) => {
    test.setTimeout(900_000);
    await installWorkerProbe(context);
    await installStoryTransport(context);
    const audit = await installTransportAudit(context);
    await page.setViewportSize({ width: 1280, height: 900 });

    await page.goto(alias('retry-evidence'));
    await expectShellChapter(page, 'retry-evidence');
    await playDialogueToWait(page);
    await openWaitingChallenge(page);

    // The pending query is a real draft, not yet submitted.
    await fillChapterAnswers(page, 'retry-evidence');
    const draftBefore = await readEditorText(page);
    expect(draftBefore).toContain('retry_events');

    // Cold reload the pending challenge query URL: the shell and the retained
    // draft must both come back from the exact pins, and the exchange is a pure
    // paused reconstruction at the saved cursor. It neither replays the
    // authored delay nor executes/consumes the unresolved checkpoint, so the
    // wait appears only when the real Play control resumes.
    await page.reload();
    await waitChallengeReady(page);
    const dialogue = page.getByTestId('walkthrough-dialogue');
    await expect(dialogue).toBeVisible({ timeout: 60_000 });
    await expect(dialogue).toHaveAttribute('data-status', 'paused', {
      timeout: 60_000,
    });
    await expect(page.getByTestId('walkthrough-dialogue-wait')).toBeHidden();
    await expect(page.getByTestId('walkthrough-shell-position')).toContainText(
      INCIDENT_REPLAY_CHAPTER_TITLES['retry-evidence'],
    );
    const status = page.getByTestId('walkthrough-shell-step-status');
    await expect(status).toHaveAttribute('data-status', 'pending');
    // The persisted editor text is restored byte-for-byte before anything is
    // refilled: not merely a draft that still mentions the table.
    expect(await readEditorText(page)).toBe(draftBefore);

    // Resuming Play restores the unresolved barrier: the next checkpoint still
    // waits for a validated pass and is never auto-played on reload.
    await page.getByTestId('walkthrough-dialogue-play').click();
    await expect(page.getByTestId('walkthrough-dialogue-wait')).toBeVisible({
      timeout: 60_000,
    });
    await expect(status).toHaveAttribute('data-status', 'pending');

    // Watch is reference-only: after it reaches the segment end, Play restarts
    // a fresh lifetime at the same position, and its next real Play press stops
    // again at the unresolved checkpoint; a seek/End awards no step.
    await page.getByTestId('walkthrough-dialogue-mode-watch').click();
    await page.getByTestId('walkthrough-dialogue-play').click();
    await expect(dialogue).toHaveAttribute(
      'data-status',
      /(?:segment-end|ended)/u,
      { timeout: 60_000 },
    );
    await page.getByTestId('walkthrough-dialogue-mode-play').click();
    await expect(dialogue).toHaveAttribute('data-status', 'paused', {
      timeout: 60_000,
    });
    await page.getByTestId('walkthrough-dialogue-play').click();
    await expect(page.getByTestId('walkthrough-dialogue-wait')).toBeVisible({
      timeout: 60_000,
    });
    await expect(status).toHaveAttribute('data-status', 'pending');
    await page.getByTestId('walkthrough-dialogue-end').click();
    await expect(status).toHaveAttribute('data-status', 'pending');

    // End is a pure paused reconstruction at the segment end: it never
    // auto-plays the presentation. The learner explicitly resumes through the
    // real Play control to return to the unresolved wait before grading.
    await page.getByTestId('walkthrough-dialogue-play').click();
    await expect(page.getByTestId('walkthrough-dialogue-wait')).toBeVisible({
      timeout: 60_000,
    });
    await expect(status).toHaveAttribute('data-status', 'pending');

    // Typed structured answers are session memory only: the approved
    // challenge-execution contract persists bounded ids/pins, editor text,
    // assistance and completion, not evidence selections. The SQL draft and the
    // paused narrative survived the reload above, but the selects were cleared,
    // so the learner re-enters them through the same real controls before the
    // retry passes. No fixture, grade or part requirement changes here.
    await fillChapterAnswers(page, 'retry-evidence');

    await submitAndExpectComplete(page);
    await advanceCompletedChapter(page, {
      chapterTitle: INCIDENT_REPLAY_CHAPTER_TITLES['retry-evidence'],
      guidedSteps: INCIDENT_REPLAY_GUIDED_STEPS,
      nextChapterTitle: INCIDENT_REPLAY_CHAPTER_TITLES['root-cause'],
    });

    await runChapter(page, 'root-cause');
    await runChapter(page, 'prevention', { check: true });

    const progress = page.getByTestId('walkthrough-training-progress');
    await expect(progress).toBeVisible({ timeout: 90_000 });
    await expect(progress).not.toHaveAttribute('data-complete', 'true');
    await expect(progress).toContainText('3 of 6 challenge chapters solved');
    await expect(
      page.getByTestId('walkthrough-training-progress-checkpoints'),
    ).toContainText('3 of 6 mapped checkpoints accepted');
    // The partial branch keeps its honesty caveat: a later direct entry never
    // claims the chapters it did not visit.
    const statement = page.getByTestId(
      'walkthrough-training-progress-statement',
    );
    await expect(statement).toContainText('Progress only');
    await expect(statement).toContainText(
      'Nothing here claims a pass that was not accepted',
    );
    const offer = page.getByTestId('walkthrough-training-end-offer');
    await expect(offer).toBeVisible({ timeout: 60_000 });
    for (const chapterId of [
      'duplicate-payments',
      'payment-impact',
      'failure-window',
    ] as const) {
      await expect(
        page.getByTestId(`walkthrough-training-incomplete-${chapterId}`),
      ).toBeVisible();
    }
    await expect(
      page.getByTestId('walkthrough-training-incomplete-retry-evidence'),
    ).toHaveCount(0);
    await expect(offer).toContainText('Not started');
    await screenshot(
      testInfo,
      page,
      '10-direct-case-four-honest-progress',
      'A direct Case 4 entry completes only chapters 4-6 and honestly reports 3 of 6 with earlier chapters not started',
      'Observed 3 of 6 challenge chapters solved and links only to chapters 1-3',
    );

    // An accepted revisit resumes genuine evidence and starts no new worker.
    // The canonical chapter URL is a hard document navigation: the probe's
    // `window` state is re-created with the fresh document, so the count read
    // here is that document's own workers, not a cumulative one. Zero is the
    // real no-resubmit/no-regrade proof for the accepted revisit.
    await page.goto(chapterUrl('retry-evidence'));
    await expectShellChapter(page, 'retry-evidence');
    // The restored chapter is a completed-mode view: every Guided step is
    // completed and there is intentionally no active step, so the shell renders
    // no step status at all. Prove that whole view instead of inventing one.
    await expect(page.getByTestId('walkthrough-terminal')).toHaveText(
      'All steps in this mode are completed.',
    );
    const chapterCard = page.getByTestId('walkthrough-chapter');
    for (const stepTitle of [
      'Investigate with the team, then debrief',
      'Solve the pinned challenge',
    ]) {
      const stepItem = chapterCard.getByRole('listitem').filter({
        has: page.getByRole('heading', {
          level: 2,
          name: stepTitle,
          exact: true,
        }),
      });
      await expect(stepItem).toHaveCount(1);
      await expect(
        stepItem.getByText('Completed', { exact: true }),
      ).toBeVisible();
    }
    await expect(page.getByTestId('walkthrough-shell-next')).toHaveText(
      'Next: Prove the root cause',
    );
    await expect(status).toHaveCount(0);
    await expect(page.getByTestId('walkthrough-dialogue-wait')).toBeHidden();
    const workersAfterRevisit = await workerActivity(page);
    expect(workersAfterRevisit.workers).toBe(0);

    const decoded = decodeRequests(audit.requests);
    assertPinnedGithubTransport(decoded);
    expect(audit.unexpected).toEqual([]);
    expect(audit.blockedTelemetry).toEqual([]);
    expectBlockedAuthBootstrap(audit.blockedAuthBootstrap);
    attachJson(testInfo, 'incident-replay-direct-four', {
      kind: 'incident-replay-direct-four/v1',
      pin: { id: 'demo-incident-replay', commit: PIN.sha },
      directChapter: 'retry-evidence',
      completed: ['retry-evidence', 'root-cause', 'prevention'],
      pendingReload: true,
      assistance: await progress
        .getByTestId('walkthrough-training-progress-assistance')
        .textContent(),
      transport: {
        requests: audit.requests.length,
        unexpected: audit.unexpected,
        blockedTelemetry: audit.blockedTelemetry,
        blockedAuthBootstrap: audit.blockedAuthBootstrap,
      },
    });
  });
});

test.describe('published Phantom Orders absent-config variant', () => {
  test.skip(
    ({ browserName }) => browserName !== 'chromium',
    'the absent-config uncertainty variant is proved once in Chromium',
  );

  test('C: normal package declaration, insufficient evidence accepted, named deployment rejected', async ({
    context,
    page,
  }, testInfo) => {
    test.setTimeout(600_000);
    await installWorkerProbe(context);
    await installStoryTransport(context);
    const audit = await installTransportAudit(context);
    await page.setViewportSize({ width: 1280, height: 900 });

    await page.goto(absentConfigUrl);
    await expectShellChapter(page, 'root-cause');
    await playDialogueToWait(page);
    await openWaitingChallenge(page);

    // Correct SQL and uncertainty-respecting cause/citations, but a named
    // deployment is not supported by the absent configuration diff.
    await fillChapterAnswers(page, 'root-cause', { structured: false });
    await chooseSelect(
      page,
      labelledSelect(page, 'Cause'),
      'Insufficient evidence',
    );
    await chooseSelect(
      page,
      labelledSelect(page, 'Proven causal deployment'),
      'Release pay-17',
    );
    await chooseMultiSelect(page, labelledSelect(page, 'Citations'), [
      'Trace r2 (a2/a3 duplicate request)',
      'Trace r4 (a6/a7 duplicate request)',
    ]);
    await submitAndExpectIncomplete(page);
    await expect(page.getByTestId('walkthrough-dialogue-wait')).toBeVisible();

    await chooseSelect(
      page,
      labelledSelect(page, 'Proven causal deployment'),
      'Unknown',
    );
    await submitAndExpectComplete(page);
    await expect(page.getByTestId('walkthrough-dialogue-wait')).toBeHidden({
      timeout: 60_000,
    });
    const progress = page.getByTestId('walkthrough-training-progress');
    await expect(progress).toBeVisible({ timeout: 90_000 });
    await expect(progress).toHaveAttribute('data-complete', 'true');
    await expect(progress).toContainText('1 of 1 challenge chapters solved');
    await screenshot(
      testInfo,
      page,
      '11-absent-config-uncertainty',
      'The normal absent-config declaration rejects an unsupported named deployment and accepts insufficient evidence with trace citations',
      'Observed an incomplete submission for pay-17 and Story complete after choosing Unknown',
    );

    const decoded = decodeRequests(audit.requests);
    assertPinnedGithubTransport(decoded);
    expect(audit.unexpected).toEqual([]);
    expect(audit.blockedTelemetry).toEqual([]);
    expectBlockedAuthBootstrap(audit.blockedAuthBootstrap);
    attachJson(testInfo, 'incident-replay-absent-config', {
      kind: 'incident-replay-absent-config/v1',
      pin: { id: 'demo-incident-replay', commit: PIN.sha },
      transport: {
        blockedAuthBootstrap: audit.blockedAuthBootstrap,
      },
    });
  });
});

test.describe('published Phantom Orders mobile and motion', () => {
  test('D: 375px keyboard/focus/wrapping, reduced motion and typing pause/resume', async ({
    context,
    page,
  }, testInfo) => {
    test.setTimeout(600_000);
    await installWorkerProbe(context);
    await installStoryTransport(context);
    const audit = await installTransportAudit(context);
    await page.setViewportSize({ width: 375, height: 800 });

    await page.goto(alias('duplicate-payments'));
    await expectShellChapter(page, 'duplicate-payments');
    const dialogue = page.getByTestId('walkthrough-dialogue');
    await expect(dialogue).toBeVisible({ timeout: 60_000 });

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);

    // Keyboard-only Play, then pause mid-typing and let the authored text settle.
    await dialogue.focus();
    await dialogue.press('Space');
    await page.getByTestId('walkthrough-dialogue-reduced-motion').uncheck();
    await expect
      .poll(
        async () => page.getByTestId('walkthrough-dialogue').getAttribute('data-status'),
        { timeout: 30_000 },
      )
      .not.toBe('waiting');
    await expect(
      page.locator('[data-testid^="walkthrough-dialogue-message-"]').first(),
    ).toBeVisible({ timeout: 30_000 });
    await dialogue.press('Space');
    // The command updates the coordinator's zoneless signals; the attribute is
    // painted on the next change-detection pass, so await the state instead of
    // reading a stale attribute synchronously after the key event.
    await expect(dialogue).toHaveAttribute('data-status', 'paused');

    // A real resume proof, not just a pause: while paused the revealed prefix
    // and the narrative must not advance, and no wait may appear early. Only
    // the later Play resumes the remaining authored delay to its expected wait.
    const messages = page.locator(
      '[data-testid^="walkthrough-dialogue-message-"]',
    );
    const visiblePrefixes = () =>
      page
        .locator(
          '[data-testid^="walkthrough-dialogue-message-"] [aria-hidden="true"]',
        )
        .allTextContents();
    const pausedMessageCount = await messages.count();
    const pausedPrefixes = await visiblePrefixes();
    await page.waitForTimeout(600);
    await expect(dialogue).toHaveAttribute('data-status', 'paused');
    expect(await messages.count()).toBe(pausedMessageCount);
    expect(await visiblePrefixes()).toEqual(pausedPrefixes);
    await expect(page.getByTestId('walkthrough-dialogue-wait')).toHaveCount(0);

    await page.getByTestId('walkthrough-dialogue-reduced-motion').check();
    await expect(page.locator('[data-typing="true"]')).toHaveCount(0);
    await page.getByTestId('walkthrough-dialogue-reduced-motion').uncheck();

    // The View Case action stays keyboard reachable and the Case heading takes
    // focus; closing returns to the same guide.
    const caseLink = page.getByTestId('walkthrough-dialogue-view-case');
    await caseLink.focus();
    await caseLink.press('Enter');
    await expect(page.getByTestId('training-case-view')).toBeVisible({
      timeout: 45_000,
    });
    await expect(page.getByTestId('training-case-title')).toBeFocused();
    const caseOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(caseOverflow).toBeLessThanOrEqual(1);
    await page.getByTestId('training-case-back').press('Enter');
    await expect(page.getByTestId('walkthrough-dialogue')).toBeVisible();

    // The native editor and the guide remain usable together at 375px. Play is
    // the real resume of the paused dialogue above: the still-hidden wait then
    // advances only after the remaining delay, never before it.
    await expect(page.getByTestId('walkthrough-dialogue-wait')).toHaveCount(0);
    await page.getByTestId('walkthrough-dialogue-play').click();
    await expect(page.getByTestId('walkthrough-dialogue-wait')).toBeVisible({
      timeout: 60_000,
    });
    await expect(page.locator('[data-typing="true"]')).toHaveCount(0);
    await openWaitingChallenge(page);
    await expect(challengePanel(page)).toBeVisible();
    await expect(page.getByTestId('walkthrough-shell')).toBeVisible();
    await setSql(page, 'SELECT 1;');
    await expect(
      challengeControl(page, 'challenge-sql-draft'),
    ).toContainText('SELECT 1');
    await screenshot(
      testInfo,
      page,
      '12-mobile-editor-and-guide',
      'At 375px the real SQL editor and the Guide remain usable together without horizontal overflow',
      'Observed the challenge panel and the guide shell visible at the same time with the authored SQL retained',
    );

    const decoded = decodeRequests(audit.requests);
    assertPinnedGithubTransport(decoded);
    expect(audit.unexpected).toEqual([]);
    expect(audit.blockedTelemetry).toEqual([]);
    expectBlockedAuthBootstrap(audit.blockedAuthBootstrap);
    attachJson(testInfo, 'incident-replay-mobile-motion', {
      kind: 'incident-replay-mobile-motion/v1',
      pin: { id: 'demo-incident-replay', commit: PIN.sha },
      transport: {
        blockedAuthBootstrap: audit.blockedAuthBootstrap,
      },
    });
  });
});
