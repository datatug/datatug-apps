import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { expect, test } from './helpers/demodb-guard';
import { installFakeGithub } from './helpers/fake-github';
import { activePage } from './journey/helpers/active-page';

/**
 * The persistent guided walkthrough shell, in the real app.
 *
 * The declaration below is a synthetic TEST FIXTURE, not published content: it
 * is committed into a scratch clone of the pinned demo project and served by
 * `installFakeGithub` at that clone's own `HEAD`. Every byte still travels the
 * production path — the real GitHub reader and binary reader resolve the exact
 * commit, `WalkthroughSourceReaderService` reads `walkthroughs/<id>/walkthrough.json`,
 * the ordinary `/1` parser admits it, the real access coordinator, tab store and
 * router own the session, and the targets are the ordinary saved-query page.
 * Nothing injects coordinator state, fakes a route fact or opens a DOM shortcut.
 *
 * Deliberately outside this slice: a real query run and its result, the /2
 * training programme, and the native `route.loaded` completion publisher (which
 * is still being implemented elsewhere). Every step here is an explicit
 * `acknowledged` step, so "Got it" is the only completion this journey claims.
 */

const DEMO_REPO = 'datatug/datatug-demo-project';
const PIN_DIR = process.env['DATATUG_E2E_GITHUB_FAKE'];
/**
 * Screenshots stay in the lane's own output (git-ignored, uploaded on failure
 * like the rest of the Playwright results). A focused acceptance run may point
 * `WALKTHROUGH_E2E_SHOT_DIR` at its private evidence directory.
 */
const SHOT_DIR =
  process.env['WALKTHROUGH_E2E_SHOT_DIR'] ??
  join(process.cwd(), 'coverage/apps/datatug-app-e2e/walkthrough-guided-shell');

const PROJECT_PAGE =
  '/project/github.com/datatug/datatug-demo-project/demo-project-1/-';
const WALKTHROUGH_ID = 'guided-browser';
const CHAPTER_ID = 'read';
const CHAPTER_TITLE = 'Read-only invoice queries';
const FIRST_STEP = 'Open the invoice author';
const SECOND_STEP = 'Review the invoice count';
const AUTHOR_QUERY = 'chinook-invoice-author';
const COUNT_QUERY = 'chinook-customer-invoice-count';
const CHAPTER_URL = `${PROJECT_PAGE}/walkthrough/${WALKTHROUGH_ID}/${CHAPTER_ID}?mode=guided`;
const AUTHOR_QUERY_URL = new RegExp(`/query/${AUTHOR_QUERY}(\\?|$)`);
const COUNT_QUERY_URL = new RegExp(`/query/${COUNT_QUERY}(\\?|$)`);

/** The query page may canonicalize extra query params (`env`, `editor`). */
function expectQueryAddress(page: Page, id: string): void {
  expect(new URL(page.url()).searchParams.get('id')).toBe(id);
}

const TEST_DECLARATION = {
  schema: 'datatug-walkthrough/1',
  id: WALKTHROUGH_ID,
  version: 1,
  title: 'Guided browser acceptance',
  summary:
    'Synthetic TEST FIXTURE declaration: two acknowledged read-only query steps.',
  chapters: [
    {
      id: CHAPTER_ID,
      title: CHAPTER_TITLE,
      why: 'Open two saved read-only queries through the persistent guide.',
      steps: [
        {
          id: 'invoice-author',
          title: FIRST_STEP,
          why: 'Show the saved invoice author query without running it.',
          hint: 'The guide stays docked while you read the query.',
          target: { kind: 'query', queryId: AUTHOR_QUERY },
          done: { kind: 'acknowledged' },
        },
        {
          id: 'invoice-count',
          title: SECOND_STEP,
          why: 'Show the saved invoice count query without running it.',
          target: { kind: 'query', queryId: COUNT_QUERY },
          done: { kind: 'acknowledged' },
        },
      ],
    },
  ],
};

interface MeasuredShell {
  readonly innerWidth: number;
  readonly innerHeight: number;
  readonly scrollWidth: number;
  readonly docked: boolean;
  readonly dockHeight: string;
  readonly dockPosition: string;
  readonly dockTop: number;
  readonly shellPosition: string;
  readonly splitPaneBottom: number;
  readonly shellTop: number;
  readonly shellBottom: number;
  readonly shellHeight: number;
  readonly contentBottom: number;
  readonly run: {
    readonly top: number;
    readonly bottom: number;
    readonly left: number;
    readonly right: number;
  } | null;
  readonly runHitsSelf: boolean | null;
  readonly editorTop: number | null;
  readonly positionHitsSelf: boolean | null;
  readonly headingHitsSelf: boolean | null;
  readonly exitHitsSelf: boolean | null;
}

