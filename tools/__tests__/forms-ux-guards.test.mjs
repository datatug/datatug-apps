// Unit tests for the forms-UX template guards and their shared engine.
// Run: node --test tools/__tests__/forms-ux-guards.test.mjs
// (`pnpm run test:check-forms-ux`, wired into CI next to check:card-headers.)
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTemplate } from '@angular/compiler';
import {
  PLACEHOLDER_REASON,
  compare,
  compareToBase,
  declaredSelectors,
  modalHostedTags,
  modalOpenedComponents,
  parseAllowlist,
  runRule,
} from '../forms-ux-guard.mjs';
import { rule as toolbarFill } from '../check-submit-in-toolbar-needs-solid-fill.mjs';
import { rule as pageFooter } from '../check-no-submit-in-page-footer.mjs';
import { rule as colour } from '../check-submit-colour-semantics.mjs';
import { rule as nestedCard } from '../check-nested-card.mjs';

const count = (rule, html, file = { rel: 'libs/x/x-page.component.html', ts: '' }) =>
  runRule(rule, html, 'x.html', 0, file).violations.length;

const footer = (buttons) =>
  `<ion-content></ion-content><ion-footer><ion-toolbar><ion-buttons slot="end">${buttons}</ion-buttons></ion-toolbar></ion-footer>`;

describe('submit-in-toolbar-needs-solid-fill', () => {
  test('the founder case: interpolated Create label in a page footer, no fill', () => {
    assert.equal(
      count(
        toolbarFill,
        footer(
          `<ion-button (click)="create()"><ion-icon name="save-outline" slot="start" /><ion-label>{{ retry ? 'Retry same project operation' : 'Create new project' }}</ion-label></ion-button>`,
        ),
      ),
      1,
    );
  });

  test('a solid or bound fill passes', () => {
    assert.equal(count(toolbarFill, footer(`<ion-button fill="solid">Save</ion-button>`)), 0);
    assert.equal(count(toolbarFill, footer(`<ion-button [fill]="f">Save</ion-button>`)), 0);
    assert.equal(count(toolbarFill, footer(`<ion-button fill="clear">Save</ion-button>`)), 1);
  });

  test('a footer label that is only interpolation counts as a submit', () => {
    assert.equal(count(toolbarFill, footer(`<ion-button>{{ saveLabel() }}</ion-button>`)), 1);
  });

  test('header submit labels count, header interpolation without literals does not', () => {
    const header = (b) => `<ion-header><ion-toolbar><ion-buttons slot="end">${b}</ion-buttons></ion-toolbar></ion-header>`;
    assert.equal(count(toolbarFill, header(`<ion-button [routerLink]="x">Create work</ion-button>`)), 1);
    assert.equal(count(toolbarFill, header(`<ion-button>{{ title() }}</ion-button>`)), 0);
  });

  test('dismiss labels, icon-only buttons and buttons outside ion-buttons pass', () => {
    assert.equal(count(toolbarFill, footer(`<ion-button>Cancel</ion-button><ion-button>Done</ion-button>`)), 0);
    assert.equal(count(toolbarFill, footer(`<ion-button aria-label="Close"><ion-icon name="close-outline" /></ion-button>`)), 0);
    assert.equal(count(toolbarFill, `<ion-content><ion-button>Save</ion-button></ion-content>`), 0);
    assert.equal(count(toolbarFill, `<ion-toolbar><ion-button>Save</ion-button></ion-toolbar>`), 0);
  });

  test('control flow inside ion-buttons is looked through', () => {
    assert.equal(count(toolbarFill, footer(`@if (a) { <ion-button>Send</ion-button> }`)), 1);
  });
});

