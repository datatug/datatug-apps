import { waitForAngularRoot } from './helpers/app-readiness';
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

/** Wait for cold app/route startup to deliver the fixture before proving its UI. */
async function navigateToFixture(
  page: Page,
  navigate: () => Promise<unknown>,
): Promise<void> {
  const declaration = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return (
      response.request().method() === 'GET' &&
      url.hostname === 'raw.githubusercontent.com' &&
      url.pathname.startsWith(`/${DEMO_REPO}/`) &&
      url.pathname.endsWith(
        `/demo-project-1/walkthroughs/${WALKTHROUGH_ID}/walkthrough.json`,
      )
    );
  });
  await navigate();
  const response = await declaration;
  expect(response.ok()).toBe(true);
  expect(await response.json()).toEqual(TEST_DECLARATION);
}

interface Box {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}

interface MeasuredShell {
  readonly innerWidth: number;
  readonly innerHeight: number;
  readonly scrollWidth: number;
  readonly docked: boolean;
  readonly dockHeight: string;
  /** The guide's owning dock element (`WalkthroughSessionHostSlotComponent`'s div). */
  readonly dock: (Box & { readonly position: string }) | null;
  readonly shellInDock: boolean;
  readonly splitPaneBottom: number;
  readonly shellTop: number;
  readonly shellBottom: number;
  readonly shellHeight: number;
  readonly contentTop: number;
  readonly contentBottom: number;
  readonly run: Box | null;
  /** `Run` lies inside the native `ion-content` scrollport, not under the guide. */
  readonly runWithinContent: boolean | null;
  readonly runHitsSelf: boolean | null;
  readonly editor: Box | null;
  /**
   * The part of the editor actually inside the native scrollport and above the
   * guide — what a user can see, focus and type into after scrolling to it.
   */
  readonly editorVisible: Box | null;
  readonly editorHitsSelf: boolean | null;
  readonly editorFocused: boolean | null;
  readonly editorEditable: string | null;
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

/**
 * The guide's owning dock element, the split pane it insets, the native
 * scrollport and the query controls a user must be able to reach.
 *
 * The dock is `.walkthrough-dock` — the div `WalkthroughSessionHostSlotComponent`
 * declares and styles. `shell.parentElement` would be that component's HOST
 * element, which is correctly `static` and is not the positioned element; an
 * earlier acceptance run measured the host and reported a false failure.
 */
function measureShell(page: Page): Promise<MeasuredShell> {
  return page.evaluate((): MeasuredShell => {
    const app = document.querySelector('ion-app');
    const pane = document.querySelector('ion-app > ion-split-pane');
    const shell = document.querySelector('[data-testid="walkthrough-shell"]');
    const dock = shell?.closest('.walkthrough-dock') ?? null;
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
    const box = (element: Element | null | undefined): Box | null => {
      const rect = element?.getBoundingClientRect();
      return rect
        ? {
            top: rect.top,
            bottom: rect.bottom,
            left: rect.left,
            right: rect.right,
          }
        : null;
    };
    const hitsAt = (
      element: Element | null | undefined,
      x: number,
      y: number,
    ): boolean | null => {
      if (!element) return null;
      const hit = document.elementFromPoint(x, y);
      return hit !== null && (hit === element || element.contains(hit));
    };
    const hitsSelf = (element: Element | null | undefined): boolean | null => {
      const bounds = box(element);
      if (!element || !bounds) return null;
      return hitsAt(
        element,
        (bounds.left + bounds.right) / 2,
        (bounds.top + bounds.bottom) / 2,
      );
    };
    const shellRect = box(shell);
    const dockBox = box(dock);
    const contentRect = content?.getBoundingClientRect();
    const runBox = box(run);
    const editorBox = box(editor);
    let editorVisible: Box | null = null;
    if (editorBox && contentRect && dockBox) {
      const top = Math.max(editorBox.top, contentRect.top);
      const bottom = Math.min(
        editorBox.bottom,
        contentRect.bottom,
        dockBox.top,
      );
      if (bottom > top) {
        editorVisible = {
          top,
          bottom,
          left: editorBox.left,
          right: editorBox.right,
        };
      }
    }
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
      dock:
        dockBox && dock
          ? {
              ...dockBox,
              position: getComputedStyle(dock).position,
            }
          : null,
      shellInDock: dock !== null && !!shell && dock.contains(shell),
      splitPaneBottom: pane?.getBoundingClientRect().bottom ?? 0,
      shellTop: shellRect?.top ?? 0,
      shellBottom: shellRect?.bottom ?? 0,
      shellHeight: shellRect ? shellRect.bottom - shellRect.top : 0,
      contentTop: contentRect?.top ?? 0,
      contentBottom: contentRect?.bottom ?? 0,
      run: runBox,
      runWithinContent:
        runBox && contentRect
          ? runBox.top >= contentRect.top - 1 &&
            runBox.bottom <= contentRect.bottom + 1
          : null,
      runHitsSelf: hitsSelf(run),
      editor: editorBox,
      editorVisible,
      editorHitsSelf: editorVisible
        ? hitsAt(
            editor,
            (editorVisible.left + editorVisible.right) / 2,
            (editorVisible.top + editorVisible.bottom) / 2,
          )
        : null,
      editorFocused:
        editor !== null &&
        editor !== undefined &&
        document.activeElement !== null &&
        editor.contains(document.activeElement),
      editorEditable: editor
        ? (editor
            .querySelector('.cm-content')
            ?.getAttribute('contenteditable') ?? null)
        : null,
      positionHitsSelf: hitsSelf(position),
      headingHitsSelf: hitsSelf(heading),
      exitHitsSelf: hitsSelf(exit),
    };
  });
}

