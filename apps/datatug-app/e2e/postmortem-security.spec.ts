import { expect, test } from './helpers/demodb-guard';
import type { APIRequestContext, BrowserContext, Page } from '@playwright/test';
import type { WorkDetail, WorkPage } from '@sneat/datatug-main';
import { SIGN_IN_BUTTON } from './helpers/sign-in-button';

/**
 * Real production HTTP and persistence only: the app talks to the local Auth,
 * Work/Postmortem API and the host test mailbox. No application response is
 * routed or mocked; the only test seams are the documented host-test headers
 * for the AI and email adapters.
 */
const api = 'http://127.0.0.1:8090/v0/datatug';
const auth =
  'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=e2e';
const mailboxUrl = 'http://127.0.0.1:8090/__postmortem-test/mail';
const workBase = '/space/space/store/firestore/project/project/work';
const scope = { spaceID: 'space', projectID: 'project' };
const password = 'work-emulator-only-2026';

type Section = {
  name: string;
  text: string;
  classification: 'fact' | 'hypothesis' | 'unknown';
  evidenceIds: string[];
};
type Recommendation = {
  id: string;
  kind: 'query' | 'check' | 'watch';
  revision: number;
  state: string;
  target?: { id: string; kind: string };
  targetVersion?: string;
  saveState?: string;
  decisions?: { state: string; actorId: string; revision: number }[];
};
type ReportDetail = {
  work: WorkDetail;
  report: {
    revision: number;
    digest: string;
    approvedBy?: string;
    draft: { sections: Section[]; recommendations: Recommendation[] };
  };
  capabilities: {
    canApprove: boolean;
    canPublish: boolean;
    canShare: boolean;
  };
  publications: { id: string; revision: number }[];
  links: { id: string; revoked: boolean; expiresAt: string }[];
  token?: string;
  sendStatus?: string;
};
type Mail = { To: string; Subject: string; Body: string };

async function apiHeaders(request: APIRequestContext, actor: string) {
  const response = await request.post(auth, {
    data: {
      email: `${actor}@work.example.test`,
      password,
      returnSecureToken: true,
    },
  });
  expect(response.ok()).toBe(true);
  return { Authorization: `Bearer ${(await response.json()).idToken}` };
}

async function signIn(page: Page, actor: string) {
  await page.goto('/checkout/sign-in?plan=pro&period=monthly&checkout=test');
  await page.locator('ion-segment-button[value="in"]').click();
  await page
    .locator('ion-input[name="email"] input')
    .fill(`${actor}@work.example.test`);
  await page
    .locator('ion-input[type="password"] input:not(.cloned-input)')
    .fill(password);
  await page.getByRole('button', { name: SIGN_IN_BUTTON }).click();
  await expect(
    page
      .locator('#main-content')
      .getByText(`Signed in as ${actor}@work.example.test`, { exact: true }),
  ).toBeVisible();
}

const activeWork = (page: Page) =>
  page.locator(
    'sneat-work-page.ion-page:not(.ion-page-hidden):not(.ion-page-invisible)',
  );

const reportOf = (page: Page) => activeWork(page).locator('sneat-postmortem');

/** Every editable section value the report actually rendered, in DOM order. */
const reportSectionValues = (page: Page) =>
  reportOf(page)
    .locator('textarea')
    .evaluateAll((elements) =>
      elements.map((element) => (element as HTMLTextAreaElement).value),
    );

async function createDraft(
  request: APIRequestContext,
  headers: { Authorization: string },
  title: string,
  assigneeId?: string,
) {
  const catalogResponse = await request.get(`${api}/work/items`, {
    headers,
    params: scope,
  });
  expect(catalogResponse.ok(), await catalogResponse.text()).toBe(true);
  const catalog = (await catalogResponse.json()) as WorkPage;
  const environment = catalog.environments[0];
  if (!environment) throw new Error('Missing native Work environment');
  const parentResponse = await request.post(`${api}/work/actions`, {
    headers,
    data: {
      ...scope,
      action: 'create',
      operationId: crypto.randomUUID(),
      draft: {
        type: 'case',
        title: `${title} investigation`,
        priority: 'normal',
      },
      contextScope: {
        environmentId: environment.environmentId,
        identityDomain: environment.identityDomain,
      },
    },
  });
  expect(parentResponse.ok(), await parentResponse.text()).toBe(true);
  const parent = (await parentResponse.json()) as WorkDetail;
  // Deliberately unfinished-parent security fixtures exercise the supported
  // early-draft path. The existing origin journeys cover completed parents.
  const create = await request.post(`${api}/work/actions`, {
    headers,
    data: {
      ...scope,
      operationId: crypto.randomUUID(),
      action: 'create',
      parentId: parent.item.id,
      parentVersion: parent.item.version,
      inheritance: 'snapshot',
      earlyDraft: true,
      draft: {
        type: 'postmortem',
        title,
        priority: 'normal',
        ...(assigneeId
          ? { assigneeIds: [assigneeId], primaryAssigneeId: assigneeId }
          : {}),
      },
    },
  });
  expect(create.ok(), await create.text()).toBe(true);
  return (await create.json()) as WorkDetail;
}