describe('no-submit-in-page-footer', () => {
  test('a submit in a routed page footer fails', () => {
    assert.equal(count(pageFooter, footer(`<ion-button fill="solid">{{ copy ? 'Copy project' : 'Create new project' }}</ion-button>`)), 1);
    assert.equal(count(pageFooter, `<ion-footer><button type="submit">Go</button></ion-footer>`), 1);
  });

  test('a label that is only interpolation in a page footer fails', () => {
    assert.equal(count(pageFooter, footer('<ion-button>{{ submitLabel() }}</ion-button>')), 1);
  });

  test('"Next" and "Add …" in a page footer fail', () => {
    assert.equal(count(pageFooter, footer('<ion-button>Next</ion-button>')), 1);
    assert.equal(count(pageFooter, footer('<ion-button>Add member</ion-button>')), 1);
    assert.equal(count(pageFooter, footer('<ion-button>Cancel</ion-button><ion-button aria-label="Close"><ion-icon name="close" /></ion-button>')), 0);
  });

  test('a Save or Create in a routed page header fails, a header link does not', () => {
    const header = (b) => `<ion-header><ion-toolbar><ion-buttons slot="end">${b}</ion-buttons></ion-toolbar></ion-header>`;
    assert.equal(count(pageFooter, header('<ion-button fill="solid">Save</ion-button>')), 1);
    assert.equal(count(pageFooter, header('<ion-button fill="solid" (click)="create()">Create</ion-button>')), 1);
    assert.equal(count(pageFooter, header('<ion-button [fill]="f" (click)="saveChanges()"><span>{{ saveButtonLabel() }}</span></ion-button>')), 1);
    assert.equal(count(pageFooter, header('<ion-button fill="solid" [routerLink]="createHref()">Create work</ion-button>')), 0);
    assert.equal(count(pageFooter, header('<ion-button (click)="addDbServer()">Add DB server</ion-button>')), 0);
  });

  test('modal exemption is per element: ion-modal, ng-template or a modal-opened component', () => {
    const save = footer('<ion-button fill="solid">Save</ion-button>');
    assert.equal(count(pageFooter, `<ion-modal><ng-template>${save}</ng-template></ion-modal>`), 0);
    assert.equal(count(pageFooter, `<ng-template #dialog>${save}</ng-template>`), 0);
    assert.equal(count(pageFooter, save, { rel: 'libs/a/a.component.html', ts: '', modalOpened: true }), 0);
    // A dismissModal( call or a "dialog" path is no longer an exemption.
    assert.equal(count(pageFooter, save, { rel: 'libs/a/edit-dialog.component.html', ts: 'dismissModal(); this.modalCtrl.dismiss()' }), 1);
    assert.equal(count(pageFooter, `<ion-footer class="composer-footer"><ion-toolbar><ion-buttons><ion-button>Send</ion-button></ion-buttons></ion-toolbar></ion-footer>`), 0);
  });

  test('modal-opened components: ModalController.create and inline ion-modal hosts', () => {
    const opened = modalOpenedComponents([
      `class P { constructor(private m: ModalController) {} open() { return this.m.create({ component: AddDbServerComponent, componentProps: {} }); } }`,
      `class Q { open() { return this.popover.create({ component: NotAModalComponent }); } }`,
    ]);
    assert.deepEqual([...opened], ['AddDbServerComponent']);
    const { nodes } = parseTemplate(
      `<ion-modal [isOpen]="o"><ng-template><sneat-add-to-dashboard /></ng-template></ion-modal><sneat-page-part />`,
      'x.html',
      {},
    );
    assert.deepEqual([...modalHostedTags([nodes])], ['sneat-add-to-dashboard']);
    assert.deepEqual(declaredSelectors(`@Component({ selector: 'sneat-add-to-dashboard' })`), ['sneat-add-to-dashboard']);
  });
});

