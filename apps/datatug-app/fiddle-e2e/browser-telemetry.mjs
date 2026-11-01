/** Cgroup observations for the owned Linux CI browser phase; no process control or daemon. */
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function browserTelemetry(directory) {
  await mkdir(directory, { recursive: true });
  const file = join(directory, 'resource-observations.jsonl');
  await writeFile(file, '', { flag: 'wx' });
  let first,
    last,
    error,
    count = 0;
  const sample = async (event) => {
    const cgroup = {};
    for (const name of [
      'memory.events',
      'pids.events',
      'memory.current',
      'memory.peak',
      'pids.current',
      'pids.peak',
    ])
      cgroup[name] = (await readFile('/sys/fs/cgroup/' + name, 'utf8')).trim();
    const record = {
      event,
      utc: new Date().toISOString(),
      monotonicNs: process.hrtime.bigint().toString(),
      cgroup,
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
    for (const name of ['memory.events', 'pids.events']) {
      const counters = (record) =>
        Object.fromEntries(
          record.cgroup[name].split('\n').map((line) => {
            const match = /^([a-z_]+) (\d+)$/.exec(line);
            if (!match) throw new Error('Malformed resource counter');
            return [match[1], Number(match[2])];
          }),
        );
      const before = counters(first),
        after = counters(last);
      for (const key of name === 'memory.events'
        ? ['max', 'oom', 'oom_kill', 'oom_group_kill']
        : ['max'])
        if ((after[key] ?? 0) !== (before[key] ?? 0))
          throw new Error(
            'Browser phase resource pressure: ' + name + '/' + key,
          );
    }
  };
}
