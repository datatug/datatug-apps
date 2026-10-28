import {
  PinnedPublicationError,
  validatePinnedReference,
  type PinnedPublicationReference,
} from '@datatug/querydock/public-reader';
/** Only an explicit immutable route can authorize a read; the fragment is never decoded here. */
export function pinnedReference(
  location: Pick<Location, 'pathname' | 'search'>,
): PinnedPublicationReference | null {
  if (!location.pathname.startsWith('/fiddle/querydock/')) return null;
  const route =
    /^\/fiddle\/querydock\/([A-Za-z0-9_-]{16,128})\/([1-9][0-9]*)\/?$/.exec(
      location.pathname,
    );
  const query = new URLSearchParams(location.search);
  if (
    !route ||
    [...query.keys()].length !== 1 ||
    query.getAll('sha256').length !== 1
  )
    throw new PinnedPublicationError('invalid');
  return validatePinnedReference({
    id: route[1],
    revision: Number(route[2]),
    digest: query.get('sha256') ?? '',
  });
}
