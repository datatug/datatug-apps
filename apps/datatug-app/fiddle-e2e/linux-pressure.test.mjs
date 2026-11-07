import {
  realpath as fixtureRealpath,
  stat as fixtureStat,
  rename,
  cp,
} from 'node:fs/promises';
import { browserTelemetry } from './browser-telemetry.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile as exec } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import {
  linuxPressure,
  assertNoPressure,
  PressureError,
} from './linux-pressure.mjs';
const execFile = promisify(exec);
const mount = (root = '/', point = '/sys/fs/cgroup') =>
  `29 23 0:26 ${root} ${point} rw - cgroup2 cgroup rw`;
async function fixture(
  t,
  {
    member = '/system.slice/runner.service',
    mounts = mount(),
    directory = '/sys/fs/cgroup/system.slice/runner.service',
  } = {},
) {
  const root = await mkdtemp(join(tmpdir(), 'pressure-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const put = async (path, value) => {
    const file = join(root, path);
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(file, value);
  };
  await put('/proc/self/cgroup', `0::${member}\n`);
  await put('/proc/self/mountinfo', mounts + '\n');
  const initial = {
    'memory.events':
      'low 0\nhigh 0\nmax 0\noom 0\noom_kill 0\noom_group_kill 0\n',
    'pids.events': 'max 0\n',
    'memory.current': '123',
    'memory.peak': '456',
    'memory.max': '8589934592',
    'pids.current': '4',
    'pids.peak': '8',
    'pids.max': '256',
  };
  for (const [name, value] of Object.entries(initial))
    await put(directory + '/' + name, value);
  return {
    put,
    directory,
    readFile: (path) => readFile(join(root, path), 'utf8'),
    realpath: (path) => fixtureRealpath(join(root, path)),
    stat: (path, options) => fixtureStat(join(root, path), options),
    root,
  };
}
test('bare host uses the actual service leaf, not the controller root', async (t) => {
  const f = await fixture(t),
    monitor = await linuxPressure(f);
  const first = await monitor.sample();
  assert.equal(first.diagnostic.membership, 'nested');
  assert.equal(first.diagnostic.depth, 2);
  assert.equal(first.values['memory.max'], '8589934592');
  assert.equal(first.values['pids.max'], '256');
  assertNoPressure(first, await monitor.sample());
  assert.equal(JSON.stringify(first).includes('runner.service'), false);
});
test('namespace root maps to the visible mount root', async (t) => {
  const f = await fixture(t, {
    member: '/',
    mounts: mount('/docker/owned'),
    directory: '/sys/fs/cgroup',
  });
  assert.equal(
    (await (await linuxPressure(f)).sample()).diagnostic.membership,
    'root',
  );
});
test('non-root mount subtracts the owning root exactly', async (t) => {
  const f = await fixture(t, {
    member: '/tenant/job',
    mounts: mount('/tenant'),
    directory: '/sys/fs/cgroup/job',
  });
  assert.equal(
    (await (await linuxPressure(f)).sample()).values['pids.current'],
    '4',
  );
});
test('escaped mount paths resolve without exporting namespace paths', async (t) => {
  const f = await fixture(t, {
    mounts: mount('/', '/sys/fs/cgroup\\040owned'),
    directory: '/sys/fs/cgroup owned/system.slice/runner.service',
  });
  assert.equal(
    (await (await linuxPressure(f)).sample()).diagnostic.mountSelection,
    'unique',
  );
});
for (const [name, member, mounts] of [
  ['traversal membership', '/../other', mount()],
  ['ambiguous mounts', '/job', mount() + '\n' + mount('/', '/other')],
  ['foreign mount root', '/job', mount('/foreign')],
  ['malformed mount path', '/job', mount('/', '/sys/../other')],
])
  test(name + ' fails closed', async (t) => {
    const f = await fixture(t, { member, mounts });
    await assert.rejects(linuxPressure(f), PressureError);
  });
test('missing controller emits safe diagnostic categories rather than zero', async (t) => {
  const f = await fixture(t);
  const original = f.readFile;
  f.readFile = (path) =>
    path.endsWith('/memory.events')
      ? Promise.reject(new Error('private path'))
      : original(path);
  await assert.rejects(
    async () => (await linuxPressure(f)).sample(),
    (error) => {
      assert.equal(error.diagnostic.memoryController, 'unavailable');
      assert.equal(error.diagnostic.category, 'metric-unavailable');
      assert.equal(JSON.stringify(error.diagnostic).includes('runner'), false);
      return true;
    },
  );
});
for (const [name, metric, value] of [
  ['missing required counter', 'memory.events', 'max 0\noom 0'],
  ['duplicate counter', 'pids.events', 'max 0\nmax 0'],
  ['malformed counter', 'pids.events', 'max no'],
  ['unsafe counter', 'pids.events', 'max 99999999999999999999999'],
  ['invalid limit', 'pids.max', 'unlimited'],
])
  test(name + ' fails closed', async (t) => {
    const f = await fixture(t);
    await f.put(f.directory + '/' + metric, value);
    await assert.rejects(
      async () => (await linuxPressure(f)).sample(),
      PressureError,
    );
  });
for (const [name, metric, value] of [
  [
    'memory pressure',
    'memory.events',
    'low 0\nhigh 0\nmax 1\noom 0\noom_kill 0\noom_group_kill 0',
  ],
  ['PID pressure', 'pids.events', 'max 1'],
])
  test(name + ' is refused by actual sampled deltas', async (t) => {
    const f = await fixture(t),
      monitor = await linuxPressure(f);
    await monitor.sample();
    await f.put(f.directory + '/' + metric, value);
    await assert.rejects(monitor.sample(), /resource-pressure/);
  });
test('reset or disappearing optional counters cannot appear healthy', async (t) => {
  const f = await fixture(t),
    monitor = await linuxPressure(f);
  await f.put(f.directory + '/pids.events', 'max 1');
  const before = await monitor.sample();
  await f.put(f.directory + '/pids.events', 'max 0');
  await assert.rejects(monitor.sample(), /counter-reset/);
  const after = structuredClone(before);
  delete after.values['memory.events'].oom_group_kill;
  assert.throws(() => assertNoPressure(before, after), PressureError);
});
test('native startup failure still writes a safe failed receipt before launching any browser', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'pressure-receipt-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const hook = join(root, 'unavailable.mjs');
  await writeFile(
    hook,
    `import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const original = fs.promises.readFile;
fs.promises.readFile = (path, ...args) => path === '/proc/self/cgroup' ? Promise.reject(new Error('unavailable')) : original(path, ...args);
syncBuiltinESMExports();`,
  );
  const probe = fileURLToPath(
    new URL('./native-webkit-probe.mjs', import.meta.url),
  );
  await assert.rejects(
    execFile(process.execPath, ['--import', hook, probe], {
      cwd: root,
      env: { ...process.env, NODE_OPTIONS: '' },
    }),
  );
  const receipt = JSON.parse(
    await readFile(
      join(
        root,
        'coverage/apps/datatug-fiddle-feedback-e2e/native-webkit-probe.json',
      ),
      'utf8',
    ),
  );
  assert.equal(receipt.passed, false);
  assert.equal(receipt.failure.category, 'membership-unavailable');
  assert.equal(receipt.blocks.length, 0);
  assert.equal(Object.hasOwn(receipt, 'native'), false);
});
test('real current capped Linux membership provides actual counters and limits', async () => {
  const monitor = await linuxPressure(),
    before = await monitor.sample(),
    after = await monitor.sample();
  assertNoPressure(before, after);
  assert.equal(before.diagnostic.memoryController, 'available');
  assert.equal(before.diagnostic.pidsController, 'available');
  assert.match(before.values['memory.current'], /^\d+$/);
});

