import { ChildProcess, execFileSync, spawn } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, Page, test } from '@playwright/test';

/**
 * The core offline journey of spec datatug/backstage `local-frontend-distribution` (User Journey steps 3–7), with
 * the packaged archive, the real CLI and a real SQLite database. Every page records non-loopback requests and CSP
 * violations; each test ends by asserting there were none. Run inside OS-level network isolation for the offline
 * proof (see playwright.local-web-ui.config.ts).
 */
const bin = process.env['DATATUG_BIN'];
const archive = process.env['DATATUG_WEB_UI_ARCHIVE'];
test.skip(
  !bin || !archive,
  'DATATUG_BIN and DATATUG_WEB_UI_ARCHIVE are required',
);

const LOOPBACK = new Set([
  '127.0.0.1',
  'localhost',
  'datatug-app.localhost',
  '[::1]',
]);

let home = '';
let projectDir = '';
let port = 0;
let server: ChildProcess | undefined;
let link = '';
let fallbackLink = '';

function cli(args: string[]): string {
  return execFileSync(bin as string, args, {
    env: { ...process.env, HOME: home },
    encoding: 'utf8',
  });
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const address = s.address();
      s.close(() =>
        typeof address === 'object' && address
          ? resolve(address.port)
          : reject(new Error('no port')),
      );
    });
  });
}

async function startServer(): Promise<void> {
  server = spawn(
    bin as string,
    [
      'serve',
      '--web-ui',
      '--project',
      projectDir,
      '--as',
      'agent',
      '--role',
      'agent',
      '--port',
      String(port),
    ],
    { env: { ...process.env, HOME: home }, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let out = '';
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`serve did not print its links:\n${out}`)),
      30_000,
    );
    const onData = (chunk: Buffer): void => {
      out += chunk.toString();
      // The banner of datatug-cli >= the serve-banner change ("➜  Web UI  <link>"), or the
      // labelled lines of older CLIs.
      const primary = /(?:Web UI|DataTug web UI for this agent:) +(\S+)/.exec(
        out,
      );
      const fallback =
        /(?:Fallback|If that name does not open in your browser, use:) +(\S+)/.exec(
          out,
        );
      if (primary && fallback) {
        link = primary[1];
        fallbackLink = fallback[1];
        clearTimeout(timer);
        resolve();
      }
    };
    server?.stdout?.on('data', onData);
    server?.stderr?.on('data', onData);
    server?.on('exit', (code) =>
      reject(new Error(`serve exited ${code}:\n${out}`)),
    );
  });
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/`)).ok) return;
    } catch {
      /* not listening yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('serve never answered');
}

async function stopServer(): Promise<void> {
  if (!server) return;
  const exited = new Promise((r) => server?.once('exit', r));
  server.kill('SIGINT');
  await exited;
  server = undefined;
}

/**
 * A fresh link for a new browser context: a one-time code is accepted once, so every test needs its own. Minted from
 * the agent's key file exactly as the CLI does (datatug-cli serve REQ:origins-and-token: `v1.<expiry>.<nonce>.<mac>`).
 */
function freshLink(): string {
  const secret = Buffer.from(
    readFileSync(
      join(home, 'datatug', 'daemon', `access-${port}.key`),
      'utf8',
    ).trim(),
    'hex',
  );
  const mac = (...parts: string[]): string => {
    const h = createHmac('sha256', secret);
    for (const p of parts) h.update(p).update(Buffer.from([0]));
    return h.digest('base64url');
  };
  const exp = String(Math.floor(Date.now() / 1000) + 600);
  const nonce = randomBytes(16).toString('base64url');
  return `http://datatug-app.localhost:${port}/store/http-datatug-app.localhost:${port}#code=v1.${exp}.${nonce}.${mac('code', exp, nonce)}`;
}

interface Watch {
  external: string[];
  csp: string[];
}

async function watch(page: Page): Promise<Watch> {
  const w: Watch = { external: [], csp: [] };
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (/^(https?|wss?):$/.test(u.protocol) && !LOOPBACK.has(u.hostname))
      w.external.push(r.url());
  });
  await page.exposeFunction('__recordCsp', (v: string) => w.csp.push(v));
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) =>
      (window as unknown as { __recordCsp(v: string): void }).__recordCsp(
        `${e.violatedDirective} ${e.blockedURI}`,
      ),
    );
  });
  return w;
}

