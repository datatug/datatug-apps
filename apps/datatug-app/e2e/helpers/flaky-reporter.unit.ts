import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { ciWarning } from './ci-warning.ts';
import FlakyReporter, { flakyLine } from './flaky-reporter.ts';

const fake = (outcome: string, title = 'a test') =>
  ({
    outcome: () => outcome,
    location: { file: '/home/runner/work/datatug-apps/datatug-apps/apps/datatug-app/e2e/a.spec.ts', line: 7, column: 1 },
    titlePath: () => ['', 'chromium', 'a.spec.ts', 'a group', title],
  }) as never;

let directory: string;
let original: string | undefined;
let originalWorkspace: string | undefined;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'flaky-reporter-'));
  original = process.env['GITHUB_STEP_SUMMARY'];
  process.env['GITHUB_STEP_SUMMARY'] = join(directory, 'summary.md');
  originalWorkspace = process.env['GITHUB_WORKSPACE'];
  delete process.env['GITHUB_WORKSPACE'];
});

afterEach(() => {
  if (original === undefined) delete process.env['GITHUB_STEP_SUMMARY'];
  else process.env['GITHUB_STEP_SUMMARY'] = original;
  if (originalWorkspace === undefined) delete process.env['GITHUB_WORKSPACE'];
  else process.env['GITHUB_WORKSPACE'] = originalWorkspace;
  rmSync(directory, { recursive: true, force: true });
});

function printed(outcome: string, title?: string): string[] {
  const lines: string[] = [];
  const log = console.log;
  console.log = (line: string) => lines.push(line);
  try {
    new FlakyReporter().onTestEnd(fake(outcome, title));
  } finally {
    console.log = log;
  }
  return lines;
}

test('a flaky test becomes a warning and a summary line naming its project', () => {
  assert.deepEqual(printed('flaky'), [
    '::warning title=Flaky test (needed its retry)::[chromium] apps/datatug-app/e2e/a.spec.ts:7 a group › a test',
  ]);
  assert.equal(
    readFileSync(join(directory, 'summary.md'), 'utf8'),
    '- Flaky: `[chromium] apps/datatug-app/e2e/a.spec.ts:7 a group › a test`\n',
  );
});

test('in CI the warning goes to the file the workflow prints unprefixed', () => {
  process.env['GITHUB_WORKSPACE'] = directory;
  assert.deepEqual(printed('flaky'), []);
  assert.equal(
    readFileSync(join(directory, 'coverage/ci-warnings.txt'), 'utf8'),
    '::warning title=Flaky test (needed its retry)::[chromium] apps/datatug-app/e2e/a.spec.ts:7 a group › a test\n',
  );
});

test('a clean pass, a failure and a skip stay silent', () => {
  for (const outcome of ['expected', 'unexpected', 'skipped']) assert.deepEqual(printed(outcome), []);
});

test('a title cannot start a second workflow command or break the summary', () => {
  assert.equal(
    flakyLine(fake('flaky', 'one\n::error::two')),
    '[chromium] apps/datatug-app/e2e/a.spec.ts:7 a group › one ::error::two',
  );
  printed('flaky', 'a `quoted` title');
  assert.match(readFileSync(join(directory, 'summary.md'), 'utf8'), /a 'quoted' title/u);
});

test('a config without projects prints no project label', () => {
  const unnamed = {
    location: { file: '/w/apps/datatug-app/e2e/a.spec.ts', line: 2, column: 1 },
    titlePath: () => ['', '', 'a.spec.ts', 'a group', 'a test'],
  } as never;
  assert.equal(flakyLine(unnamed), 'apps/datatug-app/e2e/a.spec.ts:2 a group › a test');
});

test('an unwritable summary does not fail a green run', () => {
  process.env['GITHUB_STEP_SUMMARY'] = join(directory, 'missing', 'summary.md');
  assert.equal(printed('flaky').length, 1);
});

test('a warning that cannot be written is logged and does not throw', () => {
  writeFileSync(join(directory, 'coverage'), 'a file where the directory should be');
  process.env['GITHUB_WORKSPACE'] = directory;
  const lines: string[] = [];
  const log = console.log;
  console.log = (line: string) => lines.push(line);
  try {
    ciWarning('A title', 'a message');
  } finally {
    console.log = log;
  }
  assert.deepEqual(lines, ['::warning title=A title::a message']);
});
