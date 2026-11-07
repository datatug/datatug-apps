import { InjectionToken } from '@angular/core';
import type { Auth, connectAuthEmulator } from 'firebase/auth';
import { isSharedProjectIdentifier } from '../../core/project-context';

export const PRODUCT_ISSUER = 'https://auth.sneat.co/product-delegation/v1';
export const PRODUCT_CLIENT = 'datatug-web';
export const PRODUCT_REDIRECT = 'https://datatug.app/auth/callback';
export const PRODUCT_FAMILY = 'product-delegation.v1';
export const PRODUCT_SCOPES = [
  'openid',
  'profile',
  'datatug:projects:read',
] as const;
export interface ControlledConnection {
  readonly spaceID: string;
  readonly projectId: string;
  readonly connectionId: string;
}
/** Private composition input. Selecting a transport never grants eligibility. */
export interface ControlledAccessConfig {
  readonly version: 1;
  readonly issuer: typeof PRODUCT_ISSUER;
  readonly firebaseProject: string;
  readonly clientId: typeof PRODUCT_CLIENT;
  readonly redirectUri: typeof PRODUCT_REDIRECT;
  readonly accessApiOrigin: string;
  readonly scopes: readonly string[];
  readonly connections: readonly ControlledConnection[];
}
// Deliberately has no default provider and is never read from URL or browser storage.
export const CONTROLLED_ACCESS_CONFIG = new InjectionToken<unknown>(
  'Private controlled access configuration',
);
/** Compile-time private composition only; never part of serialized access configuration. */
export type ControlledNativeAuthInitializer = (
  auth: Auth,
  connect: typeof connectAuthEmulator,
) => undefined;
export const CONTROLLED_NATIVE_AUTH_INITIALIZER =
  new InjectionToken<ControlledNativeAuthInitializer>(
    'Private named Auth initializer',
  );

export function exactKeys(
  value: unknown,
  keys: readonly string[],
): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}
export function sameScopes(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length === PRODUCT_SCOPES.length &&
    new Set(value).size === value.length &&
    PRODUCT_SCOPES.every((scope) => value.includes(scope))
  );
}
export function controlledConfig(
  value: unknown,
): ControlledAccessConfig | undefined {
  if (
    !exactKeys(value, [
      'version',
      'issuer',
      'firebaseProject',
      'clientId',
      'redirectUri',
      'accessApiOrigin',
      'scopes',
      'connections',
    ]) ||
    value['version'] !== 1 ||
    value['issuer'] !== PRODUCT_ISSUER ||
    value['clientId'] !== PRODUCT_CLIENT ||
    value['redirectUri'] !== PRODUCT_REDIRECT ||
    typeof value['firebaseProject'] !== 'string' ||
    !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(value['firebaseProject']) ||
    !sameScopes(value['scopes']) ||
    typeof value['accessApiOrigin'] !== 'string' ||
    !Array.isArray(value['connections']) ||
    !value['connections'].length ||
    value['connections'].length > 32
  )
    return undefined;
  try {
    const origin = new URL(value['accessApiOrigin']);
    if (
      origin.protocol !== 'https:' ||
      origin.origin !== value['accessApiOrigin'] ||
      origin.username ||
      origin.password
    )
      return undefined;
  } catch {
    return undefined;
  }
  const connections = value['connections'];
  if (
    connections.some(
      (item) =>
        !exactKeys(item, ['spaceID', 'projectId', 'connectionId']) ||
        ![item['spaceID'], item['projectId'], item['connectionId']].every(
          (v) => typeof v === 'string' && isSharedProjectIdentifier(v),
        ),
    )
  )
    return undefined;
  if (
    new Set(
      connections.map((item) =>
        JSON.stringify([item.spaceID, item.projectId, item.connectionId]),
      ),
    ).size !== connections.length
  )
    return undefined;
  // Copy/freeze the composition input; mutation of an owner object cannot change a live session.
  return Object.freeze({
    ...value,
    scopes: Object.freeze([...PRODUCT_SCOPES]),
    connections: Object.freeze(
      connections.map((item) =>
        Object.freeze({
          spaceID: item.spaceID,
          projectId: item.projectId,
          connectionId: item.connectionId,
        }),
      ),
    ),
  }) as ControlledAccessConfig;
}
export function connectionKey(value: ControlledConnection): string {
  return JSON.stringify([value.spaceID, value.projectId, value.connectionId]);
}
export function containsConnection(
  config: ControlledAccessConfig,
  value: ControlledConnection,
): boolean {
  return config.connections.some(
    (item) => connectionKey(item) === connectionKey(value),
  );
}
