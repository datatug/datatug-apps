import assert from 'node:assert/strict';
import { test } from 'node:test';
import checkout from '../../playwright.checkout.config.ts';
import demoSqlite from '../../playwright.demo-sqlite.config.ts';
import queryMobile from '../../playwright.query-mobile.config.ts';

const lanes = { checkout, demoSqlite, queryMobile };
const isWebkit = (use: { browserName?: string; defaultBrowserType?: string } | undefined): boolean =>
  (use?.browserName ?? use?.defaultBrowserType) === 'webkit';

for (const [name, config] of Object.entries(lanes)) {
  test(`${name}: WebKit does not trace every first attempt, which hangs browserContext.close`, () => {
    const webkit = (config.projects ?? []).filter((project) => isWebkit(project.use));
    assert.ok(webkit.length > 0, 'expected a WebKit project');
    for (const project of webkit) assert.equal(project.use?.trace, 'on-first-retry');
  });

  test(`${name}: other browsers keep the lane's trace setting`, () => {
    for (const project of config.projects ?? [])
      if (!isWebkit(project.use)) assert.equal(project.use?.trace, undefined);
  });
}
