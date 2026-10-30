import { expect, type Locator, type Page } from '@playwright/test';
import { waitForAngularRoot } from './app-readiness';

export const activeCliChatRoute = (page: Page): Locator =>
  page.locator(
    'ion-router-outlet#main-content > datatug-cli-chat-page:not(.ion-page-hidden)',
  );

/** The capability route must render CLI chat before its content is asserted. */
export async function waitForCliChatRoute(page: Page): Promise<void> {
  await waitForAngularRoot(page);
  await expect(activeCliChatRoute(page)).toBeVisible();
}
