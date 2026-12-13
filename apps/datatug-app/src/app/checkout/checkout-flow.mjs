import {
  CheckoutError,
  checkoutUrlOf,
  discountDescription,
  validCheckoutUrl,
  validQuote,
  validSpaceServiceStatus,
} from './checkout-api.mjs';

export function money(cents) {
  return new Intl.NumberFormat('en-IE', {
    style: 'currency',
    currency: 'EUR',
  }).format(cents / 100);
}

export function renewalTerms(quote) {
  const d = quote.appliedDiscount;
  const laterPercent =
    d.kind === 'invitation'
      ? quote.offer?.reserved
        ? quote.offer.percentOff
        : 0
      : d.percentOff;
  return {
    renewal: money(
      d.kind === 'invitation'
        ? Math.round((quote.amount.list * (100 - laterPercent)) / 100)
        : quote.amount.due,
    ),
    invitationMonths: d.kind === 'invitation' ? d.durationMonths : undefined,
  };
}

function priceSummary(quote) {
  return {
    ...renewalTerms(quote),
    list: money(quote.amount.list),
    due: money(quote.amount.due),
    discountAmount: money(quote.amount.list - quote.amount.due),
    discount: discountDescription(quote),
    interval: quote.period?.interval,
    claimed: quote.claimed,
  };
}

export function errorMessage(error, kind) {
  const code = error instanceof CheckoutError ? error.code : '';
  if (code === 'coming_soon') return 'DataTug Business is coming soon.';
  if (error instanceof CheckoutError && error.status === 401)
    return 'Please sign in again to continue.';
  if (code === 'checkout_resolving')
    return 'Your previous checkout is still being checked. Retry this same selection in a moment.';
  if (code === 'offer_busy')
    return 'Launch offer places are being checked. Please wait, then retry.';
  if (code === 'already_subscribed')
    return kind === 'business'
      ? 'This business space already has a DataTug subscription or a checkout in progress. Check the existing purchase or return to pricing to buy for another space.'
      : 'You already have Pro for your personal space. Manage that subscription from your account.';
  if (code === 'space_admin_required' || code === 'not_account_admin')
    return 'You need an owner or admin role for this Space to continue.';
  if (code === 'test_buyer_not_eligible')
    return 'This TEST checkout is not available for this account.';
  if (code === 'already_active')
    return 'DataTug Business is already active for this Space.';
  if (code === 'checkout_reconciliation_required')
    return 'This checkout is pending reconciliation. Business access is not activated yet.';
  if (code === 'quote_expired')
    return 'This quote expired before a checkout session was created. Review a fresh quote to continue.';
  return 'Checkout is unavailable right now. A previous attempt may still be resolving; retry this same selection later.';
}

// Shared auth, generation, busy and disposal lifecycle for checkout and return
// polling. Each auth change or replacement quote invalidates earlier async
// continuations before they can render another buyer's data or redirect to a
// stale hosted Checkout URL.
function createCheckoutLifecycle(auth, onInvalidate) {
  let generation = 0;
  let user = null;
  let busy = false;
  let disposed = false;
  let observed = false;
  let unsubscribe = () => undefined;
  const fresh = (n) => !disposed && n === generation;
  const invalidate = () => {
    generation++;
    busy = false;
    onInvalidate();
  };
  const begin = (replace = false) => {
    if (busy || !user || disposed) return null;
    if (replace) invalidate();
    busy = true;
    return generation;
  };
  const finish = (n) => {
    if (fresh(n)) busy = false;
  };
  function start(onUser) {
    unsubscribe = auth.observe((nextUser) => {
      if (observed && nextUser?.id === user?.id) return;
      observed = true;
      invalidate();
      user = nextUser;
      onUser(user);
    });
  }
  function dispose() {
    disposed = true;
    invalidate();
    unsubscribe();
  }
  return {
    start,
    dispose,
    invalidate,
    fresh,
    begin,
    finish,
    user: () => user,
    busy: () => busy,
    signIn: async (resume) => {
      await auth.signIn();
      if (user) await resume();
    },
    signOut: () => auth.signOut(),
  };
}

