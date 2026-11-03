import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';
import { IonChip, IonIcon } from '@ionic/angular';
import { addIcons } from 'ionicons';
import {
  helpCircleOutline,
  hardwareChipOutline,
  personOutline,
  serverOutline,
} from 'ionicons/icons';
import { AccessSubject } from '../../data-access/data-access.models';
import { lookup } from './perimeter.models';

addIcons({
  helpCircleOutline,
  hardwareChipOutline,
  personOutline,
  serverOutline,
});

const KINDS: Readonly<Record<string, { icon: string; label: string }>> = {
  user: { icon: 'person-outline', label: 'Person' },
  service: { icon: 'server-outline', label: 'Service' },
  agent: { icon: 'hardware-chip-outline', label: 'Agent' },
};

/** Person, service or agent chip: kind icon plus kind text plus name. */
@Component({
  selector: 'sneat-datatug-subject-chip',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonChip, IonIcon],
  styles: `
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
    <ion-chip [attr.data-kind]="subject().kind">
      <span class="sr-only">{{ aria() }}</span>
      <ion-icon [attr.name]="kind().icon" aria-hidden="true" />
      <span class="kind" aria-hidden="true">{{ kind().label }}</span>
      <span class="name" aria-hidden="true">{{ name() }}</span>
    </ion-chip>
  `,
})
export class SubjectChipComponent {
  readonly subject = input.required<AccessSubject>();
  /** Display name, for example a contact's name; falls back to the subject id. */
  readonly label = input<string | null>(null);

  protected readonly kind = computed(
    () =>
      lookup(KINDS, this.subject().kind) ?? {
        icon: 'help-circle-outline',
        label: 'Unknown kind',
      },
  );
  protected readonly name = computed(() => this.label() || this.subject().id);
  protected readonly aria = computed(
    () => `${this.kind().label} ${this.name()}`,
  );
}
