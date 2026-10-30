import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { IonButton, IonItem, IonLabel, IonList, IonMenuToggle } from '@ionic/angular';
import { equalProjectRef } from '../core/project-context';
import { projectPageHref } from '../nav/project-page-href';
import { DatatugNavContextService } from '../services/nav/datatug-nav-context.service';
import { ChatSessionsNavRequest, ChatSessionsNavService } from './chat-sessions-nav.service';

/** The left panel's Chats tab: the current project's chats, and a way to start another. */
@Component({
  selector: 'sneat-datatug-chats-menu',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonButton, IonItem, IonLabel, IonList, IonMenuToggle],
  template: `
    <ion-menu-toggle autoHide="false">
      <ion-button class="ion-margin" expand="block" fill="outline" [disabled]="busy()" (click)="open({ kind: 'new' })">New chat</ion-button>
    </ion-menu-toggle>
    <ion-list lines="full" aria-label="Chats">
      @for (session of sessions(); track session.id) {
        <ion-menu-toggle autoHide="false">
          <ion-item button [disabled]="busy()" [color]="session.id === activeId() ? 'light' : undefined" [attr.aria-current]="session.id === activeId() ? 'page' : null" (click)="open({ kind: 'switch', id: session.id })">
            <ion-label>{{ session.title }}</ion-label>
          </ion-item>
        </ion-menu-toggle>
      } @empty {
        <ion-menu-toggle autoHide="false">
          <ion-item button (click)="openChat()"><ion-label>Open Chat to see this project’s chats</ion-label></ion-item>
        </ion-menu-toggle>
      }
    </ion-list>
  `,
})
export class ChatsMenuComponent {
  private readonly nav = inject(ChatSessionsNavService);
  private readonly router = inject(Router, { optional: true });
  private readonly project = toSignal(inject(DatatugNavContextService).currentProject, { initialValue: undefined });

  /** The published list may belong to the project, store or branch last open in Chat. */
  private readonly sameProject = computed(() => {
    const published = this.nav.projectRef(), current = this.project()?.ref;
    return !!published && !!current && equalProjectRef(published, current);
  });
  readonly sessions = computed(() => (this.sameProject() ? this.nav.sessions() : []));
  readonly activeId = this.nav.activeId;
  readonly busy = this.nav.busy;

  open(request: ChatSessionsNavRequest): void {
    this.nav.request.set(request);
    this.openChat();
  }

  openChat(): void {
    const ref = this.project()?.ref;
    if (ref && !/\/chat(?:[/?#]|$)/.test(this.router?.url ?? '')) {
      void this.router?.navigateByUrl((this.sameProject() && this.nav.url()) || projectPageHref(ref, 'chat', this.router.url));
    }
  }
}
