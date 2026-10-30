import { InjectionToken } from '@angular/core';

/**
 * Where the signed-in user's GitHub token is kept for this tab (`GithubOAuthService`, and the app's redirect capture,
 * `apps/datatug-app/src/github-redirect-capture.ts`, which must agree on the key; the app also removes it on Sneat
 * sign-out and account switch).
 */
export const GITHUB_TOKEN_STORAGE_KEY = 'datatug:github:token';

/**
 * The Sneat user (Firebase uid) the token was obtained for, kept next to it. The app removes the token when the
 * signed-in user is not its owner (sign-out, another account), whichever of the auth event and the storing of the
 * token comes first.
 */
export const GITHUB_TOKEN_OWNER_STORAGE_KEY = 'datatug:github:token-owner';

/**
 * Announced on `window` by the app when it removed the token at a Sneat sign-out or account switch
 * (`apps/datatug-app/src/github-redirect-capture.ts`, same name): the readers then drop what they read with it.
 *
 * This event keeps its sign-out meaning. A credential that is replaced, reconnected, forgotten or refused while
 * the app identity stays the same is announced through {@link GITHUB_AUTHORITY_CHANGED_EVENT} instead, so a
 * connected user is never reported as signed out.
 */
export const GITHUB_SIGNED_OUT_EVENT = 'datatug:github-signed-out';

/**
 * Announced on `window` by this module (and by the app's redirect capture, same name) whenever the GitHub
 * credential authority changes: a token is set or replaced, the token is forgotten, or GitHub refuses it. The
 * app identity (Firebase uid) does not change in these cases, so a UID-keyed cache or training attempt cannot
 * notice by itself.
 *
 * The event carries **no detail**: no token, no fingerprint, no owner and no URL. Listeners react by dropping
 * what they read or opened with the old authority and by aborting pending work; they read the current token
 * themselves if they need a new identity.
 */
export const GITHUB_AUTHORITY_CHANGED_EVENT = 'datatug:github-authority-changed';

/** Announces a credential-authority change. A plain event: the payload must never identify the credential. */
export function announceGithubAuthorityChanged(
  target: Pick<EventTarget, 'dispatchEvent'> | undefined = globalThis,
): void {
  target?.dispatchEvent(new Event(GITHUB_AUTHORITY_CHANGED_EVENT));
}

/** The cache identity of a reader that holds no token. */
export const ANONYMOUS_GITHUB_IDENTITY = 'anonymous';

/**
 * A fingerprint of a token, for in-memory cache keys only: two FNV-1a 32-bit hashes (different seeds) in hex. Never
 * the token itself, and never persisted. Not a secret-strength hash; it only tells one sign-in from another.
 */
