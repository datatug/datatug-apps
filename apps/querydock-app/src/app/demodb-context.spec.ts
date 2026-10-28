import { describe, expect, it } from 'vitest';
import catalogs from './demodb-catalogs.json';
import { demoDbContext } from './demodb-context';
describe('curated DemoDB return context', () => {
 const [hash,source] = Object.entries(catalogs)[0];
 const route = `https://querydock.run/sql/example/${hash}/example-1/${'a'.repeat(64)}/`;
 it('returns only to the catalog dataset and reports a missing/mismatched source checksum', () => {
  const url = new URL(route); url.searchParams.set('returnTo',`https://${source.id}.demodb.dev/queries/`);
  expect(demoDbContext(url.href)?.message).toContain('differs');
  url.searchParams.set('sourceSha256',source.fixtureSha256); expect(demoDbContext(url.href)?.message).toContain('same pinned');
  url.searchParams.set('returnTo','https://evil.test/queries/'); expect(demoDbContext(url.href)).toBeUndefined();
  url.searchParams.set('returnTo',`https://${source.id}.demodb.dev/downloads/`); expect(demoDbContext(url.href)).toBeUndefined();
 });
});
