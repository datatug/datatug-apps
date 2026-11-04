import { EnvironmentProviders, makeEnvironmentProviders } from '@angular/core';
import { CONTROLLED_ACCESS_CONFIG } from './controlled-access-config';
import { ControlledProductSessionService } from './controlled-product-session.service';

/** Full-App private composition only. Intentionally never called by the shipped bootstrap. */
export function provideControlledDataAccess(
  config: unknown,
): EnvironmentProviders {
  return makeEnvironmentProviders([
    { provide: CONTROLLED_ACCESS_CONFIG, useValue: config },
    ControlledProductSessionService,
  ]);
}
