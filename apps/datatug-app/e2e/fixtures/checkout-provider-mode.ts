import type { PlaywrightWorkerOptions, TestInfo } from '@playwright/test';

export const existingSetupOnly =
  process.env['DATATUG_CHECKOUT_TEST_EXISTING_SETUP_URL'] !== undefined ||
  process.env['DATATUG_CHECKOUT_TEST_EXISTING_SETUP_SESSION'] !== undefined;

export function assertPrivateProviderCaptureOff(
  options: Pick<PlaywrightWorkerOptions, 'trace' | 'video' | 'screenshot'>,
  testInfo: TestInfo,
) {
  const { trace, video, screenshot } = options;
  if (
    process.env['DATATUG_CHECKOUT_PROVIDER_TEST'] !== '1' ||
    trace !== 'off' ||
    video !== 'off' ||
    screenshot !== 'off' ||
    testInfo.config.preserveOutput !== 'never'
  ) {
    throw new Error(
      'Private TEST browser checks require explicit opt-in and disabled traces, video, and screenshots, with no retained output.',
    );
  }
}
