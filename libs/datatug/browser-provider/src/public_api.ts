// Public API entry for @datatug/browser-provider.
//
// A tiny eager-safe contract package: the browser runtime seam, its safe
// failure class and the production registration token. Vendor factories and
// adapters live in the app; the lazy datatug-main library re-exports this
// contract for backward compatibility.

export * from './lib/browser-provider';
