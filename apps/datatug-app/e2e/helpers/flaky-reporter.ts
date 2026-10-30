import { appendFileSync } from 'node:fs';
import type { Reporter, TestCase } from '@playwright/test/reporter';
import { ciWarning } from './ci-warning';

/** One line naming the project too: the same test can flake in one browser only. Exported for its unit test. */
export function flakyLine(test: Pick<TestCase, 'location' | 'titlePath'>): string {
  const { file, line } = test.location;
  const relative = file.replace(/^.*?\/(?=apps\/)/u, '');
  // titlePath() is ['', project, file, ...describes, title]; a config without projects has an empty project.
  const [, project, , ...titles] = test.titlePath();
  const prefix = project ? `[${project}] ` : '';
  return `${prefix}${relative}:${String(line)} ${titles.slice(-2).join(' › ')}`.replace(/[\r\n]+/gu, ' ');
}

/**
 * CI retries a failed test once, so a timing hiccup does not turn a 20-minute run red. A retry that succeeds must not
 * disappear: every such test becomes a warning on the run and a line in its summary, so flakes can be counted and fixed.
 */
export default class FlakyReporter implements Reporter {
  onTestEnd(test: TestCase): void {
    // outcome() settles only on the final attempt: a test still going to retry reports `unexpected`.
    if (test.outcome() !== 'flaky') return;
    const line = flakyLine(test);
    // No comma or colon in the title: they delimit workflow command properties.
    ciWarning('Flaky test (needed its retry)', line);
    const summary = process.env['GITHUB_STEP_SUMMARY'];
    if (!summary) return;
    try {
      appendFileSync(summary, `- Flaky: \`${line.replaceAll('`', "'")}\`\n`);
    } catch {
      // The warning above already carries it; a summary problem must not fail a green run.
    }
  }
}
