import { IProjectRef } from '../../core/project-context';
import { ProjectMutationService } from '../../services/project/project-mutation.service';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router } from '@angular/router';
import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonTitle,
  IonToolbar,
  ModalController,
} from '@ionic/angular';

@Component({
  selector: 'sneat-datatug-new-item-destination',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonButton, IonButtons, IonContent, IonHeader, IonTitle, IonToolbar],
  template: `<ion-header
      ><ion-toolbar
        ><ion-title>New {{ kind }}</ion-title
        ><ion-buttons slot="end"
          ><ion-button (click)="close()">Cancel</ion-button></ion-buttons
        ></ion-toolbar
      ></ion-header
    >
    <ion-content class="ion-padding"
      ><p>
        This connection is read-only. Open this project with a running DataTug
        agent to edit its files, or choose an editable project.
      </p>
      @if (githubProject()) {
        <ion-button (click)="fork()">Fork project</ion-button>
      }
      <ion-button fill="outline" (click)="chooseProject()"
        >Choose an editable project</ion-button
      >
    </ion-content>`,
})
export class NewItemDestinationComponent {
  projectRef?: IProjectRef;
  private readonly mutations = inject(ProjectMutationService);
  githubProject(): boolean {
    return ['github', 'github.com'].includes(this.projectRef?.storeId ?? '');
  }
  async fork(): Promise<void> {
    const ref = this.projectRef;
    await this.close();
    await this.mutations.fork(ref);
  }
  kind: 'board' | 'meaning' = 'board';
  private readonly modals = inject(ModalController);
  private readonly router = inject(Router);
  async close(): Promise<void> {
    await this.modals.dismiss();
  }
  async chooseProject(): Promise<void> {
    await this.close();
    await this.router.navigateByUrl('/home');
  }
}
