import { waitForAngularRoot } from './helpers/app-readiness';
import type { Page } from '@playwright/test';
import { expect, test } from './helpers/demodb-guard';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installFakeGithub } from './helpers/fake-github';
import { installPinnedChinookSqlite } from './helpers/pinned-chinook-sqlite';
import { activePage } from './journey/helpers/active-page';
import { drainRoutes } from './helpers/drain-routes';

// Stop producers before removing routes; draining with wait keeps real request
// errors visible and lets the guard account for every in-flight request before
// its automatic fixture summarizes this test's counters.
test.afterEach(async ({ context }) => drainRoutes(context));

/**
 * S136 (founder ruling 2026-09-11: "Not a single page is loading from side
 * menu without error... Make sure all projects pages are loadable with
 * datatug-demo-project@datatug@demo-project-1 - test it locally and verify
 * once fixed in prod") — the GitHub-store read path, exercised against the
 * REAL github.com/api.github.com/raw.githubusercontent.com (no route
 * interception, unlike `root-and-login.spec.ts`'s agent-mocking suite):
 * `GithubProjectReaderService` and the per-domain services that switch on
 * store type are the thing under test here, not a stub.
 *
 * Set `DATATUG_E2E_OFFLINE=1` to skip this file (e.g. a sandboxed/offline
 * CI run) — by default it RUNS, per the brief ("mark it so CI can skip it
 * only when explicitly offline").
 *
 * Two menu items are deliberately NOT exercised here, both for reasons that
 * apply to EVERY store, not just GitHub:
 *  - "Overview" (`project-menu-top.component.ts`'s own `path: 'overview'`)
 *    has no matching route in `datatug-routing-proj.ts` at all yet — a
 *    separate, in-flight fix (lane S135, this task's own coordination
 *    note), not a GitHub-store gap.
 *  - "Tags"/"Widgets" (and DB models/Resources/Diff) are feature-flagged
 *    off site-wide (`ENABLE_EMPTY_SHELL_PAGES = false`,
 *    `core/feature-flags.ts`): their routes are left out of
 *    `datatugProjectRoutes` entirely while the flag is off, so there is no
 *    menu entry and nothing to click into for ANY store. Both page
 *    components are a bare static `<ion-content>` with no data-fetch code
 *    at all (confirmed by reading them), so once the flag is on they need
 *    no GitHub-specific work.
 */
/**
 * `DATATUG_E2E_GITHUB_FAKE=<a checkout of datatug/datatug-demo-project>` serves that checkout in place of the three
 * hosts (see `helpers/fake-github.ts`): no network, no share of the 60 anonymous API requests an hour. Unset, this
 * file talks to the real GitHub, as it always did. CI checks out the current canonical commit, verifies its live
 * commit/tree/raw contracts, then uses that checkout for these browser journeys and request-budget assertions.
 */
const GITHUB_FAKE_DIR = process.env['DATATUG_E2E_GITHUB_FAKE'];

/** The Meanings row of a project entity file (not a bare meaning definition from another graph of the same name). */
const entityFileRow = (page: Page, name: string) =>
  activePage(page)
    .getByTestId('meaning-row')
    .and(activePage(page).locator('[data-source="entity-file"], [data-source="both"]'))
    .filter({ has: page.locator('strong', { hasText: new RegExp(`^${name}$`) }) });

const projectOverviewButton = (page: Page, name: string) =>
  activePage(page)
    .getByRole('tablist', { name: 'Project overview sections' })
    .locator('ion-segment-button')
    .filter({ hasText: new RegExp(`^\\s*${name}`) });

test.skip(
  process.env['DATATUG_E2E_OFFLINE'] === '1' && !GITHUB_FAKE_DIR,
  'requires network access to github.com/api.github.com/raw.githubusercontent.com — set DATATUG_E2E_OFFLINE=1 to skip',
);

test.beforeEach(async ({ context }) => {
  if (GITHUB_FAKE_DIR) await installPinnedChinookSqlite(context, GITHUB_FAKE_DIR);
});

const PROJECT_ID = 'datatug-demo-project@datatug@demo-project-1';
// G-A1c (design `demo-as-github-project.md` 3.1, 3.4): a GitHub project is at its short address. This project is
// `datatug/datatug-demo-project`, folder `demo-project-1`, default branch (`HEAD`); its pages follow the `/-/`
// that ends the locator. The old address of the same project, `OLD_PROJECT_URL`, keeps working.
const PROJECT_URL =
  '/project/github.com/datatug/datatug-demo-project/demo-project-1';
const PAGES_URL = `${PROJECT_URL}/-`;
const OLD_PROJECT_URL = `/store/github.com/project/${PROJECT_ID}`;