export function githubTokenFingerprint(token: string): string {
  const hash = (seed: number) => {
    let h = seed >>> 0;
    for (let i = 0; i < token.length; i++) {
      h ^= token.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
  };
  return hash(0x811c9dc5) + hash(0x01000193);
}

/** The identity a cached GitHub answer belongs to: anonymous, or the fingerprint of the token it was asked with. */
export function githubIdentity(token: string | undefined): string {
  return token ? `user:${githubTokenFingerprint(token)}` : ANONYMOUS_GITHUB_IDENTITY;
}

/** The fingerprint of the token GitHub refused (401) in this page, if any. */
let rejected: string | undefined;

/**
 * GitHub refused this token (401: expired or revoked). It is not sent again in this page, and it is removed from the
 * tab's storage when it is the one kept there: calls go on anonymously until a new sign-in brings a new token.
 */
export function rejectGithubUserToken(token: string): void {
  rejected = githubTokenFingerprint(token);
  let removed = false;
  try {
    if (globalThis.sessionStorage?.getItem(GITHUB_TOKEN_STORAGE_KEY) === token) {
      globalThis.sessionStorage.removeItem(GITHUB_TOKEN_STORAGE_KEY);
      // The token is already gone: even if the owner removal fails below, the
      // effective credential authority has changed and must be announced.
      removed = true;
      globalThis.sessionStorage.removeItem(GITHUB_TOKEN_OWNER_STORAGE_KEY);
    }
  } catch {
    // Storage not available: the in-page rejection still applies.
  }
  // Only a refusal of the credential this tab currently uses changes the
  // authority; refusing some older token leaves the live reader identity alone.
  if (removed) announceGithubAuthorityChanged();
}

/** `token`, unless GitHub has refused it in this page. */
export function usableGithubToken(token: string | undefined): string | undefined {
  return token && githubTokenFingerprint(token) !== rejected ? token : undefined;
}

/** Forgets a refused token. For tests. */
export function resetGithubTokenRejection(): void {
  rejected = undefined;
}

/**
 * The signed-in user's GitHub token, or undefined when there is none, when GitHub refused it, or when storage is not
 * available. Read at the moment of each call, so a sign-in or a sign-out applies to the next request. A token lifts
 * the anonymous `api.github.com` limit (60 an hour per address) to the user's own 5,000 an hour; it is sent to
 * `api.github.com` only.
 */
export function readGithubUserToken(): string | undefined {
  try {
    return usableGithubToken(
      globalThis.sessionStorage?.getItem(GITHUB_TOKEN_STORAGE_KEY) || undefined,
    );
  } catch {
    return undefined;
  }
}

/**
 * Keeps `token` for `owner` and announces that the credential authority changed. Returns whether it was kept:
 * blocked storage is "not signed in to GitHub", never a failure, and never a false authority change.
 *
 * The token and its owner are one credential pair. If the token write succeeds but the owner write throws, the pair is
 * rolled back to the exact previous values; only when that rollback cannot be established is the credential-free
 * authority invalidation announced, because a half-written pair means the effective authority is not known.
 */
export function rememberGithubUserToken(
  token: string,
  owner: string | undefined,
): boolean {
  let storage: Storage;
  try {
    const kept = globalThis.sessionStorage;
    if (!kept) return false;
    storage = kept;
  } catch {
    // Storage blocked: nothing can have been written.
    return false;
  }
  let previousToken: string | null;
  let previousOwner: string | null;
  try {
    previousToken = storage.getItem(GITHUB_TOKEN_STORAGE_KEY);
    previousOwner = storage.getItem(GITHUB_TOKEN_OWNER_STORAGE_KEY);
  } catch {
    // The previous pair cannot be read, so a partial write could not be
    // reconciled. Do not write; no authority change is possible here.
    return false;
  }
  try {
    storage.setItem(GITHUB_TOKEN_STORAGE_KEY, token);
    if (owner) {
      storage.setItem(GITHUB_TOKEN_OWNER_STORAGE_KEY, owner);
    } else {
      storage.removeItem(GITHUB_TOKEN_OWNER_STORAGE_KEY);
    }
  } catch {
    // A token-first/owner-second failure must never leave a readable new token
    // without its owner and without notifying readers.
    if (
      !restoreGithubCredentialPair(
        storage,
        previousToken,
        previousOwner,
      )
    ) {
      announceGithubAuthorityChanged();
    }
    return false;
  }
  announceGithubAuthorityChanged();
  return true;
}

/**
 * Restores the exact previous token/owner pair and verifies it. Returns whether
 * the credential authority is provably the same as before the failed write.
 */
function restoreGithubCredentialPair(
  storage: Storage,
  token: string | null,
  owner: string | null,
): boolean {
  try {
    if (token === null) storage.removeItem(GITHUB_TOKEN_STORAGE_KEY);
    else storage.setItem(GITHUB_TOKEN_STORAGE_KEY, token);
    if (owner === null) storage.removeItem(GITHUB_TOKEN_OWNER_STORAGE_KEY);
    else storage.setItem(GITHUB_TOKEN_OWNER_STORAGE_KEY, owner);
    return (
      storage.getItem(GITHUB_TOKEN_STORAGE_KEY) === token &&
      storage.getItem(GITHUB_TOKEN_OWNER_STORAGE_KEY) === owner
    );
  } catch {
    return false;
  }
}

/** Removes the tab's GitHub token (sign-out). */
export function forgetGithubUserToken(): void {
  let removed = false;
  try {
    const kept = globalThis.sessionStorage;
    removed = kept ? kept.getItem(GITHUB_TOKEN_STORAGE_KEY) !== null : false;
    kept?.removeItem(GITHUB_TOKEN_STORAGE_KEY);
    kept?.removeItem(GITHUB_TOKEN_OWNER_STORAGE_KEY);
  } catch {
    // Nothing kept.
  }
  if (removed) announceGithubAuthorityChanged();
}

/** How the GitHub readers get the user's token. Injected so a test says whether there is one. */
export const GITHUB_USER_TOKEN = new InjectionToken<() => string | undefined>(
  'GITHUB_USER_TOKEN',
  { providedIn: 'root', factory: () => readGithubUserToken },
);
