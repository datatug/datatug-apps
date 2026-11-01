import type { Browser, TestInfo } from '@playwright/test';
export function feedbackAcceptance(
  browser: Browser,
  engine: string,
  route: string,
  origins: { fiddle: string; querydock: string },
  testInfo: TestInfo,
): Promise<number>;
