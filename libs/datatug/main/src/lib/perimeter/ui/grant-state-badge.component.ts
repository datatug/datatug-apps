import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';
import { IonIcon } from '@ionic/angular';
import { addIcons } from 'ionicons';
import {
  alertCircleOutline,
  arrowUndoOutline,
  banOutline,
  checkmarkCircle,
  closeCircleOutline,
  hourglassOutline,
  timeOutline,
} from 'ionicons/icons';
import { GRANT_STATE_GRAMMAR, UNKNOWN_GRANT_STATE } from './perimeter-grammar';
import { formatTimeUtc, lookup, remainingLabel } from './perimeter.models';

addIcons({
  alertCircleOutline,
  arrowUndoOutline,
  banOutline,
  checkmarkCircle,
  closeCircleOutline,
  hourglassOutline,
  timeOutline,
});

/**
 * Grant state as icon plus text, with time remaining computed from the supplied `serverTime`. It never reads the
 * browser clock. The state shown is the server's `effectiveState`; a client-side clock never changes it.
 */
@Component({
  selector: 'sneat-datatug-grant-state-badge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonIcon],
  styles: `
    .badge,
    .visible {
      display: inline-flex;
      align-items: center;
      gap: 4px;
    }
    .sr-only {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip: rect(0 0 0 0);
      white-space: nowrap;
    }
  `,
  template: `
    <span class="badge" [attr.data-state]="stateKey()">
      <span class="sr-only">{{ aria() }}</span>
      <span class="visible" aria-hidden="true">
        <ion-icon [attr.name]="view().icon" />
        <span class="state-label">{{ view().label }}</span>
        @if (timing(); as t) {
          <span class="timing">{{ t }}</span>
        }
      </span>
    </span>
  `,
})
export class GrantStateBadgeComponent {
  /** The server's effective state. An unrecognised value renders as "Unknown state". */
  readonly state = input.required<string>();
  readonly expiresAt = input<string | null>(null);
  /** Server time used for the remaining-time calculation. */
  readonly serverTime = input<string | null>(null);

  private readonly known = computed(() =>
    lookup(GRANT_STATE_GRAMMAR, this.state()),
  );
  protected readonly stateKey = computed(() =>
    this.known() ? this.state() : 'unknown',
  );
  protected readonly view = computed(() => this.known() ?? UNKNOWN_GRANT_STATE);

  /** Only an approved grant shows timing; other states are finished or not yet active. */
  protected readonly timing = computed(() => {
    if (this.state() !== 'approved') return null;
    const end = formatTimeUtc(this.expiresAt(), this.serverTime());
    const rem = remainingLabel(this.expiresAt(), this.serverTime());
    if (!end) return 'end time unknown';
    if (!rem) return `ends ${end}, time left unknown`;
    return rem.ended ? `ended ${end}` : `${rem.label}, ends ${end}`;
  });

  protected readonly aria = computed(() => {
    const t = this.timing();
    return t ? `${this.view().label}, ${t}` : this.view().label;
  });
}
