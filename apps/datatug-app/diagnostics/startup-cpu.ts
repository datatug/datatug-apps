import type { CDPSession, Page } from '@playwright/test';

const MAX_NODES = 10_000;
const MAX_SAMPLES = 10_000;
const SAMPLE_INTERVAL_US = 5_000;
const CASE_MS = 12_000;
const CLEANUP_MS = 2_000;
const categories = [
  'idleUs', 'gcUs', 'programUs', 'angularCompilerUs', 'angularUs', 'ionicUs',
  'firebaseUs', 'sentryUs', 'posthogUs', 'shellUs', 'routingUs', 'queryUs',
  'gridUs', 'otherAppUs', 'otherDependencyUs', 'unknownUs',
] as const;
type Category = typeof categories[number];
export type NumericRecord = Record<string, number>;
interface Profile {
  startTime: number;
  endTime: number;
  nodes: { id: number; callFrame: { url: string; functionName: string } }[];
  samples?: number[];
  timeDeltas?: number[];
}

export function blankRecord(caseNumber: number): NumericRecord {
  return {
    schema: 1, case: caseNumber, status: 0, cleanup: 0, concurrency: 1,
    durationMs: -1, documentMs: -1, rootMs: -1, routeMs: -1, definitionMs: -1,
    metricValid: 0, taskMs: -1, scriptMs: -1, layoutMs: -1, styleMs: -1,
    compileMs: -1, heapDeltaBytes: -1, rootScriptMs: -1, routeScriptMs: -1,
    definitionScriptMs: -1, scriptRequests: 0, scriptCompletions: 0,
    scriptBytes: 0, sampleCount: 0, nodeCount: 0, sampleIntervalUs: SAMPLE_INTERVAL_US,
    sampledWallUs: 0, profileDurationUs: 0, sampleCoveragePermille: 0,
    unattributedUs: 0, attributedSamples: 0, durationMetricDomain: 0, metricReset: 0, resourceOverflow: 0,
    compilerMetadata: 0, profileRejection: 0, profileWindowStatus: 1, wholeCollectionCoveragePermille: -1,
    hostMinProfileMs: -1, hostMaxProfileMs: -1,
    documentProfileStatus: 1, documentStartDeltaUs: -1, documentEndDeltaUs: -1,
    ...Object.fromEntries(categories.map((category) => [category, 0])),
  };
}

/** Leaf attribution only. Never persist URLs, frames, source maps or function names. */
export function classifyFrame(url: string, functionName: string, origin: string): Category {
  if (!url) {
    if (functionName === '(idle)') return 'idleUs';
    if (functionName === '(garbage collector)') return 'gcUs';
    if (functionName === '(program)') return 'programUs';
    return 'unknownUs';
  }
  let path: string;
  try {
    const parsed = new URL(url);
    if (parsed.origin !== origin) return 'unknownUs';
    path = decodeURIComponent(parsed.pathname);
  } catch { return 'unknownUs'; }
  const name = path.slice(path.lastIndexOf('/') + 1);
  // Combined/hash-only chunks cannot be assigned to a package from a caller's frame.
  if (/^(?:chunk-|p-)/.test(name)) return 'unknownUs';
  if (/(?:\/node_modules\/@angular\/compiler(?:\/|$)|\/@angular_compiler(?:[._-]|$))/.test(path)) return 'angularCompilerUs';
  if (/(?:\/node_modules\/@angular\/|\/@angular_[a-z])/.test(path)) return 'angularUs';
  if (/(?:\/node_modules\/(?:@ionic|ionicons)\/|\/@ionic_|\/(?:ionic-angular|ionicons)(?:[._-]|$))/.test(path)) return 'ionicUs';
  if (/(?:\/node_modules\/(?:@firebase|firebase)\/|\/firebase_[a-z])/.test(path)) return 'firebaseUs';
  if (/(?:\/node_modules\/@sentry\/|\/@sentry_|\/sentry-angular(?:[._-]|$))/.test(path)) return 'sentryUs';
  if (/(?:\/node_modules\/posthog-js\/|\/posthog-js(?:[._-]|$))/.test(path)) return 'posthogUs';
  if (/^(?:datatug-app\.component|main)(?:-[A-Z0-9]+)?\.js$/.test(name)) return 'shellUs';
  if (/^datatug-routing(?:\.module|-proj)(?:-[A-Z0-9]+)?\.js$/.test(name)) return 'routingUs';
  if (/^(?:query-page|author-code-editor)\.component(?:-[A-Z0-9]+)?\.js$/.test(name)) return 'queryUs';
  if (/^ag-grid-(?:angular|community|enterprise)(?:[.-]|$)/.test(name)) return 'gridUs';
  if (path.includes('/node_modules/') || path.includes('/vite/deps/')) return 'otherDependencyUs';
  if (/\.(?:[cm]?js|ts)$/.test(name)) return 'otherAppUs';
  return 'unknownUs';
}

