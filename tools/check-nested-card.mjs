#!/usr/bin/env node
/**
 * check-nested-card.mjs
 *
 * Rule (UI bible README.md hard rule 1, cards.md): NEVER put a card inside
 * a card. An `<ion-card>` with an `<ion-card>` ancestor in the same
 * template fails, through control flow, `ng-container`, `ng-template` and
 * `@defer`. A nested card is allowed only when explicitly asked for with a
 * written justification: that justification is the allowlist entry's reason.
 *
 * Cards rendered by a child component (`<my-card>` inside an `ion-card`) are
 * not seen: the check reads one template at a time.
 *
 * Engine, allowlist format and flags: tools/forms-ux-guard.mjs.
 * Allowlist: tools/nested-card-allowlist.txt.
 */
import { runIfMain } from './forms-ux-guard.mjs';

export const rule = {
  name: 'nested-card',
  needle: '<ion-card',
  doc: 'See tools/check-nested-card.mjs and the UI bible README.md hard rule 1: never a card inside a card.',
  check(el, ancestors) {
    if (el.name !== 'ion-card') return undefined;
    if (!ancestors.some((a) => a.name === 'ion-card')) return undefined;
    return 'ion-card inside an ion-card; use a list, item, divider or section instead';
  },
};

runIfMain(import.meta.url, rule);
