import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { ciWarning } from '../e2e/helpers/ci-warning';
import { test, expect } from '../e2e/helpers/demodb-guard';
import { type NumericRecord, blankRecord, classifyFrame, collectCase, failingStatuses, numericProjection, PROFILE_REJECTION, reduceProfile, ScriptCounter, validateProfileWindow, performanceDurations, validateDocumentProfileWindow } from './startup-cpu';

const origin = 'http://localhost:4200';
function profile(samples = [1, 2], timeDeltas = [5000, 7000]) {
  return {
    startTime: 1000, endTime: 15000,
    nodes: [
      { id: 1, callFrame: { url: `${origin}/@angular_core.js`, functionName: 'not-exported' } },
      { id: 2, callFrame: { url: '', functionName: '(idle)' } },
    ], samples, timeDeltas,
  };
}

test('CPU reducer attributes known metadata and conserves sampled wall spacing', () => {
  const result = reduceProfile(profile(), origin);
  expect([result.status, result.angularUs, result.idleUs, result.sampledWallUs, result.unattributedUs]).toEqual([0, 5000, 7000, 12000, 2000]);
  expect(result.profileDurationUs).toBe(14000);
  expect(result.sampleCoveragePermille).toBeCloseTo(12000 / 14000 * 1000);
  const inputs = [
    ['@angular_compiler.js', 'angularCompilerUs'], ['@ionic_angular.js', 'ionicUs'],
    ['firebase_auth.js', 'firebaseUs'], ['@sentry_angular.js', 'sentryUs'],
    ['posthog-js.js', 'posthogUs'], ['main-ABC.js', 'shellUs'],
    ['datatug-routing-proj-ABC.js', 'routingUs'], ['query-page.component-ABC.js', 'queryUs'],
    ['ag-grid-community.js', 'gridUs'], ['chunk-ABC.js', 'unknownUs'],
    ['p-hidden.js', 'unknownUs'],
  ];
  expect(inputs.every(([name, category]) => classifyFrame(`${origin}/${name}`, 'private', origin) === category)).toBe(true);
  expect(classifyFrame('http://other.invalid/@angular_core.js', 'compile', origin) === 'unknownUs').toBe(true);
});

test('CPU reducer rejects invalid IDs, deltas and collection overflow', () => {
  const malformed = [
    profile([3], [5000]), profile([1], [-1]), profile([1], [Number.NaN]),
    profile([1], []), profile([], []), profile(Array(10001).fill(1), Array(10001).fill(1)),
    { ...profile(), nodes: Array(10001).fill(profile().nodes[0]) },
    { ...profile(), nodes: [profile().nodes[0], profile().nodes[0]] },
    profile([1], [20000]),
  ];
  expect(malformed.every((input) => reduceProfile(input, origin).status === 2)).toBe(true);
  expect(reduceProfile({ ...profile(), samples: undefined }, origin).status).toBe(2);
});

test('whole-window validation rejects a complete tiny old profile during long DOM admission', () => {
  const tiny = reduceProfile({ ...profile([1], [100000]), startTime: 0, endTime: 100000 }, origin);
  expect([tiny.status, tiny.sampleCoveragePermille]).toEqual([0, 1000]);
  const lost = validateProfileWindow(tiny.profileDurationUs, 10, 20, 10020, 10030);
  expect(lost.profileWindowStatus).toBe(2);
  expect(lost.wholeCollectionCoveragePermille).toBeLessThan(11);
  expect(validateProfileWindow(10010000, 10, 20, 10020, 10030).profileWindowStatus).toBe(0);
  expect(validateProfileWindow(100000, Number.NaN, 20, 10020, 10030).profileWindowStatus).toBe(1);
  expect(validateProfileWindow(20000000, 10, 20, 10020, 10030).profileWindowStatus).toBe(3);
});

