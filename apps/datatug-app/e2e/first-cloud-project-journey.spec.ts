/**
 * The first DataTug Cloud project, end to end (datatug-apps first-cloud-project-journey AC whole-journey-e2e; backend
 * first-cloud-project-endpoints): an owner creates a Cloud project in its own group Space, adds the DemoDB.dev
 * Chinook sample, browses it and follows Related, saves a first TugQL query, puts it on a dashboard, asks chat, sees
 * the CLI pointer and invites a friend, who joins (or is asked to upgrade). One owner page and one friend page, with
 * no reload and no `page.goto` between stages except the friend's opening of the invite link and its sign-in round
 * trip.
 *
 * Real: the datatug-cloud service and its DataTug API (`DATATUG_CLOUD_BIN`), Firebase Auth and Firestore emulators,
 * the browser SQLite runtime and its pinned Chinook file, the app's sign-in. Test doubles: the Managed AI gateway
 * (`/v0/ai/chat`, `/v0/ai/usage`; no AI provider is called) and Sneat's `space/join_info`, which sneat-go serves in
 * production and datatug-cloud does not. DemoDB.dev and GitHub are answered from pinned local fixtures by the guard.
 *
 * Plans are seeded as checkout reconciliation leaves them (see `seedProPlan`). Variants: Free owner + Pro friend
 * (joins, no owner quota), Pro owner + Free friend (joins on the owner's quota), Free owner + Free friend (upgrade
 * prompt, nothing written).
 *
 * Every assertion is hard: the product gaps this suite found are fixed. A new gap is asserted with
 * `expect.soft(actual, 'KNOWN GAP: ...')`, so one run still reports every stage and the test fails until it is fixed;
 * `grep 'KNOWN GAP'` lists the open ones.
 */
import { APIRequestContext, Browser, Page, Request } from '@playwright/test';
import { createHash } from 'node:crypto';
import { expect, test } from './helpers/demodb-guard';
import { SIGN_IN_BUTTON } from './helpers/sign-in-button';
import { installFakeGithub } from './helpers/fake-github';
import { readGithubPins } from './helpers/github-pins';

const authOrigin = 'http://127.0.0.1:9099';
const firestoreOrigin = 'http://127.0.0.1:8180';
const firebaseProject = 'demo-local-sneat-app';
const documents = `${firestoreOrigin}/v1/projects/${firebaseProject}/databases/(default)/documents`;
const shots = process.env['DATATUG_FCP_SHOTS'];

test.skip(
  !process.env['DATATUG_CLOUD_BIN'],
  'DATATUG_CLOUD_BIN (a datatug-cloud binary) is not set',
);

interface SeededUser {
  uid: string;
  email: string;
  password: string;
  personalSpaceID: string;
}

type Plan = 'pro' | 'free';

type Plain =
  string | number | boolean | Date | Plain[] | { [k: string]: Plain };

/** A plain value as a Firestore REST value: a Date is a timestamp, an integer an integerValue. */
function fsValue(value: Plain): Record<string, unknown> {
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (typeof value === 'string') return { stringValue: value };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number')
    return Number.isInteger(value)
      ? { integerValue: String(value) }
      : { doubleValue: value };
  if (Array.isArray(value))
    return { arrayValue: { values: value.map(fsValue) } };
  return {
    mapValue: {
      fields: Object.fromEntries(
        Object.entries(value).map(([k, v]) => [k, fsValue(v)]),
      ),
    },
  };
}

/** Writes a document as the emulator's admin (`Bearer owner` bypasses the rules); the browser never writes. */
async function seedDocument(
  request: APIRequestContext,
  path: string,
  data: { [k: string]: Plain },
) {
  const response = await request.patch(`${documents}/${path}`, {
    headers: { Authorization: 'Bearer owner' },
    data: {
      fields: (fsValue(data) as { mapValue: { fields: unknown } }).mapValue
        .fields,
    },
  });
  expect(response.ok(), `seed ${path}: ${await response.text()}`).toBe(true);
}

/** The Sneat user record and personal Space sign-up leaves; returns the Space. */
async function seedUserRecord(
  request: APIRequestContext,
  uid: string,
  name: string,
  email: string,
) {
  // A Sneat Space ID is at most 30 characters (sneat-go-core coretypes.ValidateSpaceID).
  const personalSpaceID = `p_${uid.slice(0, 26)}`;
  const now = new Date();
  await seedDocument(request, `users/${uid}`, {
    type: 'person',
    status: 'active',
    gender: 'unknown',
    ageGroup: 'unknown',
    title: name,
    email,
    emailIsVerified: true,
    emails: {
      [email]: {
        type: 'personal',
        isPrimary: true,
        createdAt: now,
        createdBy: uid,
      },
    },
    spaces: {
      [personalSpaceID]: {
        title: 'Personal',
        type: 'personal',
        roles: ['owner'],
        userContactID: uid,
      },
    },
    spaceIDs: [personalSpaceID],
    createdAt: now,
    createdBy: uid,
    created: { client: { hostOrApp: 'e2e', remoteAddr: '127.0.0.1' } },
  });
  await seedDocument(request, `spaces/${personalSpaceID}`, {
    title: 'Personal',
    type: 'personal',
    status: 'active',
    userIDs: [uid],
    createdAt: now,
    createdBy: uid,
    updatedAt: now,
    updatedBy: uid,
    v: 1,
  });
  return personalSpaceID;
}

/**
 * Seeds an emulator user with a valid Sneat user record (sneat-core-modules `UserDbo.Validate`) and personal Space,
 * as sign-up would, and its DataTug plan: `pro` writes an active `plan/current` with the Pro quota (5 protected
 * projects, 5 users); `free` writes none.
 */
async function seedUser(
  request: APIRequestContext,
  name: string,
  plan: Plan,
): Promise<SeededUser> {
  const email = `${name}-${crypto.randomUUID().slice(0, 8)}@example.test`;
  const password = `fcp-${crypto.randomUUID()}`;
  const signUp = await request.post(
    `${authOrigin}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=e2e`,
    { data: { email, password, returnSecureToken: true } },
  );
  expect(signUp.ok()).toBe(true);
  const { localId: uid } = (await signUp.json()) as { localId: string };
  const personalSpaceID = await seedUserRecord(request, uid, name, email);
  if (plan === 'pro') await seedProPlan(request, personalSpaceID);
  return { uid, email, password, personalSpaceID };
}

/** paymentus `ledgerID`: sha256 of each part followed by a zero byte. */
const ledgerID = (...parts: string[]) => {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part).update(Buffer.from([0]));
  return hash.digest('hex');
};

/** datatug/backend `privatePlanID`: sha256 of each part prefixed by its big-endian 64-bit length. */
const privatePlanID = (...parts: string[]) => {
  const hash = createHash('sha256');
  for (const part of parts) {
    const length = Buffer.alloc(8);
    length.writeBigUInt64BE(BigInt(Buffer.byteLength(part)));
    hash.update(length).update(part);
  }
  return `v1-${hash.digest('hex')}`;
};

/**
 * A current Pro plan, as checkout reconciliation leaves it: the paymentus account owner (LIVE, family `datatug`),
 * the private plan application with the Pro grants it applied (5 protected projects, 5 users) and the public
 * `plan/current`. The join gate (datatug/backend `readCurrentPaidProjectAccess`) proves Pro from all three.
 */
async function seedProPlan(request: APIRequestContext, account: string) {
  const subscription = `sub_e2e_${account}`;
  await seedDocument(
    request,
    `ext/checkout/accountOwners/${ledgerID('live', 'datatug', account)}`,
    {
      v: 1,
      mode: 'live',
      accountId: account,
      subscriptionId: subscription,
      generation: 1,
      revision: 1,
      launchGrant: false,
      ingestEpoch: 0,
      reconciledEpoch: 0,
      unresolved: false,
      pendingIngressCount: 0,
    },
  );
  await seedDocument(
    request,
    `ext/datatug/planApplications/${privatePlanID('live', 'datatug', account)}`,
    {
      v: 1,
      mode: 'live',
      family: 'datatug',
      accountId: account,
      ownerSubscriptionId: subscription,
      ownerGeneration: 1,
      subscriptionRevision: 1,
      effectDigest: 'e2e',
      basisVersion: 0,
      basisPeriods: [],
      limitsVersion: 'e2e-fcp-v1',
      lastProSubscriptionId: subscription,
      lastProOwnerGeneration: 1,
      lastProQuoteKey: 'e2e',
      lastProPlanId: 'datatug-pro-monthly',
      lastProPaidServiceProofId: 'e2e',
      lastProProtectedProjects: 5,
      lastProProtectedProjectUsers: 5,
    },
  );
  await seedDocument(request, `spaces/${account}/ext/datatug/plan/current`, {
    v: 1,
    plan: 'pro',
    status: 'active',
    period: 'monthly',
    founding: false,
    paidUntil: new Date(Date.now() + 30 * 86_400_000),
    limits: {
      contributors: 5,
      projectGuests: 5,
      projectContributors: 5,
      protectedProjects: 5,
      protectedProjectUsers: 5,
      aiQuestions: 500,
      aiModelClasses: ['standard'],
      aiPaysFor: 'owner',
    },
  });
}

async function signIn(page: Page, user: SeededUser) {
  // The plain login page: the checkout page would fetch its config from the hosted TEST checkout service.
  await page.goto('/login');
  const login = page.locator('sneat-login');
  await login.locator('ion-input[name="email"] input').fill(user.email);
  await login
    .locator('ion-input[type="password"] input:not(.cloned-input)')
    .fill(user.password);
  await login.getByRole('button', { name: SIGN_IN_BUTTON }).click();
  await expect(page).not.toHaveURL(/\/login/, { timeout: 20_000 });
}

/** Key-step screenshots, saved only when DATATUG_FCP_SHOTS names a directory: `<variant>-<step>.png`. */
async function shot(page: Page, name: string) {
  if (!shots) return;
  const variant = test
    .info()
    .title.replace(/:.*/, '')
    .replace(/[^A-Za-z]+/g, '-')
    .toLowerCase();
  await page.screenshot({ path: `${shots}/${variant}-${name}.png` });
}

