import { isSharedProjectRef, type IProjectRef } from '../core/project-context';
import { projectPageHref } from '../nav/project-page-href';

export const CHECK_SUMMARY_PREFIX = 'check-summary=';
export const CHECK_SUMMARY_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export interface CheckSummaryLink {
  readonly environment: string;
  readonly summaryId: string;
}
export interface ReportedCheck {
  readonly checkId: string;
  readonly checkVersion: number;
  readonly executionStatus: 'completed' | 'error' | 'skipped';
  readonly outcome: 'pass' | 'fail' | 'unknown';
  readonly severity: '' | 'critical' | 'error' | 'warning' | 'info';
  readonly durationMs: number;
}
export interface CheckSummary extends CheckSummaryLink {
  readonly schemaVersion: 'datatug.check-summary/v1';
  readonly spaceID: string;
  readonly project: string;
  readonly executedAt: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly provenance: 'client-reported';
  readonly checks: readonly ReportedCheck[];
}
const ID = /^[A-Za-z0-9_-]{1,128}$/u;
const SUMMARY_ID = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/u;
function invalid(): never {
  throw new Error('This Check summary is unavailable.');
}
function object(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).sort().join() !== [...keys].sort().join()
  )
    invalid();
  return value as Record<string, unknown>;
}
function identifier(value: unknown): value is string {
  return typeof value === 'string' && ID.test(value);
}
export function summaryProject(
  ref: IProjectRef | undefined,
): ref is IProjectRef & { spaceID: string } {
  return (
    !!ref &&
    isSharedProjectRef(ref) &&
    ref.branch === undefined &&
    ref.projectApi === undefined
  );
}
export function readCheckSummaryLink(
  value: unknown,
  ref: IProjectRef | undefined,
): CheckSummaryLink {
  const wire = object(value, ['v', 'environment', 'summaryId']);
  if (
    !summaryProject(ref) ||
    wire['v'] !== 1 ||
    !identifier(wire['environment']) ||
    typeof wire['summaryId'] !== 'string' ||
    !SUMMARY_ID.test(wire['summaryId'])
  )
    invalid();
  return { environment: wire['environment'], summaryId: wire['summaryId'] };
}
export function checkSummaryFragment(
  link: CheckSummaryLink,
  ref: IProjectRef | undefined,
): string {
  const checked = readCheckSummaryLink({ v: 1, ...link }, ref);
  return (
    CHECK_SUMMARY_PREFIX +
    btoa(JSON.stringify({ v: 1, ...checked }))
      .replace(/\+/gu, '-')
      .replace(/\//gu, '_')
      .replace(/=+$/u, '')
  );
}
export function checkSummaryUrl(
  ref: IProjectRef | undefined,
  link: CheckSummaryLink,
): string {
  return (
    'https://datatug.app' +
    projectPageHref(ref, ['overview']) +
    '#' +
    checkSummaryFragment(link, ref)
  );
}
export function parseCheckSummaryFragment(
  fragment: string | null | undefined,
  ref: IProjectRef | undefined,
): CheckSummaryLink | undefined {
  if (!fragment?.startsWith(CHECK_SUMMARY_PREFIX)) return undefined;
  const payload = fragment.slice(CHECK_SUMMARY_PREFIX.length);
  if (!payload || payload.length > 512 || !/^[A-Za-z0-9_-]+$/u.test(payload))
    invalid();
  try {
    const binary = atob(payload.replace(/-/gu, '+').replace(/_/gu, '/'));
    const canonical = btoa(binary)
      .replace(/\+/gu, '-')
      .replace(/\//gu, '_')
      .replace(/=+$/u, '');
    if (canonical !== payload) invalid();
    const json = new TextDecoder('utf-8', { fatal: true }).decode(
      Uint8Array.from(binary, (c) => c.charCodeAt(0)),
    );
    return readCheckSummaryLink(JSON.parse(json), ref);
  } catch {
    return invalid();
  }
}
function timestamp(value: unknown): number {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/u.test(value)
  )
    invalid();
  const at = Date.parse(value);
  // Date.parse normalizes impossible dates such as February 30.
  if (
    !Number.isFinite(at) ||
    new Date(at).toISOString().slice(0, 19) !== value.slice(0, 19)
  )
    invalid();
  return at;
}
/** Strictly separate from full retained evidence; a closed, bounded client report only. */
export function readCheckSummary(
  value: unknown,
  ref: IProjectRef,
  link: CheckSummaryLink,
  now = Date.now(),
): CheckSummary {
  readCheckSummaryLink({ v: 1, ...link }, ref);
  if (new TextEncoder().encode(JSON.stringify(value)).length > 32768) invalid();
  const wire = object(value, [
    'schemaVersion',
    'summaryId',
    'spaceID',
    'project',
    'environment',
    'executedAt',
    'createdAt',
    'expiresAt',
    'provenance',
    'checks',
  ]);
  if (
    wire['schemaVersion'] !== 'datatug.check-summary/v1' ||
    wire['summaryId'] !== link.summaryId ||
    wire['spaceID'] !== ref.spaceID ||
    wire['project'] !== ref.projectId ||
    wire['environment'] !== link.environment ||
    wire['provenance'] !== 'client-reported'
  )
    invalid();
  const created = timestamp(wire['createdAt']),
    expires = timestamp(wire['expiresAt']),
    executed = timestamp(wire['executedAt']);
  if (
    created > now ||
    expires !== created + CHECK_SUMMARY_RETENTION_MS ||
    expires <= now ||
    executed < created - 86400000 ||
    executed > created + 300000
  )
    invalid();
  const checks = wire['checks'];
  if (!Array.isArray(checks) || checks.length < 1 || checks.length > 100)
    invalid();
  const versions = new Map<string, number>();
  for (const value of checks) {
    const check = object(value, [
      'checkId',
      'checkVersion',
      'executionStatus',
      'outcome',
      'severity',
      'durationMs',
    ]);
    if (
      !identifier(check['checkId']) ||
      !Number.isSafeInteger(check['checkVersion']) ||
      (check['checkVersion'] as number) < 1 ||
      !['completed', 'error', 'skipped'].includes(
        check['executionStatus'] as string,
      ) ||
      !['pass', 'fail', 'unknown'].includes(check['outcome'] as string) ||
      (check['executionStatus'] !== 'completed' &&
        check['outcome'] !== 'unknown') ||
      !['', 'critical', 'error', 'warning', 'info'].includes(
        check['severity'] as string,
      ) ||
      !Number.isSafeInteger(check['durationMs']) ||
      (check['durationMs'] as number) < 0 ||
      (check['durationMs'] as number) > 3600000
    )
      invalid();
    const old = versions.get(check['checkId']);
    if (old !== undefined && old !== check['checkVersion']) invalid();
    versions.set(check['checkId'], check['checkVersion'] as number);
  }
  return structuredClone(wire) as unknown as CheckSummary;
}
