import { expect, test } from '../helpers/demodb-guard';
import {
  attachJson,
  cases,
  confirmReset,
  continueUntimed,
  editorOf,
  normalizeSql,
  readEditorText,
  gridDataCells,
  gridRows,
  installTransportAudit,
  installWorkerProbe,
  openChallenge,
  outcome,
  readPublicManifest,
  runExploration,
  screenshot,
  setSql,
  submit,
  waitChallengeReady,
  renderedCellMatchesReply,
} from './challenge-page';
import {
  DEDUP_SQL,
  PUBLIC_COMMIT,
  QA_COMMIT,
  projectQueriesHref,
  publicChallengeHref,
  qaChallengeHref,
} from './challenges-constants';

/**
 * The whole anonymous journey in every supported browser: a cold exact-commit URL, the real existing
 * editor, no-answer incompleteness, exploration rows without credit, a wrong same-row-count survivor,
 * the NULL-safe lowest-ID reference plus a second independent formulation over all nine pristine cases,
 * immediate async feedback, reset with preserved completed history, reload/draft restoration and
 * independent per-tab state. Nothing is mocked: the built worker executes the pinned SQLite fixtures.
 */

const manifest = readPublicManifest();
const uniqueLabel = manifest.fixtureSuite.fixtures[0]?.label ?? '';

