import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { IonButton, IonContent, IonPopover } from '@ionic/angular';
import { SneatAuthStateService } from '@sneat/auth-core';
import { DatatugAuthMenuItemComponent } from './datatug-auth-menu-item.component';

/** Shared account entry for the wide Home and compact application headers. */
@Component({
  selector: 'sneat-datatug-header-auth',
  imports: [
    RouterLink,
    IonButton,
    IonContent,
    IonPopover,
    DatatugAuthMenuItemComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (auth()?.status === 'authenticated' && !auth()?.user?.isAnonymous) {
      <ion-button
        color="primary"
        (click)="accountMenu.present($event)"
        [attr.aria-label]="'Open user menu for ' + userName()"
        [title]="userName()"
        aria-haspopup="menu"
        data-testid="header-user-menu"
      >
        <span class="account-name">{{ userName() }}</span>
      </ion-button>
      <ion-popover #accountMenu [dismissOnSelect]="true">
        <ng-template>
          <ion-content><sneat-datatug-auth-menu-item /></ion-content>
        </ng-template>
      </ion-popover>
    } @else if (auth()?.status === 'notAuthenticated' || auth()?.user?.isAnonymous) {
      <ion-button
        color="primary"
        routerLink="/login"
        routerDirection="forward"
        data-testid="home-sign-in"
        >Sign in</ion-button
      >
    }
  `,
  styles: [
    `
      :host {
        display: block;
        min-width: 0;
        max-width: min(40vw, 18rem);
      }
      ion-button {
        max-width: 100%;
        text-transform: none;
      }
      .account-name {
        display: block;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
    `,
  ],
})
export class DatatugHeaderAuthComponent {
  protected readonly auth = toSignal(inject(SneatAuthStateService).authState);
  protected readonly userName = computed(() => {
    const user = this.auth()?.user;
    return (
      user?.displayName ||
      user?.email ||
      user?.phoneNumber ||
      user?.uid ||
      'My account'
    );
  });
}
