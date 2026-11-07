import { managedTableReturn } from '../managed-table/managed-table-return';
import { parseProjectUrl } from '@datatug/project-address';
import {
  ControlledAccessConfig,
  ControlledConnection,
  connectionKey,
  containsConnection,
  exactKeys,
  PRODUCT_CLIENT,
  PRODUCT_FAMILY,
  PRODUCT_ISSUER,
  PRODUCT_REDIRECT,
  PRODUCT_SCOPES,
} from './controlled-access-config';

export const PRODUCT_STATE_KEY = 'datatug.controlled-product.authorization.v1';
const STATE_LIFETIME = 5 * 60_000;
export interface AuthorizationRecord {
  readonly mode: 'datatug-controlled-product-v1';
  readonly state: string;
  readonly verifier: string;
  readonly issuedAt: number;
  readonly config: string;
  readonly connection: ControlledConnection;
  readonly returnPath: string;
  readonly previousSubject?: string;
}
export interface ProductCallback {
  readonly code?: string;
  readonly state: string;
  readonly error?: string;
}
export interface ProductIdentity {
  readonly realm: string;
  readonly subject: string;
}
export function configKey(config: ControlledAccessConfig): string {
  return JSON.stringify([
    config.version,
    config.issuer,
    config.firebaseProject,
    config.clientId,
    config.redirectUri,
    config.accessApiOrigin,
    [...config.scopes].sort(),
    config.connections.map(connectionKey).sort(),
  ]);
}
export function base64url(bytes: Uint8Array): string {
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}
export async function pkceChallenge(
  verifier: string,
  crypto: Crypto,
): Promise<string> {
  return base64url(
    new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)),
    ),
  );
}
export function randomVerifier(crypto: Crypto): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}
/** Closed access-route continuation, never an arbitrary next URL or an action body. */
export function accessReturnPath(
  path: string,
  connection: ControlledConnection,
): boolean {
  if (
    path.length > 2048 ||
    path.includes('#') ||
    path.startsWith('//') ||
    /[\\\p{Cc}]/u.test(path)
  )
    return false;
  if (managedTableReturn(path)) return true;
  const parsed = parseProjectUrl(path);
  if (
    !parsed.ok ||
    parsed.storeId !== 'firestore' ||
    parsed.spaceID !== connection.spaceID ||
    parsed.projectId !== connection.projectId ||
    !/^\/access(?:\/(?:new|[A-Za-z0-9_-]{1,128}))?$/.test(parsed.rest)
  )
    return false;
  const search = new URL(path, PRODUCT_REDIRECT).searchParams;
  const prior = search.getAll('priorGrant');
  const tableReturns = search.getAll('tableReturn');
  return (
    [...search.keys()].every(
      (key) =>
        key === 'connectionId' || key === 'priorGrant' || key === 'tableReturn',
    ) &&
    search.getAll('connectionId').length === 1 &&
    search.get('connectionId') === connection.connectionId &&
    (tableReturns.length === 0 ||
      (tableReturns.length === 1 && !!managedTableReturn(tableReturns[0]))) &&
    (prior.length === 0 ||
      (prior.length === 1 &&
        parsed.rest === '/access/new' &&
        /^[A-Za-z0-9_-]{1,128}$/.test(prior[0])))
  );
}
export async function beginProductAuthorization(
  config: ControlledAccessConfig,
  connection: ControlledConnection,
  returnPath: string,
  storage: Storage,
  crypto: Crypto,
  now: number,
  previousSubject?: string,
): Promise<string> {
  if (
    !containsConnection(config, connection) ||
    !accessReturnPath(returnPath, connection)
  )
    throw new Error('This controlled connection is unavailable.');
  storage.removeItem(PRODUCT_STATE_KEY);
  const verifier = randomVerifier(crypto),
    state = randomVerifier(crypto);
  const challenge = await pkceChallenge(verifier, crypto);
  const record: AuthorizationRecord = {
    mode: 'datatug-controlled-product-v1',
    state,
    verifier,
    issuedAt: now,
    config: configKey(config),
    connection: { ...connection },
    returnPath,
    ...(previousSubject ? { previousSubject } : {}),
  };
  storage.setItem(PRODUCT_STATE_KEY, JSON.stringify(record));
  const url = new URL(PRODUCT_ISSUER + '/oauth/authorize');
  url.search = new URLSearchParams({
    response_type: 'code',
    client_id: PRODUCT_CLIENT,
    redirect_uri: PRODUCT_REDIRECT,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    scope: PRODUCT_SCOPES.join(' '),
  }).toString();
  return url.href;
}
/** Removal happens before parsing, validation or any exchange; even malformed state is single-use. */
export function consumeProductAuthorization(
  config: ControlledAccessConfig,
  callback: ProductCallback,
  storage: Storage,
  now: number,
): AuthorizationRecord {
  const raw = storage.getItem(PRODUCT_STATE_KEY);
  storage.removeItem(PRODUCT_STATE_KEY);
  if (!raw || raw.length > 8192)
    throw new Error('Restart product sign-in from the access page.');
  let value: AuthorizationRecord;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error('Restart product sign-in from the access page.');
  }
  const keys = [
    'mode',
    'state',
    'verifier',
    'issuedAt',
    'config',
    'connection',
    'returnPath',
  ];
  if (value && Object.hasOwn(value, 'previousSubject'))
    keys.push('previousSubject');
  if (
    !exactKeys(value, keys) ||
    value.mode !== 'datatug-controlled-product-v1' ||
    typeof value.state !== 'string' ||
    !/^[A-Za-z0-9_-]{43}$/.test(value.state) ||
    value.state !== callback.state ||
    typeof value.verifier !== 'string' ||
    !/^[A-Za-z0-9_-]{43}$/.test(value.verifier) ||
    !Number.isSafeInteger(value.issuedAt) ||
    value.issuedAt > now ||
    now - value.issuedAt >= STATE_LIFETIME ||
    value.config !== configKey(config) ||
    !exactKeys(value.connection, ['spaceID', 'projectId', 'connectionId']) ||
    !containsConnection(config, value.connection) ||
    typeof value.returnPath !== 'string' ||
    !accessReturnPath(value.returnPath, value.connection) ||
    (value.previousSubject !== undefined &&
      (typeof value.previousSubject !== 'string' ||
        !value.previousSubject ||
        value.previousSubject.length > 256))
  )
    throw new Error('Restart product sign-in from the access page.');
  if (
    (!exactKeys(callback, ['code', 'state']) &&
      !exactKeys(callback, ['error', 'state'])) ||
    callback.error ||
    typeof callback.code !== 'string' ||
    !callback.code ||
    callback.code.length > 2048 ||
    /\s/.test(callback.code)
  )
    throw new Error(
      'Product authorization was not completed. Return to the access page to restart.',
    );
  return value;
}
export function productIdentityMatches(
  value: unknown,
  identity: ProductIdentity,
): boolean {
  if (!value || typeof value !== 'object') return false;
  const subject = value as { realm?: unknown; kind?: unknown; id?: unknown };
  return (
    subject.realm === identity.realm &&
    subject.kind === 'user' &&
    subject.id === identity.subject
  );
}
export { PRODUCT_FAMILY };
