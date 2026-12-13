import assert from 'node:assert/strict';
import test from 'node:test';
import {
  selection,
  returnSelection,
  checkoutChoice,
  pricingReturnUrl,
} from '../apps/datatug-app/src/app/checkout/checkout-config.mjs';
import {
  CheckoutError,
  checkoutApi,
  checkoutUrlOf,
  discountDescription,
  validCheckoutUrl,
  validQuote,
  validSpaceServiceQuote,
} from '../apps/datatug-app/src/app/checkout/checkout-api.mjs';
import {
  createCheckoutFlow,
  createReturnFlow,
  errorMessage,
} from '../apps/datatug-app/src/app/checkout/checkout-flow.mjs';

const flush = () => new Promise((resolve) => setImmediate(resolve));
const serverConfig = {
  site: 'datatug',
  mode: 'test',
  plans: [
    {
      id: 'datatug-pro-monthly',
      accountRequired: true,
      accountKind: 'personal',
      taxIncluded: true,
    },
  ],
};
const quote = (overrides = {}) => ({
  sessionId: 'cs_test_one',
  url: 'https://checkout.stripe.com/c/setup/cs_test_one',
  mode: 'test',
  accountId: 'personal-buyer',
  accountKind: 'personal',
  amount: { currency: 'eur', list: 1900, due: 950, taxIncluded: true },
  appliedDiscount: {
    kind: 'invitation',
    percentOff: 50,
    duration: 'repeating',
    durationMonths: 12,
  },
  offer: {
    id: 'launch',
    applied: false,
    reserved: true,
    percentOff: 30,
    duration: 'forever',
    left: 4,
  },
  ...overrides,
});

function fakeAuth() {
  let callback;
  return {
    observe(fn) {
      callback = fn;
      return () => {
        callback = null;
      };
    },
    emit(user) {
      callback?.(user);
    },
    token: async () => 'test-token',
    signIn: async () => {},
    signOut: async () => {},
  };
}

test('hosted Checkout URL validation accepts only https://checkout.stripe.com paths', () => {
  assert.equal(
    validCheckoutUrl('https://checkout.stripe.com/c/setup/cs_test_123'),
    true,
  );
  const hostedSetup =
    'https://checkout.stripe.com/g/pay/cs_test_hosted#fixture';
  assert.equal(
    checkoutUrlOf({ url: hostedSetup, checkoutUrl: hostedSetup }),
    hostedSetup,
  );
  assert.equal(
    checkoutUrlOf({
      checkoutUrl: 'https://checkout.stripe.com/c/setup/cs_live_456',
    }),
    'https://checkout.stripe.com/c/setup/cs_live_456',
  );
  for (const bad of [
    '',
    'http://checkout.stripe.com/c/setup/cs_test_123',
    'https://checkout.stripe.com/',
    'https://checkout.stripe.com.evil.invalid/c/setup/cs_test_123',
    'https://user@checkout.stripe.com/c/setup/cs_test_123',
    'javascript:alert(1)',
  ]) {
    assert.equal(validCheckoutUrl(bad), false, bad);
  }
  assert.equal(
    checkoutUrlOf({
      url: 'https://evil.invalid/x',
      checkoutUrl: 'https://checkout.stripe.com/c/setup/cs_test_123',
    }),
    null,
  );
  assert.equal(
    checkoutUrlOf({
      url: 'https://checkout.stripe.com/c/setup/cs_test_1',
      checkoutUrl: 'https://checkout.stripe.com/c/setup/cs_test_2',
    }),
    null,
  );
});

