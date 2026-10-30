import { ChangeDetectionStrategy, Component, inject, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { IonButton, IonButtons, IonContent, IonHeader, IonTitle, IonToolbar, ModalController } from '@ionic/angular';
import { DetectiveDemoStarterComponent } from '../../detective/detective-demo-starter.component';

@Component({
  selector: 'sneat-datatug-new-item-destination',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonButton, IonButtons, IonContent, IonHeader, IonTitle, IonToolbar, DetectiveDemoStarterComponent],
  template: `<ion-header><ion-toolbar><ion-title>New {{ kind }}</ion-title><ion-buttons slot="end"><ion-button (click)="close()">Cancel</ion-button></ion-buttons></ion-toolbar></ion-header>
    <ion-content class="ion-padding"><p>This project is read-only here. Create your {{ kind }} in a private project with sample data, or choose an existing writable project.</p>
      <sneat-datatug-detective-demo-starter [destination]="kind === 'board' ? 'new-board' : 'new-meaning'" (opened)="close()" />
      <ion-button fill="outline" (click)="chooseProject()">Choose another project</ion-button>
    </ion-content>`,
})
export class NewItemDestinationComponent {
  kind: 'board' | 'meaning' = 'board';
  private readonly modals = inject(ModalController);
  private readonly router = inject(Router);
  private readonly starter = viewChild(DetectiveDemoStarterComponent);
  async close(): Promise<void> { this.starter()?.cancel(); await this.modals.dismiss(); }
  async chooseProject(): Promise<void> { await this.close(); await this.router.navigateByUrl('/home'); }
}
