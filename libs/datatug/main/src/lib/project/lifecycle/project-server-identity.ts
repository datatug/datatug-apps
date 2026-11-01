import { IDbServer } from '../../models/definition/apis/database';

/** Legacy UI lookup key only. A provider-owned lifecycle identity is not defined. */
export const projectServerKey = (server: IDbServer): string =>
  [
    server.driver,
    server.host,
    server.port === 0 ? '' : (server.port ?? ''),
    server.path ?? '',
  ].join('/');

export const PROJECT_SERVER_LIFECYCLE_UNAVAILABLE =
  'This provider has no verified project-wide server identity and usage inventory. Archive, Restore and Delete are unavailable.';
