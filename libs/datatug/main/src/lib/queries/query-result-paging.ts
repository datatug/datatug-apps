/**
 * Rows the query workspace shows per result page.
 *
 * The results grid treats a page shorter than this as the end of the result, so
 * any runtime that implements `getPage` must return pages of exactly this size
 * except for its final page. Browser provider execution derives its logical
 * pages from provider pages with the same constant.
 */
export const QUERY_RESULT_PAGE_SIZE = 100;
