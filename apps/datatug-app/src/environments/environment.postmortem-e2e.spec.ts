import { datatugAppEnvironmentConfig as isolated } from './environment.postmortem-e2e';
import { datatugAppEnvironmentConfig as standard } from './environment.sso-e2e';
describe('isolated Postmortem browser harness', () => {
  it('changes only Firestore port and preserves the standard SSO emulator configuration', () => {
    expect(standard.firebaseConfig.emulator?.firestorePort).toBe(8180);
    expect(isolated.firebaseConfig.emulator.firestorePort).toBe(8182);
    expect(isolated.firebaseConfig.emulator.authPort).toBe(9099);
    expect({
      ...isolated,
      firebaseConfig: {
        ...isolated.firebaseConfig,
        emulator: { ...isolated.firebaseConfig.emulator, firestorePort: 8180 },
      },
    }).toEqual(standard);
  });
});
