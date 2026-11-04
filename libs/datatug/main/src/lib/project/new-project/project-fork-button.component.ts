import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import {
  IonButton,
  IonContent,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonPopover,
  ToastController,
} from '@ionic/angular';
import {
  chevronDownOutline,
  cloudUploadOutline,
  copyOutline,
  logoGithub,
} from 'ionicons/icons';
import { IProjectRef } from '../../core/project-context';
import { ProjectMutationService } from '../../services/project/project-mutation.service';
import { DemoCloudCopy } from './demo-cloud-copy';
import { NewProjectService } from './new-project.service';

let nextForkMenuId = 0;

/**
 * The project header's Fork menu: fork the project's GitHub repository, or (for the demo project) clone it to a new
 * DataTug Cloud project. Hidden when neither applies.
 */
@Component({
  selector: 'sneat-datatug-project-fork-button',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [NewProjectService],
  imports: [
    IonButton,
    IonContent,
    IonIcon,
    IonItem,
    IonLabel,
    IonList,
    IonPopover,
  ],
  template: `@if (githubProject() || cloudCopy()) {
    <ion-button
      [id]="triggerId"
      aria-label="Fork project"
      aria-haspopup="menu"
      [attr.aria-expanded]="open()"
      data-testid="project-fork-menu"
      [class.compact-mobile]="compactOnMobile()"
      ><ion-icon slot="start" [icon]="copyIcon" /><span class="fork-label"
        >Fork</span
      ><ion-icon
        slot="end"
        class="fork-caret"
        [icon]="caretIcon"
        aria-hidden="true"
    /></ion-button>
    <ion-popover
      [trigger]="triggerId"
      triggerAction="click"
      alignment="end"
      [dismissOnSelect]="true"
      (willPresent)="open.set(true)"
      (didDismiss)="open.set(false)"
    >
      <ng-template>
        <ion-content>
          <ion-list lines="none" role="menu" aria-label="Fork project">
            @if (githubProject()) {
              <ion-item
                button
                [detail]="false"
                role="menuitem"
                data-testid="project-fork-github"
                (click)="fork()"
                ><ion-icon
                  slot="start"
                  [icon]="githubIcon"
                  aria-hidden="true"
                />
                <ion-label>Fork GitHub repo</ion-label></ion-item
              >
            }
            @if (cloudCopy()) {
              <ion-item
                button
                [detail]="false"
                role="menuitem"
                data-testid="project-fork-cloud"
                [disabled]="cloud.busy()"
                (click)="cloud.copy()"
                ><ion-icon slot="start" [icon]="cloudIcon" aria-hidden="true" />
                <ion-label>{{
                  cloud.busy() ? 'Verifying source…' : 'Clone to Cloud project'
                }}</ion-label></ion-item
              >
            }
          </ion-list>
        </ion-content>
      </ng-template>
    </ion-popover>
  }`,
  styles: [
    `
      .fork-caret {
        font-size: 14px;
        margin-inline-start: 2px;
      }
      @media (max-width: 575px) {
        ion-button.compact-mobile {
          min-width: 44px;
          min-height: 44px;
          --padding-start: 10px;
          --padding-end: 10px;
        }
        .compact-mobile .fork-label,
        .compact-mobile .fork-caret {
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
  /** Offer "Clone to Cloud project": the page knows when the project is the demo with a pinnable published source. */
  readonly cloudCopy = input(false);
  protected readonly copyIcon = copyOutline;
  protected readonly caretIcon = chevronDownOutline;
  protected readonly githubIcon = logoGithub;
  protected readonly cloudIcon = cloudUploadOutline;
  protected readonly triggerId = `project-fork-trigger-${++nextForkMenuId}`;
  protected readonly open = signal(false);
  protected readonly cloud = new DemoCloudCopy();
  private readonly mutations = inject(ProjectMutationService);
  private readonly toasts = inject(ToastController);

  constructor() {
    effect(() => {
      const message = this.cloud.error();
      if (message)
        void this.toasts
          .create({ message, duration: 4000, color: 'warning' })
          .then((toast) => toast.present());
    });
  }

  protected githubProject(): boolean {
    return ['github', 'github.com'].includes(this.projectRef()?.storeId ?? '');
  }
  protected fork(): void {
    void this.mutations.fork(this.projectRef());
  }
}
