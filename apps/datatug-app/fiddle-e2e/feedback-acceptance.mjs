/** Candidate-artifact acceptance, adapted from reviewed R4 native-wheel proof.
 * The Playwright owner supplies browsers and disposable local Workers. No sign-in or feedback send.
 * Each case uses a real PostgreSQL worker and a retained real ImproveIt frame.
 */
import { expect } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
const gapiBootstrapSource = Object.freeze({
  url: 'https://apis.google.com/_/scs/abc-static/_/js/k=gapi.lb.en.etOqPKhAhvg.O/m=gapi_iframes/rt=j/sv=1/d=1/ed=1/rs=AHpOoo-l5JrVgGKVELwC844E6riBHX86-w/cb=gapi.loaded_0?le=scs',
  sha256: 'b3c43cab4f24dcc540ac867d50feb0dc31f2f3261685f65e221f5f0277395f75',
});
const canaries = {
  url: 'fictional_url_private_73191',
  title: 'fictional_title_private_73192',
  seed: 'fictional_seed_private_73193',
  parameter: 'fictional_parameter_private_73194',
  query: 'fictional_sql_private_73195',
  token: 'fictional_not_a_token_73196',
};
const sql =
  "WITH RECURSIVE fixture_rows(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM fixture_rows WHERE n<60) SELECT n AS item_number, 'Fictional row ' || n AS note FROM fixture_rows WHERE n >= :minimum AND :note <> '' ORDER BY n;\n-- " +
  canaries.query;
const snapshot = {
  format: 'querydock-fiddle/1',
  language: 'sql',
  engine: 'postgres',
  engineVersion: '18.6',
  title: canaries.title,
  schemaSql: 'CREATE TABLE ports(id INTEGER PRIMARY KEY,name TEXT);',
  seed: {
    format: 'sql',
    sql: "INSERT INTO ports VALUES(1,'" + canaries.seed + "');",
  },
  queries: [
    {
      id: 'selected',
      name: 'Selected query',
      sql,
      parameters: {
        minimum: { type: 'number', value: 1 },
        note: {
          type: 'string',
          value: canaries.parameter + ' ' + canaries.token,
        },
      },
    },
  ],
  activeQueryId: 'selected',
};
const rect = async (l) => {
  const b = await l.boundingBox();
  if (!b) throw Error('Visible rectangle unavailable');
  return { ...b, right: b.x + b.width, bottom: b.y + b.height };
};
const overlap = (a, b) =>
  a.x < b.right && b.x < a.right && a.y < b.bottom && b.y < a.bottom;
const hit = (l) =>
  l.evaluate((n) => {
    const b = n.getBoundingClientRect(),
      x = b.x + b.width / 2,
      y = b.y + b.height / 2;
    let h = document.elementFromPoint(x, y);
    for (let i = 0; i < 12; i++) {
      const next = h?.shadowRoot?.elementFromPoint(x, y);
      if (!next || next === h) break;
      h = next;
    }
    let reachable = false;
    for (
      let p = h;
      p;
      p = p.assignedSlot ?? p.parentElement ?? p.getRootNode()?.host
    ) {
      if (p === n) {
        reachable = true;
        break;
      }
    }
    return {
      x,
      y,
      reachable,
      tag: h?.tagName,
      text: h?.textContent?.slice(0, 90),
    };
  });
const paint = (p) =>
  p.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );

export async function feedbackAcceptance(
  browser,
  engine,
  route,
  origins,
  testInfo,
) {
  const out = testInfo.outputPath('acceptance');
  await mkdir(out, { recursive: true });
  const report = { candidate: true, cases: [], failures: [] };
  const save = () =>
    writeFile(out + '/report.json', JSON.stringify(report, null, 2));
  const fiddle = route.startsWith('https://datatug.app/');
  const name =
    engine +
    '-' +
    (fiddle
      ? 'fiddle'
      : new URL(route).pathname === '/sql/'
        ? 'querydock-sql'
        : 'querydock-home');
  const c = {
    name,
    route,
    engine,
    browserVersion: browser.version(),
    geometry: [],
    widget: [],
    requests: [],
    publicApp: [],
    scripts: [],
    errors: [],
    blockedWrites: [],
    scrollActions: [],
  };
  report.cases.push(c);
  await save();
  const pending = [],
    gapiBodyTasks = [],
    gapiResponses = [];
  const observePending = (task) => {
    pending.push(task);
    void task.catch((error) => {
      (c.observerErrors ??= []).push(String(error));
    });
  };
  const parentOrigin = new URL(route).origin;
  const candidateOrigin = fiddle ? origins.fiddle : origins.querydock;
  // A failing owned candidate must not be rescued by the healthy production host.
  const negativeContext = await browser.newContext();
  const negativeRequests = [];
  await negativeContext.route(parentOrigin + '/**', async (requestRoute) => {
    negativeRequests.push(requestRoute.request().url());
    const response = await requestRoute.fetch({
      url: candidateOrigin + '/_querydock/__candidate_contract_missing__.wasm',
    });
    const body = await response.body();
    // Validate the real owned response before changing only its navigation MIME.
    // Otherwise a 404 SPA/bootstrap body could be hidden by the plain-text fixture.
    expect(response.status()).toBe(404);
    expect(body.toString('utf8')).not.toMatch(
      /querydock-root|datatug-fiddle-entry|<script/i,
    );
    c.candidateNegativeResponse = {
      status: response.status(),
      contentType: response.headers()['content-type'] ?? null,
      bodyBytes: body.length,
      noAppRootOrBootstrap: true,
    };
    return requestRoute.fulfill({
      response,
      body,
      contentType: 'text/plain; charset=utf-8',
    });
  });
  try {
    const negativePage = await negativeContext.newPage();
    const failedCandidate = await negativePage.goto(route);
    expect(failedCandidate?.status()).toBe(404);
    await expect(
      negativePage.locator('querydock-root[ng-version], datatug-fiddle-entry'),
    ).toHaveCount(0);
    expect(negativeRequests).toHaveLength(1);
    c.candidateNegativeControl = {
      status: failedCandidate.status(),
      candidateOrigin,
      productionFallback: false,
    };
  } finally {
    await negativeContext.close();
  }
  const context = await browser.newContext({
    // Candidate URL routing must own every asset request; service workers bypass context.route.
    serviceWorkers: 'block',
    viewport: { width: 390, height: 664 },
    colorScheme: 'dark',
    locale: 'en-IE',
    reducedMotion: 'reduce',
  });
  context.setDefaultTimeout(12000);
  context.setDefaultNavigationTimeout(25000);
  // Only this case's exact public hostname is answered by its owned candidate Worker.
  // Every ImproveIt read remains genuine; all non-metadata writes are blocked.
  await context.route('**/*', async (requestRoute) => {
    const request = requestRoute.request(),
      url = new URL(request.url());
    if (url.protocol === 'https:' && url.origin === parentOrigin) {
      if (!['GET', 'HEAD'].includes(request.method()))
        throw Error('Unexpected candidate write');
      return requestRoute.fulfill({
        response: await requestRoute.fetch({
          url: candidateOrigin + url.pathname + url.search,
        }),
      });
    }
    if (
      ['GET', 'HEAD', 'OPTIONS'].includes(request.method()) ||
      (request.method() === 'POST' &&
        ['https://improveit.now', 'https://api.sneat.cloud'].includes(
          url.origin,
        ) &&
        url.pathname === '/v0/improveit/public_app')
    )
      return requestRoute.continue();
    c.blockedWrites.push({ method: request.method(), url: request.url() });
    return requestRoute.abort('blockedbyclient');
  });
  await context.addInitScript(
    ({ parentOrigin }) => {
      const parent = window === window.top && location.origin === parentOrigin;
      const child =
        location.origin === 'https://improveit.now' &&
        location.pathname === '/widget';
      if (!parent && !child) return;
      window.__finalProofWire = [];
      window.addEventListener('message', (event) => {
        if (
          (parent && event.origin === 'https://improveit.now') ||
          (child &&
            event.origin === parentOrigin &&
            event.source === window.parent)
        )
          window.__finalProofWire.push({ event, data: event.data });
      });
    },
    { parentOrigin },
  );
  const page = await context.newPage();
  const workers = [];
  page.on('worker', (w) => workers.push(w.url()));
  page.on('pageerror', (e) => c.errors.push(e.message));
  context.on('request', (r) => {
    if (r.url().startsWith('data:') || r.url().startsWith('blob:')) return;
    c.requests.push({
      url: r.url(),
      method: r.method(),
      body: r.postData(),
      referer: r.headers().referer,
      parent: (() => {
        try {
          return r.frame() === page.mainFrame();
        } catch {
          return false;
        }
      })(),
    });
  });
  context.on('response', (r) => {
    if (r.url().endsWith('/v0/improveit/public_app'))
      observePending(
        (async () =>
          c.publicApp.push({
            url: r.url(),
            status: r.status(),
            body: await r.json().catch(() => null),
          }))(),
      );
    if (r.url() === 'https://improveit.now/widget.js')
      observePending(
        (async () =>
          (c.sdk = {
            url: r.url(),
            status: r.status(),
            sha256: createHash('sha256')
              .update(await r.body())
              .digest('hex'),
          }))(),
      );
  });
  // Observe the already requested official RPC script; never request, replace or execute an extra source.
  context.on('response', (response) => {
    const url = response.url();
    if (
      !url.startsWith('https://apis.google.com/_/scs/') ||
      !url.includes('/m=gapi_iframes/')
    )
      return;
    const observed = {
      url,
      status: response.status(),
      sha256: null,
      error: null,
    };
    let sourceFrame = null;
    try {
      sourceFrame = response.request().frame();
    } catch {
      observed.error = 'source_frame_unavailable';
    }
    gapiResponses.push({ observed, sourceFrame });
    // One body read per response; attach rejection handling immediately and settle before assertions/close.
    gapiBodyTasks.push(
      response
        .body()
        .then((body) => {
          observed.sha256 = createHash('sha256').update(body).digest('hex');
        })
        .catch(() => {
          observed.error = 'response_body_unavailable';
        }),
    );
  });
  const screenshot = async (suffix) => {
    const path = name + '-' + suffix + '.png';
    await page.screenshot({ path: out + '/' + path, animations: 'disabled' });
    return path;
  };
  let validateFinalWire,
    validateFinalEvidence,
    finalObserverBoundary,
    retainedFrame,
    retainedElement;
  const observerCounts = () => ({
    pending: pending.length,
    gapiBodyTasks: gapiBodyTasks.length,
    gapiResponses: gapiResponses.length,
  });
  const assertObserverBoundary = (boundary) => {
    expect(observerCounts()).toEqual(boundary);
    expect(c.observerErrors ?? []).toEqual([]);
  };
  try {
    await page.goto(route);
    if (fiddle) {
      await page.getByLabel('Fiddle JSON file').setInputFiles({
        name: 'fictional-final-proof.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(snapshot)),
      });
      await expect(
        page.getByRole('status').filter({ hasText: 'Ready to run ·' }),
      ).toBeVisible();
    }
    const query = page.getByRole('textbox', {
      name: 'Query',
      exact: true,
      includeHidden: true,
    });
    await expect(query).toBeVisible();
    const launcher = page.getByRole('button', {
      name: 'Suggest an improvement',
      exact: true,
    });
    await expect(launcher).toBeVisible();
    expect(page.frames()).toHaveLength(1);
    expect(
      c.requests.filter((request) =>
        request.url.startsWith('https://improveit.now/'),
      ),
    ).toEqual([]);
    // The local Fiddle transport explicitly rejects untrusted activation. The
    // QueryDock SDK has a different contract; only native activation is used there.
    if (fiddle) {
      await launcher.evaluate((node) => node.click());
      expect(page.frames()).toHaveLength(1);
      expect(
        c.requests.filter((request) =>
          request.url.startsWith('https://improveit.now/'),
        ),
      ).toEqual([]);
    }
    await expect(page.locator('.result-summary')).toHaveCount(0);
    c.noAutoRun = true;
    c.workersBeforeRun = [...workers];
    if (fiddle) expect(workers).toEqual([]);
    // Pinned QueryDock sample has minimum:number=1; retain its placeholder and remove only Fiddle's note clause.
    if (!fiddle) {
      c.minimumParameterFixture = {
        source: 'candidate sample.ts',
        expectedType: 'number',
        expectedValue: 1,
      };
      await query.fill(sql.replace(" AND :note <> ''", ''));
    }
    c.sqlBefore = await query.textContent();
    c.scripts = await page
      .locator('script[src]')
      .evaluateAll((ns) => ns.map((n) => n.src));
    const run = page.getByRole('button', { name: 'Quick Run', exact: true });
    // Opposite the dark OS: explicit website Light, and verify later OS changes cannot override it.
    await page.getByTestId('theme-light').click();
    await expect(page.locator('html')).not.toHaveClass(/ion-palette-dark/);
    await page.emulateMedia({ colorScheme: 'light' });
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.locator('html')).not.toHaveClass(/ion-palette-dark/);
    await run.click();
    await expect(page.locator('.result-summary')).toContainText('60 rows', {
      timeout: 65000,
    });
    c.realEngineSummary = await page.locator('.result-summary').innerText();
    expect(c.realEngineSummary).toMatch(/postgres|postgresql/i);
    c.workersAfterRun = [...workers];
    const reject = page.getByRole('button', { name: /^Reject( analytics)?$/ });
    c.consentInitiallyVisible = await reject.isVisible();
    async function geometry(theme, consent) {
      const grid = page.locator('.grid-pane'),
        last = page
          .locator('.grid-pane .ag-cell')
          .filter({ hasText: /^Fictional row 60$/ })
          .first();
      // Owning template: datatug-local-workspace > ion-app > ion-content #scrollViewport.
      const content = page.locator(
        'datatug-local-workspace > ion-app > ion-content',
      );
      await expect(content).toHaveCount(1);
      await expect(content).toBeVisible();
      const readScope = async () => {
        const contentRect = await rect(content),
          gridRect = await rect(grid),
          footer = await rect(page.locator('ion-footer')),
          viewport = await page.evaluate(() => ({
            width: innerWidth,
            height: innerHeight,
          }));
        const visible = {
          left: Math.max(0, contentRect.x),
          right: Math.min(viewport.width, contentRect.right),
          top: Math.max(0, contentRect.y),
          bottom: Math.min(664, viewport.height, contentRect.bottom, footer.y),
        };
        if (
          visible.right - visible.left <= 8 ||
          visible.bottom - visible.top <= 8
        )
          throw Error('No usable visible workspace content');
        // Read scroll offsets as diagnostics; never set them or depend on a particular Ionic/AG implementation.
        const contentScroll = await content.evaluate((n) => {
          const e = n.shadowRoot?.querySelector('.inner-scroll');
          return e
            ? {
                top: e.scrollTop,
                left: e.scrollLeft,
                height: e.clientHeight,
                extent: e.scrollHeight,
              }
            : null;
        });
        const gridScroll = await grid.evaluate((n) =>
          Array.from(
            n.querySelectorAll(
              '.ag-body-viewport,.ag-body-vertical-scroll-viewport',
            ),
            (e) => ({
              className: e.className,
              top: e.scrollTop,
              left: e.scrollLeft,
              height: e.clientHeight,
              extent: e.scrollHeight,
            }),
          ),
        );
        const lastCell = (await last.isVisible().catch(() => false))
          ? await last.boundingBox()
          : null;
        return {
          contentRect,
          gridRect,
          footer,
          viewport,
          visible,
          contentScroll,
          gridScroll,
          lastCell,
        };
      };
      // Native wheel returns before scrolling necessarily finishes. Observe three equal painted snapshots,
      // capped at 12 observations; this is observed quietness, not proof of a browser's wheel-latching cause.
      let outerWheels = 0,
        innerWheels = 0;
      const settledScope = async (after) => {
        const samples = [];
        let previous,
          stable = 0;
        for (let sample = 0; sample < 12; sample++) {
          await paint(page);
          const s = await readScope(),
            identity = JSON.stringify(s);
          samples.push(s);
          stable = identity === previous ? stable + 1 : 0;
          previous = identity;
          if (stable >= 2) {
            c.scrollActions.push({
              target: 'wheel-settlement',
              after,
              theme,
              consent,
              outerWheels,
              innerWheels,
              settled: true,
              samples,
            });
            return s;
          }
        }
        c.scrollActions.push({
          target: 'wheel-settlement',
          after,
          theme,
          consent,
          outerWheels,
          innerWheels,
          settled: false,
          samples,
        });
        throw Error(
          'Native wheel geometry did not settle within 12 painted observations',
        );
      };
      // Recovery shares these counters for the whole geometry call: never more than 14 outer or 10 inner wheels.
      // Native input only. No scrollTop, scrollIntoView, CSS/rectangle edits, force clicks or synthetic data.
      const alignContent = async (s, reason) => {
        while (true) {
          const fullyInside =
            s.gridRect.y >= s.visible.top &&
            s.gridRect.bottom <= s.visible.bottom;
          const oversized =
              s.gridRect.height > s.visible.bottom - s.visible.top,
            intersectionHeight =
              Math.min(s.gridRect.bottom, s.visible.bottom) -
              Math.max(s.gridRect.y, s.visible.top);
          const targetBottom = s.visible.bottom - 8,
            setupReady =
              fullyInside ||
              (oversized &&
                Math.abs(s.gridRect.bottom - targetBottom) <= 1 &&
                intersectionHeight > 8);
          c.scrollActions.push({
            target: 'content-scope',
            attempt: outerWheels,
            innerWheels,
            reason,
            theme,
            consent,
            ...s,
            fullyInside,
            oversized,
            intersectionHeight,
            setupReady,
          });
          if (setupReady) return s;
          if (outerWheels >= 14)
            throw Error(
              'Native content wheel budget exhausted (14 total, including recovery)',
            );
          const x = [s.visible.right - 4, s.visible.left + 4].find(
            (x) =>
              x > s.visible.left &&
              x < s.visible.right &&
              (x < s.gridRect.x || x > s.gridRect.right),
          );
          if (x === undefined)
            throw Error('No visible content wheel point outside grid');
          const pointer = { x, y: (s.visible.top + s.visible.bottom) / 2 },
            delta =
              oversized || s.gridRect.bottom > s.visible.bottom
                ? s.gridRect.bottom - targetBottom
                : s.gridRect.y - (s.visible.top + 8);
          await page.mouse.move(pointer.x, pointer.y);
          await page.mouse.wheel(0, delta);
          outerWheels++;
          c.scrollActions.push({
            target: 'content',
            delta,
            pointer,
            outerWheels,
            innerWheels,
            reason,
            contentRect: s.contentRect,
            visible: s.visible,
          });
          s = await settledScope('content');
        }
      };
      let scope = await settledScope('initial');
      while (true) {
        // An inner wheel can move the outer grid rectangle; re-read and regain native content scope first.
        const s = await alignContent(
            scope,
            innerWheels ? 'after-grid-wheel' : 'initial',
          ),
          b = s.lastCell;
        const allowedTop = Math.max(s.visible.top, s.gridRect.y),
          allowedBottom = Math.min(s.visible.bottom, s.gridRect.bottom),
          left = Math.max(s.visible.left, s.gridRect.x),
          right = Math.min(s.visible.right, s.gridRect.right),
          fullyInside =
            !!b &&
            b.y >= allowedTop &&
            b.y + b.height <= allowedBottom &&
            b.x >= left &&
            b.x + b.width <= right;
        c.scrollActions.push({
          target: 'grid-scope',
          attempt: innerWheels,
          outerWheels,
          theme,
          consent,
          ...s,
          allowedTop,
          allowedBottom,
          fullyInside,
        });
        if (fullyInside || innerWheels >= 10) break;
        if (right - left <= 2 || allowedBottom - allowedTop <= 2)
          throw Error('No visible grid wheel point inside workspace content');
        const pointer = {
            x: (left + right) / 2,
            y: (allowedTop + allowedBottom) / 2,
          },
          delta = b
            ? b.y < allowedTop
              ? b.y - (allowedTop + 1)
              : b.y + b.height > allowedBottom
                ? b.y + b.height - (allowedBottom - 1)
                : 0
            : 1600,
          horizontalDelta = b
            ? b.x < left
              ? b.x - (left + 1)
              : b.x + b.width > right
                ? b.x + b.width - (right - 1)
                : 0
            : 0;
        await page.mouse.move(pointer.x, pointer.y);
        await page.mouse.wheel(horizontalDelta, delta);
        innerWheels++;
        c.scrollActions.push({
          target: 'grid',
          delta,
          horizontalDelta,
          pointer,
          outerWheels,
          innerWheels,
          contentRect: s.contentRect,
          visible: s.visible,
        });
        scope = await settledScope('grid');
      }
      const observed = {
        viewport: await page.evaluate(() => ({
          width: innerWidth,
          height: innerHeight,
        })),
        lastCell: await rect(last),
        lastHit: await hit(last),
        footer: await rect(page.locator('ion-footer')),
        launcher: await rect(launcher),
        run: await rect(run),
        runHit: await hit(run),
        grid: await rect(grid),
        contentRect: await rect(content),
        theme: await page
          .getByRole('tab', {
            name: theme === 'light' ? 'Light' : 'Dark',
            exact: true,
          })
          .getAttribute('aria-selected'),
      };
      const expected = {
        width: 390,
        lastCell: 'Fictional row 60',
        rowCount: 60,
        lastCellCenterReachable: true,
        runCenterReachable: true,
        lastCellAboveFooter: true,
        noLauncherCellOverlap: true,
        noLauncherRunOverlap: true,
        themeSelected: 'true',
      };
      const checks = {
        width: observed.viewport.width === 390,
        lastHit: observed.lastHit.reachable,
        runHit: observed.runHit.reachable,
        aboveFooter:
          observed.lastCell.y >= 0 &&
          observed.lastCell.bottom <= observed.footer.y,
        cellClear: !overlap(observed.lastCell, observed.launcher),
        runClear: !overlap(observed.run, observed.launcher),
        theme: observed.theme === 'true',
      };
      // Loop exhaustion cannot pass a cell whose center is visible but whose edge is clipped.
      expected.lastCellFullyWithinVisibleContent = true;
      expected.lastCellFullyWithinGrid = true;
      checks.fullCellWithinContent =
        observed.lastCell.x >= Math.max(0, observed.contentRect.x) &&
        observed.lastCell.right <=
          Math.min(observed.viewport.width, observed.contentRect.right) &&
        observed.lastCell.y >= Math.max(0, observed.contentRect.y) &&
        observed.lastCell.bottom <=
          Math.min(
            664,
            observed.viewport.height,
            observed.contentRect.bottom,
            observed.footer.y,
          );
      checks.fullCellWithinGrid =
        observed.lastCell.x >= observed.grid.x &&
        observed.lastCell.right <= observed.grid.right &&
        observed.lastCell.y >= observed.grid.y &&
        observed.lastCell.bottom <= observed.grid.bottom;
      const shot = await screenshot(theme + '-' + consent + '-60rows');
      c.geometry.push({
        theme,
        consent,
        expected,
        observed,
        checks,
        screenshot: shot,
      });
      await save();
      for (const [k, v] of Object.entries(checks))
        expect(
          v,
          'Geometry ' + name + ' ' + theme + ' ' + consent + ' ' + k,
        ).toBe(true);
    }
    await geometry(
      'light',
      c.consentInitiallyVisible ? 'consent-visible' : 'consent-not-present',
    );
    if (c.consentInitiallyVisible) {
      await reject.click();
      await expect(reject).not.toBeVisible();
      await geometry('light', 'consent-rejected');
    }
    async function validateRecordedWire(frame, element, stage) {
      const includedPending = [...pending],
        includedGapiTasks = [...gapiBodyTasks],
        includedGapiResponses = [...gapiResponses];
      const boundary = {
        pending: includedPending.length,
        gapiBodyTasks: includedGapiTasks.length,
        gapiResponses: includedGapiResponses.length,
      };
      await Promise.all([...includedPending, ...includedGapiTasks]);
      const inbound = await element.evaluate((n) =>
        (window.__finalProofWire ?? []).map(({ event, data }) => ({
          sourceMatches: event.source === n.contentWindow,
          origin: event.origin,
          data,
        })),
      );
      const outbound = await frame.evaluate(() =>
        (window.__finalProofWire ?? []).map(({ event, data }) => ({
          sourceMatches: event.source === window.parent,
          origin: event.origin,
          data,
        })),
      );
      c.wire = { inbound, outbound };
      const unnamedFrame = await element.evaluate(
        (n) => !n.hasAttribute('name') && n.name === '',
      );
      const widgetWindowName = await frame.evaluate(() => window.name);
      c.bootstrapScriptResponses = includedGapiResponses.map(
        ({ observed, sourceFrame }) => ({
          ...observed,
          sourceMatches: sourceFrame === frame,
        }),
      );
      c.infrastructureHandshakes = [];
      for (const m of inbound) {
        expect(m.sourceMatches).toBe(true);
        expect(m.origin).toBe('https://improveit.now');
        if (typeof m.data === 'string') {
          expect(engine).toBe('webkit');
          expect(m.data).toBe('!_{"h":""}');
          expect(unnamedFrame).toBe(true);
          expect(widgetWindowName).toBe('');
          const proof = includedGapiResponses.filter(
            (r) => r.sourceFrame === frame,
          );
          expect(proof).toHaveLength(1);
          expect(proof[0].observed.url).toBe(gapiBootstrapSource.url);
          expect(proof[0].observed.status).toBe(200);
          expect(proof[0].observed.error).toBeNull();
          expect(proof[0].observed.sha256).toBe(gapiBootstrapSource.sha256);
          c.infrastructureHandshakes.push({
            kind: 'google-gapi-empty-frame-name-bootstrap',
            origin: m.origin,
            data: m.data,
            sourceMatches: m.sourceMatches,
            unnamedFrame,
            widgetWindowName,
            script: proof[0].observed,
          });
          continue;
        }
        expect(typeof m.data).toBe('object');
        expect(m.data).not.toBeNull();
        const readyWithChallenge =
          m.data.type === 'improveit:ready' &&
          Object.hasOwn(m.data, 'challenge');
        expect(Object.keys(m.data).sort()).toEqual(
          m.data.type === 'improveit:ready'
            ? readyWithChallenge
              ? ['challenge', 'type']
              : ['type']
            : ['generation', 'type'],
        );
        if (readyWithChallenge) {
          expect(typeof m.data.challenge).toBe('string');
          expect(m.data.challenge).toMatch(/^[-a-zA-Z0-9_]{16,100}$/);
        }
        expect(['improveit:ready', 'improveit:close']).toContain(m.data.type);
        if (m.data.type === 'improveit:close')
          expect(
            Number.isSafeInteger(m.data.generation) && m.data.generation > 0,
          ).toBe(true);
      }
      expect(c.infrastructureHandshakes.length).toBeLessThanOrEqual(1);
      for (const m of outbound) {
        expect(m.sourceMatches).toBe(true);
        expect(m.origin).toBe(parentOrigin);
        expect(Object.keys(m.data).sort()).toEqual([
          'generation',
          'theme',
          'themeRevision',
          'type',
        ]);
        expect(['improveit:init', 'improveit:theme']).toContain(m.data.type);
        expect(['light', 'dark']).toContain(m.data.theme);
        expect(
          Number.isSafeInteger(m.data.generation) &&
            m.data.generation > 0 &&
            Number.isSafeInteger(m.data.themeRevision) &&
            m.data.themeRevision > 0,
        ).toBe(true);
      }
      const inits = outbound
        .filter((m) => m.data.type === 'improveit:init')
        .map((m) => m.data);
      expect(inits.length).toBeGreaterThanOrEqual(2);
      for (let i = 1; i < inits.length; i++)
        expect(inits[i].generation).toBeGreaterThan(inits[i - 1].generation);
      expect(inbound.some((m) => m.data.type === 'improveit:ready')).toBe(true);
      expect(
        inbound.some(
          (m) =>
            m.data.type === 'improveit:close' &&
            m.data.generation === inits.at(-1).generation,
        ),
      ).toBe(true);
      (c.wireValidationStages ??= []).push({
        stage,
        inboundMessages: inbound.length,
        outboundMessages: outbound.length,
      });
      return boundary;
    }
    for (const theme of ['light', 'dark']) {
      if (theme === 'dark') {
        await page.getByTestId('theme-dark').click();
        await page.emulateMedia({ colorScheme: 'light' });
        await expect(page.locator('html')).toHaveClass(/ion-palette-dark/);
        await geometry('dark', 'consent-rejected-or-absent');
      }
      const before = c.requests.length;
      await launcher.click();
      await expect
        .poll(() =>
          page
            .frames()
            .some((f) => f.url().startsWith('https://improveit.now/widget?')),
        )
        .toBe(true);
      const frame = page
        .frames()
        .find((f) => f.url().startsWith('https://improveit.now/widget?'));
      const textarea = frame.getByRole('textbox', {
        name: 'Your feedback',
        exact: true,
      });
      await expect(textarea).toBeVisible({ timeout: 25000 });
      await expect(frame.locator('.widget-page')).toHaveAttribute(
        'data-theme',
        theme,
      );
      const frameURL = new URL(frame.url());
      expect(frameURL.origin).toBe('https://improveit.now');
      expect(frameURL.pathname).toBe('/widget');
      expect(frameURL.searchParams.get('space')).toBe('ao58m');
      expect(frameURL.searchParams.get('app')).toBe(
        fiddle
          ? '6ab80540f38eed0c2824cda29c3fcd2d'
          : '68be5a2b72bb6213ed8378a2aa3814c0',
      );
      expect(frameURL.searchParams.get('screen')).toBe(
        fiddle ? 'datatug-fiddle' : 'app',
      );
      expect(
        [...frameURL.searchParams.keys()].every((k) =>
          ['app', 'space', 'screen', 'theme', 'lang'].includes(k),
        ),
      ).toBe(true);
      const element = await frame.frameElement();
      retainedElement = element;
      const close = (
        await element.evaluateHandle(
          (n) =>
            n.parentElement.querySelector('button.close') ??
            n.parentElement.querySelector('button'),
        )
      ).asElement();
      if (!close) throw Error('Actual frame shell close unavailable');
      const draft = 'Fictional unsent final proof draft ' + canaries.query;
      if (!retainedFrame) {
        await textarea.fill(draft);
        retainedFrame = frame;
      } else expect(frame === retainedFrame).toBe(true);
      await expect(textarea).toHaveValue(draft);
      const referrer = await frame.evaluate(() => document.referrer);
      expect(referrer).toBe('');
      c.widget.push({
        theme,
        frameURL: frame.url(),
        referrer,
        frameBounds: await rect(element),
        composerBounds: await rect(textarea),
        screenshot: await screenshot(theme + '-widget-draft'),
        newRequestCount: c.requests.length - before,
      });
      await close.click();
      await expect(launcher).toBeFocused();
      await launcher.click();
      await expect(textarea).toHaveValue(draft);
      await textarea.click();
      await page.keyboard.press('Escape');
      await expect(launcher).toBeFocused();
      await validateRecordedWire(frame, element, 'theme-' + theme);
    }
    const navigation = page.locator('.mobile-workspace-navigation');
    await navigation.locator('ion-segment-button[value=editors]').click();
    await expect(
      navigation.getByRole('tab', { name: 'Editors', exact: true }),
    ).toHaveAttribute('aria-selected', 'true');
    await expect(query).toHaveText(c.sqlBefore ?? '');
    c.sqlPreservedAfterWidget = true;
    const rerunSQL = (c.sqlBefore ?? '').replace('n<60', 'n<59');
    expect(rerunSQL).not.toBe(c.sqlBefore);
    await query.fill(rerunSQL);
    await run.click();
    await expect(page.locator('.result-summary')).toContainText('59 rows', {
      timeout: 65000,
    });
    c.explicitRunAfterDismissal = true;
    c.distinctRerunSummary = await page.locator('.result-summary').innerText();
    await expect(query).toHaveText(rerunSQL);
    validateFinalEvidence = () => {
      expect(c.publicApp.length).toBeGreaterThan(0);
      for (const r of c.publicApp) expect(r.status).toBe(200);
      if (fiddle)
        expect(
          c.requests.some((r) => r.url === 'https://improveit.now/widget.js'),
        ).toBe(false);
      else {
        expect(c.sdk?.status).toBe(200);
        expect(c.sdk?.sha256).toBe(
          '05688a2ffab48fa2fb5691bd230be474c72c7cf4c84ca56765b59d9180586076',
        );
      }
      const wire = JSON.stringify(c.wire),
        external = JSON.stringify(
          c.requests.filter(
            (r) => new URL(r.url).origin !== new URL(route).origin,
          ),
        );
      const forbidden = [canaries.query, 'Fictional unsent final proof draft'];
      if (fiddle)
        forbidden.push(
          ...Object.values(canaries),
          snapshot.schemaSql,
          snapshot.seed.sql,
          snapshot.queries[0].sql,
        );
      for (const marker of forbidden) {
        expect(wire).not.toContain(marker);
        expect(external).not.toContain(marker);
      }
      expect(
        c.requests.filter((r) =>
          r.url.startsWith('https://improveit.now/widget?'),
        ).length,
      ).toBe(1);
      expect(c.blockedWrites).toEqual([]);
      expect(c.errors).toEqual([]);
    };
    validateFinalWire = async () => {
      if (!retainedFrame || !retainedElement)
        throw Error('Final retained feedback frame unavailable');
      finalObserverBoundary = await validateRecordedWire(
        retainedFrame,
        retainedElement,
        'final-after-distinct-rerun-and-drain',
      );
      c.completedFinalObserverBoundary = { ...finalObserverBoundary };
      assertObserverBoundary(finalObserverBoundary);
      validateFinalEvidence();
      c.finalWireValidated = true;
    };
    c.journeyActionsComplete = true;
  } catch (error) {
    c.failure = String(error);
    report.failures.push({ name, error: String(error) });
    try {
      c.failureScreenshot = await screenshot('failure');
    } catch {
      // Preserve the original acceptance failure if its screenshot also fails.
    }
  } finally {
    const observerResults = await Promise.allSettled([
      ...pending,
      ...gapiBodyTasks,
    ]);
    if (c.journeyActionsComplete && !c.failure) {
      try {
        expect(observerResults.every((r) => r.status === 'fulfilled')).toBe(
          true,
        );
        await validateFinalWire();
      } catch (error) {
        c.failure = String(error);
        report.failures.push({ name, error: String(error) });
      }
    }
    await context.close();
    c.contextClosed = true;
    if (c.finalWireValidated && !c.failure) {
      try {
        c.finalObserverCountsAfterClose = observerCounts();
        assertObserverBoundary(finalObserverBoundary);
        expect(
          gapiResponses.map(({ observed, sourceFrame }) => ({
            ...observed,
            sourceMatches: sourceFrame === retainedFrame,
          })),
        ).toEqual(c.bootstrapScriptResponses);
        validateFinalEvidence();
        c.passed = true;
      } catch (error) {
        c.failure = String(error);
        report.failures.push({ name, error: String(error) });
      }
    }
    await save();
  }

  await testInfo.attach('candidate-feedback-acceptance', {
    path: out + '/report.json',
    contentType: 'application/json',
  });
  expect(report.cases).toHaveLength(1);
  expect(report.failures).toEqual([]);
  expect(report.cases[0].passed).toBe(true);
  expect(report.cases[0].geometry.length).toBeGreaterThanOrEqual(2);
  return report.cases[0].geometry.length;
}