test('a Board card runs an arbitrary pinned SQLite edition with its own schema', async ({ page, context }) => {
  test.skip(!GITHUB_FAKE_DIR, 'requires the offline GitHub checkout to create a distinct edition');
  if (!GITHUB_FAKE_DIR) return;
  const scratch = mkdtempSync(join(tmpdir(), 'datatug-board-edition-'));
  try {
    const checkout = join(scratch, 'project');
    execFileSync('git', ['clone', '--local', '--quiet', GITHUB_FAKE_DIR, checkout]);
    const project = join(checkout, 'demo-project-1');
    const fixture = readFileSync(join(project, 'fixtures/federated/countries.sqlite'));
    const catalogPath = join(project, 'connections/demo-db.json');
    const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
    catalog.connections.push({
      id: 'edition-v42', title: 'Country ledger', storage: 'sqlite', environments: ['dev'],
      fixtureSha256: createHash('sha256').update(fixture).digest('hex'),
      browserFixture: { url: 'https://fixture.example/country-ledger.sqlite', bytes: fixture.byteLength },
    });
    writeFileSync(catalogPath, JSON.stringify(catalog));
    const boardPath = join(project, 'boards/board1/board.json');
    const board = JSON.parse(readFileSync(boardPath, 'utf8'));
    board.rows[0].cards[0].title = 'Country ledger';
    board.rows[0].cards[0].widget.data.sql.queryId = 'demodb/country-ledger';
    writeFileSync(boardPath, JSON.stringify(board));
    writeFileSync(join(project, 'queries/demodb/country-ledger.query.json'), JSON.stringify({
      id: 'country-ledger', title: 'Country ledger', type: 'SQL', connectionId: 'edition-v42',
      recordsets: [{ columns: [{ name: 'name', type: 'string' }, { name: 'population', type: 'integer' }] }],
    }));
    writeFileSync(join(project, 'queries/demodb/country-ledger.query.sql'),
      'SELECT name, population FROM Country ORDER BY id LIMIT 3\n');
    execFileSync('git', ['-C', checkout, 'add', '-A']);
    execFileSync('git', ['-C', checkout, '-c', 'user.name=E2E', '-c', 'user.email=e2e@example.test',
      'commit', '--quiet', '-m', 'Create arbitrary browser query fixture']);
    await installFakeGithub(page, [{ fullName: 'datatug/datatug-demo-project', dir: checkout }]);
    await context.route('https://fixture.example/country-ledger.sqlite', (route) => route.fulfill({
      body: fixture,
      contentType: 'application/octet-stream',
      headers: { 'access-control-allow-origin': '*' },
    }));
    await page.goto(PROJECT_URL);
    await page
      .locator('sneat-datatug-menu-env-selector')
      .getByRole('button', { name: 'dev', exact: true })
      .click();
    await page.locator('sneat-datatug-project-menu-top ion-item', { hasText: 'Boards' }).click();
    await page.getByRole('link', { name: 'Chinook customer insights' }).last().click();
    const card = page.locator('sneat-datatug-board-page ion-card', { hasText: 'Country ledger' });
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: 'Run on board' }).click();
    // #358 renders every browser-SQLite result in the shared result explorer, whose header reads "N rows · M columns"
    // (the board card's own "N rows returned." status is for runtimes that do not hold a browser snapshot).
    await expect(card.getByText('3 rows · 2 columns')).toBeVisible({ timeout: 25_000 });
    await expect(card.locator('table tbody')).toContainText('Alpha');
    await expect(card.locator('table tbody')).toContainText('Gamma');
    // The held result's own receipt names the edition (source = its connection id) and the exact fixture it ran on; the
    // pre-#358 "Browser SQLite snapshot (<title>)" source label no longer exists.
    await expect(card).toContainText('Sourceedition-v42');
    await expect(card).toContainText(
      `Verified SQLite snapshot · ${fixture.byteLength} bytes · SHA-256 ${createHash('sha256').update(fixture).digest('hex')}`,
    );
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

/** `ErrorLoggerService.logError()`'s own, fixed console.error prefix
 * (`@sneat/logging`'s `error-logger.service.ts`: `console.error(
 * \`ErrorLoggerService.logError: ${message}:\`, e, ...)`) — the exact signal
 * the founder's ruling means by "loading... without error": every page this
 * suite visits must never cause that call. */
const ERROR_LOGGER_PREFIX = 'ErrorLoggerService.logError:';

function installErrorLoggerWatch(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    const text = message.text();
    if (message.type() === 'error' && text.startsWith(ERROR_LOGGER_PREFIX)) {
      errors.push(text);
    }
  });
  return errors;
}

/** Read the visible source editor, including in production without Angular debug APIs. */
async function getQueryBodyText(page: Page): Promise<string> {
  const editor = activePage(page);
  await editor.getByTestId(/^workspace-(?:sql|tugql-yaml)-tab$/u).click();
  return editor.getByTestId('query-body-text').locator('.cm-content').innerText();
}

/** Every request the page makes to the three hosts a GitHub project is read from. */
function watchGithubRequests(page: Page): string[] {
  const urls: string[] = [];
  page.on('request', (request) => {
    const { hostname } = new URL(request.url());
    if (
      [
        'api.github.com',
        'raw.githubusercontent.com',
        'cdn.jsdelivr.net',
      ].includes(hostname)
    ) {
      urls.push(request.url());
    }
  });
  return urls;
}

/**
 * G-A2 (design `demo-as-github-project.md` 4.5): the requests of a cold visit and a warm one, against the real
 * GitHub. Anonymous `api.github.com` access is 60 requests per hour per address, so the budget IS the acceptance:
 * a cold visit resolves the commit (1 call) and lists the repo (1 call); every file is read at that one commit;
 * nothing else is asked of GitHub, and no mirror is used. A warm visit (same browser, within 5 minutes) asks
 * nothing of GitHub at all.
 */
test.describe('GitHub-store project — request budget (G-A2)', () => {
  // A budget overrun seen once must never pass on retry.
  test.describe.configure({ retries: 0 });

  const SHA_IN_URL =
    /^https:\/\/raw\.githubusercontent\.com\/[^/]+\/[^/]+\/([0-9a-f]{40})\//;

  async function cachedFileCount(page: Page): Promise<number> {
    return page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const open = indexedDB.open('datatug-github-files');
          open.onerror = () => resolve(0);
          open.onsuccess = () => {
            const db = open.result;
            if (!db.objectStoreNames.contains('files')) {
              db.close();
              resolve(0);
              return;
            }
            const count = db.transaction('files').objectStore('files').count();
            count.onsuccess = () => {
              db.close();
              resolve(count.result);
            };
            count.onerror = () => {
              db.close();
              resolve(0);
            };
          };
        }),
    );
  }

  test('a cold visit: 2 calls to the API and every file at one commit; a warm visit: nothing', async ({
    page,
  }) => {
    const github = watchGithubRequests(page);
    const errors = installErrorLoggerWatch(page);
    const waitForQueryCatalog = async () => {
      await projectOverviewButton(page, 'Queries').click();
      const panel = activePage(page).getByTestId('overview-queries-panel');
      // Boards and Meanings can render while the recursive query read is still
      // running. Only this ready-state filter and a real row establish that
      // the full catalog is available before we measure or reload it.
      await expect(panel.getByRole('textbox', { name: 'Filter queries', exact: true }))
        .toBeVisible({ timeout: 20_000 });
      await expect(panel.locator('sneat-datatug-query-list-item').first()).toBeVisible();
    };

    await page.goto(PROJECT_URL);
    await expect(projectOverviewButton(page, 'Boards')).toBeVisible({
      timeout: 20_000,
    });
    await waitForQueryCatalog();
    // The overview's Meanings tab lists the project's entity files from the one tree read; the Meanings page itself
    // also discovers meaning graphs in other repositories, which this request budget does not cover.
    await projectOverviewButton(page, 'Meanings').click();
    await expect(
      activePage(page).getByText('Album', { exact: true }),
    ).toBeVisible({
      timeout: 15_000,
    });

    const api = github.filter((u) => new URL(u).hostname === 'api.github.com');
    const raw = github.filter(
      (u) => new URL(u).hostname === 'raw.githubusercontent.com',
    );
    console.log(
      `cold: api.github.com=${api.length} raw=${raw.length} requests=${github.length}`,
    );
    expect(api.length).toBeLessThanOrEqual(2);
    expect(api.some((u) => u.includes('/commits/HEAD'))).toBe(true);
    expect(api.filter((u) => u.includes('/git/trees/'))).toHaveLength(1);
    expect(github.some((u) => new URL(u).hostname === 'cdn.jsdelivr.net')).toBe(false);
    expect(raw.length).toBeGreaterThan(0);
    const commits = new Set(raw.map((u) => SHA_IN_URL.exec(u)?.[1]));
    expect(commits.size).toBe(1);
    expect(commits.has(undefined)).toBe(false);
    // The listing was read at that very commit, never at a branch.
    expect(api.find((u) => u.includes('/git/trees/'))).toContain(
      `/git/trees/${[...commits][0]}?`,
    );
    // Each file at most once.
    expect(new Set(raw).size).toBe(raw.length);

    // Everything read is in the cache (the files and the listing) before the page is loaded again.
    await expect
      .poll(() => cachedFileCount(page), { timeout: 10_000 })
      .toBeGreaterThanOrEqual(raw.length + 1);

    // Warm: the same browser, a new page load, within the 5 minutes the resolved commit is remembered.
    github.length = 0;
    await page.goto(PROJECT_URL);
    await expect(projectOverviewButton(page, 'Boards')).toBeVisible({
      timeout: 20_000,
    });
    await waitForQueryCatalog();
    // The overview's Meanings tab lists the project's entity files from the one tree read; the Meanings page itself
    // also discovers meaning graphs in other repositories, which this request budget does not cover.
    await projectOverviewButton(page, 'Meanings').click();
    await expect(
      activePage(page).getByText('Album', { exact: true }),
    ).toBeVisible({
      timeout: 15_000,
    });
    console.log(`warm: requests=${github.length}`);
    expect(github).toEqual([]);

    expect(errors).toEqual([]);
  });
});