test('Business quotes validate full and launch prices, claims and expiry in TEST and LIVE', () => {
  for (const mode of ['test', 'live']) {
    for (const plan of [
      {
        planID: 'datatug-business-usage-monthly',
        list: 19900,
        due: 13930,
        interval: 'month',
      },
      {
        planID: 'datatug-business-usage-annual',
        list: 199000,
        due: 139300,
        interval: 'year',
      },
    ]) {
      const sel = {
        spaceID: 'datatug-business-space',
        planID: plan.planID,
        mode,
      };
      const businessQuote = {
        quoteID: 'business-quote',
        spaceID: sel.spaceID,
        serviceID: 'datatug',
        planID: plan.planID,
        mode,
        accountKind: 'organisation',
        amount: {
          currency: 'eur',
          list: plan.list,
          due: plan.due,
          taxIncluded: true,
        },
        quantity: 1,
        period: { interval: plan.interval, count: 1 },
        appliedDiscount: { kind: 'launch', percentOff: 30 },
        expiresAtUTC: new Date(Date.now() + 60_000).toISOString(),
        claimed: false,
      };

      assert.equal(
        validSpaceServiceQuote(businessQuote, sel),
        true,
        `${mode} ${plan.interval} launch quote`,
      );
      assert.equal(
        validSpaceServiceQuote(
          {
            ...businessQuote,
            appliedDiscount: { kind: 'launch', percentOff: 20 },
          },
          sel,
        ),
        false,
      );
      const regular = {
        ...businessQuote,
        appliedDiscount: { kind: 'none', percentOff: 0 },
        amount: { ...businessQuote.amount, due: plan.list },
      };
      assert.equal(validSpaceServiceQuote(regular, sel), true);
      for (const candidate of [regular, businessQuote]) {
        for (const due of [candidate.amount.due + 1, 7000, 1]) {
          assert.equal(
            validSpaceServiceQuote(
              { ...candidate, amount: { ...candidate.amount, due } },
              sel,
            ),
            false,
            `${mode} ${plan.interval} ${candidate.appliedDiscount.kind}: ${due}`,
          );
        }
        const expired = { ...candidate, expiresAtUTC: '2020-01-01T00:00:00Z' };
        assert.equal(validSpaceServiceQuote(expired, sel), false);
        assert.equal(
          validSpaceServiceQuote({ ...expired, claimed: true }, sel),
          true,
        );
        assert.equal(
          validSpaceServiceQuote(
            { ...candidate, mode: mode === 'test' ? 'live' : 'test' },
            sel,
          ),
          false,
        );
      }
    }
  }
});

test('Business selection and 503 coming_soon render coming-soon without redirecting or failing', async () => {
  const auth = fakeAuth();
  const states = [];
  let apiCalls = 0;
  let redirects = 0;
  const businessFlow = createCheckoutFlow({
    auth,
    mode: 'test',
    selection: {
      plan: 'datatug-business-usage-monthly',
      period: 'monthly',
      kind: 'business',
    },
    api: {
      config: async () => {
        apiCalls++;
        return serverConfig;
      },
      session: async () => {
        apiCalls++;
        return quote();
      },
    },
    redirect: () => {
      redirects++;
    },
    render: (state) => states.push(state),
  });
  businessFlow.start();
  auth.emit({ id: 'buyer' });
  await flush();
  assert.equal(states.at(-1).stage, 'coming-soon');
  assert.equal(states.at(-1).code, 'coming_soon');
  assert.match(states.at(-1).message, /coming soon/i);
  assert.equal(apiCalls, 0);
  assert.equal(redirects, 0);
  businessFlow.dispose();

  const auth503 = fakeAuth();
  const states503 = [];
  const backend503Flow = createCheckoutFlow({
    auth: auth503,
    mode: 'test',
    selection: selection('?plan=pro&period=monthly'),
    api: {
      config: async () => serverConfig,
      session: async () => {
        throw new CheckoutError('coming_soon', 503);
      },
    },
    redirect: () => {
      assert.fail('coming_soon must never redirect');
    },
    render: (state) => states503.push(state),
  });
  backend503Flow.start();
  auth503.emit({ id: 'buyer' });
  await flush();
  assert.equal(states503.at(-1).stage, 'coming-soon');
  assert.equal(states503.at(-1).status, 503);
  assert.equal(
    errorMessage(new CheckoutError('coming_soon', 503)),
    'DataTug Business is coming soon.',
  );
  backend503Flow.dispose();
});

