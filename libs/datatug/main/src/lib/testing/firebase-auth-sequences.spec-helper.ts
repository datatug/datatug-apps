/**
 * The auth states `SneatAuthStateService` really publishes, in order, so specs replay Firebase and not an idealised
 * `authenticated` -> `authenticated`:
 *
 * - restore (page load, sign-in): authenticating with no user, authenticating with the user, authenticated with the
 *   token still null, authenticated with the token;
 * - token refresh (about hourly): Firebase fires only `onIdTokenChanged`, never `onAuthStateChanged`, so the user is
 *   never cleared and there is no "authenticated with the token null" step: authenticating with the same user (and
 *   the previous token), then authenticated with the new token.
 */
export interface FirebaseAuthUser {
  readonly uid: string;
  readonly providerId?: string;
}

export interface AuthStateSink {
  next(state: unknown): void;
}

export function emitAuthRestore(
  auth: AuthStateSink,
  user: FirebaseAuthUser,
  token = 't1',
): void {
  auth.next({ status: 'authenticating', user: null, token: null });
  auth.next({
    status: 'authenticating',
    user,
    token: null,
    loadingPhase: 'getting-token',
  });
  auth.next({ status: 'authenticated', user, token: null });
  auth.next({ status: 'authenticated', user, token });
}

export function emitAuthTokenRefresh(
  auth: AuthStateSink,
  user: FirebaseAuthUser,
  token: string,
  previousToken?: string,
): void {
  auth.next({
    status: 'authenticating',
    user,
    token: previousToken ?? null,
    loadingPhase: 'getting-token',
  });
  auth.next({ status: 'authenticated', user, token });
}
