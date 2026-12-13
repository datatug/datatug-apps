import { Provider } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { SneatApiBaseUrl } from '@sneat/api';
import { SneatAuthStateService, SneatUserService } from '@sneat/auth-core';
import {
  SUBSCRIPTION_SETTINGS,
  SubscriptionSettingsPort,
  ManagedSubscription,
} from '@sneat/components';
import { subscriptionClient, subscriptionPage } from './subscription-client';
import { CheckoutError } from './checkout-api.mjs';
import {
  BUSINESS_PLANS,
  PRO_PLANS,
  modeForSessionID,
} from './checkout-config.mjs';
import { DATATUG_CHECKOUT_FORCE_TEST } from './checkout-force-test';
import { manageableBusinessSpaces } from './business-checkout-spaces';

const unknownSubscriptionDate = '0001-01-01T00:00:00Z';

function subscriptionDate(value: unknown): string {
  // The shared settings component validates the timestamp and calendar
  // before displaying it. A missing date must never block payer controls.
  return typeof value === 'string' && value !== ''
    ? value
    : unknownSubscriptionDate;
}

export function managedSubscription(
  value: unknown,
  mode: 'test' | 'live',
  spaces: Record<string, { title?: string }> = {},
): ManagedSubscription {
  if (!value || typeof value !== 'object')
    throw new Error('Invalid subscription');
  const item = value as ManagedSubscription;
  const personal = Object.values(PRO_PLANS).includes(item.planId);
  const business = Object.values(BUSINESS_PLANS).includes(item.planId);
  const currency =
    typeof item.currency === 'string' && /^[A-Za-z]{3}$/.test(item.currency)
      ? item.currency.toUpperCase()
      : undefined;
  if (
    typeof item.accountId !== 'string' ||
    !/^[A-Za-z0-9_-]{1,128}$/.test(item.accountId) ||
    !(personal || business) ||
    item.kind !== (personal ? 'personal' : 'organisation') ||
    (item.spaceID !== undefined &&
      (typeof item.spaceID !== 'string' ||
        !/^[A-Za-z0-9_-]{1,128}$/.test(item.spaceID))) ||
    ![
      'active',
      'ended',
      'refunded',
      'cancellation_scheduled',
      'setup_required',
      'check_status',
    ].includes(item.status) ||
    ![
      item.regularMinor,
      item.renewalMinor,
      item.bindingRevision,
      item.discountPercent,
    ].every((n) => Number.isSafeInteger(n) && n >= 0) ||
    item.discountPercent >= 100 ||
    ![
      item.priceConfirmed,
      item.launchDiscount,
      item.canCancel,
      item.canTransfer,
    ].every((v) => typeof v === 'boolean') ||
    (item.priceConfirmed && !currency) ||
    (item.sessionId !== undefined &&
      modeForSessionID(item.sessionId) !== mode) ||
    (personal && item.canTransfer)
  )
    throw new Error('Invalid subscription');
  return {
    ...item,
    currency,
    paidThroughUTC: subscriptionDate(item.paidThroughUTC),
    scheduledEndUTC: subscriptionDate(item.scheduledEndUTC),
    firstPaidUTC: subscriptionDate(item.firstPaidUTC),
    label: personal ? 'DataTug Pro' : 'DataTug Business',
    period:
      item.planId === (personal ? PRO_PLANS : BUSINESS_PLANS).yearly
        ? 'year'
        : 'month',
    spaceTitle: item.spaceID
      ? spaces[item.spaceID]?.title?.trim() ||
        (personal ? 'Personal space' : `Space ${item.spaceID}`)
      : 'Finish setup',
  };
}

export function verifiedCancellation(
  item: ManagedSubscription,
  accountId: string,
): ManagedSubscription {
  if (
    item.accountId !== accountId ||
    item.status !== 'cancellation_scheduled' ||
    item.canCancel
  ) {
    throw new CheckoutError('cancellation_reconciliation_required', 409);
  }
  return item;
}

