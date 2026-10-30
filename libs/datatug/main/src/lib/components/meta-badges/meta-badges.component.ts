import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { IonBadge } from '@ionic/angular';

export interface MetaBadge {
  readonly label: string;
  readonly value: string;
  /** Ionic colour; defaults to `medium`. */
  readonly color?: string;
}

/**
 * A row of small `label: value` badges (for example Store, Branch, Space, Access of a project) for a page's content
 * header. Extra content (a link, a button) can be projected after the badges and shares the row.
 */
@Component({
  selector: 'sneat-datatug-meta-badges',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonBadge],
  template: `
    <div class="badges">
      <div class="badge-list" role="list" [attr.aria-label]="groupLabel()">
        @for (badge of items(); track badge.label) {
          <ion-badge
            role="listitem"
            [color]="badge.color ?? 'medium'"
            [attr.data-badge]="badge.label"
            ><span class="badge-label">{{ badge.label }}:</span>
            {{ badge.value }}</ion-badge
          >
        }
      </div>
      <ng-content />
    </div>
  `,
  styles: `
    :host {
      display: block;
    }
    .badges,
    .badge-list {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px 8px;
    }
    ion-badge {
      font-weight: 500;
      padding: 4px 8px;
    }
    .badge-label {
      font-weight: 400;
      opacity: 0.85;
    }
  `,
})
export class MetaBadgesComponent {
  readonly items = input.required<readonly MetaBadge[]>();
  readonly groupLabel = input<string | undefined>(undefined);
}