/** No DataTug Cloud failure is worded as the local agent's (journey: the Cloud project has no agent). */
async function expectNoLocalAgentCopy(page: Page) {
  await expect(
    page.getByText(/local DataTug agent/),
    'a DataTug Cloud failure names DataTug Cloud, never the local agent',
  ).toHaveCount(0);
}

const PROJECT = 'My first project';
const appOrigin = () =>
  `http://localhost:${process.env['DATATUG_E2E_FCP_PORT'] || '4390'}`;

/** The visible page's content and header (Ionic keeps hidden pages in the DOM). */
const content = (page: Page) =>
  page.locator('.ion-page:not(.ion-page-hidden) ion-content').last();
const header = (page: Page) =>
  page.locator('.ion-page:not(.ion-page-hidden) ion-header').last();
const sideMenu = (page: Page) => page.getByRole('navigation', { name: 'menu' });

/**
 * The DataTug API calls whose answer a stage asserts, passed through to the real service from Node so the body can be
 * kept: in CI Chromium sporadically has no body to give for a finished response, with no navigation in between.
 */
const readThroughApi =
  /:8090\/v0\/datatug\/projects\/(connection_catalog|create_invite|join_eligibility|join_project)(\?|$)/;
const apiBodies = new WeakMap<Request, Promise<string>>();

/** Requests the mechanism assertions need, recorded per page. */
function recordRequests(page: Page) {
  const log = {
    api: [] as Request[],
    runQuery: [] as string[],
    firestoreWrites: [] as string[],
    youtube: [] as string[],
  };
  page.on('request', (request) => {
    const url = request.url();
    if (url.includes(':8090/v0/')) log.api.push(request);
    if (url.includes('/queries/run_query')) log.runQuery.push(url);
    // The Firestore web SDK writes through the Write channel and commits; the page must never write (all writes
    // go through datatug-cloud endpoints).
    if (
      url.startsWith(firestoreOrigin) &&
      /\/Write\/channel|:commit|:batchWrite/.test(url)
    )
      log.firestoreWrites.push(url);
    if (
      /(^https?:\/\/)([^/]*\.)?(youtube(-nocookie)?\.com|youtu\.be|ytimg\.com)\//.test(
        url,
      )
    )
      log.youtube.push(url);
  });
  // Every refused DataTug API call, in the test output: the first thing to read when a stage fails.
  page.on('response', async (response) => {
    const url = new URL(response.url());
    if (url.port === '8090' && response.status() >= 400)
      console.log(
        `[api] ${response.status()} ${response.request().method()} ${url.pathname} ${(await response.text().catch(() => '')).slice(0, 200)}`,
      );
  });
  void page.route(readThroughApi, async (route) => {
    const fetched = route.fetch();
    apiBodies.set(
      route.request(),
      fetched.then(
        (response) => response.text(),
        () => '',
      ),
    );
    await route.fulfill({ response: await fetched });
  });
  return log;
}
type RequestLog = ReturnType<typeof recordRequests>;

const body = (request: Request) =>
  (request.postDataJSON() ?? {}) as Record<string, unknown>;
/** The last DataTug API request to an endpoint, by its last path segment (e.g. `save_connection`). */
const lastCall = (log: RequestLog, endpoint: string) =>
  log.api
    .filter(
      (r) =>
        new URL(r.url()).pathname.endsWith(`/${endpoint}`) &&
        r.method() !== 'OPTIONS',
    )
    .at(-1);

/** The last call to an endpoint, which must have been made. */
function called(log: RequestLog, endpoint: string): Request {
  const request = lastCall(log, endpoint);
  expect(request, `a ${endpoint} request`).toBeDefined();
  return request as Request;
}

/** The JSON body of a request's response. */
async function responseJSON(request: Request): Promise<unknown> {
  const response = await request.response();
  expect(response, `${request.url()} answered`).not.toBeNull();
  const text = apiBodies.get(request);
  expect(text, `${request.url()} was read through`).toBeDefined();
  return JSON.parse((await text) as string);
}

/** The Managed AI gateway test double: a bounded SELECT for the browser-sqlite runtime. */
async function stubManagedAI(page: Page) {
  const calls: Record<string, unknown>[] = [];
  await page.route('**/v0/ai/usage', (route) =>
    route.fulfill({
      json: {
        product: 'datatug',
        allowance: {
          unit: 'tokens',
          used: 2,
          limit: 100,
          resetsAt: '2030-01-01T00:00:00Z',
        },
      },
    }),
  );
  await page.route('**/v0/ai/chat', async (route) => {
    calls.push(route.request().postDataJSON() as Record<string, unknown>);
    const proposal = JSON.stringify({
      sql: 'SELECT CustomerId, FirstName, LastName FROM Customer ORDER BY CustomerId LIMIT 3',
    });
    await route.fulfill({
      contentType: 'text/event-stream',
      body: `event: text.delta\ndata: ${JSON.stringify({ type: 'text.delta', text: proposal })}\n\nevent: response.completed\ndata: {"type":"response.completed"}\n\n`,
    });
  });
  return calls;
}

async function openOverviewTab(
  page: Page,
  tab: 'Boards' | 'Queries' | 'Databases',
) {
  // Ionic routes pointer events through the segment-button host, not its inner role=tab button.
  await content(page)
    .locator('ion-segment-button')
    .filter({ hasText: new RegExp(`^\\s*${tab}\\s*$`) })
    .click();
  await expect(
    content(page).getByRole('tab', { name: tab, selected: true }),
  ).toBeVisible();
}

interface OwnerProject {
  spaceID: string;
  projectID: string;
  queryID?: string;
}

/** Stage 1: Home -> Create your first DataTug project -> title only -> the new Space project's Overview. */
async function stage1Create(
  page: Page,
  log: RequestLog,
): Promise<OwnerProject> {
  await page.goto('/');
  await page
    .getByRole('button', { name: 'Create your first DataTug project' })
    .click();
  await expect(page).toHaveURL(/\/new-project/);
  await page.locator('ion-input[label="Title"] input').fill(PROJECT);
  await page.getByRole('button', { name: 'Create new project' }).click();
  await expect(page).toHaveURL(
    /\/space\/[^/]+\/store\/firestore\/project\/[^/]+\/overview$/,
    { timeout: 20_000 },
  );
  await expect(
    page.getByText(`Project "${PROJECT}" was successfully created.`),
  ).toBeVisible();
  const [, , spaceID, , , , projectID] = new URL(page.url()).pathname.split(
    '/',
  );
  expect(
    log.api.filter((r) => r.url().includes('create_cloud_project')),
  ).toHaveLength(1);
  expect(body(called(log, 'create_cloud_project'))).toMatchObject({
    title: PROJECT,
    commandID: expect.any(String),
  });
  // Null action: the video panel above an empty Databases tab offering Add database, and no error card.
  const panel = content(page).getByTestId('project-intro-panel');
  await expect(panel).toBeVisible();
  await expect(panel).toContainText('What you can do and where to start');
  const poster = panel.locator('img').first();
  await expect(poster).toHaveAttribute('width', /\d+/);
  await expect(poster).toHaveAttribute('height', /\d+/);
  await expect(
    content(page).getByRole('tab', { name: 'Databases', selected: true }),
  ).toBeVisible();
  await expect(
    content(page).getByRole('button', { name: 'Add database' }),
  ).toBeVisible();
  await expect(content(page).getByRole('alert')).toHaveCount(0);
  await shot(page, '01-created-overview');
  // My projects lists it with nothing else done, and opens it at its /space/.../overview address.
  await sideMenu(page).getByRole('link', { name: 'Go to home' }).click();
  const listed = content(page).getByText(PROJECT, { exact: true });
  await expect(listed).toBeVisible();
  await listed.click();
  await expect(page).toHaveURL(
    new RegExp(
      `/space/${spaceID}/store/firestore/project/${projectID}/overview$`,
    ),
  );
  await expect(content(page).getByTestId('project-intro-panel')).toBeVisible();
  return { spaceID, projectID };
}

/** Stage 2: Databases -> Add database -> Chinook; it appears without a reload and lists its 11 tables. */
async function stage2AddChinook(page: Page, log: RequestLog) {
  const ionicErrors: string[] = [];
  page.on('console', (message) => {
    if (message.text().includes('[Ionic Error]'))
      ionicErrors.push(message.text());
  });
  await content(page).getByRole('button', { name: 'Add database' }).click();
  const sheet = page
    .locator('ion-modal')
    .filter({ has: page.getByTestId('demodb-picks') });
  await expect(sheet.getByTestId('demodb-pick-chinook')).toBeVisible();
  expect(ionicErrors).toEqual([]);
  await expect(sheet.locator('[data-testid^="demodb-pick-"]')).toHaveCount(2);
  await expect(sheet.getByTestId('demodb-pick-northwind')).toBeVisible();
  // Stage 7 too: the Add database sheet links to the CLI pointer.
  await expect(sheet.getByTestId('cli-pointer')).toContainText(
    'datatug serve --project ./p',
  );
  await sheet
    .getByTestId('demodb-pick-chinook')
    .getByRole('button', { name: 'Add' })
    .click();
  await expect(sheet).toHaveCount(0);
  expect(body(called(log, 'save_connection'))).toMatchObject({
    demoDb: 'chinook',
    storage: 'firestore',
  });
  const chinook = content(page).getByRole('link', { name: /^Chinook/ });
  await expect(chinook).toBeVisible();
  const entries = JSON.stringify(
    await responseJSON(called(log, 'connection_catalog')),
  );
  expect(entries, 'connection_catalog carries the pinned fixture').toContain(
    'fixtureSha256',
  );
  expect(entries).toContain('browserFixture');
  await shot(page, '02-databases-chinook');
  await chinook.click();
  const tables = content(page)
    .getByRole('list')
    .filter({ has: page.getByRole('link', { name: 'Album', exact: true }) });
  await expect(tables.getByRole('link')).toHaveCount(11);
  for (const table of ['Album', 'Artist', 'Customer', 'Invoice', 'Track'])
    await expect(
      tables.getByRole('link', { name: table, exact: true }),
    ).toBeVisible();
  await expect(page).not.toHaveURL(/demoContinuation/);
}

