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
      /* The one side inset of every card on the page: read by list cards and notice cards. */
      --datatug-card-inset: 16px;
    }
    /* Plain cards placed directly in the page body get the same inset (direct children only, nothing nested). */
    :host > ::ng-deep ion-card {
      margin-inline: var(--datatug-card-inset);
    }
  `,
})
export class PageContentComponent {}
