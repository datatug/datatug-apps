import {
  CheckoutError,
  checkoutApi,
  validSpaceServiceQuote,
  validSpaceServiceStatus,
} from './checkout-api.mjs';
import { createReturnFlow } from './checkout-flow.mjs';

const selection = {
  spaceID: 'space_1',
  planID: 'datatug-business-usage-monthly' as const,
};
const quote = (claimed = false) => ({
  quoteID: 'quote_1',
  spaceID: selection.spaceID,
  serviceID: 'datatug',
  planID: selection.planID,
  mode: 'test',
  accountKind: 'organisation',
  amount: { currency: 'eur', list: 19900, due: 19900, taxIncluded: true },
  quantity: 1,
  period: { interval: 'month', count: 1 },
  appliedDiscount: { kind: 'none', percentOff: 0 },
  expiresAtUTC: new Date(Date.now() + 60_000).toISOString(),
  claimed,
});
const user = { id: 'buyer', email: 'buyer@example.invalid' };
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function authHarness() {
  let observer: ((value: typeof user | null) => void) | undefined;
  return {
    auth: {
      observe(callback: (value: typeof user | null) => void) {
        observer = callback;
        return () => {
          observer = undefined;
        };
      },
      token: async () => 'test-token',
      signIn: async () => undefined,
      signOut: async () => undefined,
    },
    emit: (value: typeof user | null) => observer?.(value),
  };
}

it('validates the fixed Business quote and lets claimed frozen quotes resume after local expiry', () => {
  const expired = { ...quote(true), expiresAtUTC: '2020-01-01T00:00:00.000Z' };
  expect(validSpaceServiceQuote(quote(), selection)).toBe(true);
  expect(validSpaceServiceQuote(expired, selection)).toBe(true);
  expect(
    validSpaceServiceQuote({ ...expired, claimed: false }, selection),
  ).toBe(false);
  expect(
    validSpaceServiceQuote(
      { ...quote(), amount: { ...quote().amount, due: 1 } },
      selection,
    ),
  ).toBe(false);
  expect(validSpaceServiceQuote({ ...quote(), mode: 'live' }, selection)).toBe(
    false,
  );
});

it('validates only the server quoted LIVE 30 percent launch amount', () => {
  const liveSelection = { ...selection, mode: 'live' as const };
  const liveQuote = {
    ...quote(),
    mode: 'live',
    amount: { currency: 'eur', list: 19900, due: 13930, taxIncluded: true },
    appliedDiscount: { kind: 'launch', percentOff: 30 },
  };
  expect(validSpaceServiceQuote(liveQuote, liveSelection)).toBe(true);
  expect(
    validSpaceServiceQuote(
      { ...liveQuote, appliedDiscount: { kind: 'launch', percentOff: 20 } },
      liveSelection,
    ),
  ).toBe(false);
  expect(
    validSpaceServiceQuote(
      { ...liveQuote, amount: { ...liveQuote.amount, due: 7000 } },
      liveSelection,
    ),
  ).toBe(false);
});

it('uses the shared bearer/no-store request boundary and surfaces 503 coming_soon cleanly', async () => {
  const fetcher = vi.fn(async (url: URL, options?: RequestInit) => {
    void url;
    void options;
    return {
      ok: false,
      status: 503,
      headers: new Headers(),
      json: async () => ({
        code: 'coming_soon',
        message: 'DataTug Business is coming soon.',
      }),
    };
  });
  const api = checkoutApi(
    { apiOrigin: 'https://test.invalid', mode: 'test' },
    { token: async () => 'token' } as never,
    fetcher as never,
  );
  await expect(
    api.serviceStatus(selection.spaceID, 'cs_test_123'),
  ).rejects.toMatchObject({
    code: 'coming_soon',
    status: 503,
  });
  expect(fetcher.mock.calls[0]?.[0]?.toString()).toBe(
    'https://test.invalid/v0/checkout/space-service/session-status?spaceID=space_1&sessionID=cs_test_123',
  );
  const options = fetcher.mock.calls[0]?.[1];
  expect(options?.headers).toMatchObject({ Authorization: 'Bearer token' });
  expect(options?.cache).toBe('no-store');
  expect(options?.credentials).toBe('omit');
});

