#!/usr/bin/env node
// Fails unless a Playwright JSON report shows exactly the expected number of passed tests and nothing else. Playwright
// exits 0 when an opt-in spec skips itself, so the exit code alone would turn a lost prerequisite into a silent green.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** @returns {string[]} every reason the report does not prove the expected run; empty when it does. */
export function reportProblems(report, expected) {
  const stats = report?.stats;
  if (!stats) return ['the report has no stats'];
  const problems = [];
  if (stats.expected !== expected)
    problems.push(`${stats.expected} tests passed, ${expected} must`);
  for (const key of ['skipped', 'unexpected', 'flaky'])
    if (stats[key] !== 0) problems.push(`${stats[key]} tests ${key}, 0 allowed`);
  if (report.errors?.length)
    problems.push(`${report.errors.length} errors outside tests`);
  return problems;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [path, expected] = process.argv.slice(2);
  if (!path || !/^[1-9]\d*$/.test(expected ?? '')) {
    console.error('usage: assert-playwright-report.mjs <report.json> <expected-passed-tests>');
    process.exit(2);
  }
  let problems;
  try {
    problems = reportProblems(JSON.parse(readFileSync(path, 'utf8')), Number(expected));
  } catch (error) {
    problems = [`cannot read ${path}: ${error.message}`];
  }
  for (const problem of problems) console.error(`::error::${path}: ${problem}`);
  if (problems.length) process.exit(1);
  console.log(`${path}: ${expected} tests passed, none skipped`);
}
