import { setTimeout as sleep } from 'node:timers/promises';
import type { ElementHandle, Frame, Locator, Page } from '@playwright/test';

const stripeJsOrigin = 'https://js.stripe.com';
const cardFields = [
  ['autocomplete', 'input[autocomplete~="cc-number"]'],
  ['card-number-name', 'input[name="cardnumber"], input[name="cardNumber"]'],
  ['stripe-card-field', 'input[data-elements-stable-field-name="cardNumber"]'],
  ['card-number-id', 'input#cardNumber'],
] as const;

export function isExpectedHostedSetup(url: URL, hosted: URL) {
  return (
    url.origin === hosted.origin &&
    url.pathname === hosted.pathname &&
    url.search === hosted.search
  );
}

function isTrustedStripeFrame(frame: Frame, mainFrame: Frame) {
  let current: Frame | null = frame;
  while (current && current !== mainFrame) {
    if (new URL(current.url() || 'about:blank').origin !== stripeJsOrigin) {
      return false;
    }
    current = current.parentFrame();
  }
  return current === mainFrame;
}

async function hasVisibleFramePath(frame: Frame, mainFrame: Frame) {
  let current: Frame | null = frame;
  while (current && current !== mainFrame) {
    if (!(await (await current.frameElement()).isVisible())) return false;
    current = current.parentFrame();
  }
  return current === mainFrame;
}

const visible = (locator: Locator) =>
  locator.filter({ visible: true }).first().isVisible();

const emptyDetails = () => ({
  cardRadio: false,
  cardButton: false,
  link: false,
  wallet: false,
  addCard: false,
  cardError: false,
  unsupported: false,
  inputs: {
    text: 0,
    email: 0,
    tel: 0,
    number: 0,
    radio: 0,
    checkbox: 0,
    password: 0,
    other: 0,
  },
});

async function sampleFormDetails(
  frame: Frame,
  details: ReturnType<typeof emptyDetails>,
) {
  const card = /^(Card|Credit card|Debit card|Credit or debit card)$/i;
  const link = /^Link(?: by Stripe)?$/i;
  const wallet =
    /^(Wallet|Apple Pay|Google Pay|Cash App Pay|Amazon Pay|PayPal)$/i;
  const addCard =
    /^(Add (?:a |new )?card|Add payment method|Use a different card)$/i;
  details.cardRadio ||= await visible(frame.getByRole('radio', { name: card }));
  details.cardButton ||= await visible(
    frame.getByRole('button', { name: card }),
  );
  for (const role of ['button', 'radio', 'link', 'tab'] as const) {
    details.link ||= await visible(frame.getByRole(role, { name: link }));
    details.wallet ||= await visible(frame.getByRole(role, { name: wallet }));
    details.addCard ||= await visible(frame.getByRole(role, { name: addCard }));
  }
  details.cardError ||= await visible(
    frame.getByText(
      /^(?:Your card was declined|Your card number is (?:invalid|incomplete)|Enter a valid card number)\.?$/i,
    ),
  );
  details.unsupported ||= await visible(
    frame.getByText(
      /^(?:This payment method (?:is unavailable|is not supported|isn.t supported)|Card payments are unavailable|No payment methods are available)\.?$/i,
    ),
  );
  const counts = await frame
    .locator('input')
    .filter({ visible: true })
    .evaluateAll((fields) => {
      const result = {
        text: 0,
        email: 0,
        tel: 0,
        number: 0,
        radio: 0,
        checkbox: 0,
        password: 0,
        other: 0,
      };
      for (const field of fields) {
        const type = (field as HTMLInputElement).type;
        if (
          type === 'text' ||
          type === 'email' ||
          type === 'tel' ||
          type === 'number' ||
          type === 'radio' ||
          type === 'checkbox' ||
          type === 'password'
        ) {
          result[type]++;
        } else {
          result.other++;
        }
      }
      return result;
    });
  for (const type of Object.keys(counts) as (keyof typeof counts)[])
    details.inputs[type] += counts[type];
}

