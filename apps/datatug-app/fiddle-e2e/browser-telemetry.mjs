/** Cgroup observations for the owned Linux CI browser phase; no process control or daemon. */
import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { linuxPressure, assertNoPressure } from './linux-pressure.mjs';

export async function browserTelemetry(directory) {
  await mkdir(directory, { recursive: true });
  const file = join(directory, 'resource-observations.jsonl');
  await writeFile(file, '', { flag: 'wx' });
  let first,
    last,
    error,
    count = 0;
  const monitor = await linuxPressure();
  const sample = async (event) => {
    const pressure = await monitor.sample();
    const record = {
      event,
      utc: new Date().toISOString(),
      monotonicNs: process.hrtime.bigint().toString(),
      pressure,
      sequence: count++,
    };
    first ??= record;
    last = record;
    await appendFile(file, JSON.stringify(record) + '\n');
  };
  await sample('start');
  let pending = Promise.resolve();
  const timer = setInterval(() => {
    pending = pending
      .then(() => sample('sample'))
      .catch((failure) => {
        error = failure;
      });
  }, 1000);
  return async (exitCode) => {
    clearInterval(timer);
    await pending;
    await sample(exitCode === 0 ? 'normal-exit' : 'failed-exit');
    if (error) throw error;
    assertNoPressure(first.pressure, last.pressure);
  };
}
