/** Real production packages and owned workerd; no engine route fulfillment or CDN substitution. */
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { pwaVersions } from './pwa-versions.mjs';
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
  worker = await pwaVersions();
  const origin = worker.origin;
  if (stopped)
    throw new Error('Offline browser runner interrupted during startup');
  child = spawn(
    process.execPath,
    [
      'node_modules/@playwright/test/cli.js',
      'test',
      '-c',
      'apps/querydock-app/playwright.pwa.config.ts',
      ...process.argv.slice(2),
    ],
    {
      stdio: 'inherit',
      env: {
        ...process.env,
        QUERYDOCK_E2E_ORIGIN: origin,
        QUERYDOCK_E2E_ARTIFACTS:
          process.env['QUERYDOCK_E2E_ARTIFACTS'] ??
          resolve('coverage/apps/querydock-app-pwa/results'),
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
  await worker?.dispose();
  console.log(`QueryDock offline workerd closed pid=${process.pid}`);
}
