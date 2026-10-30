import { spawn } from 'node:child_process';
import { closeSync, openSync } from 'node:fs';
import { stopOwnedProxy, type CleanupDependencies } from './cleanup';
import type { OwnedProcess } from './state';

export interface ProxyLaunch {
  /** Absolute path to `delay-proxy.mjs`. */
  readonly script: string;
  readonly port: number;
  readonly target: string;
  readonly delayMs: number;
  readonly method: string;
  readonly pathPattern: string;
  readonly log: string;
  /** Unique per run, and passed to the child so its argv proves ownership. */
  readonly token: string;
}

/**
 * Ownership is announced synchronously right after `spawn` returns, before any
 * readiness probe may await. The caller persists that record first, so a crash
 * or a failed probe still leaves the exact PID/token for teardown.
 */
export interface ProxyLifecycleHooks {
  readonly spawned: (proxy: OwnedProcess) => void;
  /** Called only after the failed-start child is verified gone. */
  readonly stopped: (proxy: OwnedProcess) => void;
}

export interface ProxyStartupDependencies {
  readonly probe?: (port: number) => Promise<boolean>;
  readonly readyDeadlineMs?: number;
  readonly sleep?: (ms: number) => void;
  readonly stopping?: CleanupDependencies;
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

async function probeHealth(port: number): Promise<boolean> {
  const response = await fetch(`http://127.0.0.1:${port}/__health`);
  return response.ok;
}

async function waitForHealth(
  port: number,
  deadlineMs: number,
  dependencies: ProxyStartupDependencies,
): Promise<void> {
  const probe = dependencies.probe ?? probeHealth;
  const pause = dependencies.sleep ?? sleep;
  const deadline = Date.now() + deadlineMs;
  let last: unknown;
  while (Date.now() < deadline) {
    try {
      if (await probe(port)) return;
    } catch (error) {
      last = error;
    }
    await pause(250);
  }
  throw new Error(
    `delay proxy on ${port} did not become ready${last ? `: ${String(last)}` : ''}`,
  );
}

/**
 * Starts one owned delay proxy and returns its exact identity. The child is
 * recorded before readiness is awaited; a child that never becomes ready is
 * stopped and reported as stopped, so no owned process is left behind.
 */
export async function startOwnedProxy(
  launch: ProxyLaunch,
  hooks: ProxyLifecycleHooks,
  dependencies: ProxyStartupDependencies = {},
): Promise<OwnedProcess> {
  const fd = openSync(launch.log, 'a');
  let pid: number | undefined;
  try {
    const child = spawn(
      process.execPath,
      [
        launch.script,
        String(launch.port),
        launch.target,
        String(launch.delayMs),
        launch.method,
        launch.pathPattern,
        '--owner',
        launch.token,
      ],
      { stdio: ['ignore', fd, fd] },
    );
    pid = child.pid;
  } finally {
    closeSync(fd);
  }
  if (!pid) throw new Error('The owned delay proxy did not start.');
  const proxy: OwnedProcess = Object.freeze({
    pid,
    token: launch.token,
    port: launch.port,
    method: launch.method,
    pathPattern: launch.pathPattern,
    log: launch.log,
  });
  hooks.spawned(proxy);
  try {
    await waitForHealth(launch.port, dependencies.readyDeadlineMs ?? 10_000, dependencies);
  } catch (error) {
    const failures = stopOwnedProxy(proxy, dependencies.stopping);
    if (failures.length)
      throw new Error(
        `${(error as Error).message}; its owned process could not be stopped: ${failures.join('; ')}`,
        { cause: error },
      );
    hooks.stopped(proxy);
    throw error;
  }
  return proxy;
}