// The page owns one live server-authoritative Pro quote and its hosted Stripe
// SaveCard Checkout URL. Acknowledgement redirects the browser once to Stripe.
export function createCheckoutFlow({
  auth,
  api,
  redirect = (url) => {
    window.location.assign(url);
  },
  selection,
  mode,
  render,
}) {
  let quote = null;
  let checkoutUrl = null;
  let redirected = false;
  const lifecycle = createCheckoutLifecycle(auth, () => {
    quote = null;
    checkoutUrl = null;
    redirected = false;
  });

  async function load() {
    const n = lifecycle.begin(true);
    if (n === null) return;
    const user = lifecycle.user();
    if (selection?.kind === 'business') {
      lifecycle.finish(n);
      render({
        stage: 'coming-soon',
        user,
        selection,
        code: 'coming_soon',
        message: 'DataTug Business is coming soon.',
      });
      return;
    }
    render({ stage: 'loading', user, selection });
    try {
      const nextConfig = await api.config();
      if (!lifecycle.fresh(n)) return;
      const plan = nextConfig.plans?.find((item) => item.id === selection.plan);
      if (
        nextConfig.site !== 'datatug' ||
        nextConfig.mode !== mode ||
        plan?.accountRequired !== true ||
        plan.accountKind !== 'personal' ||
        plan.taxIncluded !== true
      )
        throw new Error('invalid_checkout_config');
      const nextQuote = await api.session(selection.plan, selection);
      if (!lifecycle.fresh(n)) return;
      if (!validQuote(nextQuote, mode, 'personal'))
        throw new Error('invalid_checkout_quote');
      const nextUrl = checkoutUrlOf(nextQuote);
      if (!nextUrl) throw new Error('invalid_checkout_quote');
      quote = nextQuote;
      checkoutUrl = nextUrl;
      render({
        stage: 'quote',
        user,
        selection,
        quote: {
          ...renewalTerms(quote),
          list: money(quote.amount.list),
          due: money(quote.amount.due),
          discountAmount: money(quote.amount.list - quote.amount.due),
          taxIncluded: quote.amount.taxIncluded,
          discount: discountDescription(quote),
          mode,
        },
      });
    } catch (error) {
      if (lifecycle.fresh(n)) {
        if (error instanceof CheckoutError && error.code === 'coming_soon') {
          render({
            stage: 'coming-soon',
            user,
            selection,
            message: errorMessage(error, selection.kind),
            code: error.code,
            status: error.status,
          });
          return;
        }
        render({
          stage: 'error',
          user,
          selection,
          message: errorMessage(error, selection.kind),
          code: error instanceof CheckoutError ? error.code : '',
          status: error instanceof CheckoutError ? error.status : 0,
          retryAfter: error instanceof CheckoutError ? error.retryAfter : null,
          existingSession:
            error instanceof CheckoutError ? error.sessionId : null,
        });
      }
    } finally {
      lifecycle.finish(n);
    }
  }

  async function acknowledge() {
    if (!quote || !checkoutUrl || !validCheckoutUrl(checkoutUrl) || redirected)
      return;
    const n = lifecycle.begin();
    if (n === null) return;
    redirected = true;
    const user = lifecycle.user();
    const targetUrl = checkoutUrl;
    render({
      stage: 'redirecting',
      user,
      selection,
      mode,
      quote: priceSummary(quote),
    });
    try {
      await redirect(targetUrl);
    } catch {
      if (lifecycle.fresh(n)) {
        redirected = false;
        render({
          stage: 'error',
          user,
          selection,
          message:
            'Could not open the hosted payment page. Retry this same selection.',
          quote: priceSummary(quote),
          retryAfter: null,
        });
      }
    } finally {
      lifecycle.finish(n);
    }
  }

  return {
    start: () =>
      lifecycle.start((user) => {
        render({ stage: user ? 'loading' : 'sign-in', user, selection });
        if (user) void load();
      }),
    load,
    acknowledge,
    signIn: () => lifecycle.signIn(load),
    signOut: () => lifecycle.signOut(),
    dispose: () => lifecycle.dispose(),
  };
}

