import {
  ChangeDetectionStrategy,
  Component,
  input,
  model,
} from '@angular/core';
import { IonChip, IonIcon } from '@ionic/angular';
import { checkmarkOutline } from 'ionicons/icons';

export interface SelectableChip {
  readonly id: string;
  readonly label: string;
  /** Ionic colour of the chip while selected; defaults to `primary`. */
  readonly color?: string;
}

/**
 * A row of multi-select `ion-chip`s (any number can be on at once, e.g. a type filter). Per the UI bible
 * (lists.md), a chip is not focusable by itself, so each carries `tabindex="0"`, `role="button"` with `aria-pressed`
 * and Enter/Space handlers. A selected chip is filled and shows a check mark; an unselected one is outlined.
 */
@Component({
  selector: 'sneat-datatug-selectable-chips',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonChip, IonIcon],
  template: `
    <div class="chips" role="group" [attr.aria-label]="groupLabel()">
      @for (chip of items(); track chip.id) {
        <ion-chip
          tabindex="0"
          role="button"
          [attr.aria-pressed]="isSelected(chip.id)"
          [attr.data-chip-id]="chip.id"
          [color]="isSelected(chip.id) ? (chip.color ?? 'primary') : 'medium'"
          [outline]="!isSelected(chip.id)"
          (click)="toggle(chip.id)"
          (keydown.enter)="toggle(chip.id)"
          (keydown.space)="$event.preventDefault(); toggle(chip.id)"
        >
          @if (isSelected(chip.id)) {
            <ion-icon [icon]="checkIcon" aria-hidden="true" />
          }
          {{ chip.label }}
        </ion-chip>
      }
    </div>
  `,
  styles: `
    :host {
      display: block;
    }
    .chips {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
    }
    ion-chip {
      cursor: pointer;
    }
    ion-chip ion-icon {
      font-size: 18px;
      margin-inline: 0 6px;
      flex: none;
    }
    ion-chip:focus-visible {
      outline: 2px solid var(--ion-color-primary);
      outline-offset: 2px;
    }
  `,
})
export class SelectableChipsComponent {
  readonly items = input.required<readonly SelectableChip[]>();
  /** Accessible name of the group, e.g. "Query type". */
  readonly groupLabel = input<string | undefined>(undefined);
  readonly selected = model<ReadonlySet<string>>(new Set());
  protected readonly checkIcon = checkmarkOutline;

  protected isSelected(id: string): boolean {
    return this.selected().has(id);
  }

  protected toggle(id: string): void {
    const next = new Set(this.selected());
    if (!next.delete(id)) next.add(id);
    this.selected.set(next);
  }
}
