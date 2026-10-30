import { expect, test } from '../helpers/demodb-guard';
import { installFakeGithub } from '../helpers/fake-github';
import {
  challengePanel,
  installTransportAudit,
  installWorkerProbe,
  screenshot,
  waitChallengeReady,
} from './challenge-page';
import {
  INCIDENT_REPLAY_COMMIT,
  INCIDENT_REPLAY_CHAPTER_TITLES,
  INCIDENT_REPLAY_FOLDER,
  INCIDENT_REPLAY_WALKTHROUGH_ID,
  incidentReplayPin,
  verifyIncidentReplayCheckout,
} from './incident-replay-content';

const PIN = incidentReplayPin();
const PROJECT_PAGE = `/project/github.com/datatug/datatug-demo-project/${INCIDENT_REPLAY_FOLDER}/-`;
const INDEX_PATH = `${PROJECT_PAGE}/walkthrough/${INCIDENT_REPLAY_WALKTHROUGH_ID}`;
const INDEX_HREF = `${INDEX_PATH}?ref=${INCIDENT_REPLAY_COMMIT}&mode=guided`;
const FIRST_CHAPTER = 'duplicate-payments';
const FIRST_CHAPTER_PATH = `${INDEX_PATH}/${FIRST_CHAPTER}`;

test.beforeAll(() => verifyIncidentReplayCheckout(PIN.dir));

test('the overview discovers the recorded story and enters its pinned Guided chapter', async ({
  browserName,
  context,
  page,
}, testInfo) => {
  test.skip(
    browserName !== 'chromium',
    'one focused browser journey is enough here; the six-case replay already owns cross-browser coverage',
  );
  await installWorkerProbe(context);
  await installFakeGithub(context, [
    {
      fullName: 'datatug/datatug-demo-project',
      dir: PIN.dir,
      sha: PIN.sha,
      refs: ['HEAD', 'main'],
    },
  ]);
  const audit = await installTransportAudit(context);
  await page.setViewportSize({ width: 1280, height: 900 });

  await page.goto(PROJECT_PAGE);
  const card = page.getByTestId('project-challenges');
  await expect(card).toBeVisible({ timeout: 30_000 });
  const link = card.getByRole('link', {
    name: /Phantom Orders · revision 1/u,
  });
  await expect(link).toBeVisible({ timeout: 30_000 });
  await expect(link).toHaveAttribute('href', INDEX_HREF);
  await expect(card).toContainText('Recorded investigation');
  await screenshot(
    testInfo,
    page,
    '00-overview-recorded-investigation',
    'The project overview Challenges card shows the registry-owned Phantom Orders recorded investigation with its Guided index href pinned to 37eb65c4.',
    `Observed the recorded-investigation link with href ${(await link.getAttribute('href')) ?? '(missing)'}`,
  );

  await link.click();
  await page.waitForURL(
    (url) =>
      url.pathname === FIRST_CHAPTER_PATH &&
      url.searchParams.get('ref') === INCIDENT_REPLAY_COMMIT &&
      url.searchParams.get('mode') === 'guided',
    { timeout: 60_000 },
  );
  await expect(page.getByTestId('walkthrough-shell')).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByTestId('walkthrough-shell-position')).toContainText(
    INCIDENT_REPLAY_CHAPTER_TITLES[FIRST_CHAPTER],
    { timeout: 60_000 },
  );
  await expect(page.getByTestId('walkthrough-chapters')).toHaveCount(0);

  await page.getByTestId('walkthrough-dialogue-play').click();
  await expect(page.getByTestId('walkthrough-dialogue-wait')).toBeVisible({
    timeout: 60_000,
  });
  await page.getByTestId('walkthrough-dialogue-wait-open').click();
  await waitChallengeReady(page);
  await expect(challengePanel(page)).toBeVisible();
  await screenshot(
    testInfo,
    page,
    '01-automatic-first-guided-chapter',
    'The Guided index address redirects to the first unfinished declared chapter and opens the real chapter challenge surface without showing the index chapter list.',
    `Observed ${page.url()} with the ${FIRST_CHAPTER} guided challenge panel ready and no walkthrough-chapters index card`,
  );

  expect(audit.unexpected).toEqual([]);
});
