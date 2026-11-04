import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
const html = readFileSync(
  join(process.cwd(), 'apps/datatug-app/src/index.html'),
  'utf8',
);
const source = html.match(
  /<script id="datatug-product-callback-scrub">([\s\S]*?)<\/script>/,
)?.[1];
function page(search: string, pathname = '/auth/callback', hash = '') {
  const window: {
    __datatugTakeProductAuthorization?: () => unknown;
    __datatugTakeGitHubAuthorization?: () => unknown;
  } = {};
  const replaceState = vi.fn(),
    storage = { setItem: vi.fn(), getItem: vi.fn() };
  if (!source) throw new Error('Missing product scrub');
  runInNewContext(source, {
    window,
    location: { search, pathname, hash, origin: 'https://datatug.app' },
    history: { replaceState },
    URLSearchParams,
    sessionStorage: storage,
    localStorage: storage,
  });
  return { window, replaceState, storage };
}
describe('product OAuth before analytics', () => {
  it('removes credentials and hands them once only to the private product callback', () => {
    expect(html.indexOf('datatug-product-callback-scrub')).toBeLessThan(
      html.indexOf('www.googletagmanager.com'),
    );
    const p = page('?code=synthetic&state=synthetic-state');
    expect(p.replaceState).toHaveBeenCalledWith(null, '', '/auth/callback');
    const take = p.window.__datatugTakeProductAuthorization;
    if (!take) throw new Error('Missing product authorization handoff.');
    expect(take()).toEqual({ code: 'synthetic', state: 'synthetic-state' });
    expect(take()).toBeUndefined();
    expect(p.window.__datatugTakeGitHubAuthorization).toBeUndefined();
    expect(p.storage.setItem).not.toHaveBeenCalled();
    expect(p.storage.getItem).not.toHaveBeenCalled();
  });
  it.each([
    '?code=a&code=b&state=c',
    '?code=a&state=b&state=c',
    '?code=a',
    '?code=a&state=b&issuer=evil',
    '?code=a&state=b&error=denied',
  ])('scrubs and refuses malformed callback %s', (search) => {
    const p = page(search);
    expect(p.replaceState).toHaveBeenCalledOnce();
    expect(p.window.__datatugTakeProductAuthorization?.()).toBeUndefined();
  });
  it('keeps denial single-use without dispatching a code', () => {
    expect(
      page(
        '?error=denied&state=c',
      ).window.__datatugTakeProductAuthorization?.(),
    ).toEqual({ error: 'denied', state: 'c' });
  });
  it('scrubs fragments and refused secondary path spellings without authorizing them', () => {
    for (const [pathname, hash] of [
      ['/auth/callback', '#code=secret'],
      ['/auth/callback/extra', ''],
    ]) {
      const p = page('?code=a&state=b', pathname, hash);
      expect(p.replaceState).toHaveBeenCalledOnce();
      expect(p.window.__datatugTakeProductAuthorization?.()).toBeUndefined();
    }
  });
  it('does not capture ordinary SSO, GitHub or guest navigation', () => {
    for (const path of ['/sso/callback', '/github/callback', '/fiddle', '/']) {
      const p = page('?code=a&state=b', path);
      expect(p.replaceState).not.toHaveBeenCalled();
      expect(p.window.__datatugTakeProductAuthorization).toBeUndefined();
    }
  });
});
