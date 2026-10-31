import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * Raises a warning on the CI run. `nx affected --outputStyle=stream` prefixes every output line with the project name,
 * and GitHub ignores a workflow command that does not start its line, so warnings go to a file that a workflow step
 * prints unprefixed ("Print DemoDB request report"). Outside CI there is no such step: it just logs. So does a file it
 * cannot write: a warning must never fail the test that raised it.
 */
export function ciWarning(title: string, message: string): void {
  const line = `::warning title=${title}::${message.replace(/[\r\n]+/gu, ' ')}`;
  const workspace = process.env['GITHUB_WORKSPACE'];
  if (!workspace) {
    console.log(line);
    return;
  }
  const file = join(workspace, 'coverage/ci-warnings.txt');
  try {
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, `${line}\n`);
  } catch {
    console.log(line);
  }
}
