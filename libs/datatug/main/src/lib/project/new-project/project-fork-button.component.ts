import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { IonButton, IonIcon } from '@ionic/angular';
import { copyOutline } from 'ionicons/icons';
import { IProjectRef } from '../../core/project-context';
import { ProjectMutationService } from '../../services/project/project-mutation.service';

@Component({
  selector: 'sneat-datatug-project-fork-button',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonButton, IonIcon],
  template: `@if (githubProject()) { <ion-button (click)="fork()" aria-label="Fork project"><ion-icon slot="start" [icon]="copyIcon" />Fork project</ion-button> }`,
})
export class ProjectForkButtonComponent {
  readonly projectRef = input<IProjectRef>();
  protected readonly copyIcon = copyOutline;
  private readonly mutations = inject(ProjectMutationService);
  protected githubProject(): boolean { return ['github', 'github.com'].includes(this.projectRef()?.storeId ?? ''); }
  protected fork(): void { void this.mutations.fork(this.projectRef()); }
}
