/**
 * True when every whitespace-separated term of `filter` occurs (case-insensitively) in at least one of `fields`.
 * An empty filter matches everything. Used by every list card for its quick client-side filter.
 */
export function matchesListFilter(
  filter: string,
  ...fields: readonly (string | null | undefined)[]
): boolean {
  const terms = filter.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const text = fields
    .filter((field): field is string => !!field)
    .join('\n')
    .toLowerCase();
  return terms.every((term) => text.includes(term));
}