test('document anchors reject stale equal-duration and truncated profiles', () => {
  // The old duration-only envelope admits this 200ms stale profile; its
  // absolute browser timestamps precede the current document and are rejected.
  expect(validateProfileWindow(200_000, 0, 200, 250, 251).profileWindowStatus).toBe(0);
  expect(validateDocumentProfileWindow(700_000, 900_000, 1_000_000, 1_200_000, 1_205_000, 900_000).documentProfileStatus).toBe(2);
  expect(validateDocumentProfileWindow(1_000_000, 1_100_000, 1_000_000, 1_800_000, 1_805_000, 990_000).documentProfileStatus).toBe(3);
  expect(validateDocumentProfileWindow(1_020_000, 1_200_000, 1_000_000, 1_195_000, 1_205_000, 990_000).documentProfileStatus).toBe(2);
  expect(validateDocumentProfileWindow(1_000_000, 1_230_000, 1_000_000, 1_195_000, 1_205_000, 990_000).documentProfileStatus).toBe(3);
  expect(validateDocumentProfileWindow(1_000_000, 1_200_000, Number.NaN, 1_195_000, 1_205_000, 990_000).documentProfileStatus).toBe(1);
  expect(validateDocumentProfileWindow(1_000_000, 1_200_000, 1_000_000, 1_205_000, 1_195_000, 990_000).documentProfileStatus).toBe(1);
  expect(validateDocumentProfileWindow(1_000_000, 1_200_000, 1_000_000, 1_195_000, 1_205_000, 990_000).documentProfileStatus).toBe(0);
});

test('document profile accepts an earlier in-scope start while rejecting stale and late starts', () => {
  // CI retained the recorder for 107094us before document init. This interval
  // covers the document when its start is after our own initial browser stamp.
  expect(validateDocumentProfileWindow(892_906, 3_182_918, 1_000_000, 3_165_995, 3_183_918, 891_906).documentProfileStatus).toBe(0);
  expect(validateDocumentProfileWindow(892_906, 3_182_918, 1_000_000, 3_165_995, 3_183_918, 950_000).documentProfileStatus).toBe(2);
  expect(validateDocumentProfileWindow(1_020_000, 3_182_918, 1_000_000, 3_165_995, 3_183_918, 891_906).documentProfileStatus).toBe(2);
  expect(validateDocumentProfileWindow(892_906, 1_092_906, 1_000_000, 3_165_995, 3_183_918, 891_906).documentProfileStatus).toBe(3);
  expect(validateDocumentProfileWindow(892_906, 3_182_918, 1_000_000, 3_165_995, 3_183_918, Number.NaN).documentProfileStatus).toBe(1);
});

test('thread-duration aggregation distinguishes valid, missing and reset counters', () => {
  const before = new Map([['Timestamp', 1], ['TaskDuration', 1], ['ScriptDuration', 0.5]]);
  const after = new Map([['Timestamp', 2], ['TaskDuration', 1.2], ['ScriptDuration', 0.6]]);
  const valid = performanceDurations(before, after, 1);
  expect([valid.metricValid, valid.metricReset]).toEqual([1, 0]);
  expect(valid.taskMs).toBeCloseTo(200);
  expect(valid.compileMs).toBe(-1);
  expect(performanceDurations(before, new Map(), 1).metricValid).toBe(0);
  expect(performanceDurations(before, after, 0).metricValid).toBe(0);
  const reset = performanceDurations(before, new Map([['Timestamp', 2], ['TaskDuration', 0.1]]), 1);
  expect([reset.metricValid, reset.metricReset, reset.taskMs]).toEqual([0, 1, -1]);
});

test('resource counters bound pending IDs and retain numeric completion totals', () => {
  const counters = new ScriptCounter();
  for (let i = 0; i < 1001; i++) counters.request({ requestId: String(i), type: 'Script' });
  expect([counters.requests, counters.overflow]).toEqual([1000, 1]);
  counters.finish({ requestId: '0', encodedDataLength: 42 });
  counters.failed({ requestId: '1' });
  counters.finish({ requestId: '1', encodedDataLength: 100 });
  expect([counters.completions, counters.bytes]).toEqual([1, 42]);
  counters.clear();
  counters.finish({ requestId: '2', encodedDataLength: 100 });
  expect(counters.bytes).toBe(42);
  const invalid = new ScriptCounter();
  invalid.request({ requestId: 'x', type: 'Script' });
  invalid.finish({ requestId: 'x', encodedDataLength: Number.POSITIVE_INFINITY });
  expect([invalid.overflow, invalid.bytes]).toEqual([1, 0]);
});

