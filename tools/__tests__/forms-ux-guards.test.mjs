// Unit tests for the forms-UX template guards and their shared engine.
// Run: node --test tools/__tests__/forms-ux-guards.test.mjs
// (`pnpm run test:check-forms-ux`, wired into CI next to check:card-headers.)
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  compare,
  compareToBase,
  parseAllowlist,
  runRule,
} from '../forms-ux-guard.mjs';
import { rule as toolbarFill } from '../check-submit-in-toolbar-needs-solid-fill.mjs';
import { rule as pageFooter, isModalFile } from '../check-no-submit-in-page-footer.mjs';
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

  test('inline modals, modal files and composer footers pass', () => {
    assert.equal(count(pageFooter, `<ion-modal><ng-template>${footer('<ion-button fill="solid">Save</ion-button>')}</ng-template></ion-modal>`), 0);
    assert.equal(count(pageFooter, footer('<ion-button>Save</ion-button>'), { rel: 'libs/a/edit-modal.component.html', ts: '' }), 0);
    assert.equal(
      count(pageFooter, footer('<ion-button>Save</ion-button>'), {
        rel: 'libs/a/a.component.html',
        ts: 'class A { save() { this.modalCtrl.dismiss(); } }',
      }),
      0,
    );
    assert.equal(count(pageFooter, `<ion-footer class="composer-footer"><ion-toolbar><ion-buttons><ion-button>Send</ion-button></ion-buttons></ion-toolbar></ion-footer>`), 0);
  });

  test('a summary footer "Add" and dismiss buttons pass', () => {
    assert.equal(count(pageFooter, footer('<ion-button>Add member</ion-button><ion-button>Cancel</ion-button>')), 0);
  });

  test('modal file detection', () => {
    assert.equal(isModalFile({ rel: 'libs/x/new-card-dialog.component.html' }), true);
    assert.equal(isModalFile({ rel: 'libs/x/x.component.html', ts: 'extends SneatBaseModalComponent' }), true);
    assert.equal(isModalFile({ rel: 'libs/x/x-page.component.html', ts: 'this.modalController.create()' }), false);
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

  test('shrink-only against the base allowlist', () => {
    const base = parseAllowlist('libs/a.html: 2 # r\n');
    assert.deepEqual(compareToBase(parseAllowlist('libs/a.html: 1 # r'), base), []);
    assert.match(compareToBase(parseAllowlist('libs/a.html: 3 # r'), base)[0], /rose from 2 to 3/);
    assert.match(compareToBase(parseAllowlist('libs/c.html: 1 # r'), base)[0], /was added/);
  });
});