test('already subscribed and admin-denied errors explain the reason without redirecting', async () => {
  for (const [code, expected] of [
    ['already_subscribed', /already have Pro for your personal space/],
    ['not_account_admin', /owner or admin role/],
  ]) {
    const auth = fakeAuth();
    const states = [];
    const flow = createCheckoutFlow({
      auth,
      mode: 'test',
      selection: selection('?plan=pro&period=monthly'),
      api: {
        config: async () => serverConfig,
        session: async () => {
          throw new CheckoutError(
            code,
            code === 'not_account_admin' ? 403 : 409,
          );
        },
      },
      redirect: () => {
        assert.fail('a denied purchase must never redirect');
      },
      render: (state) => states.push(state),
    });
    flow.start();
    auth.emit({ id: 'buyer' });
    await flush();
    assert.match(states.at(-1).message, expected);
    assert.equal(states.at(-1).stage, 'error');
    flow.dispose();
  }
});

test('quote display faithfully describes invitation continuation and validates hosted URL and money', () => {
  assert.equal(validQuote(quote(), 'test'), true);
  assert.equal(
    validQuote(
      quote({
        url: undefined,
        checkoutUrl: 'https://checkout.stripe.com/c/setup/cs_test_one',
      }),
      'test',
    ),
    true,
  );
  assert.match(
    discountDescription(quote()),
    /50% invitation discount for 12 months; then 30% launch discount/,
  );
  assert.doesNotMatch(
    discountDescription(
      quote({ offer: { ...quote().offer, reserved: false } }),
    ),
    /then 30%/,
  );
  assert.match(
    discountDescription(
      quote({
        appliedDiscount: {
          kind: 'launch',
          percentOff: 30,
          duration: 'forever',
        },
        offer: { ...quote().offer, applied: true, reserved: false },
      }),
    ),
    /launch discount for life/,
  );
  assert.equal(
    discountDescription(
      quote({ appliedDiscount: { kind: 'none', percentOff: 0 }, offer: null }),
    ),
    'List price',
  );
  assert.equal(
    validQuote(quote({ amount: { ...quote().amount, due: 2000 } }), 'test'),
    false,
  );
  assert.equal(validQuote(quote({ mode: 'live' }), 'test'), false);
  assert.equal(validQuote(quote({ accountId: '' }), 'test'), false);
  assert.equal(validQuote(quote({ url: '' }), 'test'), false);
  assert.equal(
    validQuote(quote({ url: 'https://evil.invalid/checkout' }), 'test'),
    false,
  );
});

test('request adapter uses the host checkout routes and fixed buyer payload without leaking the bearer', async () => {
  const seen = [];
  const api = checkoutApi(
    { apiOrigin: 'https://api.example.invalid', mode: 'test' },
    { token: async () => 'only-in-header' },
    async (url, options) => {
      seen.push({ url: String(url), options });
      return { ok: true, json: async () => quote(), headers: new Headers() };
    },
  );
  await api.config();
  await api.session('datatug-pro-monthly');
  await api.status('cs_test_one');
  assert.deepEqual(
    seen.map(({ url, options }) => [url, options.method ?? 'GET']),
    [
      [
        'https://api.example.invalid/v0/checkout/config?site=datatug&mode=test',
        'GET',
      ],
      ['https://api.example.invalid/v0/checkout/session', 'POST'],
      [
        'https://api.example.invalid/v0/checkout/session-status?site=datatug&mode=test&session_id=cs_test_one',
        'GET',
      ],
    ],
  );
  assert.deepEqual(JSON.parse(seen[1].options.body), {
    site: 'datatug',
    plan: 'datatug-pro-monthly',
    mode: 'test',
  });
  assert.equal(seen[0].options.headers.Authorization, undefined);
  for (const item of seen) {
    if (item !== seen[0])
      assert.equal(item.options.headers.Authorization, 'Bearer only-in-header');
    assert.equal(item.options.cache, 'no-store');
    assert.equal(item.options.credentials, 'omit');
    assert.doesNotMatch(item.url + (item.options.body ?? ''), /only-in-header/);
  }
  const split = checkoutApi(
    {
      apiOrigin: 'https://api.example.invalid',
      planApiOrigin: 'https://plan.example.invalid',
      mode: 'test',
    },
    { token: async () => 'only-in-header' },
    async (url) => ({
      ok: true,
      json: async () => ({ at: String(url) }),
      headers: new Headers(),
    }),
  );
  assert.equal(
    (await split.plan()).at,
    'https://plan.example.invalid/v0/datatug/plan',
  );
});