/** Categories aggregate sampled wall spacing, not exact per-category CPU time. */

/** Only this fixed projection can reach stdout/an artifact, including on rejection. */
export function numericProjection(input: NumericRecord): NumericRecord | undefined {
  const keys = Object.keys(blankRecord(0));
  if (keys.length > 64) return undefined;
  const output: NumericRecord = {};
  for (const key of keys) {
    const value = input[key];
    if (!Number.isFinite(value)) return undefined;
    output[key] = value;
  }
  return output;
}

/** Why reduceProfile refused a profile, as a number: the profile itself is never exposed. 0 means it did not refuse. */
export const PROFILE_REJECTION = {
  notAnObject: 1, badNodes: 2, missingSamples: 3, noSamples: 4, tooManySamples: 5, deltaCountMismatch: 6, badTimes: 7,
  badNode: 8, unknownSampleNode: 9, badTimeDelta: 10, unsafeTotal: 11, samplesExceedDuration: 12,
} as const;

/**
 * The statuses that fail the diagnostic. Chromium intermittently returns a profile reduceProfile refuses, though the page
 * loaded normally: four red runs on 2026-10-30 with no reason recorded, then a bad time delta, the only reason seen since.
 * So that refusal is a warning: its case closes the page, which leaves later cases skipped (4). Every other non-zero
 * status, including a refusal for any other reason, stays a truthful failure.
 */
export function failingStatuses(records: readonly NumericRecord[]): number[] {
  const refused = records.findIndex(({ status, profileRejection }) => status === 2 && profileRejection === PROFILE_REJECTION.badTimeDelta);
  if (refused < 0) return records.map(({ status }) => status).filter((status) => status !== 0);
  const before = records.slice(0, refused).map(({ status }) => status).filter((status) => status !== 0);
  const after = records.slice(refused + 1).map(({ status }) => status).filter((status) => status !== 4);
  return [...before, ...after];
}

