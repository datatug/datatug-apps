import type { BrowserContext } from '@playwright/test';

/** Quiesce producers, then drain the context-owned fetches before page routing. */
export async function drainRoutes(context: BrowserContext): Promise<void> {
  const pages = context.pages();
  await Promise.all(pages.map((page) => page.goto('about:blank')));
  // Removing page interception first can continue context-owned routes while
  // route.fetch() is pending; their later fulfill then sees an already handled route.
  await context.unrouteAll({ behavior: 'wait' });
  await Promise.all(pages.map((page) => page.unrouteAll({ behavior: 'wait' })));
}