/** Stage 3: Customer rows, Related -> Invoice filtered to that customer. */
async function stage3BrowseRelated(page: Page) {
  await content(page)
    .getByRole('link', { name: 'Customer', exact: true })
    .click();
  await expect(
    content(page).getByRole('cell', { name: 'Luís', exact: true }),
  ).toBeVisible();
  await content(page).getByRole('cell', { name: 'Luís', exact: true }).click();
  await shot(page, '03-customer-related');
  await content(page)
    .getByRole('link', { name: 'Related: Invoice →*' })
    .click();
  await expect(page).toHaveURL(/\/table\/Invoice\?field=CustomerId&value=1$/);
  await expect(
    content(page).getByTestId('project-browser-filter'),
  ).toContainText('Showing Invoice rows where CustomerId = 1');
  const rows = content(page).getByRole('table').getByRole('row');
  await expect(rows).toHaveCount(1 + 7); // header + customer 1's seven invoices
  for (const row of await rows.all())
    if (!(await row.getByRole('columnheader').count()))
      await expect(row.getByRole('cell').nth(1)).toHaveText('1');
  await shot(page, '03-invoice-related');
  await header(page).getByTestId('back-to-tables').click();
  await content(page)
    .getByRole('link', { name: 'Customer', exact: true })
    .click();
  await expect(
    content(page).getByRole('cell', { name: 'Luís', exact: true }),
  ).toBeVisible();
}

/** Stage 4: Query this table -> TugQL draft -> Preview SQL -> Run (browser-sqlite) -> Save as Customers. */
async function stage4Query(
  page: Page,
  log: RequestLog,
  project: OwnerProject,
  title = 'Customers',
) {
  await header(page)
    .getByRole('button', { name: 'New query', exact: true })
    .click();
  await expect(page).toHaveURL(/\/query\?/);
  const source = content(page).getByRole('textbox', {
    name: 'TugQL YAML source',
  });
  await expect(source).toContainText('name: "Customer"');
  await expect(source).toContainText('limit: 100');
  await expect(header(page)).toContainText('TugQL · chinook-sqlite');
  await content(page).getByRole('button', { name: 'More query views' }).click();
  await page
    .getByRole('list', { name: 'More query views' })
    .getByRole('button', { name: 'Preview SQL' })
    .click();
  const preview = content(page)
    .getByRole('region')
    .filter({ hasText: 'SQLite SQL compiled in your browser' })
    .last();
  await expect(preview).toContainText('FROM "Customer"');
  await expect(preview).toContainText('LIMIT 100');
  await content(page).getByRole('button', { name: 'Run query' }).click();
  const results = content(page).getByRole('region', { name: 'Query results' });
  await expect(results).toContainText('59 rows', { timeout: 30_000 });
  await shot(page, '04-query-run');
  await content(page).getByRole('textbox', { name: 'Title' }).fill(title);
  await header(page).getByRole('button', { name: 'Save changes' }).click();
  await expect(
    header(page).getByRole('status').filter({ hasText: 'Saved' }),
  ).toBeVisible();
  const save = body(called(log, 'save_query'));
  expect(save).toMatchObject({
    storage: 'firestore',
    spaceID: project.spaceID,
    project: project.projectID,
    query: {
      title,
      type: 'TugQL',
      connectionId: 'chinook-sqlite',
    },
  });
  project.queryID = (save['query'] as { id: string }).id;
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get('id') === project.queryID &&
      !url.searchParams.has('demoDraft') &&
      !url.searchParams.has('draft'),
  );
  expect(log.runQuery, 'no queries/run_query: Run is browser-sqlite').toEqual(
    [],
  );
}

/** Stage 5: Add to dashboard -> New dashboard Sales -> Table; the board opens and renders the widget. */
async function stage5Dashboard(
  page: Page,
  log: RequestLog,
  project: OwnerProject,
) {
  await header(page).getByRole('button', { name: 'Add to dashboard' }).click();
  const sheet = page
    .locator('ion-modal')
    .filter({ has: page.getByTestId('add-to-dashboard-confirm') });
  await sheet
    .getByTestId('add-to-dashboard-title')
    .locator('input')
    .fill('Sales');
  await sheet.getByTestId('add-to-dashboard-table').click();
  // The title survives the input's blur (its bubbling ionChange once replaced the New dashboard choice).
  await expect(
    sheet.getByTestId('add-to-dashboard-title').locator('input'),
  ).toHaveValue('Sales');
  await sheet
    .getByRole('contentinfo')
    .getByRole('button', { name: 'Add to dashboard' })
    .click();
  await expect(page).toHaveURL(/\/board\/board-[^?]+\?environment=dev/);
  const save = body(called(log, 'save_board'));
  expect(save).toMatchObject({
    storage: 'firestore',
    spaceID: project.spaceID,
    environment: 'dev',
    ifNoneMatch: true,
    board: {
      title: 'Sales',
      rows: [
        {
          cards: [
            {
              widget: {
                name: 'SQL',
                data: { sql: { queryId: project.queryID } },
              },
            },
          ],
        },
      ],
    },
  });
  expect(JSON.stringify(save['board'])).not.toMatch(/SELECT|Luís/);
  // Null action: the widget shows the Customers rows.
  await expect(
    content(page).getByText('Luís', { exact: true }).first(),
    'the board admits a Cloud project through environments/state and renders the widget in the browser',
  ).toBeVisible({ timeout: 15_000 });
  await shot(page, '05-board');
  expect(log.runQuery).toEqual([]);
}

/** Overview lists Customers (Queries) and Sales (Boards) with no reload. */
async function assertOverviewLists(page: Page) {
  await sideMenu(page).getByRole('link', { name: 'Overview' }).click();
  await expect(page).toHaveURL(/\/overview/);
  await openOverviewTab(page, 'Queries');
  await expect(
    content(page).getByText('Customers', { exact: true }),
  ).toBeVisible();
  await openOverviewTab(page, 'Boards');
  await expect(
    content(page).getByText('Sales', { exact: true }),
    'Overview lists the saved board without a reload',
  ).toBeVisible();
}

/** Stage 6: Chat on Managed AI, browser-sqlite, three customers, bookmarked. */
async function stage6Chat(
  page: Page,
  log: RequestLog,
  aiCalls: Record<string, unknown>[],
) {
  // The project has a database by now, so the panel starts collapsed.
  await content(page).getByTestId('project-intro-expand').click();
  await content(page)
    .getByRole('link', { name: 'Ask chat about the data' })
    .click();
  await expect(page).toHaveURL(/\/chat$/);
  const footer = page
    .locator('.ion-page:not(.ion-page-hidden) ion-footer')
    .last();
  // The default mode, with no key entered.
  await expect(footer.locator('ion-select.provider-select')).toHaveJSProperty(
    'value',
    '__managed__',
  );
  await footer
    .getByRole('textbox', { name: 'Ask about project data' })
    .fill('Show the first three customers');
  await expect(footer.getByRole('button', { name: 'Send' })).toBeEnabled({
    timeout: 45_000,
  });
  await footer.getByRole('button', { name: 'Send' }).click();
  await expect(
    page.getByRole('tab', { name: 'Rows 3', exact: true }),
  ).toBeVisible({ timeout: 30_000 });
  const grid = page.locator('.turn ag-grid-angular').last();
  await expect(
    grid.locator('.ag-row[row-index="0"] .ag-cell[col-id="FirstName"]'),
  ).toHaveText('Luís');
  await expect(
    grid.locator('.ag-row[row-index="2"] .ag-cell[col-id="CustomerId"]'),
  ).toHaveText('3');
  expect(aiCalls).toHaveLength(1);
  expect(JSON.stringify(aiCalls[0])).toContain(
    'Show the first three customers',
  );
  expect(JSON.stringify(aiCalls[0])).toContain('browser-sqlite');
  await page.getByRole('button', { name: 'Bookmark result' }).click();
  await expect(page.getByRole('tab', { name: /Bookmarks 1/i })).toBeVisible();
  await shot(page, '06-chat');
  expect(log.runQuery, 'no queries/run_query in stages 4-6').toEqual([]);
}

/** Stage 7: the video panel's CLI pointer, with copy buttons and the docs link. */
async function stage7CliPointer(page: Page) {
  await sideMenu(page).getByRole('link', { name: 'Overview' }).click();
  const pointer = content(page)
    .getByTestId('project-intro-panel')
    .getByTestId('cli-pointer');
  await expect(pointer).toContainText(
    'Local Postgres, MS SQL Server, Oracle, MySQL or SQLite? Use the DataTug CLI',
  );
  for (const [i, command] of [
    'brew install --cask datatug/tap/datatug',
    'datatug scan … --dsn-env',
    'datatug serve --project ./p',
  ].entries()) {
    await expect(pointer).toContainText(command);
    await expect(pointer.getByTestId(`cli-pointer-copy-${i}`)).toBeVisible();
  }
  await expect(pointer.getByTestId('cli-pointer-docs')).toHaveAttribute(
    'href',
    /datatug/,
  );
  await expect(pointer.getByTestId('cli-pointer-follow-up')).toHaveCount(0); // no follow-up film configured
  await shot(page, '07-cli-pointer');
}

/** Stage 8 (owner): Share -> Viewer -> Create invite link; the invite is pending with its reason. */
async function stage8Invite(
  page: Page,
  log: RequestLog,
  project: OwnerProject,
  reason: string,
) {
  await sideMenu(page).getByRole('link', { name: 'Overview' }).click();
  await header(page).getByTestId('project-actions').click();
  await page.getByTestId('project-menu-share').click();
  await expect(page).toHaveURL(/\/share$/);
  await expect(
    content(page).getByRole('tab', { name: 'Viewer', selected: true }),
  ).toBeVisible();
  await content(page).getByTestId('project-share-create-link').click();
  const link = content(page).getByTestId('project-share-link');
  await expect(link).toContainText('/join/group?id=');
  const create = called(log, 'create_invite');
  expect(body(create)).toMatchObject({
    spaceID: project.spaceID,
    project: project.projectID,
    role: 'viewer',
    channel: 'link',
  });
  const { joinUrl } = (await responseJSON(create)) as {
    joinUrl: string;
  };
  expect(joinUrl).toMatch(
    new RegExp(`/join/group\\?id=[^&]+&project=${project.projectID}#pin=\\d+$`),
  );
  await expect(
    content(page).getByTestId('project-share-pending'),
  ).toContainText('viewer · pending');
  await expect(
    content(page).getByTestId('project-share-pending-reason'),
  ).toHaveText(reason);
  await expectNoLocalAgentCopy(page);
  await shot(page, '08-share-pending');
  return joinUrl;
}

