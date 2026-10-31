#!/usr/bin/env node
/**
 * check-forms-ux.mjs — runs the four forms-UX guards in one process with
 * one parse of every template (`pnpm run check:forms-ux`). Each guard still
 * runs on its own (`node tools/check-<rule>.mjs`, which also takes
 * `--base-allowlist` and `--print-allowlist`). See tools/forms-ux-guard.mjs.
 */
import { checkRule, loadTemplates } from './forms-ux-guard.mjs';
import { rule as toolbarFill } from './check-submit-in-toolbar-needs-solid-fill.mjs';
import { rule as pageFooter } from './check-no-submit-in-page-footer.mjs';
import { rule as colour } from './check-submit-colour-semantics.mjs';
import { rule as nestedCard } from './check-nested-card.mjs';

const loaded = loadTemplates();
const argv = process.argv.filter((a) => a !== '--print-allowlist');
process.exitCode = [toolbarFill, pageFooter, colour, nestedCard]
  .map((rule) => checkRule(rule, loaded, argv))
  .some((code) => code !== 0)
  ? 1
  : 0;
