import { type Route } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '../helpers/demodb-guard';
import {
  confirmReset,
  continueUntimed,
  editorOf,
  gridDataCells,
  gridRows,
  installTransportAudit,
  installWorkerProbe,
  openChallenge,
  readEditorText,
  runExploration,
  screenshot,
  setSql,
  submit,
  waitChallengeReady,
  workerActivity,
} from './challenge-page';
import {
  PUBLIC_FOLDER,
  QA_FOLDER,
  PUBLIC_COMMIT,
  PUBLIC_CHALLENGE_ID,
  PUBLIC_MANIFEST_PATH,
  challengeHref,
  projectQueriesHref,
  qaChallengeHref,
} from './challenges-constants';

const BROWSER_COMMIT = '9277f638803d6b1fcf4b1380bd5b727747605288';
/**
 * The transport's hard ceiling for one fixture (`MAX_PROJECT_ASSET_BYTES` in
 * `github-project-binary-reader.service.ts`). The error must name this exact number, so a later
 * hash mismatch cannot satisfy the test if the cap is removed.
 */
const FIXTURE_CAP_BYTES = 10 * 1024 * 1024;

test.describe('attempt state, storage and hostile lifecycle', () => {
  test.beforeEach(async ({ context }) => {
    await installWorkerProbe(context);
  });

  test('sessionStorage refusal falls back to memory with a visible non-persistence warning', async ({
    page,
    context,
  }, testInfo) => {
    await context.addInitScript(() => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function setItem(key: string, value: string): void {
        if (this === sessionStorage)
          throw new DOMException('quota exceeded', 'QuotaExceededError');
        original.call(this, key, value);
      };
    });
    const audit = await installTransportAudit(context);
    await openChallenge(page, qaChallengeHref('qa-timing-off-select1'));
    await expect(page.getByTestId('challenge-storage-warning')).toContainText(
      'will not keep challenge progress after a reload',
    );
    await setSql(page, 'SELECT 1 AS value');
    const exploration = await runExploration(page, {
      columns: ['value'],
      firstRow: ['1'],
    });
    expect(exploration.kind).toBe('reply');
    await expect(gridDataCells(page, 1).first()).toContainText('1');
    await submit(page);
    await expect(page.getByTestId('challenge-feedback')).toContainText('Attempt complete');
    await screenshot(
      testInfo,
      page,
      '18-storage-refused-memory-fallback',
      'A refused sessionStorage write yields a visible non-persistence warning and the attempt still runs and grades in memory.',
      'The warning names the reload loss; Run shows value 1 and the submission completes on this page without persistence.',
    );
    expect(audit.unexpected).toEqual([]);
  });

  test('21 attempts retain exactly 20 with an explicit eviction notice', async ({
    page,
    context,
  }, testInfo) => {
    const audit = await installTransportAudit(context);
    await openChallenge(page, qaChallengeHref('qa-timing-off-select1'));
    // A Reset is a retry of the previous attempt, so 20 resets retain 21 attempts and force the
    // tab-wide 20-attempt eviction. No draft edit is needed to create the history.
    for (let index = 0; index < 20; index += 1) await confirmReset(page, true);
    await expect(page.getByTestId('challenge-eviction-notice')).toContainText(
      /20 most recent attempts are kept/i,
    );
    const retained = await attemptStore(page);
    expect(retained.attempts).toHaveLength(20);
    expect(retained.bytes).toBeLessThanOrEqual(1024 * 1024);

    // The edit and Reset *after* the eviction are later successful writes; they must not hide the
    // notice that describes attempts already removed from this tab.
    await setSql(page, '-- after eviction\nSELECT 2 AS value;');
    await expect(page.getByTestId('challenge-eviction-notice')).toBeVisible();
    await confirmReset(page, true);
    await expect(page.getByTestId('challenge-eviction-notice')).toBeVisible();
    const afterLaterWrites = await attemptStore(page);
    expect(afterLaterWrites.attempts.length).toBeLessThanOrEqual(20);
    await screenshot(
      testInfo,
      page,
      '19-twenty-retained-attempts',
      'Attempt history is bounded at 20 per tab, the oldest attempt is evicted with a visible notice, and a later edit/Reset does not hide that notice.',
      `The store retains ${String(retained.attempts.length)} attempts in ${String(retained.bytes)} serialized bytes; the panel still shows the 20-most-recent eviction notice after the later edit and Reset (${String(afterLaterWrites.attempts.length)} retained).`,
    );
    expect(audit.unexpected).toEqual([]);
  });

  test('large retained drafts hit the 1 MiB tab bound with full drafts and a visible byte-eviction notice', async ({
    page,
    context,
  }, testInfo) => {
    const audit = await installTransportAudit(context);
    await openChallenge(page, qaChallengeHref('qa-timing-off-select1'));
    const large = `SELECT '${'x'.repeat(60_000)}' AS value;`;
    for (let index = 0; index < 20; index += 1) {
      await setSql(page, large);
      const notice = page.getByTestId('challenge-eviction-notice');
      if (await notice.isVisible()) break;
      await confirmReset(page, true);
    }
    await expect(page.getByTestId('challenge-eviction-notice')).toContainText(/byte limit/i);
    // A later edit is a successful write after the byte eviction; the notice stays.
    await setSql(page, large);
    await expect(page.getByTestId('challenge-eviction-notice')).toContainText(/byte limit/i);
    const store = await attemptStore(page);
    expect(store.bytes, 'the serialized session store must respect the 1 MiB bound').toBeLessThanOrEqual(
      1024 * 1024,
    );
    expect(store.bytes, 'the test must actually reach the bound').toBeGreaterThan(900_000);
    expect(store.attempts.length).toBeLessThan(20);
    for (const attempt of store.attempts) {
      for (const draft of [attempt.editorSql, ...Object.values(attempt.sqlDrafts ?? {})]) {
        if (draft === '') continue;
        // No truncation: every retained draft is the learner's complete SQL, not a prefix.
        expect(draft).toBe(large);
      }
    }
    await screenshot(
      testInfo,
      page,
      '20-byte-bound-full-drafts',
      'The session store is bounded at 1 MiB, evicts oldest attempts with a byte notice, and keeps every retained draft complete (never truncated).',
      `${String(store.attempts.length)} attempts remain in ${String(store.bytes)} serialized bytes; every retained draft is ${String(large.length)} characters and ends with the authored SELECT; the byte-limit notice is visible.`,
    );
    expect(audit.unexpected).toEqual([]);
  });

  test('a pinned commit without the revision fails recoverably; there is no latest fallback', async ({
    page,
    context,
  }, testInfo) => {
    const audit = await installTransportAudit(context);
    await page.goto(
      challengeHref(PUBLIC_FOLDER, PUBLIC_CHALLENGE_ID, BROWSER_COMMIT),
    );
    const panel = page.getByTestId('challenge-guided-panel');
    await expect(panel).toBeVisible();
    await expect(page.getByTestId('challenge-error')).toContainText(
      /unavailable|not present|definition/i,
    );
    await expect(page.getByTestId('challenge-submit')).toHaveCount(0);
    const manifestRequests = audit.requests.filter((request) =>
      request.includes('/challenges/delete-duplicates/1.json'),
    );
    expect(manifestRequests.length).toBeGreaterThan(0);
    expect(manifestRequests.every((request) => request.includes(BROWSER_COMMIT))).toBe(true);
    await screenshot(
      testInfo,
      page,
      '20-missing-revision-unavailable',
      'A valid pinned commit that lacks the challenge revision shows a recoverable unavailable state, with no latest/other-commit fallback.',
      `The error names the unavailable definition; every challenge-manifest request used ${BROWSER_COMMIT}; there is no Submit.`,
    );
    expect(audit.unexpected).toEqual([]);
  });

  test('a fresh uncached pinned asset load that cannot reach GitHub fails explicitly, with no latest or backend fallback', async ({
    page,
    context,
  }, testInfo) => {
    const audit = await installTransportAudit(context);
    const repositoryPath = `${PUBLIC_FOLDER}/challenges/${PUBLIC_CHALLENGE_ID}/1.json`;
    const rawManifest = `https://raw.githubusercontent.com/datatug/datatug-demo-project/${PUBLIC_COMMIT}/${repositoryPath}`;
    const mirrorManifest = `https://cdn.jsdelivr.net/gh/datatug/datatug-demo-project@${PUBLIC_COMMIT}/${repositoryPath}`;
    // Controlled transport failure (fresh context, no cached bytes): the anonymous reader's raw
    // request and its same-commit mirror both fail. This is a negative case, not a live GitHub claim.
    const attempted: string[] = [];
    const offline = async (route: Route) => {
      attempted.push(route.request().url());
      await route.abort('internetdisconnected');
    };
    await page.route(rawManifest, offline);
    await page.route(mirrorManifest, offline);

    await page.goto(challengeHref(PUBLIC_FOLDER, PUBLIC_CHALLENGE_ID, PUBLIC_COMMIT));
    await expect(page.getByTestId('challenge-guided-panel')).toBeVisible();
    const error = page.getByTestId('challenge-error');
    await expect(error).toBeVisible({ timeout: 30_000 });
    // Explicit unavailable/refused state, never a silent empty challenge.
    await expect(error).toContainText(/unavailable|refused|could not read/i);
    await expect(error).toContainText(PUBLIC_MANIFEST_PATH.split('/').slice(-1)[0]);
    // Zero completion and no surface to start one.
    await expect(page.getByTestId('challenge-submit')).toHaveCount(0);
    await expect(editorOf(page)).toHaveCount(0);
    await expect(page.getByTestId('challenge-feedback')).toHaveCount(0);
    await expect(page.getByTestId('challenge-completed-history')).toHaveCount(0);
    expect((await workerActivity(page)).workers, 'no worker may start without pinned bytes').toBe(0);

    // Both controlled attempts used the exact immutable commit.
    expect(attempted, 'the raw pinned manifest was attempted').toContain(rawManifest);
    expect(attempted, 'the same pinned commit mirror was attempted').toContain(mirrorManifest);
    // Every challenge-asset attempt is the exact immutable commit; nothing fell back to latest, a
    // branch or a backend. (The project page's own catalog metadata reads are not challenge bytes.)
    const challengeAssetRequests = [...attempted, ...audit.requests].filter(
      (request) => request.includes('/challenges/'),
    );
    expect(
      challengeAssetRequests.length,
      'the pinned challenge asset was actually requested',
    ).toBeGreaterThan(0);
    for (const request of challengeAssetRequests) {
      expect(request, 'no latest/branch/backend challenge fallback').not.toMatch(
        /(?:latest|\/main\/|\/master\/|\/HEAD(?:\/|\?|$)|\/v0\/|\/v1\/|\/api\/|\/connector\/|\/save\/)/iu,
      );
      expect(request, 'every challenge-asset read is pinned to the exact commit').toContain(
        PUBLIC_COMMIT,
      );
    }
    expect(audit.unexpected, 'no backend/save/connector traffic').toEqual([]);
    await screenshot(
      testInfo,
      page,
      '20b-offline-pinned-manifest-unavailable',
      'A fresh uncached load whose pinned manifest cannot be fetched shows an explicit unavailable state, and no latest/branch/backend fallback is attempted.',
      `Both controlled attempts (${String(attempted.length)}) named the exact pinned commit and failed; the error names the unavailable definition; no Submit, editor, feedback, completed history or worker exists.`,
    );
  });

  test('a fixture larger than the exact 10 MiB fixture cap is refused for its size, before any hash check', async ({
    page,
    context,
  }, testInfo) => {
    const audit = await installTransportAudit(context);
    const fixturePath = `${PUBLIC_FOLDER}/challenges/${PUBLIC_CHALLENGE_ID}/fixtures/basic.db`;
    const rawFixture = `https://raw.githubusercontent.com/datatug/datatug-demo-project/${PUBLIC_COMMIT}/${fixturePath}`;
    // Controlled malicious oversize fixture (not a published revision): one byte over the transport's
    // actual fixture cap. The manifest itself is read normally from the pinned fake.
    const attempted: string[] = [];
    await page.route(rawFixture, async (route) => {
      attempted.push(route.request().url());
      await route.fulfill({
        status: 200,
        headers: {
          'access-control-allow-origin': '*',
          'content-type': 'application/octet-stream',
          'content-length': String(FIXTURE_CAP_BYTES + 1),
        },
        body: Buffer.alloc(FIXTURE_CAP_BYTES + 1),
      });
    });

    await page.goto(challengeHref(PUBLIC_FOLDER, PUBLIC_CHALLENGE_ID, PUBLIC_COMMIT));
    await expect(page.getByTestId('challenge-guided-panel')).toBeVisible();
    const error = page.getByTestId('challenge-error');
    await expect(error).toBeVisible({ timeout: 30_000 });
    // The exact fixture bound, not a later digest mismatch: assert the numeric cap and its reason.
    await expect(error).toContainText(new RegExp(`${String(FIXTURE_CAP_BYTES)}-byte limit`, 'u'));
    await expect(error).toContainText(/fixture|basic\.db/iu);
    await expect(error).not.toContainText(/SHA-256|hash mismatch|bytes mismatch/iu);
    // Zero completion and no fallback execution surface.
    await expect(page.getByTestId('challenge-submit')).toHaveCount(0);
    await expect(editorOf(page)).toHaveCount(0);
    await expect(page.getByTestId('challenge-feedback')).toHaveCount(0);
    await expect(page.getByTestId('challenge-completed-history')).toHaveCount(0);
    expect((await workerActivity(page)).workers, 'oversize bytes never start a worker').toBe(0);
    expect(attempted, 'exactly the pinned fixture was requested once').toEqual([rawFixture]);
    expect(audit.unexpected).toEqual([]);
    await screenshot(
      testInfo,
      page,
      '20c-oversize-fixture-refused',
      'A fixture one byte over the exact 10 MiB transport cap is refused for its size before hash validation, with no execution surface.',
      `The error names the ${String(FIXTURE_CAP_BYTES)}-byte fixture limit and not a hash mismatch; the pinned fixture was requested once; no Submit, editor, feedback, history or worker exists.`,
    );
  });

  test('changed fixture bytes are refused by the pinned SHA-256, not silently graded', async ({
    page,
    context,
  }, testInfo) => {
    const dir = process.env['DATATUG_E2E_GITHUB_FAKE'];
    if (!dir) throw new Error('DATATUG_E2E_GITHUB_FAKE is not set');
    const original = readFileSync(
      join(dir, `${PUBLIC_FOLDER}/challenges/${PUBLIC_CHALLENGE_ID}/fixtures/basic.db`),
    );
    const tampered = Buffer.from(original);
    tampered[tampered.length - 1] = tampered[tampered.length - 1] ^ 0xff;
    const rawUrl = `https://raw.githubusercontent.com/datatug/datatug-demo-project/${PUBLIC_COMMIT}/${PUBLIC_FOLDER}/challenges/${PUBLIC_CHALLENGE_ID}/fixtures/basic.db`;
    await page.route(rawUrl, (route) =>
      route.fulfill({
        status: 200,
        headers: { 'access-control-allow-origin': '*' },
        body: tampered,
      }),
    );
    const audit = await installTransportAudit(context);
    await page.goto(challengeHref(PUBLIC_FOLDER, PUBLIC_CHALLENGE_ID, PUBLIC_COMMIT));
    const panel = page.getByTestId('challenge-guided-panel');
    await expect(panel).toBeVisible();
    await expect(page.getByTestId('challenge-error')).toContainText(
      /SHA-256|hash|pinned|mismatch/i,
    );
    await expect(page.getByTestId('challenge-submit')).toHaveCount(0);
    await screenshot(
      testInfo,
      page,
      '21-tampered-fixture-refused',
      'Fixture bytes that do not match the manifest pin are refused before any execution; there is no "closest" or unverified fallback.',
      'The challenge panel shows a recoverable hash/bytes error and no Submit control, so no attempt can start.',
    );
    // Only the deliberate raw request for the fixture is outside the fake's answer; it is a page route, not an escape.
    expect(audit.unexpected).toEqual([]);
  });

  test('credential-owner invalidation clears private SQL/results and Undo/cached reentry/reload cannot resurrect them', async ({
    page,
    context,
  }, testInfo) => {
    const audit = await installTransportAudit(context);
    await openChallenge(page, qaChallengeHref('qa-timing-off-select1'));
    await setSql(page, "SELECT 'private-training-sql' AS secret");
    const privateResult = await runExploration(page, {
      columns: ['secret'],
      firstRow: ['private-training-sql'],
    });
    expect(privateResult.rows[0]?.[0]).toBe('private-training-sql');
    await expect(gridDataCells(page, 1).first()).toContainText('private-training-sql');
    await expect(page.getByTestId('result-provenance')).toBeVisible();

    // The real owner event: a replaced/forgotten/refused GitHub credential with the app uid unchanged.
    await page.evaluate(() =>
      window.dispatchEvent(new Event('datatug:github-authority-changed')),
    );
    await expect(page.getByTestId('challenge-notice')).toContainText(
      'GitHub connection changed',
    );
    await expect(editorOf(page)).toHaveText('');
    await expect(page.getByRole('grid')).toHaveCount(0);
    await expect(page.getByTestId('challenge-completed-history')).toHaveCount(0);
    const retainedAfter = await attemptStore(page);
    // The purge removed the old-authority attempt; reopening creates a fresh,
    // empty attempt under the current authority. No old SQL or completion may
    // survive that transition, in either the shared editor text or a per-part draft.
    const resurrected = retainedAfter.attempts.filter(
      (attempt) =>
        attempt.completed ||
        attempt.editorSql.includes('private-training-sql') ||
        Object.values(attempt.sqlDrafts ?? {}).some((draft) =>
          draft.includes('private-training-sql'),
        ),
    );
    expect(
      resurrected,
      `no old-authority SQL/completion may remain after the credential change: ${JSON.stringify(retainedAfter.attempts)}`,
    ).toEqual([]);

    // Editor Undo/Redo cannot resurrect the old-authority statement.
    await editorOf(page).click();
    await page.keyboard.press('ControlOrMeta+Z');
    await expect(editorOf(page)).toHaveText('');
    await page.keyboard.press('ControlOrMeta+Shift+Z');
    await expect(editorOf(page)).toHaveText('');
    await expect(page.getByRole('grid')).toHaveCount(0);

    // Real Ionic cached re-entry: navigate FORWARD to the project's Queries page (leaving the
    // challenge view cached in the outlet), then pop back through browser history. No page.goto()
    // replaces the document, so the same cached component must not resurrect revoked SQL/results.
    // The window marker proves the document survived; the panel marker proves the cached view was
    // reused rather than recreated.
    const challengeUrl = page.url();
    const documentMarker = `doc-${String(Date.now())}-${Math.random()}`;
    await page.evaluate((marker) => {
      (window as unknown as { __challengeDocumentMarker?: string }).__challengeDocumentMarker = marker;
    }, documentMarker);
    const panelMarker = `panel-${String(Date.now())}-${Math.random()}`;
    await page
      .locator('[data-testid="challenge-guided-panel"]:visible')
      .evaluate((element, marker) => {
        (element as HTMLElement).dataset['cachedReentry'] = marker;
      }, panelMarker);
    await page
      .getByRole('navigation', { name: 'menu' })
      .getByRole('link', { name: 'Queries', exact: true })
      .click();
    await expect.poll(() => page.url()).toContain('/-/queries');
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { __challengeDocumentMarker?: string })
            .__challengeDocumentMarker,
      ),
      'forward navigation inside the SPA must not reload the document',
    ).toBe(documentMarker);
    await page.goBack();
    await expect.poll(() => page.url()).toBe(challengeUrl);
    await waitChallengeReady(page);
    expect(
      await page.evaluate(
        () =>
          (window as unknown as { __challengeDocumentMarker?: string })
            .__challengeDocumentMarker,
      ),
      'the cached re-entry must not reload the document',
    ).toBe(documentMarker);
    const cachedPanel = page.locator(`[data-cached-reentry="${panelMarker}"]`);
    await expect(
      cachedPanel,
      'the Ionic cached panel element must be reused and visible, not recreated',
    ).toBeVisible();
    await expect(editorOf(page)).toHaveText('');
    await expect(page.locator('[role="grid"]:visible')).toHaveCount(0);
    await expect(
      page.locator('[data-testid="challenge-feedback"]:visible'),
    ).toHaveCount(0);

    // Reload also cannot restore the purged attempt.
    await page.reload();
    await waitChallengeReady(page);
    await expect(editorOf(page)).toHaveText('');
    await expect(
      page.locator('[data-testid="challenge-completed-history"]:visible'),
    ).toHaveCount(0);
    await expect(page.locator('[role="grid"]:visible')).toHaveCount(0);
    await screenshot(
      testInfo,
      page,
      '22-authority-invalidation-cleared',
      'After the real credential-owner invalidation, SQL/results/attempts are gone immediately and Undo/Redo, real Ionic cached re-entry and reload cannot resurrect them.',
      `The notice names the changed GitHub connection; the editor is empty, no grid/result remains, and the store holds ${String(retainedAfter.attempts.length)} fresh attempt(s) with no old SQL.`,
    );
    expect(audit.unexpected).toEqual([]);
  });

  test('keyboard, labels, live feedback, reduced motion and a narrow viewport keep the journey usable', async ({
    page,
    context,
  }, testInfo) => {
    const audit = await installTransportAudit(context);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 390, height: 844 });
    await openChallenge(page, qaChallengeHref('qa-timing-required-select1'));
    expect(
      await page.evaluate(() =>
        matchMedia('(prefers-reduced-motion: reduce)').matches,
      ),
    ).toBe(true);
    expect(
      await page.evaluate(
        () =>
          document
            .querySelector('[data-testid="challenge-guided-panel"]')
            ?.getAnimations({ subtree: true })
            .filter((animation) => animation.playState === 'running').length ?? 0,
      ),
      'reduced motion must not leave a running panel animation',
    ).toBe(0);
    const start = page.getByTestId('challenge-start-timed');
    // Ionic's ion-button host is not itself focusable; its shadow-DOM native button is. Focus the
    // real keyboard target and prove it, then activate it with Enter.
    await start.locator('button.button-native').focus();
    await expect
      .poll(
        async () =>
          page.evaluate(() => {
            const host = document.querySelector(
              '[data-testid="challenge-start-timed"]',
            ) as
              | (HTMLElement & { shadowRoot?: ShadowRoot | null })
              | null;
            return (
              document.activeElement === host &&
              host?.shadowRoot?.activeElement ===
                host?.shadowRoot?.querySelector('button')
            );
          }),
        { message: 'the real Start timed button must own keyboard focus' },
      )
      .toBe(true);
    await page.keyboard.press('Enter');
    await expect(editorOf(page)).toBeVisible();
    await expect(page.getByTestId('challenge-announcement')).toHaveAttribute('role', 'status');
    // The accessible name belongs to Ionic's shadow-DOM native button, not the custom-element host.
    await expect(
      page
        .getByTestId('challenge-submit')
        .locator('button.button-native'),
    ).toHaveAccessibleName(/Submit for grading/i);
    const panelWidth = await page
      .getByTestId('challenge-guided-panel')
      .evaluate((element) => element.getBoundingClientRect().width);
    expect(panelWidth).toBeLessThanOrEqual(390);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
      'the narrow viewport must not require horizontal page scrolling',
    ).toBe(true);
    await screenshot(
      testInfo,
      page,
      '23-narrow-reduced-motion-keyboard',
      'At 390 px with reduced motion, Start timed is keyboard-operable, controls are labelled, feedback is a live status and the panel fits the viewport.',
      `Enter on Start timed opened the editor; the announcement has role=status; the panel is ${String(Math.round(panelWidth))} px wide and the page has no horizontal overflow.`,
    );
    expect(audit.unexpected).toEqual([]);
  });
});

