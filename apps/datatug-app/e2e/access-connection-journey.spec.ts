/** Controlled connection baseline, not production or exact-object UI proof.
 * Real browser Google-emulator sign-in, product consent, published CLI/default
 * OS keyring, Core policy and native SQLite. No auth or API response injection.
 */
import { expect, test, Page, BrowserContext } from '@playwright/test';
import { spawn, ChildProcess } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { projectUrl } from '@datatug/project-address';

const issuer = 'https://localhost:19443/product-delegation/v1';
const realm = 'demo-datatug-access';
const children = new Set<ChildProcess>();
const productArgs = ['--auth-host', issuer, '--realm', realm];

function required(name: string): string {
  const value = process.env[name];
  if (!value || !isAbsolute(value)) throw new Error(`Missing owned ${name}`);
  return value;
}

// Only anonymous pipes carry CLI output. Never pass raw diagnostics to an
// assertion/reporter: a failed login can contain the one-time code or URL.
function cli(args: string[], login = false) {
  const child = spawn(required('DATATUG_ACCESS_CLI'), args, {
    env: {
      ...process.env,
      SSL_CERT_FILE: required('DATATUG_ACCESS_CA'),
      PATH: required('DATATUG_ACCESS_EMPTY_BIN'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.add(child);
  let output = '';
  let missing = false;
  let keyring = false;
  let member = false;
  let seen = 0;
  let errorTail = '';
  let resolveCode: (code: string) => void;
  let rejectCode: (error: Error) => void;
  const code = new Promise<string>((resolve, reject) => {
    resolveCode = resolve;
    rejectCode = reject;
  });
  // Non-login commands do not consume this promise.
  void code.catch(() => undefined);
  let codeFound = false;
  const timer = setTimeout(() => child.kill('SIGTERM'), login ? 90_000 : 30_000);
  const killTimer = setTimeout(() => child.kill('SIGKILL'), login ? 95_000 : 35_000);
  child.stdout.on('data', (chunk: Buffer) => {
    seen += chunk.length;
    if (seen > 65_536) return void child.kill('SIGKILL');
    output += chunk.toString('utf8');
    if (login) {
      const match = /Copy this one-time code: ([A-Z0-9-]+)\r?\n/.exec(output);
      if (match && !codeFound) {
        codeFound = true;
        resolveCode(match[1]);
      }
      keyring ||= output.includes('operating system keyring (product-only)');
      member ||= output.includes('Product login active as protected_project_member.');
      // A bounded rolling buffer handles split pipe chunks without a disk file.
      output = output.slice(-4096);
    }
  });
  child.stderr.on('data', (chunk: Buffer) => {
    seen += chunk.length;
    if (seen > 65_536) child.kill('SIGKILL');
    errorTail = (errorTail + chunk.toString('utf8')).slice(-128);
    missing ||= errorTail.includes('credential not found');
  });
  const done = new Promise<{ exit: number | null; stdout: string; missing: boolean; keyring: boolean; member: boolean }>((resolve, reject) => {
    child.on('error', () => reject(new Error('CLI could not start')));
    child.on('close', (exit) => {
      clearTimeout(timer);
      clearTimeout(killTimer);
      children.delete(child);
      rejectCode(new Error('CLI did not supply a sign-in code'));
      const stdout = login ? '' : output;
      output = '';
      errorTail = '';
      resolve({ exit, stdout, missing, keyring, member });
    });
  });
  void done.catch(() => undefined);
  return { code, done };
}

async function googleSignIn(page: Page, email: string, uid: string) {
  await page.goto('/login');
  const popup = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Login with Google', exact: true }).click();
  const google = await popup;
  // Actual Firebase Auth Emulator account chooser, using its seeded Google
  // accounts. No password substitution or Firebase/session-storage injection.
  await google.locator('.js-reuse-account').filter({ hasText: email }).click();
  await expect.poll(() => google.isClosed()).toBe(true);
  const account = page.getByTestId('header-user-menu');
  await expect(account).toBeVisible();
  // The exact c122 fixture imports DisplayName(uid), so the visible header is
  // an authenticated identity check, independent of the unopened logout menu.
  await expect(account).toHaveAttribute('aria-label', `Open user menu for ${uid}`);
}

async function signOut(page: Page) {
  const visibleLogout = page.locator('[title="Sign-out"]:visible');
  if (!(await visibleLogout.count())) {
    await page.getByTestId('header-user-menu').click();
  }
  await expect(visibleLogout).toHaveCount(1);
  await visibleLogout.click();
  await expect(page.getByTestId('header-user-menu')).toHaveCount(0);
  await expect(page.getByTestId('home-sign-in')).toBeVisible();
}

async function select(page: Page, label: string, value: string) {
  await page.locator(`ion-select[label="${label}"]`).click();
  await page.getByRole('radio', { name: value, exact: true }).click();
}

async function consent(page: Page) {
  const login = cli(['auth', 'product', 'login', ...productArgs], true);
  try {
    // Never place this value in test.step, an assertion, URL, screenshot or log.
    let code = await login.code;
    await page.goto('/access-device-consent');
    await page.locator('ion-input[label="Sign-in code"] input').fill(code);
    code = '';
    await page.getByRole('button', { name: 'Review request', exact: true }).click();
    await page.getByRole('button', { name: 'Approve sign-in', exact: true }).click();
    await expect(page.getByRole('status')).toHaveText('Sign-in approved. Return to your terminal.');
    const result = await login.done;
    if (result.exit !== 0 || !result.keyring || !result.member) throw new Error('login failed');
  } catch {
    // Playwright call logs on a failed fill can quote the one-time code.
    throw new Error('Normal CLI/browser consent did not complete');
  }
}

test('request, approve, native read, revoke and cold reload', async ({ browser, request }) => {
  const contexts: BrowserContext[] = [];
  // Fixed milestone labels and explicitly selected non-secret evidence permit
  // diagnosis without retaining raw browser/CLI/auth diagnostics.
  const milestones: object[] = [];
  const record = (stage: string, facts: object = {}) => {
    milestones.push({ stage, at: new Date().toISOString(), ...facts });
    writeFileSync(join(required('DATATUG_ACCESS_REPORT_DIR'), 'journey.json'),
      JSON.stringify({ profile: 'controlled-connection-read', milestones }, null, 2) + '\n',
      { mode: 0o600 });
  };
  const context = async () => {
    const value = await browser.newContext();
    contexts.push(value);
    await value.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      // This is a refusal guard only, never a replacement response.
      if (['localhost', '127.0.0.1'].includes(url.hostname)) await route.continue();
      else await route.abort('blockedbyclient');
    });
    return value;
  };
  let loggedIn = false;
  try {
    record('start');
    const response = await request.get('/access-fixture-info');
    expect(response.ok()).toBe(true);
    const scope: { spaceID: string; projectId: string; connectionId: string } = await response.json();
    for (const value of Object.values(scope)) expect(value).toMatch(/^[A-Za-z0-9_-]{1,128}$/);
    const ref = { storeId: 'firestore', ...scope };
    const access = `${projectUrl(ref, 'access')}?connectionId=${scope.connectionId}`;
    const ownerContext = await context();
    const owner = await ownerContext.newPage();
    await googleSignIn(owner, 'access-owner@example.test', 'protected_project_owner');
    record('owner-signed-in');
    await owner.goto(access);
    await expect(owner.getByRole('button', { name: 'Save access settings', exact: true })).toBeEnabled();
    await select(owner, 'Reading policy', 'Require approved access');
    await select(owner, 'Maximum access duration', '5 minutes');
    await owner.locator('ion-select[label="Roles that can approve read access"]').click();
    await owner.getByRole('checkbox', { name: 'owner', exact: true }).check();
    await owner.keyboard.press('Escape');
    const configured = owner.waitForResponse((r) => r.url().endsWith('/datatug/access/protection') && r.request().method() === 'POST');
    await owner.getByRole('button', { name: 'Save access settings', exact: true }).click();
    const configuredResponse = await configured;
    expect(configuredResponse.ok()).toBe(true);
    expect(await configuredResponse.json()).toMatchObject({
      protection: { readPosture: 'none' }, maxReadSeconds: 300,
      allowSelfApproval: false,
      delegations: [{ roleId: 'owner', permissions: ['data.read'], maxReadSeconds: 300, allowSelfApproval: false }],
    });
    await expect(owner.getByText('Reading requires approved access.', { exact: true })).toBeVisible();
    record('require-approved-policy-saved', { scope });
    await signOut(owner);
    await ownerContext.close();

    const member = await (await context()).newPage();
    await googleSignIn(member, 'access-member@example.test', 'protected_project_member');
    record('member-signed-in');
    await consent(member);
    loggedIn = true;
    record('normal-cli-browser-consent-completed');
    const readArgs = ['db', 'get', '--space', scope.spaceID, '--project', scope.projectId,
      '--connection', scope.connectionId, '--collection', 'Customers', '--id', 'one',
      '--base-url', 'http://127.0.0.1:19001/v0/', ...productArgs];
    const before = await cli(readArgs).done;
    expect({ exit: before.exit, bytes: Buffer.byteLength(before.stdout) }).toEqual({ exit: 5, bytes: 0 });
    record('read-before-approval', { exit: before.exit, bytes: Buffer.byteLength(before.stdout) });
    await member.goto(`${projectUrl(ref, ['access', 'new'])}?connectionId=${scope.connectionId}`);
    await member.locator('ion-textarea[label="Why do you need access?"] textarea').fill('Investigate the controlled onboarding sample');
    await select(member, 'Access duration', '5 minutes');
    const created = member.waitForResponse((r) => r.url().endsWith('/datatug/access/requests') && r.request().method() === 'POST');
    await member.getByRole('button', { name: 'Submit request', exact: true }).click();
    const createdResponse = await created;
    expect(createdResponse.ok()).toBe(true);
    const requested = await createdResponse.json();
    expect(requested.grant.requestedBy.id).toBe('protected_project_member');
    expect(requested.grant.subject.id).toBe('protected_project_member');
    const grantId: string = requested.grant.id;
    expect(grantId).toMatch(/^[A-Za-z0-9_-]{1,128}$/);
    const expiry: string = requested.grant.expiresAt;
    expect(Date.parse(expiry)).toBeGreaterThan(Date.now());
    await expect(member.getByTestId('access-request-state')).toHaveText('requested');
    record('request-persisted', { grantId, originalExpiresAt: expiry });
    const durable = `${projectUrl(ref, ['access', grantId])}?connectionId=${scope.connectionId}`;
    await member.screenshot({ path: join(required('DATATUG_ACCESS_REPORT_DIR'), 'requested.png') });

    // A new browser context and real Google login supply fresh owner step-up.
    const reviewer = await (await context()).newPage();
    await googleSignIn(reviewer, 'access-owner@example.test', 'protected_project_owner');
    record('fresh-owner-step-up');
    await reviewer.goto(durable);
    await reviewer.locator('ion-textarea[label="Decision note (one line)"] textarea').fill('Reviewed controlled onboarding request');
    const approved = reviewer.waitForResponse((r) => r.url().endsWith(`/grants/${grantId}/approve`));
    await reviewer.getByRole('button', { name: 'Approve read access', exact: true }).click();
    const approvedResponse = await approved;
    expect(approvedResponse.ok()).toBe(true);
    expect((await approvedResponse.json()).grant).toMatchObject({
      expiresAt: expiry, decision: { by: { id: 'protected_project_owner' } },
    });
    await expect(reviewer.getByTestId('access-request-state')).toHaveText('approved');
    record('approved-original-expiry-preserved');
    const allowed = await cli(readArgs).done;
    expect(allowed.exit).toBe(0);
    expect(JSON.parse(allowed.stdout)).toEqual({ record: { id: 'one', name: 'Ada' } });
    record('approved-native-read', { exit: allowed.exit, bytes: Buffer.byteLength(allowed.stdout) });
    await reviewer.screenshot({ path: join(required('DATATUG_ACCESS_REPORT_DIR'), 'approved.png') });
    expect(Date.now()).toBeLessThan(Date.parse(expiry));
    const revoked = reviewer.waitForResponse((r) => r.url().endsWith(`/grants/${grantId}/revoke`));
    await reviewer.getByRole('button', { name: 'Revoke access', exact: true }).click();
    const revokedResponse = await revoked;
    expect(revokedResponse.ok()).toBe(true);
    const revokedGrant = (await revokedResponse.json()).grant;
    expect(revokedGrant.expiresAt).toBe(expiry);
    expect(Date.parse(revokedGrant.decision.at)).toBeLessThan(Date.parse(expiry));
    record('revoked-before-original-expiry');
    const after = await cli(readArgs).done;
    expect({ exit: after.exit, bytes: Buffer.byteLength(after.stdout) }).toEqual({ exit: 5, bytes: 0 });
    record('read-after-revocation', { exit: after.exit, bytes: Buffer.byteLength(after.stdout) });
    await reviewer.reload();
    await expect(reviewer.getByTestId('access-request-state')).toHaveText('revoked');
    await expect(reviewer.getByText('Reviewed controlled onboarding request', { exact: true })).toBeVisible();
    record('revoked-cold-reload');
    await reviewer.screenshot({ path: join(required('DATATUG_ACCESS_REPORT_DIR'), 'revoked-cold-reload.png') });
    await signOut(reviewer);
    await member.goto(durable);
    await expect(member.getByTestId('access-request-state')).toHaveText('revoked');
    await signOut(member);
    expect((await cli(['auth', 'product', 'logout', ...productArgs]).done).exit).toBe(0);
    loggedIn = false;
    const status = await cli(['auth', 'product', 'status', ...productArgs]).done;
    expect({ exit: status.exit, bytes: status.stdout.length, missing: status.missing }).toEqual({ exit: 1, bytes: 0, missing: true });
    record('browser-and-cli-logout-credential-missing');
  } finally {
    if (loggedIn) await cli(['auth', 'product', 'logout', ...productArgs]).done;
    for (const child of children) child.kill('SIGKILL');
    await Promise.all(contexts.map((value) => value.close()));
  }
});