test('one signed-in buyer sees frozen quote, acknowledgement redirects to hosted Stripe Checkout once, sign-out clears it', async () => {
  const auth = fakeAuth();
  const states = [];
  const redirected = [];
  const flow = createCheckoutFlow({
    auth,
    api: { config: async () => serverConfig, session: async () => quote() },
    redirect: (url) => {
      redirected.push(url);
    },
    selection: selection('?plan=pro&period=monthly'),
    mode: 'test',
    render: (state) => states.push(state),
  });
  flow.start();
  auth.emit(null);
  assert.equal(states.at(-1).stage, 'sign-in');
  auth.emit({ id: 'buyer', email: 'buyer@example.invalid' });
  await flush();
  assert.equal(states.at(-1).stage, 'quote');
  assert.equal(states.at(-1).quote.due, '€9.50');
  const hasCheckoutHost = (value) => {
    if (typeof value === 'string') {
      const urls = value.match(/https?:\/\/\S+/g) ?? [];
      return urls.some((candidate) => {
        try {
          return new URL(candidate).hostname === 'checkout.stripe.com';
        } catch {
          return false;
        }
      });
    }
    if (Array.isArray(value)) return value.some(hasCheckoutHost);
    if (value && typeof value === 'object')
      return Object.values(value).some(hasCheckoutHost);
    return false;
  };
  assert.equal(hasCheckoutHost(states), false);
  await flow.acknowledge();
  await flow.acknowledge();
  assert.deepEqual(redirected, [
    'https://checkout.stripe.com/c/setup/cs_test_one',
  ]);
  assert.equal(states.at(-1).stage, 'redirecting');
  auth.emit(null);
  assert.equal(states.at(-1).stage, 'sign-in');
  await flow.acknowledge();
  assert.equal(redirected.length, 1);
  flow.dispose();
});

test('redirect failure renders a safe retry error without leaking internals and allows retrying', async () => {
  const auth = fakeAuth();
  const states = [];
  let attempts = 0;
  const flow = createCheckoutFlow({
    auth,
    api: { config: async () => serverConfig, session: async () => quote() },
    redirect: async () => {
      if (++attempts === 1) throw new Error('private redirect failure');
    },
    selection: selection('?plan=pro&period=monthly'),
    mode: 'test',
    render: (state) => states.push(state),
  });
  flow.start();
  auth.emit({ id: 'buyer' });
  await flush();
  const displayed = states.at(-1).quote;
  assert.equal(displayed.interval, 'month');
  assert.equal(displayed.mode, 'test');
  assert.equal(displayed.taxIncluded, true);
  assert.equal(displayed.due, '€9.50');
  assert.equal(displayed.renewal, '€13.30');
  await flow.acknowledge();
  assert.equal(states.at(-1).stage, 'error');
  assert.equal(
    states.at(-1).message,
    'Could not open the hosted payment page. Retry this same selection.',
  );
  assert.doesNotMatch(JSON.stringify(states), /private redirect failure/);
  await flow.acknowledge();
  for (const stage of states.filter((s) =>
    ['redirecting', 'error'].includes(s.stage),
  ))
    assert.deepEqual(stage.quote, displayed);
  assert.equal(attempts, 2);
  assert.equal(states.at(-1).stage, 'redirecting');
  flow.dispose();
});

test('stale session response after buyer changes cannot render or redirect old buyer quote', async () => {
  const auth = fakeAuth();
  let release;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  const states = [];
  let redirects = 0;
  const flow = createCheckoutFlow({
    auth,
    api: { config: async () => serverConfig, session: async () => pending },
    redirect: () => {
      redirects++;
    },
    selection: selection('?plan=pro&period=monthly'),
    mode: 'test',
    render: (state) => states.push(state),
  });
  flow.start();
  auth.emit({ id: 'first', email: 'first@example.invalid' });
  await flush();
  auth.emit(null);
  release(quote());
  await flush();
  assert.equal(states.at(-1).stage, 'sign-in');
  assert.equal(
    states.some((state) => state.stage === 'quote'),
    false,
  );
  await flow.acknowledge();
  assert.equal(redirects, 0);
  flow.dispose();
});

