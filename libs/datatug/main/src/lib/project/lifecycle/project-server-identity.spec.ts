import {
  getDbServerFromId,
  getDbServerId,
} from '../../models/definition/apis/database';
import { projectServerKey } from './project-server-identity';

describe('projectServerKey zero-port comparison contract', () => {
  it('round trips zero and omitted ports through the unchanged route identity without equating nonzero ports or paths', () => {
    const zero = { driver: 'postgres', host: 'db', port: 0 };
    const route = getDbServerFromId(zero.driver, getDbServerId(zero));
    expect(getDbServerId(zero)).toBe('db');
    expect(route).toEqual({ driver: 'postgres', host: 'db' });
    expect(projectServerKey(zero)).toBe(projectServerKey(route));
    expect(projectServerKey(zero)).toBe('postgres/db//');
    expect(projectServerKey({ ...zero, port: 5432 })).not.toBe(
      projectServerKey(zero),
    );
    expect(projectServerKey({ ...zero, path: '/other' })).not.toBe(
      projectServerKey(zero),
    );
  });
});