const subscriptionMessages = new Map([
  [
    'transfer_settlement_required',
    'Current-period usage needs settlement before this subscription can be transferred. No access was moved.',
  ],
  [
    'already_active',
    'That space already has a subscription or pending purchase. Choose another space.',
  ],
  [
    'binding_changed',
    'This subscription changed. Refresh its details before trying again.',
  ],
  [
    'space_admin_required',
    'Current billing and space administrator permissions are required.',
  ],
  [
    'cancellation_resolving',
    'Cancellation status is still being checked. Use Retry to refresh the subscription details.',
  ],
  [
    'cancellation_reconciliation_required',
    'Cancellation hasn’t been confirmed. Use Retry to refresh the subscription details. If the status remains unclear, contact support.',
  ],
  [
    'cancellation_failed',
    'The cancellation request couldn’t be completed. Refresh the subscription details or contact support.',
  ],
  [
    'cancellation_outdated',
    'This cancellation request is no longer current. Refresh the subscription details to check its status.',
  ],
  [
    'cannot_cancel',
    'This subscription cannot currently be cancelled. Refresh its details to check its status.',
  ],
  [
    'not_found',
    'This subscription is no longer available. Return to Subscriptions to check the current list.',
  ],
  [
    'checkout_reconciliation_required',
    'Check the payment status before managing this subscription.',
  ],
]);

export function subscriptionSettingsMessage(error: unknown): string {
  const code = (error as { code?: string })?.code;
  return (
    subscriptionMessages.get(code ?? '') ??
    'Your subscriptions could not be checked. Please retry.'
  );
}

export function provideSubscriptionSettings(): Provider {
  return {
    provide: SUBSCRIPTION_SETTINGS,
    deps: [
      SneatAuthStateService,
      SneatUserService,
      Router,
      SneatApiBaseUrl,
      DATATUG_CHECKOUT_FORCE_TEST,
    ],
    useFactory: (
      authState: SneatAuthStateService,
      users: SneatUserService,
      router: Router,
      origin: string,
      forceTest: boolean,
    ): SubscriptionSettingsPort => {
      const state = toSignal(users.userState);
      const { api, observeIdentity } = subscriptionClient(
        'subscription',
        authState,
        users,
        router,
        origin,
        forceTest,
      );
      const map = (value: unknown, mode: 'live' | 'test') =>
        managedSubscription(value, mode, state()?.record?.spaces);
      return {
        observeIdentity,
        async load(mode, after) {
          const page = subscriptionPage(
            await api(mode).subscriptions(after),
            'subscription',
          );
          return {
            ...page,
            items: page.items.map((value: unknown) => map(value, mode)),
          };
        },
        async read(mode, id) {
          const item = map(await api(mode).subscription(id), mode);
          if (item.accountId !== id) throw new Error('Invalid subscription');
          return item;
        },
        async cancel(mode, id) {
          return verifiedCancellation(
            map(await api(mode).cancelSubscription(id), mode),
            id,
          );
        },
        async transfer(mode, item, target, requestId) {
          if (
            !item.spaceID ||
            item.kind !== 'organisation' ||
            !item.canTransfer
          )
            throw new Error('Invalid subscription transfer');
          const result = await api(mode).transferSubscription({
            accountId: item.accountId,
            fromSpaceID: item.spaceID,
            spaceID: target,
            requestId,
            expectedRevision: item.bindingRevision,
          });
          if (
            result.accountId !== item.accountId ||
            result.spaceID !== target ||
            result.bindingRevision !== item.bindingRevision + 1
          )
            throw new Error('Transfer status requires a refresh');
        },
        spaces() {
          return manageableBusinessSpaces(state()?.record?.spaces).filter(
            (s) => s.type === 'company',
          );
        },
        resume(mode, item) {
          return item.sessionId &&
            ['setup_required', 'check_status'].includes(item.status)
            ? {
                path: '/pricing/return',
                query: { mode, session_id: item.sessionId },
              }
            : undefined;
        },
        message: subscriptionSettingsMessage,
      };
    },
  };
}