test.describe('delete-duplicates journey', () => {
  test.beforeEach(async ({ context }) => {
    await installWorkerProbe(context);
  });

  test('same-origin backend/save and provider calls are refused even on loopback', async ({
    page,
    context,
  }) => {
    const audit = await installTransportAudit(context);
    await page.goto('/');
    const refused = await page.evaluate(async (origin) => {
      const attempts = [
        { url: `${origin}/v0/query`, method: 'POST', body: '{"sql":"DELETE"}' },
        { url: `${origin}/api/save`, method: 'POST', body: '{}' },
        { url: `${origin}/v0/query?project=demo`, method: 'GET' },
        {
          url: 'https://api.github.com/repos/datatug/not-this-project/contents',
          method: 'GET',
        },
      ] as const;
      const results: string[] = [];
      for (const attempt of attempts) {
        try {
          await fetch(attempt.url, {
            method: attempt.method,
            ...(attempt.method === 'POST' ? { body: attempt.body } : {}),
          });
          results.push(`ALLOWED ${attempt.method} ${attempt.url}`);
        } catch {
          results.push(`REFUSED ${attempt.method} ${attempt.url}`);
        }
      }
      return results;
    }, audit.origin);
    expect(refused.every((entry) => entry.startsWith('REFUSED')), refused.join('\n')).toBe(true);
    expect(audit.unexpected).toEqual(
      expect.arrayContaining([
        expect.stringContaining(`MUTATION POST ${audit.origin}/v0/query`),
        expect.stringContaining(`MUTATION POST ${audit.origin}/api/save`),
        expect.stringContaining(`BACKEND GET ${audit.origin}/v0/query`),
        expect.stringContaining('PROVIDER GET https://api.github.com/repos/datatug/not-this-project'),
      ]),
    );

    // The exact Firebase Auth SDK static-script bootstrap the production bundle builds. A real
    // <script> element attempts it; the audit aborts it locally and records it separately. It must
    // never load (no remote response) and must never be classified as unexpected.
    const knownBootstrap = 'https://apis.google.com/js/api.js?onload=__iframefcb123456';
    const authNegatives = [
      {
        transport: 'script',
        method: 'GET',
        url: 'https://apis.google.com/js/other.js?onload=__iframefcb123',
      },
      {
        transport: 'fetch',
        method: 'POST',
        url: 'https://apis.google.com/js/api.js?onload=__iframefcb123',
      },
      {
        // A real fetch is resourceType fetch/xhr, never script, even with the exact URL shape.
        transport: 'fetch',
        method: 'GET',
        url: 'https://apis.google.com/js/api.js?onload=__iframefcb123',
      },
      {
        transport: 'script',
        method: 'GET',
        url: 'https://apis.google.com/js/api.js?onload=__iframefcbBAD',
      },
      {
        transport: 'script',
        method: 'GET',
        url: 'https://apis.google.com/js/api.js?onload=__iframefcb123&extra=1',
      },
      {
        transport: 'script',
        method: 'GET',
        url: 'https://apis.google.com/js/api.js?onload=__iframefcb123&onload=__iframefcb456',
      },
      { transport: 'script', method: 'GET', url: 'https://apis.google.com/js/api.js' },
    ] as const;
    const authAttempts = await page.evaluate(
      async ({ known, negatives }) => {
        const loadScript = (url: string): Promise<string> =>
          new Promise((resolve) => {
            const script = document.createElement('script');
            script.src = url;
            script.onload = () => resolve(`LOADED ${url}`);
            script.onerror = () => resolve(`REFUSED ${url}`);
            document.head.appendChild(script);
          });
        const loadFetch = async (url: string, method: string): Promise<string> => {
          try {
            await fetch(url, {
              method,
              ...(method === 'POST' ? { body: '{}' } : {}),
            });
            return `ALLOWED ${method} ${url}`;
          } catch {
            return `REFUSED ${method} ${url}`;
          }
        };
        const knownResult = await loadScript(known);
        const results: string[] = [];
        for (const attempt of negatives) {
          results.push(
            attempt.transport === 'script'
              ? await loadScript(attempt.url)
              : await loadFetch(attempt.url, attempt.method),
          );
        }
        return { knownResult, results };
      },
      { known: knownBootstrap, negatives: authNegatives },
    );
    expect(authAttempts.knownResult, 'the known auth bootstrap must be aborted, never loaded').toBe(
      `REFUSED ${knownBootstrap}`,
    );
    expect(audit.blockedAuthBootstrap).toContainEqual({
      url: knownBootstrap,
      method: 'GET',
      resourceType: 'script',
      callback: '__iframefcb123456',
      disposition: 'aborted-blockedbyclient',
    });
    expect(
      audit.unexpected.filter((entry) => entry.includes(knownBootstrap)),
      'the known auth bootstrap is recorded separately, never unexpected',
    ).toEqual([]);
    authAttempts.results.forEach((result, index) => {
      const attempt = authNegatives[index];
      // A script's own error handler observes only its URL; a fetch observes method and URL.
      expect(result, `negative auth attempt ${String(index)} must be refused`).toBe(
        attempt.transport === 'script'
          ? `REFUSED ${attempt.url}`
          : `REFUSED ${attempt.method} ${attempt.url}`,
      );
      expect(
        audit.unexpected,
        `negative auth attempt ${String(index)} must stay unexpected`,
      ).toContain(`AUTH ${attempt.method} ${attempt.url}`);
    });
    // Only the intentional negatives above are unexpected: a malformed or unknown auth/provider
    // shape is never silently allowed and no other traffic is exempted.
    expect([...audit.unexpected].sort()).toEqual(
      [
        `MUTATION POST ${audit.origin}/v0/query`,
        `MUTATION POST ${audit.origin}/api/save`,
        `BACKEND GET ${audit.origin}/v0/query?project=demo`,
        'PROVIDER GET https://api.github.com/repos/datatug/not-this-project/contents',
        ...authNegatives.map((attempt) => `AUTH ${attempt.method} ${attempt.url}`),
      ].sort(),
    );
    // The owned preview itself is only a static GET/HEAD server: it has no query/save backend.
    const direct = await context.request.post(`${audit.origin}/v0/query`, {
      data: { sql: 'DELETE FROM customers' },
    });
    expect(direct.status()).toBe(405);
  });

  test('a q/queryType/connection/run link and a legacy sql/run fragment never inject or auto-run', async ({
    page,
    context,
  }) => {
    const audit = await installTransportAudit(context);
    const injected = 'SELECT 1 AS injected_public_handoff;';
    const attempts = [
      `${publicChallengeHref()}&${new URLSearchParams({
        q: injected,
        queryType: 'sql',
        connection: 'public-fixture',
        run: '1',
      }).toString()}`,
      `${publicChallengeHref()}#${new URLSearchParams({
        sql: injected,
        connection: 'public-fixture',
        run: '1',
      }).toString()}`,
    ];
    for (const href of attempts) {
      const { editor } = await openChallenge(page, href);
      await expect(
        page.getByTestId('public-sql-handoff-loading'),
        'the challenge must not start ordinary public-source admission',
      ).toHaveCount(0);
      await expect(
        page.getByTestId('public-sql-handoff-error'),
        'an ignored handoff must not surface an ordinary admission error',
      ).toHaveCount(0);
      // A cold attempt has no editor until Start/Continue; a re-entered
      // attempt may show its already-retained (blank) draft. Neither may show
      // the handoff SQL or a result from its injected auto-run.
      await expect(page.getByRole('grid')).toHaveCount(0);
      if ((await editor.count()) === 0) await continueUntimed(page);
      await expect(editor).toBeVisible();
      const editorText = await readEditorText(page);
      expect(editorText).not.toContain('injected_public_handoff');
      expect(editorText).toBe('');
      await expect(page.getByRole('grid')).toHaveCount(0);
      const execs = await page.evaluate(() => {
        const scope = window as unknown as {
          __challengeWorkers?: { requests?: { op?: string }[] }[];
        };
        return (scope.__challengeWorkers ?? []).flatMap((worker) =>
          (worker.requests ?? []).filter((request) => request.op === 'exec'),
        ).length;
      });
      expect(execs, 'no challenge exploration may auto-run from the URL').toBe(0);
      expect(audit.unexpected).toEqual([]);
    }
  });

  test('cold route → editor → run → wrong submit → two correct formulations → reload', async ({
    page,
    context,
  }, testInfo) => {
    const audit = await installTransportAudit(context);
    const url = publicChallengeHref();
    const { editor } = await openChallenge(page, url);

    await expect(page.getByTestId('challenge-pin')).toContainText(PUBLIC_COMMIT.slice(0, 10));
    await expect(page.getByTestId('challenge-readiness')).toContainText('9 pinned fixtures verified');
    await expect(page.getByTestId('challenge-readiness')).toContainText(uniqueLabel);
    await expect(page.getByTestId('challenge-visible-schema')).toContainText('customers');
    await expect(editor).toHaveCount(0);
    await expect(page.getByTestId('challenge-timing')).toContainText('Start timed');
    await expect(page.getByTestId('challenge-timing')).toContainText('Continue untimed');
    await expect(page.getByTestId('challenge-submit')).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    await continueUntimed(page);
    await expect(editor).toBeVisible();
    await expect(editor).toHaveText('');
    await screenshot(
      testInfo,
      page,
      '01-cold-pinned-route',
      'A cold 40-hex-pinned URL shows the real CodeMirror editor after Continue untimed, 9 verified fixtures, the BINARY schema and an untimed (no solve-time) attempt.',
      `Pin line names ${publicChallengeHref()} at commit ${PUBLIC_COMMIT.slice(0, 10)}; readiness "9 pinned fixtures verified"; after Continue untimed the editor is empty and the timer says Untimed.`,
    );

    // No answer: ready and incomplete, no completion record.
    await page.getByTestId('challenge-submit').click();
    await expect(page.getByTestId('challenge-feedback')).toContainText('Attempt incomplete');
    await expect(page.getByTestId('challenge-feedback')).toContainText(
      /sql-empty|SQL answer is empty|invalid-answer/i,
    );
    await expect(page.getByTestId('challenge-completed-history')).toHaveCount(0);

    // Exploration: real rows from the first pinned fixture, no completion.
    await setSql(page, 'SELECT id, email FROM customers ORDER BY id');
    const exploration = await runExploration(page, {
      columns: ['id', 'email'],
      firstRow: ['2'],
    });
    expect(exploration.rowCount).toBe(5);
    await expect(gridRows(page)).toHaveCount(6); // header + 5 pre-dedup customer rows
    await expect(gridDataCells(page, 1).first()).toContainText('2');
    await expect(page.getByTestId('result-provenance')).toContainText('Challenge delete-duplicates v1');
    await expect(page.getByTestId('challenge-completed-history')).toHaveCount(0);
    await screenshot(
      testInfo,
      page,
      '02-exploration-rows-no-credit',
      'Run executes SELECT on the disposable exploration worker, shows real rows and never awards completion.',
      `Grid shows ${String((await gridRows(page).count()) - 1)} customer rows; the panel has no completed-attempt history.`,
    );

    // Wrong same-row-count survivor (suite's authored keep-highest-id mutation).
    await setSql(page, DEDUP_SQL.keepHighestId);
    await submit(page);
    await expect(page.getByTestId('challenge-feedback')).toContainText('Attempt incomplete');
    await expect(outcome(page, 'delete-duplicates')).toContainText('fail');
    await expect(cases(page)).toHaveCount(9);
    await expect(cases(page).filter({ hasText: 'invariant keep-lowest-id' }).first()).toBeVisible();
    await expect(page.getByTestId('challenge-announcement')).toContainText('not complete');
    await screenshot(
      testInfo,
      page,
      '03-wrong-same-row-count',
      'A highest-id survivor keeps the row count but fails, naming the lowest-id invariant per fixture.',
      `Feedback says Attempt incomplete; 9 case rows are shown; one names invariant keep-lowest-id.`,
    );

    // Correct NULL-safe EXISTS reference → immediate completion over all nine cases.
    await setSql(page, DEDUP_SQL.lowestIdExists);
    await submit(page);
    await expect(page.getByTestId('challenge-feedback')).toContainText('Attempt complete');
    await expect(outcome(page, 'delete-duplicates')).toContainText('pass');
    await expect(cases(page)).toHaveCount(9);
    for (let index = 0; index < 9; index += 1) {
      await expect(cases(page).nth(index)).toContainText('pass');
    }
    await expect(page.getByTestId('challenge-announcement')).toContainText(
      'Every required part passed',
    );
    await expect(page.getByTestId('challenge-completed-history')).toContainText(
      '1 completed attempt',
    );
    const afterFirst = await workerRecordsForAssertion(page);
    await screenshot(
      testInfo,
      page,
      '04-null-safe-exists-complete',
      'The NULL-safe lowest-ID EXISTS formulation passes all nine pristine final-state cases in one submission.',
      `Feedback says Attempt complete; 9/9 case rows report pass; history reports 1 completed attempt; ${String(afterFirst)} challenge workers were created.`,
    );

    // Reset cancels loss first, then restores the starter while keeping completion history.
    await confirmReset(page, false);
    await expect
      .poll(async () => normalizeSql(await readEditorText(page)))
      .toContain('DELETE FROM customers');
    await confirmReset(page, true);
    await continueUntimed(page);
    await expect(editorOf(page)).toHaveText('');
    await expect(page.getByTestId('challenge-completed-history')).toContainText('1 completed attempt');

    // Second independent correct formulation.
    await setSql(page, DEDUP_SQL.lowestIdInSubquery);
    await submit(page);
    await expect(page.getByTestId('challenge-feedback')).toContainText('Attempt complete');
    await expect(page.getByTestId('challenge-completed-history')).toContainText('2 completed attempt');
    await screenshot(
      testInfo,
      page,
      '05-second-correct-formulation',
      'An independent grouped-MIN formulation also passes all nine cases after Reset, with both completed attempts retained.',
      'Feedback says Attempt complete; history reports 2 completed attempts; Reset kept the earlier completion.',
    );

    // Reload: completion survives, editor text survives, fixtures are rebuilt fresh.
    await page.reload();
    await waitChallengeReady(page);
    await expect(page.getByTestId('challenge-solve-frozen')).toContainText('Attempt complete');
    await expect
      .poll(async () => normalizeSql(await readEditorText(page)))
      .toBe(normalizeSql(DEDUP_SQL.lowestIdInSubquery));
    await expect(page.getByTestId('challenge-completed-history')).toContainText('2 completed attempt');
    await confirmReset(page, true);
    await continueUntimed(page);
    await setSql(page, 'SELECT COUNT(*) AS total FROM customers');
    const pristine = await runExploration(page, {
      columns: ['total'],
      firstRow: ['5'],
    });
    expect(pristine.rows[0]?.[0], 'the correlated reply sees the pristine five').toBe('5');
    await expect(gridDataCells(page, 1).first()).toContainText('5');
    await screenshot(
      testInfo,
      page,
      '06-reload-fresh-fixture',
      'Reload restores completion and editor text from bounded session state, then a new attempt reads a pristine fixture again.',
      `After reload history still reports 2 completed attempts; a reset attempt's SELECT COUNT(*) observes 5 (the pinned pre-dedup rows).`,
    );

    // The production bundle may attempt the Firebase Auth SDK's static gapi bootstrap; it is aborted
    // locally and recorded separately, never allowed or completed. No provider/Save/hosted-auth
    // exchange is claimed: every other request outside the owned preview and pinned GitHub reads is
    // still unexpected. This loop is evidence for whichever browsers actually attempt it (WebKit
    // does); it deliberately does not require an attempt in every browser.
    for (const entry of audit.blockedAuthBootstrap) {
      expect(entry.method).toBe('GET');
      expect(entry.resourceType).toBe('script');
      expect(entry.url).toMatch(
        /^https:\/\/apis\.google\.com\/js\/api\.js\?onload=__iframefcb[0-9]{1,6}$/u,
      );
      expect(entry.callback).toMatch(/^__iframefcb[0-9]{1,6}$/u);
      expect(entry.disposition).toBe('aborted-blockedbyclient');
      expect(audit.unexpected).not.toContain(`AUTH GET ${entry.url}`);
    }
    attachJson(testInfo, 'transport-audit', {
      origin: audit.origin,
      requestCount: audit.requests.length,
      unexpected: audit.unexpected,
      blockedTelemetry: audit.blockedTelemetry,
      blockedAuthBootstrap: audit.blockedAuthBootstrap,
      wording:
        'The Firebase Auth SDK static gapi bootstrap is attempted-but-blocked: every matching request is aborted locally and recorded; it is never allowed or completed and is not hosted-auth evidence.',
    });
    expect(
      audit.unexpected,
      'only the owned preview, pinned GitHub reads and the locally blocked auth bootstrap are permitted',
    ).toEqual([]);
  });
});

