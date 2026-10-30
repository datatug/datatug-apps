import assert from 'node:assert/strict';
import { test } from 'node:test';
import config from '../../playwright.query-mobile.config.ts';

test('the mobile WebKit lane does not trace every first attempt, which hangs browserContext.close', () => {
  assert.equal(config.projects?.[0]?.use?.trace, 'on-first-retry');
});