test('test return never claims live Pro; both test and live require invoice.paid readiness', async () => {
  const auth = fakeAuth();
  const stages = [];
  let planCalls = 0;
  let testPolls = 0;
  const api = {
    status: async () => ({
      status: 'complete',
      mode: 'test',
      plan: 'datatug-pro-monthly',
      ready: ++testPolls > 1,
    }),
    plan: async () => {
      planCalls++;
      return {
        payer: 'personal',
        accountId: 'personal-buyer',
        plan: 'pro',
        effectivePlan: 'pro',
        status: 'active',
      };
    },
  };
  const testFlow = createReturnFlow({
    auth,
    api,
    mode: 'test',
    sessionId: 'cs_test_one',
    wait: async () => {},
    render: (state) => stages.push(state.stage),
  });
  testFlow.start();
  auth.emit({ id: 'buyer', email: 'buyer@example.invalid' });
  await flush();
  assert.equal(testPolls, 2);
  assert.equal(stages.at(-1), 'test');
  assert.equal(stages.includes('pro'), false);
  assert.equal(planCalls, 0);
  testFlow.dispose();

  const liveAuth = fakeAuth();
  const liveStages = [];
  const liveFlow = createReturnFlow({
    auth: liveAuth,
    api: {
      status: async () => ({
        status: 'complete',
        mode: 'live',
        plan: 'datatug-pro-monthly',
        ready: true,
      }),
      plan: async () => {
        planCalls++;
        return {
          payer: 'personal',
          accountId: 'personal-buyer',
          plan: 'pro',
          effectivePlan: 'pro',
          status: 'active',
        };
      },
    },
    mode: 'live',
    sessionId: 'cs_live_one',
    render: (state) => liveStages.push(state.stage),
  });
  liveFlow.start();
  liveAuth.emit({ id: 'buyer', email: 'buyer@example.invalid' });
  await flush();
  assert.equal(liveStages.at(-1), 'pro');
  assert.equal(planCalls, 0);
  liveFlow.dispose();
});

test('test return only calls a completed and ready Pro session a test checkout', async () => {
  for (const status of [
    { status: 'open', mode: 'test', plan: 'datatug-pro-monthly', ready: true },
    {
      status: 'expired',
      mode: 'test',
      plan: 'datatug-pro-monthly',
      ready: true,
    },
    {
      status: 'complete',
      mode: 'test',
      plan: 'datatug-pro-monthly',
      ready: false,
    },
    {
      status: 'complete',
      mode: 'test',
      plan: 'datatug-team-monthly',
      ready: true,
    },
  ]) {
    const auth = fakeAuth();
    const stages = [];
    const flow = createReturnFlow({
      auth,
      api: { status: async () => status },
      mode: 'test',
      sessionId: 'cs_test_one',
      render: (state) => stages.push(state.stage),
      wait: async () => {},
    });
    flow.start();
    auth.emit({ id: 'buyer', email: 'buyer@example.invalid' });
    await flush();
    assert.equal(stages.includes('test'), false);
    assert.equal(
      stages.at(-1),
      status.plan === 'datatug-team-monthly' ? 'error' : 'pending',
    );
    flow.dispose();
  }
});

test('refused or failed Pro payment stops polling immediately with a clear error', async () => {
  for (const statusValue of ['failed', 'refused']) {
    const auth = fakeAuth();
    const states = [];
    let calls = 0;
    const flow = createReturnFlow({
      auth,
      api: {
        status: async () => {
          calls++;
          return {
            status: statusValue,
            mode: 'live',
            plan: 'datatug-pro-monthly',
            ready: false,
          };
        },
      },
      mode: 'live',
      sessionId: 'cs_live_refused',
      wait: async () => {},
      render: (state) => states.push(state),
    });
    flow.start();
    auth.emit({ id: 'buyer' });
    await flush();
    assert.equal(calls, 1);
    assert.equal(states.at(-1).stage, 'error');
    assert.match(states.at(-1).message, /could not be completed/i);
    flow.dispose();
  }
});

