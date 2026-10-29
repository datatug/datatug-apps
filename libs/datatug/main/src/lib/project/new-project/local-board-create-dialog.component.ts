import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { IonButton, IonButtons, IonContent, IonHeader, IonInput, IonItem, IonSpinner, IonTitle, IonToolbar, ModalController } from '@ionic/angular';
import { firstValueFrom } from 'rxjs';
import { equalProjectRef, IProjectRef } from '../../core/project-context';
import { projectPageHref } from '../../nav/project-page-href';
import { DatatugBoardService } from '../../board/core/datatug-board.service';
import { ProjectContextService } from '../../services/project/project-context.service';

@Component({
  selector: 'sneat-datatug-local-board-create-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, IonButton, IonButtons, IonContent, IonHeader, IonInput, IonItem, IonSpinner, IonTitle, IonToolbar],
  template: `<ion-header><ion-toolbar><ion-title>New board</ion-title><ion-buttons slot="end"><ion-button (click)="cancel()" [disabled]="busy()">Cancel</ion-button></ion-buttons></ion-toolbar></ion-header>
    <ion-content class="ion-padding">
      <ion-item><ion-input label="Board name" labelPlacement="stacked" [maxlength]="120" [(ngModel)]="name" [disabled]="busy()" (keyup.enter)="create()" /></ion-item>
      @if (error()) { <p role="alert">{{ error() }}</p> }
      <ion-button (click)="create()" [disabled]="busy() || !name.trim()">@if (busy()) { <ion-spinner slot="start" /> }{{ busy() ? 'Creating…' : 'Create board' }}</ion-button>
    </ion-content>`,
})
export class LocalBoardCreateDialogComponent {
  projectRef?: IProjectRef;
  name = '';
  readonly busy = signal(false);
  readonly error = signal('');
  private readonly boards = inject(DatatugBoardService);
  private readonly context = inject(ProjectContextService);
  private readonly modals = inject(ModalController);
  private readonly router = inject(Router);
  async cancel(): Promise<void> { if (!this.busy()) await this.modals.dismiss(undefined, 'cancel'); }
  async create(): Promise<void> {
    const ref = this.projectRef;
    if (!ref || this.busy() || !this.name.trim()) return;
    if (!equalProjectRef(ref, this.context.current)) { this.error.set('The project changed. Close this dialog and try again.'); return; }
    this.busy.set(true); this.error.set('');
    try {
      const board = await firstValueFrom(this.boards.createNewBoard({projectRef: ref, name: this.name.trim()}));
      if (!board.id) throw new Error('Missing board identity');
      await this.modals.dismiss(board, 'created');
      if (!equalProjectRef(ref, this.context.current)) return;
      await this.router.navigateByUrl(projectPageHref(ref, ['board', board.id]), {replaceUrl: true});
    } catch { this.error.set('The board could not be created. Check your connection and permission, then try again.'); }
    finally { this.busy.set(false); }
  }
}
