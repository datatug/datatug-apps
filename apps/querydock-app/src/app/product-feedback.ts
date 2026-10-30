import type { FeedbackConfig } from '@datatug/product-profiles';

export const QUERYDOCK_FEEDBACK: FeedbackConfig = {
  space: 'ao58m',
  app: '68be5a2b72bb6213ed8378a2aa3814c0',
  origins: ['https://querydock.run'],
};

/** Local eligibility only. Search/hash are intentionally neither read nor passed to feedback. */
export function productFeedbackAllowed(
  location: Pick<Location, 'pathname'>,
): boolean {
  return (
    location.pathname === '/' ||
    /^\/(en|ru)\/(?:examples\/)?$/.test(location.pathname) ||
    /^(?:\/(?:en|ru))?\/sql(?:\/(?:postgres|sqlite|duckdb)(?:\/run)?)?\/?$/.test(
      location.pathname,
    ) ||
    /^\/sql\/[A-Za-z0-9_-]{16,128}(?:\/[1-9][0-9]*)?\/?$/.test(
      location.pathname,
    ) ||
    /^\/sql\/example\/[a-f0-9]{64}\/[a-z][a-z0-9-]{0,127}\/[a-f0-9]{64}\/?$/.test(
      location.pathname,
    )
  );
}