test('a completed later purchase cannot become ready from an older Pro plan', async () => {
  const auth = fakeAuth();
  const states = [];
  let reads = 0;
  let planReads = 0;
  const flow = createReturnFlow({
    auth,
    api: {
      status: async () => {
        reads++;
        return {
          status: 'complete',
          mode: 'live',
          plan: 'datatug-pro-monthly',
          ready: false,
        };
      },
      plan: async () => {
        planReads++;
        return {
          payer: 'personal',
          accountId: 'personal-buyer',
          plan: 'pro',
          effectivePlan: 'pro',
          status: 'active',
        };
      },
    },
    mode: 'live',
    sessionId: 'cs_live_later',
    render: (state) => states.push(state),
    wait: async () => {},
  });
  flow.start();
  auth.emit({ id: 'buyer', email: 'buyer@example.invalid' });
  await flush();
  assert.equal(reads, 5);
  assert.equal(states.at(-1).stage, 'pending');
  assert.match(states.at(-1).message, /Card saved/i);
  assert.equal(
    states.some((s) => s.stage === 'pro'),
    false,
  );
  assert.equal(planReads, 0);
  flow.dispose();
});

test('return polls one authenticated session until literal readiness and never trusts absent or string readiness', async () => {
  for (const sequence of [
    [undefined, null, 'true', false, true],
    [false, false, false, false, false],
  ]) {
    const auth = fakeAuth();
    const stages = [];
    const ids = [];
    const waits = [];
    const flow = createReturnFlow({
      auth,
      api: {
        status: async (id) => {
          ids.push(id);
          return {
            status: 'complete',
            mode: 'live',
            plan: 'datatug-pro-annual',
            ready: sequence[ids.length - 1],
          };
        },
      },
      mode: 'live',
      sessionId: 'cs_live_same',
      render: (state) => stages.push(state.stage),
      wait: async (ms) => {
        waits.push(ms);
      },
    });
    flow.start();
    auth.emit({ id: 'buyer', email: 'buyer@example.invalid' });
    await flush();
    assert.deepEqual(ids, Array(5).fill('cs_live_same'));
    assert.deepEqual(waits, Array(4).fill(2000));
    assert.equal(stages.at(-1), sequence.at(-1) === true ? 'pro' : 'pending');
    flow.dispose();
  }
});

test('return invalidates a delayed ready response on sign-out or disposal', async () => {
  for (const cancel of ['sign-out', 'dispose']) {
    const auth = fakeAuth();
    const stages = [];
    let release;
    const pending = new Promise((resolve) => {
      release = resolve;
    });
    const flow = createReturnFlow({
      auth,
      api: { status: async () => pending },
      mode: 'live',
      sessionId: 'cs_live_old',
      render: (state) => stages.push(state.stage),
    });
    flow.start();
    auth.emit({ id: 'old', email: 'old@example.invalid' });
    await flush();
    if (cancel === 'sign-out') auth.emit(null);
    else flow.dispose();
    release({
      status: 'complete',
      mode: 'live',
      plan: 'datatug-pro-monthly',
      ready: true,
    });
    await flush();
    assert.equal(stages.includes('pro'), false);
    if (cancel === 'sign-out') assert.equal(stages.at(-1), 'sign-in');
    flow.dispose();
  }
});

test('return refuses wrong mode or plan and never promotes an incomplete session', async () => {
  for (const status of [
    {
      status: 'complete',
      mode: 'test',
      plan: 'datatug-pro-monthly',
      ready: true,
    },
    {
      status: 'complete',
      mode: 'live',
      plan: 'datatug-team-monthly',
      ready: true,
    },
    { status: 'open', mode: 'live', plan: 'datatug-pro-monthly', ready: true },
  ]) {
    const auth = fakeAuth();
    const stages = [];
    let calls = 0;
    const flow = createReturnFlow({
      auth,
      api: {
        status: async () => {
          calls++;
          return status;
        },
      },
      mode: 'live',
      sessionId: 'cs_live_one',
      render: (state) => stages.push(state.stage),
      wait: async () => {},
    });
    flow.start();
    auth.emit({ id: 'buyer', email: 'buyer@example.invalid' });
    await flush();
    assert.equal(stages.includes('pro'), false);
    assert.equal(stages.at(-1), status.status === 'open' ? 'pending' : 'error');
    assert.equal(calls, status.status === 'open' ? 5 : 1);
    flow.dispose();
  }
});

