/** Disposable access-onboarding fixture. Never selected by a production build. */
export * from './environment.sso-e2e';
import { SneatApiBaseUrl } from '@sneat/api';
import { DatatugApiBaseUrl } from '@sneat/datatug-semantic';
import { datatugAppEnvironmentConfig as base } from './environment.sso-e2e';

export const datatugAppEnvironmentConfig = {
  ...base,
  hostedCloudLogsEnabled: false,
  firebaseConfig: {
    ...base.firebaseConfig,
    projectId: 'demo-datatug-access',
    measurementId: undefined,
    emulator: {
      authHost: '127.0.0.1',
      authPort: 19199,
      firestoreHost: '127.0.0.1',
      firestorePort: 19180,
    },
  },
};

export const datatugEnvironmentProviders = [
  { provide: DatatugApiBaseUrl, useValue: 'http://127.0.0.1:19001/v0/' },
  { provide: SneatApiBaseUrl, useValue: 'http://127.0.0.1:19001/v0/' },
];
