import { expect, test, type Locator, type Page } from '@playwright/test';
import { createHmac } from 'node:crypto';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { waitForAngularAfterNavigation } from './helpers/angular-ready';

/**
 * OpenFlange pipelines through a real local agent: the fixture owns a temporary copy of
 * `fixtures/pipelines-project` (with the checked-in Chinook SQLite file), a port, the `datatug serve`
 * child (own HOME, so pipeline datasets stay inside the temporary directory) and its teardown.
 * Run only through `datatug-app:e2e-pipelines` with DATATUG_BIN set to a CLI that serves pipelines.
 * With PIPELINES_SCREENSHOTS=<dir> a second test records the screens in light/dark, desktop/mobile.
 */
const PROJECT = 'pipelines-demo';
const PIPELINE = 'customer-emails';
const BROKEN = 'broken-emails';
const FIXTURE = join(__dirname, 'fixtures', 'pipelines-project');
const CHINOOK = join(__dirname, '../src/assets/showcase/chinook.sqlite');
const SHOTS = process.env['PIPELINES_SCREENSHOTS'];

interface Agent {
  readonly directory: string;
  readonly port: number;
  readonly token: string;
  readonly child: ChildProcess;
}

let agent: Agent | undefined;

function owned(): Agent {
  if (!agent) throw new Error('The agent of this suite did not start.');
  return agent;
}

async function freePort(): Promise<number> {
  const reservation = createServer();
  await new Promise<void>((resolve) =>
    reservation.listen(0, '127.0.0.1', resolve),
  );
  const address = reservation.address();
  if (!address || typeof address === 'string')
    throw new Error('No fixture port.');
  await new Promise<void>((resolve) => reservation.close(() => resolve()));
  return address.port;
}

async function startAgent(): Promise<Agent> {
  const binary = process.env['DATATUG_BIN'];
  if (!binary) throw new Error('Set DATATUG_BIN to a CLI that serves pipelines.');
  const directory = mkdtempSync(join(tmpdir(), 'datatug-pipelines-e2e-'));
  const project = join(directory, 'project');
  cpSync(FIXTURE, project, { recursive: true });
  cpSync(CHINOOK, join(directory, 'chinook.sqlite'));
  const catalog = join(
    project,
    'environments/local/catalogs/chinook-local/chinook-local.db.json',
  );
  writeFileSync(
    catalog,
    readFileSync(catalog, 'utf8').replace(
      '__CHINOOK__',
      join(directory, 'chinook.sqlite'),
    ),
  );
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: project, stdio: 'ignore' });
  git('init', '-b', 'main');
  git('config', 'user.name', 'Pipelines acceptance');
  git('config', 'user.email', 'pipelines-acceptance@example.invalid');
  git('add', '-A');
  git('commit', '-m', 'test: seed disposable pipelines project');
  mkdirSync(join(directory, 'home'));
  const port = await freePort();
  const child = spawn(
    binary,
    [
      'serve',
      '--project',
      project,
      '--host',
      'localhost',
      '--port',
      String(port),
      '--as',
      'pipelines-e2e',
      '--role',
      'admin',
      '--allow-writes',
      '--idle-timeout',
      '10m',
    ],
    {
      env: {
        ...process.env,
        HOME: join(directory, 'home'),
        DATATUG_TELEMETRY: '0',
        DATATUG_DAEMON_DIR: join(directory, '.agent-state'),
      },
      // Agent output can contain bootstrap credentials; keep it out of test artifacts.
      stdio: 'ignore',
    },
  );
  const deadline = Date.now() + 30_000;
  for (;;) {
    try {
      const response = await fetch(`http://localhost:${port}/datatug/ping`);
      if (response.status === 401) break;
    } catch {
      // not listening yet
    }
    if (Date.now() > deadline || child.exitCode !== null)
      throw new Error('The owned agent did not become ready.');
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  const secret = Buffer.from(
    readFileSync(
      join(directory, '.agent-state', `access-${port}.key`),
      'utf8',
    ).trim(),
    'hex',
  );
  const token = createHmac('sha256', secret)
    .update('datatug-session-v1\0')
    .digest('base64url');
  return { directory, port, token, child };
}

