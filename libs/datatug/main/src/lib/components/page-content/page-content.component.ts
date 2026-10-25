import { ChangeDetectionStrategy, Component } from '@angular/core';

/**
 * The standard content wrapper of a page body inside `ion-content`: a small top inset and a bottom margin so the last card never sits on the screen edge. Children are laid out in normal flow.
 */
@Component({
  selector: 'sneat-datatug-page-content',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<ng-content />`,
  styles: `
    :host {
      display: block;
      padding-block: 8px 32px;
    }
    /* One side inset for every card on the page, at every width (list cards, notice cards, plain cards). */
    :host ::ng-deep ion-card {
      margin-inline: 16px;
    }
  `,
})
export class PageContentComponent {}