export async function inspectHostedSetupForm(
  page: Page,
  hosted: URL,
  includeDetails = false,
) {
  const mainFrame = page.mainFrame();
  const frames = isExpectedHostedSetup(new URL(mainFrame.url()), hosted)
    ? page.frames().filter((frame) => isTrustedStripeFrame(frame, mainFrame))
    : [];
  const evidence = {
    trustedFrames: frames.filter((frame) => frame !== mainFrame).length,
    visibleCard: 'none' as
      'none' | 'card-number-label' | (typeof cardFields)[number][0],
    cardScope: 'none' as 'none' | 'hosted' | 'stripe-js',
    cardTab: false,
    visibleAction: 'none' as 'none' | 'save' | 'setup',
    challenge: false,
    details: includeDetails ? emptyDetails() : undefined,
  };

  for (const frame of frames) {
    if (frame.isDetached()) continue;
    try {
      if (!(await hasVisibleFramePath(frame, mainFrame))) continue;
      if (evidence.visibleCard === 'none') {
        for (const [label, selector] of cardFields) {
          if (await visible(frame.locator(selector))) {
            evidence.visibleCard = label;
            break;
          }
        }
        if (
          evidence.visibleCard === 'none' &&
          (await visible(
            frame.getByLabel(/^Card number$/i).and(frame.locator('input')),
          ))
        )
          evidence.visibleCard = 'card-number-label';
        if (evidence.visibleCard !== 'none') {
          evidence.cardScope = frame === mainFrame ? 'hosted' : 'stripe-js';
        }
      }
      if (evidence.details) await sampleFormDetails(frame, evidence.details);
      evidence.cardTab ||= await frame
        .getByRole('tab', { name: 'Card', exact: true })
        .filter({ visible: true })
        .first()
        .isVisible();
      if (evidence.visibleAction === 'none') {
        const save = frame.getByRole('button', {
          name: /^(Save|Save card|Save payment method)$/i,
        });
        const setup = frame.getByRole('button', {
          name: /^(Set up|Set up card|Set up payment method|Set up future payments)$/i,
        });
        if (await save.filter({ visible: true }).first().isVisible())
          evidence.visibleAction = 'save';
        else if (await setup.filter({ visible: true }).first().isVisible())
          evidence.visibleAction = 'setup';
      }
      evidence.challenge ||= await frame
        .locator('iframe[title*="captcha" i], iframe[title*="challenge" i]')
        .filter({ visible: true })
        .first()
        .isVisible();
    } catch (error) {
      if (!frame.isDetached()) throw error;
    }
  }

  return evidence;
}

export async function waitForStableReceipt(
  page: Page,
  hosted: URL,
  settledInitialization: () => number | undefined,
  onDiagnostic?: (diagnostic: string) => void,
  { quietMs = 750, timeoutMs = 8000 } = {},
) {
  const deadline = performance.now() + timeoutMs;
  let frames = new Map(page.frames().map((frame) => [frame, frame.url()]));
  let quietSince = performance.now();
  let initialization: number | undefined;
  let lastCode: string | undefined;
  const report = (code: string) => {
    if (lastCode !== code) onDiagnostic?.(`card-readiness code=${code}`);
    lastCode = code;
  };
  const frameChanged = () => {
    quietSince = performance.now();
  };
  page.on('frameattached', frameChanged);
  page.on('framedetached', frameChanged);
  page.on('framenavigated', frameChanged);
  try {
    while (performance.now() < deadline) {
      if (page.url() !== hosted.href) {
        report('receipt-url-changed');
        throw new Error('The TEST receipt changed before Card disclosure.');
      }
      const currentFrames = page.frames();
      if (
        currentFrames.length !== frames.size ||
        currentFrames.some((frame) => frames.get(frame) !== frame.url())
      ) {
        frameChanged();
        frames = new Map(currentFrames.map((frame) => [frame, frame.url()]));
      }
      const currentInitialization = settledInitialization();
      if (currentInitialization !== initialization) {
        initialization = currentInitialization;
        quietSince = performance.now();
      }
      if (initialization === undefined) {
        report('waiting-for-initialization');
      } else if (performance.now() - quietSince >= quietMs) {
        report('ready');
        return;
      } else {
        report('waiting-for-quiet-frames');
      }
      await sleep(Math.max(0, Math.min(50, deadline - performance.now())));
    }
    report('deadline');
    throw new Error(
      'The TEST receipt did not become ready for Card disclosure.',
    );
  } finally {
    page.off('frameattached', frameChanged);
    page.off('framedetached', frameChanged);
    page.off('framenavigated', frameChanged);
  }
}

export async function dispatchVerifiedReceiptCard(
  card: Locator,
  pinned: ElementHandle,
  documentUrl: string,
) {
  return card.evaluate(
    (node, expected) => {
      if (node !== expected.pinned) return 'node-changed';
      if (!(node instanceof HTMLButtonElement)) return 'not-native-button';
      if (node.ownerDocument.location.href !== expected.documentUrl)
        return 'button-frame-url-changed';
      if (!node.isConnected) return 'button-detached';
      if (
        !node.checkVisibility({
          opacityProperty: true,
          visibilityProperty: true,
        })
      )
        return 'button-hidden';
      if (
        node.matches(':disabled') ||
        node.closest('[aria-disabled="true"], [inert]')
      )
        return 'button-disabled';
      if (node.hasAttribute('aria-labelledby')) return 'label-reference';
      if ((node.getAttribute('aria-label') ?? node.innerText).trim() !== 'Card')
        return 'label-mismatch';
      if (node.getAttribute('type') !== 'button') return 'button-type';
      if (node.form !== null) return 'form-owner';
      if (
        [
          'form',
          'formaction',
          'formenctype',
          'formmethod',
          'formnovalidate',
          'formtarget',
        ].some((name) => node.hasAttribute(name))
      )
        return 'submit-attribute';
      if (
        node.getAttribute('aria-expanded') === 'true' ||
        node.getAttribute('aria-pressed') === 'true' ||
        node.getAttribute('aria-selected') === 'true'
      )
        return 'card-already-selected';

      // Validate and dispatch in the same browser turn. Suppress native
      // activation even if a click listener changes the button into Submit.
      const disclosure = new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        composed: true,
      });
      disclosure.preventDefault();
      node.dispatchEvent(disclosure);
      return 'dispatched';
    },
    { pinned, documentUrl },
    { timeout: 1000 },
  );
}

