/** Explicit TEST-ONLY build replacement. Default and production bootstraps never import it. */
export * from './environment.access-e2e';
import { loadControlledDataAccessProviders } from '@sneat/datatug-main/app-runtime';
import { datatugEnvironmentProviders as nativeFixtureProviders } from './environment.access-e2e';
import { controlledBrowserFixtureProfile } from './environment.controlled-access-e2e.profile';

// ES-module evaluation waits for the existing reviewed factory before main-application
// can spread these providers and call bootstrapApplication. No mutable global hook.
export const datatugEnvironmentProviders = [
  ...nativeFixtureProviders,
  await loadControlledDataAccessProviders(controlledBrowserFixtureProfile),
];