/**
 * The guide's owning dock element sits at the app edge, the shell fills it and
 * the split pane (hence the page content) is inset by exactly its height.
 */
function expectGuideDockedAtAppEdge(measured: MeasuredShell): void {
  expect(measured.docked).toBe(true);
  expect(
    measured.dock,
    `the guide must render inside its owning .walkthrough-dock element; measured ${JSON.stringify(measured)}`,
  ).not.toBeNull();
  expect(
    measured.shellInDock,
    `the shell must be inside the dock element; measured ${JSON.stringify(measured)}`,
  ).toBe(true);
  // The defect this journey found (R1): the dock rule was scoped to the app
  // root's stylesheet while the element is declared by the slot component's
  // template, so emulated encapsulation left the REAL dock `static`. Measuring
  // the slot host (`shell.parentElement`) would stay `static` even when fixed,
  // so this asserts the dock element itself.
  expect(
    measured.dock?.position,
    `the guide dock (not the slot host) must be positioned at the app edge; measured ${JSON.stringify(measured)}`,
  ).toBe('absolute');
  const dock = measured.dock;
  if (!dock) throw new Error('unreachable: dock asserted non-null above');
  expect(dock.top).toBeGreaterThan(0);
  // Regression for the real blocker this journey found: an expanded dialogue
  // grew the dock past the viewport, so the guide covered the routed Case and
  // its Back to guide control. The dock is bounded to a fraction of the
  // viewport and scrolls internally, leaving the page its own scrollport.
  expect(
    dock.bottom - dock.top,
    `the guide must never take more than 60% of the viewport; measured ${JSON.stringify(measured)}`,
  ).toBeLessThanOrEqual(measured.innerHeight * 0.6 + 1);
  expect(Math.abs(dock.left)).toBeLessThan(1);
  expect(Math.abs(dock.right - measured.innerWidth)).toBeLessThan(1);
  expect(Math.abs(dock.bottom - measured.innerHeight)).toBeLessThan(2);
  expect(Math.abs(dock.top - measured.shellTop)).toBeLessThan(2);
  expect(Math.abs(dock.bottom - measured.shellBottom)).toBeLessThan(2);
  expect(measured.splitPaneBottom).toBeLessThanOrEqual(measured.shellTop + 1);
  expect(measured.contentBottom).toBeLessThanOrEqual(measured.shellTop + 1);
  expect(
    Math.abs(
      measured.splitPaneBottom -
        (measured.innerHeight - Number.parseFloat(measured.dockHeight)),
    ),
  ).toBeLessThan(3);
  expect(
    Math.abs(measured.shellHeight - Number.parseFloat(measured.dockHeight)),
  ).toBeLessThanOrEqual(2);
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
}