async function readReport(
  request: APIRequestContext,
  headers: { Authorization: string },
  id: string,
) {
  const response = await request.get(`${api}/postmortems/item`, {
    headers,
    params: { ...scope, id },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()) as ReportDetail;
}

async function saveDraft(
  request: APIRequestContext,
  headers: { Authorization: string },
  detail: ReportDetail,
  sections: Section[],
) {
  const response = await request.post(`${api}/postmortems/actions`, {
    headers,
    data: {
      ...scope,
      itemId: detail.work.item.id,
      expectedVersion: detail.work.item.version,
      operationId: crypto.randomUUID(),
      action: 'save',
      draft: { sections, recommendations: [] },
    },
  });
  expect(response.ok(), await response.text()).toBe(true);
  return (await response.json()) as ReportDetail;
}

async function postmortemAction(
  request: APIRequestContext,
  headers: { Authorization: string },
  detail: ReportDetail,
  action: string,
  extra: Record<string, unknown> = {},
) {
  return request.post(`${api}/postmortems/actions`, {
    headers,
    data: {
      ...scope,
      itemId: detail.work.item.id,
      expectedVersion: detail.work.item.version,
      operationId: crypto.randomUUID(),
      action,
      ...extra,
    },
  });
}

async function approveReport(
  request: APIRequestContext,
  headers: { Authorization: string },
  detail: ReportDetail,
) {
  const submit = await postmortemAction(request, headers, detail, 'submit');
  expect(submit.ok(), await submit.text()).toBe(true);
  const submitted = (await submit.json()) as ReportDetail;
  expect(submitted.work.item.status).toBe('in-review');
  const approve = await postmortemAction(
    request,
    headers,
    submitted,
    'approve',
  );
  expect(approve.ok(), await approve.text()).toBe(true);
  const approved = (await approve.json()) as ReportDetail;
  expect(approved.work.item.postmortem?.approvedRevision).toBe(
    approved.report.revision,
  );
  expect(approved.work.item.postmortem?.approvedDigest).toBe(
    approved.report.digest,
  );
  return approved;
}

async function publishReport(
  request: APIRequestContext,
  headers: { Authorization: string },
  approved: ReportDetail,
) {
  const sections = approved.report.draft.sections
    .filter((section) => section.text.trim())
    .map((section) => ({ ...section, evidenceIds: [] }));
  const response = await postmortemAction(
    request,
    headers,
    approved,
    'publish',
    {
      publication: { sections, safeCitationLabels: [], proposalSummaries: [] },
      approvedDigest: approved.report.digest,
      previewAcknowledged: true,
    },
  );
  expect(response.ok(), await response.text()).toBe(true);
  const published = (await response.json()) as ReportDetail;
  expect(published.publications).toHaveLength(1);
  return published;
}

async function mailbox(
  request: APIRequestContext,
  headers: { Authorization: string },
) {
  const response = await request.get(mailboxUrl, { headers });
  expect(response.ok(), await response.text()).toBe(true);
  return Object.values(await response.json()) as Mail[];
}

async function mailFor(
  request: APIRequestContext,
  headers: { Authorization: string },
  recipient: string,
) {
  return (await mailbox(request, headers)).filter(
    (message) => message.To === recipient,
  );
}

test('viewer membership cannot approve, publish or share a reviewed Postmortem', async ({
  page,
  request,
}) => {
  const alice = await apiHeaders(request, 'alice');
  const work = await createDraft(
    request,
    alice,
    `Viewer isolation postmortem ${crypto.randomUUID().slice(0, 8)}`,
  );
  const initial = await readReport(request, alice, work.item.id);
  const saved = await saveDraft(request, alice, initial, [
    {
      name: 'root-cause',
      text: 'Viewer isolation evidence is retained.',
      classification: 'unknown',
      evidenceIds: [],
    },
  ]);
  const approved = await approveReport(request, alice, saved);
  const published = await publishReport(request, alice, approved);

  const viewer = await apiHeaders(request, 'viewer');
  const viewerDetail = await readReport(request, viewer, work.item.id);
  expect(viewerDetail.work.item.id).toBe(work.item.id);
  expect(viewerDetail.work.capabilities.canRead).toBe(true);
  expect(viewerDetail.work.capabilities.canEdit).toBe(false);
  expect(viewerDetail.capabilities).toMatchObject({
    canApprove: false,
    canPublish: false,
    canShare: false,
  });

  const approveDenied = await postmortemAction(
    request,
    viewer,
    viewerDetail,
    'approve',
  );
  expect(approveDenied.status()).toBe(403);
  const publishDenied = await postmortemAction(
    request,
    viewer,
    viewerDetail,
    'publish',
    {
      publication: {
        sections: viewerDetail.report.draft.sections
          .filter((section) => section.text.trim())
          .map((section) => ({ ...section, evidenceIds: [] })),
        safeCitationLabels: [],
        proposalSummaries: [],
      },
      approvedDigest: viewerDetail.report.digest,
      previewAcknowledged: true,
    },
  );
  expect(publishDenied.status()).toBe(403);
  const shareDenied = await postmortemAction(
    request,
    viewer,
    viewerDetail,
    'create-link',
    { publicationId: published.publications[0].id },
  );
  expect(shareDenied.status()).toBe(403);

  await signIn(page, 'viewer');
  await page.goto(`${workBase}/${work.item.id}`);
  const report = reportOf(page);
  await expect(
    report.getByText('Postmortem report', { exact: true }),
  ).toBeVisible();
  await expect
    .poll(() => reportSectionValues(page))
    .toContain('Viewer isolation evidence is retained.');
  for (const name of [
    'Save report',
    'Submit for review',
    'Approve this revision',
    'Prepare publication preview',
    'Publish approved snapshot',
    'Create expiring link',
    'Send approved report',
  ])
    await expect(report.getByRole('button', { name, exact: true })).toHaveCount(
      0,
    );
  await expect(
    report.getByText('Publication review', { exact: true }),
  ).toHaveCount(0);
  await expect(
    report.getByText('Controlled sharing', { exact: true }),
  ).toHaveCount(0);
});

test('an unapproved Postmortem cannot publish or issue a controlled link', async ({
  page,
  request,
}) => {
  const alice = await apiHeaders(request, 'alice');
  const work = await createDraft(
    request,
    alice,
    `Unapproved publication postmortem ${crypto.randomUUID().slice(0, 8)}`,
  );
  const initial = await readReport(request, alice, work.item.id);
  const saved = await saveDraft(request, alice, initial, [
    {
      name: 'root-cause',
      text: 'This draft has not been submitted or approved.',
      classification: 'unknown',
      evidenceIds: [],
    },
  ]);
  expect(saved.work.item.status).not.toBe('approved');
  expect(saved.work.item.postmortem?.approvedRevision).not.toBe(
    saved.report.revision,
  );
  expect(saved.publications).toEqual([]);
  expect(saved.links).toEqual([]);

  const denied = await postmortemAction(request, alice, saved, 'publish', {
    publication: {
      sections: saved.report.draft.sections
        .filter((section) => section.text.trim())
        .map((section) => ({ ...section, evidenceIds: [] })),
      safeCitationLabels: [],
      proposalSummaries: [],
    },
    approvedDigest: saved.report.digest,
    previewAcknowledged: true,
  });
  expect(denied.status()).toBe(400);
  const afterDenial = await readReport(request, alice, work.item.id);
  expect(afterDenial.publications).toEqual([]);
  expect(afterDenial.links).toEqual([]);

  await signIn(page, 'alice');
  await page.goto(`${workBase}/${work.item.id}`);
  const report = reportOf(page);
  await expect(
    report.getByRole('button', {
      name: 'Prepare publication preview',
      exact: true,
    }),
  ).toBeDisabled();
  await expect(
    report.getByRole('button', {
      name: 'Publish approved snapshot',
      exact: true,
    }),
  ).toHaveCount(0);
  await expect(
    report.getByRole('button', { name: 'Create expiring link', exact: true }),
  ).toBeDisabled();
  await expect(
    report.getByRole('button', { name: 'Send approved report', exact: true }),
  ).toBeDisabled();
  await expect(report.locator('a[target="_blank"]')).toHaveCount(0);
});

test('same-operation replay does not duplicate save, publication, link or email effects', async ({
  request,
}) => {
  const alice = await apiHeaders(request, 'alice');
  const work = await createDraft(
    request,
    alice,
    `Replay receipt postmortem ${crypto.randomUUID().slice(0, 8)}`,
  );
  const initial = await readReport(request, alice, work.item.id);
  const saveBody = {
    ...scope,
    itemId: work.item.id,
    expectedVersion: initial.work.item.version,
    operationId: crypto.randomUUID(),
    action: 'save',
    draft: {
      sections: [
        {
          name: 'root-cause',
          text: 'Exactly one report revision may persist this draft.',
          classification: 'unknown',
          evidenceIds: [],
        },
      ],
      recommendations: [],
    },
  };
  const firstSave = await request.post(`${api}/postmortems/actions`, {
    headers: alice,
    data: saveBody,
  });
  expect(firstSave.ok(), await firstSave.text()).toBe(true);
  const saved = (await firstSave.json()) as ReportDetail;
  const replaySave = await request.post(`${api}/postmortems/actions`, {
    headers: alice,
    data: saveBody,
  });
  expect(replaySave.ok(), await replaySave.text()).toBe(true);
  const replayedSave = (await replaySave.json()) as ReportDetail;
  expect(replayedSave.report.revision).toBe(saved.report.revision);
  expect(replayedSave.work.item.version).toBe(saved.work.item.version);
  const revisions = await request.get(`${api}/postmortems/revisions`, {
    headers: alice,
    params: { ...scope, id: work.item.id },
  });
  expect(revisions.ok(), await revisions.text()).toBe(true);
  expect(await revisions.json()).toHaveLength(1);

  const approved = await approveReport(request, alice, saved);
  const publicationSections = approved.report.draft.sections
    .filter((section) => section.text.trim())
    .map((section) => ({ ...section, evidenceIds: [] }));
  const publishBody = {
    ...scope,
    itemId: work.item.id,
    expectedVersion: approved.work.item.version,
    operationId: crypto.randomUUID(),
    action: 'publish',
    publication: {
      sections: publicationSections,
      safeCitationLabels: [],
      proposalSummaries: [],
    },
    approvedDigest: approved.report.digest,
    previewAcknowledged: true,
  };
  const firstPublish = await request.post(`${api}/postmortems/actions`, {
    headers: alice,
    data: publishBody,
  });
  expect(firstPublish.ok(), await firstPublish.text()).toBe(true);
  const published = (await firstPublish.json()) as ReportDetail;
  expect(published.publications).toHaveLength(1);
  const replayPublish = await request.post(`${api}/postmortems/actions`, {
    headers: alice,
    data: publishBody,
  });
  expect(replayPublish.ok(), await replayPublish.text()).toBe(true);
  const replayedPublish = (await replayPublish.json()) as ReportDetail;
  expect(replayedPublish.publications).toHaveLength(1);
  expect(replayedPublish.work.item.version).toBe(published.work.item.version);

  const publicationId = published.publications[0].id;
  const linkBody = {
    ...scope,
    itemId: work.item.id,
    expectedVersion: published.work.item.version,
    operationId: crypto.randomUUID(),
    action: 'create-link',
    publicationId,
  };
  const firstLink = await request.post(`${api}/postmortems/actions`, {
    headers: alice,
    data: linkBody,
  });
  expect(firstLink.ok(), await firstLink.text()).toBe(true);
  const linked = (await firstLink.json()) as ReportDetail;
  expect(linked.links).toHaveLength(1);
  expect(linked.token).toBeTruthy();
  const replayLink = await request.post(`${api}/postmortems/actions`, {
    headers: alice,
    data: linkBody,
  });
  expect(replayLink.ok(), await replayLink.text()).toBe(true);
  const replayedLink = (await replayLink.json()) as ReportDetail;
  expect(replayedLink.links).toHaveLength(1);
  expect(replayedLink.links[0].id).toBe(linked.links[0].id);

  const recipient = `replay-${crypto.randomUUID().slice(0, 8)}@example.test`;
  const emailBody = {
    ...scope,
    itemId: work.item.id,
    expectedVersion: linked.work.item.version,
    operationId: crypto.randomUUID(),
    action: 'send-email',
    publicationId,
    token: linked.token,
    recipients: [recipient],
  };
  const firstEmail = await request.post(`${api}/postmortems/actions`, {
    headers: alice,
    data: emailBody,
  });
  expect(firstEmail.ok(), await firstEmail.text()).toBe(true);
  expect(((await firstEmail.json()) as ReportDetail).sendStatus).toBe('sent');
  expect(await mailFor(request, alice, recipient)).toHaveLength(1);
  const replayEmail = await request.post(`${api}/postmortems/actions`, {
    headers: alice,
    data: emailBody,
  });
  expect(replayEmail.ok(), await replayEmail.text()).toBe(true);
  expect(((await replayEmail.json()) as ReportDetail).sendStatus).toBe('sent');
  expect(await mailFor(request, alice, recipient)).toHaveLength(1);
});

test('a host mailbox fault is reported truthfully and clears after reset', async ({
  page,
  request,
}) => {
  const alice = await apiHeaders(request, 'alice');
  const work = await createDraft(
    request,
    alice,
    `Mailbox fault postmortem ${crypto.randomUUID().slice(0, 8)}`,
  );
  const initial = await readReport(request, alice, work.item.id);
  const saved = await saveDraft(request, alice, initial, [
    {
      name: 'resolution',
      text: 'Controlled recipient delivery is exercised against the host adapter.',
      classification: 'unknown',
      evidenceIds: [],
    },
  ]);
  const approved = await approveReport(request, alice, saved);
  await publishReport(request, alice, approved);

  await signIn(page, 'alice');
  await page.goto(`${workBase}/${work.item.id}`);
  const report = reportOf(page);
  const select = report.locator('ion-select[label="Published snapshot"]');
  await select.click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog).toBeVisible();
  await dialog.getByRole('radio').last().click();
  await dialog.getByRole('button', { name: 'OK', exact: true }).click();
  await expect(dialog).toBeHidden();
  await report
    .getByRole('button', { name: 'Create expiring link', exact: true })
    .click();
  const shared = report.locator('a[target="_blank"]');
  await expect(shared).toBeVisible();
  const href = await shared.getAttribute('href');
  if (!href) throw new Error('Server did not issue a controlled link');
  expect(href).toContain('/postmortems/shared#token=');

  const recipient = `fault-${crypto.randomUUID().slice(0, 8)}@example.test`;
  await report
    .locator('ion-input[label="Email recipients"] input')
    .fill(recipient);
  await report
    .getByRole('checkbox', {
      name: 'I confirm these recipients may receive the approved report',
    })
    .click();
  const context = page.context();
  await context.setExtraHTTPHeaders({
    'X-Postmortem-Test-Email-Failure': '1',
  });
  const failed = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/v0/datatug/postmortems/actions' &&
      response.request().postDataJSON()?.action === 'send-email',
  );
  await report
    .getByRole('button', { name: 'Send approved report', exact: true })
    .click();
  const failedResponse = await failed;
  expect(failedResponse.ok()).toBe(true);
  const failedStatus = (await failedResponse.json()) as ReportDetail;
  expect(failedStatus.sendStatus).toBe('unknown');
  const deliveryStatus = report
    .getByRole('status')
    .filter({ hasText: 'Email delivery is unconfirmed.' });
  await expect(deliveryStatus).toContainText('Email delivery is unconfirmed.');
  await expect(deliveryStatus).toContainText(
    'Another send may deliver a duplicate.',
  );
  await expect(
    report.getByRole('button', { name: 'Send approved report', exact: true }),
  ).toBeDisabled();
  await expect(
    report.getByRole('checkbox', {
      name: 'I confirm these recipients may receive the approved report',
    }),
  ).not.toBeChecked();
  expect(await mailFor(request, alice, recipient)).toHaveLength(0);

  await context.setExtraHTTPHeaders({});
  await report
    .getByRole('checkbox', {
      name: 'I confirm these recipients may receive the approved report',
    })
    .click();
  const delivered = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/v0/datatug/postmortems/actions' &&
      response.request().postDataJSON()?.action === 'send-email',
  );
  await report
    .getByRole('button', { name: 'Send approved report', exact: true })
    .click();
  const deliveredResponse = await delivered;
  expect(deliveredResponse.ok()).toBe(true);
  expect(((await deliveredResponse.json()) as ReportDetail).sendStatus).toBe(
    'sent',
  );
  await expect(
    report.getByRole('status').filter({ hasText: 'Email sent.' }),
  ).toHaveText('Email sent.');
  const deliveredMail = await mailFor(request, alice, recipient);
  expect(deliveredMail).toHaveLength(1);
  expect(deliveredMail[0].Body).toContain(new URL(href).hash);
  expect(deliveredMail[0].Subject).toContain('Approved');
});