it('maps 503 coming_soon from Business return status to the coming-soon stage', async () => {
  const harness = authHarness();
  const states: Record<string, unknown>[] = [];
  const flow = createReturnFlow({
    auth: harness.auth as never,
    api: {
      serviceStatus: vi
        .fn()
        .mockRejectedValue(new CheckoutError('coming_soon', 503)),
    } as never,
    mode: 'live',
    sessionId: 'cs_live_123',
    serviceScope: { spaceID: selection.spaceID, mode: 'live' },
    wait: async () => undefined,
    render: (state) => states.push(state),
  });
  flow.start();
  harness.emit(user);
  await flush();
  expect(states.at(-1)).toMatchObject({
    stage: 'coming-soon',
    code: 'coming_soon',
    status: 503,
    message: 'DataTug Business is coming soon.',
  });
  flow.dispose();
});

it('accepts a nullable provider total and reports completed Test checkout only as pending reconciliation', async () => {
  const testStatus = {
    spaceID: selection.spaceID,
    serviceID: 'datatug',
    planID: selection.planID,
    mode: 'test',
    sessionID: 'cs_test_123',
    status: 'complete',
    providerAmountTotal: null,
    accessStatus: 'pending_reconciliation',
  };
  expect(
    validSpaceServiceStatus(testStatus, {
      spaceID: selection.spaceID,
      sessionID: 'cs_test_123',
    }),
  ).toBe(true);
  const harness = authHarness();
  const states: Record<string, unknown>[] = [];
  const flow = createReturnFlow({
    auth: harness.auth as never,
    api: { serviceStatus: vi.fn().mockResolvedValue(testStatus) } as never,
    mode: 'test',
    sessionId: 'cs_test_123',
    serviceScope: { spaceID: selection.spaceID },
    wait: async () => undefined,
    render: (state) => states.push(state),
  });
  flow.start();
  harness.emit(user);
  await flush();
  expect(states.at(-1)).toMatchObject({
    stage: 'test-complete',
    status: testStatus,
  });
  expect(states.at(-1)?.stage).not.toBe('pro');
  flow.dispose();
});

it('keeps expired Business return sessions in a non-entitled state', async () => {
  const harness = authHarness();
  const states: Record<string, unknown>[] = [];
  const flow = createReturnFlow({
    auth: harness.auth as never,
    api: {
      serviceStatus: vi.fn().mockResolvedValue({
        spaceID: selection.spaceID,
        serviceID: 'datatug',
        planID: selection.planID,
        mode: 'test',
        sessionID: 'cs_test_123',
        status: 'expired',
        providerAmountTotal: null,
        accessStatus: 'pending_reconciliation',
      }),
    } as never,
    mode: 'test',
    sessionId: 'cs_test_123',
    serviceScope: { spaceID: selection.spaceID },
    render: (state) => states.push(state),
  });
  flow.start();
  harness.emit(user);
  await flush();
  expect(states.at(-1)?.stage).toBe('expired');
  flow.dispose();
});

it('keeps an open Business return pending after bounded status polling', async () => {
  const harness = authHarness();
  const states: Record<string, unknown>[] = [];
  const status = {
    spaceID: selection.spaceID,
    serviceID: 'datatug',
    planID: selection.planID,
    mode: 'test',
    sessionID: 'cs_test_123',
    status: 'open',
    providerAmountTotal: null,
    accessStatus: 'pending_reconciliation',
  };
  const serviceStatus = vi.fn().mockResolvedValue(status);
  const flow = createReturnFlow({
    auth: harness.auth as never,
    api: { serviceStatus } as never,
    mode: 'test',
    sessionId: 'cs_test_123',
    serviceScope: { spaceID: selection.spaceID },
    wait: async () => undefined,
    render: (state) => states.push(state),
  });
  flow.start();
  harness.emit(user);
  await flush();
  expect(serviceStatus).toHaveBeenCalledTimes(5);
  expect(states.at(-1)).toMatchObject({ stage: 'pending' });
  expect(states.at(-1)?.stage).not.toBe('pro');
  flow.dispose();
});

