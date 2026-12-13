import { subscriptionPage } from './subscription-client';
import {
  managedSubscription,
  subscriptionSettingsMessage,
  verifiedCancellation,
} from './subscription-settings-provider';
const item = {
  accountId: 'purchase_one',
  planId: 'datatug-business-usage-monthly',
  kind: 'organisation',
  spaceID: 'acme',
  status: 'active',
  paidThroughUTC: '2026-11-13T10:00:00Z',
  scheduledEndUTC: '0001-01-01T00:00:00Z',
  firstPaidUTC: '2026-10-13T10:00:00Z',
  currency: 'eur',
  regularMinor: 19900,
  renewalMinor: 13930,
  discountPercent: 30,
  priceConfirmed: true,
  launchDiscount: true,
  bindingRevision: 1,
  canCancel: true,
  canTransfer: true,
  sessionId: 'cs_test_one',
};
it('maps the receiving space separately from the personal billing account', () => {
  expect(
    managedSubscription(item, 'test', { acme: { title: 'Acme' } }),
  ).toMatchObject({
    label: 'DataTug Business',
    spaceTitle: 'Acme',
    period: 'month',
    currency: 'EUR',
  });
  expect(
    managedSubscription(
      {
        ...item,
        planId: 'datatug-pro-annual',
        kind: 'personal',
        canTransfer: false,
      },
      'test',
    ),
  ).toMatchObject({
    label: 'DataTug Pro',
    spaceTitle: 'Personal space',
    period: 'year',
  });
});
it('rejects cross-rail, malformed prices, non-base plans and Pro transfer capabilities', () => {
  for (const change of [
    { sessionId: 'cs_live_foreign' },
    { renewalMinor: -1 },
    { kind: 'personal' },
    { planId: 'separate-sso-addon' },
    { discountPercent: 100 },
    { priceConfirmed: true, currency: 'INVALID' },
    { spaceID: '../foreign' },
    { accountId: '../foreign' },
    { accountId: undefined },
    { accountId: 42 },
    { spaceID: 42 },
  ]) {
    expect(() => managedSubscription({ ...item, ...change }, 'test')).toThrow(
      'Invalid subscription',
    );
  }
  expect(() =>
    managedSubscription(
      {
        ...item,
        planId: 'datatug-pro-monthly',
        kind: 'personal',
        canTransfer: true,
      },
      'test',
    ),
  ).toThrow('Invalid subscription');
});

it('allows 51 settings rows including personal, with optional session and a checked cursor', () => {
  const values = Array(51).fill(item);
  const page = subscriptionPage(
    { items: values, next: 'billing_next' },
    'subscription',
  );
  expect(page.items).toHaveLength(51);
  expect(page.next).toBe('billing_next');
  expect(
    managedSubscription({ ...item, sessionId: undefined }, 'test').label,
  ).toBe('DataTug Business');
  for (const invalid of [
    { items: [...values, item] },
    { items: [], next: '../bad' },
    null,
  ])
    expect(() => subscriptionPage(invalid, 'subscription')).toThrow(
      'Invalid subscription page',
    );
});

it('retains the payer controls when the backend cannot supply paid dates', () => {
  const held = {
    ...item,
    accountId: 'dtpro_' + '1'.repeat(64),
    kind: 'personal',
    planId: 'datatug-pro-monthly',
    status: 'check_status',
    paidThroughUTC: '2027-02-30T12:00:00Z',
    scheduledEndUTC: null,
    firstPaidUTC: undefined,
    sessionId: undefined,
    priceConfirmed: false,
    currency: null,
    canTransfer: false,
  };
  expect(managedSubscription(held, 'live')).toMatchObject({
    status: 'check_status',
    paidThroughUTC: held.paidThroughUTC,
    scheduledEndUTC: '0001-01-01T00:00:00Z',
    firstPaidUTC: '0001-01-01T00:00:00Z',
    currency: undefined,
    canCancel: true,
  });
});

it('accepts cancellation success only when it is scheduled on the requested account', () => {
  const cancelled = managedSubscription(
    { ...item, canCancel: false, status: 'cancellation_scheduled' },
    'test',
  );
  expect(verifiedCancellation(cancelled, item.accountId)).toBe(cancelled);
  for (const [result, id] of [
    [{ ...cancelled, status: 'active' }, item.accountId],
    [{ ...cancelled, canCancel: true }, item.accountId],
    [cancelled, 'another_account'],
  ] as const) {
    expect(() => verifiedCancellation(result, id)).toThrow(
      'cancellation_reconciliation_required',
    );
  }
});

it.each([
  ['cancellation_resolving', /still being checked.*refresh/],
  [
    'cancellation_reconciliation_required',
    /hasn’t been confirmed.*contact support/,
  ],
  ['cancellation_failed', /couldn’t be completed.*contact support/],
  ['cancellation_outdated', /no longer current.*check its status/],
])(
  'explains %s without asserting or retrying cancellation',
  (code, message) => {
    expect(subscriptionSettingsMessage({ code })).toMatch(message);
  },
);
