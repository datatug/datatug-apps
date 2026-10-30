import { Routes } from '@angular/router';

/** Only the access-e2e file replacement can load this local consent surface. */
export const fixtureRoutes: Routes = [
  {
    path: 'access-device-consent',
    loadComponent: () =>
      import('./app/access-e2e/device-consent.component').then(
        (m) => m.DeviceConsentComponent,
      ),
  },
];
