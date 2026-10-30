import { InjectionToken } from '@angular/core';
import type {
  IJoinProjectResponse,
  IProjectInvite,
  JoinEligibility,
  JoinRefusal,
} from '@sneat/datatug-main';
import type { Observable } from 'rxjs';

/**
 * The join endpoints the join page calls: datatug-main's `ProjectSharingService`, provided by the lazily loaded
 * `join/:spaceType` route (the app may not import datatug-main statically, as it is a lazy-loaded library).
 */
export interface JoinProjectApi {
  /** Succeeds only for a member: a non-member gets the non-disclosing denial. */
  projectAccess(ref: {
    readonly storeId: 'firestore';
    readonly spaceID: string;
    readonly projectId: string;
  }): Observable<{ readonly you: string }>;
  joinEligibility(invite: IProjectInvite): Observable<JoinEligibility>;
  joinProject(invite: IProjectInvite): Observable<IJoinProjectResponse>;
}

export const JOIN_PROJECT_API = new InjectionToken<JoinProjectApi>(
  'JOIN_PROJECT_API',
);

/**
 * A refused join: the upgrade prompt (`plan_required`), "no longer available" (`project_unavailable`) or "this
 * invite is no longer valid" (`invite_invalid`, a wrong or used pin) or
 * "too many wrong PIN attempts" (`invite_attempts_exceeded`, which lifts by itself, so the invite is kept).
 */
export interface JoinPageRefusal {
  readonly reason: JoinRefusal;
  readonly upgradeUrl?: string;
}

/** The refusal in a `join_project` failure (datatug-main's `JoinRefusedError`), or undefined for any other. */
export function joinPageRefusal(error: unknown): JoinPageRefusal | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const { reason, upgradeUrl } = error as {
    reason?: unknown;
    upgradeUrl?: unknown;
  };
  if (
    reason !== 'plan_required' &&
    reason !== 'project_unavailable' &&
    reason !== 'invite_invalid' &&
    reason !== 'invite_attempts_exceeded'
  )
    return undefined;
  return typeof upgradeUrl === 'string' ? { reason, upgradeUrl } : { reason };
}

function httpFailure(
  error: unknown,
): { status: number; codes: readonly unknown[] } | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const { status, error: body } = error as {
    status?: unknown;
    error?: unknown;
  };
  if (typeof status !== 'number') return undefined;
  const fields =
    body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  // DataTug's error body nests the code: `{"error":{"code":"invite_invalid"}}`; flat shapes are read too.
  const nested =
    fields['error'] && typeof fields['error'] === 'object'
      ? (fields['error'] as Record<string, unknown>)
      : {};
  return {
    status,
    codes: [
      nested['code'],
      nested['reason'],
      fields['reason'],
      fields['error'],
      fields['code'],
      body,
    ],
  };
}

/**
 * 4xx answers that are about the moment, not the invite: a timeout (408) or a rate limit (429). A 429 with
 * `invite_attempts_exceeded` is not one of them: it lasts up to 24 hours (`isAttemptsExceededFailure`).
 */
const RETRYABLE_CLIENT_STATUSES: ReadonlySet<number> = new Set([408, 429]);

/** The PIN attempt limit, which a retry cannot pass: the page shows the refusal, with no retry. */
export function isAttemptsExceededFailure(error: unknown): boolean {
  return !!httpFailure(error)?.codes.includes('invite_attempts_exceeded');
}

/**
 * `join_info` refusing the invite itself (a wrong or used pin, an expired or unknown invite: a 4xx other than 408 and
 * 429, or `invite_invalid`). Trying again cannot help, unlike an outage, a rate limit or a network failure.
 */
export function isInviteGoneFailure(error: unknown): boolean {
  const failure = httpFailure(error);
  return (
    !!failure &&
    ((failure.status >= 400 &&
      failure.status < 500 &&
      !RETRYABLE_CLIENT_STATUSES.has(failure.status)) ||
      failure.codes.includes('invite_invalid'))
  );
}
