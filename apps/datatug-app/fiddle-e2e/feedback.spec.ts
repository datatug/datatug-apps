import { test, expect } from '@playwright/test';
import { snapshot } from './fiddle-fixtures';

type FeedbackWireCapture = { event: MessageEvent; data: unknown };
type ObservedFeedbackWindow = Window & {
  __fiddleFeedbackWire?: FeedbackWireCapture[];
};

// This opt-in journey uses the real public widget/API, never a demo or invented ack.
// The local owned Worker still serves every first-party app/engine asset and CSP.
test('Fiddle first-party shell opens the real fixed widget without exporting local context @live-network', async ({
  page,
  context,
}) => {
  test.skip(
    process.env['DATATUG_FIDDLE_FEEDBACK_LIVE'] !== '1',
    'Explicit live read-only widget acceptance only',
  );
  const localOrigin = process.env['DATATUG_FIDDLE_E2E_ORIGIN'];
  if (!localOrigin) throw new Error('Owned Fiddle Worker is required');
  const canaries = {
    url: 'fictional_fiddle_url_canary_9182',
    title: 'fictional_fiddle_title_canary_9183',
    query: 'fictional_fiddle_query_canary_9184',
    seed: 'fictional_fiddle_seed_canary_9185',
    parameter: 'fictional_fiddle_parameter_canary_9186',
    token: 'fictional_not_a_credential_canary_9187',
  };
  const requests: {
    url: string;
    body: string | null;
    parent: boolean;
    referer: string | undefined;
  }[] = [];
  context.on('request', (request) => {
    requests.push({
      url: request.url(),
      body: request.postData(),
      parent: request.frame() === page.mainFrame(),
      referer: request.headers()['referer'],
    });
  });
  // Observe native receiver events before either document's scripts execute.
  // Keep the MessageEvent only to verify its actual WindowProxy below; this
  // does not wrap postMessage, inject a protocol message or observe Workers.
  await context.addInitScript(() => {
    const parentDocument =
      window === window.top && location.origin === 'https://datatug.app';
    const feedbackDocument =
      location.origin === 'https://improveit.now' &&
      location.pathname === '/widget';
    if (!parentDocument && !feedbackDocument) return;
    const wire: FeedbackWireCapture[] = [];
    (window as ObservedFeedbackWindow).__fiddleFeedbackWire = wire;
    window.addEventListener('message', (event) => {
      if (
        (parentDocument && event.origin === 'https://improveit.now') ||
        (feedbackDocument &&
          event.origin === 'https://datatug.app' &&
          event.source === window.parent)
      ) {
        wire.push({ event, data: structuredClone(event.data) });
      }
    });
  });
  await context.route('https://datatug.app/**', async (route) => {
    if (!['GET', 'HEAD'].includes(route.request().method()))
      throw new Error('Unexpected parent write');
    const url = new URL(route.request().url());
    const local = new URL(url.pathname + url.search, localOrigin);
    await route.fulfill({
      response: await route.fetch({ url: local.toString() }),
    });
  });
  const parentUrl = 'https://datatug.app/fiddle/import#' + canaries.url;
  await page.goto(parentUrl);
  const launcher = page.getByRole('button', {
    name: 'Suggest an improvement',
    exact: true,
  });
  await expect(launcher).toBeVisible();
  expect(
    requests.filter((r) => r.url.startsWith('https://improveit.now/')),
  ).toEqual([]);
  // Programmatic click must not create a frame or start a network attempt.
  await launcher.evaluate((node) => (node as HTMLButtonElement).click());
  expect(page.frames()).toHaveLength(1);
  expect(
    requests.filter((r) => r.url.startsWith('https://improveit.now/')),
  ).toEqual([]);
  const value = snapshot('postgres');
  value.title = canaries.title;
  value.seed.sql += ` INSERT INTO ports VALUES (3, '${canaries.seed}'); INSERT INTO visits VALUES (3, 0);`;
  value.queries[1].sql =
    value.queries[1].sql.replace(":note = 'private_value_6859'", ":note <> ''") +
    '\n-- ' + canaries.query;
  expect(value.queries[1].sql).toContain(":note <> ''");
  const note = value.queries[1].parameters.note;
  if (!note) throw new Error('Selected fixture query requires its note parameter');
  note.value = canaries.parameter + ' ' + canaries.token;
  await page
    .getByLabel('Fiddle JSON file')
    .setInputFiles({
      name: 'fictional.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(value)),
    });
  await expect(
    page.getByRole('status').filter({ hasText: 'Ready to run ·' }),
  ).toBeVisible();
  expect(await page.locator('.result-summary').count()).toBe(0);
  const publicApp = page.waitForResponse((response) =>
    response.url().endsWith('/v0/improveit/public_app'),
  );
  await launcher.click();
  await expect
    .poll(() =>
      page
        .frames()
        .some((frame) =>
          frame.url().startsWith('https://improveit.now/widget?'),
        ),
    )
    .toBe(true);
  const frame = page
    .frames()
    .find((candidate) =>
      candidate.url().startsWith('https://improveit.now/widget?'),
    );
  if (!frame) throw new Error('Real feedback widget frame was not created');
  const metadata = await publicApp;
  expect(metadata.ok()).toBe(true);
  const feedback = frame.getByRole('textbox', {
    name: 'Your feedback',
    exact: true,
  });
  await expect(feedback).toBeVisible();
  expect(await frame.evaluate(() => document.referrer)).toBe('');
  const url = new URL(frame.url());
  expect([...url.searchParams.keys()].sort()).toEqual([
    'app',
    'lang',
    'screen',
    'space',
    'theme',
  ]);
  expect(url.searchParams.get('app')).toBe('6ab80540f38eed0c2824cda29c3fcd2d');
  expect(url.searchParams.get('space')).toBe('ao58m');
  expect(url.searchParams.get('screen')).toBe('datatug-fiddle');
  const element = await frame.frameElement();
  const close = (
    await element.evaluateHandle((node) => {
      const parent = node.parentElement;
      if (!parent) throw new Error('Feedback frame has no shell');
      const button = parent.querySelector('button');
      if (!button) throw new Error('Feedback shell has no close button');
      return button;
    })
  ).asElement();
  if (!close) throw new Error('Feedback close handle is not an element');
  await feedback.fill('Fictional unsent feedback draft.');
  await close.click();
  await expect(launcher).toBeFocused();
  const documentCount = requests.filter((r) =>
    r.url.startsWith('https://improveit.now/widget?'),
  ).length;
  await launcher.click();
  await expect(feedback).toHaveValue('Fictional unsent feedback draft.');
  expect(
    requests.filter((r) => r.url.startsWith('https://improveit.now/widget?')),
  ).toHaveLength(documentCount);
  await feedback.focus();
  await page.keyboard.press('Escape');
  await expect(launcher).toBeFocused();
  await page.getByRole('button', { name: 'Quick Run', exact: true }).click();
  await expect(page.locator('.result-summary')).toContainText('1 rows');
  await expect(page.locator('.grid-pane')).toContainText('東京');

  // Keep the whole scrolling viewport above the prominent launcher, including
  // after a viewport/theme change. A visible last row must never sit behind it.
  await page.setViewportSize({ width: 390, height: 664 });
  for (const theme of ['light', 'dark']) {
    await page.getByTestId('theme-' + theme).click();
    await expect
      .poll(
        async () => {
          const content = await page.locator('ion-content').boundingBox();
          const feedbackButton = await launcher.boundingBox();
          const footer = await page.locator('ion-footer').boundingBox();
          return (
            !!content &&
            !!feedbackButton &&
            !!footer &&
            content.y + content.height + 8 <= feedbackButton.y &&
            feedbackButton.y + feedbackButton.height <= footer.y
          );
        },
        { message: 'Feedback must have its own clearance above the Run footer' },
      )
      .toBe(true);
    await expect(
      page.getByRole('button', { name: 'Quick Run', exact: true }),
    ).toBeInViewport();
  }
  await launcher.click();
  await expect(feedback).toHaveValue('Fictional unsent feedback draft.');
  expect(
    requests.filter((r) => r.url.startsWith('https://improveit.now/widget?')),
  ).toHaveLength(documentCount);
  await feedback.focus();
  await page.keyboard.press('Escape');
  await expect(launcher).toBeFocused();

  // Read only this retained feedback iframe's real receiver channel. Inbound
  // parent events must carry this exact iframe WindowProxy, not another frame.
  const inbound = await element.evaluate((node) =>
    ((window as ObservedFeedbackWindow).__fiddleFeedbackWire ?? []).map(
      ({ event, data }) => ({
        currentFrame:
          event.source === (node as HTMLIFrameElement).contentWindow,
        origin: event.origin,
        data,
      }),
    ),
  );
  const outbound = await frame.evaluate(() =>
    ((window as ObservedFeedbackWindow).__fiddleFeedbackWire ?? []).map(
      ({ event, data }) => ({
        currentParent: event.source === window.parent,
        origin: event.origin,
        data,
      }),
    ),
  );
  await test.info().attach('feedback-message-wire', {
    body: JSON.stringify({ inbound, outbound }, null, 2),
    contentType: 'application/json',
  });
  expect(inbound.length).toBeGreaterThanOrEqual(2);
  expect(outbound.length).toBeGreaterThanOrEqual(2);
  for (const message of inbound) {
    expect(message.currentFrame).toBe(true);
    expect(message.origin).toBe('https://improveit.now');
    const data = message.data as Record<string, unknown>;
    expect(data).not.toBeNull();
    expect(Array.isArray(data)).toBe(false);
    if (data['type'] === 'improveit:ready') {
      expect(Object.keys(data)).toEqual(['type']);
    } else {
      expect(data['type']).toBe('improveit:close');
      expect(Object.keys(data).sort()).toEqual(['generation', 'type']);
      expect(Number.isSafeInteger(data['generation'])).toBe(true);
      expect(data['generation'] as number).toBeGreaterThan(0);
    }
  }
  for (const message of outbound) {
    expect(message.currentParent).toBe(true);
    expect(message.origin).toBe('https://datatug.app');
    const data = message.data as Record<string, unknown>;
    expect(data).not.toBeNull();
    expect(Array.isArray(data)).toBe(false);
    expect(['improveit:init', 'improveit:theme']).toContain(data['type']);
    expect(Object.keys(data).sort()).toEqual([
      'generation',
      'theme',
      'themeRevision',
      'type',
    ]);
    expect(['light', 'dark']).toContain(data['theme']);
    for (const key of ['generation', 'themeRevision']) {
      expect(Number.isSafeInteger(data[key])).toBe(true);
      expect(data[key] as number).toBeGreaterThan(0);
    }
  }
  const initMessages = outbound
    .map((message) => message.data as Record<string, unknown>)
    .filter((data) => data['type'] === 'improveit:init');
  expect(initMessages).toHaveLength(3);
  expect(initMessages[1]['generation'] as number).toBeGreaterThan(
    initMessages[0]['generation'] as number,
  );
  expect(initMessages[2]['generation'] as number).toBeGreaterThan(
    initMessages[1]['generation'] as number,
  );
  expect(inbound.map((message) => message.data)).toContainEqual({
    type: 'improveit:ready',
  });
  expect(inbound.map((message) => message.data)).toContainEqual({
    type: 'improveit:close',
    generation: initMessages[1]['generation'],
  });
  expect(inbound.map((message) => message.data)).toContainEqual({
    type: 'improveit:close',
    generation: initMessages[2]['generation'],
  });
  const forbiddenPayloads = [
    ...Object.values(canaries),
    parentUrl,
    '#' + canaries.url,
    value.schemaSql,
    value.seed.sql,
    value.queries[1].sql,
    'Fictional unsent feedback draft.',
  ];
  const wirePayloads = JSON.stringify({ inbound, outbound });
  for (const forbidden of forbiddenPayloads) {
    expect(wirePayloads).not.toContain(forbidden);
  }
  expect(
    requests.some(
      (r) => r.parent && r.url.startsWith('https://improveit.now/'),
    ),
  ).toBe(false);
  expect(
    requests.some((r) => r.url === 'https://improveit.now/widget.js'),
  ).toBe(false);
  for (const request of requests.filter(
    (r) => !r.url.startsWith('https://datatug.app/'),
  )) {
    for (const forbidden of forbiddenPayloads) {
      expect(JSON.stringify(request)).not.toContain(forbidden);
    }
  }
  const widgetRequest = requests.find((r) =>
    r.url.startsWith('https://improveit.now/widget?'),
  );
  if (!widgetRequest)
    throw new Error('Feedback document request was not observed');
  expect(widgetRequest.referer).toBeUndefined();
  expect(
    requests.filter((r) =>
      /\/(submit|interview|comment|support)$/.test(new URL(r.url).pathname),
    ),
  ).toEqual([]);
});