/** Serves the pinned demo project plus one synthetic declaration commit. */
function createScratchDemoCheckout(): string {
  if (!PIN_DIR) {
    throw new Error(
      'This journey needs the pinned demo checkout (DATATUG_E2E_GITHUB_FAKE, set by Playwright globalSetup).',
    );
  }
  const dir = mkdtempSync(join(tmpdir(), 'datatug-walkthrough-shell-'));
  execFileSync('git', ['clone', '--quiet', '--shared', PIN_DIR, dir]);
  const declarationDir = join(
    dir,
    'demo-project-1',
    'walkthroughs',
    WALKTHROUGH_ID,
  );
  mkdirSync(declarationDir, { recursive: true });
  writeFileSync(
    join(declarationDir, 'walkthrough.json'),
    `${JSON.stringify(TEST_DECLARATION, null, 2)}\n`,
  );
  execFileSync('git', ['-C', dir, 'add', '.']);
  execFileSync('git', [
    '-C',
    dir,
    '-c',
    'user.name=DataTug walkthrough e2e',
    '-c',
    'user.email=walkthrough-e2e@example.invalid',
    'commit',
    '--quiet',
    '-m',
    'test fixture: add the synthetic guided walkthrough declaration',
  ]);
  return dir;
}

async function screenshot(
  page: Page,
  testInfo: TestInfo,
  name: string,
): Promise<void> {
  mkdirSync(SHOT_DIR, { recursive: true });
  const path = join(SHOT_DIR, `${name}.png`);
  await page.screenshot({ path, animations: 'disabled' });
  await testInfo.attach(name, { path, contentType: 'image/png' });
}

/** The measured app-edge dock, the split pane it insets and the query controls. */
function measureShell(page: Page): Promise<MeasuredShell> {
  return page.evaluate((): MeasuredShell => {
    const app = document.querySelector('ion-app');
    const pane = document.querySelector('ion-app > ion-split-pane');
    const shell = document.querySelector('[data-testid="walkthrough-shell"]');
    const dock = shell?.parentElement;
    const active = document.querySelector(
      'ion-router-outlet > .ion-page:not(.ion-page-hidden)',
    );
    const content = active?.querySelector('ion-content');
    const run = active?.querySelector('[data-testid="author-run"]');
    const editor = active?.querySelector('[data-testid="query-body-text"]');
    const position = shell?.querySelector(
      '[data-testid="walkthrough-shell-position"]',
    );
    const heading = shell?.querySelector(
      '[data-testid="walkthrough-shell-heading"]',
    );
    const exit = shell?.querySelector('[data-testid="walkthrough-shell-exit"]');
    const rect = (element: Element | null | undefined): DOMRect | undefined =>
      element?.getBoundingClientRect();
    const hitsSelf = (element: Element | null | undefined): boolean | null => {
      const box = rect(element);
      if (!element || !box) return null;
      const hit = document.elementFromPoint(
        box.left + box.width / 2,
        box.top + box.height / 2,
      );
      return hit === element || element.contains(hit);
    };
    const shellRect = rect(shell);
    const runRect = rect(run);
    return {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      scrollWidth: document.documentElement.scrollWidth,
      docked: app?.classList.contains('walkthrough-docked') ?? false,
      dockHeight:
        app instanceof HTMLElement
          ? getComputedStyle(app)
              .getPropertyValue('--datatug-walkthrough-dock-height')
              .trim()
          : '',
      dockPosition: dock ? getComputedStyle(dock).position : '',
      dockTop: rect(dock)?.top ?? -1,
      shellPosition: shell ? getComputedStyle(shell).position : '',
      splitPaneBottom: rect(pane)?.bottom ?? 0,
      shellTop: shellRect?.top ?? 0,
      shellBottom: shellRect?.bottom ?? 0,
      shellHeight: shellRect?.height ?? 0,
      contentBottom: rect(content)?.bottom ?? 0,
      run: runRect
        ? {
            top: runRect.top,
            bottom: runRect.bottom,
            left: runRect.left,
            right: runRect.right,
          }
        : null,
      runHitsSelf: hitsSelf(run),
      editorTop: rect(editor)?.top ?? null,
      positionHitsSelf: hitsSelf(position),
      headingHitsSelf: hitsSelf(heading),
      exitHitsSelf: hitsSelf(exit),
    };
  });
}

