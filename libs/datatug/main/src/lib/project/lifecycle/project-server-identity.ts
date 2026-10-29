import { IDbServer } from '../../models/definition/apis/database';

/** Shared project graph identity, independent of route encoding/environment. */
export const projectServerId = (server: IDbServer): string =>
  [server.driver, server.host, server.port ?? '', server.path ?? ''].join('/');
