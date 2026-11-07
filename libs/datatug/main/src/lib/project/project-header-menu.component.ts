import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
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
import { addIcons } from 'ionicons';
import {
  ellipsisVertical,
  gitNetworkOutline,
  linkOutline,
  settingsOutline,
  shareSocialOutline,
  terminalOutline,
} from 'ionicons/icons';
import { IProjectRef, isSharedProjectRef } from '../core/project-context';
import { projectPageHref } from '../nav/project-page-href';

let nextMenuId = 0;

/**
 * The project header's ⋯ menu, a popover for every project: Share (DataTug Cloud Space projects), the project's
 * Settings page, the CodeGrapher graph, Open in terminal (scrolls to the page's card) and Copy link. Archive, Restore and Delete live on the Settings page.
 */
@Component({
  selector: 'sneat-datatug-project-header-menu',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    IonButton,
    IonContent,
    IonIcon,
    IonItem,
    IonLabel,
    IonList,
    IonPopover,
  ],
  styles: `
    :host {
      display: inline-flex;
    }
  `,
  template: `
    @if (projectRef()) {
      <ion-button
        [id]="triggerId"
        aria-label="Project menu"
        aria-haspopup="menu"
        [attr.aria-expanded]="open()"
        data-testid="project-actions"
        ><ion-icon slot="icon-only" name="ellipsis-vertical" aria-hidden="true"
      /></ion-button>
      <ion-popover
        [trigger]="triggerId"
        triggerAction="click"
        alignment="end"
        [dismissOnSelect]="true"
        (willPresent)="open.set(true)"
        (didDismiss)="open.set(false)"
        data-testid="project-menu"
      >
        <ng-template>
          <ion-content>
            <ion-list lines="none" role="menu" aria-label="Project menu">
              @if (shareHref(); as href) {
                <ion-item
                  button
                  [detail]="false"
                  role="menuitem"
                  data-testid="project-menu-share"
                  [routerLink]="href"
                  ><ion-icon
                    slot="start"
                    name="share-social-outline"
                    aria-hidden="true"
                  /><ion-label>Share</ion-label></ion-item
                >
              }
              @if (settingsHref(); as href) {
                <ion-item
                  button
                  [detail]="false"
                  role="menuitem"
                  data-testid="project-menu-settings"
                  [routerLink]="href"
                  ><ion-icon
                    slot="start"
                    name="settings-outline"
                    aria-hidden="true"
                  /><ion-label>Settings</ion-label></ion-item
                >
              }
              <ion-item
                button
                [detail]="false"
                role="menuitem"
                data-testid="project-menu-graph"
                (click)="openGraph.emit()"
                ><ion-icon
                  slot="start"
                  name="git-network-outline"
                  aria-hidden="true"
                /><ion-label>Open graph in CodeGrapher</ion-label></ion-item
              >
              <ion-item
                button
                [detail]="false"
                role="menuitem"
                data-testid="project-menu-terminal"
                (click)="showTerminal()"
                ><ion-icon
                  slot="start"
                  name="terminal-outline"
                  aria-hidden="true"
                /><ion-label>Open in terminal</ion-label></ion-item
              >
              <ion-item
                button
                [detail]="false"
                role="menuitem"
                data-testid="project-menu-copy-link"
                (click)="copyLink()"
                ><ion-icon
                  slot="start"
                  name="link-outline"
                  aria-hidden="true"
                /><ion-label>Copy link</ion-label></ion-item
              >
            </ion-list>
          </ion-content>
        </ng-template>
      </ion-popover>
    }
  `,
})
export class ProjectHeaderMenuComponent {
  private readonly router = inject(Router);
  private readonly toasts = inject(ToastController);
  readonly projectRef = input<IProjectRef | undefined>();
  /** Opening the graph needs the click's user activation for its new tab, so the page opens it on this event. */
  readonly openGraph = output<void>();
  protected readonly triggerId = `project-menu-trigger-${++nextMenuId}`;
  protected readonly open = signal(false);

  protected readonly shareHref = computed(() => {
    const ref = this.projectRef();
    return ref && isSharedProjectRef(ref)
      ? this.router.parseUrl(projectPageHref(ref, 'share'))
      : undefined;
  });

  /** A page the project address does not support resolves to '/': then there is no Settings item. */
  protected readonly settingsHref = computed(() => {
    const ref = this.projectRef();
    const href = ref ? projectPageHref(ref, 'settings') : '/';
    return href === '/' ? undefined : this.router.parseUrl(href);
  });

  constructor() {
    addIcons({
      ellipsisVertical,
      gitNetworkOutline,
      linkOutline,
      settingsOutline,
      shareSocialOutline,
      terminalOutline,
    });
  }

  /** Scrolls the shown page to its "Open in terminal" card (cached Ionic pages stay in the DOM, hidden). */
  protected showTerminal(): void {
    const card = document.querySelector<HTMLElement>(
      '.ion-page:not(.ion-page-hidden) sneat-datatug-open-in-terminal ion-card',
    );
    card?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  protected async copyLink(): Promise<void> {
    let message = 'Link copied';
    try {
      await navigator.clipboard.writeText(location.href);
    } catch {
      message = 'Could not copy the link';
    }
    const toast = await this.toasts.create({ message, duration: 2000 });
    await toast.present();
  }
}
