import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Layout-shift guard for the DataTug Home page: every <img> in the Home templates declares its
// intrinsic size up front (width + height, so the browser reserves the box before the file
// arrives) and carries the loading placeholder directive.
// Vitest runs from the workspace root (nx run-commands cwd '.').
const homeDir = join(process.cwd(), 'libs/datatug/main/src/lib/pages/home');

function templates(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return templates(path);
    return name.endsWith('.html') ? [path] : [];
  });
}

describe('Home page images reserve their box', () => {
  const imgs = templates(homeDir).flatMap((file) =>
    [...readFileSync(file, 'utf8').matchAll(/<img\b[^>]*>/gs)].map((m) => ({
      file: file.slice(homeDir.length + 1),
      tag: m[0],
    })),
  );

  it('finds the Home images', () => {
    expect(imgs.length).toBeGreaterThanOrEqual(8);
  });

  it.each(imgs.map((i) => [i.file, i.tag.replace(/\s+/g, ' ')]))(
    '%s: %s',
    (_file, tag) => {
      // the video poster binds its size from inputs ([attr.width]); its own spec checks the values
      expect(tag).toMatch(/\s(?:width="\d+"|\[attr\.width\]=)/);
      expect(tag).toMatch(/\s(?:height="\d+"|\[attr\.height\]=)/);
      expect(tag).toContain('sneatImagePlaceholder');
    },
  );
});