test('numeric projection excludes untrusted metadata and rejects nonfinite values', () => {
  const secret = 'SELECT private FROM account; token=private; environment=private';
  const input = { ...profile(), nodes: [{ id: 1, callFrame: { url: `${origin}/chunk-hidden.js#${secret}`, functionName: secret } }] };
  const result = reduceProfile({ ...input, samples: [1], timeDeltas: [5000] }, origin);
  const projected = numericProjection({ ...result, unexpected: 123 });
  expect(projected !== undefined && Object.values(projected).every((value) => typeof value === 'number' && Number.isFinite(value))).toBe(true);
  expect(projected !== undefined && !JSON.stringify(projected).includes(secret) && !Object.hasOwn(projected, 'unexpected')).toBe(true);
  expect(result.unknownUs).toBe(5000);
  expect(numericProjection({ ...blankRecord(0), durationMs: Number.POSITIVE_INFINITY }) === undefined).toBe(true);
});

test('committed startup profiling includes the first script after delayed navigation', async ({ page, baseURL }) => {
  const ownedOrigin = new URL(baseURL ?? origin).origin;
  await page.route(`${ownedOrigin}/`, async (route) => {
    await new Promise<void>((resolve) => setTimeout(resolve, 100));
    await route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><script src="/query-page.component.js"></script><sneat-datatug-root ng-version="22.2.3">Fixture ready</sneat-datatug-root>',
    });
  });
  // The first blocking script runs before DOM readiness. Filename attribution
  // proves the new-document profile includes its work, not just later idle samples.
  await page.route(`${ownedOrigin}/query-page.component.js`, (route) => route.fulfill({
    contentType: 'text/javascript',
    body: 'const until = performance.now() + 100; while (performance.now() < until) { Math.sqrt(12345); }',
  }));
  expect(page.url()).toBe('about:blank');
  const record = await collectCase(page, 0, ownedOrigin, performance.now() + 12_000);
  expect(record.status).toBe(0);
  expect(record.cleanup).toBe(0);
  expect(record.profileWindowStatus).toBe(0);
  expect(record.documentProfileStatus).toBe(0);
  expect(record.scriptRequests).toBe(1);
  expect(record.queryUs).toBeGreaterThan(0);
});

test('a refused profile records why, as a number', () => {
  const code = (input: unknown) => reduceProfile(input, origin).profileRejection;
  expect(code(profile())).toBe(0);
  expect(code(undefined)).toBe(PROFILE_REJECTION.notAnObject);
  expect(code({ ...profile(), nodes: undefined })).toBe(PROFILE_REJECTION.badNodes);
  expect(code({ ...profile(), samples: undefined })).toBe(PROFILE_REJECTION.missingSamples);
  expect(code(profile([], []))).toBe(PROFILE_REJECTION.noSamples);
  expect(code(profile([1], [1, 2]))).toBe(PROFILE_REJECTION.deltaCountMismatch);
  expect(code({ ...profile(), endTime: 0 })).toBe(PROFILE_REJECTION.badTimes);
  expect(code({ ...profile(), nodes: [profile().nodes[0], profile().nodes[0]] })).toBe(PROFILE_REJECTION.badNode);
  expect(code(profile([99], [1]))).toBe(PROFILE_REJECTION.unknownSampleNode);
  expect(code(profile([1], [-1]))).toBe(PROFILE_REJECTION.badTimeDelta);
  expect(code(profile([1], [20000]))).toBe(PROFILE_REJECTION.samplesExceedDuration);
});