test('assigning Bob puts the Postmortem in Bob My Work', async ({
  page,
  request,
}) => {
  const alice = await apiHeaders(request, 'alice');
  const catalogResponse = await request.get(`${api}/work/items`, {
    headers: alice,
    params: scope,
  });
  expect(catalogResponse.ok(), await catalogResponse.text()).toBe(true);
  const catalog = (await catalogResponse.json()) as WorkPage;
  const bobMember = catalog.members.find(
    (member) => member.id === 'bob' || member.title === 'bob',
  );
  if (!bobMember) throw new Error('Missing synthetic project member bob');
  const title = `Bob assigned postmortem ${crypto.randomUUID().slice(0, 8)}`;
  const work = await createDraft(request, alice, title, bobMember.id);
  const detail = await readReport(request, alice, work.item.id);
  expect(detail.work.item.assigneeIds).toContain(bobMember.id);
  expect(detail.work.item.primaryAssigneeId).toBe(bobMember.id);
  expect(detail.work.item.ownerId).not.toBe(bobMember.id);

  await signIn(page, 'bob');
  await page.goto('/my/work');
  const myWork = activeWork(page);
  await myWork.locator('ion-segment-button[value="postmortem"]').click();
  await myWork.locator('ion-searchbar input').fill(title);
  const row = myWork
    .getByRole('list', { name: 'Work items', exact: true })
    .locator('ion-item')
    .filter({ hasText: title });
  await expect(row).toBeVisible();
  await row.click();
  await expect(page).toHaveURL(new RegExp(`/work/${work.item.id}$`));
  await expect(activeWork(page)).toHaveCount(1);
  await expect(
    activeWork(page).getByText('Postmortem report', { exact: true }),
  ).toBeVisible();
});

