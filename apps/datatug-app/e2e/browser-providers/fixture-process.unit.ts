import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { stopOwnedProxy } from './cleanup.ts';
import { startOwnedProxy } from './fixture-process.ts';
import type { OwnedProcess } from './state.ts';

const script = join(import.meta.dirname, 'delay-proxy.mjs');

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('no port')));
        return;
      }
      server.close((error) => (error ? reject(error) : resolve(address.port)));
    });
  });
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function waitUntilGone(pid: number): Promise<boolean> {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (!alive(pid)) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return !alive(pid);
}

test('ownership is recorded before readiness, and a ready proxy is stopped by its own token', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'datatug-browser-provider-process-'));
  const log = join(dir, 'proxy.log');
  writeFileSync(log, '');
  const port = await freePort();
  const spawned: OwnedProcess[] = [];
  const stopped: OwnedProcess[] = [];
  const probe = async (): Promise<boolean> => {
    // The record must already exist while readiness is still being awaited.
    assert.equal(spawned.length, 1, 'ownership is recorded before the readiness probe');
    return true;
  };
  const proxy = await startOwnedProxy(
    {
      script,
      port,
      target: 'http://127.0.0.1:9',
      delayMs: 0,
      method: 'GET',
      pathPattern: '^/orders$',
      log,
      token: 'datatug-browser-provider-1-proxy-test',
    },
    {
      spawned: (owned) => spawned.push(owned),
      stopped: (owned) => stopped.push(owned),
    },
    { probe },
  );

  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].pid, proxy.pid);
  assert.equal(stopped.length, 0);
  const failures = stopOwnedProxy(proxy);
  assert.deepEqual(failures, []);
  assert.equal(await waitUntilGone(proxy.pid), true, 'the owned proxy is gone after teardown');
});

test('a proxy that never becomes ready is stopped and leaves no owned process behind', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'datatug-browser-provider-process-'));
  const log = join(dir, 'proxy.log');
  writeFileSync(log, '');
  const port = await freePort();
  const spawned: OwnedProcess[] = [];
  const stopped: OwnedProcess[] = [];

  await assert.rejects(
    startOwnedProxy(
      {
        script,
        port,
        target: 'http://127.0.0.1:9',
        delayMs: 0,
        method: 'GET',
        pathPattern: '^/orders$',
        log,
        token: 'datatug-browser-provider-2-proxy-test',
      },
      {
        spawned: (owned) => spawned.push(owned),
        stopped: (owned) => stopped.push(owned),
      },
      {
        probe: async () => false,
        readyDeadlineMs: 300,
        sleep: async () => undefined,
      },
    ),
    /did not become ready/u,
  );

  assert.equal(spawned.length, 1, 'the failed-start child was recorded first');
  assert.equal(stopped.length, 1, 'the failed-start child was verified stopped');
  assert.equal(stopped[0].pid, spawned[0].pid);
  assert.equal(
    await waitUntilGone(spawned[0].pid),
    true,
    'no owned process is left behind after a readiness failure',
  );
});

test('an unknown fixture selector is refused before binding and leaves no process behind', async () => {
  const port = await freePort();
  const result = spawnSync(
    process.execPath,
    [
      script,
      String(port),
      'http://127.0.0.1:9',
      '0',
      'GET',
      'unknown-route',
      '--owner',
      'datatug-browser-provider-3-proxy-test',
    ],
    { encoding: 'utf8', timeout: 1000 },
  );

  // A refused selector exits promptly instead of listening with a dynamic regexp.
  assert.equal(result.error, undefined, 'the proxy exits on its own within the timeout');
  assert.equal(result.status, 2, 'an unknown fixture selector exits with status 2');
  assert.match(String(result.stderr), /refuses an unknown fixture selector/u);
  assert.doesNotMatch(String(result.stderr), /unknown-route/u, 'the rejected selector is never echoed');
  assert.ok(result.pid > 0);
  assert.equal(alive(result.pid), false, 'the refused child does not linger');
});
