#!/usr/bin/env node
/**
 * check-no-submit-in-page-footer.mjs
 *
 * Rule (UI bible forms.md § Submit, page-layout.md § Footer): on a routed
 * page a form's submit is never in a page-level `ion-footer`; it is a solid
 * `expand="block"` button directly under the form's last field. Founder,
 * 2026-10-29: "That button should be right under end of form."
 *
 * A violation is a submit-like `ion-button` or `<button>` (`type="submit"`,
 * or a label starting Save/Create/Submit/Apply/Send/Run/Connect/Import/
 * Publish/Update/Confirm/Continue; quoted strings in an interpolated label
 * count) anywhere inside an `ion-footer`, unless the footer is a modal's:
 * - the footer is inside an inline `<ion-modal>`, or
 * - the file is a modal or dialog component (its path says modal/dialog/
 *   popover, or its component class dismisses a ModalController or extends
 *   SneatBaseModalComponent), or
 * - the footer carries the `composer-footer` class: a chat composer whose
 *   question box and Send stay docked by design.
 * "Add" is not listed: a persistent summary footer with an "Add" is a
 * sanctioned whole-page footer (page-layout.md).
 *
 * Engine, allowlist format and flags: tools/forms-ux-guard.mjs.
 * Allowlist: tools/no-submit-in-page-footer-allowlist.txt.
 */
import {
  labelFor,
  classes,
  looksLikeDismiss,
  looksLikeSubmit,
  runIfMain,
} from './forms-ux-guard.mjs';

const FOOTER_SUBMIT =
  /^(save|create|submit|apply|send|run|connect|import|publish|update|confirm|continue)\b/i;
const MODAL_PATH = /(modal|dialog|popover)/i;
const MODAL_SOURCE =
  /SneatBaseModalComponent|dismissModal\(|(modalCtrl|modalController|ModalController|modal)\??\.dismiss\(/;

/** Whether the template belongs to a modal component (not a routed page). */
export function isModalFile(file = {}) {
  return MODAL_PATH.test(file.rel ?? file.path ?? '') || MODAL_SOURCE.test(file.ts ?? '');
}

export const rule = {
  name: 'no-submit-in-page-footer',
  doc: 'See tools/check-no-submit-in-page-footer.mjs and the UI bible forms.md § Submit: a page submit goes right under the last field, not in an ion-footer.',
  check(el, ancestors, file) {
    if (el.name !== 'ion-button' && el.name !== 'button') return undefined;
    const footer = ancestors.findLast((a) => a.name === 'ion-footer');
    if (!footer) return undefined;
    if (ancestors.some((a) => a.name === 'ion-modal')) return undefined;
    if (classes(footer).includes('composer-footer')) return undefined;
    if (isModalFile(file)) return undefined;
    if (looksLikeDismiss(el) || !looksLikeSubmit(el, FOOTER_SUBMIT))
      return undefined;
    return `submit "${labelFor(el, FOOTER_SUBMIT)}" is in a page ion-footer; put a solid expand="block" button right under the form's last field`;
  },
};

runIfMain(import.meta.url, rule);
