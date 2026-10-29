// Diagnostic metadata only. Never serialize inspector profiles or application values.
const fs = require('node:fs');
const path = require('node:path');
const { fileURLToPath } = require('node:url');
const inspector = require('node:inspector');
const v8 = require('node:v8');
const { setInterval, clearInterval, setTimeout, clearTimeout } = require('node:timers');
const ROOT = path.resolve(__dirname, '../..');
// Coverage initialization removes its reportsDirectory after server startup.
const BASE = path.join(ROOT, 'coverage/diagnostics/datatug-main-isolated-heap');
const KEY = Symbol.for('datatug-isolated-heap-diagnostics');
const LIMITS = { events: 128, eventBytes: 512, profileBytes: 256 * 1024, nodes: 2000, depth: 64, pids: 32 };
let warned = false;
function warn() {
  if (!warned) { warned = true; process.stderr.write('Isolated heap diagnostics incomplete; no test status changed.\n'); }
}
const finite = (value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
function location(value, root = ROOT) {
  if (typeof value !== 'string' || value.includes('\0')) return null;
  let clean = value.split(/[?#]/, 1)[0];
  if (/^node:[a-z0-9_./-]+$/i.test(clean)) return clean.slice(0, 160);
  try {
    if (clean.startsWith('file:')) clean = fileURLToPath(clean);
    else if (/^[a-z][a-z0-9+.-]*:/i.test(clean)) return null;
  } catch { return null; }
  const relative = path.relative(root, clean).replaceAll('\\', '/');
  if (!/^(?:apps|libs|tools|scripts|node_modules)\/[A-Za-z0-9_@./+=~-]+$/.test(relative) || relative.split('/').includes('..') || relative.length > 192) return null;
  return relative;
}
function profileSummary(profile, root = ROOT) {
  const rows = [], stack = [{ node: profile?.head, parent: -1, depth: 0 }];
  let visited = 0, omitted = 0, truncated = false, bytes = 128;
  while (stack.length) {
    if (visited >= LIMITS.nodes) { truncated = true; break; }
    const { node, parent, depth } = stack.pop();
    if (!node || typeof node !== 'object') continue;
    visited++;
    const url = location(node.callFrame?.url, root);
    let nextParent = parent;
    if (url) {
      const row = { parent, url, line: finite(node.callFrame?.lineNumber), column: finite(node.callFrame?.columnNumber), selfSize: finite(node.selfSize) };
      const size = Buffer.byteLength(JSON.stringify(row)) + 1;
      if (bytes + size > LIMITS.profileBytes - 1024) { truncated = true; break; }
      nextParent = rows.length; rows.push(row); bytes += size;
    } else omitted++;
    if (depth >= LIMITS.depth) { if (node.children?.length) truncated = true; continue; }
    if (Array.isArray(node.children)) {
      const remaining = LIMITS.nodes - visited - stack.length;
      if (node.children.length > remaining) truncated = true;
      for (let i = Math.min(node.children.length, remaining) - 1; i >= 0; i--)
        stack.push({ node: node.children[i], parent: nextParent, depth: depth + 1 });
    }
  }
  return { available: !!profile?.head && typeof profile.head === 'object', rows, visited, omittedLocations: omitted, truncated };
}
const PHASES = new Set(['entry', 'startup-before', 'startup-after', 'reporter-init', 'memory', 'queued', 'collected', 'start', 'end', 'worker-setup', 'run-end', 'exit', 'sampling-unavailable', 'capture-limit', 'pid-cap', 'io-unavailable']);
function encodeEvent(input, root = ROOT) {
  const row = { phase: PHASES.has(input.phase) ? input.phase : 'io-unavailable' };
  for (const key of ['pid', 'ppid', 'coordinatorPid', 'workerId', 'poolId', 'timeMs', 'heapUsed', 'heapTotal', 'rss', 'external', 'heapLimit']) {
    const value = finite(input[key]); if (value !== undefined) row[key] = value;
  }
  if (['coordinator', 'fork-preload'].includes(input.role)) row.role = input.role;
  const file = location(input.file, root); if (file) row.file = file;
  let line = JSON.stringify(row) + '\n';
  if (Buffer.byteLength(line) > LIMITS.eventBytes) { delete row.file; row.locationOmitted = true; line = JSON.stringify(row) + '\n'; }
  if (Buffer.byteLength(line) > LIMITS.eventBytes) line = JSON.stringify({ phase: 'capture-limit', pid: finite(input.pid) }) + '\n';
  return line;
}
function recorder(write) {
  let count = 0;
  return (row) => {
    if (count >= LIMITS.events) return false;
    const last = count === LIMITS.events - 1;
    write(encodeEvent(last ? { phase: 'capture-limit', pid: row.pid, timeMs: row.timeMs } : row));
    count++;
    return !last;
  };
}
function numericId(key) {
  const value = process.env[key]; return /^\d{1,9}$/.test(value || '') ? Number(value) : undefined;
}
function directory(role) {
  fs.mkdirSync(BASE, { recursive: true, mode: 0o700 });
  if (fs.realpathSync(BASE) !== BASE) throw new Error('invalid-directory');
  let active;
  if (role === 'coordinator') {
    active = { name: `run-${Date.now()}-${process.pid}`, pid: process.pid };
    fs.mkdirSync(path.join(BASE, active.name), { mode: 0o700 });
    fs.writeFileSync(path.join(BASE, 'active.json'), JSON.stringify(active), { mode: 0o600 });
  } else {
    const file = path.join(BASE, 'active.json');
    if (fs.lstatSync(file).isSymbolicLink() || fs.statSync(file).size > 256) throw new Error('invalid-directory');
    active = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (active.pid !== process.ppid) throw new Error('unverified-coordinator');
  }
  if (!/^run-\d+-\d+$/.test(active.name) || !Number.isSafeInteger(active.pid)) throw new Error('invalid-directory');
  const run = path.join(BASE, active.name);
  if (fs.lstatSync(run).isSymbolicLink()) throw new Error('invalid-directory');
  for (let i = 0; i < LIMITS.pids; i++) {
    const slot = path.join(run, `slot-${i}`);
    try { fs.mkdirSync(slot, { mode: 0o700 }); return { slot, run, coordinatorPid: active.pid }; }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  fs.writeFileSync(path.join(run, 'incomplete.json'), '{"complete":false,"reason":"32-pid-publication-cap"}\n', { mode: 0o600 });
  return null;
}
function install(role) {
  if (process.env.CI !== 'true') return null;
  if (process[KEY]) return process[KEY];
  let target;
  try { target = directory(role); }
  catch { warn(); return null; }
  if (!target) { warn(); return null; }
  let session;
  try { session = new inspector.Session(); }
  catch { warn(); return null; }
  let sampling = false, pending = false, peakHeapUsed = -1, stopped = false, active = false, generation = 0;
  let memoryTimer, profileTimer;
  const write = recorder((line) => fs.appendFileSync(path.join(target.slot, 'events.jsonl'), line, { mode: 0o600 }));
  const mark = (phase, file) => {
    try {
      const memory = process.memoryUsage();
      write({ phase, file, role, pid: process.pid, ppid: process.ppid, coordinatorPid: target.coordinatorPid,
        workerId: numericId('VITEST_WORKER_ID'), poolId: numericId('VITEST_POOL_ID'), timeMs: Math.round(process.uptime() * 1000),
        heapUsed: memory.heapUsed, heapTotal: memory.heapTotal, rss: memory.rss, external: memory.external, heapLimit: v8.getHeapStatistics().heap_size_limit });
    } catch { warn(); }
  };
  const sample = () => {
    if (!sampling || pending || stopped) return;
    pending = true;
    const epoch = generation;
    try {
      const heapUsedBefore = process.memoryUsage().heapUsed;
      const sampledAtMs = Math.round(process.uptime() * 1000);
      session.post('HeapProfiler.getSamplingProfile', (error, result) => {
        if (epoch !== generation || stopped || !active) return;
        pending = false;
        if (error) { mark('sampling-unavailable'); return; }
        try {
          const summary = profileSummary(result?.profile);
          const text = JSON.stringify({ pid: process.pid, sampledAtMs, completedAtMs: Math.round(process.uptime() * 1000), heapUsedBefore, heapUsedAfter: process.memoryUsage().heapUsed, ...summary });
          if (Buffer.byteLength(text) > LIMITS.profileBytes) { mark('capture-limit'); return; }
          fs.writeFileSync(path.join(target.slot, 'profile-latest.json'), text, { mode: 0o600 });
          if (heapUsedBefore > peakHeapUsed) {
            fs.writeFileSync(path.join(target.slot, 'profile-peak.json'), text, { mode: 0o600 });
            peakHeapUsed = heapUsedBefore;
          }
        } catch { mark('io-unavailable'); }
      });
    } catch { pending = false; mark('sampling-unavailable'); }
  };
  const pause = () => {
    active = false; sampling = false; pending = false; generation++;
    clearInterval(memoryTimer); clearInterval(profileTimer);
    try { session.disconnect(); } catch { /* Already disconnected. */ }
  };
  const resume = () => {
    if (stopped || active) return;
    active = true;
    const epoch = ++generation;
    memoryTimer = setInterval(() => {
      mark('memory');
      try { if (process.memoryUsage().heapUsed >= v8.getHeapStatistics().heap_size_limit * 0.85) sample(); }
      catch { mark('sampling-unavailable'); }
    }, 5000);
    profileTimer = setInterval(sample, 15000);
    memoryTimer.unref(); profileTimer.unref();
    try {
      session.connect();
      session.post('HeapProfiler.startSampling', { samplingInterval: 8 * 1024 * 1024 }, (error) => {
        if (epoch !== generation || stopped || !active) return;
        if (error) mark('sampling-unavailable'); else sampling = true;
      });
    } catch { mark('sampling-unavailable'); }
  };
  const stop = () => {
    if (stopped) return;
    stopped = true; pause(); clearTimeout(captureTimer);
  };
  const captureTimer = setTimeout(() => { mark('capture-limit'); stop(); }, 600000);
  captureTimer.unref();
  const state = { mark, sample, pause, resume, stop, target };
  Object.defineProperty(process, KEY, { value: state });
  mark('entry');
  resume();
  process.once('disconnect', stop);
  process.once('exit', () => { mark('exit'); stop(); });
  return state;
}
// Constructing plugins is inert during Nx config discovery. Only actual server
// buildStart installs the collector; sequential pre/post hooks bracket startup.
function startupPlugins(begin = () => install('coordinator')) {
  let state;
  return [
    {
      name: 'isolated-heap-startup-before',
      buildStart: { order: 'pre', sequential: true, handler() {
        state = begin();
        state?.mark('startup-before');
        state?.sample();
      } },
      closeBundle() { state?.stop(); },
    },
    {
      name: 'isolated-heap-startup-after',
      buildStart: { order: 'post', sequential: true, handler() {
        state?.mark('startup-after');
        state?.sample();
      } },
    },
  ];
}
function reporter(selected, projectRoot) {
  let state;
  const mark = (phase, module) => {
    try { state?.mark(phase, module.moduleId); }
    catch { state?.mark('io-unavailable'); }
  };
  return {
    onInit(context) {
      state = install('coordinator');
      if (!state) return;
      state.mark('reporter-init');
      state.sample();
      context.onClose(() => state.stop());
      try {
        const files = selected.filter((file) => typeof file === 'string').map((file) => location(path.resolve(projectRoot, file))).filter(Boolean);
        const text = JSON.stringify({ selected: files.slice(0, 128), count: selected.length, omitted: selected.length - files.length, truncated: selected.length > 128 });
        fs.writeFileSync(path.join(state.target.run, 'selection.json'), text, { mode: 0o600 });
      }
      catch { state.mark('io-unavailable'); }
    },
    onTestModuleQueued(module) { mark('queued', module); },
    onTestModuleCollected(module) { mark('collected', module); },
    onTestModuleStart(module) { mark('start', module); },
    onTestModuleEnd(module) { mark('end', module); },
    onTestRunEnd(modules, errors) {
      if (!state) return;
      state.mark('run-end');
      try {
        fs.writeFileSync(path.join(state.target.run, 'vitest-results.json'), JSON.stringify(moduleSummary(modules, errors?.length)), { mode: 0o600, flag: 'wx' });
      } catch { state.mark('io-unavailable'); }
      state.stop();
    },
  };
}
function moduleSummary(modules, errors, root = ROOT) {
  const rows = [];
  for (const module of modules.slice(0, 128)) {
    const file = location(module.moduleId, root), state = module.state();
    rows.push({ file, state: ['skipped', 'pending', 'failed', 'passed', 'queued'].includes(state) ? state : 'unknown' });
  }
  return { modules: rows, count: modules.length, truncated: modules.length > 128, unhandledErrors: finite(errors) };
}
module.exports = { LIMITS, location, profileSummary, encodeEvent, recorder, moduleSummary, install, startupPlugins, reporter };
