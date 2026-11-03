import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { IonIcon, IonItem, IonLabel, IonList, IonNote } from '@ionic/angular';
import { addIcons } from 'ionicons';
import { alertCircleOutline } from 'ionicons/icons';
import { BASIS_UNAVAILABLE_TEXT } from './perimeter-grammar';
import { ExplanationStep } from './perimeter.models';

addIcons({ alertCircleOutline });

/**
 * Renders the evaluator's explanation chain in the order returned, top (strongest) first. The UI never
 * reconstructs or reorders it. A step whose basis is `unknown` says so explicitly.
 */
@Component({
  selector: 'sneat-datatug-access-explanation',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonIcon, IonItem, IonLabel, IonList, IonNote],
  template: `
    @if (steps().length) {
      <ion-list lines="none" aria-label="Why this access exists">
        @for (step of steps(); track $index) {
          <ion-item class="step" [attr.data-basis]="step.basis ?? 'known'">
            <ion-label class="ion-text-wrap">
              <span class="index">{{ $index + 1 }}.</span>
              @if (step.basis === 'unknown') {
                <ion-icon name="alert-circle-outline" aria-hidden="true" />
                <span class="text">{{ unavailable }}</span>
                @if (step.text) {
                  <span class="detail"> ({{ step.text }})</span>
                }
              } @else if (step.href) {
                <a class="text" [href]="step.href">{{ step.text }}</a>
              } @else {
                <span class="text">{{ step.text }}</span>
              }
            </ion-label>
            @if (step.sourceKind) {
              <ion-note slot="end" class="source">{{
                step.sourceKind
              }}</ion-note>
            }
          </ion-item>
        }
      </ion-list>
    } @else {
      <p class="empty">No explanation was returned.</p>
    }
    @if (result()) {
      <p class="result"><strong>Result:</strong> {{ result() }}</p>
    }
  `,
})
export class AccessExplanationComponent {
  readonly steps = input<readonly ExplanationStep[]>([]);
  /** The evaluator's own result line, rendered as returned. */
  readonly result = input<string | null>(null);
  protected readonly unavailable = BASIS_UNAVAILABLE_TEXT;
}
