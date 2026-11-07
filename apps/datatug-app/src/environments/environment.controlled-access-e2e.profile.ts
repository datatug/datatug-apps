import type { ControlledAccessConfig } from '@sneat/datatug-main/app-runtime';

/**
 * TEST-ONLY deterministic owned fixture TARGET, not enrollment or permission.
 * IDs come from the successful HTTP fixture construction's safe target manifest.
 * Before UI acceptance the runner must reconstruct and assert the same three IDs,
 * then acquire fresh CLI source witness and hosted protection/lease proof.
 * Fingerprints, file/catalog hashes, TLS material and private paths NEVER enter
 * this build profile. Discovery/URL/window/storage cannot select configuration.
 */
export const controlledBrowserFixtureProfile: ControlledAccessConfig = {
  version: 1,
  issuer: 'https://auth.sneat.co/product-delegation/v1',
  firebaseProject: 'demo-datatug-access',
  clientId: 'datatug-web',
  redirectUri: 'https://datatug.app/auth/callback',
  accessApiOrigin: 'https://access.datatug.test',
  scopes: ['openid', 'profile', 'datatug:projects:read'],
  connections: [
    {
      spaceID: 'sp65e47f4e2fbdfd758dd1',
      projectId: 'cpbc269ddf406d7e57685010a91223fb84',
      connectionId: 'product-browser',
    },
  ],
};
