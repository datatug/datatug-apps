#!/usr/bin/env node
/**
 * check-submit-colour-semantics.mjs
 *
 * Rule (UI bible buttons.md § Colour): colour carries meaning; `danger` is
 * for destructive actions only. A submit-like `ion-button` (label starting
 * Save/Create/Submit/Add/Apply/Send/Run/... or `type="submit"`; quoted
 * strings in an interpolated label count) with a static `color="danger"`
 * fails unless its label STARTS with a destructive verb, optionally after
 * "Confirm"/"Yes," (Delete, Remove, Clear, Discard, Revoke, Reset, Abandon,
 * Disconnect, Archive, ...): "Start release" is not destructive. Example
 * fixed 2026-10-29: "Create incident" was red.
 *
 * Engine, allowlist format and flags: tools/forms-ux-guard.mjs.
 * Allowlist: tools/submit-colour-semantics-allowlist.txt.
 */
import {
  labelFor,
  DESTRUCTIVE_LABEL,
  buttonLabel,
  looksLikeSubmit,
  runIfMain,
  staticAttr,
} from './forms-ux-guard.mjs';

export const rule = {
  name: 'submit-colour-semantics',
  doc: 'See tools/check-submit-colour-semantics.mjs and the UI bible buttons.md § Colour: danger only on destructive actions.',
  check(el) {
    if (el.name !== 'ion-button') return undefined;
    if (staticAttr(el, 'color') !== 'danger') return undefined;
    if (!looksLikeSubmit(el)) return undefined;
    const { text, literals } = buttonLabel(el);
    if ([text, ...literals].some((label) => label && DESTRUCTIVE_LABEL.test(label)))
      return undefined;
    return `non-destructive "${labelFor(el)}" uses color="danger"; use primary`;
  },
};

runIfMain(import.meta.url, rule);
