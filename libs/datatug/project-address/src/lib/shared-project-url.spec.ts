import { parseProjectUrl, tryProjectUrl } from './project-url';

describe('Space-qualified metadata addresses', () => {
  const ref = { storeId: 'firestore', spaceID: 'S1', projectId: 'same' };
  it.each([
    '',
    'overview',
    'archived',
    'items',
    'queries',
    'shipping',
    'sources/dataset-copy',
    'sources/' + 'x'.repeat(128),
    'meanings',
    'meanings/new-entity',
    'meanings/entity',
    'meanings/new-field',
    'meanings/field',
    'boards',
    'boards/new',
    'board/new',
    'board/shipping-1',
    'cards',
    'cards/new',
    'card/customer',
    'query/q',
    'checks',
    'checks/invoice-check',
    'walkthrough/tour',
    'walkthrough/tour/chapter-1',
    'work',
    'access',
    'access/new',
    'access/request-1',
    'access/' + 'x'.repeat(128),
    'watch',
    'watch/new',
    'watch/order-11045-shared',
    'work/new',
    'work/shipment-case',
    'detective',
    'detective/invoice-case',
    'detective/scenario/invoice-review',
    'share',
    'incidents',
    'incidents/new',
    'incidents/detective-incidents-9c561d36/INC-1',
    // A DataTug Cloud project's own pages (first-cloud-project-journey).
    'chat',
    'query',
    'browser-db/chinook-sqlite',
    'browser-db/chinook-sqlite/table/Customer',
  ])('round trips %s without losing Space ownership', (page) => {
    const url = tryProjectUrl(ref, page);
    expect(url).toBe(
      `/space/S1/store/firestore/project/same${page ? `/${page}` : ''}`,
    );
    expect(parseProjectUrl(url as string)).toMatchObject({
      ok: true,
      ...ref,
    });
  });
  it.each([
    'work/a/b',
    'access/a/b',
    'access/' + 'x'.repeat(129),
    'access/a.b',
    'watch/a/b',
    'watch/' + 'x'.repeat(129),
    'work/' + 'x'.repeat(129),
    'browser-db',
    'browser-db/bad.id',
    'browser-db/chinook-sqlite/table',
    'browser-db/chinook-sqlite/rows/Customer',
    'chat/extra',
    'env/local',
    'meanings/unknown',
    'meanings/entity/extra',
    'boards/other',
    'board/a/b',
    'cards/other',
    'card/a/b',
    'card',
    'sources',
    'sources/a/b',
    'sources/a.b',
    'sources/' + 'x'.repeat(129),
    'sources/%2F',
    'public-data',
    'share/more',
  ])('refuses unsupported %s', (page) => {
    expect(tryProjectUrl(ref, page)).toMatchObject({ ok: false });
    expect(
      parseProjectUrl(`/space/S1/store/firestore/project/same/${page}`),
    ).toMatchObject({ ok: false });
  });
  it('writes a table name with a space as one encoded segment and reads it back', () => {
    const url = tryProjectUrl(ref, [
      'browser-db',
      'northwind-sqlite',
      'table',
      'Order Details',
    ]);
    expect(url).toBe(
      '/space/S1/store/firestore/project/same/browser-db/northwind-sqlite/table/Order%20Details',
    );
    expect(parseProjectUrl(url as string)).toMatchObject({ ok: true, ...ref });
    expect(
      tryProjectUrl(ref, ['browser-db', 'northwind-sqlite', 'table', 'a/b']),
    ).toMatchObject({ ok: false });
    // The same table-name rule as the Space route's matcher.
    expect(tryProjectUrl(ref, ['browser-db', 'c', 'table', 'price$'])).toBe(
      '/space/S1/store/firestore/project/same/browser-db/c/table/price%24',
    );
    for (const bad of ['-lead', ' lead', '$x', 'a.b', 'x'.repeat(129)])
      expect(
        tryProjectUrl(ref, ['browser-db', 'c', 'table', bad]),
      ).toMatchObject({ ok: false });
    expect(
      parseProjectUrl(
        '/space/S1/store/firestore/project/same/browser-db/c/table/Order+Details',
      ),
    ).toMatchObject({ ok: false });
  });
  it('keeps a folder-qualified query id as one encoded page segment', () => {
    const url = tryProjectUrl(ref, ['query', 'folder/q']);
    expect(url).toBe('/space/S1/store/firestore/project/same/query/folder%2Fq');
    expect(parseProjectUrl(url as string)).toMatchObject({ ok: true, ...ref });
  });
  it('round trips a browser-decoded nested query without losing Space ownership', () => {
    const url = '/space/S1/store/firestore/project/same/query/folder/q';
    expect(tryProjectUrl(ref, 'query/folder/q')).toBe(url);
    expect(parseProjectUrl(url)).toMatchObject({
      ok: true,
      ...ref,
      rest: '/query/folder/q',
    });
    for (const page of [
      'query/folder/../q',
      'query/folder//q',
      'query/folder/q;owner=other',
    ]) {
      expect(tryProjectUrl(ref, page)).toMatchObject({ ok: false });
      expect(
        parseProjectUrl(`/space/S1/store/firestore/project/same/${page}`),
      ).toMatchObject({ ok: false });
    }
  });
  it.each(['', '..', 'a/b', '%2F', ' a', 'a?x', 'a#x', 'a\\b'])(
    'refuses malformed Space %s',
    (spaceID) => {
      expect(tryProjectUrl({ ...ref, spaceID })).toMatchObject({ ok: false });
    },
  );
  it.each([
    '/space/S1/store/github.com/project/same',
    '/space/S1/store/firestore/project/%2F',
    '/space/%2F/store/firestore/project/same',
    '/space/S1/store/firestore/project/same/overview/more',
    '/space//store/firestore/project/same',
  ])('refuses malformed cold address %s', (url) => {
    expect(parseProjectUrl(url)).toMatchObject({ ok: false });
  });
  it('keeps private, Git and agent addresses unchanged', () => {
    expect(tryProjectUrl({ storeId: 'firestore', projectId: 'same' })).toBe(
      '/store/firestore/project/same',
    );
    expect(
      tryProjectUrl({ storeId: 'localhost:8989', projectId: 'same' }),
    ).toBe('/store/localhost:8989/project/same');
    expect(
      tryProjectUrl({ storeId: 'github.com', projectId: 'repo@owner@' }),
    ).toBe('/project/github.com/owner/repo');
  });
});
