/** Owner: QueryDock deploy Playwright runner; dispose tears down workerd/listener. */
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { localWorker } from './local.mjs';
import { safariFixturePackage } from './safari-fixtures.mjs';
let fixtures;
let worker;
let child;
let stopped = false;
const stop = () => {
  stopped = true;
  child?.kill('SIGTERM');
};
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
try {
  fixtures = await safariFixturePackage('dist/apps/querydock-deploy');
  if (stopped)
    throw new Error('Browser runner interrupted during fixture preparation');
  worker = localWorker(fixtures.directory);
  const origin = (await worker.ready).origin;
  if (stopped)
    throw new Error('Browser runner interrupted during initialization');
  console.log(
    `QueryDock deploy browser owner pid=${process.pid} origin=${origin}; teardown=Miniflare.dispose`,
  );
  child = spawn(
    process.execPath,
    [
      'node_modules/@playwright/test/cli.js',
      'test',
      '-c',
      'apps/querydock-app/playwright.config.ts',
      '--grep',
      'real bindings|DuckDB CDN|engine loading|publishing:|Worker CSP|Worker PostgreSQL empty setup|homepage:|analytics:|portable:|curated:|Safari:',
      ...process.argv.slice(2),
      // A private repository's runner has 2 vCPUs, where Playwright's default is one worker.
      `--workers=${process.env['CI'] ? 2 : 1}`,
    ],
    {
      stdio: 'inherit',
      env: {
        ...process.env,
        QUERYDOCK_E2E_ORIGIN: origin,
        QUERYDOCK_WORKER_PREVIEW: '1',
        QUERYDOCK_E2E_ARTIFACTS:
          process.env['QUERYDOCK_E2E_ARTIFACTS'] ??
          resolve('coverage/apps/querydock-app-deploy-e2e/results'),
      },
    },
  );
  process.exitCode = await new Promise((done, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => done(code ?? 1));
  });
} finally {
  process.removeListener('SIGINT', stop);
  process.removeListener('SIGTERM', stop);
  try {
    await worker?.dispose();
  } finally {
    await fixtures?.dispose();
  }
  console.log(`QueryDock deploy browser workerd closed pid=${process.pid}`);
}
