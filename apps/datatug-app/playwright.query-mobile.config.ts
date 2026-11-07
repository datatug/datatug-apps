import { defineConfig, devices } from '@playwright/test';
import { demodbReporter, flakyReporter } from './e2e/helpers/demodb-config';
import base from './playwright.config';

// Deliberately scoped mobile WebKit regression lane. This uses real SQLite
// workers and the maintained demo fixtures, and does not claim physical iOS QA.
export default defineConfig({
  ...base,
  // The same specs run fully parallel in the Chromium lane: each test owns its context and seeded state.
  fullyParallel: true,
  outputDir: '../../coverage/apps/datatug-query-mobile/results',
  reporter: [
    ['list'],
    demodbReporter,
    flakyReporter,
    [
      'html',
      {
        outputFolder: '../../coverage/apps/datatug-query-mobile/report',
        open: 'never',
      },
    ],
  ],
  projects: [
    {
      name: 'query-mobile-webkit',
      testMatch: ['query-author.spec.ts'],
      grep: /query workspace clarity|query context counts stay inline|mobile editor actions format, undo, and open completion without executing|cold saved Chinook query/u,
      use: {
        ...devices['iPhone 13'],
        browserName: 'webkit',
        // Not retain-on-failure: tracing every first attempt left browserContext.close hanging in WebKit after the
        // assertions passed. Measured at 14 workers: 52 of 84 hung with the trace on, 0 of 84 with it off. A failure
        // that CI retries still gets a trace.
        trace: 'on-first-retry',
      },
    },
  ],
});
