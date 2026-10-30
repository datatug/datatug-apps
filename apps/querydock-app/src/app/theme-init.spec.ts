import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { THEME_STORAGE_KEY } from '@datatug/query-ui/theme';
const script = /<script id="querydock-theme-init">([\s\S]*?)<\/script>/.exec(
  readFileSync(resolve(__dirname, '../index.html'), 'utf8'),
)?.[1];
describe('QueryDock theme before first paint', () => {
  const originalMedia = window.matchMedia;
  let originalColorScheme = '';
  beforeEach(() => {
    originalColorScheme = document.documentElement.style.colorScheme;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    window.matchMedia = originalMedia;
    document.documentElement.style.colorScheme = originalColorScheme;
    localStorage.clear();
    document.documentElement.classList.remove('ion-palette-dark');
    document.documentElement.removeAttribute('data-theme-mode');
    history.replaceState(null, '', '/');
  });
  function run(dark: boolean) {
    window.matchMedia = vi.fn(() => ({
      matches: dark,
      addEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
    new Function(script as string)();
  }
  it('uses the shared preference key and follows the OS with no choice', () => {
    expect(script).toContain(THEME_STORAGE_KEY);
    run(true);
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });
  it('paints the stored explicit choice over the OS', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'light');
    run(true);
    expect(document.documentElement.style.colorScheme).toBe('light');
  });
  it('falls back to System if storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    run(false);
    expect(document.documentElement.style.colorScheme).toBe('light');
  });
  it('does not touch preference storage or media on public embeds', () => {
    history.replaceState(null, '', '/sql/abcdefghijklmnop/1/embed');
    const read = vi.spyOn(Storage.prototype, 'getItem');
    run(true);
    expect(read).not.toHaveBeenCalled();
    expect(window.matchMedia).not.toHaveBeenCalled();
  });
});