async function workerRecordsForAssertion(page: Parameters<typeof editorOf>[0]): Promise<number> {
  return page.evaluate(
    () =>
      (window as unknown as { __challengeWorkers?: unknown[] }).__challengeWorkers
        ?.length ?? 0,
  );
}

test('the catalog link is the entry and Back returns to the project overview', async ({
  page,
  context,
}) => {
  const audit = await installTransportAudit(context);
  await page.goto(projectQueriesHref('demo-project-1').replace('/-/queries', ''));
  const card = page.getByTestId('project-challenges');
  await expect(card).toBeVisible({ timeout: 30_000 });
  const link = card.getByRole('link', { name: /delete-duplicates · revision 1/ });
  await expect(link).toBeVisible({ timeout: 30_000 });
  const href = await link.getAttribute('href');
  expect(href).toContain(`commit=${QA_COMMIT}`);
  await link.click();
  await expect(page).toHaveURL(new RegExp(`/challenge/delete-duplicates/v/1\\?commit=${QA_COMMIT}`));
  await waitChallengeReady(page);
  await expect(page.getByTestId('challenge-guided-panel')).toBeVisible();

  await page.getByRole('button', { name: 'Back to project' }).click();
  await expect.poll(() => page.url()).toContain('/demo-project-1');
  await expect(page.getByTestId('project-challenges')).toBeVisible({ timeout: 30_000 });
  expect(audit.unexpected).toEqual([]);
});

