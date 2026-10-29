import { describe, expect, it } from 'vitest';
import { embedSnippets, fullLinks, shortLinks } from './snippets';
describe('embed snippets', () => {
  const title = `"<&' >`;
  const query = 'SELECT 1 AS "```";';
  it('HTML parses to exactly one iframe and one fallback link with literal attributes', () => {
    for (const links of [
      fullLinks('#engine=sqlite&query=SELECT+1'),
      shortLinks('https://querydock.run/sql/abcdefghijklmnop/3'),
    ]) {
      const { html } = embedSnippets(links, title, query);
      const root = document.createElement('div');
      root.innerHTML = html;
      expect([...root.children].map((e) => e.tagName)).toEqual(['IFRAME', 'A']);
      const frame = root.querySelector('iframe');
      expect(frame?.getAttribute('src')).toBe(links.embed);
      expect(frame?.getAttribute('title')).toBe('QueryDock: ' + title);
      expect(frame?.getAttribute('loading')).toBe('lazy');
      expect(frame?.getAttribute('referrerpolicy')).toBe('no-referrer');
      expect(frame?.getAttribute('width')).toBe('100%');
      expect(root.querySelector('a')?.getAttribute('href')).toBe(
        links.workspace,
      );
      expect(root.querySelector('a')?.textContent).toBe('Open in QueryDock');
    }
  });
  it('keeps a readable fragment hand-editable in HTML while escaping unsafe URL text', () => {
    const fragment = "#engine=sqlite&title=Ships&query=SELECT+'a'+FROM+t";
    const { html } = embedSnippets(fullLinks(fragment), 'Ships', 'SELECT 1');
    expect(html).toContain(`src="https://querydock.run/sql/embed${fragment}"`);
    const hostile = fullLinks('#engine=sqlite&amp;x="<b>');
    const root = document.createElement('div');
    root.innerHTML = embedSnippets(hostile, 't', 'q').html;
    expect(root.querySelector('iframe')?.getAttribute('src')).toBe(
      hostile.embed,
    );
    expect(root.querySelectorAll('b')).toHaveLength(0);
  });
  it('full links carry the fragment to both the embed and the workspace', () => {
    expect(fullLinks('#engine=sqlite&query=SELECT+1')).toEqual({
      embed: 'https://querydock.run/sql/embed#engine=sqlite&query=SELECT+1',
      workspace: 'https://querydock.run/sql/#engine=sqlite&query=SELECT+1',
    });
    expect(() => fullLinks('engine=sqlite')).toThrow();
    expect(() => fullLinks('#a b')).toThrow();
  });
  it('short links stay pinned and reject latest or foreign origins', () => {
    expect(shortLinks('https://querydock.run/sql/abcdefghijklmnop/3')).toEqual({
      embed: 'https://querydock.run/sql/abcdefghijklmnop/3/embed',
      workspace: 'https://querydock.run/sql/abcdefghijklmnop/3',
    });
    for (const url of [
      'https://querydock.run/sql/abcdefghijklmnop',
      'https://evil.test/sql/abcdefghijklmnop/3',
      'https://querydock.run/sql/abcdefghijklmnop/9007199254740992',
    ])
      expect(() => shortLinks(url)).toThrow();
  });
  it('Markdown fences the whole query and keeps the link destination intact', () => {
    const { markdown, link } = embedSnippets(
      fullLinks("#engine=sqlite&query=SELECT+')'"),
      title,
      query,
    );
    expect(markdown).toBe(
      '````sql\nSELECT 1 AS "```";\n````\n\n[▶ Run this query on QueryDock.run](https://querydock.run/sql/#engine=sqlite&query=SELECT+\'%29\')',
    );
    expect(link).toBe(
      "https://querydock.run/sql/#engine=sqlite&query=SELECT+')'",
    );
  });
});