/** The friend opens the invite link signed out, signs in at Join and returns to the join page. */
async function friendOpensInvite(
  browser: Browser,
  joinUrl: string,
  project: OwnerProject,
  friend: SeededUser,
) {
  const context = await browser.newContext({ baseURL: appOrigin() });
  const page = await context.newPage();
  const log = recordRequests(page);
  // Sneat's join_info (sneat-co/sneat-core-modules, served by sneat-go in production) is not on datatug-cloud.
  await page.route('**/v0/space/join_info', (route) =>
    route.fulfill({
      json: {
        spaceID: project.spaceID,
        space: { type: 'group', title: PROJECT },
        invite: { status: 'active', from: { title: 'owner' } },
      },
    }),
  );
  // The link points at the production app origin (datatug-cloud admits only datatug.app/.io): open its path here.
  const link = new URL(joinUrl);
  await page.goto(link.pathname + link.search + link.hash);
  await expect(page.getByTestId('join-inviter')).toContainText(
    `invited you to the DataTug project in "${PROJECT}"`,
  );
  await page.getByTestId('join-sign-in').click();
  await expect(page).toHaveURL(/\/login\?returnTo=/);
  const login = page.locator('sneat-login');
  await login.locator('ion-input[name="email"] input').fill(friend.email);
  await login
    .locator('ion-input[type="password"] input:not(.cloned-input)')
    .fill(friend.password);
  await login.getByRole('button', { name: SIGN_IN_BUTTON }).click();
  await expect(page).toHaveURL(
    new RegExp(`/join/group\\?id=[^&]+&project=${project.projectID}`),
    { timeout: 20_000 },
  );
  // The pin survived the round trip: join_eligibility (pin-checked) gave the project title.
  await expect(page.getByTestId('join-heading')).toHaveText(
    `Join the DataTug project "${PROJECT}"`,
  );
  return { context, page, log };
}

async function friendJoins(
  friend: Page,
  log: RequestLog,
  project: OwnerProject,
) {
  await friend.getByTestId('join-button').click();
  await expect(friend).toHaveURL(
    new RegExp(
      `/space/${project.spaceID}/store/firestore/project/${project.projectID}/overview$`,
    ),
    { timeout: 20_000 },
  );
  const join = called(log, 'join_project');
  expect((await join.response())?.status()).toBe(200);
  expect(await responseJSON(join)).toMatchObject({
    spaceID: project.spaceID,
    projectID: project.projectID,
    role: 'viewer',
  });
  await shot(friend, '08-friend-overview');
}

/** The friend sees what the owner made: Chinook, Customers, Sales, and Sales renders rows. */
async function friendSeesProject(friend: Page) {
  await openOverviewTab(friend, 'Databases');
  await expect(
    content(friend).getByRole('link', { name: /^Chinook/ }),
  ).toBeVisible();
  await openOverviewTab(friend, 'Queries');
  await expect(
    content(friend).getByText('Customers', { exact: true }),
  ).toBeVisible();
  await openOverviewTab(friend, 'Boards');
  await expect(
    content(friend).getByText('Sales', { exact: true }),
  ).toBeVisible();
  await shot(friend, '08-friend-tabs');
}

async function ownerJourney(page: Page, ownerPlan: Plan) {
  const log = recordRequests(page);
  const aiCalls = await stubManagedAI(page);
  const owner = await seedUser(page.request, 'owner', ownerPlan);
  await signIn(page, owner);
  const project = await stage1Create(page, log);
  await stage2AddChinook(page, log);
  await stage3BrowseRelated(page);
  await stage4Query(page, log, project);
  await stage5Dashboard(page, log, project);
  await assertOverviewLists(page);
  await stage6Chat(page, log, aiCalls);
  await stage7CliPointer(page);
  expect(
    log.youtube,
    'nothing is requested from YouTube before a click',
  ).toEqual([]);
  return { owner, project, log };
}

test('Free owner + Pro friend: the whole journey, and the friend joins with no owner quota', async ({
  page,
  browser,
}) => {
  const { project, log } = await ownerJourney(page, 'free');
  const joinUrl = await stage8Invite(
    page,
    log,
    project,
    "Needs Pro: yours or your friend's",
  );
  const pro = await seedUser(page.request, 'friend', 'pro');
  const friend = await friendOpensInvite(browser, joinUrl, project, pro);
  await friendJoins(friend.page, friend.log, project);
  await friendSeesProject(friend.page);
  // The friend's My projects lists it.
  await sideMenu(friend.page).getByRole('link', { name: 'Go to home' }).click();
  await expect(
    content(friend.page).getByText(PROJECT, { exact: true }),
    "the friend's My projects lists the joined project",
  ).toBeVisible();
  // The owner's Share view lists the friend as a Viewer member.
  await sideMenu(page).getByRole('link', { name: 'Overview' }).click();
  await header(page).getByTestId('project-actions').click();
  await page.getByTestId('project-menu-share').click();
  await expect(
    content(page)
      .getByTestId('project-share-member')
      .filter({ hasText: /viewer/i }),
  ).toBeVisible();
  await expect(content(page).getByTestId('project-share-pending')).toHaveCount(
    0,
  );
  // A fresh load still shows the saved query, and Run executes it in the browser again.
  await sideMenu(page).getByRole('link', { name: 'Overview' }).click();
  await page.reload();
  await openOverviewTab(page, 'Queries');
  await content(page).getByText('Customers', { exact: true }).click();
  await content(page).getByRole('button', { name: 'Run query' }).click();
  await expect(
    content(page).getByRole('region', { name: 'Query results' }),
  ).toContainText('59 rows', { timeout: 30_000 });
  expect(log.runQuery).toEqual([]);
  // Archive works for the owner; Delete is not offered for Space projects.
  await sideMenu(page).getByRole('link', { name: 'Overview' }).click();
  await header(page).getByTestId('project-actions').click();
  await page.getByTestId('project-menu-settings').click();
  await expect(page).toHaveURL(/\/settings$/);
  await content(page).getByTestId('project-actions').click();
  const actions = page.locator('ion-action-sheet');
  await expect(
    actions.getByRole('button', { name: 'Archive project' }),
  ).toBeVisible();
  await expect(
    actions.getByRole('button', { name: 'Delete project' }),
  ).toHaveCount(0);
  await actions.getByRole('button', { name: 'Archive project' }).click();
  await expect(
    content(page).getByTestId('project-archived-badge'),
  ).toBeVisible();
  expect(lastCall(log, 'archive_project')).toBeDefined();
  await expectNoLocalAgentCopy(page);
  await shot(page, '09-archived');
  expect(log.firestoreWrites, 'the owner page never writes Firestore').toEqual(
    [],
  );
  expect(
    friend.log.firestoreWrites,
    'the friend page never writes Firestore',
  ).toEqual([]);
  await friend.context.close();
});

test('Free owner + Free friend: stages 1-7 pass and the join ends at the upgrade prompt, nothing written', async ({
  page,
  browser,
}) => {
  const { project, log } = await ownerJourney(page, 'free');
  const joinUrl = await stage8Invite(
    page,
    log,
    project,
    "Needs Pro: yours or your friend's",
  );
  const free = await seedUser(page.request, 'friend', 'free');
  const friend = await friendOpensInvite(browser, joinUrl, project, free);
  await expect(friend.page.getByTestId('join-upgrade')).toContainText(
    'Joining needs a Pro plan',
  );
  await expect(friend.page.getByTestId('join-button')).toHaveCount(0);
  const eligibility = called(friend.log, 'join_eligibility');
  expect(JSON.stringify(await responseJSON(eligibility))).toContain(
    'plan_required',
  );
  expect(lastCall(friend.log, 'join_project')).toBeUndefined();
  await shot(friend.page, '08c-upgrade-prompt');
  // Nothing was written: the owner's Share view still shows the invite pending, and nobody else has access.
  await sideMenu(page).getByRole('link', { name: 'Overview' }).click();
  await expect(
    page.locator('.ion-page:not(.ion-page-hidden) .project-access-badge'),
  ).toHaveText('private');
  await header(page).getByTestId('project-actions').click();
  await page.getByTestId('project-menu-share').click();
  await expect(
    content(page).getByTestId('project-share-pending'),
  ).toContainText('viewer · pending');
  await expect(content(page).getByTestId('project-share-member')).toHaveCount(
    1,
  );
  expect(friend.log.firestoreWrites).toEqual([]);
  await friend.context.close();
});

test('Pro owner + Free friend: the friend joins on the owner quota', async ({
  page,
  browser,
}) => {
  const log = recordRequests(page);
  const owner = await seedUser(page.request, 'owner', 'pro');
  await signIn(page, owner);
  const project = await stage1Create(page, log);
  await stage2AddChinook(page, log);
  const joinUrl = await stage8Invite(page, log, project, 'Not accepted yet');
  const free = await seedUser(page.request, 'friend', 'free');
  const friend = await friendOpensInvite(browser, joinUrl, project, free);
  await friendJoins(friend.page, friend.log, project);
  await openOverviewTab(friend.page, 'Databases');
  await expect(
    content(friend.page).getByRole('link', { name: /^Chinook/ }),
  ).toBeVisible();
  await sideMenu(page).getByRole('link', { name: 'Overview' }).click();
  await header(page).getByTestId('project-actions').click();
  await page.getByTestId('project-menu-share').click();
  await expect(
    content(page)
      .getByTestId('project-share-member')
      .filter({ hasText: /viewer/i }),
  ).toBeVisible();
  expect(friend.log.firestoreWrites).toEqual([]);
  await friend.context.close();
});

async function signInLinkFromOutbox(page: Page, email: string) {
  let link: string | undefined;
  await expect
    .poll(async () => {
      const response = await page.request.get(
        `${authOrigin}/emulator/v1/projects/${firebaseProject}/oobCodes`,
        { maxRetries: 1, timeout: 10_000 },
      );
      const { oobCodes } = (await response.json()) as {
        oobCodes: { email: string; requestType: string; oobLink: string }[];
      };
      link = oobCodes.find(
        (code) =>
          code.email === email &&
          (code.requestType === 'EMAIL_SIGNIN' ||
            code.requestType === 'EMAIL_SIGN_IN'),
      )?.oobLink;
      return link;
    }, { timeout: 20_000 })
    .toBeTruthy();
  return link as string;
}

