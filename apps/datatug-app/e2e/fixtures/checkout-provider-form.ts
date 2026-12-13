import type { Frame, Locator, Page } from '@playwright/test';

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
