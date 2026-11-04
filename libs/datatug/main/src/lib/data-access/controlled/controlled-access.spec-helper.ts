import {
  PRODUCT_CLIENT,
  PRODUCT_ISSUER,
  PRODUCT_REDIRECT,
  PRODUCT_SCOPES,
} from './controlled-access-config';
export const connection = {
  spaceID: 'S1',
  projectId: 'P1',
  connectionId: 'C1',
};
export const profile = {
  version: 1,
  issuer: PRODUCT_ISSUER,
  firebaseProject: 'disposable-test',
  clientId: PRODUCT_CLIENT,
  redirectUri: PRODUCT_REDIRECT,
  accessApiOrigin: 'https://access.example.test',
  scopes: [...PRODUCT_SCOPES],
  connections: [connection],
};

export function requiredFixture<T>(
  value: T | null | undefined,
  label: string,
): T {
  if (value === null || value === undefined)
    throw new Error(`Missing required synthetic fixture: ${label}`);
  return value;
}
