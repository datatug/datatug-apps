/** Loaded only inside the explicitly opened login modal. No Firestore/analytics or Sneat account services. */
import { initializeApp } from 'firebase/app';
import {
  initializeAuth,
  browserLocalPersistence,
  browserPopupRedirectResolver,
  onAuthStateChanged,
  type User,
  signOut,
} from 'firebase/auth';
import type { PublicationSession } from './contracts';
const app = initializeApp(
  {
    projectId: 'sneat-eur3-1',
    appId: '1:588648831063:web:303af7e0c5f8a7b10d6b12',
    apiKey: 'AIzaSyCeQu1WC182yD0VHrRm4nHUxVf27fY-MLQ',
    authDomain: 'auth.sneat.co',
  },
  'querydock-publishing',
);
export const queryDockAuth = initializeAuth(app, {
  persistence: browserLocalPersistence,
  popupRedirectResolver: browserPopupRedirectResolver,
});
let epoch = 0;
// One listener for this lazily loaded named Firebase Auth instance; no user-record orchestration.
onAuthStateChanged(queryDockAuth, () => {
  epoch++;
});
export function publicationSession(user: User): PublicationSession {
  if (user.isAnonymous) throw new Error('A non-anonymous account is required.');
  const uid = user.uid;
  const current = () =>
    queryDockAuth.currentUser === user && !user.isAnonymous && user.uid === uid;
  return {
    uid,
    currentUid: () =>
      queryDockAuth.currentUser && !queryDockAuth.currentUser.isAnonymous
        ? queryDockAuth.currentUser.uid
        : null,
    epoch: () => epoch,
    token: async () => {
      if (!current()) throw new Error('Account changed or anonymous.');
      const before = epoch,
        token = await user.getIdToken();
      if (!current() || epoch !== before)
        throw new Error('Account changed or anonymous.');
      return token;
    },
  };
}

export const signOutPublication = (): Promise<void> => signOut(queryDockAuth);
