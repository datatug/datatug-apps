/** Isolated real-HTTP Work/Postmortem harness; production and standard SSO defaults are unchanged. */
export * from './environment.sso-e2e';
import { datatugAppEnvironmentConfig as base } from './environment.sso-e2e';
const emulator = base.firebaseConfig.emulator;
if (!emulator)
  throw new Error(
    'The isolated Postmortem harness requires the SSO emulator configuration.',
  );
export const datatugAppEnvironmentConfig = {
  ...base,
  firebaseConfig: {
    ...base.firebaseConfig,
    emulator: {
      ...emulator,
      firestorePort: 8182,
    },
  },
};
