import type { FeedbackConfig } from '@datatug/product-profiles';
import type { QueryDockSnapshot } from '@datatug/querydock';
import {
  fragmentValues,
  queryFromFragment,
  withFragmentValue,
} from './query-fragment';

export const QUERYDOCK_FEEDBACK: FeedbackConfig = {
  space: 'ao58m',
  app: '68be5a2b72bb6213ed8378a2aa3814c0',
  origins: ['https://querydock.run'],
};

/** Only the product's ordinary pages; no embedded/shared documents or pending URL context. */
export function productFeedbackAllowed(
  location: Pick<Location, 'pathname' | 'search' | 'hash'>,
  snapshot?: QueryDockSnapshot,
): boolean {
  let ordinarySelection = !location.hash;
  try {
    ordinarySelection ||=
      !!snapshot &&
      fragmentValues(location.hash, 'q').length === 1 &&
      !withFragmentValue(location.hash, 'q') &&
      !!queryFromFragment(location.hash, snapshot);
  } catch {
    return false;
  }
  return (
    !location.search &&
    ordinarySelection &&
    (location.pathname === '/' || /^\/(en|ru)\/(?:examples\/|sql\/(?:postgres|sqlite|duckdb)\/run\/)?$/.test(
      location.pathname,
    ) ||
      /^\/sql(?:\/(?:postgres|sqlite|duckdb))?\/?$/.test(location.pathname) ||
      /^\/sql\/example(?:\/.*)?$/.test(location.pathname))
  );
}
