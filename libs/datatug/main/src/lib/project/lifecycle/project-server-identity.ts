import { IDbServer } from '../../models/definition/apis/database';

/** Legacy UI lookup key only. A provider-owned lifecycle identity is not defined. */
export const projectServerKey = (server: IDbServer): string =>
  [
    server.driver,
    server.host,
    server.port === 0 ? '' : (server.port ?? ''),
    server.path ?? '',
  ].join('/');

/** Exact endpoint comparison, never an owning identity or a public route key. */
export const projectServerEndpointKey = (server: IDbServer): string =>
  JSON.stringify([
    server.driver,
    server.host ?? '',
    server.port === 0 ? '' : (server.port ?? ''),
    server.path ?? '',
  ]);

export const PROJECT_SERVER_LIFECYCLE_UNAVAILABLE =
  'This provider has no verified project-wide server identity and usage inventory. Archive, Restore and Delete are unavailable.';
