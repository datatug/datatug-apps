import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonButton } from '@ionic/angular/ion-button';
import { IonCard } from '@ionic/angular/ion-card';
import { IonCardContent } from '@ionic/angular/ion-card-content';
import { IonChip } from '@ionic/angular/ion-chip';
import { IonItemDivider } from '@ionic/angular/ion-item-divider';
import { IonLabel } from '@ionic/angular/ion-label';
import type { CheckoutConfig } from './checkout-contracts';

@Component({
  selector: 'datatug-business-coming-soon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    IonButton,
    IonCard,
    IonCardContent,
    IonChip,
    IonItemDivider,
    IonLabel,
  ],
  template: `
    <ion-card aria-labelledby="business-coming-soon-heading">
      <ion-item-divider color="light">
        <ion-label id="business-coming-soon-heading"
          >DataTug Business</ion-label
        >
        <ion-chip slot="end" color="warning">Coming soon</ion-chip>
      </ion-item-divider>
      <ion-card-content>
        <p role="status" aria-live="polite">
          {{ message() || 'DataTug Business is coming soon.' }}
        </p>
        <p>
          Business checkout is not open yet. DataTug Pro is available now for
          your personal space.
        </p>
        <ion-button
          expand="block"
          routerLink="/subscribe"
          [queryParams]="
            mode() === 'test'
              ? { plan: 'pro', period: 'monthly', checkout: 'test' }
              : { plan: 'pro', period: 'monthly' }
          "
          >Subscribe to DataTug Pro</ion-button
        >
      </ion-card-content>
    </ion-card>
  `,
  styles: ':host { display: contents; }',
})
export class BusinessComingSoonComponent {
  readonly mode = input.required<CheckoutConfig['mode']>();
  readonly message = input<string>();
}
