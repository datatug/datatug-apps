import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { IonButton, IonIcon } from '@ionic/angular';
import { addIcons } from 'ionicons';
import { shareSocialOutline } from 'ionicons/icons';
import { IProjectRef, isSharedProjectRef } from '../core/project-context';
import { projectPageHref } from '../nav/project-page-href';

addIcons({ shareSocialOutline });

/** The Overview's Share action: opens the project's `share` page. Shown for DataTug Cloud Space projects only. */
@Component({
  selector: 'sneat-datatug-project-share-action',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, IonButton, IonIcon],
  styles: `
    :host {
      display: flex;
      justify-content: flex-end;
    }
  `,
  template: `
    @if (shareLink(); as link) {
      <ion-button
        size="small"
        fill="outline"
        data-testid="overview-share"
        [routerLink]="link"
        ><ion-icon
          slot="start"
          name="share-social-outline"
          aria-hidden="true"
        />
        Share</ion-button
      >
    }
  `,
})
export class ProjectShareActionComponent {
  private readonly router = inject(Router);
  readonly projectRef = input<IProjectRef | undefined>();

  protected readonly shareLink = computed(() => {
    const ref = this.projectRef();
    return ref && isSharedProjectRef(ref)
      ? this.router.parseUrl(projectPageHref(ref, 'share'))
      : undefined;
  });
}
