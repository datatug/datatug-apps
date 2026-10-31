import {
  EnvironmentProviders,
  inject,
  provideEnvironmentInitializer,
} from '@angular/core';
import { registerCloudApiBases } from '@datatug/friendly-error';
import { SneatApiBaseUrl } from '@sneat/api';
import {
  DatatugApiBaseUrl,
  DatatugApiBaseUrls,
} from '@sneat/datatug-semantic';

/**
 * Tells the error wording which origins are DataTug Cloud: the API bases this build actually configures, whatever they
 * are (production, the emulator, the dev tunnel, the failover list). Anything else that serves a `/v0/` path (GitHub,
 * Firebase) is never named DataTug Cloud.
 */
export function provideCloudApiBases(): EnvironmentProviders {
  return provideEnvironmentInitializer(() => {
    const bases = [
      inject(SneatApiBaseUrl, { optional: true }),
      inject(DatatugApiBaseUrl),
      ...inject(DatatugApiBaseUrls),
    ].filter((base): base is string => typeof base === 'string' && !!base);
    registerCloudApiBases(bases);
  });
}