function quiet(w: Watch): void {
  expect(w.external, 'requests that left this machine').toEqual([]);
  expect(w.csp, 'Content-Security-Policy violations').toEqual([]);
}

const base = (): string =>
  `http://datatug-app.localhost:${port}/store/http-datatug-app.localhost:${port}/project/datatug-demo`;

test.describe.serial('datatug serve --web-ui', () => {
  test.beforeAll(async () => {
    home = mkdtempSync(join(tmpdir(), 'datatug-local-web-ui-'));
    // A release archive is signed and installs as is (the release workflow sets DATATUG_WEB_UI_EXPECT_SIGNED); a local
    // build is unsigned and needs --allow-unsigned.
    const expectSigned = process.env['DATATUG_WEB_UI_EXPECT_SIGNED'] === '1';
    const installed = cli([
      'web-ui',
      'install',
      ...(expectSigned ? [] : ['--allow-unsigned']),
      archive as string,
    ]);
    // A local build may be unsigned or signed with a developer's own key; only a release run pins the outcome.
    expect(installed).toContain(
      expectSigned ? 'signed by: DataTug release key' : 'signed by:',
    );
    expect(installed).toContain('installed');
    expect(installed).toContain('compatible with this CLI');
    cli(['demo', 'install']);
    projectDir = join(home, 'datatug', 'datatug-demo');
    cli([
      'scan',
      '-p',
      'datatug-demo',
      '-D',
      'sqlite3',
      '--env',
      'local',
      '--db',
      'chinook',
      '--path',
      join(projectDir, 'data', 'chinook.sqlite'),
    ]);
    const queries = join(projectDir, 'queries', 'perimeter');
    mkdirSync(queries, { recursive: true });
    const def = (id: string, title: string): string =>
      JSON.stringify({
        createdAt: '2026-11-07T08:00:00Z',
        id,
        title,
        type: 'TugQL',
        connectionId: 'chinook',
      });
    writeFileSync(
      join(queries, 'customers-by-city.query.json'),
      def('customers-by-city', 'Customers by city'),
    );
    writeFileSync(
      join(queries, 'customers-by-city.query.tugql'),
      'from Customer as c\norder by c.City\nlimit 50\nselect c.City, c.FirstName, c.LastName, c.Country\n',
    );
    writeFileSync(
      join(queries, 'employees.query.json'),
      def('employees', 'Employees'),
    );
    writeFileSync(
      join(queries, 'employees.query.tugql'),
      'from Employee as e\nlimit 5\nselect e.EmployeeId, e.LastName\n',
    );
    port = await freePort();
    await startServer();
  });

  test.afterAll(async () => {
    await stopServer();
    if (home) rmSync(home, { recursive: true, force: true });
  });

  test('opens the served app on datatug-app.localhost in local mode', async ({
    page,
  }) => {
    const w = await watch(page);
    expect(link).toContain(
      `http://datatug-app.localhost:${port}/store/http-datatug-app.localhost:${port}#code=`,
    );
    expect(fallbackLink).toContain(
      `http://127.0.0.1:${port}/store/http-127.0.0.1:${port}#code=`,
    );
    await page.goto(link);
    await expect(page.getByText('datatug-demo').first()).toBeVisible({
      timeout: 20_000,
    });
    const runtime = await page.evaluate(
      () =>
        document
          .querySelector('meta[name="datatug-runtime"]')
          ?.getAttribute('content') ?? '',
    );
    expect(JSON.parse(runtime)).toMatchObject({
      mode: 'local',
      agentPath: '/datatug',
      localApi: '1.0',
    });
    // The one-time code left the address, and the token is per tab.
    expect(page.url()).not.toContain('#code=');
    const stored = await page.evaluate(() => ({
      local: Object.keys(localStorage),
      session: Object.keys(sessionStorage),
    }));
    expect(
      stored.local.filter((k) => k.startsWith('datatug.agent-session:')),
    ).toEqual([]);
    expect(
      stored.session.filter((k) => k.startsWith('datatug.agent-session:'))
        .length,
    ).toBe(1);
    quiet(w);
  });

  test('browses the SQLite schema and records under Perimeter', async ({
    page,
  }) => {
    const w = await watch(page);
    await page.goto(freshLink());
    await expect(page.getByText('datatug-demo').first()).toBeVisible({
      timeout: 20_000,
    });
    await page.goto(`${base()}/env/local/db/chinook`);
    // The agent role may read Customer and Invoice only: the catalog the server returns has nothing else.
    await expect(page.getByText('TABLES 2', { exact: false })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByText('Employee', { exact: true })).toHaveCount(0);
    await page.getByText('Customer', { exact: true }).first().click();
    await expect(
      page.getByText(
        /Limited by policy agent: rows filtered, \d+ columns hidden/,
      ),
    ).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('Rows: 8')).toBeVisible();
    await expect(page.getByText('Montréal').first()).toBeVisible();
    quiet(w);
  });

  test('runs a TugQL query', async ({ page }) => {
    const w = await watch(page);
    await page.goto(freshLink());
    await expect(page.getByText('datatug-demo').first()).toBeVisible({
      timeout: 20_000,
    });
    await page.goto(
      `${base()}/query/perimeter%2Fcustomers-by-city?id=perimeter%2Fcustomers-by-city&editor=text&env=local`,
    );
    await expect(page.getByText('from Customer as c')).toBeVisible({
      timeout: 20_000,
    });
    const run = page.getByRole('button', { name: /^run query$/i });
    await run.click();
    // The project's environment has two sources; the server asks which one (TARGET_REQUIRED) and the page shows
    // its Parameters panel with both.
    const target = page
      .getByTestId('workspace-parameters-panel')
      .locator('ion-item', {
        has: page.locator('ion-label', { hasText: /^Target$/ }),
      })
      .locator('ion-select');
    await expect(target).toBeVisible({ timeout: 10_000 });
    await target.click();
    await page.getByRole('radio', { name: 'chinook' }).click();
    await run.click();
    await expect(page.getByText('Edmonton').first()).toBeVisible({
      timeout: 20_000,
    });
    // Perimeter row filter: only Canadian customers come back.
    await expect(page.getByText('Brazil')).toHaveCount(0);
    // The distributed build runs AG Grid Community only and points to DataTug.app for the full grid.
    await expect(
      page.getByTestId('results-grid-enhanced-hint').first(),
    ).toContainText('DataTug.app');
    quiet(w);
  });

  test('direct API calls cannot bypass Perimeter or the token', async ({
    page,
  }) => {
    const w = await watch(page);
    await page.goto(freshLink());
    await expect(page.getByText('datatug-demo').first()).toBeVisible({
      timeout: 20_000,
    });
    const result = await page.evaluate(async () => {
      const key =
        Object.keys(sessionStorage).find((k) =>
          k.startsWith('datatug.agent-session:'),
        ) ?? '';
      const token = sessionStorage.getItem(key) ?? '';
      const auth = { Authorization: `Bearer ${token}` };
      const info = await (
        await fetch('/datatug/agent-info', { headers: auth })
      ).json();
      const run = (queryId: string, headers: Record<string, string>) =>
        fetch('/datatug/exec/run_query', {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'live',
            project: 'datatug-demo',
            environment: 'local',
            source: 'chinook',
            securityContextId: info.securityContextId,
            queryId,
          }),
        });
      const denied = await run('perimeter/employees', auth);
      const deniedBody = await denied.json();
      const noToken = await run('perimeter/customers-by-city', {});
      return {
        denied: denied.status,
        deniedCode: deniedBody?.error?.code,
        noToken: noToken.status,
      };
    });
    expect(result).toEqual({
      denied: 403,
      deniedCode: 'ACCESS_DENIED',
      noToken: 401,
    });
    quiet(w);
  });

  test('keeps working after a restart, with a fresh link', async ({ page }) => {
    await stopServer();
    await startServer();
    const w = await watch(page);
    await page.goto(link);
    await expect(page.getByText('datatug-demo').first()).toBeVisible({
      timeout: 20_000,
    });
    await page.goto(`${base()}/queries`);
    await expect(page.getByText('Customers by city')).toBeVisible({
      timeout: 20_000,
    });
    expect(cli(['web-ui', 'list'])).toMatch(/\[last served\]/);
    quiet(w);
  });
});
