/** Wire contracts shared with datatug-core/pkg/dataaccess and backend access routes. */
export interface AccessProject {
  readonly spaceID: string;
  readonly projectId: string;
}

export interface AccessConnection {
  readonly space: string;
  readonly id: string;
  readonly fingerprint: {
    readonly engine: string;
    readonly database: string;
    readonly engineIdentity?: string;
    readonly address?: string;
  };
}

export type AccessState =
  'requested' | 'approved' | 'refused' | 'withdrawn' | 'revoked' | 'expired';
export interface AccessSubject {
  readonly realm: string;
  readonly kind: 'user' | 'service' | 'agent';
  readonly id: string;
}
export interface AccessObject {
  readonly namespace: string;
  readonly name: string;
}
export interface AccessScope {
  readonly connection: string;
  readonly requires: readonly string[];
  readonly objects?: readonly AccessObject[];
}
export interface AccessRequest {
  readonly permissions: readonly ['data.read'];
  readonly scope: AccessScope;
  readonly reason: string;
  readonly expiresAt: string;
  readonly priorGrant?: string;
}
export interface AccessGrant {
  readonly id: string;
  readonly subject: AccessSubject;
  readonly requestedBy: AccessSubject;
  readonly permissions: readonly string[];
  readonly scope: AccessScope;
  readonly reason: string;
  readonly expiresAt: string;
  readonly state: Exclude<AccessState, 'expired'>;
  readonly revision: number;
  readonly decision?: {
    readonly by: AccessSubject;
    readonly at: string;
    readonly note?: string;
  };
}
export interface AccessGrantView {
  readonly grant: AccessGrant;
  readonly effectiveState: AccessState;
  readonly canApprove: boolean;
  readonly canRevoke: boolean;
  readonly canRequestAgain: boolean;
}
export interface AccessProtection {
  readonly id: string;
  readonly name: string;
  readonly readPosture: 'all' | 'none' | 'exact-v1';
  readonly readOnly: boolean;
  readonly revision: number;
}
export interface AccessProtectionView {
  readonly connection: AccessConnection;
  readonly protection: AccessProtection;
  readonly catalogConnectionId: string;
  readonly canRequest: boolean;
  readonly canApprove: boolean;
  readonly canConfigure: boolean;
  readonly maxReadSeconds: number;
  readonly allowedPermissions: readonly string[];
  readonly durationChoicesSeconds: readonly number[];
  readonly serverTime: string;
  readonly roleChoices: readonly string[];
  readonly delegations: readonly AccessDelegation[];
  readonly allowSelfApproval: boolean;
  readonly objectScopes?: readonly AccessScope[];
}
export interface AccessDelegation {
  readonly roleId: string;
  readonly permissions: readonly ['data.read'];
  readonly maxReadSeconds: number;
  readonly allowSelfApproval: false;
}
export interface AccessProtectionChange {
  readonly expectedRevision: number;
  readonly readPosture: 'all' | 'none';
  readonly maxReadSeconds: number;
  readonly allowSelfApproval: false;
  readonly delegations: readonly AccessDelegation[];
}
export interface AccessGrantList {
  readonly grants: readonly AccessGrantView[];
  readonly serverTime: string;
}
export interface AccessResolution {
  readonly subject: AccessSubject;
  readonly connection: AccessConnection;
  readonly protection: AccessProtection;
  readonly grants: readonly AccessGrant[];
  readonly serverTime: string;
  readonly validUntil: string;
  readonly exactRead?: AccessExactReadPolicy;
}
/** Positive standing scope only; requestable tables are a separate catalog. */
export interface AccessExactReadPolicy {
  readonly version: 1;
  readonly subject: AccessSubject;
  readonly connection: AccessConnection;
  readonly baseline: readonly AccessObject[];
}