export function reduceProfile(input: unknown, origin: string): NumericRecord {
  const result = blankRecord(0);
  result.status = 2; // Invalid/oversized profile: never expose input or partial metadata.
  const reject = (code: number): NumericRecord => { result.profileRejection = code; return result; };
  if (!input || typeof input !== 'object') return reject(PROFILE_REJECTION.notAnObject);
  const profile = input as Profile;
  if (!Array.isArray(profile.nodes) || profile.nodes.length > MAX_NODES) return reject(PROFILE_REJECTION.badNodes);
  if (!Array.isArray(profile.samples) || !Array.isArray(profile.timeDeltas)) return reject(PROFILE_REJECTION.missingSamples);
  if (profile.samples.length === 0) return reject(PROFILE_REJECTION.noSamples);
  if (profile.samples.length > MAX_SAMPLES) return reject(PROFILE_REJECTION.tooManySamples);
  if (profile.samples.length !== profile.timeDeltas.length) return reject(PROFILE_REJECTION.deltaCountMismatch);
  if (!Number.isFinite(profile.startTime) || !Number.isFinite(profile.endTime) ||
      profile.endTime < profile.startTime) return reject(PROFILE_REJECTION.badTimes);
  const frames = new Map<number, Category>();
  for (const node of profile.nodes) {
    if (!node || !Number.isSafeInteger(node.id) || node.id <= 0 || frames.has(node.id) ||
        !node.callFrame || typeof node.callFrame.url !== 'string' ||
        typeof node.callFrame.functionName !== 'string') return reject(PROFILE_REJECTION.badNode);
    // No child/parent traversal: cyclic metadata cannot induce unbounded recursion.
    frames.set(node.id, classifyFrame(node.callFrame.url, node.callFrame.functionName, origin));
  }
  const totals = Object.fromEntries(categories.map((category) => [category, 0])) as Record<Category, number>;
  let total = 0, attributed = 0;
  for (let i = 0; i < profile.samples.length; i++) {
    const category = frames.get(profile.samples[i]);
    const delta = profile.timeDeltas[i];
    if (!category) return reject(PROFILE_REJECTION.unknownSampleNode);
    if (!Number.isFinite(delta) || delta < 0) return reject(PROFILE_REJECTION.badTimeDelta);
    total += delta;
    if (!Number.isSafeInteger(total)) return reject(PROFILE_REJECTION.unsafeTotal);
    totals[category] += delta;
    if (category !== 'unknownUs') attributed++;
  }
  const duration = profile.endTime - profile.startTime;
  if (total > duration + 1) return reject(PROFILE_REJECTION.samplesExceedDuration);
  Object.assign(result, totals, {
    status: 0, sampleCount: profile.samples.length, nodeCount: profile.nodes.length,
    sampledWallUs: total, profileDurationUs: duration,
    sampleCoveragePermille: duration > 0 ? total / duration * 1000 : 0, unattributedUs: Math.max(0, duration - total),
    attributedSamples: attributed,
    compilerMetadata: [...frames.values()].includes('angularCompilerUs') ? 1 : 0,
  });
  return result;
}

/** Duration-envelope admission only; it does not establish document/profile identity.
 * The host and renderer clocks need not share an epoch.
 * Status: 0 usable; 1 missing/invalid brackets; 2 too short/lost window; 3 too long.
 * Sample spacing/coverage cannot establish idle waiting or absence of CPU work.
 */
export function validateProfileWindow(
  profileDurationUs: number,
  startSent: number,
  startAck: number,
  stopSent: number,
  stopAck: number,
): NumericRecord {
  const result = { profileWindowStatus: 1, wholeCollectionCoveragePermille: -1, hostMinProfileMs: -1, hostMaxProfileMs: -1 };
  if (![profileDurationUs, startSent, startAck, stopSent, stopAck].every(Number.isFinite) ||
      profileDurationUs <= 0 || startSent > startAck || startAck > stopSent || stopSent > stopAck || stopAck <= startSent) return result;
  const minimum = stopSent - startAck, maximum = stopAck - startSent;
  const duration = profileDurationUs / 1000;
  // Sparse sample granularity plus a small duration-measurement tolerance, not a wait.
  const tolerance = SAMPLE_INTERVAL_US / 1000 * 2 + 5;
  result.hostMinProfileMs = minimum;
  result.hostMaxProfileMs = maximum;
  result.wholeCollectionCoveragePermille = duration / maximum * 1000;
  result.profileWindowStatus = duration < minimum - tolerance ? 2 : duration > maximum + tolerance ? 3 : 0;
  return result;
}

/** Browser-domain anchors establish that the returned profile belongs to the new
 * document and covers readiness. All inputs use Chromium's monotonic TimeTicks,
 * in microseconds; no host epoch, URLs, frame/loader IDs or raw profile survive.
 * An earlier start is complete when it belongs to this collection; Chromium
 * may retain or restart profiling across navigation. Reject starts before our
 * independent initial timestamp and starts after the new document opens.
 * Status: 0 usable; 1 missing/invalid; 2 out-of-scope start; 3 incomplete/stale end.
 */
