import { CheckoutError } from './checkout-api.mjs';
import { subscriptionPage } from './subscription-client';
import {
  cancellationOutcome,
  managedSubscription,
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

const pro = {
  ...item,
  accountId: 'dtpro_' + '1'.repeat(64),
  planId: 'datatug-pro-monthly',
  kind: 'personal',
  canTransfer: false,
};

it('treats the pre-dispatch 409 as a refusal', () => {
  expect(cancellationOutcome(new CheckoutError('cannot_cancel', 409))).toEqual({
    kind: 'refused',
    message: expect.stringContaining('cannot currently be cancelled'),
  });
});

it.each([
  ['cancellation_resolving', 'unconfirmed', 'still being processed'],
  ['cancellation_reconciliation_required', 'unconfirmed', 'still unverified'],
  ['cancellation_failed', 'closed', 'could not be completed'],
  ['cancellation_outdated', 'closed', 'no longer current'],
])(
  'classifies %s on a same-account detail read or 409 without assuming renewal stopped',
  (code, kind, message) => {
    const outcome = {
      kind,
      message: expect.stringContaining(message),
    };
    const read = managedSubscription(
      { ...pro, cancellationCode: code },
      'test',
      {},
      pro.accountId,
    );
    expect(read.cancellationOutcome).toEqual(outcome);
    expect(read).not.toHaveProperty('cancellationCode');
    expect(cancellationOutcome(new CheckoutError(code, 409))).toEqual(outcome);
  },
);

it('maps progress only from a recognized code on the requested Pro detail', () => {
  const code = 'cancellation_outdated';
  const otherAccountId = 'dtpro_' + '2'.repeat(64);
  expect(() =>
    managedSubscription(
      { ...pro, accountId: otherAccountId, cancellationCode: code },
      'test',
      {},
      pro.accountId,
    ),
  ).toThrow('Invalid subscription');
  expect(
    managedSubscription({ ...pro, cancellationCode: code }, 'test')
      .cancellationOutcome,
  ).toBeUndefined();
  expect(
    managedSubscription(
      { ...item, cancellationCode: code },
      'test',
      {},
      item.accountId,
    ).cancellationOutcome,
  ).toBeUndefined();
  for (const cancellationCode of [
    undefined,
    'cannot_cancel',
    'https://example.invalid/',
    { kind: 'closed' },
  ]) {
    const read = managedSubscription(
      {
        ...pro,
        cancellationCode,
        cancellationOutcome: { kind: 'closed', message: 'Untrusted message' },
      },
      'test',
      {},
      pro.accountId,
    );
    expect(read.cancellationOutcome).toBeUndefined();
    expect(read).not.toHaveProperty('cancellationCode');
  }
});

it('keeps transport failures and unrecognized replies unconfirmed', () => {
  for (const error of [
    new CheckoutError('cannot_cancel', 503),
    new CheckoutError('cancellation_failed', 503),
    new CheckoutError('not_found', 404),
    new CheckoutError('conflict', 409),
    { code: 'cannot_cancel', status: 409 },
    new Error('Transport unavailable'),
  ]) {
    expect(cancellationOutcome(error)).toBeUndefined();
  }
});
