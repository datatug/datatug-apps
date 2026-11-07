import { AccessGrantView } from '../data-access.models';

/** Plain-language status of the person's own agent's request. */
export function agentRequestStatus(view: AccessGrantView): string {
  const grant = view.grant;
  const session = grant.lifetime === 'session';
  switch (view.effectiveState) {
    case 'requested':
      return grant.forwarded ? 'Forwarded to approvers' : 'Waiting for you';
    case 'approved':
      if (grant.decision?.dormant && !grant.effectiveAt)
        return 'Approved · waits until you have this access';
      return 'Approved';
    case 'refused':
      return 'Declined';
    case 'withdrawn':
      // A session's end and its user both withdraw; the grant cannot tell.
      return 'Withdrawn';
    case 'revoked':
      return 'Approval ended';
    case 'expired':
      // Its session's end or its own deadline; the grant cannot tell which.
      return session && grant.decision ? 'Ended' : 'Expired';
  }
}

/** How long the approval lasts, as the person chooses it. */
export function agentLifetimeLabel(view: AccessGrantView): string {
  return view.grant.lifetime === 'session'
    ? 'This session only'
    : 'Until a set time';
}
