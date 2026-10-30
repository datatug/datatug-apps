/** Copy-paste snippets for both link forms. Every value is escaped for its target syntax. */
export const QUERYDOCK_ORIGIN = 'https://querydock.run';
export const EMBED_HEIGHT = 600;
export interface EmbedLinks {
  /** The frameable page. */
  readonly embed: string;
  /** The full workspace page that opens the example. */
  readonly workspace: string;
}
export interface EmbedSnippets {
  readonly html: string;
  readonly markdown: string;
  readonly link: string;
}
const PINNED =
  /^https:\/\/querydock\.run\/sql\/[A-Za-z0-9_-]{16,128}\/[1-9][0-9]*$/;

export function fullLinks(fragment: string): EmbedLinks {
  if (!/^#[^#\s]+$/.test(fragment)) throw new Error('Invalid embed fragment.');
  return {
    embed: `${QUERYDOCK_ORIGIN}/sql/embed${fragment}`,
    workspace: `${QUERYDOCK_ORIGIN}/sql/${fragment}`,
  };
}
/** The short form is always a pinned revision; latest is never resolved. */
export function shortLinks(canonicalUrl: string): EmbedLinks {
  if (
    !PINNED.test(canonicalUrl) ||
    !Number.isSafeInteger(Number(canonicalUrl.split('/').at(-1)))
  )
    throw new Error('Invalid pinned publication URL.');
  return { embed: canonicalUrl + '/embed', workspace: canonicalUrl };
}

export function escapeHtml(text: string): string {
  return text.replace(
    /[&<>"']/g,
    (value) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        value
      ] ?? value,
  );
}
/**
 * URL attributes stay hand-editable: generated URLs never contain raw quotes or
 * angle brackets, and field separators (`&engine=`, `&p.x=`) are never an
 * ambiguous character reference, so only those cases are escaped.
 */
export function escapeUrlAttribute(url: string): string {
  return url
    .replace(/&(?=[A-Za-z0-9]+;)/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}
/** Markdown link destinations end at an unbalanced ")": keep parentheses encoded there. */
function markdownUrl(url: string): string {
  return url.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/ /g, '%20');
}
function fence(sql: string): string {
  const longest = Math.max(
    0,
    ...(sql.match(/`+/g) ?? []).map((run) => run.length),
  );
  return '`'.repeat(Math.max(3, longest + 1));
}

export function embedSnippets(
  links: EmbedLinks,
  title: string,
  query: string,
): EmbedSnippets {
  const html =
    `<iframe src="${escapeUrlAttribute(links.embed)}" title="${escapeHtml('QueryDock: ' + title)}" width="100%" height="${EMBED_HEIGHT}" loading="lazy" referrerpolicy="no-referrer"></iframe>\n` +
    `<a href="${escapeUrlAttribute(links.workspace)}">Open in QueryDock</a>`;
  const marker = fence(query);
  const markdown =
    `${marker}sql\n${query}${query.endsWith('\n') ? '' : '\n'}${marker}\n\n` +
    `[▶ Run this query on QueryDock.run](${markdownUrl(links.workspace)})`;
  return { html, markdown, link: links.workspace };
}
