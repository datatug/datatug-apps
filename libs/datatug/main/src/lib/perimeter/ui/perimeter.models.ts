/**
 * Perimeter UI contract.
 *
 * PROPOSED CONTRACT, draft permission model 3e69734 (sneat-co/datatug backstage, perimeter-spec), section 7.3
 * "Answer shape". Nothing here is a shipped wire type: no server route returns it yet. The UI renders what the
 * evaluator says and never composes access on the client. Anything it does not recognise renders explicitly and
 * fails closed (never shown as allowed).
 */

/** Decision per permission. `indeterminate` whenever any input is missing, stale or unreadable. */
export type AnswerDecision = 'allow' | 'deny' | 'indeterminate';

/** How the answer is enforced: server control plane, local policy only, or no control plane. */
export type AnswerEnforcement = 'server' | 'honest-client' | 'none';

export interface AnswerSource {
  readonly kind: string;
  readonly id: string;
  readonly target?: string;
  readonly expiresAt?: string;
  /** Display-only name of the source's owner, for example "Dana". Not part of model 7.3; optional. */
  readonly label?: string;
}

export interface AnswerRestriction {
  readonly kind: string;
  readonly id: string;
  readonly effect: string;
}

export interface AnswerBlocker {
  readonly code: string;
  readonly source?: { readonly kind: string; readonly id: string };
  readonly phase?: string;
}

export interface PermissionAnswer {
  readonly decision: AnswerDecision;
  readonly sources?: readonly AnswerSource[];
  readonly restrictions?: readonly AnswerRestriction[];
  readonly blockers?: readonly AnswerBlocker[];
  readonly enforcement?: AnswerEnforcement;
}

export interface EffectiveAnswer {
  readonly subject: {
    readonly realm: string;
    readonly kind: string;
    readonly id: string;
  };
  readonly resource: {
    readonly connection: string;
    readonly namespace?: string;
    readonly name?: string;
  };
  readonly asOf: string;
  readonly validUntil: string;
  readonly permissions: Readonly<Record<string, PermissionAnswer>>;
  readonly limitations?: readonly string[];
}

/** The five UI display states the permission grammar defines. */
export type DisplayState =
  'allowed' | 'denied' | 'protected' | 'not-enforceable' | 'unknown';

/** Blocker codes meaning a mandatory restriction applies: explicit deny, non-revealable or blocked field, read-only. */
export const PROTECTED_BLOCKER_CODES: readonly string[] = [
  'EXPLICIT_DENY',
  'NON_REVEALABLE_FIELD',
  'BLOCKED_FIELD',
  'READ_ONLY_CONNECTION',
];

/** Blocker codes meaning this connection cannot enforce the requested scope (fail closed). */
export const UNSUPPORTED_BLOCKER_CODES: readonly string[] = [
  'UNSUPPORTED_SCOPE',
  'ACL_ENFORCEMENT_UNSUPPORTED',
];

/**
 * Maps the server's answer to a display state. A pure lookup of what the server reported: `allow` is the only
 * route to Allowed, and a missing or unrecognised decision is Unknown.
 */
export function displayState(
  answer: PermissionAnswer | undefined | null,
): DisplayState {
  switch (answer?.decision) {
    case 'allow':
      return 'allowed';
    case 'deny': {
      const codes = (answer.blockers ?? []).map((b) => b.code);
      if (codes.some((c) => PROTECTED_BLOCKER_CODES.includes(c))) {
        return 'protected';
      }
      if (codes.some((c) => UNSUPPORTED_BLOCKER_CODES.includes(c))) {
        return 'not-enforceable';
      }
      return 'denied';
    }
    default:
      return 'unknown';
  }
}

/** One line of the evaluator's explanation chain, top (strongest) first, exactly as returned. */
export interface ExplanationStep {
  readonly text: string;
  /** Source family shown as a tag, for example "Connection protection", "Team", "Grant", "Policy". */
  readonly sourceKind?: string;
  readonly href?: string;
  /** `unknown` = the basis could not be read; it contributes nothing and is shown as no access. */
  readonly basis?: 'known' | 'unknown';
}

/** Own-property lookup for server-supplied keys: "__proto__", "toString" and "constructor" never match. */
export function lookup<T>(
  table: Readonly<Record<string, T>>,
  key: string | undefined | null,
): T | undefined {
  return typeof key === 'string' && Object.hasOwn(table, key)
    ? table[key]
    : undefined;
}

function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

/**
 * Formats an ISO instant as HH:MM UTC, or null when unparseable. When `ref` (a server time) is given and the
 * instant falls on another UTC day, the date is included ("2026-11-04 01:00 UTC").
 */
export function formatTimeUtc(
  iso: string | undefined | null,
  ref?: string | null,
): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  const d = new Date(ms);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  const refMs = ref ? Date.parse(ref) : NaN;
  const date =
    !Number.isNaN(refMs) && utcDay(refMs) !== utcDay(ms)
      ? `${utcDay(ms)} `
      : '';
  return `${date}${hh}:${mm} UTC`;
}

/**
 * True when an answer must not be shown as current. Fails closed: a missing or unparseable lease or `now` is
 * stale, and so is a lease that ends at or before `now`. `now` is the host's current server time, distinct
 * from the answer's own `serverTime`/`asOf`.
 */
export function isStale(
  validUntil: string | undefined | null,
  now: string | undefined | null,
): boolean {
  const v = Date.parse(validUntil ?? '');
  const n = Date.parse(now ?? '');
  if (Number.isNaN(v) || Number.isNaN(n)) return true;
  return v <= n;
}

/**
 * Display state of a grant row that carries only the stored state (an `AccessResolution` grant). Stored approved
 * is Expired once `expiresAt <= serverTime` (server's own time), and Unknown when either instant is unparseable.
 * Other stored states are shown as stored.
 */
export function storedGrantDisplayState(
  stored: string,
  expiresAt: string | undefined | null,
  serverTime: string | undefined | null,
): string {
  if (stored !== 'approved') return stored;
  const end = Date.parse(expiresAt ?? '');
  const now = Date.parse(serverTime ?? '');
  if (Number.isNaN(end) || Number.isNaN(now)) return 'unknown';
  return end <= now ? 'expired' : 'approved';
}

/**
 * Remaining time between a supplied server time and an expiry. Never reads the browser clock. Returns null when
 * either instant is missing or unparseable (the caller then says the time is unknown).
 */
export function remainingLabel(
  expiresAt: string | undefined | null,
  serverTime: string | undefined | null,
): { readonly label: string; readonly ended: boolean } | null {
  if (!expiresAt || !serverTime) return null;
  const end = Date.parse(expiresAt);
  const now = Date.parse(serverTime);
  if (Number.isNaN(end) || Number.isNaN(now)) return null;
  const minutes = Math.floor((end - now) / 60000);
  if (end - now <= 0) return { label: 'ended', ended: true };
  if (minutes < 1) return { label: 'less than 1 min left', ended: false };
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const label =
    h > 0 ? `${h} h${m > 0 ? ` ${m} min` : ''} left` : `${m} min left`;
  return { label, ended: false };
}
