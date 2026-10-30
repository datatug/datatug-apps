import assert from 'node:assert/strict';
import { test } from 'node:test';
import FlakyReporter, { flakyLine } from './flaky-reporter.ts';

const fake = (outcome: string) =>
  ({
    outcome: () => outcome,
    location: { file: '/home/runner/work/datatug-apps/datatug-apps/apps/datatug-app/e2e/a.spec.ts', line: 7, column: 1 },
    titlePath: () => ['', 'chromium', 'a.spec.ts', 'a group', 'a test'],
  }) as never;

function printed(outcome: string): string[] {
  const lines: string[] = [];
  const original = console.log;
  console.log = (line: string) => lines.push(line);
  try {
    new FlakyReporter().onTestEnd(fake(outcome));
  } finally {
    console.log = original;
  }
  return lines;
}

test('a test that passed on retry becomes a warning naming it', () => {
  assert.deepEqual(printed('flaky'), [
    '::warning title=Flaky test (passed on retry)::apps/datatug-app/e2e/a.spec.ts:7 a group › a test',
  ]);
});

test('a clean pass, a failure and a skip stay silent', () => {
  for (const outcome of ['expected', 'unexpected', 'skipped']) assert.deepEqual(printed(outcome), []);
});

test('the line is relative to the repository', () => {
  assert.equal(flakyLine(fake('flaky')), 'apps/datatug-app/e2e/a.spec.ts:7 a group › a test');
});
