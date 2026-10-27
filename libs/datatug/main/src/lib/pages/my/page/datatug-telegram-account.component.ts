import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { SneatApiBaseUrl, SneatApiService } from '@sneat/api';
import { AuthStatuses, SneatUserService } from '@sneat/auth-core';
import {
  LoginWithTelegramComponent,
  TelegramLoginConfig,
} from '@sneat/auth-ui';
import {
  IonItem,
  IonLabel,
  IonList,
  IonListHeader,
  IonNote,
} from '@ionic/angular';

export const DATATUG_TELEGRAM_API_BASE_URL =
  'https://datatug-cloud-354fvnqbaa-ew.a.run.app/v0/';

@Component({
  selector: 'sneat-datatug-telegram-account',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    LoginWithTelegramComponent,
    IonItem,
    IonLabel,
    IonList,
    IonListHeader,
    IonNote,
  ],
  // A child API instance reuses the application's authenticated token bridge.
  // Other /my actions and the anonymous login page keep their existing API.
  providers: [
    SneatApiService,
    { provide: SneatApiBaseUrl, useValue: DATATUG_TELEGRAM_API_BASE_URL },
    { provide: TelegramLoginConfig, useValue: { botID: 'DataTugBot' } },
  ],
  template: `
    <ion-list>
      <ion-list-header><ion-label>Telegram</ion-label></ion-list-header>
      @if (accountState() === 'loading') {
        <ion-item
          ><ion-note role="status">Loading your account…</ion-note></ion-item
        >
      } @else if (accountState() === 'error') {
        <ion-item
          ><ion-note role="alert"
            >We could not load your account. Reload this page to try
            again.</ion-note
          ></ion-item
        >
      } @else if (accountState() === 'signed-out') {
        <ion-item
          ><ion-note
            >Sign in to connect Telegram to your account.</ion-note
          ></ion-item
        >
      } @else {
        <ion-item>
          <ion-label class="ion-text-wrap">
            @if (hasTelegramAccount()) {
              <p>
                Telegram is listed on this account. You can authorize DataTugBot
                again below.
              </p>
            } @else {
              <p>Connect Telegram to this account with DataTugBot.</p>
            }
            <p>Complete authorization in Telegram. You’ll stay on this page.</p>
          </ion-label>
        </ion-item>
        @for (uid of linkerUserIDs(); track uid) {
          <ion-item
            ><sneat-login-with-telegram [isUserAuthenticated]="true"
          /></ion-item>
        }
      }
    </ion-list>
  `,
})
export class DatatugTelegramAccountComponent {
  private readonly user = toSignal(inject(SneatUserService).userState);
  readonly accountState = computed(() => {
    const user = this.user();
    if (!user || user.status === AuthStatuses.authenticating) return 'loading';
    if (user.err || user.userRecordStatus === 'failed') return 'error';
    if (user.status !== AuthStatuses.authenticated || !user.user)
      return 'signed-out';
    if (user.userRecordStatus !== 'ready' || !user.record) return 'loading';
    return 'ready';
  });
  readonly hasTelegramAccount = computed(
    () =>
      this.user()?.record?.accounts?.some((account) =>
        account.startsWith('telegram::'),
      ) ?? false,
  );
  // A ready-to-ready account switch may never render a loading state. Key
  // the control so its outstanding popup callbacks are destroyed for that UID.
  readonly linkerUserIDs = computed(() => {
    const uid = this.user()?.user?.uid;
    return this.accountState() === 'ready' && uid ? [uid] : [];
  });
}
