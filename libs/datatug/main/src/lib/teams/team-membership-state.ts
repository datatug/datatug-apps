import { ISneatUserState } from '@sneat/auth-core';

/** A retained user record is not a membership receipt while identity is changing. */
export function teamMembershipStatus(
  state: ISneatUserState | undefined,
): 'loading' | 'signed-out' | 'error' | 'ready' {
  if (!state || state.status === 'authenticating') return 'loading';
  if (state.status === 'notAuthenticated' || !state.user?.uid)
    return 'signed-out';
  if (state.loadingPhase === 'failed' || state.userRecordStatus === 'failed')
    return 'error';
  if (
    state.status !== 'authenticated' ||
    state.loadingPhase !== 'ready' ||
    state.userRecordStatus !== 'ready' ||
    !state.record
  )
    return 'loading';
  return 'ready';
}
