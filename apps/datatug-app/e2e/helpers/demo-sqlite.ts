import { BrowserContext, Page } from '@playwright/test';
import { DEMODB_HOST } from './demodb-guard';

/** Every request any page or worker of the context makes to demodb.dev. */
export function trackDemodbRequests(context: BrowserContext): string[] {
  const urls: string[] = [];
  context.on('request', (request) => {
    if (DEMODB_HOST.test(new URL(request.url()).hostname)) urls.push(request.url());
  });
  return urls;
}

/** Whether this browser context gives pages OPFS (asked of the browser itself, on the app's origin).
 * The page may not yet have rendered the dataset list when the check runs, and the browser capability itself is
 * independent of that UI state. We only need the app shell to be reachable; the OPFS probe is the real signal.
 */
export async function hasOpfs(page: Page): Promise<boolean> {
  await page.goto('/demo/sqlite', { waitUntil: 'load' });
  await page.waitForLoadState('domcontentloaded').catch(() => undefined);
  return page.evaluate(async () => {
    try {
      await navigator.storage.getDirectory();
      return true;
    } catch {
      return false;
    }
  });
}
