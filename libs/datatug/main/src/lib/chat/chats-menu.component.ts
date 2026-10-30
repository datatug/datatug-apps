import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { IonButton, IonItem, IonLabel, IonList } from '@ionic/angular';
import { projectPageHref } from '../nav/project-page-href';
import { DatatugNavContextService } from '../services/nav/datatug-nav-context.service';
import { ChatSessionsNavRequest, ChatSessionsNavService } from './chat-sessions-nav.service';

/** The left panel's Chats tab: the current project's chats, and a way to start another. */
@Component({
  selector: 'sneat-datatug-chats-menu',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonButton, IonItem, IonLabel, IonList],
  template: `
    <ion-button class="ion-margin" expand="block" fill="outline" (click)="open({ kind: 'new' })">New chat</ion-button>
    <ion-list lines="full" aria-label="Chats">
      @for (session of sessions(); track session.id) {
        <ion-item button [color]="session.id === activeId() ? 'light' : undefined" [attr.aria-current]="session.id === activeId() ? 'page' : null" (click)="open({ kind: 'switch', id: session.id })">
          <ion-label>{{ session.title }}</ion-label>
        </ion-item>
      } @empty {
        <ion-item button (click)="openChat()"><ion-label>Open Chat to see this project’s chats</ion-label></ion-item>
      }
    </ion-list>
  `,
})
export class ChatsMenuComponent {
  private readonly nav = inject(ChatSessionsNavService);
  private readonly router = inject(Router, { optional: true });
  private readonly project = toSignal(inject(DatatugNavContextService).currentProject, { initialValue: undefined });

  /** The published list may belong to the project last open in Chat. */
  readonly sessions = computed(() =>
    this.nav.projectId() === this.project()?.ref?.projectId ? this.nav.sessions() : [],
  );
  readonly activeId = this.nav.activeId;

  open(request: ChatSessionsNavRequest): void {
    this.nav.request.set(request);
    this.openChat();
  }

  openChat(): void {
    const ref = this.project()?.ref;
    if (ref && !/\/chat(?:[/?#]|$)/.test(this.router?.url ?? '')) {
      void this.router?.navigateByUrl(projectPageHref(ref, 'chat', this.router.url));
    }
  }
}
