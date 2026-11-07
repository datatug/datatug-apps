import { inject, type Provider } from '@angular/core';
import { SNEAT_FIREBASE_AUTH } from '@sneat/app-auth';
import { onIdTokenChanged, type Auth } from 'firebase/auth';
import {
  FEEDBACK_HOST_AUTH,
  type FeedbackHostAuth,
} from '@datatug/product-profiles';

/** Reuse the full app's Firebase owner; this module is absent from guest bootstraps. */
export function firebaseFeedbackHostAuth(auth: Auth): FeedbackHostAuth {
  let revision = 0;
  let signedIn = false;
  return {
    async getIdToken(forceRefresh) {
      const user = auth.currentUser;
      const requestedRevision = revision;
      if (!signedIn || !user || user.isAnonymous) return null;
      const token = await user.getIdToken(forceRefresh);
      return signedIn &&
        revision === requestedRevision &&
        auth.currentUser === user &&
        !user.isAnonymous
        ? token
        : null;
    },
    subscribe(notify) {
      let stopped = false;
      signedIn = false;
      revision++;
      notify('pending');
      const unavailable = () => {
        if (stopped) return;
        revision++;
        signedIn = false;
        notify('error');
      };
      const stop = onIdTokenChanged(auth, {
        next: (user) => {
          if (stopped) return;
          revision++;
          signedIn = !!user && !user.isAnonymous && auth.currentUser === user;
          notify(signedIn ? 'signed-in' : 'signed-out');
        },
        error: unavailable,
        complete: unavailable,
      });
      return () => {
        if (stopped) return;
        stopped = true;
        revision++;
        signedIn = false;
        stop();
      };
    },
  };
}

export function provideFeedbackHostAuth(): Provider {
  return {
    provide: FEEDBACK_HOST_AUTH,
    useFactory: () =>
      firebaseFeedbackHostAuth(inject<Auth>(SNEAT_FIREBASE_AUTH)),
  };
}