test('two Alice contexts racing one recommendation approval produce one audit record and stale feedback', async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  const alice = await apiHeaders(request, 'alice');
  const work = await createDraft(
    request,
    alice,
    `Approval race postmortem ${crypto.randomUUID().slice(0, 8)}`,
  );
  const initial = await readReport(request, alice, work.item.id);
  await saveDraft(request, alice, initial, [
    {
      name: 'preventive-actions',
      text: 'Review the proposal before either editor approves it.',
      classification: 'hypothesis',
      evidenceIds: [],
    },
  ]);
  await signIn(page, 'alice');
  await page.goto(`${workBase}/${work.item.id}`);
  const firstReport = reportOf(page);
  await firstReport
    .getByRole('button', { name: 'Generate AI draft', exact: true })
    .click();
  await expect(
    firstReport.getByText('AI draft preview', { exact: true }),
  ).toBeVisible();
  await firstReport
    .getByRole('button', { name: 'Apply reviewed AI draft', exact: true })
    .click();
  await expect(
    firstReport.getByText('AI draft preview', { exact: true }),
  ).toHaveCount(0);
  const withProposal = await readReport(request, alice, work.item.id);
  const proposal =
    withProposal.report.draft.recommendations.find(
      (recommendation) => recommendation.kind === 'check',
    ) ?? withProposal.report.draft.recommendations[0];
  if (!proposal)
    throw new Error('The reviewed AI draft did not persist a recommendation');
  expect(proposal.state).toBe('proposed');

  const secondContext: BrowserContext = await browser.newContext({ baseURL });
  try {
    const second = await secondContext.newPage();
    await signIn(second, 'alice');
    await second.goto(`${workBase}/${work.item.id}`);
    const secondReport = reportOf(second);
    const firstProposal = firstReport.locator(
      `[data-proposal-id="${proposal.id}"]`,
    );
    const secondProposal = secondReport.locator(
      `[data-proposal-id="${proposal.id}"]`,
    );
    await expect(firstProposal).toContainText('proposed');
    await expect(secondProposal).toContainText('proposed');

    const firstResponse = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
          '/v0/datatug/postmortems/actions' &&
        response.request().postDataJSON()?.action === 'proposal-decision',
    );
    const secondResponse = second.waitForResponse(
      (response) =>
        new URL(response.url()).pathname ===
          '/v0/datatug/postmortems/actions' &&
        response.request().postDataJSON()?.action === 'proposal-decision',
    );
    await Promise.all([
      firstProposal
        .getByRole('button', { name: 'Approve proposal', exact: true })
        .click(),
      secondProposal
        .getByRole('button', { name: 'Approve proposal', exact: true })
        .click(),
    ]);
    const firstResult = await firstResponse;
    const secondResult = await secondResponse;
    const statuses = [firstResult.status(), secondResult.status()].sort(
      (left, right) => left - right,
    );
    expect(statuses).toEqual([200, 409]);

    const raced = await readReport(request, alice, work.item.id);
    expect(raced.work.item.version).toBe(withProposal.work.item.version + 1);
    const audited = raced.report.draft.recommendations.find(
      (recommendation) => recommendation.id === proposal.id,
    );
    expect(audited?.state).toBe('approved');
    expect(audited?.decisions).toHaveLength(1);
    expect(audited?.decisions?.[0]).toMatchObject({
      state: 'approved',
      actorId: 'alice',
    });

    const stale = firstResult.status() === 409 ? firstReport : secondReport;
    await expect(stale.getByRole('alert')).toContainText(
      'This work changed elsewhere',
    );
    await stale
      .getByRole('button', { name: 'Reload latest report', exact: true })
      .click();
    await expect(stale.getByRole('alert')).toHaveCount(0);
    await expect(
      stale.locator(`[data-proposal-id="${proposal.id}"]`),
    ).toContainText('approved');
  } finally {
    await secondContext.close();
  }
});

