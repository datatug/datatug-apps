import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { reportProblems } from './assert-playwright-report.mjs';

const stats = (over) => ({ stats: { expected: 3, skipped: 0, unexpected: 0, flaky: 0, ...over }, errors: [] });

test('the minimum pass count or more is clean', () => {
  assert.deepEqual(reportProblems(stats({}), 3), []);
  assert.deepEqual(reportProblems(stats({ expected: 7 }), 3), []);
});

test('a spec that skipped itself fails', () => {
  assert.deepEqual(reportProblems(stats({ expected: 0, skipped: 3 }), 3), [
    '0 tests passed, at least 3 must',
    '3 tests skipped, 0 allowed',
  ]);
});

test('fewer tests, failures, flakes, global errors and an empty report all fail', () => {
  assert.equal(reportProblems(stats({ expected: 2 }), 3).length, 1);
  assert.equal(reportProblems(stats({ unexpected: 1 }), 3).length, 1);
  assert.equal(reportProblems(stats({ flaky: 1 }), 3).length, 1);
  assert.equal(reportProblems({ ...stats({}), errors: [{}] }, 3).length, 1);
  assert.deepEqual(reportProblems({}, 3), ['the report has no stats']);
});

test('the command exits non-zero on a missing report and zero on a clean one', () => {
  const script = fileURLToPath(new URL('./assert-playwright-report.mjs', import.meta.url));
  const dir = mkdtempSync(join(tmpdir(), 'pw-report-'));
  const clean = join(dir, 'report.json');
  writeFileSync(clean, JSON.stringify(stats({})));
  assert.equal(spawnSync(process.execPath, [script, clean, '3']).status, 0);
  assert.equal(spawnSync(process.execPath, [script, join(dir, 'missing.json'), '3']).status, 1);
  assert.equal(spawnSync(process.execPath, [script, clean]).status, 2);
});