/** The friend joined: no pin is left in any tab's storage, and none ever went into a request's path or query. */
async function expectPinKeptPrivate(
  tab: Page,
  pin: string,
  requested: readonly string[],
) {
  const stored = await tab.evaluate(() => [
    ...Object.keys(localStorage).filter((k) => k.startsWith('datatug.join.')),
    ...Object.keys(sessionStorage).filter((k) => k.startsWith('datatug.join.')),
  ]);
  expect(stored, 'cleared after a successful join').toEqual([]);
  const leaked = requested.filter((address) => {
    const url = new URL(address);
    return (
      url.pathname.split('/').includes(pin) ||
      [...url.searchParams.entries()].some(
        ([key, value]) => key === 'pin' || value === pin,
      ) ||
      decodeURIComponent(url.search).includes(`pin=${pin}`)
    );
  });
  expect(leaked, 'the pin never reaches a URL path or query').toEqual([]);
}

/** Every sign-in method below needs only an invite; the owner stops after creating the project. */
async function ownerInvite(page: Page) {
  const log = recordRequests(page);
  const owner = await seedUser(page.request, 'owner', 'pro');
  await signIn(page, owner);
  const project = await stage1Create(page, log);
  const joinUrl = await stage8Invite(page, log, project, 'Not accepted yet');
  return { project, joinUrl };
}

/** Opens the invite signed out and clicks through to the login page, in a fresh browser profile. */
async function friendAtLogin(
  browser: Browser,
  joinUrl: string,
  project: OwnerProject,
) {
  const context = await browser.newContext({ baseURL: appOrigin() });
  await context.route('**/v0/space/join_info', (route) =>
    route.fulfill({
      json: {
        spaceID: project.spaceID,
        space: { type: 'group', title: PROJECT },
        invite: { status: 'active', from: { title: 'owner' } },
      },
    }),
  );
  // Sneat's users/init_user_record (sneat-go in production) is not on datatug-cloud: a new account's record is
  // written here as it would be, for the uid in the caller's own ID token.
  await context.route('**/v0/users/init_user_record', async (route) => {
    const token = (await route.request().headerValue('authorization')) ?? '';
    const claims = JSON.parse(
      Buffer.from(token.split('.')[1], 'base64url').toString(),
    ) as { user_id: string; email: string };
    await seedUserRecord(
      context.request,
      claims.user_id,
      'friend',
      claims.email,
    );
    await route.fulfill({ json: {} });
  });
  const requested: string[] = [];
  context.on('request', (request) => requested.push(request.url()));
  const page = await context.newPage();
  const link = new URL(joinUrl);
  await page.goto(link.pathname + link.search + link.hash);
  await page.getByTestId('join-sign-in').click();
  await expect(page).toHaveURL(/\/login\?returnTo=/);
  const pin = new URLSearchParams(link.hash.slice(1)).get('pin') as string;
  return { context, page, requested, pin };
}

test('Invite sign-in: password sign-in comes back with the pin and joins', async ({
  page,
  browser,
}) => {
  const { project, joinUrl } = await ownerInvite(page);
  const friend = await seedUser(page.request, 'friend', 'pro');
  const {
    context,
    page: tab,
    requested,
    pin,
  } = await friendAtLogin(browser, joinUrl, project);
  const log = recordRequests(tab);
  const login = tab.locator('sneat-login');
  await login.locator('ion-input[name="email"] input').fill(friend.email);
  await login
    .locator('ion-input[type="password"] input:not(.cloned-input)')
    .fill(friend.password);
  await login.getByRole('button', { name: SIGN_IN_BUTTON }).click();
  await expect(tab.getByTestId('join-heading')).toHaveText(
    `Join the DataTug project "${PROJECT}"`,
    { timeout: 20_000 },
  );
  await friendJoins(tab, log, project);
  await expectPinKeptPrivate(tab, pin, requested);
  await context.close();
});

test('Invite sign-in: the email link opened in a new tab comes back with the pin and joins', async ({
  page,
  browser,
}) => {
  const { project, joinUrl } = await ownerInvite(page);
  const friend = await seedUser(page.request, 'friend', 'pro');
  const {
    context,
    page: tab,
    requested,
    pin,
  } = await friendAtLogin(browser, joinUrl, project);
  const login = tab.locator('sneat-login');
  await login.locator('ion-input[name="email"] input').fill(friend.email);
  await login.getByRole('button', { name: 'Get sign-in link' }).click();
  // The link as the mail would carry it, from the Auth emulator's outbox.
  const oobLink = await signInLinkFromOutbox(page, friend.email);
  expect(decodeURIComponent(oobLink)).not.toContain('pin=');
  // Same browser profile, new tab: localStorage is shared, sessionStorage is not.
  const newTab = await context.newPage();
  const log = recordRequests(newTab);
  await newTab.goto(oobLink);
  await expect(newTab).toHaveURL(/\/join\/group\?id=/, { timeout: 20_000 });
  await expect(newTab.getByTestId('join-invalid')).toHaveCount(0);
  await expect(newTab.getByTestId('join-heading')).toHaveText(
    `Join the DataTug project "${PROJECT}"`,
    { timeout: 20_000 },
  );
  await friendJoins(newTab, log, project);
  await expectPinKeptPrivate(newTab, pin, requested);
  await expectPinKeptPrivate(tab, pin, requested);
  await context.close();
});

test('Invite sign-in: signing up with a new email comes back with the pin and joins', async ({
  page,
  browser,
}) => {
  const { project, joinUrl } = await ownerInvite(page);
  const {
    context,
    page: tab,
    requested,
    pin,
  } = await friendAtLogin(browser, joinUrl, project);
  const log = recordRequests(tab);
  const login = tab.locator('sneat-login');
  await login.locator('ion-segment-button[value="up"]').click();
  const email = `friend-${crypto.randomUUID().slice(0, 8)}@example.test`;
  await login.locator('ion-input[name="email"] input').fill(email);
  await login.locator('ion-input[name="first_name"] input').fill('Fresh');
  await login.locator('ion-input[name="last_name"] input').fill('Friend');
  await login.getByRole('button', { name: /^Sign up/ }).click();
  await expect(tab).toHaveURL(/\/join\/group\?id=/, { timeout: 20_000 });
  await expect(tab.getByTestId('join-inviter')).toBeVisible();
  // A new account is on Free, and the owner's Pro quota admits it.
  await friendJoins(tab, log, project);
  await expectPinKeptPrivate(tab, pin, requested);
  await context.close();
});

test('Invite sign-in: an expired invite record is swept at app start, away from the join page', async ({
  page,
}) => {
  await page.goto('/');
  const day = 24 * 60 * 60 * 1000;
  await page.evaluate((age) => {
    const record = (savedAt: number) =>
      JSON.stringify({ project: 'p1', pin: '1234', savedAt });
    localStorage.setItem('datatug.join.old', record(Date.now() - age));
    localStorage.setItem('datatug.join.live', record(Date.now()));
  }, day + 1000);
  await page.goto('/');
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('datatug.join.old')))
    .toBeNull();
  expect(
    await page.evaluate(() => localStorage.getItem('datatug.join.live')),
  ).not.toBeNull();
});

