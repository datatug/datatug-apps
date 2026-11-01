import { SneatApiBaseUrl } from '@sneat/api';
import { DatatugApiBaseUrl } from '@sneat/datatug-semantic';
import {
  datatugAppEnvironmentConfig,
  datatugEnvironmentProviders,
} from './environment.access-e2e';
import { datatugAppEnvironmentConfig as production } from './environment.prod';

describe('access onboarding fixture environment', () => {
  it('keeps credentials and all API calls in the isolated loopback test realm', () => {
    expect(datatugAppEnvironmentConfig.production).toBe(false);
    expect(datatugAppEnvironmentConfig.firebaseConfig.projectId).toBe(
      'demo-datatug-access',
    );
    expect(datatugAppEnvironmentConfig.firebaseConfig.emulator.authPort).toBe(
      19199,
    );
    expect(
      datatugAppEnvironmentConfig.firebaseConfig.emulator.firestorePort,
    ).toBe(19180);
    expect(datatugEnvironmentProviders).toEqual([
      { provide: DatatugApiBaseUrl, useValue: 'http://127.0.0.1:19001/v0/' },
      { provide: SneatApiBaseUrl, useValue: 'http://127.0.0.1:19001/v0/' },
    ]);
    expect(production.firebaseConfig.projectId).not.toBe('demo-datatug-access');
    expect(production.firebaseConfig.emulator).toBeUndefined();
  });
});