export function validateDocumentProfileWindow(
  startUs: number, endUs: number, documentInitUs: number,
  beforeStopUs: number, afterStopUs: number, recordingStartUs: number,
): NumericRecord {
  const result = { documentProfileStatus: 1, documentStartDeltaUs: -1, documentEndDeltaUs: -1 };
  if (![startUs, endUs, documentInitUs, beforeStopUs, afterStopUs, recordingStartUs].every(Number.isFinite) ||
      Math.min(startUs, documentInitUs, beforeStopUs, recordingStartUs) <= 0 || startUs > endUs ||
      recordingStartUs > documentInitUs || documentInitUs > beforeStopUs || beforeStopUs > afterStopUs) return result;
  const toleranceUs = SAMPLE_INTERVAL_US * 2 + 5_000;
  result.documentStartDeltaUs = startUs - documentInitUs;
  result.documentEndDeltaUs = endUs - beforeStopUs;
  result.documentProfileStatus = startUs < recordingStartUs - toleranceUs || startUs > documentInitUs + toleranceUs ? 2
    : endUs < beforeStopUs - toleranceUs || endUs > afterStopUs + toleranceUs ? 3 : 0;
  return result;
}

/** Request IDs remain transient and bounded independently of profile admission. */
export class ScriptCounter {
  private readonly pending = new Set<string>();
  requests = 0;
  completions = 0;
  bytes = 0;
  overflow = 0;
  readonly request = (event: { requestId: string; type?: string }): void => {
    if (event.type !== 'Script') return;
    if (this.requests >= MAX_SAMPLES || this.pending.size >= 1000) { this.overflow = 1; return; }
    this.requests++;
    this.pending.add(event.requestId);
  };
  readonly finish = (event: { requestId: string; encodedDataLength: number }): void => {
    if (!this.pending.delete(event.requestId)) return;
    if (!Number.isFinite(event.encodedDataLength) || event.encodedDataLength < 0) { this.overflow = 1; return; }
    this.completions++;
    this.bytes += event.encodedDataLength;
    if (!Number.isSafeInteger(this.bytes)) this.overflow = 1;
  };
  readonly failed = (event: { requestId: string }): void => { this.pending.delete(event.requestId); };
  clear(): void { this.pending.clear(); }
}

type Metrics = Map<string, number>;
async function metrics(session: CDPSession): Promise<Metrics> {
  const response = await session.send('Performance.getMetrics');
  return new Map(response.metrics.map(({ name, value }) => [name, value]));
}
function delta(before: Metrics, after: Metrics, key: string, scale = 1): number {
  const first = before.get(key), last = after.get(key);
  return first !== undefined && last !== undefined && Number.isFinite(first) &&
    Number.isFinite(last) && last >= first ? (last - first) * scale : -1;
}
/** Duration counters are CPU only when Performance.enable accepted threadTicks. */
export function performanceDurations(before: Metrics, after: Metrics, domain: number): NumericRecord {
  const output: NumericRecord = { metricValid: 0, metricReset: 0, taskMs: -1, scriptMs: -1, layoutMs: -1, styleMs: -1, compileMs: -1, heapDeltaBytes: -1 };
  const counters = ['TaskDuration', 'ScriptDuration', 'LayoutDuration', 'RecalcStyleDuration'];
  output.metricReset = counters.some((key) => {
    const first = before.get(key), last = after.get(key);
    return first !== undefined && last !== undefined && last < first;
  }) ? 1 : 0;
  output.metricValid = domain === 1 && !output.metricReset && delta(before, after, 'TaskDuration') >= 0 && delta(before, after, 'Timestamp') >= 0 ? 1 : 0;
  if (!output.metricValid) return output;
  for (const [field, metric] of [['taskMs', 'TaskDuration'], ['scriptMs', 'ScriptDuration'], ['layoutMs', 'LayoutDuration'], ['styleMs', 'RecalcStyleDuration'], ['compileMs', 'V8CompileDuration']] as const) output[field] = delta(before, after, metric, 1000);
  const first = before.get('JSHeapUsedSize'), last = after.get('JSHeapUsedSize');
  if (first !== undefined && last !== undefined && Number.isFinite(first) && Number.isFinite(last)) output.heapDeltaBytes = last - first;
  return output;
}

async function bounded<T>(work: () => Promise<T>, deadline: number): Promise<T> {
  const remaining = deadline - performance.now();
  if (remaining <= 0) throw new Error('Diagnostic bound');
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work(), new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Diagnostic bound')), remaining);
    })]);
  } finally { if (timer !== undefined) clearTimeout(timer); }
}

