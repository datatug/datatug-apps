import { assertSafeAuthLocation } from './auth-location';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Input,
  inject,
  signal,
} from '@angular/core';
import {
  IonHeader,
  IonToolbar,
  IonTitle,
  IonButtons,
  IonButton,
  IonContent,
  IonFooter,
  IonGrid,
  IonSpinner,
  ModalController,
} from '@ionic/angular';
import {
  AuthProviderButtonsComponent,
  type OAuthProviderId,
  type OAuthProviderLabels,
} from '@sneat/auth-ui/provider-buttons';
import {
  signInWithPopup,
  GoogleAuthProvider,
  GithubAuthProvider,
  FacebookAuthProvider,
  OAuthProvider,
} from 'firebase/auth';
import { publicationSession, queryDockAuth } from './firebase-session';
@Component({
  selector: 'querydock-login',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
    IonButton,
    IonContent,
    IonFooter,
    IonGrid,
    IonSpinner,
    AuthProviderButtonsComponent,
  ],
  template: ` <ion-header
      ><ion-toolbar color="light"
        ><ion-title>{{
          ru() ? 'Войти для сохранения' : 'Sign in to save'
        }}</ion-title
        ><ion-buttons slot="end"
          ><ion-button (click)="cancel()">{{
            ru() ? 'Закрыть' : 'Close'
          }}</ion-button></ion-buttons
        ></ion-toolbar
      ></ion-header
    >
    <ion-content class="ion-padding">
      <p>
        {{
          ru()
            ? 'Локальный черновик остаётся открытым. Вход ничего не публикует.'
            : 'Your local draft stays open. Signing in publishes nothing.'
        }}
      </p>
      @if (!ready()) {
        <ion-spinner aria-label="Loading sign-in" />
      }
      @if (currentUser()) {
        <ion-button [disabled]="!!busy()" (click)="useCurrent()">{{
          ru()
            ? 'Продолжить с текущим аккаунтом'
            : 'Continue with current account'
        }}</ion-button>
      }
      <ion-grid
        ><sneat-auth-provider-buttons
          [disabled]="!ready()"
          [busy]="busy()"
          [labels]="ru() ? russian : {}"
          (providerSelected)="select($event)"
      /></ion-grid>
      @if (error()) {
        <p role="alert">{{ error() }}</p>
      }
    </ion-content>
    <ion-footer
      ><ion-toolbar
        ><ion-buttons slot="end"
          ><ion-button (click)="cancel()">{{
            ru() ? 'Отмена' : 'Cancel'
          }}</ion-button></ion-buttons
        ></ion-toolbar
      ></ion-footer
    >`,
})
export class QueryDockLoginComponent {
  readonly #modal = inject(ModalController);
  @Input() onPopupStarted?: (pending: Promise<void>) => void;
  readonly ru = signal(false);
  @Input() set language(value: string) {
    this.ru.set(value === 'ru');
  }
  readonly ready = signal(false);
  readonly busy = signal<OAuthProviderId | undefined>(undefined);
  readonly error = signal('');
  readonly currentUser = signal(false);
  readonly russian: OAuthProviderLabels = {
    'google.com': 'Войти через Google',
    'apple.com': 'Войти через Apple',
    'microsoft.com': 'Войти через Microsoft',
    'facebook.com': 'Войти через Facebook',
    'github.com': 'Войти через GitHub',
  };
  readonly #providers = {
    'google.com': new GoogleAuthProvider(),
    'github.com': new GithubAuthProvider(),
    'facebook.com': new FacebookAuthProvider(),
    'apple.com': new OAuthProvider('apple.com'),
    'microsoft.com': new OAuthProvider('microsoft.com'),
  };
  #closed = false;
  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.#closed = true;
    });
    void queryDockAuth.authStateReady().then(
      () => {
        if (!this.#closed) {
          this.currentUser.set(
            !!queryDockAuth.currentUser &&
              !queryDockAuth.currentUser.isAnonymous,
          );
          this.ready.set(true);
        }
      },
      () => {
        if (!this.#closed)
          this.error.set(
            this.ru()
              ? 'Не удалось подготовить вход. Черновик сохранён локально.'
              : 'Sign-in initialization failed. Your draft stays local.',
          );
      },
    );
  }
  select(provider: OAuthProviderId): void {
    if (this.#closed || !this.ready() || this.busy()) return;
    if (!this.safeLocation()) return;
    this.busy.set(provider);
    this.error.set('');
    // SDK and provider definitions are already loaded: call Firebase directly on the fresh click.
    const pending = signInWithPopup(queryDockAuth, this.#providers[provider])
      .then(async (result) => {
        if (!this.#closed)
          await this.#modal.dismiss(
            publicationSession(result.user),
            'signed-in',
          );
      })
      .catch(() => {
        if (!this.#closed)
          this.error.set(
            this.ru()
              ? 'Вход отменён или недоступен. Черновик не изменён.'
              : 'Sign-in cancelled or unavailable. Your draft is unchanged.',
          );
      })
      .finally(() => {
        if (!this.#closed) this.busy.set(undefined);
      });
    this.onPopupStarted?.(pending);
  }
  async useCurrent(): Promise<void> {
    if (!this.safeLocation()) return;
    const user = queryDockAuth.currentUser;
    if (user && !user.isAnonymous && !this.#closed)
      await this.#modal.dismiss(publicationSession(user), 'signed-in');
  }
  private safeLocation(): boolean {
    try {
      assertSafeAuthLocation(this.ru() ? 'ru' : 'en');
      return true;
    } catch (error) {
      this.error.set((error as Error).message);
      return false;
    }
  }
  async cancel(): Promise<void> {
    this.#closed = true;
    await this.#modal.dismiss(null, 'cancel');
  }
}
