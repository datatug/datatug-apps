import { expect, test } from '../helpers/demodb-guard';
import { installFakeGithub } from '../helpers/fake-github';
import {
  attachJson,
  chooseMultiSelect,
  chooseSelect,
  continueUntimed,
  installTransportAudit,
  installWorkerProbe,
  labelledSelect,
  outcome,
  readEditorText,
  runExploration,
  screenshot,
  setSql,
  submit,
  waitChallengeReady,
  workerActivity,
  workerRecords,
} from './challenge-page';
import { DEDUP_SQL } from './challenges-constants';
import {
  CHALLENGE_ID,
  DEMO_FOLDER,
  DEMO_REPO,
  EXPLANATION_MESSAGE,
  PREVENTION_ALWAYS_EMPTY_SQL,
  PREVENTION_AUTHORED_SQL,
  PREVENTION_CANONICAL_MANIFEST_PATH,
  PREVENTION_EXPLANATION_MESSAGE,
  PREVENTION_HARDCODED_SQL,
  TRAINING_CHAPTER_ID,
  TRAINING_PREVENTION_CHAPTER_ID,
  TRAINING_WALKTHROUGH_ID,
  canonicalFixturePaths,
  createTrainingLoopCheckout,
  removeTrainingLoopCheckout,
  type TrainingLoopFixture,
} from './training-loop-fixture';

/**
 * The one real `/2` challenge loop in the real DataTug UI.
 *
 * A synthetic TEST project is served from a scratch clone of the pinned demo
 * project. The challenge manifest and all nine SQLite fixtures are the published
 * delete-duplicates bytes, but they live only at the package-declared
 * `training/...` paths; the canonical `challenges/delete-duplicates` folder is
 * removed from the clone. The declaration, package index, sidecar and catalogue
 * are authored with their exact pins. The app's real GitHub reader, native
 * training admission, ChallengeExecutionService, bundled sqlite-wasm worker and
 * editor/Run/Submit controls do the rest. Nothing is injected or faked.
 *
 * This Chromium-only loop proves: a wrong real submission fails, a corrected
 * real submission passes, the dialogue resumes once from the retained native
 * pass without another submission, exploration and Watch/seek award no credit,
 * Show me keeps the guide/chapter and pinned commit, and explicit Next alone
 * changes the chapter.
 */

const PIN_DIR = process.env['DATATUG_E2E_GITHUB_FAKE'];
const PROJECT_PAGE = `/project/github.com/datatug/datatug-demo-project/${DEMO_FOLDER}/-`;
const CHAPTER_URL = `${PROJECT_PAGE}/walkthrough/${TRAINING_WALKTHROUGH_ID}/${TRAINING_CHAPTER_ID}?mode=guided`;
const CHAPTER_EXPLORE_URL = `${PROJECT_PAGE}/walkthrough/${TRAINING_WALKTHROUGH_ID}/${TRAINING_CHAPTER_ID}?mode=explore`;
const PREVENTION_CHAPTER_URL = `${PROJECT_PAGE}/walkthrough/${TRAINING_WALKTHROUGH_ID}/${TRAINING_PREVENTION_CHAPTER_ID}?mode=guided`;

test.skip(
  ({ browserName }) => browserName !== 'chromium',
  'the real-worker /2 loop runs in Chromium only',
);

