import { HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, catchError, map, of, throwError } from 'rxjs';
import { IProjectRef, isSharedProjectRef } from '../core/project-context';
import { DatatugApiService } from '../services/base/datatug-api.service';

/**
 * Client for the share-and-join endpoints of `datatug/backend`
 * `spec/features/first-cloud-project-endpoints` (REQ share-and-join). Every write is an HTTPS call
 * (`writes-go-through-sneat-go-endpoints`); nothing here touches Firestore.
 */

export type ProjectRole = 'owner' | 'contributor' | 'viewer';
/** The roles an owner may invite with. Viewer is the default. */
export type InviteRole = 'viewer' | 'contributor';
export type JoinBasis = 'owner' | 'joiner_pro' | 'owner_quota';
/** Why a pending invite is waiting, computed by the server when read. */
export type WouldJoin = 'allowed' | 'needs_pro' | 'owner_quota_full';

export interface IProjectAccessMember {
  readonly contactID: string;
  readonly title: string;
  readonly role: ProjectRole;
  readonly basis: JoinBasis;
}

export interface IProjectAccessPending {
  readonly inviteID: string;
  readonly contactID: string;
  readonly title: string;
  readonly role: InviteRole;
  readonly createdAt: string;
  readonly wouldJoin: WouldJoin;
}

/** `GET project_access`: the lists come to an owner only; any other member sees only `you`. */
export interface IProjectAccess {
  readonly you: ProjectRole;
  readonly members?: readonly IProjectAccessMember[];
  readonly pending?: readonly IProjectAccessPending[];
}

export interface ICreateProjectInviteResponse {
  readonly inviteID: string;
  readonly pin: string;
  readonly joinUrl: string;
}

/**
 * Why a join cannot go ahead: no Pro on either side (402), a deleted or archived project (410), or an invite whose
 * pin no longer matches (403 `invite_invalid`).
 */
export type JoinRefusal =
  | 'plan_required'
  | 'project_unavailable'
  | 'invite_invalid'
  | 'invite_attempts_exceeded';

export type JoinEligibility =
  | {
      readonly allowed: true;
      readonly basis: Exclude<JoinBasis, 'owner'>;
      readonly title?: string;
    }
  | {
      readonly allowed: false;
      readonly reason: JoinRefusal;
      readonly upgradeUrl?: string;
      readonly title?: string;
    };

export interface IJoinProjectResponse {
  readonly spaceID: string;
  readonly projectID: string;
  readonly role: ProjectRole;
}

/** The invite a join link carries: `/join/group?id=<inviteID>&project=<projectID>#pin=<pin>`. */
export interface IProjectInvite {
  readonly spaceID: string;
  readonly projectID: string;
  readonly inviteID: string;
  readonly pin: string;
}

/** A refused join, as `join_project` reports it (`402 plan_required`, `410 project_unavailable`). */
export class JoinRefusedError extends Error {
  constructor(
    readonly reason: JoinRefusal,
    readonly upgradeUrl?: string,
  ) {
    super(
      reason === 'plan_required'
        ? 'Joining this project needs a Pro plan.'
        : reason === 'invite_invalid'
          ? 'This invite is no longer valid.'
          : reason === 'invite_attempts_exceeded'
            ? 'This invite link has failed too many times on your account.'
            : 'This project is no longer available.',
    );
    this.name = 'JoinRefusedError';
  }
}

/** The one mapping of the backend `wouldJoin` value to the owner's Share-view copy (journey REQ share-with-a-friend). */
export function pendingInviteReason(wouldJoin: WouldJoin | string): string {
  switch (wouldJoin) {
    case 'needs_pro':
      return "Needs Pro: yours or your friend's";
    case 'owner_quota_full':
      return 'Your Pro quota is full';
    case 'allowed':
      return 'Not accepted yet';
    default:
      return 'Waiting';
  }
}

export function roleLabel(role: ProjectRole | string): string {
  switch (role) {
    case 'owner':
      return 'Owner';
    case 'contributor':
      return 'Contributor';
    case 'viewer':
      return 'Viewer';
    default:
      return role;
  }
}

/** The invite text: says DataTug, never Sneat-family copy, followed by the link. */
export function inviteMessage(
  owner: string | undefined,
  projectTitle: string,
  joinUrl: string,
): string {
  const who = owner?.trim() || 'Someone';
  return `${who} invited you to the DataTug project "${projectTitle}"\n${joinUrl}`;
}

function errorBody(error: unknown): Record<string, unknown> {
  const body = error instanceof HttpErrorResponse ? error.error : undefined;
  if (body && typeof body === 'object') return body as Record<string, unknown>;
  if (typeof body === 'string') {
    try {
      const parsed: unknown = JSON.parse(body);
      if (parsed && typeof parsed === 'object')
        return parsed as Record<string, unknown>;
    } catch {
      // not JSON
    }
  }
  return {};
}

