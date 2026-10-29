/** Pinned public URLs: no latest resolution. The account-free form is `/sql/embed#…`. */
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
/** The exact account-free embed path; its example lives only in the URL fragment. */
export function isHashEmbedPath(path: string): boolean {
  return /^\/sql\/embed\/?$/.test(path);
}
