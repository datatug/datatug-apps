import { expect, type Page } from '@playwright/test';

/** Document load can finish before Angular has bootstrapped the app root. */
export async function waitForAngularRoot(page: Page): Promise<void> {
  await expect(page.locator('sneat-datatug-root')).toHaveAttribute(
    'ng-version',
    /^\d/,
  );
}
