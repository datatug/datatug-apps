import type { PlaywrightWorkerOptions, TestInfo } from '@playwright/test';

export const existingSetupOnly =
  process.env['DATATUG_CHECKOUT_TEST_EXISTING_SETUP_URL'] !== undefined ||
  process.env['DATATUG_CHECKOUT_TEST_EXISTING_SETUP_SESSION'] !== undefined;

export function assertPrivateProviderDebugOff(
  env: NodeJS.ProcessEnv = process.env,
) {
  const debugVariables = [
    'DEBUG',
    'PWDEBUG',
    'PWDEBUGIMPL',
    'NODE_DEBUG',
    'NODE_DEBUG_NATIVE',
  ];
  if (debugVariables.some((name) => env[name])) {
    throw new Error(
      'Private TEST browser checks require debug and protocol logging to be disabled.',
    );
  }
}

export function assertPrivateProviderCaptureOff(
  options: Pick<PlaywrightWorkerOptions, 'trace' | 'video' | 'screenshot'>,
  testInfo: TestInfo,
) {
  assertPrivateProviderDebugOff();
  const { trace, video, screenshot } = options;
  if (
    process.env['DATATUG_CHECKOUT_PROVIDER_TEST'] !== '1' ||
    process.env['PLAYWRIGHT_NO_COPY_PROMPT'] !== '1' ||
    trace !== 'off' ||
    video !== 'off' ||
    screenshot !== 'off' ||
    testInfo.config.preserveOutput !== 'never'
  ) {
    throw new Error(
      'Private TEST browser checks require explicit opt-in and disabled traces, video, screenshots, and error snapshots, with no retained output.',
    );
  }
}
