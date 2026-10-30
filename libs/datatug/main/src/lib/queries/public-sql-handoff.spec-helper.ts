import sourceAuthorities from './browser-sqlite-source-authorities.json';
import type { QueryConnectionDescriptor } from './query-dispatch';

export function publicHandoffConnection(): QueryConnectionDescriptor {
  const pin = sourceAuthorities.publications[0];
  return { id: 'public-fixture', storage: 'sqlite', environments: ['dev'], fixtureSha256: pin.fixtureSha256,
    browserFixture: { url: pin.url.replace('-source-rights.json', '.sqlite'), bytes: pin.fixtureBytes,
      sourceRights: { url: pin.url, sha256: pin.sha256, bytes: pin.bytes } } };
}
