import {
  ChangeDetectionStrategy,
  Component,
  input,
  output,
} from '@angular/core';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonSegment } from '@ionic/angular/ion-segment';
import { IonSegmentButton } from '@ionic/angular/ion-segment-button';

/** The mobile workspace's own navigation surface; desktop keeps both panes visible. */
@Component({
  selector: 'datatug-workspace-pane-navigation',
  imports: [IonLabel, IonSegment, IonSegmentButton],
  template: `<ion-segment
    [value]="value()"
    (ionChange)="select($event.detail.value)"
    [attr.aria-label]="
      locale() === 'ru' ? 'Редактор и результаты' : 'Editors and results'
    "
  >
    <ion-segment-button value="editors"
      ><ion-label>{{
        locale() === 'ru' ? 'Редакторы' : 'Editors'
      }}</ion-label></ion-segment-button
    >
    <ion-segment-button value="results"
      ><ion-label>{{
        locale() === 'ru' ? 'Результаты' : 'Results'
      }}</ion-label></ion-segment-button
    >
  </ion-segment>`,
  styles: `
    :host {
      display: none;
    }
    @media (max-width: 720px) {
      :host {
        display: block;
        position: sticky;
        top: 0;
        z-index: 3;
        background: var(--ion-background-color);
        margin-bottom: 0.5rem;
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkspacePaneNavigationComponent {
  readonly locale = input.required<'en' | 'ru'>();
  readonly value = input.required<'editors' | 'results'>();
  readonly paneRequested = output<'editors' | 'results'>();
  select(value: unknown): void {
    if (value === 'editors' || value === 'results')
      this.paneRequested.emit(value);
  }
}