test.describe('persistent guided walkthrough shell (synthetic TEST FIXTURE)', () => {
  let scratch: string;

  test.beforeAll(() => {
    scratch = createScratchDemoCheckout();
  });

  test.afterAll(() => {
    if (scratch) rmSync(scratch, { recursive: true, force: true });
  });

  test.beforeEach(async ({ context }) => {
    await installFakeGithub(context, [{ fullName: DEMO_REPO, dir: scratch }]);
  });

  test('Got it writes progress, Next moves, Show me opens the real query and reload keeps the tab state', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(CHAPTER_URL);

    const shell = page.getByTestId('walkthrough-shell');
    const position = page.getByTestId('walkthrough-shell-position');
    const heading = page.getByTestId('walkthrough-shell-heading');
    const status = page.getByTestId('walkthrough-shell-step-status');

    await expect(page.getByTestId('walkthrough-chapter')).toBeVisible();
    await expect(shell).toHaveCount(1);
    await expect(shell).toBeVisible();
    await expect(position).toContainText(CHAPTER_TITLE);
    await expect(position).toContainText('Step 1 of 2');
    await expect(position).toContainText('Not yet completed');
    await expect(heading).toHaveText(FIRST_STEP);
    for (const testId of [
      'walkthrough-shell-acknowledge',
      'walkthrough-shell-show-target',
      'walkthrough-shell-previous',
      'walkthrough-shell-exit',
      'walkthrough-shell-disclosure',
      'walkthrough-shell-skip',
    ]) {
      await expect(page.getByTestId(testId)).toBeVisible();
    }
    // `ion-button` is a custom element, so its disabled state is the host
    // attribute/class Ionic renders, not a native form control.
    await expect(
      page.getByTestId('walkthrough-shell-previous'),
    ).toHaveAttribute('aria-disabled', 'true');
    await screenshot(page, testInfo, '01-desktop-chapter-step-1');

    // Explicit Got it: the displayed step completes, the cursor does not move.
    await page.getByTestId('walkthrough-shell-acknowledge').click();
    await expect(status).toHaveAttribute('data-status', 'complete');
    await expect(status).toContainText('Completed');
    await expect(position).toContainText('Step 1 of 2');
    await expect(heading).toHaveText(FIRST_STEP);
    await expect(page.getByTestId('walkthrough-shell-announcement')).toHaveText(
      `Step "${FIRST_STEP}" completed.`,
    );
    await expect(page.getByTestId('walkthrough-shell-acknowledge')).toHaveCount(
      0,
    );
    await expect(page.getByTestId('walkthrough-shell-next')).toBeVisible();
    expect(new URL(page.url()).pathname).toContain(
      `/walkthrough/${WALKTHROUGH_ID}/${CHAPTER_ID}`,
    );
    await screenshot(page, testInfo, '02-desktop-got-it-no-auto-advance');

    // Explicit Next: the cursor (and focus) moves to the second step only.
    await page.getByTestId('walkthrough-shell-next').click();
    await expect(heading).toHaveText(SECOND_STEP);
    await expect(heading).toBeFocused();
    await expect(position).toContainText('Step 2 of 2');
    await expect(status).toHaveAttribute('data-status', 'pending');
    await expect(
      page.getByTestId('walkthrough-shell-acknowledge'),
    ).toBeVisible();
    expect(new URL(page.url()).pathname).toContain(
      `/walkthrough/${WALKTHROUGH_ID}/${CHAPTER_ID}`,
    );
    await screenshot(page, testInfo, '03-desktop-next-step-2');

    // Show me opens the admitted saved-query target; it does not run it.
    await page.getByTestId('walkthrough-shell-show-target').click();
    await expect(page).toHaveURL(COUNT_QUERY_URL);
    expectQueryAddress(page, COUNT_QUERY);
    const queryPage = activePage(page);
    await expect(queryPage.getByTestId('query-body-text')).toBeVisible();
    await expect(queryPage.getByTestId('author-run')).toBeVisible();
    await expect(queryPage.getByTestId('author-run')).toContainText('Run');
    await expect(queryPage.getByTestId('author-cancel')).toHaveCount(0);
    await expect(queryPage.getByTestId('query-load-error')).toHaveCount(0);
    await expect(queryPage.getByRole('grid')).toHaveCount(0);
    await expect(shell).toBeVisible();
    await expect(position).toContainText('Step 2 of 2');
    await screenshot(page, testInfo, '04-desktop-query-persistent-shell');

    // Reload keeps this tab's pointer, mode, cursor and completed step.
    await page.reload();
    await expect(shell).toBeVisible();
    await expect(position).toContainText('Step 2 of 2');
    await expect(heading).toHaveText(SECOND_STEP);
    await expect(status).toHaveAttribute('data-status', 'pending');
    await expect(activePage(page).getByTestId('query-body-text')).toBeVisible();
    await screenshot(page, testInfo, '05-desktop-reload-kept-tab-state');

    // Back returns to the chapter address with the same admitted session.
    await page.goBack();
    await expect(page).toHaveURL(
      new RegExp(`/walkthrough/${WALKTHROUGH_ID}/${CHAPTER_ID}\\?mode=guided$`),
    );
    await expect(page.getByTestId('walkthrough-chapter')).toBeVisible();
    await expect(shell).toBeVisible();
    await expect(heading).toHaveText(SECOND_STEP);

    // Previous re-enters the prior step, opens its target and shows the
    // completion written before the reload.
    await page.getByTestId('walkthrough-shell-previous').click();
    await expect(page).toHaveURL(AUTHOR_QUERY_URL);
    expectQueryAddress(page, AUTHOR_QUERY);
    await expect(shell).toBeVisible();
    await expect(heading).toHaveText(FIRST_STEP);
    await expect(status).toHaveAttribute('data-status', 'complete');
    // Wait for the Ionic page transition to finish before the evidence shot;
    // the URL changes before the previous page is actually hidden.
    await expect(activePage(page).getByTestId('query-body-text')).toBeVisible();
    await expect(page.getByTestId('walkthrough-chapter')).toBeHidden();
    await screenshot(page, testInfo, '06-desktop-previous-completed-step');

    // Exit clears the guide and the app-edge reservation; the native route stays.
    await page.getByTestId('walkthrough-shell-exit').click();
    await expect(shell).toHaveCount(0);
    const app = page.locator('ion-app');
    await expect(app).not.toHaveClass(/walkthrough-docked/);
    await expect
      .poll(() =>
        page.evaluate(() =>
          getComputedStyle(document.querySelector('ion-app') as Element)
            .getPropertyValue('--datatug-walkthrough-dock-height')
            .trim(),
        ),
      )
      .toBe('0px');
    await expect(page).toHaveURL(AUTHOR_QUERY_URL);
    const afterExit = await measureShell(page);
    expect(afterExit.docked).toBe(false);
    expect(
      Math.abs(afterExit.splitPaneBottom - afterExit.innerHeight),
    ).toBeLessThan(2);
    await screenshot(page, testInfo, '07-desktop-exit-no-shell');

    // The cleared pointer is durable: a cold reload shows no guide.
    await page.reload();
    await expect(activePage(page).getByTestId('author-run')).toBeVisible();
    await expect(shell).toHaveCount(0);
    await expect(app).not.toHaveClass(/walkthrough-docked/);
  });

  test('desktop: the dock sits at the app edge, insets the split pane and never covers Run or the editor', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(CHAPTER_URL);
    await expect(page.getByTestId('walkthrough-shell')).toBeVisible();
    await page.getByTestId('walkthrough-shell-show-target').click();
    await expect(page).toHaveURL(AUTHOR_QUERY_URL);
    expectQueryAddress(page, AUTHOR_QUERY);
    await expect(activePage(page).getByTestId('query-body-text')).toBeVisible();

    const run = activePage(page).getByTestId('author-run');
    await run.scrollIntoViewIfNeeded();
    const measured = await measureShell(page);
    testInfo.annotations.push({
      type: 'measured-shell',
      description: JSON.stringify(measured),
    });
    await screenshot(page, testInfo, '10-desktop-dock-geometry');

    expect(measured.docked).toBe(true);
    // The defect this journey found (R1): the dock element is styled only by
    // the app root's scoped stylesheet, but it lives in the slot component's
    // template, so Angular's emulated encapsulation leaves it `static`.
    expect(
      measured.dockPosition,
      `the guide dock must be positioned at the app edge; measured ${JSON.stringify(measured)}`,
    ).toBe('absolute');
    expect(measured.dockTop).toBeGreaterThan(0);
    expect(
      measured.positionHitsSelf,
      'the current chapter/step must not be covered by the page',
    ).toBe(true);
    expect(
      measured.headingHitsSelf,
      'the current step heading must not be covered by the page',
    ).toBe(true);
    expect(
      measured.exitHitsSelf,
      'Exit must be fully reachable at the app edge',
    ).toBe(true);
    expect(measured.scrollWidth).toBeLessThanOrEqual(measured.innerWidth + 1);
    expect(measured.splitPaneBottom).toBeLessThanOrEqual(measured.shellTop + 1);
    expect(measured.contentBottom).toBeLessThanOrEqual(measured.shellTop + 1);
    expect(Math.abs(measured.shellBottom - measured.innerHeight)).toBeLessThan(
      2,
    );
    expect(
      Math.abs(
        measured.splitPaneBottom -
          (measured.innerHeight - Number.parseFloat(measured.dockHeight)),
      ),
    ).toBeLessThan(3);
    expect(
      Math.abs(measured.shellHeight - Number.parseFloat(measured.dockHeight)),
    ).toBeLessThanOrEqual(2);
    expect(measured.run).not.toBeNull();
    expect(measured.run?.bottom).toBeLessThanOrEqual(measured.shellTop + 1);
    expect(measured.runHitsSelf).toBe(true);
    expect(measured.editorTop).not.toBeNull();
    expect(measured.editorTop).toBeLessThan(measured.shellTop);
  });

  test('375 px keeps the controls reachable, reserves measured height and honours reduced motion', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(CHAPTER_URL);

    const shell = page.getByTestId('walkthrough-shell');
    const heading = page.getByTestId('walkthrough-shell-heading');
    await expect(shell).toBeVisible();
    await expect(heading).toHaveText(FIRST_STEP);
    await expect(page.getByTestId('walkthrough-shell-body')).toBeVisible();
    for (const testId of [
      'walkthrough-shell-acknowledge',
      'walkthrough-shell-show-target',
      'walkthrough-shell-exit',
    ]) {
      const control = page.getByTestId(testId);
      await expect(control).toBeVisible();
      const box = await control.boundingBox();
      if (!box) throw new Error(`${testId} must have visible bounds`);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(375.5);
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(376);

    const motion = await shell.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        animation: style.animationName,
        transitions: style.transitionDuration
          .split(',')
          .map((value) => value.trim()),
      };
    });
    expect(motion.animation).toBe('none');
    expect(motion.transitions.every((value) => value === '0s')).toBe(true);
    await screenshot(page, testInfo, '11-375-chapter-shell');

    await page.getByTestId('walkthrough-shell-show-target').click();
    await expect(page).toHaveURL(AUTHOR_QUERY_URL);
    expectQueryAddress(page, AUTHOR_QUERY);
    await expect(shell).toBeVisible();
    const run = activePage(page).getByTestId('author-run');
    await expect(run).toBeVisible();
    await run.scrollIntoViewIfNeeded();
    const measured = await measureShell(page);
    testInfo.annotations.push({
      type: 'measured-shell',
      description: JSON.stringify(measured),
    });
    await screenshot(page, testInfo, '12-375-query-shell');
    expect(measured.docked).toBe(true);
    expect(
      measured.dockPosition,
      `the guide dock must be positioned at the app edge; measured ${JSON.stringify(measured)}`,
    ).toBe('absolute');
    expect(measured.innerWidth).toBe(375);
    expect(
      measured.headingHitsSelf,
      'the current step heading must not be covered by the page',
    ).toBe(true);
    expect(
      measured.exitHitsSelf,
      'Exit must be fully reachable at 375 px',
    ).toBe(true);
    expect(measured.scrollWidth).toBeLessThanOrEqual(376);
    expect(measured.splitPaneBottom).toBeLessThanOrEqual(measured.shellTop + 1);
    expect(measured.run).not.toBeNull();
    expect(measured.run?.bottom).toBeLessThanOrEqual(measured.shellTop + 1);
    expect(measured.runHitsSelf).toBe(true);
    expect(measured.editorTop).not.toBeNull();
    expect(measured.editorTop).toBeLessThan(measured.shellTop);
  });

  test('no guide or reservation on home and auth', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await expect(page.locator('sneat-datatug-home')).toBeVisible();
    await expect(page.getByTestId('walkthrough-shell')).toHaveCount(0);
    await expect(page.locator('ion-app')).not.toHaveClass(/walkthrough-docked/);
    await screenshot(page, testInfo, '08-home-no-guide');

    await page.goto('/login');
    await expect(page.locator('sneat-login')).toBeVisible();
    await expect(page.getByTestId('walkthrough-shell')).toHaveCount(0);
    await expect(page.locator('ion-app')).not.toHaveClass(/walkthrough-docked/);
    await screenshot(page, testInfo, '09-login-no-guide');
  });
});