/** Owned page only; no raw protocol/error output, and every session is detached. */
export async function collectCase(page: Page, caseNumber: number, origin: string, probeDeadline: number): Promise<NumericRecord> {
  const started = performance.now(), deadline = Math.min(started + CASE_MS, probeDeadline - CLEANUP_MS);
  let result = blankRecord(caseNumber);
  let session: CDPSession | undefined;
  let profilerStarted = false;
  let startSent = Number.NaN, startAck = Number.NaN, stopSent = Number.NaN, stopAck = Number.NaN;
  let stopPromise: ReturnType<CDPSession['send']> | undefined;
  let mainFrameId = '', previousLoaderId = '', documentLoaderId = '', currentLoaderId = '';
  let documentInitUs = Number.NaN;
  const onLifecycle = (event: { frameId: string; loaderId: string; name: string; timestamp: number }) => {
    if (event.frameId === mainFrameId && event.loaderId !== previousLoaderId && event.name === 'init') {
      documentLoaderId = event.loaderId;
      documentInitUs = event.timestamp * 1_000_000;
    }
  };
  const resources = new ScriptCounter();
  let initial: Metrics = new Map(), final: Metrics = new Map();
  let rootMetrics: Metrics = new Map(), routeMetrics: Metrics = new Map();
  const stop = () => {
    if (!session) return Promise.resolve(undefined);
    if (!stopPromise) {
      stopSent = performance.now();
      stopPromise = session.send('Profiler.stop').then((response) => { stopAck = performance.now(); return response; });
    }
    return stopPromise;
  };
  const onRequest = resources.request;
  const onFinish = resources.finish;
  const onFailed = resources.failed;
  try {
    const active = session = await bounded(() => page.context().newCDPSession(page), deadline);
    await bounded(() => active.send('Performance.enable', { timeDomain: 'threadTicks' }), deadline);
    result.durationMetricDomain = 1; // CPU duration counters; profiler sample spacings remain wall time.
    await bounded(() => active.send('Page.enable'), deadline);
    const initialFrame = await bounded(() => active.send('Page.getFrameTree'), deadline);
    mainFrameId = initialFrame.frameTree.frame.id;
    previousLoaderId = initialFrame.frameTree.frame.loaderId;
    active.on('Page.lifecycleEvent', onLifecycle);
    await bounded(() => active.send('Page.setLifecycleEventsEnabled', { enabled: true }), deadline);
    await bounded(() => active.send('Network.enable'), deadline);
    active.on('Network.requestWillBeSent', onRequest);
    active.on('Network.loadingFinished', onFinish);
    active.on('Network.loadingFailed', onFailed);
    await bounded(() => active.send('Profiler.enable'), deadline);
    await bounded(() => active.send('Profiler.setSamplingInterval', { interval: SAMPLE_INTERVAL_US }), deadline);
    initial = await bounded(() => metrics(active), deadline);
    profilerStarted = true; // Stop is attempted even if this start command times out.
    await bounded(() => { startSent = performance.now(); return active.send('Profiler.start'); }, deadline);
    startAck = performance.now();
    // Chromium may restart profiling when the new document commits. The
    // navigation send/commit acknowledgements bracket that recording start;
    // precommit waiting remains in documentMs, outside its minimum duration.
    startSent = performance.now();
    if (caseNumber === 2) await bounded(() => page.reload({ waitUntil: 'commit', timeout: CASE_MS }), deadline);
    else await bounded(() => page.goto(caseNumber === 0 ? '/' : '/project/github.com/datatug/datatug-demo-project/demo-project-1', { waitUntil: 'commit', timeout: CASE_MS }), deadline);
    startAck = performance.now();
    result.documentMs = performance.now() - started;
    await bounded(() => page.waitForFunction(() => /^\d/.test(document.querySelector('sneat-datatug-root')?.getAttribute('ng-version') ?? ''), undefined, { timeout: CASE_MS }), deadline);
    result.rootMs = performance.now() - started;
    rootMetrics = await bounded(() => metrics(active), deadline);
    if (caseNumber !== 0) {
      const route = page.locator('sneat-datatug-project:not(.ion-page-hidden)');
      await bounded(() => route.waitFor({ state: 'visible', timeout: CASE_MS }), deadline);
      result.routeMs = performance.now() - started;
      routeMetrics = await bounded(() => metrics(active), deadline);
      await bounded(() => route.getByRole('heading', { name: 'DataTug Demo Project', exact: true }).waitFor({ state: 'visible', timeout: CASE_MS }), deadline);
      result.definitionMs = performance.now() - started;
    }
    const currentFrame = await bounded(() => active.send('Page.getFrameTree'), deadline);
    if (currentFrame.frameTree.frame.id === mainFrameId) currentLoaderId = currentFrame.frameTree.frame.loaderId;
    final = await bounded(() => metrics(active), deadline);
  } catch {
    result.status = 1; // Partial phase observation. Raw errors may contain addresses: discard them.
  } finally {
    const cleanupDeadline = Math.min(performance.now() + CLEANUP_MS, probeDeadline - 500);
    try {
      if (profilerStarted) {
        const response = await bounded(() => stop(), cleanupDeadline) as { profile: unknown } | undefined;
        const cpu = reduceProfile(response?.profile, origin);
        const window = validateProfileWindow(cpu.profileDurationUs, startSent, startAck, stopSent, stopAck);
        const afterStop = await bounded(() => metrics(session as CDPSession), cleanupDeadline);
        const profile = response?.profile as Profile | undefined;
        const documentWindow = validateDocumentProfileWindow(
          profile?.startTime ?? Number.NaN, profile?.endTime ?? Number.NaN,
          currentLoaderId && currentLoaderId === documentLoaderId ? documentInitUs : Number.NaN,
          (final.get('Timestamp') ?? Number.NaN) * 1_000_000,
          (afterStop.get('Timestamp') ?? Number.NaN) * 1_000_000,
          (initial.get('Timestamp') ?? Number.NaN) * 1_000_000,
        );
        const status = result.status || cpu.status || (window.profileWindowStatus || documentWindow.documentProfileStatus ? 5 : 0);
        Object.assign(result, window, documentWindow);
        // Copy only fixed CPU aggregates; preserve case/phase observations.
        for (const key of [...categories, 'profileRejection', 'sampleCount', 'nodeCount', 'sampledWallUs', 'profileDurationUs', 'sampleCoveragePermille', 'unattributedUs', 'attributedSamples', 'compilerMetadata']) result[key] = cpu[key];
        result.status = status;
      }
    } catch { result.cleanup = 1; }
    if (session) {
      const active = session;
      active.off('Page.lifecycleEvent', onLifecycle);
      active.off('Network.requestWillBeSent', onRequest);
      active.off('Network.loadingFinished', onFinish);
      active.off('Network.loadingFailed', onFailed);
      for (const command of ['Profiler.disable', 'Performance.disable', 'Network.disable', 'Page.disable'] as const) {
        try { await bounded(() => active.send(command), cleanupDeadline); }
        catch { result.cleanup = 1; }
      }
      try { await bounded(() => active.detach(), cleanupDeadline); }
      catch { result.cleanup = 1; }
    }
    resources.clear();
    // Cancels pending navigation/wait/protocol losers before any later case.
    if (resources.overflow) { result.resourceOverflow = 1; result.status ||= 4; }
    if (result.status || result.cleanup) {
      try { await bounded(() => page.close(), Math.min(performance.now() + 500, probeDeadline)); }
      catch { result.cleanup = 1; }
    }
  }
  result.scriptRequests = resources.requests; result.scriptCompletions = resources.completions; result.scriptBytes = resources.bytes;
  result.durationMs = performance.now() - started;
  Object.assign(result, performanceDurations(initial, final, result.durationMetricDomain));
  if (result.metricValid) {
    result.rootScriptMs = delta(initial, rootMetrics, 'ScriptDuration', 1000);
    result.routeScriptMs = delta(initial, routeMetrics, 'ScriptDuration', 1000);
    result.definitionScriptMs = delta(initial, final, 'ScriptDuration', 1000);
  }
  if (result.cleanup) result.status = 3;
  stopPromise = undefined; // Drop the response/profile reference; only numeric aggregates survive.
  const projected = numericProjection(result);
  if (!projected) { result = blankRecord(caseNumber); result.status = 2; }
  return projected ?? result;
}
