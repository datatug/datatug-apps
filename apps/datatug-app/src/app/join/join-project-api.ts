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
  joinEligibility(invite: IProjectInvite): Observable<JoinEligibility>;
  joinProject(invite: IProjectInvite): Observable<IJoinProjectResponse>;
}

export const JOIN_PROJECT_API = new InjectionToken<JoinProjectApi>(
  'JOIN_PROJECT_API',
);

/** A refused join: the upgrade prompt (`plan_required`) or "no longer available" (`project_unavailable`). */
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
  if (reason !== 'plan_required' && reason !== 'project_unavailable')
    return undefined;
  return typeof upgradeUrl === 'string' ? { reason, upgradeUrl } : { reason };
}