it('grants the active return state only for a matching LIVE paid status', async () => {
  const harness = authHarness();
  const states: Record<string, unknown>[] = [];
  const status = {
    spaceID: selection.spaceID,
    serviceID: 'datatug',
    planID: selection.planID,
    mode: 'live',
    sessionID: 'cs_live_123',
    status: 'complete',
    providerAmountTotal: 13930,
    accessStatus: 'active',
  };
  expect(
    validSpaceServiceStatus(status, {
      spaceID: selection.spaceID,
      sessionID: 'cs_live_123',
      mode: 'live',
    }),
  ).toBe(true);
  expect(
    validSpaceServiceStatus(
      { ...status, mode: 'test' },
      {
        spaceID: selection.spaceID,
        sessionID: 'cs_live_123',
        mode: 'live',
      },
    ),
  ).toBe(false);
  const flow = createReturnFlow({
    auth: harness.auth as never,
    api: { serviceStatus: vi.fn().mockResolvedValue(status) } as never,
    mode: 'live',
    sessionId: 'cs_live_123',
    serviceScope: { spaceID: selection.spaceID, mode: 'live' },
    wait: async () => undefined,
    render: (state) => states.push(state),
  });
  flow.start();
  harness.emit(user);
  await flush();
  expect(states.at(-1)).toMatchObject({
    stage: 'business-active',
    spaceID: selection.spaceID,
  });
  flow.dispose();
});

it('shows native TEST active access only for the matching Space, service, mode and session', async () => {
  const status = {
    spaceID: selection.spaceID,
    serviceID: 'datatug',
    planID: selection.planID,
    mode: 'test',
    sessionID: 'cs_test_123',
    status: 'complete',
    providerAmountTotal: 13930,
    accessStatus: 'active',
  };
  for (const [candidate, expected] of [
    [status, 'business-active'],
    [{ ...status, accessStatus: 'pending_reconciliation' }, 'test-complete'],
    [{ ...status, serviceID: 'other' }, 'error'],
    [{ ...status, spaceID: 'other' }, 'error'],
    [{ ...status, sessionID: 'cs_test_other' }, 'error'],
    [{ ...status, mode: 'live' }, 'error'],
  ] as const) {
    const harness = authHarness();
    const states: Record<string, unknown>[] = [];
    const flow = createReturnFlow({
      auth: harness.auth as never,
      api: { serviceStatus: vi.fn().mockResolvedValue(candidate) } as never,
      mode: 'test',
      sessionId: 'cs_test_123',
      serviceScope: { spaceID: selection.spaceID, mode: 'test' },
      wait: async () => undefined,
      render: (state) => states.push(state),
    });
    flow.start();
    harness.emit(user);
    await flush();
    expect(states.at(-1)?.stage).toBe(expected);
    flow.dispose();
  }
});

it('shows a matching ended TEST service without implying active access', async () => {
  const harness = authHarness();
  const states: Record<string, unknown>[] = [];
  const status = {
    spaceID: selection.spaceID,
    serviceID: 'datatug',
    planID: selection.planID,
    mode: 'test',
    sessionID: 'cs_test_123',
    status: 'complete',
    providerAmountTotal: 13930,
    accessStatus: 'ended',
  };
  const flow = createReturnFlow({
    auth: harness.auth as never,
    api: { serviceStatus: vi.fn().mockResolvedValue(status) } as never,
    mode: 'test',
    sessionId: 'cs_test_123',
    serviceScope: { spaceID: selection.spaceID, mode: 'test' },
    render: (state) => states.push(state),
  });
  flow.start();
  harness.emit(user);
  await flush();
  expect(states.at(-1)?.stage).toBe('business-ended');
  flow.dispose();
});

it('keeps ended and unverified LIVE access out of the active state', async () => {
  for (const accessStatus of ['ended', 'pending_reconciliation']) {
    const harness = authHarness();
    const states: Record<string, unknown>[] = [];
    const status = {
      spaceID: selection.spaceID,
      serviceID: 'datatug',
      planID: selection.planID,
      mode: 'live',
      sessionID: 'cs_live_123',
      status: 'complete',
      providerAmountTotal: 13930,
      accessStatus,
    };
    const flow = createReturnFlow({
      auth: harness.auth as never,
      api: { serviceStatus: vi.fn().mockResolvedValue(status) } as never,
      mode: 'live',
      sessionId: 'cs_live_123',
      serviceScope: { spaceID: selection.spaceID, mode: 'live' },
      wait: async () => undefined,
      render: (state) => states.push(state),
    });
    flow.start();
    harness.emit(user);
    await flush();
    expect(states.at(-1)?.stage).toBe(
      accessStatus === 'ended' ? 'business-ended' : 'pending',
    );
    expect(states.at(-1)?.stage).not.toBe('business-active');
    flow.dispose();
  }
});
