/** Explicit TEST-ONLY build replacement. Default and production bootstraps never import it. */
export * from './environment.access-e2e';
import type { ControlledNativeAuthInitializer } from '@sneat/datatug-main/app-runtime';
import { datatugEnvironmentProviders as nativeFixtureProviders } from './environment.access-e2e';
import { controlledBrowserFixtureProfile } from './environment.controlled-access-e2e.profile';

const runtime = await import('@sneat/datatug-main/app-runtime');

const { CONTROLLED_NATIVE_AUTH_INITIALIZER } =
  await runtime.loadControlledDataAccessSessionBindings();
const initializeNativeAuth: ControlledNativeAuthInitializer = (
  auth,
  connect,
) => {
  connect(auth, 'http://127.0.0.1:19199');
  return undefined;
};

// ES-module evaluation waits for the existing reviewed factory before main-application
// can spread these providers and call bootstrapApplication. No mutable global hook.
export const datatugEnvironmentProviders = [
  ...nativeFixtureProviders,
  {
    provide: CONTROLLED_NATIVE_AUTH_INITIALIZER,
    useValue: initializeNativeAuth,
  },
  await runtime.loadControlledDataAccessProviders(
    controlledBrowserFixtureProfile,
  ),
];
