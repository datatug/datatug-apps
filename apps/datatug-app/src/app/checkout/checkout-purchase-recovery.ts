import { Provider } from '@angular/core';
import { Router } from '@angular/router';
import { SneatApiBaseUrl } from '@sneat/api';
import { SneatAuthStateService, SneatUserService } from '@sneat/auth-core';
import {
  SUBSCRIPTION_RECOVERY,
  SubscriptionRecoveryPort,
  SubscriptionRecoveryItem,
} from '@sneat/components';
import { subscriptionClient, subscriptionPage } from './subscription-client';
import { BUSINESS_PLANS, modeForSessionID } from './checkout-config.mjs';
import { DATATUG_CHECKOUT_FORCE_TEST } from './checkout-force-test';

export function purchaseRecoveryPort(
  authState: SneatAuthStateService,
  users: SneatUserService,
  router: Router,
  normalOrigin: string,
  forceTest: boolean,
): SubscriptionRecoveryPort {
  const { api, observeIdentity } = subscriptionClient(
    'recovery',
    authState,
    users,
    router,
    normalOrigin,
    forceTest,
  );
  return {
    observeIdentity,
    async load(mode, after) {
      const page = subscriptionPage(
        await api(mode).purchases(after),
        'recovery',
      );
      const items = page.items.map((item): SubscriptionRecoveryItem => {
        if (
          !item ||
          typeof item.accountId !== 'string' ||
          typeof item.sessionId !== 'string' ||
          !/^[A-Za-z0-9_-]{1,128}$/.test(item.accountId) ||
          modeForSessionID(item.sessionId) !== mode ||
          !Object.values(BUSINESS_PLANS).includes(item.planId) ||
          !['setup_required', 'check_status'].includes(item.state)
        )
          throw new Error('Invalid recovery item');
        const hasDetails = item.purchasedAtUTC !== undefined;
        if (
          hasDetails &&
          (typeof item.purchasedAtUTC !== 'string' ||
            !Number.isFinite(Date.parse(item.purchasedAtUTC)) ||
            typeof item.currency !== 'string' ||
            !/^[a-zA-Z]{3}$/.test(item.currency) ||
            !Number.isSafeInteger(item.amountPaidMinor) ||
            item.amountPaidMinor < 0 ||
            (item.spaceReference !== undefined &&
              (typeof item.spaceReference !== 'string' ||
                !/^[A-Za-z0-9_-]{1,128}$/.test(item.spaceReference))))
        ) {
          throw new Error('Invalid recovery details');
        }
        const description = hasDetails
          ? [
              new Intl.DateTimeFormat(undefined, {
                dateStyle: 'medium',
              }).format(new Date(item.purchasedAtUTC)),
              `${new Intl.NumberFormat(undefined, { style: 'currency', currency: item.currency.toUpperCase() }).format(item.amountPaidMinor / 100)} paid`,
              ...(item.spaceReference
                ? [`Intended space: ${item.spaceReference}`]
                : []),
              `Reference ${item.accountId.slice(-8)}`,
            ].join(' · ')
          : `Purchase reference ${item.accountId}`;
        return {
          id: item.accountId,
          description,
          label: `DataTug Business · ${item.planId === BUSINESS_PLANS.yearly ? 'Yearly' : 'Monthly'}`,
          action:
            item.state === 'setup_required'
              ? 'Finish Business setup'
              : 'Check purchase status',
          path: '/pricing/return',
          query: { mode, session_id: item.sessionId },
        };
      });
      return { ...page, items };
    },
  };
}
export function provideCheckoutPurchaseRecovery(): Provider {
  return {
    provide: SUBSCRIPTION_RECOVERY,
    useFactory: purchaseRecoveryPort,
    deps: [
      SneatAuthStateService,
      SneatUserService,
      Router,
      SneatApiBaseUrl,
      DATATUG_CHECKOUT_FORCE_TEST,
    ],
  };
}
