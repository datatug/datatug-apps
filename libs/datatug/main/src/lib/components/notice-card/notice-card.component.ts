import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import {
  IonCard,
  IonCardContent,
  IonIcon,
  IonItemDivider,
  IonLabel,
} from '@ionic/angular';

export type NoticeTone = 'light' | 'warning' | 'danger';

/**
 * A notice or warning card: the standard divider header (its colour follows `tone`), the message as projected
 * content and the actions projected with the `noticeActions` attribute. Message and actions share one line on wide
 * screens; the actions wrap below, right-aligned, on a narrow one.
 *
 * The tone is three static headers behind a `@switch` (not a bound `[color]`), so `check:card-headers` accepts it.
 */
@Component({
  selector: 'sneat-datatug-notice-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgTemplateOutlet,
    IonCard,
    IonCardContent,
    IonIcon,
    IonItemDivider,
    IonLabel,
  ],
  template: `
    <ng-template #title>
      @if (icon(); as name) {
        <ion-icon slot="start" [name]="name" aria-hidden="true" />
      }
      <ion-label
        ><h2>{{ cardTitle() }}</h2></ion-label
      >
    </ng-template>
    <ion-card [attr.data-testid]="testId()" [attr.data-tone]="tone()">
      @switch (tone()) {
        @case ('warning') {
          <ion-item-divider color="warning" class="tone-warning">
            <ng-container [ngTemplateOutlet]="title" />
          </ion-item-divider>
        }
        @case ('danger') {
          <ion-item-divider color="danger" class="tone-danger">
            <ng-container [ngTemplateOutlet]="title" />
          </ion-item-divider>
        }
        @default {
          <ion-item-divider color="light">
            <ng-container [ngTemplateOutlet]="title" />
          </ion-item-divider>
        }
      }
      <ion-card-content class="notice-row">
        <div class="notice-text"><ng-content /></div>
        <div class="notice-actions">
          <ng-content select="[noticeActions]" />
        </div>
      </ion-card-content>
    </ion-card>
  `,
  styles: `
    :host {
      display: block;
    }
    ion-card {
      margin-inline: var(--datatug-card-inset, 16px);
    }
    /* The app's global divider rule (styles.scss) paints every divider light; the status tones keep Ionic's colours. */
    .tone-warning {
      --background: var(--ion-color-warning);
      --color: var(--ion-color-warning-contrast);
      background: var(--ion-color-warning);
      color: var(--ion-color-warning-contrast);
    }
    .tone-danger {
      --background: var(--ion-color-danger);
      --color: var(--ion-color-danger-contrast);
      background: var(--ion-color-danger);
      color: var(--ion-color-danger-contrast);
    }
    h2 {
      margin: 0;
      font-size: 1rem;
      font-weight: 600;
    }
    .notice-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px 16px;
    }
    .notice-text {
      flex: 1 1 18rem;
    }
    .notice-text ::ng-deep p {
      margin: 0;
    }
    .notice-text ::ng-deep p + p {
      margin-top: 8px;
    }
    .notice-actions {
      flex: 0 0 auto;
      margin-inline-start: auto;
    }
    .notice-actions:empty {
      display: none;
    }
  `,
})
export class NoticeCardComponent {
  readonly cardTitle = input.required<string>();
  readonly tone = input<NoticeTone>('light');
  /** Optional ionicon name shown before the title. */
  readonly icon = input<string | undefined>(undefined);
  readonly testId = input<string | undefined>(undefined);
}
