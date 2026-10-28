/** Pinned public URLs only. No latest resolution or URL-carried snapshot/auth state. */
export function embedRoute(
  path: string,
): { id: string; revision: number } | null {
  const match =
    /^\/sql\/([A-Za-z0-9_-]{16,128})\/([1-9][0-9]*)\/embed\/?$/.exec(path);
  if (!match || !Number.isSafeInteger(Number(match[2]))) return null;
  return { id: match[1], revision: Number(match[2]) };
}
export function isEmbedPath(path: string): boolean {
  return /\/embed(?:\/|$)/.test(path);
}
export function iframeMarkup(url: string, title: string): string {
  if (
    !/^https:\/\/querydock\.run\/sql\/[A-Za-z0-9_-]{16,128}\/[1-9][0-9]*$/.test(
      url,
    ) ||
    !embedRoute(new URL(url).pathname + '/embed')
  )
    throw new Error('Invalid pinned publication URL.');
  const escape = (text: string) =>
    text.replace(
      /[&<>"']/g,
      (value) =>
        ({
          '&': '&amp;',
          '<': '&lt;',
          '>': '&gt;',
          '"': '&quot;',
          "'": '&#39;',
        })[value] ?? value,
    );
  return `<iframe src="${escape(url + '/embed')}" title="${escape('QueryDock: ' + title)}" referrerpolicy="no-referrer" width="100%" height="600"></iframe>`;
}
