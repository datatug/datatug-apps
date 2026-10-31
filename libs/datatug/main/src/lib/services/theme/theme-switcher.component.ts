import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
} from '@angular/core';
import {
  IonIcon,
  IonLabel,
  IonSegment,
  IonSegmentButton,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import { contrastOutline, moonOutline, sunnyOutline } from 'ionicons/icons';
import { isThemeMode, ThemeService } from './theme.service';

/** Compact Light / Dark / Auto control. */
@Component({
  selector: 'sneat-theme-switcher',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonSegment, IonSegmentButton, IonIcon, IonLabel],
  template: `
    <ion-segment
      class="theme-switcher"
      [attr.aria-label]="labels().name"
      data-testid="theme-switcher"
      [value]="theme.mode()"
      (ionChange)="onChange($event.detail.value)"
    >
      <ion-segment-button
        layout="icon-start"
        value="light"
        data-testid="theme-light"
      >
        <ion-icon name="sunny-outline" aria-hidden="true" />
        <ion-label>{{ labels().light }}</ion-label>
      </ion-segment-button>
      <ion-segment-button
        layout="icon-start"
        value="dark"
        data-testid="theme-dark"
      >
        <ion-icon name="moon-outline" aria-hidden="true" />
        <ion-label>{{ labels().dark }}</ion-label>
      </ion-segment-button>
      <ion-segment-button
        layout="icon-start"
        value="auto"
        data-testid="theme-auto"
      >
        <ion-icon name="contrast-outline" aria-hidden="true" />
        <ion-label>{{ labels().auto }}</ion-label>
      </ion-segment-button>
    </ion-segment>
  `,
  styles: `
    :host {
      display: block;
      width: 100%;
      max-width: 20rem;
      container-type: inline-size;
    }
    ion-segment.theme-switcher {
      --background: transparent;
      background: transparent;
    }
    ion-segment-button {
      min-height: 44px;
      --padding-start: 4px;
      --padding-end: 4px;
      --indicator-color: var(--ion-color-primary);
      --color-checked: var(--ion-color-primary);
      --color: var(--ion-text-color);
    }
    ion-segment-button.ios {
      --color-checked: var(--ion-color-primary-contrast);
    }
    ion-label,
    ion-icon {
      color: inherit;
    }
    ion-segment-button ion-icon {
      margin: 0 6px 0 0;
    }
    @container (max-width: 132px) {
      ion-segment-button {
        min-width: 44px;
        --padding-start: 0;
        --padding-end: 0;
      }
      ion-segment-button ion-icon {
        margin: 0;
      }
      ion-label {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip-path: inset(50%);
        white-space: nowrap;
      }
    }
  `,
})
export class ThemeSwitcherComponent {
  readonly labels = input({
    name: 'Colour theme',
    light: 'Light',
    dark: 'Dark',
    auto: 'Auto',
  });
  protected readonly theme = inject(ThemeService);

  constructor() {
    addIcons({ sunnyOutline, moonOutline, contrastOutline });
  }

  protected onChange(value: unknown): void {
    if (isThemeMode(value)) {
      this.theme.setMode(value);
    }
  }
}
