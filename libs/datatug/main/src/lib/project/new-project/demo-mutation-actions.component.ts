import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { NavigationStart, Router } from '@angular/router';
import { CopyToCloudButtonComponent } from './copy-to-cloud-button.component';
import { DatatugNavContextService } from '../../services/nav/datatug-nav-context.service';
import {
  IonButton,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonPopover,
} from '@ionic/angular';
import { addOutline, ellipsisVertical } from 'ionicons/icons';
import { IProjectRef } from '../../core/project-context';
import { ProjectMutationService } from '../../services/project/project-mutation.service';

/** Demo authoring controls use the same native GitHub fork handoff. */
@Component({
  selector: 'sneat-datatug-demo-mutation-actions',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    IonButton,
    IonIcon,
    IonItem,
    IonLabel,
    IonList,
    IonPopover,
    CopyToCloudButtonComponent,
  ],
  template: `@if (mutations.isDemo(ref())) {
    @if (primary()) {
      <ion-button
        class="datatug-primary-action"
        [attr.aria-label]="primary()"
        (click)="request(primary())"
      >
        <ion-icon slot="start" [icon]="addIcon" aria-hidden="true" />
        <span class="action-label">{{ primary() }}</span>
        <span class="action-label-short" aria-hidden="true">{{
          primary().split(' ')[0]
        }}</span>
      </ion-button>
    }
    @if (copyToCloud() || edit() || remove()) {
      <ion-button
        aria-label="More project actions"
        title="More project actions"
        (click)="menuEvent.set($event)"
      >
        <ion-icon slot="icon-only" [icon]="moreIcon" aria-hidden="true" />
      </ion-button>
      <ion-popover
        [isOpen]="!!menuEvent()"
        [event]="menuEvent()"
        (didDismiss)="menuEvent.set(undefined)"
      >
        <ng-template>
          <ion-list>
            @if (copyToCloud()) {
              <sneat-datatug-copy-to-cloud-button />
            } @else {
              @if (edit()) {
                <ion-item button [detail]="false" (click)="request(edit())"
                  ><ion-label>{{ edit() }}</ion-label></ion-item
                >
              }
              @if (remove()) {
                <ion-item button [detail]="false" (click)="request(remove())"
                  ><ion-label color="danger">{{
                    remove()
                  }}</ion-label></ion-item
                >
              }
            }
          </ion-list>
        </ng-template>
      </ion-popover>
    }
  }`,
})
export class DemoMutationActionsComponent {
  readonly projectRef = input<IProjectRef>();
  private readonly current = toSignal(
    inject(DatatugNavContextService).currentProject,
    { initialValue: undefined },
  );
  protected readonly ref = computed(
    () => this.projectRef() ?? this.current()?.ref,
  );
  readonly primary = input('New item');
  readonly copyToCloud = input(false);
  readonly edit = input('');
  readonly remove = input('');
  protected readonly addIcon = addOutline;
  protected readonly moreIcon = ellipsisVertical;
  protected readonly menuEvent = signal<Event | undefined>(undefined);
  private readonly popover = viewChild(IonPopover);
  protected readonly mutations = inject(ProjectMutationService);
  constructor() {
    inject(Router)
      .events.pipe(takeUntilDestroyed())
      .subscribe((event) => {
        if (
          event instanceof NavigationStart &&
          this.copyToCloud() &&
          this.menuEvent()
        ) {
          // Keep the source-verifying child alive until it starts navigation.
          this.menuEvent.set(undefined);
          void this.popover()?.dismiss();
        }
      });
  }
  protected async request(action: string): Promise<void> {
    const ref = this.ref();
    await this.popover()?.dismiss();
    if (ref !== this.ref()) return;
    await this.mutations.allow(ref, action);
  }
}