test('retryable API errors respect server Retry-After and use a safe fallback when absent or invalid', async () => {
  for (const [header, expected] of [
    [null, 5000],
    ['', 5000],
    ['invalid', 5000],
    ['-1', 5000],
    ['60', 60_000],
    ['3600', 3_600_000],
    ['999999999999', 2_147_483_647],
  ]) {
    const api = checkoutApi(
      { apiOrigin: 'https://api.example.invalid', mode: 'test' },
      { token: async () => 'token' },
      async () => ({
        ok: false,
        status: 409,
        json: async () => ({ code: 'offer_busy' }),
        headers: new Headers(header === null ? {} : { 'Retry-After': header }),
      }),
    );
    await assert.rejects(
      api.session('datatug-pro-monthly'),
      (error) =>
        error instanceof CheckoutError &&
        error.code === 'offer_busy' &&
        error.retryAfter === expected,
    );
  }
  const future = new Date(Date.now() + 120_000).toUTCString();
  const api = checkoutApi(
    { apiOrigin: 'https://api.example.invalid', mode: 'test' },
    { token: async () => 'token' },
    async () => ({
      ok: false,
      status: 409,
      json: async () => ({ code: 'checkout_resolving' }),
      headers: new Headers({ 'Retry-After': future }),
    }),
  );
  await assert.rejects(
    api.session('datatug-pro-monthly'),
    (error) =>
      error instanceof CheckoutError &&
      error.retryAfter >= 118_000 &&
      error.retryAfter <= 120_000,
  );
});

test('completed existing purchase exposes only a validated session lookup', async () => {
  const auth = fakeAuth();
  const states = [];
  const api = {
    config: async () => serverConfig,
    session: async () => {
      throw new CheckoutError('already_subscribed', 409, null, 'cs_test_prior');
    },
  };
  const flow = createCheckoutFlow({
    auth,
    api,
    redirect: () => {
      throw new Error('must not redirect');
    },
    selection: selection('?plan=pro&period=monthly'),
    mode: 'test',
    render: (state) => states.push(state),
  });
  flow.start();
  auth.emit({ id: 'buyer', email: 'buyer@example.invalid' });
  await flush();
  assert.equal(states.at(-1).code, 'already_subscribed');
  assert.equal(states.at(-1).existingSession, 'cs_test_prior');
  flow.dispose();
  assert.equal(
    new CheckoutError('already_subscribed', 409, null, 'cs_test_x/path')
      .sessionId,
    null,
  );
});

test('expired authentication offers sign-in again and retries the same Pro selection', async () => {
  const auth = fakeAuth();
  const states = [];
  let calls = 0;
  const flow = createCheckoutFlow({
    auth,
    api: {
      config: async () => serverConfig,
      session: async () => {
        calls++;
        if (calls === 1) throw new CheckoutError('unauthorized', 401);
        return quote();
      },
    },
    redirect: () => {
      throw new Error('must not redirect');
    },
    selection: selection('?plan=pro&period=monthly'),
    mode: 'test',
    render: (state) => states.push(state),
  });
  flow.start();
  auth.emit({ id: 'buyer', email: 'buyer@example.invalid' });
  await flush();
  assert.equal(states.at(-1).status, 401);
  assert.equal(states.at(-1).stage, 'error');
  await flow.signIn();
  assert.equal(calls, 2);
  assert.equal(states.at(-1).stage, 'quote');
  flow.dispose();
});

test('unknown, foreign and pending return cannot claim Pro, with bounded polling and manual retry', async () => {
  const auth = fakeAuth();
  const states = [];
  let reads = 0;
  const flow = createReturnFlow({
    auth,
    api: {
      status: async () => {
        reads++;
        return {
          status: 'complete',
          mode: 'live',
          plan: 'datatug-pro-monthly',
          ready: 'true',
        };
      },
    },
    mode: 'live',
    sessionId: 'cs_live_one',
    render: (state) => states.push(state.stage),
    wait: async () => {},
  });
  flow.start();
  auth.emit({ id: 'buyer', email: 'buyer@example.invalid' });
  await flush();
  assert.equal(reads, 5);
  assert.equal(states.at(-1), 'pending');
  assert.equal(states.includes('pro'), false);
  flow.dispose();

  const foreignAuth = fakeAuth();
  const foreign = createReturnFlow({
    auth: foreignAuth,
    api: {
      status: async () => {
        throw new CheckoutError('not_found', 404);
      },
    },
    mode: 'live',
    sessionId: 'cs_live_foreign',
    render: (state) => states.push(state.stage),
  });
  foreign.start();
  foreignAuth.emit({ id: 'foreign', email: 'foreign@example.invalid' });
  await flush();
  assert.equal(states.at(-1), 'error');
  assert.equal(states.includes('pro'), false);
  foreign.dispose();
});

