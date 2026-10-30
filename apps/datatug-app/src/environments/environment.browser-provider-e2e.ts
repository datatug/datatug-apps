// Isolated browser-provider acceptance: local-only Firebase identities and
// Firestore data on this lane's own ports (never the shared local-stack ports).
export * from './environment.sso-e2e';
import { datatugAppEnvironmentConfig as base } from './environment.sso-e2e';

export const datatugAppEnvironmentConfig = {
  ...base,
  firebaseConfig: {
    ...base.firebaseConfig,
    emulator: {
      authHost: '127.0.0.1',
      authPort: 19099,
      firestoreHost: '127.0.0.1',
      firestorePort: 19180,
    },
  },
};