test('Demo to Cloud: pinned provenance survives reload, referenced query execution and project archive/restore', async ({
  page,
}) => {
  const pin = readGithubPins().find((entry) => entry.id === 'demo-cloud-copy');
  if (!pin) throw new Error('The canonical Cloud-copy source pin is missing.');
  // Only browser GitHub reads are checkout-backed. Every DataTug request below
  // goes to the real Cloud service and emulators; its source reader is real too.
  await installFakeGithub(page, [
    {
      fullName: pin.repo,
      dir: pin.dir,
      sha: pin.sha,
      refs: ['HEAD', 'main'],
      repositoryID: 330379815,
    },
  ]);
  const log = recordRequests(page);
  const owner = await seedUser(page.request, 'demo-copy', 'pro');
  await signIn(page, owner);
  await page.goto(
    '/project/github.com/datatug/datatug-demo-project/demo-project-1/-/overview',
  );
  // The overview's Fork menu holds both ways to make the demo your own.
  await header(page).getByTestId('project-fork-menu').click();
  await page.getByTestId('project-fork-cloud').click();
  await expect(page).toHaveURL(/\/new-project\?/);
  const title = 'My copied demo';
  await page.locator('ion-input[label="Title"] input').fill(title);
  await page.getByTestId('new-project-submit').click();
  await expect(page).toHaveURL(
    /\/space\/[^/]+\/store\/firestore\/project\/[^/]+\/overview$/,
    { timeout: 60_000 },
  );
  const [, , spaceID, , , , projectID] = new URL(page.url()).pathname.split(
    '/',
  );
  const project: OwnerProject = { spaceID, projectID };
  const home = `/space/${spaceID}/store/firestore/project/${projectID}`;
  const create = called(log, 'create_cloud_project');
  expect(body(create)).toMatchObject({
    title,
    source: {
      repositoryID: 330379815,
      owner: 'datatug',
      name: 'datatug-demo-project',
      folder: 'demo-project-1',
      commit: pin.sha,
      tree: 'd6817c06088cd7bf358585aabd5619f780084a99',
    },
  });
  expect(body(create)['source']).not.toHaveProperty('version');
  const authorization = (await create.allHeaders())['authorization'];
  if (!authorization)
    throw new Error(
      'The real Cloud create request has no authenticated actor.',
    );
  const headers = { Authorization: authorization, Origin: appOrigin() };
  const scope = new URLSearchParams({
    storage: 'firestore',
    spaceID,
    project: projectID,
  });
  const api = 'http://127.0.0.1:8090/v0/datatug';
  const expectedSource = {
    repositoryID: 330379815,
    owner: 'datatug',
    name: 'datatug-demo-project',
    folder: 'demo-project-1',
    branch: 'main',
    commit: pin.sha,
    tree: 'd6817c06088cd7bf358585aabd5619f780084a99',
    version: '0.1.0',
    versionStatus: 'declared',
  };
  await page.reload();
  const provenance = content(page).getByTestId('project-clone-source');
  await expect(provenance).toContainText(pin.sha);
  await expect(provenance).toContainText('Version: 0.1.0');
  const summary = await page.request.get(
    `${api}/projects/project_summary?${scope}`,
    { headers },
  );
  expect(summary.ok(), await summary.text()).toBe(true);
  expect((await summary.json())['cloneSource']).toEqual(expectedSource);

  // Use the copied connection, rather than inserting a replacement catalog.
  await openOverviewTab(page, 'Databases');
  await content(page).getByTestId('database-chinook-sqlite').click();
  await stage3BrowseRelated(page);
  const queryTitle = 'Copy reference query';
  await stage4Query(page, log, project, queryTitle);
  const queryUrl = page.url();
  const rows = (
    await content(page)
      .getByRole('region', { name: 'Query results' })
      .innerText()
  ).match(/\b\d+ rows\b/)?.[0];
  if (!rows)
    throw new Error(
      'The initial real SQLite execution did not report its row count.',
    );
  if (!project.queryID)
    throw new Error('The owning query save did not return its identity.');
  await stage5Dashboard(page, log, project);
  const boardUrl = page.url();
  const queryReadUrl = `${api}/queries/query_revision?${scope}&id=${encodeURIComponent(project.queryID)}`;
  const originalRead = await page.request.get(queryReadUrl, { headers });
  expect(originalRead.ok(), await originalRead.text()).toBe(true);
  const originalDefinition = (await originalRead.json())['query'];
  expect(originalDefinition).toMatchObject({
    id: project.queryID,
    title: queryTitle,
  });
  const manageQuery = async (action: 'Archive' | 'Restore') => {
    await page.goto(`${home}/${action === 'Archive' ? 'items' : 'archived'}`);
    const catalog = page.locator('sneat-datatug-archived-items-page');
    await catalog
      .getByRole('button', { name: `Manage query: ${queryTitle}`, exact: true })
      .click();
    const modal = page.locator('ion-modal:visible');
    await modal.getByRole('button', { name: action, exact: true }).click();
    await modal
      .getByRole('button', {
        name: `Confirm ${action.toLowerCase()}`,
        exact: true,
      })
      .click();
    await expect(modal).toHaveCount(0);
  };
  await manageQuery('Archive');
  await page.goto(`${home}/queries`);
  await page.reload();
  await expect(
    content(page).getByText(queryTitle, { exact: true }),
  ).toHaveCount(0);
  const archivedRead = await page.request.get(queryReadUrl, { headers });
  expect(archivedRead.ok(), await archivedRead.text()).toBe(true);
  expect((await archivedRead.json())['query']).toEqual(originalDefinition);
  await page.goto(queryUrl);
  await content(page)
    .getByRole('button', { name: 'Run query', exact: true })
    .click();
  await expect(
    content(page).getByRole('region', { name: 'Query results' }),
  ).toContainText(rows, { timeout: 30_000 });
  await page.goto(boardUrl);
  await page.reload();
  await expect(
    content(page).getByText('Luís', { exact: true }).first(),
  ).toBeVisible({ timeout: 30_000 });
  await manageQuery('Restore');
  await page.goto(`${home}/queries`);
  await page.reload();
  await expect(
    content(page).getByText(queryTitle, { exact: true }),
  ).toBeVisible();

  await page.goto(`${home}/overview`);
  await header(page).getByTestId('project-actions').click();
  await page.getByTestId('project-menu-settings').click();
  await expect(page).toHaveURL(new RegExp(`${home}/settings$`));
  await content(page).getByTestId('project-actions').click();
  await page
    .locator('ion-action-sheet')
    .getByRole('button', { name: 'Archive project', exact: true })
    .click();
  await expect(
    content(page).getByTestId('project-archived-badge'),
  ).toBeVisible();
  await page.goto('/store/firestore');
  await page.reload();
  await expect(content(page).getByText(title, { exact: true })).toHaveCount(0);
  await content(page).getByTestId('archived-projects-toggle').click();
  await content(page).getByText(title, { exact: true }).click();
  await expect(page).toHaveURL(
    new RegExp(`/space/${spaceID}/store/firestore/project/${projectID}`),
  );
  // The archived project still admits the board and its retained query reference.
  await page.goto(boardUrl);
  await page.reload();
  await expect(
    content(page).getByText('Luís', { exact: true }).first(),
  ).toBeVisible({ timeout: 30_000 });
  await page.goto(`${home}/overview`);
  await header(page).getByTestId('project-actions').click();
  await page.getByTestId('project-menu-settings').click();
  await expect(page).toHaveURL(new RegExp(`${home}/settings$`));
  await content(page).getByTestId('project-actions').click();
  await page
    .locator('ion-action-sheet')
    .getByRole('button', { name: 'Restore project', exact: true })
    .click();
  await expect(content(page).getByTestId('project-archived-badge')).toHaveCount(
    0,
  );
  await page.goto('/store/firestore');
  await page.reload();
  await expect(content(page).getByText(title, { exact: true })).toBeVisible();
  expect(
    log.firestoreWrites,
    'the browser never writes Cloud project state directly',
  ).toEqual([]);
  expect(
    log.runQuery,
    'the retained query and board execute in the real browser SQLite runtime',
  ).toEqual([]);
});