test('a native Query promotion replay preserves one catalog artifact and provenance', async ({
  page,
  request,
}) => {
  const alice = await apiHeaders(request, 'alice');
  const work = await createDraft(
    request,
    alice,
    `Native replay ${crypto.randomUUID().slice(0, 8)}`,
  );
  const initial = await readReport(request, alice, work.item.id);
  await saveDraft(request, alice, initial, [
    {
      name: 'root-cause',
      text: 'Unknown pending investigation.',
      classification: 'unknown',
      evidenceIds: [],
    },
  ]);
  await signIn(page, 'alice');
  await page.goto(`${workBase}/${work.item.id}`);
  const report = reportOf(page);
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
  const proposed = await readReport(request, alice, work.item.id);
  const query = proposed.report.draft.recommendations.find(
    (entry) => entry.kind === 'query',
  );
  if (!query) throw new Error('Provider omitted native Query proposal');
  const approval = await postmortemAction(
    request,
    alice,
    proposed,
    'proposal-decision',
    { proposalId: query.id, decision: 'approved' },
  );
  expect(approval.ok(), await approval.text()).toBe(true);
  const approved = (await approval.json()) as ReportDetail;
  const command = {
    ...scope,
    itemId: work.item.id,
    expectedVersion: approved.work.item.version,
    operationId: crypto.randomUUID(),
    action: 'promote',
    proposalId: query.id,
  };
  const first = await request.post(`${api}/postmortems/actions`, {
    headers: alice,
    data: command,
  });
  expect(first.ok(), await first.text()).toBe(true);
  const saved = (await first.json()) as ReportDetail;
  const target = saved.report.draft.recommendations.find(
    (entry) => entry.id === query.id,
  );
  expect(target).toMatchObject({
    saveState: 'saved',
    target: { kind: 'query' },
  });
  const catalog = async () => {
    const response = await request.get(`${api}/queries/all_queries`, {
      headers: alice,
      params: { storage: 'firestore', spaceID: 'space', project: 'project' },
    });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const beforeReplay = await catalog();
  type Folder = { items?: { id: string }[]; folders?: Folder[] };
  const ids = (folder: Folder): string[] => [
    ...(folder.items ?? []).map((item) => item.id),
    ...(folder.folders ?? []).flatMap(ids),
  ];
  expect(target?.targetVersion).toBeTruthy();
  expect(
    ids(beforeReplay).filter((id) => id === target?.target?.id),
  ).toHaveLength(1);
  const replay = await request.post(`${api}/postmortems/actions`, {
    headers: alice,
    data: command,
  });
  expect(replay.ok(), await replay.text()).toBe(true);
  const repeated = (await replay.json()) as ReportDetail;
  expect(repeated.work.item.version).toBe(saved.work.item.version);
  expect(
    repeated.report.draft.recommendations.find(
      (entry) => entry.id === query.id,
    ),
  ).toEqual(target);
  expect(repeated.work.links).toEqual(saved.work.links);
  expect(await catalog()).toEqual(beforeReplay);
  await page.reload();
  await expect(
    report
      .locator(`[data-proposal-id="${query.id}"]`)
      .getByRole('link', { name: 'Open saved query' }),
  ).toBeVisible();
});

test('AI provider unavailability preserves the saved manual report', async ({
  page,
  request,
}) => {
  const alice = await apiHeaders(request, 'alice');
  const work = await createDraft(
    request,
    alice,
    `AI unavailable ${crypto.randomUUID().slice(0, 8)}`,
  );
  const initial = await readReport(request, alice, work.item.id);
  const saved = await saveDraft(request, alice, initial, [
    {
      name: 'root-cause',
      text: 'Unknown: manual report is retained while AI is unavailable.',
      classification: 'unknown',
      evidenceIds: [],
    },
  ]);
  await signIn(page, 'alice');
  await page.goto(`${workBase}/${work.item.id}`);
  const report = reportOf(page);
  await page
    .context()
    .setExtraHTTPHeaders({ 'X-Postmortem-Test-AI-Failure': '1' });
  try {
    const failed = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/v0/datatug/postmortems/generate',
    );
    await report
      .getByRole('button', { name: 'Generate AI draft', exact: true })
      .click();
    expect((await failed).status()).toBe(503);
    await expect(report.getByRole('alert')).toBeVisible();
    await expect(
      report.getByText('AI draft preview', { exact: true }),
    ).toHaveCount(0);
    await expect
      .poll(() => reportSectionValues(page))
      .toContain(saved.report.draft.sections[0].text);
    const unchanged = await readReport(request, alice, work.item.id);
    expect(unchanged.work.item.version).toBe(saved.work.item.version);
    expect(unchanged.report).toEqual(saved.report);
    await expect(
      report.getByRole('button', { name: 'Save report', exact: true }),
    ).toBeVisible();
  } finally {
    await page.context().setExtraHTTPHeaders({});
  }
});

