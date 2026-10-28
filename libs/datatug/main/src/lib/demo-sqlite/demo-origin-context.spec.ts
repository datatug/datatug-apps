import { describe, expect, it } from 'vitest';
import { demoOriginContext, parseNativeRecordKey } from './demo-origin-context';
describe('DemoDB origin and record context', () => {
 it('admits a source table and preserves its row state while explaining fixture mismatch', () => {
  const back = 'https://chinook.demodb.dev/tables/Album/?rows=%7B%22q%22%3A%22AC%22%7D#data';
  const params = new URLSearchParams({returnTo:back,sourceSha256:'a'.repeat(64),sourceRevision:'b'.repeat(40),sourceFilter:'{"q":"AC"}',recordKey:'{"AlbumId":200}'});
  const result = demoOriginContext(params,'chinook','Album','c'.repeat(64));
  expect(result.backHref).toBe(back); expect(result.record).toEqual({AlbumId:200}); expect(result.mismatch).toBe(true); expect(result.message).toContain('first page');
 });
 it('rejects unsafe origins, unsupported paths and lossy record keys', () => {
  for (const returnTo of ['https://evil.test/tables/Album/','https://chinook.demodb.dev@evil.test/tables/Album/','https://chinook.demodb.dev/downloads/','javascript:alert(1)']) expect(demoOriginContext(new URLSearchParams({returnTo}),'chinook','Album','').backHref).toBeUndefined();
  for (const value of ['[]','{}','{"id":null}','{"id":9007199254740992}','{"id":{}}']) expect(parseNativeRecordKey(value)).toBeUndefined();
  expect(parseNativeRecordKey('{"OrderID":42,"ProductID":"001"}')).toEqual({OrderID:42,ProductID:'001'});
 });
});
