import { test } from '@playwright/test';
import { feedbackAcceptance } from './feedback-acceptance.mjs';

// Three surfaces in Chromium and WebKit: six required candidate cases.
for (const route of [
  'https://querydock.run/',
  'https://querydock.run/sql/',
  'https://datatug.app/fiddle/import#fictional_url_private_73191',
]) {
  test(`Candidate feedback: native mobile geometry, retained theme/draft and exact privacy wire on ${new URL(route).pathname} @live-network`, async ({
    browser,
    browserName,
  }, testInfo) => {
    test.skip(
      process.env['DATATUG_FIDDLE_FEEDBACK_LIVE'] !== '1',
      'Explicit read-only live widget acceptance only',
    );
    const fiddle = process.env['DATATUG_FIDDLE_E2E_ORIGIN'];
    const querydock = process.env['QUERYDOCK_FEEDBACK_E2E_ORIGIN'];
    if (!fiddle || !querydock)
      throw new Error('Both owned candidate Workers are required');
    await feedbackAcceptance(
      browser,
      browserName,
      route,
      { fiddle, querydock },
      testInfo,
    );
  });
}
