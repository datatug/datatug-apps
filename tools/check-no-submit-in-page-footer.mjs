#!/usr/bin/env node
/**
 * check-no-submit-in-page-footer.mjs
 *
 * Rule (UI bible forms.md § Submit, page-layout.md § Footer): on a routed
 * page a form's submit is never in a page-level `ion-footer` or toolbar; it
 * is a solid `expand="block"` button directly under the form's last field.
 * Founder, 2026-10-29: "That button should be right under end of form."
 *
 * Violations, outside a modal:
 * - in an `ion-footer`: an `ion-button` or `<button>` whose label starts
 *   Save/Create/Submit/Add/Next/Apply/Send/Run/Connect/Import/Publish/Update/
 *   Confirm/Continue (quoted strings in an interpolation count), a
 *   `type="submit"`, or a label that is only interpolation (it cannot be
 *   proven not to be the submit). Dismiss labels (Cancel/Close/Back/...) and
 *   icon-only buttons pass.
 * - in an `ion-header` toolbar: a button labelled Save/Submit/Create/Update/
 *   Apply/Confirm/Publish, or whose (click) calls save*()/submit*()/create*()
 *   (any fill), that does not navigate: a header
 *   `routerLink`/`href` "Create work" opens the create page, it is not the
 *   form's submit.
 *
 * Exempt, per element: inside an inline `<ion-modal>` or an
 * `<ng-template>`; in a component the repository opens through
 * ModalController (`component: X` in a `.create({...})` call) or renders
 * inside an inline `<ion-modal>` (its selector appears there);
 * inside a footer with the `composer-footer` class (a chat composer whose
 * question box and Send stay docked by design).
 *
 * Engine, allowlist format and flags: tools/forms-ux-guard.mjs.
 * Allowlist: tools/no-submit-in-page-footer-allowlist.txt.
 */
import {
  buttonLabel,
  classes,
  clickHandler,
  labelFor,
  looksLikeDismiss,
  looksLikeSubmit,
  navigates,
  runIfMain,
} from './forms-ux-guard.mjs';

const FOOTER_SUBMIT =
  /^(save|create|submit|add|next|apply|send|run|connect|import|publish|update|confirm|continue)\b/i;
const HEADER_SUBMIT = /^(save|submit|create|update|apply|confirm|publish)\b/i;

/** Whether this element renders inside a modal rather than on a routed page. */
export function inModal(ancestors, file = {}) {
  return (
    !!file.modalOpened ||
    ancestors.some((a) => a.name === 'ion-modal' || a.name === 'ng-template')
  );
}

export const rule = {
  name: 'no-submit-in-page-footer',
  doc: 'See tools/check-no-submit-in-page-footer.mjs and the UI bible forms.md § Submit: a page submit goes right under the last field, not in an ion-footer or toolbar.',
  check(el, ancestors, file) {
    if (el.name !== 'ion-button' && el.name !== 'button') return undefined;
    if (inModal(ancestors, file) || looksLikeDismiss(el)) return undefined;
    const footer = ancestors.findLast((a) => a.name === 'ion-footer');
    if (footer) {
      if (classes(footer).includes('composer-footer')) return undefined;
      const { text, interpolated, literals } = buttonLabel(el);
      const onlyInterpolation = interpolated && !text && !literals.length;
      if (!onlyInterpolation && !looksLikeSubmit(el, FOOTER_SUBMIT))
        return undefined;
      return `submit "${labelFor(el, FOOTER_SUBMIT)}" is in a page ion-footer; put a solid expand="block" button right under the form's last field`;
    }
    const names = ancestors.map((a) => a.name);
    if (!names.includes('ion-header') || !names.includes('ion-toolbar'))
      return undefined;
    if (navigates(el)) return undefined;
    // A header button whose label is only interpolation still counts when its
    // click handler saves, submits or creates (e.g. `saveChanges()`).
    const handlerSubmits = /^\s*(this\.)?(save|submit|create)\w*\(/i.test(
      clickHandler(el),
    );
    if (!looksLikeSubmit(el, HEADER_SUBMIT) && !handlerSubmits) return undefined;
    return `submit "${labelFor(el, HEADER_SUBMIT)}" is in the page toolbar; put a solid expand="block" button right under the form's last field`;
  },
};

runIfMain(import.meta.url, rule);
