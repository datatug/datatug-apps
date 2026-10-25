import fixture from './testdata/check-summary-v1.json';
import {
  checkSummaryFragment,
  checkSummaryUrl,
  parseCheckSummaryFragment,
  readCheckSummary,
  readCheckSummaryLink,
  CHECK_SUMMARY_RETENTION_MS,
} from './check-summary-contract';
const ref = { storeId: 'firestore', spaceID: 'space', projectId: 'project' };
const link = { environment: 'demo', summaryId: fixture.response.summaryId };
const now = Date.parse(fixture.response.createdAt) + 1000;
const encode = (value: unknown) =>
  'check-summary=' +
  btoa(JSON.stringify(value))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

describe('identifier-only Check summary handoff', () => {
  it('builds only the existing protected overview with a canonical identifier fragment', () => {
    const fragment = checkSummaryFragment(link, ref);
    expect(parseCheckSummaryFragment(fragment, ref)).toEqual(link);
    expect(checkSummaryUrl(ref, link)).toBe(
      'https://datatug.app/space/space/store/firestore/project/project/overview#' +
        fragment,
    );
    expect(JSON.parse(atob(fragment.split('=')[1]))).toEqual({ v: 1, ...link });
    expect(parseCheckSummaryFragment('unrelated', ref)).toBeUndefined();
    expect(parseCheckSummaryFragment(null, ref)).toBeUndefined();
  });
  it.each([
    { ...link, v: 2 },
    { ...link, v: 1, sql: 'secret' },
    { ...link, v: 1, summaryId: 'short' },
    { ...link, v: 1, summaryId: 'A'.repeat(42) + 'B' },
    { ...link, v: 1, environment: '<img src=x onerror=alert(1)>' },
    { ...link, v: 1, environment: 'a'.repeat(129) },
    null,
    [],
  ])('rejects unsupported link data %j', (value) =>
    expect(() => parseCheckSummaryFragment(encode(value), ref)).toThrow(),
  );
  it.each(['', 'A', '***', 'A'.repeat(513), btoa('not json'), btoa('\xff')])(
    'rejects a malformed fragment %s',
    (payload) => {
      expect(() =>
        parseCheckSummaryFragment('check-summary=' + payload, ref),
      ).toThrow();
    },
  );
  it.each([
    undefined,
    { ...ref, storeId: 'github' },
    { ...ref, branch: 'main' },
    { ...ref, projectApi: 'cloud' as const },
    { ...ref, spaceID: 'x/y' },
  ])('rejects a non-native project %j', (value) => {
    expect(() => readCheckSummaryLink({ v: 1, ...link }, value)).toThrow();
  });
});

describe('strict backend summary fixture', () => {
  it('accepts the Go wire fixture, preserves duplicate ordered entries and returns an isolated value', () => {
    const wire = structuredClone(fixture.response);
    wire.checks.push({ ...wire.checks[0], durationMs: 456 });
    const result = readCheckSummary(wire, ref, link, now);
    expect(result.checks.map((check) => check.durationMs)).toEqual([123, 456]);
    wire.checks[0].durationMs = 999;
    expect(result.checks[0].durationMs).toBe(123);
  });
  it.each([
    { spaceID: 'other' },
    { project: 'other' },
    { environment: 'other' },
    { summaryId: 'B'.repeat(43) },
    { schemaVersion: 'future' },
    { provenance: 'server-attested' },
    { rows: [] },
    { checks: [] },
    { checks: Array.from({ length: 101 }, () => fixture.response.checks[0]) },
    { createdAt: new Date(now + 1).toISOString() },
    { expiresAt: new Date(now).toISOString() },
    {
      expiresAt: new Date(
        Date.parse(fixture.response.createdAt) + CHECK_SUMMARY_RETENTION_MS + 1,
      ).toISOString(),
    },
    { executedAt: '2026-02-30T00:00:00Z' },
    { executedAt: '2026-10-23T12:00:00Z' },
    { executedAt: '2026-10-25T12:05:01Z' },
    { createdAt: 'not a date' },
  ])('rejects a foreign, expired or unsupported response %j', (changes) => {
    expect(() =>
      readCheckSummary({ ...fixture.response, ...changes }, ref, link, now),
    ).toThrow();
  });
  it.each([
    { checkId: '<script>bad()</script>' },
    { checkVersion: 0 },
    { checkVersion: 1.5 },
    { checkVersion: Number.MAX_SAFE_INTEGER + 1 },
    { executionStatus: 'running' },
    { outcome: 'oops' },
    { severity: 'fatal' },
    { durationMs: -1 },
    { durationMs: 3600001 },
    { durationMs: 0.5 },
    { durationMs: Infinity },
    { rawError: 'secret' },
    { executionStatus: 'error', outcome: 'pass' },
    { executionStatus: 'skipped', outcome: 'fail' },
  ])('rejects unsupported Check fields %j', (changes) => {
    expect(() =>
      readCheckSummary(
        {
          ...fixture.response,
          checks: [{ ...fixture.response.checks[0], ...changes }],
        },
        ref,
        link,
        now,
      ),
    ).toThrow();
  });
  it('rejects conflicting versions, oversized/deep data, impossible dates and expiration at the boundary', () => {
    expect(() =>
      readCheckSummary(
        {
          ...fixture.response,
          checks: [
            fixture.response.checks[0],
            { ...fixture.response.checks[0], checkVersion: 2 },
          ],
        },
        ref,
        link,
        now,
      ),
    ).toThrow();
    expect(() =>
      readCheckSummary(
        { ...fixture.response, sql: 'X'.repeat(33000) },
        ref,
        link,
        now,
      ),
    ).toThrow();
    expect(() =>
      readCheckSummary(
        { ...fixture.response, executedAt: { nested: ['secret'] } },
        ref,
        link,
        now,
      ),
    ).toThrow();
    expect(() =>
      readCheckSummary(
        fixture.response,
        ref,
        link,
        Date.parse(fixture.response.expiresAt),
      ),
    ).toThrow();
  });
});
