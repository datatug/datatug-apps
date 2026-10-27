import {
  Component,
  ChangeDetectionStrategy,
  HostListener,
  input,
} from '@angular/core';
import { IonApp } from '@ionic/angular/ion-app';
import { IonButton } from '@ionic/angular/ion-button';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonCard } from '@ionic/angular/ion-card';
import { IonCardContent } from '@ionic/angular/ion-card-content';
import { IonCheckbox } from '@ionic/angular/ion-checkbox';
import { IonContent } from '@ionic/angular/ion-content';
import { IonFooter } from '@ionic/angular/ion-footer';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonInput } from '@ionic/angular/ion-input';
import { IonItem } from '@ionic/angular/ion-item';
import { IonItemDivider } from '@ionic/angular/ion-item-divider';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonSelect } from '@ionic/angular/ion-select';
import { IonSelectOption } from '@ionic/angular/ion-select-option';
import { IonSegment } from '@ionic/angular/ion-segment';
import { IonSegmentButton } from '@ionic/angular/ion-segment-button';
import { IonSpinner } from '@ionic/angular/ion-spinner';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { SqlEditorComponent } from '@datatug/query-ui/sql-editor';
import { ResultsGridComponent } from '@datatug/query-ui/results-grid';
import { LocalWorkspaceController } from './local-workspace-controller';
@Component({
  selector: 'datatug-local-workspace',
  imports: [
    IonApp,
    IonButton,
    IonButtons,
    IonCard,
    IonCardContent,
    IonCheckbox,
    IonContent,
    IonFooter,
    IonHeader,
    IonInput,
    IonItem,
    IonItemDivider,
    IonLabel,
    IonSelect,
    IonSelectOption,
    IonSegment,
    IonSegmentButton,
    IonSpinner,
    IonTitle,
    IonToolbar,
    SqlEditorComponent,
    ResultsGridComponent,
  ],
  templateUrl: './local-workspace.component.html',
  styleUrl: './local-workspace.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LocalWorkspaceComponent {
  readonly controller = input.required<LocalWorkspaceController>();
  readonly brand = input('QueryDock');
  readonly suffix = input('.run');
  readonly privacyNotice = input<string>();
  @HostListener('document:keydown', ['$event']) onKey(
    event: KeyboardEvent,
  ): void {
    this.controller().onKey(event);
  }
}