async function stopAgent(current: Agent): Promise<void> {
  if (current.child.exitCode === null) {
    current.child.kill('SIGTERM');
    const ended = once(current.child, 'exit');
    const timeout = new Promise((resolve) => setTimeout(resolve, 5_000));
    await Promise.race([ended, timeout]);
    if (current.child.exitCode === null) current.child.kill('SIGKILL');
  }
  rmSync(current.directory, { recursive: true, force: true });
}

function projectRoot(current: Agent): string {
  return `/store/http-localhost:${current.port}/project/${PROJECT}`;
}

const QUERY = '?projectApi=local&branch=main';

async function signIn(page: Page, current: Agent): Promise<void> {
  await page.addInitScript(
    ({ origin, token }) =>
      localStorage.setItem(`datatug.agent-session:${origin}`, token),
    { origin: `http://localhost:${current.port}`, token: current.token },
  );
}

/** Opens a tab of the designer's dock; a click on the tab that is already open would fold the dock. */
async function openTab(designer: Locator, id: string): Promise<void> {
  const tab = designer.getByTestId(`tab-${id}`);
  if ((await tab.getAttribute('aria-selected')) !== 'true') await tab.click();
}

/** Shows a side panel of the designer (collapsed by default where the canvas needs the room). */
async function showPanel(designer: Locator, which: 'library' | 'inspector'): Promise<void> {
  const toggle = designer.getByTestId(`toggle-${which}`);
  if ((await toggle.getAttribute('aria-pressed')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
}

/** The canvas never fits below a readable zoom (90%). */
async function expectReadableZoom(designer: Locator): Promise<void> {
  const label = designer.getByTestId('canvas-zoom');
  await expect(async () => {
    expect(parseInt((await label.textContent()) ?? '0', 10)).toBeGreaterThanOrEqual(90);
  }).toPass({ timeout: 5_000 });
}

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

test.describe.serial('pipelines through a real local agent', () => {
  test.beforeAll(async () => {
    agent = await startAgent();
  });
  test.afterAll(async () => {
    if (agent) await stopAgent(agent);
    agent = undefined;
  });

  test('create, add query, map, lowercase and mask, connect, fix via hint, run, preview, keep as a dataset', async ({
    page,
  }) => {
    const current = owned();
    await signIn(page, current);
    waitForAngularAfterNavigation(page);
    const root = projectRoot(current);

    await test.step('the list is empty and offers to create a pipeline', async () => {
      await page.goto(`${root}/pipelines${QUERY}`);
      await expect(page.getByTestId('pipelines-empty')).toBeVisible({
        timeout: 30_000,
      });
      await page
        .getByTestId('new-pipeline-name')
        .locator('input')
        .fill(PIPELINE);
      await shot(page, 'journey-list-empty');
      await page.getByTestId('create-pipeline').click();
      await expect(page).toHaveURL(new RegExp(`/pipeline/${PIPELINE}`));
    });

    const designer = page.locator(
      'sneat-datatug-pipeline-designer-page.ion-page:not(.ion-page-hidden)',
    );
    const canvas = designer.locator('sneat-datatug-pipeline-canvas');
    const status = designer.getByTestId('save-status');

    const addPipe = async (search: string, ref: string, nodeId: string) => {
      const box = designer.getByTestId('pipe-search');
      await box.fill(search);
      const item = designer.getByTestId(`pipe-${ref}`);
      await item.focus();
      await page.keyboard.press('Enter');
      await expect(canvas.getByTestId(`pipeline-node-${nodeId}`)).toBeVisible();
    };
    /** Connects two ports with the keyboard: focus pans the canvas to a port, Enter starts and ends. */
    const connect = async (from: string, to: string) => {
      await canvas.getByTestId(`port-${from}`).focus();
      await page.keyboard.press('Enter');
      await canvas.getByTestId(`port-${to}`).focus();
      await page.keyboard.press('Enter');
    };
    const param = (name: string) =>
      designer
        .getByTestId(`param-${name}`)
        .locator('input[type="text"], textarea')
        .first();

    await test.step('a pipe that needs a permission says why and how to allow it', async () => {
      await expect(canvas).toBeVisible({ timeout: 30_000 });
      await showPanel(designer, 'library');
      await showPanel(designer, 'inspector');
      await designer.getByTestId('pipe-search').fill('domain');
      const row = designer
        .getByTestId('pipe-../../pipes/email-domain')
        .locator('xpath=..');
      await expect(row).toContainText('has not allowed it');
      await expect(
        row.getByRole('button', {
          name: 'Copy --allow-pipes=python:pipes/email-domain',
        }),
      ).toBeVisible();
    });

    await test.step('add a saved query, a map, lowercase and mask', async () => {
      await addPipe('query', 'builtin:datatug/query', 'query');
      const source = designer.getByTestId('query-source');
      await expect(source).toBeVisible();
      await source.getByTestId('query-select').selectOption('customers/all-customers');
      await addPipe('map', 'std:map', 'map');
      await param('expr').fill('item["Email"]');
      await addPipe('lowercase', '../../pipes/lowercase', 'lowercase');
      await addPipe('mask', '../../pipes/mask-email', 'mask-email');
    });

    await test.step('connect output to input', async () => {
      await canvas.getByTestId('canvas-fit').click();
      await expectReadableZoom(designer);
      await shot(page, 'journey-designer-added');
      await connect('query-outputs-records', 'map-inputs-in');
      await connect('map-outputs-out', 'lowercase-inputs-text');
      await connect('lowercase-outputs-text', 'mask-email-inputs-email');
      await expect(canvas.locator('path.edge[data-testid^="edge-"]')).toHaveCount(3);
      await expect(status).toContainText('Draft');
    });

    await test.step('a strict save is refused while a problem remains, and the edits stay', async () => {
      await openTab(designer, 'problems');
      const problem = designer
        .getByTestId('problem')
        .filter({ hasText: 'required output `email` of node `mask-email`' });
      await expect(problem).toBeVisible({ timeout: 15_000 });
      await designer.getByTestId('save').click();
      await expect(status).toHaveText(/Draft — 1 problem/);
      await expect(canvas.getByTestId('pipeline-node-mask-email')).toBeVisible();
      await shot(page, 'journey-problems');
    });

    await test.step('fix it with one click: keep the masked e-mails as a dataset', async () => {
      await designer
        .getByTestId('problem')
        .filter({ hasText: 'required output `email` of node `mask-email`' })
        .getByRole('button', { name: 'Keep as dataset' })
        .click();
      await expect(canvas.getByTestId('pipeline-node-keep-mask-email')).toBeVisible();
      await expect(designer.getByTestId('no-problems')).toBeVisible({ timeout: 15_000 });
      await designer.getByTestId('save').click();
      await expect(status).toHaveText('Saved', { timeout: 15_000 });
      // The panels stay as the user left them (open), though this narrow designer would start without them.
      await page.reload();
      await expect(canvas.getByTestId('pipeline-node-mask-email')).toBeVisible({ timeout: 30_000 });
      await expect(designer.getByTestId('toggle-library')).toHaveAttribute('aria-pressed', 'true');
      await expect(designer.getByTestId('toggle-inspector')).toHaveAttribute('aria-pressed', 'true');
      await expectReadableZoom(designer);
      // Where the graph does not fit at a readable zoom it scrolls: focus brings the node into view.
      await canvas.getByTestId('pipeline-node-mask-email').focus();
      await page.keyboard.press('Enter');
      await shot(page, 'journey-designer');
    });

    await test.step('run it and follow the nodes', async () => {
      await designer.getByTestId('open-run').click();
      await designer.getByTestId('run-start').click();
      const run = designer.getByTestId('run-status');
      await expect(run).toHaveAttribute('data-state', 'completed', {
        timeout: 60_000,
      });
      await expect(
        canvas.getByTestId('pipeline-node-mask-email'),
      ).toHaveAttribute('data-run', 'completed');
      await shot(page, 'journey-run');
    });

    await test.step('preview what the mask wrote', async () => {
      await designer.getByTestId('preview-mask-email-email').click();
      const preview = designer.locator('sneat-datatug-port-preview');
      await expect(preview.getByTestId('preview-count')).toBeVisible({
        timeout: 15_000,
      });
      await expect(preview).toContainText('*');
      await expect(preview).toContainText('@');
      await shot(page, 'journey-preview');
    });

    await test.step('the dataset is listed with its provenance and rows', async () => {
      await page.goto(`${root}/pipeline-datasets${QUERY}`);
      const datasets = page.locator(
        'sneat-datatug-pipeline-datasets-page.ion-page:not(.ion-page-hidden)',
      );
      const row = datasets.getByTestId('dataset-mask-email-email');
      await expect(row).toBeVisible({ timeout: 30_000 });
      await expect(row.getByTestId('provenance')).toContainText(PIPELINE);
      await row.getByTestId('dataset-rows').click();
      await expect(datasets.getByTestId('dataset-rows-count')).toBeVisible({
        timeout: 15_000,
      });
      await shot(page, 'journey-datasets');
    });

    await test.step('the list shows the pipeline as ready', async () => {
      await page.goto(`${root}/pipelines${QUERY}`);
      const row = page.getByTestId(`pipeline-row-${PIPELINE}`);
      await expect(row.getByTestId('validity')).toHaveText('Ready', {
        timeout: 30_000,
      });
      await shot(page, 'journey-list');
    });

    await test.step('rename and delete from the list, without opening the pipeline', async () => {
      const created = await fetch(
        `http://localhost:${current.port}/datatug/pipelines/scratch?project=${PROJECT}`,
        {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${current.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ draft: true, document: { nodes: [] } }),
        },
      );
      expect(created.status).toBe(200);
      await page.reload();
      const scratch = page.getByTestId('pipeline-row-scratch');
      await expect(scratch.getByTestId('validity')).toHaveText('Draft', {
        timeout: 30_000,
      });
      await scratch.getByTestId('rename').click();
      await scratch.getByTestId('rename-input').locator('input').fill('scratch-two');
      await scratch.getByTestId('rename-confirm').click();
      const renamed = page.getByTestId('pipeline-row-scratch-two');
      await expect(renamed).toBeVisible();
      await expect(page).toHaveURL(/\/pipelines\?/);
      await renamed.getByTestId('delete').click();
      await renamed.getByTestId('delete-confirm').click();
      await expect(renamed).toHaveCount(0);
      await expect(page.getByTestId(`pipeline-row-${PIPELINE}`)).toBeVisible();
    });

    const putEmpty = (id: string) =>
      fetch(`http://localhost:${current.port}/datatug/pipelines/${id}?project=${PROJECT}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${current.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ draft: true, document: { nodes: [] } }),
      });

    await test.step('create and rename never overwrite a pipeline the list did not know of', async () => {
      // Another client writes these after the list was read.
      expect((await putEmpty('taken')).status).toBe(200);
      await page.getByTestId('new-pipeline-name').locator('input').fill('taken');
      await page.getByTestId('create-pipeline').click();
      await expect(page.getByTestId('create-error')).toContainText(/A pipeline named "?taken"? already exists/);
      await expect(page).toHaveURL(/\/pipelines\?/);
      const taken = page.getByTestId('pipeline-row-taken');
      await expect(taken).toBeVisible();
      expect((await putEmpty('other')).status).toBe(200);
      await taken.getByTestId('rename').click();
      await taken.getByTestId('rename-input').locator('input').fill('other');
      await taken.getByTestId('rename-confirm').click();
      await expect(taken).toContainText('A pipeline named other already exists; nothing was renamed.');
      await expect(taken).toBeVisible();
    });

    await test.step('an edit made just before leaving the designer is kept', async () => {
      await page.goto(`${root}/pipeline/${PIPELINE}${QUERY}`);
      const node = canvas.getByTestId('pipeline-node-mask-email');
      await expect(node).toBeVisible({ timeout: 30_000 });
      await node.focus();
      await page.keyboard.press('Enter');
      await param('character').fill('#');
      // Back to the list at once, well inside the autosave's debounce.
      await designer.locator('ion-back-button').click();
      await expect(page).toHaveURL(/\/pipelines\?/);
      const kept = await fetch(
        `http://localhost:${current.port}/datatug/pipelines/${PIPELINE}?project=${PROJECT}`,
        { headers: { Authorization: `Bearer ${current.token}` } },
      ).then((response) => response.json() as Promise<{ yaml: string }>);
      expect(kept.yaml).toMatch(/character: ["']?#/);
    });
  });

  test('screens in light and dark, desktop and mobile', async ({ browser }) => {
    test.skip(!SHOTS, 'Set PIPELINES_SCREENSHOTS to record the screens.');
    const current = owned();
    const root = projectRoot(current);
    // A draft with a mistyped source: its findings, markers and one-click fixes are what the problems shots show.
    const saved = await fetch(
      `http://localhost:${current.port}/datatug/pipelines/${BROKEN}?project=${PROJECT}`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${current.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          draft: true,
          document: {
            nodes: [
              { id: 'customers', pipe: 'builtin:datatug/query', parameters: { query: 'customers/all-customers' } },
              { id: 'emails', pipe: 'std:map', inputs: { in: ['customers.outputs.records'] }, parameters: { expr: 'item["Email"]' } },
              { id: 'lowercase', pipe: '../../pipes/lowercase', inputs: { text: ['emails.outputs.out'] } },
              { id: 'mask', pipe: '../../pipes/mask-email', inputs: { email: ['lowercase.outputs.txt'] } },
            ],
          },
        }),
      },
    );
    expect(saved.status).toBe(200);
    for (const device of ['desktop', 'mobile'] as const)
      for (const scheme of ['light', 'dark'] as const) {
        const context = await browser.newContext({
          viewport:
            device === 'mobile'
              ? { width: 390, height: 844 }
              : { width: 1440, height: 900 },
          isMobile: device === 'mobile',
          hasTouch: device === 'mobile',
          colorScheme: scheme,
        });
        const page = await context.newPage();
        await signIn(page, current);
        waitForAngularAfterNavigation(page);
        const name = (screen: string) => `${screen}-${device}-${scheme}`;
        await page.goto(`${root}/pipelines${QUERY}`);
        await expect(page.getByTestId(`pipeline-row-${PIPELINE}`)).toBeVisible({
          timeout: 30_000,
        });
        await shot(page, name('list'));

        await page.goto(`${root}/pipeline/${PIPELINE}${QUERY}`);
        const designer = page.locator(
          'sneat-datatug-pipeline-designer-page.ion-page:not(.ion-page-hidden)',
        );
        const canvas = designer.locator('sneat-datatug-pipeline-canvas');
        await expect(canvas.getByTestId('pipeline-node-mask-email')).toBeVisible({
          timeout: 30_000,
        });
        await expectReadableZoom(designer);
        await shot(page, name('designer'));
        // Select with the keyboard: focus pans the canvas to the node, Enter selects it.
        await canvas.getByTestId('pipeline-node-mask-email').focus();
        await page.keyboard.press('Enter');
        // A drawer has slid in when it no longer carries a transform.
        const settled = (side: 'lib' | 'insp') =>
          expect(designer.locator(`aside.${side}`)).toHaveCSS('transform', 'none');
        await designer.getByTestId('toggle-inspector').click();
        if (device === 'mobile') await settled('insp');
        await shot(page, name('inspector'));
        await designer.getByTestId('toggle-inspector').click();
        await designer.getByTestId('toggle-library').click();
        if (device === 'mobile') await settled('lib');
        await designer.getByTestId('pipe-search').fill('domain');
        await shot(page, name('library'));
        await designer.getByTestId('toggle-library').click();
        await openTab(designer, 'yaml');
        await shot(page, name('yaml'));

        await page.goto(`${root}/pipeline/${BROKEN}${QUERY}`);
        await expect(
          designer.getByTestId('problem').filter({ hasText: 'txt' }),
        ).toHaveCount(1, { timeout: 30_000 });
        await openTab(designer, 'problems');
        await expect(designer.getByTestId('save-status')).toContainText('Draft');
        await shot(page, name('problems'));
        await page.goto(`${root}/pipeline/${PIPELINE}${QUERY}`);
        await expect(canvas.getByTestId('pipeline-node-mask-email')).toBeVisible({
          timeout: 30_000,
        });
        await openTab(designer, 'run');
        await designer.getByTestId('run-start').click();
        await expect(designer.getByTestId('run-status')).toHaveAttribute(
          'data-state',
          'completed',
          { timeout: 60_000 },
        );
        await shot(page, name('run'));

        await page.goto(`${root}/pipeline-datasets${QUERY}`);
        const datasets = page.locator(
          'sneat-datatug-pipeline-datasets-page.ion-page:not(.ion-page-hidden)',
        );
        await datasets
          .getByTestId('dataset-mask-email-email')
          .getByTestId('dataset-rows')
          .click();
        await expect(datasets.getByTestId('dataset-rows-count')).toBeVisible({
          timeout: 15_000,
        });
        await shot(page, name('datasets'));
        await context.close();
      }
  });
});