describe('submit-colour-semantics', () => {
  test('danger on a non-destructive submit fails', () => {
    assert.equal(count(colour, `<ion-button expand="block" color="danger">Create incident</ion-button>`), 1);
    assert.equal(count(colour, `<ion-button color="danger">{{ busy ? 'Saving' : 'Save' }}</ion-button>`), 1);
  });

  test('danger on a destructive action, and primary submits, pass', () => {
    assert.equal(count(colour, `<ion-button color="danger">Delete</ion-button>`), 0);
    assert.equal(count(colour, `<ion-button color="danger">{{ busy ? 'Revoking access…' : 'Revoke access' }}</ion-button>`), 0);
    assert.equal(count(colour, `<ion-button color="danger" type="submit">Remove member</ion-button>`), 0);
    assert.equal(count(colour, `<ion-button color="primary">Create incident</ion-button>`), 0);
    assert.equal(count(colour, `<ion-button [color]="c">Create</ion-button>`), 0);
    assert.equal(count(colour, `<ion-button color="danger">{{ busy ? 'Revoking access…' : 'Confirm revocation' }}</ion-button>`), 0);
  });

  test('a destructive word later in the label does not excuse danger', () => {
    assert.equal(count(colour, `<ion-button color="danger">Start release</ion-button>`), 1);
    assert.equal(count(colour, `<ion-button color="danger">Create and reset</ion-button>`), 1);
  });
});

describe('nested-card', () => {
  test('a card inside a card fails, through control flow and ng-template', () => {
    assert.equal(count(nestedCard, `<ion-card><ion-card-content><ion-card>x</ion-card></ion-card-content></ion-card>`), 1);
    assert.equal(count(nestedCard, `<ion-card>@if (a) { <ion-card>x</ion-card> }</ion-card>`), 1);
    assert.equal(count(nestedCard, `<ion-card><ng-template><ion-card>x</ion-card></ng-template></ion-card>`), 1);
  });

  test('sibling cards pass', () => {
    assert.equal(count(nestedCard, `<ion-card>a</ion-card><ion-card>b</ion-card>`), 0);
  });
});

describe('engine', () => {
  test('reports the 1-based line, offset for inline templates', () => {
    const { violations } = runRule(nestedCard, `<ion-card>\n<ion-card>x</ion-card></ion-card>`, 'x.html', 10);
    assert.equal(violations[0].line, 12);
  });

  test('allowlist entries need a positive count and a reason', () => {
    for (const bad of ['libs/a.html: 1', 'libs/a.html: 0 # r', 'libs/a.html: x # r', 'libs/a.html # r']) {
      assert.ok(compare(new Map(), parseAllowlist(bad), 'list').some((p) => /MALFORMED/.test(p)), bad);
    }
    assert.deepEqual(compare(new Map([['libs/a.html', 1]]), parseAllowlist('libs/a.html: 1 # owned by lane U2'), 'list'), []);
  });

  test('new and stale entries fail', () => {
    const allow = parseAllowlist('libs/a.html: 2 # reason');
    assert.match(compare(new Map([['libs/a.html', 3]]), allow, 'list')[0], /NEW violation/);
    assert.match(compare(new Map([['libs/a.html', 1]]), allow, 'list')[0], /STALE/);
    assert.match(compare(new Map([['libs/b.html', 1]]), allow, 'list').join('\n'), /NEW violation: libs\/b/);
  });

  test('the --print-allowlist placeholder reason fails until a human edits it', () => {
    const problems = compare(new Map([['libs/a.html', 1]]), parseAllowlist(`libs/a.html: 1 # ${PLACEHOLDER_REASON}`), 'list');
    assert.ok(problems.some((p) => /MALFORMED/.test(p)));
    assert.ok(problems.some((p) => /NEW violation/.test(p)));
  });

  test('a malformed base entry is an error, not an unlimited allowance', () => {
    const base = parseAllowlist('libs/a.html: x # r\n');
    const problems = compareToBase(parseAllowlist('libs/a.html: 5 # r'), base);
    assert.ok(problems.some((p) => /MALFORMED base/.test(p)));
    assert.ok(problems.some((p) => /ALLOWLIST GREW/.test(p)));
  });

  test('shrink-only against the base allowlist', () => {
    const base = parseAllowlist('libs/a.html: 2 # r\n');
    assert.deepEqual(compareToBase(parseAllowlist('libs/a.html: 1 # r'), base), []);
    assert.match(compareToBase(parseAllowlist('libs/a.html: 3 # r'), base)[0], /rose from 2 to 3/);
    assert.match(compareToBase(parseAllowlist('libs/c.html: 1 # r'), base)[0], /was added/);
  });
});
