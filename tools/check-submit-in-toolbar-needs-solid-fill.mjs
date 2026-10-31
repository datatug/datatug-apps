#!/usr/bin/env node
/**
 * check-submit-in-toolbar-needs-solid-fill.mjs
 *
 * Rule (UI bible buttons.md § Fill, modals.md): inside `ion-buttons` of an
 * `ion-toolbar` (a page header, a page footer or a modal footer) Ionic's
 * default fill is `clear`, so a submit there renders as coloured text with
 * no button shape and users miss it (founder, 2026-10-29). A submit-like
 * `ion-button` there must set `fill="solid"` (a bound `[fill]` counts).
 *
 * Submit-like: `type="submit"`, or a label starting Save/Create/Submit/Add/
 * Apply/Send/Run/Connect/Import/Publish/Start/Update/Confirm/Continue/...;
 * quoted strings inside an interpolated label count. Inside `ion-footer >
 * ion-buttons`, a label that is only interpolation (e.g. `{{ saveLabel() }}`)
 * counts too, because a footer's end button is its confirm action.
 * Dismiss labels (Cancel/Close/Done/Back/...) and icon-only buttons never do.
 *
 * Engine, allowlist format and flags: tools/forms-ux-guard.mjs.
 * Allowlist: tools/submit-in-toolbar-needs-solid-fill-allowlist.txt.
 */
import {
  labelFor,
  buttonLabel,
  hasBinding,
  looksLikeDismiss,
  looksLikeSubmit,
  runIfMain,
  staticAttr,
} from './forms-ux-guard.mjs';

export const rule = {
  name: 'submit-in-toolbar-needs-solid-fill',
  doc: 'See tools/check-submit-in-toolbar-needs-solid-fill.mjs and the UI bible buttons.md § Fill: a submit in ion-buttons needs fill="solid".',
  check(el, ancestors) {
    if (el.name !== 'ion-button') return undefined;
    const names = ancestors.map((a) => a.name);
    const buttons = names.lastIndexOf('ion-buttons');
    if (buttons < 0 || !names.slice(0, buttons).includes('ion-toolbar'))
      return undefined;
    if (staticAttr(el, 'fill') === 'solid' || hasBinding(el, 'fill'))
      return undefined;
    if (looksLikeDismiss(el)) return undefined;
    const { text, interpolated, literals } = buttonLabel(el);
    const inFooter = names.includes('ion-footer');
    const submit =
      looksLikeSubmit(el) ||
      (inFooter && interpolated && !text && !literals.length);
    if (!submit) return undefined;
    const fill = staticAttr(el, 'fill');
    return `submit "${labelFor(el)}" in ion-buttons has ${fill ? `fill="${fill}"` : 'no fill (Ionic default: clear)'}; set fill="solid"`;
  },
};

runIfMain(import.meta.url, rule);
