import { TestBed } from '@angular/core/testing';
import {
  ActivatedRouteSnapshot,
  CanActivateFn,
  provideRouter,
  Router,
  Route,
} from '@angular/router';
import { authRoutes, ssoRoutes } from '@sneat/auth-ui';
import { routes } from './datatug-app-routes';

/** Real route recognition; a final guard records the chosen SDK/App loader before component construction or auth I/O. */
describe('private product callback and pinned legacy SSO route continuity', () => {
  it('keeps /sso/callback on the actual SDK loader and /auth/callback on the separate product loader', async () => {
    const legacy = ssoRoutes.find((route) => route.path === 'sso/callback');
    const product = routes.find((route) => route.path === 'auth/callback');
    if (!legacy?.loadComponent || !product?.loadComponent)
      throw new Error('Missing callback routes');
    const selected: ActivatedRouteSnapshot[] = [];
    const stop: CanActivateFn = (route) => {
      selected.push(route);
      return false;
    };
    const guarded = (route: Route): Route =>
      route.redirectTo !== undefined
        ? route
        : { ...route, canActivate: [...(route.canActivate ?? []), stop] };
    // Same real SDK-before-App-before-auth ordering as main-application.ts; no invented /auth/callback legacy consumer.
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          ...ssoRoutes.map(guarded),
          ...routes.map(guarded),
          ...authRoutes.map(guarded),
        ]),
      ],
    });
    const router = TestBed.inject(Router);
    expect(await router.navigateByUrl('/sso/callback?code=synthetic')).toBe(
      false,
    );
    expect(selected.at(-1)?.routeConfig?.loadComponent).toBe(
      legacy.loadComponent,
    );
    expect(await router.navigateByUrl('/auth/callback')).toBe(false);
    expect(selected.at(-1)?.routeConfig?.loadComponent).toBe(
      product.loadComponent,
    );
    // Load the real classes without constructing them: no SSO exchange, native popup or product token call.
    const legacyClass = await legacy.loadComponent();
    const productClass = await product.loadComponent();
    expect((legacyClass as { name?: string }).name).toBe(
      'SsoCallbackPageComponent',
    );
    expect((productClass as { name?: string }).name).toBe(
      'ProductAuthCallbackComponent',
    );
  });
});
