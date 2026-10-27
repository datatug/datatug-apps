import { describe, it, expect } from 'vitest';
import { embedRoute, iframeMarkup, isEmbedPath } from './route';
describe('pinned compact embed boundary', () => {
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
    ])
      expect(embedRoute(path)).toBeNull();
    expect(isEmbedPath('/sql/short/3/embed')).toBe(true);
  });
  it('escapes every title delimiter and never admits a caller-selected iframe origin', () => {
    const html = iframeMarkup(
      'https://querydock.run/sql/abcdefghijklmnop/3',
      '"<&\' >',
    );
    const root = document.createElement('div');
    root.innerHTML = html;
    expect(root.children).toHaveLength(1);
    expect(root.firstElementChild?.tagName).toBe('IFRAME');
    expect(root.firstElementChild?.getAttribute('title')).toBe(
      'QueryDock: "<&\' >',
    );
    expect(root.firstElementChild?.getAttribute('src')).toBe(
      'https://querydock.run/sql/abcdefghijklmnop/3/embed',
    );
    expect(() =>
      iframeMarkup('https://evil.test/sql/abcdefghijklmnop/3', 'title'),
    ).toThrow();
  });
});
