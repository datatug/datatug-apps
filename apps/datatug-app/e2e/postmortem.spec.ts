import { expect, test } from './helpers/demodb-guard';
import { SIGN_IN_BUTTON } from './helpers/sign-in-button';
import type { WorkDetail, WorkPage } from '@sneat/datatug-main';
const api = 'http://127.0.0.1:8090/v0/datatug';
const scope = { spaceID: 'space', projectID: 'project' };
/** Test-only provider/email adapters belong to Backend TestWorkBrowserHost; no application writes are intercepted. */
test('Northwind persisted Case → Postmortem → reviewed immutable publication', async ({
  page,
  browser,
}, testInfo) => {
  const auth = await page.request.post(
    'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=e2e',
    {
      data: {
        email: 'alice@work.example.test',
        password: 'work-emulator-only-2026',
        returnSecureToken: true,
      },
    },
  );
  expect(auth.ok()).toBe(true);
  const { idToken } = await auth.json();
  const headers = { Authorization: `Bearer ${idToken}` };
  const list = await page.request.get(`${api}/work/items`, {
    headers,
    params: scope,
  });
  expect(list.ok()).toBe(true);
  const catalog = (await list.json()) as WorkPage;
  const create = await page.request.post(`${api}/work/actions`, {
    headers,
    data: {
      ...scope,
      operationId: crypto.randomUUID(),
      action: 'create',
      draft: {
        type: 'case',
        title: 'Northwind 11045 postmortem investigation',
        priority: 'normal',
        criteria: 'Record the limits of available evidence.',
      },
      contextScope: {
        environmentId: catalog.environments[0].environmentId,
        identityDomain: catalog.environments[0].identityDomain,
      },
    },
  });
  expect(create.ok(), await create.text()).toBe(true);
  const parent = (await create.json()) as WorkDetail;
  const nativeCaseId = parent.item.case?.legacyCaseId;
  if (!nativeCaseId)
    throw new Error('Missing canonical Case evidence association');
  const run = await page.request.post(`${api}/detective/action`, {
    headers,
    data: {
      storage: 'firestore',
      spaceID: 'space',
      project: 'project',
      operationId: crypto.randomUUID(),
      type: 'run-check',
      checkId: 'shipping-request-received',
      caseId: nativeCaseId,
      environment: 'uat',
      inputs: { order_id: { type: 'integer', value: '11045' } },
    },
  });
  expect(run.ok(), await run.text()).toBe(true);
  const completedRun = await run.json();
  expect(completedRun.run.outcome).toBe('pass');
  expect(completedRun.caseLinkStatus).toMatch(/linked/);
  const close = await page.request.post(`${api}/work/actions`, {
    headers,
    data: {
      ...scope,
      itemId: parent.item.id,
      expectedVersion: parent.item.version,
      operationId: crypto.randomUUID(),
      action: 'transition',
      status: 'closed',
      summary:
        'Investigation complete. Business root cause remains unverified.',
      criteriaAccepted: true,
    },
  });
  expect(close.ok(), await close.text()).toBe(true);
  await page.goto('/checkout/sign-in?plan=pro&period=monthly&checkout=test');
  await page.locator('ion-segment-button[value="in"]').click();
  await page
    .locator('ion-input[name="email"] input')
    .fill('alice@work.example.test');
  await page
    .locator('ion-input[type="password"] input:not(.cloned-input)')
    .fill('work-emulator-only-2026');
  await page.getByRole('button', { name: SIGN_IN_BUTTON }).click();
  await expect(
    page
      .locator('#main-content')
      .getByText('Signed in as alice@work.example.test', { exact: true }),
  ).toBeVisible();
  const workBase = '/space/space/store/firestore/project/project/work';
  await page.goto(`${workBase}/${parent.item.id}`);
  await page
    .getByRole('link', { name: 'Create Postmortem', exact: true })
    .click();
  await page
    .locator('ion-input[formControlName="title"] input')
    .fill('Northwind 11045 evidence review');
  await page.getByRole('button', { name: 'Create work', exact: true }).click();
  await expect(page).toHaveURL(/\/work\/(?!new$)[A-Za-z0-9_-]+$/);
  const path = new URL(page.url()).pathname;
  const report = page.locator('sneat-postmortem');
  await expect(
    report.getByText('Postmortem report', { exact: true }),
  ).toBeVisible();
  await expect(
    report.getByText(
      'Save the first draft to attach available retained evidence. Missing facts must remain unknown.',
    ),
  ).toBeVisible();
  await page.screenshot({
    path: 'coverage/apps/datatug-postmortem/report-empty-desktop-light.png',
    fullPage: true,
    animations: 'disabled',
  });
  await testInfo.attach('expected-observed-empty-report', {
    body: 'Expected: new Postmortem shows an empty editable draft, unknown classifications and no invented evidence. Observed: empty retained-evidence state asserted and report-empty-desktop-light.png captured before generation.',
    contentType: 'text/plain',
  });
  await report
    .locator('ion-textarea')
    .filter({ has: page.locator('textarea') })
    .first()
    .locator('textarea')
    .fill('Order 11045 investigation is recorded. Root cause remains unknown.');
  await report
    .getByRole('button', { name: 'Save report', exact: true })
    .click();
  await expect(
    report.getByText('Change saved.', { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(report.locator('textarea').first()).toHaveValue(
    'Order 11045 investigation is recorded. Root cause remains unknown.',
  );
  await report
    .getByRole('button', { name: 'Generate AI draft', exact: true })
    .click();
  await expect(
    report.getByText('AI draft preview', { exact: true }),
  ).toBeVisible();
  await report
    .getByRole('button', { name: 'Apply reviewed AI draft', exact: true })
    .click();
  await expect(
    report.getByText('AI draft preview', { exact: true }),
  ).toHaveCount(0);
  await expect(
    report.locator('[id^="evidence-"]').filter({ hasText: 'check-run' }),
  ).toContainText('shipping-request-received');
  const citation = report.locator('a[href*="#evidence-"]').first();
  await expect(citation).toBeVisible();
  await citation.click();
  const reportId = path.split('/').at(-1);
  if (!reportId) throw new Error('Missing Postmortem identity');
  const persisted = await page.request.get(`${api}/postmortems/item`, {
    headers,
    params: { ...scope, id: reportId },
  });
  expect(persisted.ok()).toBe(true);
  const nativeProposals = (await persisted.json()).report.draft
    .recommendations as { kind: string; dto: { id: string } }[];
  const nativeIDs = Object.fromEntries(
    nativeProposals.map((proposal) => [proposal.kind, proposal.dto.id]),
  ) as Record<string, string>;
  for (const kind of ['query', 'check', 'watch'])
    expect(nativeIDs[kind]).toBeTruthy();
  type QueryFolder = { items?: { id: string }[]; folders?: QueryFolder[] };
  const queryIDs = (folder: QueryFolder): string[] => [
    ...(folder.items ?? []).map((query) => query.id),
    ...(folder.folders ?? []).flatMap(queryIDs),
  ];
  async function readNativeCatalogs() {
    const params = {
      storage: 'firestore',
      spaceID: 'space',
      project: 'project',
    };
    const [queries, checks, watches] = await Promise.all([
      page.request.get(`${api}/queries/all_queries`, { headers, params }),
      page.request.get(`${api}/detective/state`, { headers, params }),
      page.request.get(`${api}/watch/space/project/uat/v1/watch/definitions`, {
        headers,
      }),
    ]);
    expect(queries.ok(), await queries.text()).toBe(true);
    expect(checks.ok(), await checks.text()).toBe(true);
    expect(watches.ok(), await watches.text()).toBe(true);
    return {
      queries: queryIDs(await queries.json()),
      checks: ((await checks.json()).checks as { id: string }[]).map(
        (check) => check.id,
      ),
      watches: (await watches.json()).definitions as {
        id: string;
        lifecycle: string;
        enabled: boolean;
      }[],
    };
  }
  const proposedCatalogs = await readNativeCatalogs();
  expect(proposedCatalogs.queries).not.toContain(nativeIDs['query']);
  expect(proposedCatalogs.checks).not.toContain(nativeIDs['check']);
  expect(proposedCatalogs.watches.map((watch) => watch.id)).not.toContain(
    nativeIDs['watch'],
  );
  const queryProposal = report.locator('[data-proposal-id="query-review"]');
  const checkProposal = report.locator('[data-proposal-id="check-review"]');
  const watchProposal = report.locator('[data-proposal-id="watch-review"]');
  await expect(queryProposal).toContainText('proposed');
  await expect(checkProposal).toContainText('proposed');
  await expect(watchProposal).toContainText('proposed');
  await queryProposal
    .getByRole('button', { name: 'Adjust', exact: true })
    .click();
  await expect(
    report.locator('ion-input[label="Recommendation title"] input'),
  ).toBeVisible();
  await report
    .locator('ion-input[label="Recommendation title"] input')
    .fill('Review receipt evidence before recurrence');
  await report
    .getByRole('button', { name: 'Save proposed adjustment', exact: true })
    .click();
  await expect(queryProposal).toContainText(
    'Review receipt evidence before recurrence',
  );
  await expect(queryProposal).toContainText('proposed');
  await checkProposal
    .getByRole('button', { name: 'Reject', exact: true })
    .click();
  await expect(checkProposal).toContainText('rejected');
  await watchProposal
    .getByRole('button', { name: 'Ignore', exact: true })
    .click();
  await expect(watchProposal).toContainText('ignored');
  await queryProposal.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: 'coverage/apps/datatug-postmortem/proposal-actions-after-desktop-light.png',
    fullPage: true,
    animations: 'disabled',
  });
  await testInfo.attach('expected-observed-proposal-actions', {
    body: 'Expected: Adjust is secondary, Approve uses success, Reject danger, Ignore medium; rejected and ignored badges remain semantically distinct. Observed: actual review queue captured in proposal-actions-after-desktop-light.png for independent visual comparison with the preserved before screenshot.',
    contentType: 'text/plain',
  });

  await queryProposal
    .getByRole('button', { name: 'Approve proposal', exact: true })
    .click();
  await expect(queryProposal).toContainText('approved');
  await expect(
    queryProposal.getByRole('link', { name: 'Open saved query' }),
  ).toHaveCount(0);
  const approvedCatalogs = await readNativeCatalogs();
  expect(approvedCatalogs.queries).not.toContain(nativeIDs['query']);
  expect(approvedCatalogs.checks).not.toContain(nativeIDs['check']);
  expect(approvedCatalogs.watches.map((watch) => watch.id)).not.toContain(
    nativeIDs['watch'],
  );

  await queryProposal
    .getByRole('button', { name: 'Save to project', exact: true })
    .click();
  await expect(
    queryProposal.getByRole('link', { name: 'Open saved query' }),
  ).toBeVisible();
  const savedQueryCatalogs = await readNativeCatalogs();
  expect(savedQueryCatalogs.queries).toContain(nativeIDs['query']);
  expect(savedQueryCatalogs.checks).not.toContain(nativeIDs['check']);
  expect(savedQueryCatalogs.watches.map((watch) => watch.id)).not.toContain(
    nativeIDs['watch'],
  );

  await checkProposal
    .getByRole('button', { name: 'Adjust', exact: true })
    .click();
  await report
    .getByRole('button', { name: 'Save proposed adjustment', exact: true })
    .click();
  await expect(checkProposal).toContainText('proposed');
  await checkProposal
    .getByRole('button', { name: 'Approve proposal', exact: true })
    .click();
  await expect(checkProposal).toContainText('approved');
  await checkProposal
    .getByRole('button', { name: 'Save to project', exact: true })
    .click();
  await expect(
    checkProposal.getByRole('link', { name: 'Open saved check' }),
  ).toBeVisible();
  const savedCheckCatalogs = await readNativeCatalogs();
  expect(savedCheckCatalogs.checks).toContain(nativeIDs['check']);
  expect(savedCheckCatalogs.watches.map((watch) => watch.id)).not.toContain(
    nativeIDs['watch'],
  );

  await watchProposal
    .getByRole('button', { name: 'Adjust', exact: true })
    .click();
  await report
    .getByRole('button', { name: 'Save proposed adjustment', exact: true })
    .click();
  await expect(watchProposal).toContainText('proposed');
  await watchProposal
    .getByRole('button', { name: 'Approve proposal', exact: true })
    .click();
  await expect(watchProposal).toContainText('approved');
  await watchProposal
    .getByRole('button', { name: 'Save to project', exact: true })
    .click();
  await expect(
    watchProposal.getByRole('link', { name: 'Open saved watch' }),
  ).toBeVisible();
  const savedWatchCatalogs = await readNativeCatalogs();
  expect(
    savedWatchCatalogs.watches.find((watch) => watch.id === nativeIDs['watch']),
  ).toMatchObject({ enabled: false, lifecycle: 'paused' });
  await testInfo.attach('native-promotion-receipts', {
    body: JSON.stringify({
      proposedCatalogsUnchanged: true,
      approvalCatalogsUnchanged: true,
      queryExplicitlySaved: true,
      checkExplicitlySaved: true,
      watchExplicitlySaved: true,
      watchLifecycle: 'paused',
      watchEnabled: false,
    }),
    contentType: 'application/json',
  });

  await report
    .getByRole('button', { name: 'Submit for review', exact: true })
    .click();
  await expect(
    report.getByText('Change saved.', { exact: true }),
  ).toBeVisible();
  await report
    .getByRole('button', { name: 'Approve this revision', exact: true })
    .click();
  await expect(
    report.getByText('Change saved.', { exact: true }),
  ).toBeVisible();
  await report
    .getByRole('button', { name: 'Prepare publication preview', exact: true })
    .click();
  await report
    .getByRole('checkbox', {
      name: 'I reviewed this exact public text for disclosure',
    })
    .click();
  await report
    .getByRole('button', { name: 'Publish approved snapshot', exact: true })
    .click();
  const select = report.locator('ion-select[label="Published snapshot"]');
  await select.click();
  const publicationDialog = page.getByRole('alertdialog');
  await expect(publicationDialog).toBeVisible();
  await publicationDialog.getByRole('radio').last().click();
  await publicationDialog
    .getByRole('button', { name: 'OK', exact: true })
    .click();
  await expect(publicationDialog).toBeHidden();
  await report
    .getByRole('button', { name: 'Create expiring link', exact: true })
    .click();
  const shared = report.locator('a[target="_blank"]');
  await expect(shared).toBeVisible();
  const url = await shared.getAttribute('href');
  if (!url) throw new Error('Server did not issue a share link');
  expect(url).toContain('/postmortems/shared#token=');
  const external = await browser.newContext();
  const recipient = await external.newPage();
  await recipient.goto(url);
  await expect(
    recipient.getByRole('heading', { name: 'Shared postmortem', exact: true }),
  ).toBeVisible();
  await expect(recipient.locator('main')).not.toContainText('Context Bag');
  await expect(recipient.locator('sneat-work-page')).toHaveCount(0);
  await report
    .locator('ion-input[label="Email recipients"] input')
    .fill('recipient@example.test');
  await report
    .getByRole('checkbox', {
      name: 'I confirm these recipients may receive the approved report',
    })
    .click();
  await report
    .getByRole('button', { name: 'Send approved report', exact: true })
    .click();
  await expect(report.getByRole('status')).toContainText('Email sent.');
  const mailbox = await page.request.get(
    'http://127.0.0.1:8090/__postmortem-test/mail',
    { headers },
  );
  expect(mailbox.ok()).toBe(true);
  const messages = Object.values(await mailbox.json()) as {
    To: string;
    Subject: string;
    Body: string;
  }[];
  const message = messages.find(
    (item) =>
      item.To === 'recipient@example.test' &&
      item.Body.includes(new URL(url).hash),
  );
  expect(message).toBeDefined();
  expect(message?.Body).not.toContain('Context Bag');
  expect(message?.Subject).toContain('Approved');

  const publicBefore = await recipient.locator('main').textContent();
  if (publicBefore === null) throw new Error('Public report content missing');
  await report
    .locator('textarea')
    .first()
    .fill('Later private amendment. Published snapshot remains unchanged.');
  await report
    .getByRole('button', { name: 'Save report', exact: true })
    .click();
  await expect(
    report.getByText('Change saved.', { exact: true }),
  ).toBeVisible();
  await recipient.goto('about:blank');
  const immutableRead = recipient.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/v0/datatug/postmortems/shared',
  );
  await recipient.goto(url);
  expect((await immutableRead).status()).toBe(200);
  await expect(recipient.locator('main')).toHaveText(publicBefore);
  for (const viewport of [
    { name: 'desktop', width: 1280, height: 900 },
    { name: 'mobile', width: 375, height: 844 },
  ]) {
    for (const theme of ['light', 'dark'] as const) {
      await page.setViewportSize({
        width: viewport.width,
        height: viewport.height,
      });
      await page.emulateMedia({ colorScheme: theme });
      await expect
        .poll(() =>
          page
            .locator('html')
            .evaluate((element) =>
              element.classList.contains('ion-palette-dark'),
            ),
        )
        .toBe(theme === 'dark');
      await expect
        .poll(() =>
          page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        )
        .toBe(true);
      await report
        .getByText('Postmortem report', { exact: true })
        .scrollIntoViewIfNeeded();
      const reportName = `report-${viewport.name}-${theme}`;
      await page.screenshot({
        path: `coverage/apps/datatug-postmortem/${reportName}.png`,
        fullPage: true,
        animations: 'disabled',
        mask: [page.locator('a[target="_blank"]')],
      });
      await recipient.setViewportSize({
        width: viewport.width,
        height: viewport.height,
      });
      await recipient.emulateMedia({ colorScheme: theme });
      const renderedTheme = await recipient
        .locator('sneat-postmortem-shared')
        .evaluate((host) => {
          const luminance = (color: string) => {
            const channels = color
              .match(/[\d.]+/g)
              ?.slice(0, 3)
              .map(Number);
            if (!channels || channels.length !== 3)
              throw new Error('Expected rendered RGB color');
            const linear = channels.map((channel) => {
              const value = channel / 255;
              return value <= 0.04045
                ? value / 12.92
                : ((value + 0.055) / 1.055) ** 2.4;
            });
            return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
          };
          const style = getComputedStyle(host),
            background = luminance(style.backgroundColor);
          const contrast = (foreground: number) =>
            (Math.max(background, foreground) + 0.05) /
            (Math.min(background, foreground) + 0.05);
          const classification = host.querySelector('.classification');
          return {
            background,
            textContrast: contrast(luminance(style.color)),
            classificationContrast: classification
              ? contrast(luminance(getComputedStyle(classification).color))
              : 21,
          };
        });
      expect(renderedTheme.textContrast).toBeGreaterThanOrEqual(4.5);
      expect(renderedTheme.classificationContrast).toBeGreaterThanOrEqual(4.5);
      if (theme === 'dark') expect(renderedTheme.background).toBeLessThan(0.1);
      else expect(renderedTheme.background).toBeGreaterThan(0.8);
      await expect
        .poll(() =>
          recipient.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        )
        .toBe(true);
      const publicName = `public-${viewport.name}-${theme}`;
      await recipient.screenshot({
        path: `coverage/apps/datatug-postmortem/${publicName}.png`,
        fullPage: true,
        animations: 'disabled',
      });
      await testInfo.attach(`expected-observed-${viewport.name}-${theme}`, {
        body: `Expected: report controls, semantic recommendation decisions and safe public text remain readable at ${viewport.width}px in ${theme}; no horizontal overflow or public Context Bag/source controls. Observed: rendered ${theme} palette and overflow assertions passed; captured ${reportName}.png and ${publicName}.png with minted report links masked.`,
        contentType: 'text/plain',
      });
    }
  }
  await report
    .getByRole('button', { name: 'Revoke link', exact: true })
    .last()
    .click();
  await expect(report.getByText(/· Revoked/)).toBeVisible();
  await recipient.goto('about:blank');
  const revokedRead = recipient.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/v0/datatug/postmortems/shared',
  );
  await recipient.goto(url);
  expect((await revokedRead).ok()).toBe(false);
  await expect(recipient.getByRole('alert')).toContainText('unavailable');
  await recipient.screenshot({
    path: 'coverage/apps/datatug-postmortem/public-revoked-mobile-dark.png',
    fullPage: true,
    animations: 'disabled',
  });
  await testInfo.attach('expected-observed-revoked', {
    body: 'Expected: revoked link shows generic unavailable state without report content. Observed: unavailable assertion passed; public-revoked-mobile-dark.png captured at 375px dark.',
    contentType: 'text/plain',
  });
  await external.close();
  await page.goto(path);
  await expect(
    report.getByText('Postmortem report', { exact: true }),
  ).toBeVisible();
});