// This case uses the same real Cloud service, Auth and Firestore emulators as
// the owner journey above. No Detective or lifecycle response is replaced.
test('Cloud definitions: create, cold-edit and archive/restore metadata without runtime authority', async ({
  page,
}) => {
  const log = recordRequests(page);
  const owner = await seedUser(page.request, 'cloud-definitions', 'pro');
  await signIn(page, owner);
  const project = await stage1Create(page, log);
  await stage2AddChinook(page, log);
  await stage3BrowseRelated(page);
  await stage4Query(page, log, project, 'Definition reference query');
  if (!project.queryID)
    throw new Error('The saved reference query has no identity.');
  const home = `/space/${project.spaceID}/store/firestore/project/${project.projectID}`;
  const api = 'http://127.0.0.1:8090/v0/datatug';
  const scope = new URLSearchParams({
    storage: 'firestore',
    spaceID: project.spaceID,
    project: project.projectID,
  });
  const createHeaders = await called(log, 'create_cloud_project').allHeaders();
  expect(createHeaders['origin']).toBe(appOrigin());
  expect(/^Bearer \S+$/.test(createHeaders['authorization'] || '')).toBe(true);
  const authorization = createHeaders['authorization'];
  const origin = createHeaders['origin'];
  if (!authorization || origin !== appOrigin())
    throw new Error(
      'The owning Cloud request did not carry its expected authenticated origin.',
    );
  const headers = { Authorization: authorization, Origin: origin };
  type Definition = {
    id: string;
    title: string;
    version: number;
    archived?: boolean;
    [key: string]: unknown;
  };
  type MetadataState = {
    checks: Definition[];
    validators: Definition[];
    scenarios: Definition[];
    capabilities: { canWrite: boolean; canRun: boolean };
  };
  const readState = async (): Promise<MetadataState> => {
    const response = await page.request.get(`${api}/detective/state?${scope}`, {
      headers,
      maxRedirects: 0,
    });
    expect(
      response.status(),
      'the current owner can read its actual Cloud definitions',
    ).toBe(200);
    const state = (await response.json()) as MetadataState;
    expect(state.capabilities).toMatchObject({ canWrite: true, canRun: false });
    return state;
  };
  const readDefinition = async (
    collection: 'checks' | 'validators' | 'scenarios',
    id: string,
  ) => {
    const state = await readState();
    const matches = state[collection].filter((item) => item.id === id);
    expect(
      matches,
      'the owning catalog has exactly one saved definition',
    ).toHaveLength(1);
    return matches[0];
  };
  const withoutVisibility = (definition: Definition) => {
    const saved = { ...definition };
    delete saved.archived;
    return saved;
  };
  const save = async (
    type: 'save-check' | 'save-validator' | 'save-scenario',
    buttonName: string,
    version: number,
  ) => {
    const response = page.waitForResponse((response) => {
      const request = response.request();
      const url = new URL(request.url());
      if (
        url.origin !== 'http://127.0.0.1:8090' ||
        url.pathname !== '/v0/datatug/detective/action' ||
        request.method() !== 'POST'
      )
        return false;
      const payload = body(request);
      return (
        payload['type'] === type &&
        payload['storage'] === 'firestore' &&
        payload['spaceID'] === project.spaceID &&
        payload['project'] === project.projectID
      );
    });
    await content(page)
      .getByRole('button', { name: buttonName, exact: true })
      .click();
    const answered = await response;
    expect(answered.status(), 'the original definition write succeeds').toBe(
      200,
    );
    const payload = body(answered.request());
    expect(payload['ifMatch']).toBe(version);
    expect(payload['operationId']).toEqual(expect.any(String));
    return payload;
  };
  const checkID = 'customer-definition-check';
  const checkTitle = 'Customer definition Check';
  await page.goto(`${home}/checks`);
  await expect(
    header(page).getByRole('button', { name: 'New Check', exact: true }),
  ).toBeEnabled();
  await header(page)
    .getByRole('button', { name: 'New Check', exact: true })
    .click();
  await content(page)
    .getByRole('textbox', { name: 'ID', exact: true })
    .fill(checkID);
  await content(page)
    .getByRole('textbox', { name: 'Title', exact: true })
    .fill(checkTitle);
  await content(page)
    .getByRole('button', { name: 'Add query', exact: true })
    .click();
  await content(page)
    .getByRole('textbox', { name: 'Query ID', exact: true })
    .fill(project.queryID);
  expect((await save('save-check', 'Save Check', 0))['check']).toMatchObject({
    id: checkID,
    version: 0,
    steps: [{ queryId: project.queryID }],
  });
  await expect(page).toHaveURL(
    (url) => url.pathname === `${home}/checks/${checkID}`,
  );
  await expect(
    content(page).getByRole('heading', { name: checkTitle, exact: true }),
  ).toBeVisible();
  await expect(
    content(page)
      .getByTestId('run-check-action')
      .getByRole('button', { name: 'Run Check', exact: true }),
  ).toBeDisabled();
  expect(await readDefinition('checks', checkID)).toMatchObject({
    title: checkTitle,
    version: 1,
  });
  await page.reload();
  await content(page)
    .getByRole('button', { name: 'Edit Check', exact: true })
    .click();
  const editedCheckTitle = 'Customer definition Check edited';
  await content(page)
    .getByRole('textbox', { name: 'Title', exact: true })
    .fill(editedCheckTitle);
  expect((await save('save-check', 'Save Check', 1))['check']).toMatchObject({
    id: checkID,
    version: 1,
  });
  await expect(
    content(page).getByRole('heading', { name: editedCheckTitle, exact: true }),
  ).toBeVisible();
  const savedCheck = await readDefinition('checks', checkID);
  expect(savedCheck).toMatchObject({ title: editedCheckTitle, version: 2 });
  await expect(
    content(page)
      .getByTestId('run-check-action')
      .getByRole('button', { name: 'Run Check', exact: true }),
  ).toBeDisabled();

  const validatorID = 'customer-required-field';
  const validatorTitle = 'Customer required field';
  await page.goto(`${home}/checks`);
  await content(page)
    .getByRole('button', { name: 'New Validator', exact: true })
    .click();
  // The editor is an ion-card, whose explicit aria-label is its stable owning selector.
  const validatorForm = content(page).locator('#published-validator-editor');
  await expect(validatorForm).toBeVisible();
  await validatorForm
    .getByRole('textbox', { name: 'ID', exact: true })
    .fill(validatorID);
  await validatorForm
    .getByRole('textbox', { name: 'Title', exact: true })
    .fill(validatorTitle);
  await validatorForm
    .getByRole('textbox', { name: 'Field', exact: true })
    .fill('CustomerId');
  expect(
    (await save('save-validator', 'Save published Validator', 0))['validator'],
  ).toMatchObject({
    id: validatorID,
    version: 0,
    validator: { scope: 'row', kind: 'non-null', field: 'CustomerId' },
  });
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === `${home}/checks` &&
      url.searchParams.get('validator') === validatorID,
  );
  const validatorURL = page.url();
  await page.reload();
  await expect(
    content(page).getByRole('link', { name: validatorTitle, exact: true }),
  ).toBeVisible();
  expect(await readDefinition('validators', validatorID)).toMatchObject({
    title: validatorTitle,
    version: 1,
  });
  await content(page)
    .getByRole('button', { name: 'Edit', exact: true })
    .click();
  const editedValidatorTitle = 'Customer required field edited';
  await validatorForm
    .getByRole('textbox', { name: 'Title', exact: true })
    .fill(editedValidatorTitle);
  expect(
    (await save('save-validator', 'Save published Validator', 1))['validator'],
  ).toMatchObject({ id: validatorID, version: 1 });
  await expect(
    content(page).getByRole('link', {
      name: editedValidatorTitle,
      exact: true,
    }),
  ).toBeVisible();
  const savedValidator = await readDefinition('validators', validatorID);
  expect(savedValidator).toMatchObject({
    title: editedValidatorTitle,
    version: 2,
  });
  await page.goto(`${home}/checks`);
  await content(page)
    .getByRole('link', { name: editedValidatorTitle, exact: true })
    .click();
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === `${home}/checks` &&
      url.searchParams.get('validator') === validatorID,
  );
  await page.reload();
  await expect(
    content(page).getByRole('link', {
      name: editedValidatorTitle,
      exact: true,
    }),
  ).toBeVisible();

  const scenarioID = 'customer-review-scenario';
  const scenarioTitle = 'Customer review Scenario';
  await page.goto(`${home}/detective`);
  await expect(
    header(page).getByRole('button', { name: 'New Case', exact: true }),
  ).toHaveCount(0);
  await expect(
    content(page).getByText(
      'Case operations and execution are unavailable for this project.',
      { exact: false },
    ),
  ).toBeVisible();
  await content(page)
    .getByRole('button', { name: 'New Scenario', exact: true })
    .click();
  const scenarioForm = content(page)
    .locator('[data-testid="scenarios-list"] .editor-block')
    .first();
  await scenarioForm
    .getByRole('textbox', { name: 'ID', exact: true })
    .fill(scenarioID);
  await scenarioForm
    .getByRole('textbox', { name: 'Title', exact: true })
    .fill(scenarioTitle);
  await scenarioForm
    .getByRole('button', { name: 'Add Check', exact: true })
    .click();
  await scenarioForm
    .getByRole('textbox', { name: 'Check input', exact: true })
    .fill(checkID);
  expect(
    (await save('save-scenario', 'Save Scenario', 0))['scenario'],
  ).toMatchObject({
    id: scenarioID,
    version: 0,
    steps: [{ kind: 'check', ref: checkID }],
  });
  await expect(page).toHaveURL(
    (url) => url.pathname === `${home}/detective/scenario/${scenarioID}`,
  );
  await expect(
    content(page).getByRole('heading', { name: scenarioTitle, exact: true }),
  ).toBeVisible();
  const scenarioURL = page.url();
  await page.reload();
  await content(page)
    .locator('ion-button')
    .filter({ hasText: /^Edit Scenario$/ })
    .click();
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === `${home}/detective` &&
      url.searchParams.get('editScenario') === scenarioID,
  );
  const coldScenarioForm = content(page)
    .locator('[data-testid="scenarios-list"] .editor-block')
    .first();
  await expect(
    coldScenarioForm.getByRole('textbox', { name: 'ID', exact: true }),
  ).toBeDisabled();
  let editedScenarioTitle = 'Customer review Scenario edited';
  await coldScenarioForm
    .getByRole('textbox', { name: 'Title', exact: true })
    .fill(editedScenarioTitle);
  expect(
    (await save('save-scenario', 'Save Scenario', 1))['scenario'],
  ).toMatchObject({
    id: scenarioID,
    version: 1,
    steps: [{ kind: 'check', ref: checkID }],
  });
  await expect(page).toHaveURL(
    (url) => url.pathname === `${home}/detective/scenario/${scenarioID}`,
  );
  await expect(
    content(page).getByRole('heading', {
      name: editedScenarioTitle,
      exact: true,
    }),
  ).toBeVisible();
  expect(await readDefinition('scenarios', scenarioID)).toMatchObject({
    title: editedScenarioTitle,
    version: 2,
  });
  // Repeat the same detail-to-editor entry while Ionic retains the prior editor instance.
  await content(page)
    .locator('ion-button')
    .filter({ hasText: /^Edit Scenario$/ })
    .click();
  await expect(page).toHaveURL(
    (url) =>
      url.pathname === `${home}/detective` &&
      url.searchParams.get('editScenario') === scenarioID,
  );
  await expect(
    coldScenarioForm.getByRole('textbox', { name: 'Title', exact: true }),
  ).toHaveValue(editedScenarioTitle);
  editedScenarioTitle = 'Customer review Scenario edited again';
  await coldScenarioForm
    .getByRole('textbox', { name: 'Title', exact: true })
    .fill(editedScenarioTitle);
  expect(
    (await save('save-scenario', 'Save Scenario', 2))['scenario'],
  ).toMatchObject({ id: scenarioID, version: 2 });
  await expect(page).toHaveURL(
    (url) => url.pathname === `${home}/detective/scenario/${scenarioID}`,
  );
  await expect(
    content(page).getByRole('heading', {
      name: editedScenarioTitle,
      exact: true,
    }),
  ).toBeVisible();
  const savedScenario = await readDefinition('scenarios', scenarioID);
  expect(savedScenario).toMatchObject({
    title: editedScenarioTitle,
    version: 3,
  });

  // The Scenario keeps a real reference to the Check while it is hidden from
  // discovery. Full metadata reads and cold detail routes preserve that reference.
  const items = [
    {
      kind: 'check',
      collection: 'checks',
      id: checkID,
      title: editedCheckTitle,
      list: `${home}/checks`,
      detail: `${home}/checks/${checkID}`,
      saved: savedCheck,
    },
    {
      kind: 'validator',
      collection: 'validators',
      id: validatorID,
      title: editedValidatorTitle,
      list: `${home}/checks`,
      detail: validatorURL,
      saved: savedValidator,
    },
    {
      kind: 'scenario',
      collection: 'scenarios',
      id: scenarioID,
      title: editedScenarioTitle,
      list: `${home}/detective`,
      detail: scenarioURL,
      saved: savedScenario,
    },
  ] as const;
  for (const item of items) {
    const manage = async (action: 'Archive' | 'Restore') => {
      await page.goto(`${home}/${action === 'Archive' ? 'items' : 'archived'}`);
      const catalog = page.locator('sneat-datatug-archived-items-page');
      await catalog
        .getByRole('button', {
          name: `Manage ${item.kind}: ${item.title}`,
          exact: true,
        })
        .click();
      const modal = page.locator('ion-modal:visible');
      await modal.getByRole('button', { name: action, exact: true }).click();
      await modal
        .getByRole('button', {
          name: `Confirm ${action.toLowerCase()}`,
          exact: true,
        })
        .click();
      await expect(modal).toHaveCount(0);
    };
    await manage('Archive');
    await page.goto(item.list);
    await page.reload();
    await expect(
      content(page).getByText(item.title, { exact: true }),
    ).toHaveCount(0);
    const archived = await readDefinition(item.collection, item.id);
    expect(archived.archived).toBe(true);
    expect(withoutVisibility(archived)).toEqual(withoutVisibility(item.saved));
    expect(
      withoutVisibility(await readDefinition('scenarios', scenarioID)),
    ).toEqual(withoutVisibility(savedScenario));
    await page.goto(item.detail);
    await page.reload();
    await expect(
      content(page).getByText(item.title, { exact: true }).first(),
    ).toBeVisible();
    await expect(
      content(page)
        .getByText(/Archived\./)
        .first(),
    ).toBeVisible();
    await manage('Restore');
    await page.goto(item.list);
    await page.reload();
    await expect(
      content(page).getByText(item.title, { exact: true }),
    ).toBeVisible();
    const restored = await readDefinition(item.collection, item.id);
    expect(restored.archived === true).toBe(false);
    expect(withoutVisibility(restored)).toEqual(withoutVisibility(item.saved));
  }
  const actions = log.api
    .filter(
      (request) =>
        new URL(request.url()).pathname === '/v0/datatug/detective/action' &&
        request.method() === 'POST',
    )
    .map(body);
  expect(actions.map((action) => action['type'])).toEqual([
    'save-check',
    'save-check',
    'save-validator',
    'save-validator',
    'save-scenario',
    'save-scenario',
    'save-scenario',
  ]);
  expect(
    actions.every(
      (action) =>
        action['storage'] === 'firestore' &&
        action['spaceID'] === project.spaceID &&
        action['project'] === project.projectID,
    ),
  ).toBe(true);
  expect(
    log.firestoreWrites,
    'all Cloud metadata writes use the owning service',
  ).toEqual([]);
  expect(
    log.runQuery,
    'metadata permission does not dispatch hosted execution',
  ).toEqual([]);
});

