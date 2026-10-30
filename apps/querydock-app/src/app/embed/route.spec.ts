import { describe, it, expect } from 'vitest';
import { embedRoute, isEmbedPath, isHashEmbedPath } from './route';
describe('embed route boundary', () => {
  it('accepts exact safe pinned routes and rejects ambiguous or unsafe revisions', () => {
    expect(embedRoute('/sql/abcdefghijklmnop/3/embed')).toEqual({
      id: 'abcdefghijklmnop',
      revision: 3,
    });
    for (const path of [
      '/sql/short/3/embed',
      '/sql/abcdefghijklmnop/0/embed',
      '/sql/abcdefghijklmnop/9007199254740992/embed',
      '/sql/abcdefghijklmnop/embed',
      '/sql/abcdefghijklmnop/3/embed/extra',
      '/sql/embed',
    ])
      expect(embedRoute(path)).toBeNull();
    expect(isEmbedPath('/sql/short/3/embed')).toBe(true);
  });
  it('selects the account-free viewer only for the exact /sql/embed path', () => {
    expect(isHashEmbedPath('/sql/embed')).toBe(true);
    expect(isHashEmbedPath('/sql/embed/')).toBe(true);
    for (const path of [
      '/sql/embed/x',
      '/sql/embeds',
      '/sql/abcdefghijklmnop/3/embed',
      '/en/sql/embed',
      '/sql/',
    ])
      expect(isHashEmbedPath(path)).toBe(false);
  });
});