function upgradeUrlOf(body: Record<string, unknown>): string | undefined {
  const value = body['upgradeUrl'];
  return typeof value === 'string' && /^https?:\/\//.test(value)
    ? value
    : undefined;
}

/** A `join_project` / `join_eligibility` failure that is a refusal the page words, or undefined for any other. */
export function joinRefusalOf(error: unknown): JoinRefusedError | undefined {
  if (error instanceof JoinRefusedError) return error;
  if (!(error instanceof HttpErrorResponse)) return undefined;
  const body = errorBody(error);
  // DataTug's error body nests the code (`{"error":{"code":"invite_invalid"}}`, `sharedProjectError`); flat shapes
  // are read too.
  const nested =
    body['error'] && typeof body['error'] === 'object'
      ? (body['error'] as Record<string, unknown>)
      : {};
  const code = [
    nested['code'],
    nested['reason'],
    body['reason'],
    body['error'],
    body['code'],
  ].find((value) => typeof value === 'string');
  if (error.status === 402 || code === 'plan_required')
    return new JoinRefusedError('plan_required', upgradeUrlOf(body));
  if (error.status === 410 || code === 'project_unavailable')
    return new JoinRefusedError('project_unavailable');
  if (code === 'invite_invalid') return new JoinRefusedError('invite_invalid');
  // Only this code is a refusal: any other 429 is about the moment, and stays a retryable failure.
  if (code === 'invite_attempts_exceeded')
    return new JoinRefusedError('invite_attempts_exceeded');
  return undefined;
}

function sharedRef(ref: IProjectRef): { spaceID: string; project: string } {
  if (!isSharedProjectRef(ref)) {
    throw new Error(
      'Sharing is available for DataTug Cloud Space projects only.',
    );
  }
  return { spaceID: ref.spaceID, project: ref.projectId };
}

@Injectable({ providedIn: 'root' })
export class ProjectSharingService {
  private readonly api = inject(DatatugApiService);

  /** Members and pending invites (owner only), from `GET /v0/datatug/projects/project_access`. */
  projectAccess(ref: IProjectRef): Observable<IProjectAccess> {
    const { spaceID, project } = sharedRef(ref);
    const params = new HttpParams({
      fromObject: { storage: 'firestore', spaceID, project },
    });
    return this.api.get<IProjectAccess>(
      'datatug/projects/project_access',
      params,
    );
  }

  /**
   * `POST /v0/datatug/projects/create_invite` with the link channel (email invites are Later). The caller mints
   * `operationId` once per invite and resends it on a retry, so a retry never creates a second invite.
   */
  createInvite(
    ref: IProjectRef,
    role: InviteRole,
    operationId: string,
  ): Observable<ICreateProjectInviteResponse> {
    const { spaceID, project } = sharedRef(ref);
    return this.api.post<ICreateProjectInviteResponse>(
      'datatug/projects/create_invite',
      {
        storage: 'firestore',
        spaceID,
        project,
        operationId,
        role,
        channel: 'link',
      },
    );
  }

  /**
   * `POST /v0/datatug/projects/join_eligibility`: no side effects; with a valid pin it also carries the title. A POST,
   * not a GET, so the pin travels in the body and never in a URL (server and load-balancer logs, Sentry breadcrumbs).
   */
  joinEligibility(invite: IProjectInvite): Observable<JoinEligibility> {
    return this.api
      .post<JoinEligibility>('datatug/projects/join_eligibility', {
        storage: 'firestore',
        spaceID: invite.spaceID,
        project: invite.projectID,
        inviteID: invite.inviteID,
        pin: invite.pin,
      })
      .pipe(
        catchError((error: unknown) => {
          const refusal = joinRefusalOf(error);
          return refusal
            ? of<JoinEligibility>({
                allowed: false,
                reason: refusal.reason,
                ...(refusal.upgradeUrl
                  ? { upgradeUrl: refusal.upgradeUrl }
                  : {}),
              })
            : throwError(() => error);
        }),
      );
  }

  /** `POST /v0/datatug/projects/join_project`; a refusal fails with `JoinRefusedError`. */
  joinProject(invite: IProjectInvite): Observable<IJoinProjectResponse> {
    return this.api
      .post<IJoinProjectResponse>('datatug/projects/join_project', {
        storage: 'firestore',
        spaceID: invite.spaceID,
        project: invite.projectID,
        inviteID: invite.inviteID,
        pin: invite.pin,
      })
      .pipe(
        map((response) => {
          if (!response?.spaceID || !response?.projectID)
            throw new Error('The join response did not name the project.');
          return response;
        }),
        catchError((error: unknown) =>
          throwError(() => joinRefusalOf(error) ?? error),
        ),
      );
  }
}