// Browser contract matrix: auth uses the real emulator helpers above; the
// provider API is a persistent fixture. This proves route/scope/UI semantics,
// never production-provider authorization or deployed persistence.
for (const provider of ['cloud', 'github', 'local'] as const) {
  for (const kind of ['query', 'board'] as const) {
    test(`lifecycle contract ${provider} ${kind}: create, archive, cold reload and restore`, async ({
      page,
    }) => {
      const owner = await seedUser(page.request, 'lifecycle', 'free');
      await signIn(page, owner);
      const object = { kind, id: 'lifecycle-item' };
      const title = `Lifecycle ${kind}`;
      const base =
        provider === 'cloud'
          ? '/space/lifecycle-space/store/firestore/project/lifecycle-project'
          : provider === 'github'
            ? '/project/github.com/lifecycle/repository/project'
            : '/store/http-localhost:8879/project/lifecycle-project';
      const suffix = provider === 'github' ? '/-/' : '/';
      const cloudBoard = provider === 'cloud' && kind === 'board';
      const query =
        provider === 'github'
          ? '?projectApi=cloud&branch=main&env=dev'
          : cloudBoard
            ? '?environment=dev'
            : '?env=dev';
      if (cloudBoard) {
        // Private Cloud summaries first consult rules-readable metadata. As in
        // real Cloud projects, the private document delegates the read to the
        // owning project_summary endpoint, served by this contract fixture.
        await seedDocument(
          page.request,
          'spaces/lifecycle-space/ext/datatug/projects/lifecycle-project',
          {
            title: 'Lifecycle project',
            access: 'private',
            dedicatedSpace: true,
          },
        );
      }
      const href = (screen: string) => `${base}${suffix}${screen}${query}`;
      const api =
        provider === 'local'
          ? 'http://localhost:8879/datatug'
          : 'http://127.0.0.1:8090/v0/datatug';
      let stored:
        { archived: boolean; definition: Record<string, unknown> } | undefined;
      let revision = 1;
      const writes: Record<string, unknown>[] = [];
      const fixture = async (route: import('@playwright/test').Route) => {
        const request = route.request(),
          url = new URL(request.url()),
          path = url.pathname;
        let json: unknown;
        const headers = {
          'access-control-allow-origin': '*',
          'access-control-allow-headers': '*',
          'access-control-allow-methods': 'GET,POST,PUT,OPTIONS',
        };
        if (request.method() === 'OPTIONS') {
          await route.fulfill({ status: 204, headers });
          return;
        }
        if (path.endsWith('/save_query') || path.endsWith('/save_board')) {
          const body = request.postDataJSON();
          stored = { archived: false, definition: body[kind] };
          json = {
            operationId: body.operationId,
            query: stored.definition,
            board: stored.definition,
            revision: String(revision),
            receipt: body.operationId,
          };
        } else if (path.endsWith('/lifecycle/catalog')) {
          const archived = url.searchParams.get('archived') === 'true';
          json = {
            revision: String(revision),
            complete: false,
            archiveSupported: true,
            items:
              stored && stored.archived === archived
                ? [{ ref: object, title, archived }]
                : [],
          };
        } else if (path.endsWith('/lifecycle/review')) {
          json = {
            revision: String(revision),
            complete: false,
            archiveSupported: true,
            target: { ref: object, title, archived: stored?.archived },
            incoming: [],
            canArchive: !stored?.archived,
            canRestore: !!stored?.archived,
            canDelete: false,
          };
        } else if (path.endsWith('/lifecycle/change')) {
          const body = request.postDataJSON();
          expect(body.expectedRevision).toBe(String(revision));
          expect(body.change.object).toEqual(object);
          expect(body.storage).toBe(
            provider === 'cloud'
              ? 'firestore'
              : provider === 'github'
                ? 'github.com'
                : 'local',
          );
          if (provider === 'cloud')
            expect(body.spaceID).toBe('lifecycle-space');
          if (provider === 'github') expect(body.branch).toBe('main');
          writes.push(body);
          if (!stored)
            throw new Error('Cannot archive an item that was never created');
          stored.archived = body.change.action === 'archive';
          revision++;
          json = {
            operationId: body.operationId,
            revision: String(revision),
            change: body.change,
          };
        } else if (path.endsWith('/all_queries'))
          json = {
            id: '~',
            folders: [],
            items:
              kind === 'query' && stored && !stored.archived
                ? [stored.definition]
                : [],
          };
        else if (path.endsWith('/all_boards'))
          json =
            kind === 'board' && stored && !stored.archived
              ? [stored.definition]
              : [];
        else if (path.endsWith('/query_revision'))
          json = {
            query: stored?.definition,
            revision: String(revision),
            saveSupported: true,
          };
        else if (path.endsWith('/board')) json = stored?.definition;
        else if (
          path.endsWith('/project_summary') ||
          path.endsWith('/project_full')
        )
          json = {
            id: 'lifecycle-project',
            title: 'Lifecycle project',
            access: 'private',
            dedicatedSpace: provider === 'cloud',
            environments: [{ id: 'dev', title: 'Development' }],
            boards:
              kind === 'board' && stored && !stored.archived
                ? [stored.definition]
                : [],
          };
        else if (path.endsWith('/environments/state')) {
          if (!cloudBoard) {
            await route.fulfill({ status: 426, headers, json: {} });
            return;
          }
          json = {
            contract: 'environment-state/1',
            scope: {
              storeId: 'firestore',
              spaceID: 'lifecycle-space',
              projectId: 'lifecycle-project',
              authorityId: 'lifecycle-fixture',
            },
            scopeBinding: 'a'.repeat(64),
            revision: String(revision),
            environments: [{ id: 'dev', title: 'Development' }],
            savedOrder: ['dev'],
            order: ['dev'],
            needsRepair: false,
            capabilities: {
              canReadOrder: true,
              canWriteOrder: false,
              canCreateEnvironment: false,
            },
          };
        } else if (path.endsWith('/agent-info')) json = { version: '0.140.0' };
        else if (path.endsWith('/all_environments'))
          json = [{ id: 'dev', title: 'Development' }];
        else if (path.endsWith('/environment-summary'))
          json = { id: 'dev', title: 'Development', connections: {} };
        else if (path.endsWith('/capabilities'))
          json = {
            queryRead: true,
            querySave: true,
            branches: false,
            branchMerge: false,
            reviewedCommit: false,
            pullCurrent: false,
            pushCurrent: false,
          };
        else if (path.endsWith('/all_entities') || path.endsWith('/all_cards'))
          json = [];
        else if (path.endsWith('/connection_catalog'))
          json = { connections: [], connectionsRevision: 1 };
        else {
          await route.fulfill({ status: 404, headers, json: {} });
          return;
        }
        await route.fulfill({ status: 200, headers, json });
      };
      if (provider === 'local')
        await page.route('http://localhost:8879/**', fixture);
      else await page.route('**/v0/datatug/**', fixture);
      // Exercise the provider create contract before the UI discovers the item.
      const definition =
        kind === 'query'
          ? {
              id: object.id,
              title,
              folderPath: '~',
              type: 'SQL',
              text: 'SELECT 1',
            }
          : { id: object.id, title, cards: [] };
      expect(
        await page.evaluate(
          async ({ endpoint, definition, kind }) => {
            const response = await fetch(endpoint, {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({
                operationId: 'create-lifecycle-item',
                [kind]: definition,
              }),
            });
            return response.ok;
          },
          {
            endpoint: `${api}/${kind === 'query' ? 'queries/save_query' : 'boards/save_board'}`,
            definition,
            kind,
          },
        ),
      ).toBe(true);
      const normal = kind === 'query' ? 'queries' : 'boards';
      await page.goto(href(normal));
      await expect(
        page.locator('ion-content').getByText(title, { exact: true }).first(),
      ).toBeVisible();
      await page.goto(href('items'));
      const catalog = page.locator('sneat-datatug-archived-items-page');
      await catalog
        .getByRole('button', { name: `Manage ${kind}: ${title}`, exact: true })
        .click();
      let modal = page.locator('ion-modal:visible');
      await modal.getByRole('button', { name: 'Archive', exact: true }).click();
      await modal
        .getByRole('button', { name: 'Confirm archive', exact: true })
        .click();
      await expect(modal).toHaveCount(0);
      await page.goto(href(normal));
      await page.reload();
      await expect(
        page.locator('ion-content').getByText(title, { exact: true }),
      ).toHaveCount(0);
      // Archive preserves direct reads and the exact original definition.
      const direct = await page.evaluate(
        async (endpoint) => (await fetch(endpoint)).json(),
        `${api}/${kind === 'query' ? 'queries/query_revision' : 'boards/board'}?id=${object.id}`,
      );
      expect(kind === 'query' ? direct.query : direct).toEqual(definition);
      await page.goto(href('archived'));
      await page.reload();
      await catalog
        .getByRole('button', { name: `Manage ${kind}: ${title}`, exact: true })
        .click();
      modal = page.locator('ion-modal:visible');
      await modal.getByRole('button', { name: 'Restore', exact: true }).click();
      await modal
        .getByRole('button', { name: 'Confirm restore', exact: true })
        .click();
      await expect(modal).toHaveCount(0);
      await page.goto(href(normal));
      await page.reload();
      await expect(
        page.locator('ion-content').getByText(title, { exact: true }).first(),
      ).toBeVisible();
      expect(
        writes.map((write) => (write['change'] as { action: string }).action),
      ).toEqual(['archive', 'restore']);
      expect(stored?.archived).toBe(false);
    });
  }
}