test.describe('GitHub-store project — every side-menu page loads without error', () => {
  test('project page, environments, entities, queries, boards, servers all render their real content', async ({
    page,
  }) => {
    const errors = installErrorLoggerWatch(page);
    const github = watchGithubRequests(page);

    // --- Project page ---------------------------------------------------
    await page.goto(PROJECT_URL);
    // The overview controls appear after the project context has loaded.
    await expect(projectOverviewButton(page, 'Boards')).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.locator('sneat-datatug-project-menu-top')).toBeVisible();

    // --- Boards (side-menu click) ----------------------------------------
    await page
      .locator('sneat-datatug-project-menu-top ion-item', { hasText: 'Boards' })
      .click();
    // NOT `activePage(page).getByText('Chinook customer insights')`: the project page
    // asserted above ALSO embeds a `sneat-datatug-folder` (`DatatugFolderComponent`)
    // whose own default tab is 'boards' — the SAME board title — and on
    // a slower runner (confirmed failing in CI, passing every time locally)
    // that page is still present, un-hidden, alongside the dedicated Boards
    // page once this navigates: `document.querySelectorAll('ion-router-outlet
    // > .ion-page')` shows BOTH `sneat-datatug-project` and
    // `sneat-datatug-boards` without `.ion-page-hidden` at the same time
    // (confirmed live, S136). That made a broad board-title locator
    // strict-mode-fail with 2 matches. `sneat-datatug-boards`
    // (`BoardsPageComponent`'s own selector) turns out to carry the
    // `.ion-page` class on its OWN host element, not on some wrapper around
    // it — so `activePage(page).locator('sneat-datatug-boards')` (a
    // descendant search) finds nothing (verified live, S136: 0 matches even
    // though the element is present) — the fix has to select
    // `sneat-datatug-boards` itself as (one of) the not-hidden `.ion-page`
    // elements, not search inside it.
    await expect(
      page
        .locator(
          'ion-router-outlet > sneat-datatug-boards.ion-page:not(.ion-page-hidden)',
        )
        .getByText('Chinook customer insights'),
    ).toBeVisible({ timeout: 15_000 });
    // Board detail and saved-query navigation are covered by the Boards slice.

    // --- Meanings: the one entity screen (side-menu click) -----------------
    await page
      .locator('sneat-datatug-project-menu-top ion-item', {
        hasText: 'Meanings',
      })
      .click();
    for (const entityId of [
      'Album',
      'Artist',
      'Country',
      'Customer',
      'Invoice',
      'InvoiceLine',
      'Person',
      'Track',
    ]) {
      // Other meaning graphs can name a concept the same way: pin the row backed by a project entity file.
      await expect(entityFileRow(page, entityId)).toBeVisible({
        timeout: 15_000,
      });
    }
    // A row opens its meaning; the meaning links to the project's entity definition (fields, types, preview).
    await entityFileRow(page, 'Album').click();
    await activePage(page).getByTestId('entity-file-link').click();
    await expect(activePage(page).getByRole('heading', { name: 'Title', exact: true })).toBeVisible({
      timeout: 15_000,
    });
    await expect(
      activePage(page).getByText(
        'No preview source is configured for this entity.',
      ),
    ).toBeVisible();

    // --- Environments (selector heading link) -----------------------------
    await page
      .locator('sneat-datatug-menu-env-selector')
      .getByRole('link', { name: 'Environments', exact: true })
      .click();
    const environmentRows = activePage(page).getByTestId(
      'environment-list-item',
    );
    await expect(environmentRows).toHaveCount(5, { timeout: 30_000 });
    for (const envId of ['local', 'dev', 'QA', 'UAT', 'prod']) {
      await expect(
        activePage(page).getByRole('heading', {
          name: new RegExp(`^${envId}$`, 'i'),
        }),
      ).toBeVisible({
        timeout: 30_000,
      });
    }
    await environmentRows.filter({ hasText: /\blocal\b/i }).click();
    await expect(activePage(page).getByText('sqlite3')).toBeVisible({
      timeout: 15_000,
    });
    await activePage(page).getByText('chinook-local').click();
    await expect(
      activePage(page).getByText('Album', { exact: true }),
    ).toBeVisible({
      timeout: 15_000,
    });

    // --- Servers (side-menu click) -----------------------------------------
    await page
      .locator('sneat-datatug-project-menu-top ion-item', {
        hasText: 'Servers',
      })
      .click();
    await expect(
      activePage(page).locator('ion-title', { hasText: 'Servers' }),
    ).toBeVisible({
      timeout: 15_000,
    });
    const chinookSource = activePage(page).getByTestId(
      'database-database:chinook',
    );
    await expect(chinookSource).toContainText('sqlite3', { timeout: 15_000 });
    await chinookSource
      .getByRole('button', { name: 'chinook (local)', exact: true })
      .click();
    await expect(page).toHaveURL(`${PAGES_URL}/env/local/db/chinook`);
    await expect(
      page
        .locator('sneat-datatug-env-db sneat-datatug-page-title')
        .filter({ hasText: 'chinook (local)' }),
    ).toBeVisible();

    // --- Queries (side-menu click) ------------------------------------------
    await page
      .locator('sneat-datatug-project-menu-top ion-item', {
        hasText: 'Queries',
      })
      .click();
    // The Queries page opens on the flat list; the folder tree is under "By folder".
    const byFolderSegment = activePage(page).locator(
      'ion-segment-button[value="folders"]',
    );
    await expect(byFolderSegment).toBeVisible({ timeout: 15_000 });
    await byFolderSegment.click();
    for (const folder of [
      'albums',
      'artists',
      'customers',
      'invoices',
      'reference',
      'tracks',
    ]) {
      await expect(
        activePage(page).getByText(folder, { exact: true }),
      ).toBeVisible({
        timeout: 15_000,
      });
    }

    // The whole walk of the side menu, read at ONE commit: 2 calls to the API (the commit, the listing), every
    // file once, no mirror (design 4.5). The Meanings page also discovers the meaning graphs the project points at;
    // those repositories are listed here with a cap each, so any other repository, or a fan-out, still fails.
    const repoOf = (u: string): string => {
      const url = new URL(u);
      const parts = url.pathname.split('/').filter(Boolean);
      return url.hostname === 'api.github.com'
        ? `${parts[1]}/${parts[2]}`
        : `${parts[0]}/${parts[1]}`;
    };
    const perRepo = new Map<string, { api: number; raw: number }>();
    for (const u of github) {
      const entry = perRepo.get(repoOf(u)) ?? { api: 0, raw: 0 };
      if (new URL(u).hostname === 'api.github.com') entry.api++;
      else entry.raw++;
      perRepo.set(repoOf(u), entry);
    }
    console.log(`full walk: ${JSON.stringify([...perRepo])}`);
    const caps: Record<string, { api: number; raw: number }> = {
      'datatug/datatug-demo-project': { api: 2, raw: 130 },
      'demo-db/northwind': { api: 1, raw: 5 },
      'demo-db/chinook': { api: 1, raw: 5 },
      'meaninggraph/core': { api: 1, raw: 12 },
      'meaninggraph/registry': { api: 1, raw: 5 },
      'datatug/datatug-meta-iso': { api: 1, raw: 5 },
    };
    for (const [repo, used] of perRepo) {
      const cap = caps[repo];
      expect(cap, `unexpected GitHub repository ${repo}`).toBeDefined();
      expect(used.api, `${repo} API calls`).toBeLessThanOrEqual(cap.api);
      expect(used.raw, `${repo} raw reads`).toBeLessThanOrEqual(cap.raw);
    }
    expect(perRepo.get('datatug/datatug-demo-project')?.api).toBe(2);
    const raw = github.filter(
      (u) =>
        u.startsWith('https://raw.githubusercontent.com/datatug/datatug-demo-project/'),
    );
    expect(
      github.filter((u) => u.startsWith('https://cdn.jsdelivr.net/')),
    ).toEqual([]);
    expect(new Set(raw).size).toBe(raw.length);
    expect(new Set(raw.map((u) => u.split('/')[5])).size).toBe(1);

    expect(errors).toEqual([]);
  });

  test('public demo Boards opens two saved-query cards and keeps the project context', async ({
    page,
  }) => {
    const errors = installErrorLoggerWatch(page);
    await page.goto(PROJECT_URL);
    await page
      .locator('sneat-datatug-menu-env-selector')
      .getByRole('button', { name: 'dev', exact: true })
      .click();
    await page
      .locator('sneat-datatug-project-menu-top ion-item', { hasText: 'Boards' })
      .click();

    const boardsPage = page.locator(
      'ion-router-outlet > sneat-datatug-boards.ion-page:not(.ion-page-hidden)',
    );
    await boardsPage
      .getByText('Chinook customer insights', { exact: true })
      .click();
    await expect
      .poll(() => new URL(page.url()).pathname)
      .toBe(`${PAGES_URL}/board/board1`);

    const boardPage = page.locator('sneat-datatug-board-page');
    await expect(
      boardPage.getByRole('heading', { name: 'Chinook customer insights' }),
    ).toBeVisible();
    const board = boardPage.locator('sneat-datatug-board');
    await expect(
      board.getByText('Top customer spend', { exact: true }),
    ).toBeVisible();
    await expect(
      board.getByText('Playlist composition', { exact: true }),
    ).toBeVisible();
    await expect(
      board.getByRole('link', { name: 'Open saved query' }),
    ).toHaveCount(2);

    const topSpendCard = board.locator('ion-card', {
      hasText: 'Top customer spend',
    });
    // The live demo uses chart cards backed by the same saved query; older
    // pinned fixtures use query cards. Both actions must execute that source.
    await topSpendCard.getByRole('button', { name: /^Run (?:on board|chart)(?: ·|$)/u }).click();
    await expect(topSpendCard).toContainText('Environment: dev');
    await expect(topSpendCard.getByText(/\d+ rows · \d+ columns/)).toBeVisible({
      timeout: 25_000,
    });
    await expect(topSpendCard.locator('table tbody tr').first()).toBeVisible();
    await boardPage.getByRole('button', { name: 'Add to favorites' }).click();
    await expect(
      boardPage.getByRole('button', { name: 'Remove from favorites' }),
    ).toBeVisible();
    await page
      .locator('sneat-datatug-project-menu-top ion-item', { hasText: 'Boards' })
      .click();
    const reopenedBoards = page.locator(
      'ion-router-outlet > sneat-datatug-boards.ion-page:not(.ion-page-hidden)',
    );
    await expect(
      reopenedBoards.getByRole('region', { name: 'Favorite boards' }),
    ).toBeVisible();
    await reopenedBoards
      .getByRole('region', { name: 'Favorite boards' })
      .getByRole('link', { name: 'Chinook customer insights' })
      .click();
    await expect(
      page
        .locator('sneat-datatug-board-page.ion-page:not(.ion-page-hidden)')
        .getByText('Last selected from this board in this browser'),
    ).toBeVisible();

    await board
      .locator('ion-card', { hasText: 'Top customer spend' })
      .getByRole('link', { name: 'Open saved query' })
      .click();
    await expect
      .poll(() => new URL(page.url()).pathname)
      .toBe(`${PAGES_URL}/query/demodb%2Fchinook-top-customer-spend`);
    expect(new URL(page.url()).searchParams.get('id')).toBe(
      'demodb/chinook-top-customer-spend',
    );
    expect(new URL(page.url()).searchParams.get('env')).toBe('dev');
    await expect(
      page.locator('sneat-datatug-sql-editor .query-page-title'),
    ).toContainText('Top Customer Spend', { timeout: 20_000 });
    expect(errors).toEqual([]);
  });

  /**
   * Demo walk item 2 (2026-10-23): opening a query that needs an agent (`albums/albums_by_title`) or an HTTP query
   * wrote `sessionStorage["datatug:lastEnv:…"] = "local"`, and every browser-SQLite query in the tab then failed with
   * "The selected connection is unavailable in this environment". Viewing a query must not remember an environment
   * the visitor never chose, and a remembered one the query cannot use must not break it.
   */
  test('viewing agent and HTTP queries never poisons the environment of a browser-SQLite query', async ({ page }) => {
    test.setTimeout(120_000);
    const errors = installErrorLoggerWatch(page);
    const lastEnvKey = `datatug:lastEnv:github.com:${PROJECT_ID}`;
    const openQuery = async (id: string, title: RegExp) => {
      await page.goto(`${PAGES_URL}/query/${encodeURIComponent(id)}?id=${encodeURIComponent(id)}`);
      await expect(page.locator('sneat-datatug-sql-editor .query-page-title')).toContainText(title, { timeout: 20_000 });
    };
    const runBrowserQuery = async () => {
      const run = page.getByTestId('workspace-run');
      await expect(run).toBeVisible();
      await run.click();
      // Ionic keeps earlier query pages in the DOM, hidden: only the visible page's Results count.
      const results = page.getByRole('region', { name: 'Results' }).filter({ visible: true });
      await expect(results.getByText(/^\s*\d+ rows\s*$/).first()).toBeVisible({ timeout: 25_000 });
      await expect(page.getByText('unavailable in this environment')).toHaveCount(0);
    };

    await openQuery('albums/albums_by_title', /album/i);
    await openQuery('reference/currency-rate-on-date', /currency/i);
    expect(await page.evaluate((key) => sessionStorage.getItem(key), lastEnvKey)).toBeNull();

    await openQuery('northwind/orders-by-customer', /orders/i);
    await runBrowserQuery();

    // A tab that already remembers an environment this connection does not serve still runs the pinned fixture.
    await page.evaluate((key) => sessionStorage.setItem(key, 'local'), lastEnvKey);
    await openQuery('demodb/chinook-top-customer-spend', /Top Customer Spend/);
    await runBrowserQuery();
    expect(errors).toEqual([]);
  });

  /**
   * S163 — founder-reported follow-ups (2): the Queries page's "Personal"
   * and "Shared" tabs listed the exact same shared folder tree on a
   * GitHub-store project (`QueriesService.getQueriesFolder()` used to
   * ignore `rootFolder` entirely there); (4): every project page logged
   * `ErrorLoggerService.logError: Failed to watch folder "~" of project …
   * at store github.com: not implemented … /folders/~`
   * (`DatatugFolderComponent`, rendered on the project page itself).
   *
   * This test covers BOTH: the project page load (follow-up 4's own folder
   * watch) and a direct `?tab=personal` navigation (follow-up 2's own
   * personal-vs-shared split) — asserting zero `ErrorLoggerService.logError`
   * console entries across both, and that the Personal tab shows its own
   * friendly, GitHub-specific empty-state message rather than the Shared
   * tab's real folder names (`albums`/`artists`/etc., asserted by the
   * combined test above for the Shared tab already showing those for real).
   */
  test('project page loads with no folder-watch error, and the Personal tab shows its own empty state (not the Shared tree)', async ({
    page,
  }) => {
    const errors = installErrorLoggerWatch(page);

    // --- Project page (DatatugFolderComponent's own root-folder watch) -----
    await page.goto(PROJECT_URL);
    await expect(projectOverviewButton(page, 'Boards')).toBeVisible({
      timeout: 20_000,
    });

    // --- Queries page, direct ?tab=personal navigation ----------------------
    await page.goto(`${PAGES_URL}/queries?tab=personal`);
    // Personal queries are now real full-query copies persisted on this device.
    await expect(
      activePage(page).locator('input[placeholder="Filter"]'),
    ).toBeVisible({ timeout: 15_000 });
    await expect(
      activePage(page).getByText('personal queries need a DataTug agent', {
        exact: false,
      }),
    ).not.toBeVisible();
    // The Personal tab must NOT fall back to the Shared tab's real folder
    // tree (the exact bug this follow-up fixes).
    for (const folder of [
      'albums',
      'artists',
      'customers',
      'invoices',
      'reference',
      'tracks',
    ]) {
      await expect(
        activePage(page).getByText(folder, { exact: true }),
      ).not.toBeVisible();
    }

    expect(errors).toEqual([]);
  });

  test('a saved TugQL query page shows its definition and body', async ({
    page,
  }) => {
    const errors = installErrorLoggerWatch(page);

    // Deliberately NOT `page.goto('${PROJECT_URL}/query/...')`:
    // `query-page.component.ts`'s `trackQueryParams()` reads the query
    // param `?id=`, which only `DatatugNavService.goQuery()` (the in-app
    // click path, used below) ever sets — together with router `state` the
    // component also reads. A direct URL nav leaves `queryId` empty and the
    // page never loads the query (confirmed live, S136; pre-existing,
    // applies to every store, not GitHub-specific — out of this task's own
    // fix scope). Clicking through from the Queries folder page is how a
    // real user actually reaches this page, and is what every other page in
    // this suite already does.
    await page.goto(PROJECT_URL);
    await page
      .locator('sneat-datatug-project-menu-top ion-item', {
        hasText: 'Queries',
      })
      .click();
    await expect(page).toHaveURL(`${PAGES_URL}/queries`);
    // The flat "All" list is the default; the folder tree is under "By folder".
    await activePage(page)
      .locator('ion-segment-button[value="folders"]')
      .click();
    await activePage(page).getByText('customers', { exact: true }).click();
    await activePage(page)
      .locator('ion-item', { hasText: 'Customer invoices' })
      .locator('.query-row-main')
      .click();
    await expect(page.locator('ion-modal#project-fork-dialog')).toHaveCount(0);

    // The one page header (its h1) carries the selected query's title; the title input only appears for a new
    // query (one header, #513).
    await expect(
      activePage(page).getByRole('heading', { level: 1 }),
    ).toHaveText('Customer invoices', { timeout: 20_000 });
    // The query BODY (from the .query.tugql.yaml sidecar file) — proves get_query's
    // GitHub equivalent actually read the file content, not just the
    // definition JSON (which never carries `text` for the folder-list view).
    // Read the source tab rather than Angular debug state, so production is covered too.
    await expect
      .poll(() => getQueryBodyText(page), { timeout: 15_000 })
      .toMatch(/from:/);
    // NOT exercising the "Run" button on this particular query: it declares
    // a required `Customer.ID` parameter with no value supplied, so `[disabled]`
    // on the button is `true` regardless of store type — a correct, unrelated
    // validation gate, not something this task's read-only-GitHub guard
    // should (or could) override. The next test, `Albums by title`, has no
    // required parameters and exercises the friendly-Run-message path
    // instead.

    expect(errors).toEqual([]);
  });

  test('a legacy-shaped query (no "id"/"type" field, discovered by directory listing only) still loads', async ({
    page,
  }) => {
    const errors = installErrorLoggerWatch(page);

    // Click-through, not `page.goto()` — see the previous test's own doc
    // comment for why.
    await page.goto(PROJECT_URL);
    await page
      .locator('sneat-datatug-project-menu-top ion-item', {
        hasText: 'Queries',
      })
      .click();
    await activePage(page)
      .locator('ion-segment-button[value="folders"]')
      .click();
    await activePage(page).getByText('albums', { exact: true }).click();
    await activePage(page)
      .locator('ion-item', { hasText: 'Albums by title' })
      .locator('.query-row-main')
      .click();
    await expect(page.locator('ion-modal#project-fork-dialog')).toHaveCount(0);

    // See the previous test's own doc comment: the title is the page header's h1.
    await expect(
      activePage(page).getByRole('heading', { level: 1 }),
    ).toHaveText('Albums by title', { timeout: 20_000 });
    // The visible source must contain the body loaded from the SQL sidecar.
    await expect
      .poll(() => getQueryBodyText(page), { timeout: 15_000 })
      .toMatch(/SELECT/);

    // Both of this query's own parameters are optional (no value required),
    // so — unlike the TugQL query in the previous test — "Run" is enabled and
    // reachable here: deliverable 2, "an explicit, friendly notice [that
    // running a query needs a DataTug agent], not a thrown error" for a
    // read-only GitHub-store project.
    // Anchored: the query's connection now shows the "Execution runtime" select, whose name also contains "run".
    await activePage(page).getByRole('button', { name: /^run\b/i }).click();
    // The pinned checkout's query needs an agent (the friendly notice); the live demo project's current revision
    // declares a browser projection, so the same Run shows rows (live or its recorded snapshot). Either is a
    // non-error Run.
    await expect(
      activePage(page)
        .getByText(/datatug serve --project/)
        .or(
          page
            .getByLabel('Result pages')
            .filter({ hasText: /Rows 1–\d+\s+of \d+/ }),
        ),
    ).toBeVisible({ timeout: 10_000 });

    // The friendly Run message is not itself an ErrorLoggerService.logError
    // call — asserted the same way as the main journey test.
    expect(errors).toEqual([]);
  });

  /**
   * S155 — founder ruling 2026-09-10, verbatim: "Query page does not show
   * query text and linked entities/collections" — reported against exactly
   * this URL. Deliberately a direct `page.goto()`, unlike every other
   * query-page test above (see their own doc comments on why click-through
   * was used instead): a fresh, un-navigated browser tab pointed straight at
   * the founder's own URL is the actual reproduction, not an in-app click.
   * Live investigation (this task) found `queryState.request.text`/`.def`
   * were already loading correctly (`GithubProjectReaderService.getQuery()`
   * / `QueriesService.getQuery()` — unchanged by this task, see
   * `github-project-reader.service.spec.ts`'s own `getQuery` coverage and
   * `queries.service.spec.ts`'s new GitHub-store describe block) — the query
   * page template itself never rendered any of it (no SQL/TugQL body editor
   * at all, no "linked entities" section anywhere), AND a separate ordering
   * bug in `trackQueryParams()` (processed `env=` before `id=`) threw a
   * user-visible "Something went wrong: An attempt to set unknown env as an
   * active one: local" toast on this exact URL every time. Both fixed in
   * `query-page.component.ts`/`.html` (that task). This read-only regression
   * proves the real source loads on the cold URL, while source inventory is
   * explicitly unavailable without trustworthy structural or catalog data.
   */
  test("the founder's own reported URL — direct navigation to a legacy SQL query shows its editable source and honest source availability", async ({
    page,
  }) => {
    const errors = installErrorLoggerWatch(page);

    await page.goto(
      `${PAGES_URL}/query/artists%2Fartists_with_albums?id=artists%2Fartists_with_albums&editor=text&env=local`,
    );

    // Query text — `artists_with_albums.sql`'s real body (no store menu
    // click involved, this is a cold navigation straight to the query).
    const bodyText = page.getByRole('textbox', { name: 'SQL query' });
    await expect(bodyText).toBeVisible({ timeout: 20_000 });
    await expect(bodyText).toContainText('FROM Artist');

    // The complex SQL has no authoritative source inventory. A display-text
    // FROM/JOIN scan must not be presented as catalog-confirmed source facts.
    // A saved query shows Sources under More, until it is opened.
    await page.getByTestId('workspace-more-tab').click();
    await page.getByTestId('workspace-more-sources').click();
    await expect(page.getByTestId('workspace-sources-panel')).toContainText(
      'Authoritative source inventory is unavailable',
    );

    expect(errors).toEqual([]);
  });

  /**
   * S158 — founder report 2026-09-10, production build ed66c71: loading the
   * founder's exact URL (the test just above) logged `NG04002: Cannot match
   * any routes` three times and the app ended on `/` with an empty router
   * outlet. Investigation (this task) found the actual request Angular's
   * router sees is NOT `%2F`-encoded: this app's own Cloudflare Workers
   * Assets config (`wrangler.jsonc`, `not_found_handling:
   * "single-page-application"`, unchanged since 2026-06-08, long before
   * this bug was ever reported) 307-redirects a cold top-level navigation
   * to such a URL, decoding `%2F` back into a literal `/` in the process —
   * confirmed live both via `wrangler dev` + `curl -v` against this repo's
   * own build (`Location: .../query/artists/artists_with_albums`, no
   * `%2F`) and via a direct request to https://datatug.app. So the id ends
   * up split across TWO real path segments by the time the SPA's router
   * sees it, not preserved as one `%2F`-encoded segment the way the test
   * above (and every in-app "open query" click, which never round-trips
   * through a redirect at all) sees it. `query/:queryId` (exactly one
   * param segment, the pre-existing route) never matched that shape; the
   * fix widens it to a literal `'query'` segment with a wildcard child
   * (`datatug-routing-proj.ts`), matching 1..N trailing segments. This
   * test reproduces the REAL failure mode directly — a `page.goto()` to
   * the id ALREADY split into two segments, the exact shape the redirect
   * produces — without needing a redirect-capable server in this suite.
   */
  test("a direct navigation to a folder-qualified query id already split across two real path segments (the shape this app's own Cloudflare redirect produces) still loads the query page, not NG04002", async ({
    page,
  }) => {
    const errors = installErrorLoggerWatch(page);
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') {
        consoleErrors.push(message.text());
      }
    });

    await page.goto(
      `${PAGES_URL}/query/artists/artists_with_albums?id=artists%2Fartists_with_albums&editor=text&env=local`,
    );

    // The page-title component's own "{Page title} @ {Project title}"
    // header (sneat-datatug-page-title.component.ts) — proves the route
    // actually activated QueryPageComponent inside the real project
    // context, not just that *something* rendered.
    const pageTitle = page.locator('sneat-datatug-page-title');
    await expect(pageTitle).toContainText('Artists with albums', {
      timeout: 20_000,
    });
    await expect(pageTitle).toContainText('DataTug Demo Project');

    const bodyText = page.getByRole('textbox', { name: 'SQL query' });
    await expect(bodyText).toBeVisible({ timeout: 20_000 });
    await expect(bodyText).toContainText('FROM Artist');

    expect(errors).toEqual([]);
    // NG04002 surfaces as Angular's own internal `console.error`, not
    // through `ErrorLoggerService.logError` (the `errors` watch above) —
    // check for it directly.
    expect(consoleErrors.filter((text) => text.includes('NG04002'))).toEqual(
      [],
    );
    // The founder's own report: the app ending up on the bare "/" store
    // route with an empty outlet, not on the query page at all.
    expect(new URL(page.url()).pathname).toContain('/query/');
  });

  /**
   * S160 — NG04002, 100% reproducible on every store/project (founder
   * report, 2026-09-10): the `'servers'` route was a bare `loadComponent`
   * leaf with no child route at all for `ServersPageComponent.goDbServer()`'s
   * own navigation to `servers/db/:dbDriver/:dbServerId` — clicking any DB
   * server row threw `NG04002: Cannot match any routes`. Fixed by switching
   * `'servers'` to `loadChildren` into the (previously dead-code)
   * `ServersPageRoutingModule`, correcting `goDbServer()`'s target array to
   * the real `/store/:storeId/project/:projectId/servers/db/...` shape, and
   * fixing `getDbServerFromId()`'s `port: +v[0]` off-by-one (it read the
   * HOST segment, always `NaN`, instead of `v[1]`, the port segment) so a
   * server's own Port row can actually render.
   *
   * Exercise an explicitly hosted project server: hostless SQLite catalog
   * declarations now navigate to catalogs through the generic source list.
   */
  test('clicking a DB server row on the Servers page opens its detail page, not NG04002 (S160)', async ({
    page,
  }) => {
    const errors = installErrorLoggerWatch(page);
    const consoleErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') {
        consoleErrors.push(message.text());
      }
    });

    const scratch = mkdtempSync(join(tmpdir(), 'datatug-hosted-server-'));
    try {
      const project = join(scratch, 'demo-project-1');
      const environment = join(project, 'environments/local');
      mkdirSync(environment, { recursive: true });
      writeFileSync(
        join(project, 'datatug-project.json'),
        JSON.stringify({
          id: 'datatug-demo-project',
          title: 'DataTug Demo Project',
          environments: [{ id: 'local' }],
        }),
      );
      writeFileSync(
        join(environment, 'local.env.json'),
        JSON.stringify({
          id: 'local',
          dbServers: [
            {
              driver: 'postgres',
              host: 'db.example.test',
              catalogs: ['ledger'],
            },
          ],
        }),
      );
      execFileSync('git', ['init', '--quiet', scratch]);
      execFileSync('git', ['-C', scratch, 'add', '.']);
      execFileSync('git', [
        '-C',
        scratch,
        '-c',
        'user.name=E2E',
        '-c',
        'user.email=e2e@example.test',
        'commit',
        '--quiet',
        '-m',
        'Configure hosted database server fixture',
      ]);
      await installFakeGithub(page, [
        { fullName: 'datatug/datatug-demo-project', dir: scratch },
      ]);
      await page.goto(PROJECT_URL);
      await page
        .locator('sneat-datatug-project-menu-top ion-item', {
          hasText: 'Servers',
        })
        .click();
      await expect(
        activePage(page).locator('ion-title', { hasText: 'Servers' }),
      ).toBeVisible({
        timeout: 15_000,
      });

      // This configured host is an actionable inventory instance; file-only and
      // hostless catalog declarations deliberately have no server-detail action.
      await activePage(page)
        .getByRole('button', { name: 'Configured server', exact: true })
        .click();
      await expect(page).toHaveURL(
        `${PAGES_URL}/servers/db/postgres/db.example.test`,
      );

      // Scoped to `sneat-datatug-dbserver` (`DbserverPageComponent`'s own
      // selector) rather than `activePage(page)`: during Ionic's page-
      // transition animation both the leaving `sneat-datatug-servers` page and
      // the entering `sneat-datatug-dbserver` page briefly carry `.ion-page`
      // without `.ion-page-hidden` at the same time (confirmed live — the
      // same class of timing issue `active-page.ts`'s own doc comment already
      // describes for `sneat-datatug-boards`), which trips
      // `activePage(page).locator('sneat-datatug-page-title')`'s strict-mode
      // check (2 matches: the Servers page's own title AND this one). Only
      // one `sneat-datatug-dbserver` element ever exists in this test's own
      // navigation (one click, one destination), so this tag alone is
      // unambiguous regardless of transition timing.
      const dbServerPage = page.locator('sneat-datatug-dbserver');
      await expect(dbServerPage).toBeVisible({ timeout: 15_000 });

      // `sneat-datatug-page-title`'s "{Page title} @ {Project title}" format
      // (see the S158 test above) — proves the route actually activated
      // `DbserverPageComponent` inside the real project context, not just
      // that *something* rendered where the Servers list used to be.
      const pageTitle = dbServerPage.locator('sneat-datatug-page-title');
      await expect(pageTitle).toContainText('DB server:', { timeout: 15_000 });
      await expect(pageTitle).toContainText('DataTug Demo Project');

      // The rest of the detail page's own structure — Host/Environments/
      // Databases cards (dbserver-page.component.html) — renders even though
      // this demo project has no host to show.
      await expect(
        dbServerPage.locator('ion-label', { hasText: 'Host' }),
      ).toBeVisible();
      await expect(
        dbServerPage.locator('ion-item-divider', { hasText: 'Environments' }),
      ).toBeVisible();
      await expect(
        dbServerPage.locator('ion-item-divider', { hasText: 'Databases' }),
      ).toBeVisible();

      // S161 — this SPA nav (Servers list -> click Configured server) used to
      // leave BOTH the Environments and Databases > Known cards on
      // "Loading..." forever: `DbserverPageComponent`'s constructor ran
      // `route.paramMap` and `projectContextService.current$` as two
      // independent subscriptions, and `loadData()` (triggered off `current$`
      // alone) read `this.dbServer()`'s value at that instant — when
      // `current$` (already resolved for this in-app nav, a project the user
      // is already browsing) fired before `paramMap` had produced the
      // `dbServerId`/`dbDriver` params, `dbServer` was still `undefined`, so
      // `loadSummary()`/`loadCatalogs()`'s own `if (!dbServer) return;` guard
      // exited silently — no HTTP call, no error, nothing ever reran
      // `loadData()` once the params did arrive
      // (`dbserver-page.component.spec.ts`'s own S161 describe block proves
      // the mechanism at the unit level). Fixed by combining both streams so
      // `loadData()` only runs once both are known. `GITHUB_DBSERVER_DETAIL_MESSAGE`
      // (`db-server.service.ts`) now renders in both cards instead.
      await expect(dbServerPage.getByText('Loading...')).toHaveCount(0, {
        timeout: 10_000,
      });
      const readOnlyNotices = dbServerPage.getByText(
        /live database details need a DataTug agent/,
      );
      await expect(readOnlyNotices.first()).toBeVisible({ timeout: 10_000 });
      // Rendered once in the Environments card and once in the Databases >
      // Known tab (both loaders hit the identical GitHub-store guard).
      await expect(readOnlyNotices).toHaveCount(2);

      expect(errors).toEqual([]);
      expect(consoleErrors.filter((text) => text.includes('NG04002'))).toEqual(
        [],
      );
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});