test('Business return handles 503 coming_soon gracefully without error stage', async () => {
  const auth = fakeAuth();
  const states = [];
  const flow = createReturnFlow({
    auth,
    api: {
      serviceStatus: async () => {
        throw new CheckoutError('coming_soon', 503);
      },
    },
    mode: 'live',
    sessionId: 'cs_live_business',
    serviceScope: { spaceID: 'space_1', mode: 'live' },
    render: (state) => states.push(state),
  });
  flow.start();
  auth.emit({ id: 'buyer' });
  await flush();
  assert.equal(states.at(-1).stage, 'coming-soon');
  assert.equal(states.at(-1).code, 'coming_soon');
  assert.equal(states.at(-1).status, 503);
  flow.dispose();
});

test('Business return waits for reconciliation, then offers resumable post-payment setup', async () => {
  const auth = fakeAuth();
  const states = [];
  let calls = 0;
  const purchase = { accountId: 'billing-a', paid: true, setupRequired: true };
  const flow = createReturnFlow({
    auth,
    api: {
      status: async () => ({
        mode: 'test',
        plan: 'datatug-business-usage-annual',
        status: 'complete',
        ready: ++calls > 1,
        purchase: calls > 1 ? purchase : undefined,
      }),
    },
    mode: 'test',
    sessionId: 'cs_test_paid',
    wait: async () => {},
    render: (state) => states.push(state),
  });
  flow.start();
  auth.emit({ id: 'buyer' });
  await flush();
  assert.equal(calls, 2);
  assert.equal(states.at(-1).stage, 'setup');
  assert.deepEqual(states.at(-1).purchase, purchase);
  flow.dispose();
});

test('expired Business payment returns a recovery message without provisioning or another session', async () => {
  const auth = fakeAuth();
  const states = [];
  let reads = 0;
  const flow = createReturnFlow({
    auth,
    api: {
      status: async () => {
        reads++;
        return {
          mode: 'test',
          plan: 'datatug-business-usage-monthly',
          status: 'expired',
          ready: false,
        };
      },
    },
    mode: 'test',
    sessionId: 'cs_test_expired',
    wait: async () => {},
    render: (state) => states.push(state),
  });
  flow.start();
  auth.emit({ id: 'buyer' });
  await flush();
  assert.equal(reads, 1);
  assert.equal(states.at(-1).stage, 'pending');
  assert.match(states.at(-1).message, /session expired/);
  flow.dispose();
});

test('checkout config helpers keep canonical return paths and selection validation', () => {
  assert.deepEqual(returnSelection('?mode=live&session_id=cs_live_1'), {
    mode: 'live',
    sessionId: 'cs_live_1',
  });
  assert.deepEqual(checkoutChoice('?checkout=test'), { test: true });
  assert.equal(
    pricingReturnUrl('yearly', 'test'),
    '/pricing/?period=yearly&checkout=test',
  );
});

test('renewal terms distinguish permanent and temporary discounts', async () => {
  const { renewalTerms } =
    await import('../apps/datatug-app/src/app/checkout/checkout-flow.mjs');
  const amount = { list: 19900, due: 13930 };
  assert.deepEqual(
    renewalTerms({
      amount,
      appliedDiscount: { kind: 'launch', percentOff: 30 },
    }),
    { renewal: '€139.30', invitationMonths: undefined },
  );
  assert.deepEqual(
    renewalTerms({
      amount,
      appliedDiscount: {
        kind: 'invitation',
        percentOff: 30,
        durationMonths: 3,
      },
    }),
    { renewal: '€199.00', invitationMonths: 3 },
  );
  assert.deepEqual(
    renewalTerms({
      amount,
      appliedDiscount: {
        kind: 'invitation',
        percentOff: 30,
        durationMonths: 3,
      },
      offer: { reserved: true, percentOff: 30 },
    }),
    { renewal: '€139.30', invitationMonths: 3 },
  );
});