test('browser telemetry uses the real shared backend for its full lifecycle', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'pressure-telemetry-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const finish = await browserTelemetry(directory);
  await finish(0);
  const records = (
    await readFile(join(directory, 'resource-observations.jsonl'), 'utf8')
  )
    .trim()
    .split('\n')
    .map(JSON.parse);
  assert.deepEqual(
    records.map((row) => row.event),
    ['start', 'normal-exit'],
  );
  assert.equal(records[0].pressure.diagnostic.memoryController, 'available');
  assert.equal(records[1].pressure.diagnostic.pidsController, 'available');
  assertNoPressure(records[0].pressure, records[1].pressure);
});

test('moving membership rejects stable counters in the previously selected leaf', async (t) => {
  const f = await fixture(t),
    monitor = await linuxPressure(f);
  await monitor.sample();
  await f.put('/sys/fs/cgroup/other/marker', 'present');
  await f.put('/proc/self/cgroup', '0::/other\n');
  await assert.rejects(monitor.sample(), /scope-changed/);
});
test('changed mount identity rejects even an unchanged effective metric directory', async (t) => {
  const f = await fixture(t),
    monitor = await linuxPressure(f);
  await monitor.sample();
  await f.put('/proc/self/mountinfo', mount().replace('29 23', '30 23') + '\n');
  await assert.rejects(monitor.sample(), /scope-changed/);
});
test('replacing the selected directory rejects healthy replacement counters', async (t) => {
  const f = await fixture(t),
    monitor = await linuxPressure(f);
  await monitor.sample();
  await rename(join(f.root, f.directory), join(f.root, 'old-leaf'));
  await cp(join(f.root, 'old-leaf'), join(f.root, f.directory), {
    recursive: true,
  });
  await assert.rejects(monitor.sample(), /scope-changed/);
});

test('an observed pressure sample stays failed when a later reset matches the start', async (t) => {
  const f = await fixture(t),
    monitor = await linuxPressure(f);
  await monitor.sample();
  await f.put(f.directory + '/pids.events', 'max 1');
  await assert.rejects(monitor.sample(), /resource-pressure/);
  await f.put(f.directory + '/pids.events', 'max 0');
  await assert.rejects(monitor.sample(), /resource-pressure/);
});

test('telemetry finish refuses observed intermediate pressure even when final counters reset', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'pressure-intermediate-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const script = join(root, 'observed.mjs');
  const telemetry = new URL('./browser-telemetry.mjs', import.meta.url).href;
  await writeFile(
    script,
    `import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import assert from 'node:assert/strict';
let calls = 0, observed;
const seen = new Promise((resolve) => { observed = resolve; });
const original = fs.promises.readFile;
fs.promises.readFile = async (path, ...args) => {
  if (String(path).endsWith('/pids.events')) {
    calls++;
    if (calls === 2) observed();
    return calls === 2 ? 'max 1\\n' : 'max 0\\n';
  }
  return original(path, ...args);
};
syncBuiltinESMExports();
const { browserTelemetry } = await import(${JSON.stringify(telemetry)});
const finish = await browserTelemetry(${JSON.stringify(join(root, 'observations'))});
const timeout = setTimeout(() => { throw new Error('sample not observed'); }, 5000);
await seen;
clearTimeout(timeout);
await new Promise((resolve) => setImmediate(resolve));
await assert.rejects(finish(0), /resource-pressure/);
`,
  );
  await execFile(process.execPath, [script], {
    timeout: 10_000,
    env: { ...process.env, NODE_OPTIONS: '' },
  });
});
