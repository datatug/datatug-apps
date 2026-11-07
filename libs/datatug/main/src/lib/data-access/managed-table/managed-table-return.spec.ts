import { accessReturnPath } from '../controlled/product-authorization';
import {
  connection,
  requiredFixture,
} from '../controlled/controlled-access.spec-helper';
import {
  managedTableReturn,
  managedReturnForScope,
} from './managed-table-return';
const path =
  '/store/http-127.0.0.1:8989/project/owned/env/local/db/catalog/table/A?schema=main';
describe('controlled table continuation is intent, not authority', () => {
  it('retains canonical source and uses the actual server scope for B without native catalog membership', () => {
    const next = managedReturnForScope(path, {
      connection: 'ap-server',
      requires: ['objects.exact'],
      objects: [{ namespace: 'main', name: 'B' }],
    });
    expect(next).toBe(path.replace('/table/A?', '/table/B?'));
    const tableReturn = requiredFixture(next, 'exact B continuation');
    expect(managedTableReturn(tableReturn)?.object).toEqual({
      schema: 'main',
      name: 'B',
    });
    expect(accessReturnPath(tableReturn, connection)).toBe(true);
    const outer =
      '/space/S1/store/firestore/project/P1/access?connectionId=C1&tableReturn=' +
      encodeURIComponent(tableReturn);
    expect(accessReturnPath(outer, connection)).toBe(true);
    expect(accessReturnPath(outer, { ...connection, spaceID: 'other' })).toBe(
      false,
    );
  });
  it.each([
    'https://evil.test/table',
    '//evil.test/table',
    path + '&projectApi=cloud',
    path + '&ref=other',
    path + '&schema=other',
    path.replace('schema=main', 'schema='),
    path.replace('http-127.0.0.1:8989', 'firestore'),
    path.replace('/table/A', '/records/A'),
    path + '#private',
    path.replace('schema=main', 'schema=main%0A'),
    path.replace('/table/A', '/table/A%0A'),
  ])('refuses unsupported or foreign continuation %s', (value) =>
    expect(managedTableReturn(value)).toBeUndefined(),
  );
  it('requires a single server exact-table scope and never defaults empty namespace to main', () => {
    for (const scope of [
      { connection: 'ap', requires: [] },
      {
        connection: 'ap',
        requires: ['objects.exact'],
        objects: [{ namespace: '', name: 'B' }],
      },
      {
        connection: 'ap',
        requires: ['objects.exact'],
        objects: [{ namespace: 'main\n', name: 'B' }],
      },
      {
        connection: 'ap',
        requires: ['objects.exact'],
        objects: [{ namespace: 'main', name: 'B\n' }],
      },
      {
        connection: 'ap',
        requires: ['objects.exact'],
        objects: [
          { namespace: 'main', name: 'A' },
          { namespace: 'main', name: 'B' },
        ],
      },
    ])
      expect(managedReturnForScope(path, scope)).toBeUndefined();
    expect(
      managedTableReturn(path.replace('/env/', '/sessions/owned-session/env/'))
        ?.session,
    ).toBe('owned-session');
  });
});