/** Injected read clock, not wall-clock passage: both tokens use the same real persisted publication. */
test('controlled links expire under the injected future clock while a longer-lived link remains valid', async ({
  request,
  browser,
}) => {
  const alice = await apiHeaders(request, 'alice');
  const work = await createDraft(
    request,
    alice,
    `Expiry control ${crypto.randomUUID().slice(0, 8)}`,
  );
  const initial = await readReport(request, alice, work.item.id);
  const safeText = `Unknown cause; expiry projection ${crypto.randomUUID().slice(0, 8)}.`;
  const saved = await saveDraft(request, alice, initial, [
    {
      name: 'root-cause',
      text: safeText,
      classification: 'unknown',
      evidenceIds: [],
    },
  ]);
  const published = await publishReport(
    request,
    alice,
    await approveReport(request, alice, saved),
  );
  const publicationId = published.publications[0].id;
  const standardResponse = await postmortemAction(
    request,
    alice,
    published,
    'create-link',
    { publicationId },
  );
  expect(standardResponse.ok(), await standardResponse.text()).toBe(true);
  const standard = (await standardResponse.json()) as ReportDetail;
  if (!standard.token) throw new Error('Missing standard link token');
  const serverTime = Date.parse(
    standard.work.item.updatedAt || standard.work.item.createdAt,
  );
  expect(Number.isFinite(serverTime)).toBe(true);
  const extendedResponse = await postmortemAction(
    request,
    alice,
    standard,
    'create-link',
    {
      publicationId,
      expiresAt: new Date(serverTime + 20 * 86400_000).toISOString(),
    },
  );
  expect(extendedResponse.ok(), await extendedResponse.text()).toBe(true);
  const extended = (await extendedResponse.json()) as ReportDetail;
  if (!extended.token) throw new Error('Missing extended link token');
  const normal = await request.get(`${api}/postmortems/shared`, {
    headers: { Authorization: `Bearer ${standard.token}` },
  });
  expect(normal.status()).toBe(200);
  const projection = await normal.json();
  expect(projection.content.sections).toEqual(published.report.draft.sections);
  expect(JSON.stringify(projection)).toContain(safeText);

  const recipient = await browser.newContext({
    extraHTTPHeaders: { 'X-Postmortem-Test-Future-Clock': '1' },
  });
  try {
    const expired = await recipient.newPage();
    const expiredRead = expired.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        new URL(response.url()).pathname === '/v0/datatug/postmortems/shared',
    );
    await expired.goto(
      `http://127.0.0.1:4201/postmortems/shared#token=${encodeURIComponent(standard.token)}`,
    );
    const rejected = await expiredRead;
    expect(rejected.status()).toBe(404);
    expect(await rejected.text()).not.toContain(safeText);
    await expect(expired.getByRole('alert')).toContainText('unavailable');
    await expect(expired.locator('main')).not.toContainText(safeText);
    await expect(
      expired.getByRole('heading', { name: 'Root Cause', exact: true }),
    ).toHaveCount(0);

    // Fresh anonymous document under the identical injected clock: this is the
    // positive control for routing, source authorization and project availability.
    const valid = await recipient.newPage();
    const validRead = valid.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        new URL(response.url()).pathname === '/v0/datatug/postmortems/shared',
    );
    await valid.goto(
      `http://127.0.0.1:4201/postmortems/shared#token=${encodeURIComponent(extended.token)}`,
    );
    const accepted = await validRead;
    expect(accepted.status()).toBe(200);
    expect(await accepted.json()).toEqual(projection);
    await expect(
      valid.getByRole('heading', { name: 'Shared postmortem', exact: true }),
    ).toBeVisible();
    await expect(valid.locator('main')).toContainText(safeText);
  } finally {
    await recipient.close();
  }
});
