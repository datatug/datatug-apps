import { readFile } from 'node:fs/promises';
export const readyFile =
  process.env.DATATUG_SUMMARY_BROWSER_READY ||
  '/private/tmp/datatug-everywhere-summary-01a17328/browser-ready.json';
export async function readyConfig() {
  const ready = JSON.parse(await readFile(readyFile, 'utf8'));
  ready.userPassword = ready.userPassword || ready.password;
  const api = new URL(ready.apiBase);
  if (
    api.href !== 'http://127.0.0.1:18492/v0/' ||
    api.protocol !== 'http:' ||
    api.hostname !== '127.0.0.1' ||
    !api.port ||
    api.pathname !== '/v0/' ||
    api.search ||
    api.hash ||
    api.username ||
    api.password ||
    ready.authEmulator !== 'http://127.0.0.1:18490' ||
    ready.projectID !== 'demo-datatug-everywhere-summary' ||
    ready.frontendOrigin !== 'http://localhost:18491'
  )
    throw new Error(
      'Reference harness requires the exact owned demo emulator/loopback contract.',
    );
  for (const key of ['spaceID', 'project', 'environment'])
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(ready[key]))
      throw new Error('Invalid synthetic scope');
  if (
    !/^[A-Za-z0-9_-]{43}$/.test(ready.summaryId) ||
    typeof ready.userEmail !== 'string' ||
    typeof ready.userPassword !== 'string' ||
    typeof ready.foreignEmail !== 'string'
  )
    throw new Error('Missing synthetic fixture identity');
  return ready;
}
export function browserConfig(ready) {
  const {
    apiBase,
    authEmulator,
    projectID,
    frontendOrigin,
    spaceID,
    project,
    environment,
    summaryId,
  } = ready;
  return {
    apiBase,
    authEmulator,
    projectID,
    frontendOrigin,
    spaceID,
    project,
    environment,
    summaryId,
  };
}