/**
 * G-A1c (design `demo-as-github-project.md` 3.4): every in-app link of a GitHub project is at its short address,
 * whichever address the project was opened at; the old address keeps working (redirecting it is G-A1d, held).
 */
test.describe('GitHub-store project — addresses (G-A1c)', () => {
  const pathOf = (page: Page): string => new URL(page.url()).pathname;

  test('the side menu of a project opened at its short address links to short addresses', async ({
    page,
  }) => {
    const errors = installErrorLoggerWatch(page);
    await page.goto(PROJECT_URL);
    await expect(projectOverviewButton(page, 'Boards')).toBeVisible({
      timeout: 20_000,
    });

    for (const [item, page_] of [
      ['Meanings', 'meanings'],
      ['Queries', 'queries'],
      ['Servers', 'servers'],
    ] as const) {
      await page
        .locator('sneat-datatug-project-menu-top ion-item', { hasText: item })
        .click();
      await expect
        .poll(() => pathOf(page), { timeout: 15_000 })
        .toBe(`${PAGES_URL}/${page_}`);
    }
    expect(errors).toEqual([]);
  });

  test('a list filter in the address survives a reload (the pre-Angular hand-off script must leave it alone)', async ({
    page,
  }) => {
    const errors = installErrorLoggerWatch(page);
    await page.goto(`${PAGES_URL}/meanings`);
    const filter = () =>
      activePage(page).getByRole('textbox', { name: /^Filter / });
    await expect(filter()).toBeVisible({ timeout: 20_000 });
    await filter().fill('Alb');
    await expect
      .poll(() => new URL(page.url()).searchParams.get('filter'), {
        timeout: 10_000,
      })
      .toBe('Alb');

    await page.reload();
    await expect(filter()).toBeVisible({ timeout: 20_000 });
    await expect(filter()).toHaveValue('Alb');
    expect(new URL(page.url()).searchParams.get('filter')).toBe('Alb');
    expect(errors).toEqual([]);
  });

  test('the old address of the same project still opens it, and its in-app links are short addresses', async ({
    page,
  }) => {
    const errors = installErrorLoggerWatch(page);
    await page.goto(OLD_PROJECT_URL);
    await expect(projectOverviewButton(page, 'Boards')).toBeVisible({
      timeout: 20_000,
    });
    // Opened as it was typed: no redirect (G-A1d is held).
    expect(pathOf(page)).toBe(OLD_PROJECT_URL);

    await page
      .locator('sneat-datatug-project-menu-top ion-item', {
        hasText: 'Meanings',
      })
      .click();
    await expect
      .poll(() => pathOf(page), { timeout: 15_000 })
      .toBe(`${PAGES_URL}/meanings`);
    await expect(
      activePage(page).getByText('Album', { exact: true }),
    ).toBeVisible({
      timeout: 15_000,
    });
    expect(errors).toEqual([]);
  });

  test("the home page's demo entry opens the shared nested demo project", async ({
    page,
  }) => {
    await page.goto('/');
    await waitForAngularRoot(page);
    const openDemo = page.getByTestId('open-demo-github');
    await expect(openDemo).toBeVisible();
    await openDemo.click();
    await expect
      .poll(() => pathOf(page), { timeout: 15_000 })
      .toBe(PROJECT_URL);
  });

  test('the published short folder link groups six datasets with their storage and hosted editions', async ({
    page,
  }) => {
    await page.goto(
      '/project/github.com/datatug/datatug-demo-project/demo-project-1',
    );
    await expect
      .poll(() => pathOf(page), { timeout: 15_000 })
      .toBe(PROJECT_URL);
    await projectOverviewButton(page, 'Databases').click();
    const connections = activePage(page).locator(
      'sneat-datatug-demodb-connections ion-card',
      { hasText: 'Demo databases' },
    );
    await expect(connections.getByText('Demo databases')).toBeVisible({
      timeout: 15_000,
    });
    await expect(connections.locator('[data-testid^="dataset-"]')).toHaveCount(6);
    const chinook = connections.getByTestId('dataset-chinook');
    await expect(chinook).toContainText('SQLite');
    await expect(chinook).toContainText('PostgreSQL');
    await expect(chinook).toContainText('inGitDB');
    await expect(chinook.getByTestId('explore-local-chinook')).toBeVisible();
    const employees = connections.getByTestId('dataset-employees');
    await expect(employees).toContainText('SQLite');
    await expect(employees).toContainText('PostgreSQL');
    await expect(employees).toContainText('inGitDB');

    // Older cached v1 catalogues have no `bigQueryEditions` field. The UI
    // keeps those working while newer catalogues add six hosted cards.
    const hosted = connections.locator(
      'a[href="https://console.cloud.google.com/bigquery"]',
    );
    const hostedCount = await hosted.count();
    expect([0, 6]).toContain(hostedCount);
    if (hostedCount === 6) {
      await expect(chinook).toContainText('11 tables');
      await expect(employees).toContainText('6 tables');
    }
  });
});
