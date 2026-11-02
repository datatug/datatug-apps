import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
} from '@angular/core';
import { IonButton, IonIcon } from '@ionic/angular';
import { copyOutline } from 'ionicons/icons';
import { IProjectRef } from '../../core/project-context';
import { ProjectMutationService } from '../../services/project/project-mutation.service';

@Component({
  selector: 'sneat-datatug-project-fork-button',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonButton, IonIcon],
  template: `@if (githubProject()) {
    <ion-button
      (click)="fork()"
      aria-label="Fork project"
      [class.compact-mobile]="compactOnMobile()"
      ><ion-icon slot="start" [icon]="copyIcon" /><span class="fork-label"
        >Fork project</span
      ></ion-button
    >
  }`,
  styles: [
    `
      @media (max-width: 575px) {
        ion-button.compact-mobile {
          min-width: 44px;
          min-height: 44px;
          --padding-start: 10px;
          --padding-end: 10px;
        }
        .compact-mobile .fork-label {
          display: none;
        }
        .compact-mobile ion-icon {
          margin-inline: 0;
        }
      }
    `,
  ],
})
export class ProjectForkButtonComponent {
  readonly projectRef = input<IProjectRef>();
  readonly compactOnMobile = input(false);
  protected readonly copyIcon = copyOutline;
  private readonly mutations = inject(ProjectMutationService);
  protected githubProject(): boolean {
    return ['github', 'github.com'].includes(this.projectRef()?.storeId ?? '');
  }
  protected fork(): void {
    void this.mutations.fork(this.projectRef());
  }
}