/**
 * `Run` is reachable through the page's own native `ion-content` scrolling: it
 * sits inside that scrollport, above the guide, and is what a click hits.
 */
function expectRunReachable(measured: MeasuredShell): void {
  expect(measured.run).not.toBeNull();
  expect(
    measured.runWithinContent,
    `Run must sit inside the native content scrollport; measured ${JSON.stringify(measured)}`,
  ).toBe(true);
  expect(measured.run?.bottom).toBeLessThanOrEqual(measured.shellTop + 1);
  expect(measured.runHitsSelf).toBe(true);
}

/**
 * After scrolling the editor into view on its own, a real hit-testable part of
 * it must lie inside the native scrollport and above the guide. The editor is
 * taller than the narrow scrollport, so requiring `Run` and the whole editor in
 * one snapshot would describe the viewport, not reachability.
 */
function expectEditorReachable(measured: MeasuredShell): void {
  expect(measured.editor).not.toBeNull();
  expect(
    measured.editorVisible,
    `the editor must have a visible part inside the native scrollport; measured ${JSON.stringify(measured)}`,
  ).not.toBeNull();
  const visible = measured.editorVisible;
  if (!visible) throw new Error('unreachable: editorVisible asserted above');
  expect(visible.top).toBeGreaterThanOrEqual(measured.contentTop - 1);
  expect(visible.bottom).toBeLessThanOrEqual(measured.shellTop + 1);
  expect(
    visible.bottom - visible.top,
    `the editor must have a usable visible height; measured ${JSON.stringify(measured)}`,
  ).toBeGreaterThanOrEqual(120);
  expect(
    measured.editorHitsSelf,
    `the visible editor must be the element a click hits; measured ${JSON.stringify(measured)}`,
  ).toBe(true);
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
    await navigateToFixture(page, () => page.goto(CHAPTER_URL));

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
    await navigateToFixture(page, () => page.reload());
    await expect(activePage(page).getByTestId('query-body-text')).toBeVisible();
    await expect(shell).toBeVisible();
    await expect(position).toContainText('Step 2 of 2');
    await expect(heading).toHaveText(SECOND_STEP);
    await expect(status).toHaveAttribute('data-status', 'pending');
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
    await expect(page.locator('sneat-datatug-root')).toHaveAttribute(
      'ng-version',
      /^\d/,
    );
    // Document load precedes Angular bootstrap and attachment of the native query route.
    await expect(
      page.locator(
        'ion-router-outlet > sneat-datatug-sql-editor.ion-page:not(.ion-page-hidden)',
      ),
    ).toBeAttached();
    await expect(activePage(page).getByTestId('author-run')).toBeVisible();
    await expect(shell).toHaveCount(0);
    await expect(app).not.toHaveClass(/walkthrough-docked/);
  });

  test('desktop: the dock sits at the app edge, insets the split pane and never covers Run or the editor', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await navigateToFixture(page, () => page.goto(CHAPTER_URL));
    await expect(page.getByTestId('walkthrough-shell')).toBeVisible();
    await page.getByTestId('walkthrough-shell-show-target').click();
    await expect(page).toHaveURL(AUTHOR_QUERY_URL);
    expectQueryAddress(page, AUTHOR_QUERY);
    await expect(activePage(page).getByTestId('query-body-text')).toBeVisible();

    const run = activePage(page).getByTestId('author-run');
    await run.scrollIntoViewIfNeeded();
    const atRun = await measureShell(page);
    testInfo.annotations.push({
      type: 'measured-shell',
      description: JSON.stringify(atRun),
    });
    await screenshot(page, testInfo, '10-desktop-dock-geometry');

    expectGuideDockedAtAppEdge(atRun);
    expectRunReachable(atRun);

    // The editor is its own native-scroll position: scroll to it, then prove a
    // real part of it is visible and hittable above the still-docked guide.
    const editor = activePage(page).getByTestId('query-body-text');
    await editor.scrollIntoViewIfNeeded();
    const atEditor = await measureShell(page);
    testInfo.annotations.push({
      type: 'measured-shell-at-editor',
      description: JSON.stringify(atEditor),
    });
    await screenshot(page, testInfo, '13-desktop-editor-scroll');
    expectGuideDockedAtAppEdge(atEditor);
    expectEditorReachable(atEditor);
  });

  test('375 px keeps the controls reachable, reserves measured height and honours reduced motion', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await navigateToFixture(page, () => page.goto(CHAPTER_URL));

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
    const atRun = await measureShell(page);
    testInfo.annotations.push({
      type: 'measured-shell',
      description: JSON.stringify(atRun),
    });
    await screenshot(page, testInfo, '12-375-query-shell');
    expectGuideDockedAtAppEdge(atRun);
    expect(atRun.innerWidth).toBe(375);
    expectRunReachable(atRun);

    // The editor needs its own native-scroll position: 375 px gives a 293 px
    // content scrollport and a 374 px guide, so an editor below `Run` cannot be
    // in the same snapshot. Scroll it into view and prove it is usable there.
    const editor = activePage(page).getByTestId('query-body-text');
    await expect(editor).toBeVisible();
    await editor.scrollIntoViewIfNeeded();
    const atEditor = await measureShell(page);
    testInfo.annotations.push({
      type: 'measured-shell-at-editor',
      description: JSON.stringify(atEditor),
    });
    await screenshot(page, testInfo, '14-375-editor-scroll');
    expectGuideDockedAtAppEdge(atEditor);
    expectEditorReachable(atEditor);

    // Click the visible part (the host's own centre may be under the guide)
    // and prove real CodeMirror focus, then real typing, without running it.
    const visible = atEditor.editorVisible;
    if (!visible) throw new Error('unreachable: editorVisible asserted above');
    await page.mouse.click(
      (visible.left + visible.right) / 2,
      (visible.top + visible.bottom) / 2,
    );
    const code = editor.locator('.cm-content');
    await expect(code).toBeFocused();
    await expect
      .poll(async () => (await measureShell(page)).editorFocused)
      .toBe(true);
    const marker = 'e2e-editor-reachable';
    expect(
      atEditor.editorEditable,
      `the visitor draft editor accepts typing on this read-only-to-save page; measured ${JSON.stringify(atEditor)}`,
    ).toBe('true');
    await page.keyboard.insertText(marker);
    await expect(code).toContainText(marker);
  });

  test('no guide or reservation on home and auth', async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/');
    await waitForAngularRoot(page);
    await expect(page.locator('sneat-datatug-home')).toBeVisible();
    await expect(page.getByTestId('walkthrough-shell')).toHaveCount(0);
    await expect(page.locator('ion-app')).not.toHaveClass(/walkthrough-docked/);
    await screenshot(page, testInfo, '08-home-no-guide');

    await page.goto('/login');
    await waitForAngularRoot(page);
    await expect(page.locator('sneat-login')).toBeVisible();
    await expect(page.getByTestId('walkthrough-shell')).toHaveCount(0);
    await expect(page.locator('ion-app')).not.toHaveClass(/walkthrough-docked/);
    await screenshot(page, testInfo, '09-login-no-guide');
  });
});
