import { convertToParamMap } from '@angular/router';
import { admitPublicSqlHandoff, MAX_PUBLIC_SQL_BYTES, parsePublicSqlHandoff, parsePublicQueryHandoff, publicSqlHandoffRouteAllowed } from './public-sql-handoff';
import { publicHandoffConnection } from './public-sql-handoff.spec-helper';

const ref = { storeId: 'github.com', projectId: 'repository@owner@project' };
const sql = "-- 日本語 + 100%\nSELECT 'a&b', 'x+y', '✓';\n";
const fragment = new URLSearchParams({ sql, connection: 'public-fixture', run: '1' }).toString();
describe('public SQL fragment admission', () => {
  it('preserves exact Unicode, comments, whitespace and punctuation without putting SQL in search parameters', () => {
    expect(parsePublicSqlHandoff(fragment)).toEqual({ sql, connectionId: 'public-fixture', autoRun: true });
    expect(parsePublicSqlHandoff(fragment.replace('run=1', 'run=0'))?.autoRun).toBe(false);
    expect(parsePublicSqlHandoff('heading')).toBeUndefined();
  });
  it.each(['sql=%ZZ&connection=a&run=1', 'sql=%FF&connection=a&run=1', 'sql=SELECT+1&connection=a',
    'sql=&connection=a&run=1', 'sql=SELECT+1&connection=../private&run=1',
    'sql=SELECT+1&connection=a&run=2', 'sql=SELECT+1&sql=SELECT+2&connection=a&run=1',
    'sql=SELECT+1&connection=a&run=1&url=https://other.example'])('rejects malformed input: %s', value => {
    expect(() => parsePublicSqlHandoff(value)).toThrow();
  });
  it('bounds SQL by UTF-8 bytes, including invalid control text', () => {
    for (const text of ['x'.repeat(MAX_PUBLIC_SQL_BYTES + 1), '界'.repeat(MAX_PUBLIC_SQL_BYTES / 2), 'SELECT\u0000 1'])
      expect(() => parsePublicSqlHandoff(new URLSearchParams({ sql: text, connection: 'a', run: '1' }).toString())).toThrow();
  });
  it('admits only a new public route and its own normalized unsaved identity', () => {
    expect(publicSqlHandoffRouteAllowed(ref, convertToParamMap({}), null)).toBe(true);
    expect(publicSqlHandoffRouteAllowed(ref, convertToParamMap({ id: 'mine', editor: 'text', env: 'dev' }), null, 'mine')).toBe(true);
    for (const params of [{ id: 'saved' }, { result: 'retained' }, { runtime: 'private' }, { demoDraft: 'other' }, { projectApi: 'cloud' }, { branch: 'main' }])
      expect(publicSqlHandoffRouteAllowed(ref, convertToParamMap(params), null, 'mine')).toBe(false);
    expect(publicSqlHandoffRouteAllowed(ref, convertToParamMap({}), 'saved')).toBe(false);
    expect(publicSqlHandoffRouteAllowed({ ...ref, projectApi: 'cloud' }, convertToParamMap({}), null)).toBe(false);
    expect(publicSqlHandoffRouteAllowed({ ...ref, storeId: 'firestore', spaceID: 'private' }, convertToParamMap({}), null)).toBe(false);
  });
  it('requires exact compiled public fixture and source-rights pins and a compatible environment', () => {
    const payload = parsePublicSqlHandoff(fragment);
    if (!payload) throw new Error('Expected parsed handoff');
    const connection = publicHandoffConnection();
    expect(admitPublicSqlHandoff(payload, ref, [connection], 'draft')).toMatchObject({ definition: { id: 'draft', connectionId: 'public-fixture', request: { text: sql } }, environment: 'dev' });
    for (const catalog of [[], [connection, connection], [{ ...connection, storage: 'remote' }],
      [{ ...connection, fixtureSha256: 'a'.repeat(64) }],
      [{ ...connection, browserFixture: { ...connection.browserFixture, url: 'https://other.example/data.sqlite' } }]])
      expect(() => admitPublicSqlHandoff(payload, ref, catalog, 'draft')).toThrow();
    expect(() => admitPublicSqlHandoff(payload, ref, [connection], 'draft', 'private')).toThrow();
    expect(() => admitPublicSqlHandoff(payload, { ...ref, projectApi: 'cloud' }, [connection], 'draft')).toThrow();
  });
});

describe('required q and queryType protocol', () => {
  const text = "-- + & 100% 日本語 # heading\nSELECT 'x+y', '%26';\n";
  const valid = { q: text, queryType: 'sql', connection: 'public-fixture', run: '1' };
  it('preserves exact query text without inference', () => {
    expect(parsePublicQueryHandoff(convertToParamMap(valid))).toEqual({ sql: text, connectionId: 'public-fixture', autoRun: true });
    expect(parsePublicQueryHandoff(convertToParamMap({ ...valid, run: '0' }))?.autoRun).toBe(false);
  });
  it.each(['queryType', 'q', 'connection', 'run'])('requires exactly one %s parameter', key => {
    const absent: Record<string, unknown> = { ...valid }; delete absent[key];
    expect(() => parsePublicQueryHandoff(convertToParamMap(absent))).toThrow();
    expect(() => parsePublicQueryHandoff(convertToParamMap({ ...valid, [key]: [valid[key as keyof typeof valid], valid[key as keyof typeof valid]] }))).toThrow();
  });
  it.each(['graphql', 'tugql', 'SQL', '', 'unknown'])('rejects supplied unsupported type %s even when text looks like SQL', queryType => {
    expect(() => parsePublicQueryHandoff(convertToParamMap({ ...valid, queryType }))).toThrow();
  });
  it('requires explicit type for SELECT, WITH and GraphQL-looking text', () => {
    for (const q of ['SELECT 1', 'WITH x AS (SELECT 1) SELECT * FROM x', '{ customers { id } }'])
      expect(() => parsePublicQueryHandoff(convertToParamMap({ q, connection: 'public-fixture', run: '1' }))).toThrow(/queryType/);
  });
  it('normalizes compatible old fragments as one intent and refuses conflicting text', () => {
    const old = new URLSearchParams({ sql: text, connection: 'public-fixture', run: '1' }).toString();
    expect(parsePublicQueryHandoff(convertToParamMap(valid), old)?.sql).toBe(text);
    expect(() => parsePublicQueryHandoff(convertToParamMap({ ...valid, q: 'SELECT 2' }), old)).toThrow(/conflicting/);
  });
});
