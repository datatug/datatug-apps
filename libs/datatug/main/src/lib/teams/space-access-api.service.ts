import { HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { DatatugApiService } from '../services/base/datatug-api.service';
import { IProjectRef } from '../core/project-context';

export type SpaceAccessRole = 'viewer' | 'contributor' | 'owner';
export type SpaceAccessIntent =
  | 'link'
  | 'set_roles'
  | 'clear_roles'
  | 'readmit'
  | 'unlink'
  | 'unlink_contact'
  | 'readmit_contact'
  | 'set_contact_roles';
export interface SpaceAccessCounts {
  readonly eligible: number;
  readonly admitted: number;
  readonly blocked: number;
  readonly newContacts: number;
  readonly reserved: number;
  readonly contactLimit: number;
  readonly maxCohort: number;
}
export interface SpaceAccessBlocker {
  readonly code: string;
  readonly message: string;
}
export interface SpaceAccessGrant {
  readonly roles: readonly SpaceAccessRole[];
  readonly generation: number;
  readonly revision: number;
  readonly state: string;
}
export interface SpaceAccessContact {
  readonly contactRef: { readonly spaceID: string; readonly contactID: string };
  readonly title?: string;
  /** Genuine direct roles only. Inherited union is presentation, never copied into this field. */
  readonly roles: readonly SpaceAccessRole[];
  readonly effectiveRoles: readonly SpaceAccessRole[];
  readonly state: string;
  readonly blockedReason?: string;
}
export interface SpaceAccessView {
  readonly projectRef: IProjectRef;
  readonly spaces: Readonly<Record<string, SpaceAccessGrant>>;
  readonly effectiveRoles: readonly SpaceAccessRole[];
  readonly bases: readonly {
    readonly kind: string;
    readonly spaceID?: string;
    readonly roles: readonly SpaceAccessRole[];
    readonly state: string;
  }[];
  readonly contacts?: readonly SpaceAccessContact[];
  readonly canManage: boolean;
  readonly recoveryQualified: boolean;
  readonly blockers: readonly SpaceAccessBlocker[];
}
export interface SpaceAccessPreview {
  readonly previewID: string;
  readonly expiresAt: string;
  readonly granteeSpaceID: string;
  readonly roles: readonly SpaceAccessRole[];
  readonly intent: SpaceAccessIntent;
  readonly revisions: {
    readonly project: number;
    readonly space: number;
    readonly authority: string;
    readonly policy: string;
  };
  readonly counts: SpaceAccessCounts;
  readonly blockers: readonly SpaceAccessBlocker[];
  readonly payerKind: string;
  readonly sourceCaveat: string;
  readonly ownerWarning: boolean;
}
export interface SpaceAccessCommit {
  readonly granteeSpaceID: string;
  readonly generation: number;
  readonly revision: number;
  readonly admissionCounts: SpaceAccessCounts;
  readonly auditReceipt: string;
}
export interface SpaceAccessCommand {
  readonly projectRef: IProjectRef;
  readonly granteeSpaceID: string;
  readonly intent: SpaceAccessIntent;
  readonly roles?: readonly SpaceAccessRole[];
  readonly contactRef?: {
    readonly spaceID: string;
    readonly contactID: string;
  };
}

@Injectable({ providedIn: 'root' })
export class SpaceAccessApiService {
  private readonly api = inject(DatatugApiService);
  admit(
    expectedActor: string,
    projectRef: IProjectRef,
    granteeSpaceID: string,
  ) {
    return this.api.post<{
      readonly state: 'admitted' | 'blocked' | 'suppressed';
    }>('datatug/projects/space_access_admit', {
      expectedActor,
      projectRef,
      granteeSpaceID,
    });
  }
  state(expectedActor: string, projectRef: IProjectRef) {
    return this.api.post<SpaceAccessView>('datatug/projects/space_access', {
      expectedActor,
      projectRef,
    });
  }
  preview(expectedActor: string, command: SpaceAccessCommand) {
    return this.api.post<SpaceAccessPreview>(
      'datatug/projects/space_access_preview',
      { expectedActor, ...command },
    );
  }
  commit(
    expectedActor: string,
    projectRef: IProjectRef,
    previewID: string,
    operationID: string,
  ) {
    return this.api.post<SpaceAccessCommit>(
      'datatug/projects/space_access_commit',
      { expectedActor, projectRef, previewID, operationID },
    );
  }
}

/** Safe product explanations: exception text, private identities and credentials never reach the UI. */
export function spaceAccessError(error: unknown): string {
  const code =
    error instanceof HttpErrorResponse ? error.error?.error?.code : undefined;
  switch (code) {
    case 'actor_changed':
      return 'Your account changed. Reload access before continuing.';
    case 'unauthenticated':
      return 'Your sign-in expired. Sign in again and reload access.';
    case 'denied':
    case 'forbidden':
      return 'You no longer have permission to manage this project’s access.';
    case 'unsupported_ref':
    case 'unsupported_provider':
      return 'This project provider does not support Space access grants.';
    case 'cohort_too_large':
      return 'This team exceeds the supported atomic member limit. No access was changed.';
    case 'capacity_exceeded':
    case 'contact_limit':
      return 'The current plan has no capacity for these contacts. No access was changed.';
    case 'grant_map_limit':
      return 'This project reached the supported team or relationship size limit. No access was changed.';
    case 'readmission_required':
      return 'These members need explicit readmission with a fresh impact preview.';
    case 'membership_unavailable':
      return 'Current membership and contact bindings could not be verified. Reload access before continuing.';
    case 'recovery_unavailable':
      return 'Trusted Owner recovery is unavailable. This Owner change cannot proceed under the current recovery policy.';
    case 'typed_assignment_required':
      return 'This assignment requires a current access preview and explicit confirmation.';
    case 'last_owner':
      return 'This change would leave no eligible Owner. Keep another current Owner before continuing.';
    case 'expired':
    case 'preview_expired':
    case 'preview_stale':
    case 'revision_conflict':
    case 'conflict':
      return 'The access impact changed or expired. Request a fresh preview and confirm it again.';
    case 'source_denied':
      return 'The underlying source denied access. A higher project role does not grant source permission.';
    case 'plan_required':
    case 'entitlement_unavailable':
      return 'The project’s current service plan could not authorize this change. Revoking access remains available when permitted.';
    default:
      return 'Access could not be updated. Your selected roles are retained; retry with a current preview.';
  }
}

export function spaceAccessNeedsFreshPreview(error: unknown): boolean {
  return (
    error instanceof HttpErrorResponse &&
    [400, 401, 403, 409, 410].includes(error.status)
  );
}

export function spaceAccessBlockedReason(reason: string): string {
  if (reason === 'readmission_required')
    return 'This contact needs explicit readmission for the current grant.';
  if (reason === 'capacity_exceeded')
    return 'Current plan capacity blocks admission.';
  if (reason === 'membership_unavailable' || reason === 'binding_unavailable')
    return 'Current membership or contact binding could not be verified.';
  return 'Current membership, admission or source policy blocks this contact.';
}
