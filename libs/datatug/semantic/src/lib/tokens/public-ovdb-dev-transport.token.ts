import { InjectionToken } from '@angular/core';

import type { PublicOvdbDevTransport } from '@sneat/datatug-semantic/worker-contract';
export {
  PUBLIC_OVDB_LOOPBACK_MODE,
  type PublicOvdbDevTransport,
} from '@sneat/datatug-semantic/worker-contract';

/** Only the application development environment supplies this mode. */
export const PUBLIC_OVDB_DEV_TRANSPORT = new InjectionToken<PublicOvdbDevTransport>(
  'PUBLIC_OVDB_DEV_TRANSPORT',
);