test('two independent tabs keep separate drafts, results and completion', async ({
  context,
}) => {
  const audit = await installTransportAudit(context);
  const first = await context.newPage();
  const second = await context.newPage();
  // Deliberately context.newPage(), never window.open(): no sessionStorage cloning is involved.
  await openChallenge(first, qaChallengeHref('qa-timing-off-select1'));
  await openChallenge(second, qaChallengeHref('qa-timing-off-select1'));

  await setSql(first, 'SELECT 42 AS value');
  await expect(editorOf(second)).toHaveText('');

  await first.getByTestId('challenge-submit').click();
  await expect(first.getByTestId('challenge-feedback')).toContainText('Attempt incomplete');
  await expect(second.getByTestId('challenge-feedback')).toHaveCount(0);
  await expect(second.getByTestId('challenge-completed-history')).toHaveCount(0);

  await confirmReset(first, true);
  await expect(editorOf(first)).toHaveText('');
  await expect(editorOf(second)).toHaveText('');

  await setSql(second, 'SELECT 1 AS value');
  await second.getByTestId('challenge-submit').click();
  await expect(second.getByTestId('challenge-feedback')).toContainText('Attempt complete');
  await expect(first.getByTestId('challenge-feedback')).toHaveCount(0);
  await expect(first.getByTestId('challenge-completed-history')).toHaveCount(0);
  expect(audit.unexpected).toEqual([]);
});

