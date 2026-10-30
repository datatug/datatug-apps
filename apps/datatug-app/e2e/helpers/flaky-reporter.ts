import { appendFileSync } from 'node:fs';
import type { Reporter, TestCase } from '@playwright/test/reporter';

/** One line for a test that failed and then passed on retry. Exported for its unit test. */
export function flakyLine(test: Pick<TestCase, 'location' | 'titlePath'>): string {
  const { file, line } = test.location;
  const relative = file.replace(/^.*?\/(?=apps\/)/u, '');
  return `${relative}:${String(line)} ${test.titlePath().filter(Boolean).slice(-2).join(' › ')}`;
}

/**
 * CI retries a failed test once, so a timing hiccup does not turn a 20-minute run red. A retry that passes must not
 * disappear: every such test becomes a warning on the run and a line in its summary, so flakes can be counted and fixed.
 */
export default class FlakyReporter implements Reporter {
  onTestEnd(test: TestCase): void {
    // outcome() settles only on the final attempt: a test still going to retry reports `unexpected`.
    if (test.outcome() !== 'flaky') return;
    const line = flakyLine(test);
    console.log(`::warning title=Flaky test (passed on retry)::${line.replace(/[\r\n]+/gu, ' ')}`);
    const summary = process.env['GITHUB_STEP_SUMMARY'];
    if (summary) appendFileSync(summary, `- Flaky (passed on retry): \`${line}\`\n`);
  }
}