export function createReturnFlow({
  auth,
  api,
  mode,
  sessionId,
  render,
  serviceScope,
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  const lifecycle = createCheckoutLifecycle(auth, () => undefined);
  async function refresh() {
    const n = lifecycle.begin();
    if (n === null) return;
    const user = lifecycle.user();
    try {
      render({ stage: 'checking', user });
      let businessCompleted = false;
      let proCompleted = false;
      for (let attempt = 0; attempt < 5 && lifecycle.fresh(n); attempt++) {
        const status = serviceScope
          ? await api.serviceStatus(serviceScope.spaceID, sessionId)
          : await api.status(sessionId);
        if (!lifecycle.fresh(n)) return;
        if (serviceScope) {
          if (
            !validSpaceServiceStatus(status, {
              spaceID: serviceScope.spaceID,
              sessionID: sessionId,
              mode: serviceScope.mode ?? 'test',
            })
          )
            throw new Error('invalid_service_status');
          if (status.status === 'expired') {
            render({ stage: 'expired', user, status });
            return;
          }
          if (status.accessStatus === 'ended') {
            render({ stage: 'business-ended', user });
            return;
          }
          if (
            status.status === 'complete' &&
            status.accessStatus === 'active'
          ) {
            render({
              stage: 'business-active',
              user,
              spaceID: serviceScope.spaceID,
            });
            return;
          }
          if (status.status === 'complete') {
            render(
              (serviceScope.mode ?? 'test') === 'test'
                ? { stage: 'test-complete', user, status }
                : {
                    stage: 'pending',
                    user,
                    message:
                      'We’re confirming your Business subscription. Check again shortly.',
                  },
            );
            return;
          }
        } else {
          if (status.mode !== mode) throw new Error('mode_mismatch');
          if (status.status === 'expired') {
            render({
              stage: 'pending',
              user,
              message:
                'This payment session expired. Check your plan or return to pricing.',
            });
            return;
          }
          if (status.status === 'failed' || status.status === 'refused') {
            render({
              stage: 'error',
              user,
              message:
                'Your payment could not be completed. Check your card details or retry from pricing.',
            });
            return;
          }
          if (
            [
              'datatug-business-usage-monthly',
              'datatug-business-usage-annual',
            ].includes(status.plan)
          ) {
            businessCompleted = status.status === 'complete';
            const purchase = status.purchase;
            if (
              status.status === 'complete' &&
              status.ready === true &&
              purchase?.paid === true &&
              /^[A-Za-z0-9_-]{1,128}$/.test(purchase.accountId ?? '') &&
              (purchase.setupRequired === true ||
                (purchase.setupRequired === false &&
                  /^[A-Za-z0-9_-]{1,128}$/.test(purchase.spaceID ?? '')))
            ) {
              render({
                stage: purchase.setupRequired ? 'setup' : 'business-active',
                user,
                purchase,
                spaceID: purchase.spaceID,
              });
              return;
            }
            if (attempt < 4) await wait(2000);
            continue;
          }
          if (
            status.plan !== 'datatug-pro-monthly' &&
            status.plan !== 'datatug-pro-annual'
          )
            throw new Error('unexpected_purchase_plan');
          proCompleted = status.status === 'complete';
          if (status.status === 'complete' && status.ready === true) {
            render({ stage: mode === 'test' ? 'test' : 'pro', user });
            return;
          }
        }
        if (attempt < 4) await wait(2000);
      }
      if (lifecycle.fresh(n))
        render({
          stage: 'pending',
          user,
          message: serviceScope
            ? (serviceScope.mode ?? 'test') === 'test'
              ? 'Test checkout is still processing. Business access is pending reconciliation.'
              : 'We’re confirming your Business subscription. Check again shortly.'
            : businessCompleted
              ? 'Checkout completed. We’re confirming your Business payment and access. Check again shortly; do not pay again.'
              : proCompleted
                ? 'Card saved. We’re confirming your payment and activating Pro. Check again shortly; do not pay again.'
                : 'Payment is being processed. Your plan is not confirmed yet; check again shortly.',
        });
    } catch (error) {
      if (lifecycle.fresh(n)) {
        if (error instanceof CheckoutError && error.code === 'coming_soon') {
          render({
            stage: 'coming-soon',
            user,
            message: errorMessage(error),
            code: error.code,
            status: error.status,
          });
          return;
        }
        render({
          stage: 'error',
          user,
          message: errorMessage(error),
          status: error instanceof CheckoutError ? error.status : 0,
        });
      }
    } finally {
      lifecycle.finish(n);
    }
  }
  return {
    start: () =>
      lifecycle.start((user) => {
        render({ stage: user ? 'checking' : 'sign-in', user });
        if (user) void refresh();
      }),
    refresh,
    signIn: () => lifecycle.signIn(refresh),
    signOut: () => lifecycle.signOut(),
    dispose: () => lifecycle.dispose(),
  };
}