test('the suite names the answer from the manifest, not from UI copy', async ({
  page,
  context,
}) => {
  // The visible objective/part titles come from the pinned manifest bytes (no business branch in shared UI).
  const audit = await installTransportAudit(context);
  await openChallenge(page, publicChallengeHref());
  await continueUntimed(page);
  await expect(page.getByTestId('challenge-objective')).toContainText(
    'preserving the lowest numeric id',
  );
  await expect(page.getByTestId('challenge-part-delete-duplicates')).toContainText(
    'Delete duplicate customer rows',
  );
  await expect(page.getByTestId('challenge-visible-schema')).toContainText('COLLATE BINARY');
  await expect(editorOf(page)).toBeVisible();
  expect(audit.unexpected).toEqual([]);
});

/**
 * Pure regression for the rendered-result proof: it must compare text exactly and may remove the
 * grid's thousands separators only for a cell the worker itself returned as a native number/bigint.
 * Before this check the comparison stripped every comma, so arbitrary text `a,b` matched `ab`.
 */
test('the rendered-result proof keeps text commas as content', () => {
  expect(
    renderedCellMatchesReply('a,b', 'ab', 'string'),
    'text a,b must not match ab',
  ).toBe(false);
  expect(
    renderedCellMatchesReply('1,2', '12', 'string'),
    'text 1,2 must not match 12',
  ).toBe(false);
  expect(
    renderedCellMatchesReply('1,234', '1234', 'string'),
    'text 1234 must not match a grouped rendering',
  ).toBe(false);
  expect(
    renderedCellMatchesReply('1,234', '1234', 'number'),
    'a native numeric 1234 accepts the grid’s grouped rendering',
  ).toBe(true);
  expect(
    renderedCellMatchesReply('1,234', '1234', 'bigint'),
    'a native bigint 1234 accepts the grid’s grouped rendering',
  ).toBe(true);
  expect(
    renderedCellMatchesReply('10', '1', 'number'),
    'expected 1 must never match a stale rendered 10',
  ).toBe(false);
  expect(
    renderedCellMatchesReply('ab', 'ab', 'string'),
    'identical text still matches',
  ).toBe(true);
  expect(
    renderedCellMatchesReply('null', '', 'null'),
    'a NULL reply accepts the grid’s null text',
  ).toBe(true);
  expect(renderedCellMatchesReply('null', '', 'string')).toBe(false);
  expect(renderedCellMatchesReply('', '', 'null')).toBe(false);
  expect(renderedCellMatchesReply('', '', 'string')).toBe(true);
  expect(renderedCellMatchesReply('1,2', '12', 'number')).toBe(false);
});
