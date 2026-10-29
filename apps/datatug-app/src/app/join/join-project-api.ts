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
 * invite is no longer valid" (`invite_invalid`, a wrong or used pin).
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
    reason !== 'invite_invalid'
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
  return {
    status,
    codes: [fields['reason'], fields['error'], fields['code'], body],
  };
}

/** `join_project` answering that the caller is already a member (409 `already_member`). */
export function isAlreadyMemberFailure(error: unknown): boolean {
  return !!httpFailure(error)?.codes.includes('already_member');
}

/**
 * `join_info` refusing the invite itself (a wrong or used pin, an expired or unknown invite: any 4xx). Trying again
 * cannot help, unlike an outage or a network failure.
 */
export function isInviteGoneFailure(error: unknown): boolean {
  const failure = httpFailure(error);
  return (
    !!failure &&
    ((failure.status >= 400 && failure.status < 500) ||
      failure.codes.includes('invite_invalid'))
  );
}
