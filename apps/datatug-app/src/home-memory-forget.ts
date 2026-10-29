import {
  EnvironmentProviders,
  inject,
  provideAppInitializer,
} from '@angular/core';
import { SneatAuthStateService } from '@sneat/auth-core';
import type { Observable } from 'rxjs';

/**
 * Where DataTug Home remembers how many projects the signed-in user had (`{uid, count}`), so the "My
 * projects" list can reserve its height while the user's record loads. The same key as `datatug-main`'s
 * `home-memory.ts` (`HOME_PROJECT_MEMORY_KEY`); duplicated here on purpose because this app must not
 * statically import that lazily-loaded library, and the two must agree.
 */
export const HOME_PROJECT_MEMORY_KEY = 'datatug.home.projectMemory';

/** The part of the Sneat auth state the watch reads. */
export interface IHomeMemoryAuthState {
  readonly status: string;
  readonly user?: { readonly uid?: string } | null;
}

/**
 * Forgets the remembered project count when nobody is signed in or another account signs in, wherever
 * in the app that happens (the count is the user's, and must not shape the next visitor's Home). Returns
 * the subscription.
 */
export function forgetHomeMemoryOnSignOut(
  authState: Observable<IHomeMemoryAuthState>,
  // A getter, read inside a try at each auth state: reading `localStorage` throws when the browser blocks storage.
  storage: () => Pick<Storage, 'getItem' | 'removeItem'> | undefined = () =>
    globalThis.localStorage,
) {
  return authState.subscribe((state) => {
    if (
      state.status !== 'authenticated' &&
      state.status !== 'notAuthenticated'
    ) {
      return; // still deciding: neither a sign-out nor a new account
    }
    const uid =
      state.status === 'authenticated'
        ? state.user?.uid || undefined
        : undefined;
    try {
      const kept = storage();
      const raw = kept?.getItem(HOME_PROJECT_MEMORY_KEY);
      if (!kept || !raw) return;
      let owner: unknown;
      try {
        owner = (JSON.parse(raw) as { uid?: unknown } | null)?.uid;
      } catch {
        owner = undefined; // unreadable: never reused
      }
      if (uid && owner === uid) return;
      kept.removeItem(HOME_PROJECT_MEMORY_KEY);
    } catch {
      // Storage not available: nothing kept there.
    }
  });
}

/** App initializer that forgets the remembered Home project count at sign-out and account switch. */
export function provideHomeMemoryForget(): EnvironmentProviders {
  return provideAppInitializer(() => {
    const auth = inject(SneatAuthStateService, { optional: true });
    try {
      if (auth) forgetHomeMemoryOnSignOut(auth.authState);
    } catch {
      // Never fail start-up over this watch: a stale count only shows a few skeleton rows once.
    }
  });
}