test.describe('/2 challenge training loop (synthetic TEST project, real worker)', () => {
  let fixture: TrainingLoopFixture;

  test.beforeAll(() => {
    if (!PIN_DIR) {
      throw new Error(
        'This loop needs the pinned demo checkout (DATATUG_E2E_GITHUB_FAKE, set by Playwright globalSetup).',
      );
    }
    fixture = createTrainingLoopCheckout(PIN_DIR);
  });

  test.afterAll(() => {
    if (fixture) removeTrainingLoopCheckout(fixture);
  });

  test('wrong then corrected real submission resumes the dialogue exactly once', async ({
    context,
    page,
  }, testInfo) => {
    test.setTimeout(240_000);
    await installWorkerProbe(context);
    await installFakeGithub(context, [
      { fullName: DEMO_REPO, dir: fixture.dir },
    ]);
    const audit = await installTransportAudit(context);

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(CHAPTER_URL);

    const shell = page.getByTestId('walkthrough-shell');
    const position = page.getByTestId('walkthrough-shell-position');
    const heading = page.getByTestId('walkthrough-shell-heading');
    const status = page.getByTestId('walkthrough-shell-step-status');

    await expect(shell).toBeVisible({ timeout: 45_000 });
    await expect(position).toContainText('Clean duplicates', {
      timeout: 45_000,
    });
    await expect(heading).toHaveText('Remove duplicate customers');
    await expect(status).toHaveAttribute('data-status', 'pending');

    // Show me opens the ordinary challenge route and keeps the admitted guide,
    // chapter and the training source commit.
    const guidePositionBefore = (await position.textContent()) ?? '';
    await page.getByTestId('walkthrough-shell-show-target').click();
    await page.waitForURL(
      new RegExp(`/challenge/${CHALLENGE_ID}/v/1\\?commit=`),
      { timeout: 45_000 },
    );
    const challenge = await waitChallengeReady(page);
    expect(new URL(page.url()).searchParams.get('commit')).toBe(fixture.commit);
    await expect(shell).toBeVisible();
    await expect(position).toContainText('Clean duplicates');
    expect((await position.textContent()) ?? '').toContain(guidePositionBefore);
    await expect(heading).toHaveText('Remove duplicate customers');
    await screenshot(
      testInfo,
      page,
      '01-challenge-open-pinned',
      'Show me opens the package-declared challenge while the guide keeps the same chapter and step',
      `Observed the challenge route at commit ${fixture.commit.slice(0, 10)} with the guide still on "Clean duplicates"`,
    );

    await continueUntimed(page);

    // The explicit Skip control moves the guide to the dialogue before the
    // challenge is solved (Skip never completes or credits it). Play then stops
    // on the declared validation barrier while the challenge page stays open.
    await page.getByTestId('walkthrough-shell-skip').click();
    const dialogue = page.getByTestId('walkthrough-dialogue');
    const wait = page.getByTestId('walkthrough-dialogue-wait');
    await expect(dialogue).toBeVisible();
    await expect(position).toContainText('Clean duplicates');
    await expect(heading).toHaveText('Explain the result');
    await expect(status).toHaveAttribute('data-status', 'pending');
    await page.getByTestId('walkthrough-dialogue-play').click();
    await expect(wait).toBeVisible({ timeout: 30_000 });
    await expect(dialogue).toHaveAttribute('data-status', 'waiting');

    // Exploration on the real worker shows rows but never satisfies the wait.
    await setSql(page, 'SELECT count(*) AS n FROM customers;');
    const exploration = await runExploration(page, { columns: ['n'] });
    expect(exploration.kind).toBe('reply');
    await expect(wait).toBeVisible();
    await expect(status).toHaveAttribute('data-status', 'pending');

    // A real wrong submission uses native generation 1 and fails every fixture;
    // the active dialogue wait must still be waiting, now for generation 2.
    await setSql(page, DEDUP_SQL.deleteAll);
    await submit(page);
    await expect(page.getByTestId('challenge-feedback')).toContainText(
      'Attempt incomplete',
    );
    await expect(wait).toBeVisible();
    await expect(status).toHaveAttribute('data-status', 'pending');
    const workersAfterWrong = await workerActivity(page);

    // The corrected native generation 2 passes every required part and fixture
    // pin and resumes the same dialogue wait exactly once.
    await setSql(page, DEDUP_SQL.lowestIdExists);
    await submit(page);
    await expect(page.getByTestId('challenge-feedback')).toContainText(
      'Attempt complete',
    );
    await expect(wait).toBeHidden({ timeout: 30_000 });
    await expect(dialogue).toContainText(EXPLANATION_MESSAGE, {
      timeout: 30_000,
    });
    await expect(status).toHaveAttribute('data-status', 'complete', {
      timeout: 30_000,
    });
    await expect(dialogue.locator('.message')).toHaveCount(1);
    await expect(dialogue.locator('.live')).toContainText('Dialogue complete');
    const workersAfterPass = await workerActivity(page);
    expect(workersAfterPass.workers).toBeGreaterThan(workersAfterWrong.workers);
    expect(workersAfterPass.replies).toBeGreaterThan(0);
    expect(workersAfterPass.memoryBytes.some((bytes) => bytes > 0)).toBe(true);
    await screenshot(
      testInfo,
      page,
      '02-real-challenge-passed',
      'The corrected SQL passes the real bundled sqlite-wasm worker on every pinned fixture and resumes the active wait',
      `Observed attempt complete with ${String(workersAfterPass.workers)} real worker instances and WASM memory ${String(Math.max(...workersAfterPass.memoryBytes))} bytes`,
    );

    // Explicit Next alone changes the chapter; before the click it does not.
    await expect(position).toContainText('Clean duplicates');
    await page.getByTestId('walkthrough-shell-next').click();
    await expect(position).toContainText('Follow up', { timeout: 30_000 });
    await screenshot(
      testInfo,
      page,
      '03-explicit-next-chapter',
      'Only the explicit Next control leaves "Clean duplicates" for "Follow up"',
      'Observed the guide position advance to "Follow up" after the Next click',
    );

    // Transport and worker receipts.
    const decoded = audit.requests.map((request) => {
      try {
        return decodeURIComponent(request);
      } catch {
        return request;
      }
    });
    const canonical = canonicalFixturePaths(fixture.fixtureIds);
    const canonicalRequests = decoded.filter((request) =>
      canonical.some((path) => request.includes(path)),
    );
    expect(
      canonicalRequests,
      'the canonical challenge manifest/fixtures must never be read',
    ).toEqual([]);
    expect(
      decoded.some((request) =>
        request.includes('/training/actual-challenge.json'),
      ),
      'the package-declared manifest must be read',
    ).toBe(true);
    expect(audit.unexpected).toEqual([]);
    const records = await workerRecords(page);
    expect(
      records.some(
        (record) =>
          record.url.startsWith(audit.origin) && /worker-.*\.js/u.test(record.url),
      ),
      'the real bundled challenge worker must have run',
    ).toBe(true);
    attachJson(testInfo, 'training-loop-receipt', {
      kind: 'datatug-training-loop/v1',
      commit: fixture.commit,
      declarationSha256: fixture.declarationSha256,
      packageSha256: fixture.packageSha256,
      manifestSha256: fixture.manifestSha256,
      declaredManifestPath: 'training/actual-challenge.json',
      canonicalManifestPath: fixture.canonicalManifestPath,
      fixtureIds: fixture.fixtureIds,
      canonicalRequests,
      transport: {
        origin: audit.origin,
        requestCount: audit.requests.length,
        unexpected: audit.unexpected,
        blockedTelemetry: audit.blockedTelemetry,
        blockedAuthBootstrap: audit.blockedAuthBootstrap,
      },
      workers: records.map((record) => ({
        url: record.url,
        sends: record.sends,
        replies: record.replies,
        terminated: record.terminated,
        memoryBytes: record.memoryBytes,
      })),
    });
  });

  test('an Explore pass credits the challenge and a Guided revisit resumes it without resubmitting', async ({
    context,
    page,
  }, testInfo) => {
    test.setTimeout(240_000);
    await installWorkerProbe(context);
    await installFakeGithub(context, [
      { fullName: DEMO_REPO, dir: fixture.dir },
    ]);
    const audit = await installTransportAudit(context);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(CHAPTER_EXPLORE_URL);

    const shell = page.getByTestId('walkthrough-shell');
    await expect(shell).toBeVisible({ timeout: 45_000 });
    await expect(
      page.getByTestId('walkthrough-shell-checklist-toggle'),
    ).toBeVisible();

    // Explore mode opens the chapter's first navigable target. If the entry was
    // not auto-opened, the guide's own Show me action opens it.
    if ((await page.getByTestId('challenge-guided-panel').count()) === 0) {
      await page.getByTestId('walkthrough-shell-show-target').click();
    }
    await waitChallengeReady(page);
    await continueUntimed(page);

    // No dialogue wait exists in Explore mode: the whole-challenge pass is the
    // only evidence, and it must still complete the challenge step.
    await setSql(page, DEDUP_SQL.deleteAll);
    await submit(page);
    await expect(page.getByTestId('challenge-feedback')).toContainText(
      'Attempt incomplete',
    );
    await setSql(page, DEDUP_SQL.lowestIdExists);
    await submit(page);
    await expect(page.getByTestId('challenge-feedback')).toContainText(
      'Attempt complete',
    );
    const workersAfterExplorePass = await workerActivity(page);
    expect(workersAfterExplorePass.workers).toBeGreaterThan(0);
    await page.getByTestId('walkthrough-shell-checklist-toggle').click();
    const checklist = page.getByTestId('walkthrough-shell-checklist');
    await expect(checklist).toBeVisible();
    await expect(
      checklist.locator('[data-step-id="solve"] .checklist-status'),
    ).toHaveAttribute('data-status', 'complete', { timeout: 30_000 });
    await screenshot(
      testInfo,
      page,
      '05-explore-pass-credits-step',
      'An Explore-mode whole-challenge pass completes the challenge step without a dialogue wait',
      'Observed the Explore checklist mark the challenge step complete after the real pass',
    );

    // A Guided revisit uses the retained native completion: no new submission,
    // no new envelope, and the dialogue resumes at its barrier.
    await page.goto(CHAPTER_URL);
    await expect(shell).toBeVisible({ timeout: 45_000 });
    const dialogue = page.getByTestId('walkthrough-dialogue');
    const status = page.getByTestId('walkthrough-shell-step-status');
    if (!(await dialogue.isVisible().catch(() => false))) {
      await page.getByTestId('walkthrough-shell-next').click();
    }
    await expect(dialogue).toBeVisible({ timeout: 30_000 });
    const workersBeforeReplay = await workerActivity(page);

    // Watch and Start/seek are reference presentation only.
    await page.getByTestId('walkthrough-dialogue-mode-watch').click();
    await page.getByTestId('walkthrough-dialogue-start').click();
    await page.getByTestId('walkthrough-dialogue-play').click();
    await expect(dialogue).toHaveAttribute(
      'data-status',
      /(?:segment-end|ended)/u,
      { timeout: 30_000 },
    );
    await expect(status).toHaveAttribute('data-status', 'pending');

    await page.getByTestId('walkthrough-dialogue-mode-play').click();
    await page.getByTestId('walkthrough-dialogue-start').click();
    await page.getByTestId('walkthrough-dialogue-play').click();
    await expect(dialogue).toContainText(EXPLANATION_MESSAGE, {
      timeout: 30_000,
    });
    await expect(status).toHaveAttribute('data-status', 'complete', {
      timeout: 30_000,
    });
    await expect(dialogue.locator('.live')).toContainText('Dialogue complete');
    const workersAfterReplay = await workerActivity(page);
    expect(
      workersAfterReplay.workers,
      'a retained-completion revisit must not start a grading worker',
    ).toBe(workersBeforeReplay.workers);
    expect(audit.unexpected).toEqual([]);
    await screenshot(
      testInfo,
      page,
      '06-guided-revisit-resumes',
      'A Guided revisit resumes the dialogue from the retained native completion without resubmitting',
      `Observed the explanation message and a complete dialogue step with ${String(workersAfterReplay.workers)} workers (unchanged)`,
    );
  });

  test('the /2 prevention Check grades the learner draft, never the pinned saved query', async ({
    context,
    page,
  }, testInfo) => {
    test.setTimeout(240_000);
    await installWorkerProbe(context);
    await installFakeGithub(context, [
      { fullName: DEMO_REPO, dir: fixture.dir },
    ]);
    const audit = await installTransportAudit(context);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(PREVENTION_CHAPTER_URL);

    const shell = page.getByTestId('walkthrough-shell');
    await expect(shell).toBeVisible({ timeout: 45_000 });
    await expect(
      page.getByTestId('walkthrough-shell-heading'),
    ).toContainText(/prevent|Check/iu);
    await page.getByTestId('walkthrough-shell-show-target').click();
    await page.waitForURL(
      new RegExp(`/challenge/prevention/v/1\\?commit=`),
      { timeout: 45_000 },
    );
    await waitChallengeReady(page);
    expect(new URL(page.url()).searchParams.get('commit')).toBe(fixture.commit);
    await continueUntimed(page);

    // The declared saved-query binding is rendered honestly; there is no
    // saved-body selector that could award credit inside `/2`.
    const binding = page.getByTestId('challenge-check-binding-check');
    await expect(binding).toBeVisible();
    await expect(binding).toContainText('prevention');
    await expect(binding).toContainText(/saved body is not used/iu);
    await expect(page.getByTestId('challenge-check-query-check')).toHaveCount(0);
    const editCheck = page.getByTestId('challenge-edit-check-check');
    await expect(editCheck).toBeVisible();

    // Learner-owned typed Check expectation and required postmortem citations,
    // never the manifest oracle.
    await chooseSelect(
      page,
      page.getByTestId('challenge-check-scope-check').getByRole('button'),
      'set',
    );
    await chooseSelect(
      page,
      page.getByTestId('challenge-check-kind-check').getByRole('button'),
      'row-count',
    );
    await chooseSelect(
      page,
      page.getByTestId('challenge-check-severity-check').getByRole('button'),
      'critical',
    );
    await page.getByTestId('challenge-check-count-check').fill('0');
    await chooseMultiSelect(
      page,
      labelledSelect(page, 'Postmortem citations'),
      [
        'Configuration diff pay-17',
        'Retry trace r2',
        'Retry trace r4',
      ],
    );

    // Skip to the dialogue wait so every wrong Check proves it does not resume
    // the barrier; only an exact native pass may.
    await page.getByTestId('walkthrough-shell-skip').click();
    const dialogue = page.getByTestId('walkthrough-dialogue');
    const wait = page.getByTestId('walkthrough-dialogue-wait');
    await expect(dialogue).toBeVisible();
    await page.getByTestId('walkthrough-dialogue-play').click();
    await expect(wait).toBeVisible({ timeout: 30_000 });
    await expect(dialogue).toHaveAttribute('data-status', 'waiting');

    // NEGATIVE: the project's saved reference query is correct, the expectation
    // and citations are correct, but no authored Check draft exists. The `/2`
    // Check must fail; choosing the saved reference alone can never pass Case6.
    await submit(page);
    await expect(page.getByTestId('challenge-feedback')).toContainText(
      'Attempt incomplete',
    );
    await expect(outcome(page, 'check').locator('ion-badge')).not.toHaveText(
      'pass',
    );
    await expect(page.getByTestId('challenge-feedback')).toContainText(
      'has no SQL to execute',
    );
    await expect(wait).toBeVisible();
    await expect(
      page.getByTestId('walkthrough-shell-step-status'),
    ).toHaveAttribute('data-status', 'pending');

    // The same editor opens the disposable Check draft; no saved SQL is
    // preloaded into it.
    await editCheck.click();
    await expect(page.getByTestId('challenge-check-draft-empty')).toBeVisible();
    expect((await readEditorText(page)).trim()).toBe('');

    // Explore (Run) the correct SQL: rows appear, but no credit is awarded.
    await setSql(page, PREVENTION_AUTHORED_SQL);
    const exploration = await runExploration(page, { columns: ['order_id'] });
    expect(exploration.kind).toBe('reply');
    await expect(page.getByTestId('challenge-feedback')).toContainText(
      'Attempt incomplete',
    );
    await expect(outcome(page, 'check').locator('ion-badge')).not.toHaveText(
      'pass',
    );
    await expect(wait).toBeVisible();

    // Hardcoded only-order-1002 fails on the different-order mutated fixture.
    await setSql(page, PREVENTION_HARDCODED_SQL);
    await submit(page);
    await expect(page.getByTestId('challenge-feedback')).toContainText(
      'Attempt incomplete',
    );
    await expect(outcome(page, 'check').locator('ion-badge')).not.toHaveText(
      'pass',
    );
    await expect(page.getByTestId('challenge-feedback')).toContainText(
      'mutated-broken',
    );
    await expect(wait).toBeVisible();
    const workersAfterHardcoded = await workerActivity(page);

    // An always-empty WHERE 1=0 cannot detect the broken fixture.
    await setSql(page, PREVENTION_ALWAYS_EMPTY_SQL);
    await submit(page);
    await expect(page.getByTestId('challenge-feedback')).toContainText(
      'Attempt incomplete',
    );
    await expect(outcome(page, 'check').locator('ion-badge')).not.toHaveText(
      'pass',
    );
    await expect(wait).toBeVisible();

    // The authored draft passes broken->fail, repaired->pass and
    // different-order mutated->fail, and resumes the same wait exactly once.
    await setSql(page, PREVENTION_AUTHORED_SQL);
    await submit(page);
    await expect(page.getByTestId('challenge-feedback')).toContainText(
      'Attempt complete',
    );
    await expect(outcome(page, 'check').locator('ion-badge')).toHaveText(
      'pass',
    );
    await expect(page.getByTestId('challenge-feedback')).toContainText(
      'broken',
    );
    await expect(page.getByTestId('challenge-feedback')).toContainText(
      'repaired',
    );
    await expect(page.getByTestId('challenge-feedback')).toContainText(
      'mutated-broken',
    );
    await expect(wait).toBeHidden({ timeout: 30_000 });
    await expect(dialogue).toContainText(PREVENTION_EXPLANATION_MESSAGE, {
      timeout: 30_000,
    });
    await expect(
      page.getByTestId('walkthrough-shell-step-status'),
    ).toHaveAttribute('data-status', 'complete', { timeout: 30_000 });
    await expect(dialogue.locator('.message')).toHaveCount(1);
    await expect(dialogue.locator('.live')).toContainText('Dialogue complete');
    const workersAfterPass = await workerActivity(page);
    expect(workersAfterPass.workers).toBeGreaterThan(
      workersAfterHardcoded.workers,
    );
    expect(workersAfterPass.memoryBytes.some((bytes) => bytes > 0)).toBe(true);

    await screenshot(
      testInfo,
      page,
      '07-authored-check-pass',
      'The learner-authored Check fails broken data, accepts repaired data, fails a different-order mutation, and resumes the wait exactly once',
      `Observed attempt complete on the real worker with ${String(workersAfterPass.workers)} workers and WASM memory ${String(Math.max(...workersAfterPass.memoryBytes))} bytes`,
    );

    const decoded = audit.requests.map((request) => {
      try {
        return decodeURIComponent(request);
      } catch {
        return request;
      }
    });
    const preventionCanonical = [
      PREVENTION_CANONICAL_MANIFEST_PATH,
      ...fixture.preventionFixtureIds.map(
        (fixtureId) =>
          `${DEMO_FOLDER}/challenges/prevention/fixtures/${fixtureId}.db`,
      ),
    ];
    expect(
      decoded.some((request) =>
        preventionCanonical.some((path) => request.includes(path)),
      ),
      'the canonical prevention challenge paths must never be read',
    ).toBe(false);
    expect(
      decoded.some((request) =>
        request.includes('/training/prevention-challenge.json'),
      ),
      'the package-declared prevention manifest must be read',
    ).toBe(true);
    expect(audit.unexpected).toEqual([]);
    attachJson(testInfo, 'authored-check-receipt', {
      kind: 'datatug-authored-check/v1',
      commit: fixture.commit,
      preventionManifestSha256: fixture.preventionManifestSha256,
      preventionFixtureIds: fixture.preventionFixtureIds,
      preventionCanonical,
      transport: {
        origin: audit.origin,
        requestCount: audit.requests.length,
        unexpected: audit.unexpected,
      },
      workers: (await workerRecords(page)).map((record) => ({
        url: record.url,
        sends: record.sends,
        replies: record.replies,
        terminated: record.terminated,
        memoryBytes: record.memoryBytes,
      })),
    });
  });
});
