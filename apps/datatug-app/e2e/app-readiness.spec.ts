import { expect, test } from './helpers/demodb-guard';
import { waitForAngularRoot } from './helpers/app-readiness';
import { activeChatRoute, waitForChatRoute } from './helpers/chat-demo-agent';
import { activeCliChatRoute, waitForCliChatRoute } from './helpers/cli-chat-readiness';

test('root admission waits for a late bootstrap attribute in controlled DOM', async ({ page }) => {
  await page.setContent('<sneat-datatug-root></sneat-datatug-root>');
  let admitted = false;
  const admission = waitForAngularRoot(page).then(
    () => {
      admitted = true;
    },
    (error: unknown) => error,
  );
  await expect(page.locator('sneat-datatug-root')).not.toHaveAttribute(
    'ng-version',
    /^\d/,
  );
  expect(admitted).toBe(false);

  await page.locator('sneat-datatug-root').evaluate((root) => {
    root.setAttribute('ng-version', '22.2.3');
  });
  expect(await admission).toBeUndefined();
  expect(admitted).toBe(true);
});

test('route admission prevents absent loading labels from passing Chat readiness', async ({ page }) => {
  await page.setContent(`
    <sneat-datatug-root ng-version="22.2.3">
      <ion-router-outlet id="main-content"></ion-router-outlet>
    </sneat-datatug-root>
  `);
  let admitted = false;
  const readiness = (async () => {
    await waitForChatRoute(page);
    await expect(
      activeChatRoute(page).getByText('Restoring chat session…'),
    ).toBeHidden();
    await expect(
      activeChatRoute(page).getByText('Loading project context…'),
    ).toBeHidden();
  })().then(
    () => {
      admitted = true;
    },
    (error: unknown) => error,
  );
  await expect(activeChatRoute(page)).toHaveCount(0);
  expect(admitted).toBe(false);

  // The real component initializes both states to loading before its first
  // view. Insert that same state with the route, rather than a later spinner.
  await page.locator('#main-content').evaluate((outlet) => {
    outlet.innerHTML = `
      <sneat-datatug-chat-page>
        <p>Restoring chat session…</p>
        <p>Loading project context…</p>
      </sneat-datatug-chat-page>
    `;
  });
  await expect(activeChatRoute(page)).toBeVisible();
  await expect(
    activeChatRoute(page).getByText('Restoring chat session…'),
  ).toBeVisible();
  expect(admitted).toBe(false);
  await activeChatRoute(page)
    .getByText('Restoring chat session…')
    .evaluate((label) => label.remove());
  await expect(
    activeChatRoute(page).getByText('Loading project context…'),
  ).toBeVisible();
  expect(admitted).toBe(false);
  await activeChatRoute(page)
    .getByText('Loading project context…')
    .evaluate((label) => label.remove());
  expect(await readiness).toBeUndefined();
  expect(admitted).toBe(true);
});

test('root admission fails at the normal assertion bound when bootstrap never arrives', async ({ page }) => {
  await page.setContent('<sneat-datatug-root></sneat-datatug-root>');
  await expect(waitForAngularRoot(page)).rejects.toMatchObject({
    matcherResult: {
      name: 'toHaveAttribute',
      pass: false,
      expected: /^\d/,
      timeout: 5_000,
    },
  });
  await expect(page.locator('sneat-datatug-root')).not.toHaveAttribute(
    'ng-version',
    /^\d/,
  );
});

test('Chat admission rejects a cached hidden route when no active route arrives', async ({ page }) => {
  await page.setContent(`
    <sneat-datatug-root ng-version="22.2.3">
      <ion-router-outlet id="main-content">
        <sneat-datatug-chat-page class="ion-page-hidden" style="display:none">
        </sneat-datatug-chat-page>
      </ion-router-outlet>
    </sneat-datatug-root>
  `);
  await expect(waitForChatRoute(page)).rejects.toThrow(/sneat-datatug-chat-page/);
});

test('CLI Chat admission waits for its own active route', async ({ page }) => {
  await page.setContent(`
    <sneat-datatug-root ng-version="22.2.3">
      <ion-router-outlet id="main-content">
        <sneat-datatug-chat-page>Legacy Chat</sneat-datatug-chat-page>
        <datatug-cli-chat-page class="ion-page-hidden" style="display:none">
          Cached CLI Chat
        </datatug-cli-chat-page>
      </ion-router-outlet>
    </sneat-datatug-root>
  `);
  let admitted = false;
  const readiness = waitForCliChatRoute(page).then(() => {
    admitted = true;
  });
  await expect(activeChatRoute(page)).toBeVisible();
  await expect(activeCliChatRoute(page)).toHaveCount(0);
  expect(admitted).toBe(false);

  await page.locator('datatug-cli-chat-page').evaluate((route) => {
    route.classList.remove('ion-page-hidden');
    route.removeAttribute('style');
  });
  await readiness;
  expect(admitted).toBe(true);
  await expect(activeCliChatRoute(page)).toHaveText('Cached CLI Chat');
});

test('CLI Chat admission rejects legacy and hidden routes at the normal bound', async ({ page }) => {
  await page.setContent(`
    <sneat-datatug-root ng-version="22.2.3">
      <ion-router-outlet id="main-content">
        <sneat-datatug-chat-page>Legacy Chat</sneat-datatug-chat-page>
        <datatug-cli-chat-page class="ion-page-hidden" style="display:none">
        </datatug-cli-chat-page>
      </ion-router-outlet>
    </sneat-datatug-root>
  `);
  await expect(waitForCliChatRoute(page)).rejects.toMatchObject({
    matcherResult: { name: 'toBeVisible', pass: false, timeout: 5_000 },
  });
  await expect(activeChatRoute(page)).toBeVisible();
  await expect(activeCliChatRoute(page)).toHaveCount(0);
});