interface StoredAttempt {
  readonly completed: boolean;
  readonly editorSql: string;
  readonly sqlDrafts?: Record<string, string>;
}

interface StoredChallengeState {
  readonly key: string;
  readonly bytes: number;
  readonly attempts: StoredAttempt[];
}

/** The exact serialized challenge store this tab retains, measured in UTF-8 bytes. */
async function attemptStore(
  page: Parameters<typeof editorOf>[0],
): Promise<StoredChallengeState> {
  return page.evaluate(() => {
    for (let index = 0; index < sessionStorage.length; index += 1) {
      const key = sessionStorage.key(index) ?? '';
      if (!key.startsWith('datatug.challenge.attempt.v1')) continue;
      const raw = sessionStorage.getItem(key) ?? '';
      const value = JSON.parse(raw || '{}') as {
        attempts?: StoredAttempt[];
      };
      return {
        key,
        bytes: new TextEncoder().encode(raw).byteLength,
        attempts: (value.attempts ?? []).map((attempt) => ({
          completed: attempt.completed === true,
          editorSql: attempt.editorSql ?? '',
          ...(attempt.sqlDrafts === undefined
            ? {}
            : { sqlDrafts: attempt.sqlDrafts }),
        })),
      };
    }
    return { key: '', bytes: 0, attempts: [] };
  });
}