const receiptCardAttempts = new WeakSet<Page>();

export async function revealReceiptCardOnce(
  page: Page,
  hosted: URL,
  onDiagnostic?: (diagnostic: string) => void,
) {
  const mainFrame = page.mainFrame();
  const originalFrames = new Map(
    page.frames().map((frame) => [frame, frame.url()]),
  );
  let frameChange:
    'frame-attached' | 'frame-detached' | 'frame-navigated' | undefined;
  const attached = () => {
    frameChange ??= 'frame-attached';
  };
  const detached = () => {
    frameChange ??= 'frame-detached';
  };
  const navigated = () => {
    frameChange ??= 'frame-navigated';
  };
  page.on('frameattached', attached);
  page.on('framedetached', detached);
  page.on('framenavigated', navigated);
  let phase = 'preflight';
  let refusalLogged = false;

  function report(code: string) {
    onDiagnostic?.(`card-disclosure phase=${phase} code=${code}`);
  }
  function refuse(code: string, message: string): never {
    refusalLogged = true;
    report(code);
    throw new Error(message);
  }

  function assertStableReceipt() {
    const currentUrl = page.url();
    const current = new URL(currentUrl);
    const changed =
      'The TEST receipt or its frames changed during Card disclosure.';
    if (current.origin !== hosted.origin)
      refuse('receipt-origin-mismatch', changed);
    if (current.pathname !== hosted.pathname)
      refuse('receipt-path-mismatch', changed);
    if (current.search !== hosted.search)
      refuse('receipt-query-mismatch', changed);
    if (current.hash !== hosted.hash)
      refuse('receipt-fragment-mismatch', changed);
    if (currentUrl !== hosted.href) refuse('receipt-url-mismatch', changed);
    if (frameChange) refuse(frameChange, changed);
    const currentFrames = page.frames();
    if (
      currentFrames.length !== originalFrames.size ||
      currentFrames.some((frame) => originalFrames.get(frame) !== frame.url())
    ) {
      refuse('frame-snapshot-changed', changed);
    }
  }

  try {
    assertStableReceipt();
    if (!(await visible(page.getByText(/^(Test Mode|Sandbox)$/i)))) {
      refuse('test-badge-missing', 'The TEST receipt badge is missing.');
    }
    const evidence = await inspectHostedSetupForm(page, hosted);
    if (evidence.challenge)
      refuse(
        'challenge-visible',
        'A challenge is visible on the TEST receipt.',
      );
    if (evidence.visibleCard !== 'none') return 'already-visible';
    if (receiptCardAttempts.has(page))
      refuse('already-attempted', 'Card disclosure was already attempted.');

    const candidates: { card: Locator; documentUrl: string }[] = [];
    for (const [frame, documentUrl] of originalFrames) {
      if (
        !isTrustedStripeFrame(frame, mainFrame) ||
        !(await hasVisibleFramePath(frame, mainFrame))
      )
        continue;
      const cards = frame
        .getByRole('button', { name: 'Card', exact: true })
        .filter({ visible: true });
      const count = await cards.count();
      if (count > 1 || (count === 1 && candidates.length)) {
        refuse(
          'card-ambiguous',
          'The TEST receipt has ambiguous Card controls.',
        );
      }
      if (count === 1) candidates.push({ card: cards, documentUrl });
    }
    const candidate = candidates[0];
    if (!candidate)
      refuse('card-unavailable', 'A single enabled Card control is required.');
    if (!(await candidate.card.isEnabled()))
      refuse('button-disabled', 'A single enabled Card control is required.');
    const { card, documentUrl } = candidate;

    const handle = await card.elementHandle({ timeout: 1000 });
    if (!handle)
      refuse('handle-unavailable', 'The Card control is unavailable.');
    try {
      const beforeAction = await inspectHostedSetupForm(page, hosted);
      if (beforeAction.challenge)
        refuse('challenge-visible', 'The Card control is unsafe to reveal.');
      if (beforeAction.visibleCard !== 'none') return 'already-visible';
      assertStableReceipt();
      receiptCardAttempts.add(page);
      phase = 'dispatch';
      report('attempted');
      const result = await dispatchVerifiedReceiptCard(
        card,
        handle,
        documentUrl,
      );
      if (result !== 'dispatched')
        refuse(result, 'The Card control is unsafe to reveal.');
      report('dispatched');
      phase = 'post-dispatch';
      assertStableReceipt();
      return 'revealed';
    } finally {
      await handle.dispose();
    }
  } catch (error) {
    if (!refusalLogged)
      report(
        phase === 'dispatch'
          ? 'dispatch-unconfirmed'
          : 'inspection-unconfirmed',
      );
    throw error;
  } finally {
    page.off('frameattached', attached);
    page.off('framedetached', detached);
    page.off('framenavigated', navigated);
  }
}
