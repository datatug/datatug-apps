import type { Frame, Page } from '@playwright/test';

const stripeJsOrigin = 'https://js.stripe.com';
const cardFields = [
  ['autocomplete', 'input[autocomplete~="cc-number"]'],
  ['card-number-name', 'input[name="cardnumber"], input[name="cardNumber"]'],
  ['stripe-card-field', 'input[data-elements-stable-field-name="cardNumber"]'],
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

export async function inspectHostedSetupForm(page: Page, hosted: URL) {
  const mainFrame = page.mainFrame();
  const frames = isExpectedHostedSetup(new URL(mainFrame.url()), hosted)
    ? page.frames().filter((frame) => isTrustedStripeFrame(frame, mainFrame))
    : [];
  const evidence = {
    trustedFrames: frames.filter((frame) => frame !== mainFrame).length,
    visibleCard: 'none' as 'none' | (typeof cardFields)[number][0],
    cardTab: false,
    visibleAction: 'none' as 'none' | 'save' | 'setup',
    challenge: false,
  };

  for (const frame of frames) {
    if (frame.isDetached()) continue;
    try {
      if (!(await hasVisibleFramePath(frame, mainFrame))) continue;
      if (evidence.visibleCard === 'none') {
        for (const [label, selector] of cardFields) {
          if (
            await frame
              .locator(selector)
              .filter({ visible: true })
              .first()
              .isVisible()
          ) {
            evidence.visibleCard = label;
            break;
          }
        }
      }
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
