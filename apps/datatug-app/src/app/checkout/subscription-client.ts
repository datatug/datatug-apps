import type { Router } from '@angular/router';
import type { SneatAuthStateService, SneatUserService } from '@sneat/auth-core';
import { appCheckoutAuth } from './checkout-auth';
import { checkoutApi } from './checkout-api.mjs';
import { checkoutConfig } from './checkout-config.mjs';
import type { CheckoutConfig } from './checkout-contracts';

type AccountView = 'recovery' | 'subscription';

export function subscriptionClient(
  view: AccountView,
  authState: SneatAuthStateService,
  users: SneatUserService,
  router: Router,
  origin: string,
  forceTest: boolean,
) {
  const auth = appCheckoutAuth(
    authState,
    users,
    router,
    '/subscribe?plan=pro&period=monthly',
  );
  return {
    observeIdentity(callback: (id: string | null) => void) {
      return auth.observe((user) => callback(user?.id ?? null));
    },
    api(mode: CheckoutConfig['mode']) {
      const config = checkoutConfig(mode, origin, forceTest);
      if (!config) throw new Error(`Invalid ${view} rail`);
      return checkoutApi(config, auth);
    },
  };
}

export function subscriptionPage(value: unknown, view: AccountView) {
  const page = value as { items?: unknown; next?: unknown } | null;
  // Settings may also include the personal Pro subscription.
  const limit = view === 'subscription' ? 51 : 50;
  if (
    !Array.isArray(page?.items) ||
    page.items.length > limit ||
    (page.next !== undefined &&
      (typeof page.next !== 'string' ||
        !/^billing_[A-Za-z0-9_-]{1,128}$/.test(page.next)))
  )
    throw new Error(`Invalid ${view} page`);
  return { items: page.items, ...(page.next ? { next: page.next } : {}) };
}