test('only a bad time delta, and the cases it skips, escape the status gate', () => {
  const badDelta = PROFILE_REJECTION.badTimeDelta;
  const record = (status: number, profileRejection = 0) => ({ ...blankRecord(0), status, profileRejection });
  expect(failingStatuses([record(0), record(0), record(0)])).toEqual([]);
  expect(failingStatuses([record(0), record(0), record(2, badDelta)])).toEqual([]);
  expect(failingStatuses([record(0), record(2, badDelta), record(4)])).toEqual([]);
  // A status 2 without a reason is an invalid record, not a refused profile.
  expect(failingStatuses([record(0), record(0), record(2)])).toEqual([2]);
  // Any other refusal has not been seen from a healthy page, so it stays a failure.
  expect(failingStatuses([record(0), record(2, PROFILE_REJECTION.noSamples), record(4)])).toEqual([2, 4]);
  expect(failingStatuses([record(1), record(0), record(0)])).toEqual([1]);
  expect(failingStatuses([record(1), record(2, badDelta), record(4)])).toEqual([1]);
  expect(failingStatuses([record(0), record(2, badDelta), record(5)])).toEqual([5]);
  expect(failingStatuses([record(0), record(4), record(4)])).toEqual([4, 4]);
});

test('bounded development startup diagnostic produces only numeric evidence', async ({ page, baseURL }, info) => {
  test.setTimeout(45_000); // Only this new probe; acceptance budgets are untouched.
  const probeDeadline = performance.now() + 42_000; // Shared absolute bound; reserve output/fixture teardown.
  const records: NumericRecord[] = [];
  try {
    const ownedOrigin = new URL(baseURL ?? origin).origin;
    for (let caseNumber = 0; caseNumber < 3; caseNumber++) {
      if (page.isClosed() || performance.now() >= probeDeadline - 2000) {
        const skipped = blankRecord(caseNumber); skipped.status = 4;
        records.push(skipped);
      } else records.push(await collectCase(page, caseNumber, ownedOrigin, probeDeadline));
    }
  } finally {
    // No open page remains for automatic failure DOM snapshots.
    // Closing also cancels pending waits when a diagnostic deadline wins.
    const closing = page.close().then(() => true, () => false);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let closed: boolean;
    try {
      closed = await Promise.race([closing, new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), Math.max(0, Math.min(500, probeDeadline - performance.now()))); })]);
    } finally { if (timer !== undefined) clearTimeout(timer); }
    if (!closed) {
      for (const record of records) { record.cleanup = 1; record.status = 3; }
      // This test owns the context; closing it cannot affect another worker.
      const closingContext = page.context().close().catch(() => undefined);
      let contextTimer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([closingContext, new Promise<void>((resolve) => { contextTimer = setTimeout(resolve, Math.max(0, Math.min(500, probeDeadline - performance.now()))); })]);
      } finally { if (contextTimer !== undefined) clearTimeout(contextTimer); }
    }
  }
  const payload = JSON.stringify(records);
  const valid = records.length === 3 && records.every((record) => numericProjection(record) !== undefined) && Buffer.byteLength(payload) <= 16 * 1024;
  expect(valid).toBe(true);
  const directory = join(info.config.rootDir, '../../../coverage/apps/datatug-startup-cpu');
  await mkdir(directory, { recursive: true });
  await writeFile(join(directory, 'numeric.json'), `${payload}\n`, 'utf8');
  await info.attach('numeric-startup-cpu', { body: payload, contentType: 'application/json' });
  console.log(payload);
  const refusals = records.filter(({ profileRejection }) => Number(profileRejection) > 0);
  if (refusals.length > 0) {
    ciWarning('Startup CPU evidence unusable', JSON.stringify(refusals.map(({ case: number, profileRejection }) => ({ case: number, profileRejection }))));
  }
  // A partial/invalid/unclean diagnostic is a truthful failure, never an acceptance waiver.
  expect(failingStatuses(records)).toEqual([]);
});
