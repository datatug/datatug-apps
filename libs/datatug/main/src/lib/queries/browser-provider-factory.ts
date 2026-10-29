/**
 * Backward-compatible entry point for the browser provider factory seam.
 *
 * The contract, safe failure class and production registration token live in
 * the small eager-safe `@datatug/browser-provider` package so the app can
 * register real vendor factories without statically importing the lazy
 * `@sneat/datatug-main` library. This module re-exports the same values and
 * types, so existing imports and class identity are unchanged.
 */
export * from '@datatug/browser-provider';
