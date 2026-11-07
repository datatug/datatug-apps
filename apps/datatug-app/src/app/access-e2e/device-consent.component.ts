import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { IonButton } from '@ionic/angular/ion-button';
import { IonCard } from '@ionic/angular/ion-card';
import { IonCardContent } from '@ionic/angular/ion-card-content';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonInput } from '@ionic/angular/ion-input';
import { IonItem } from '@ionic/angular/ion-item';
import { IonItemDivider } from '@ionic/angular/ion-item-divider';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonSpinner } from '@ionic/angular/ion-spinner';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { SNEAT_FIREBASE_AUTH } from '@sneat/core';
import { User } from 'firebase/auth';

interface DevicePreview {
  user_code: string;
  client: { id: string; name: string; product: string };
  scopes: string[];
  expires_at: string;
}

// Trusted fixture composition: same-origin proxy to the real versioned handler.
// No URL or bearer is accepted from query parameters or user input.
const protocol = '/product-delegation/v1';
const realm = 'demo-datatug-access';

@Component({
  selector: 'datatug-access-device-consent',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    IonButton,
    IonCard,
    IonCardContent,
    IonContent,
    IonHeader,
    IonInput,
    IonItem,
    IonItemDivider,
    IonLabel,
    IonSpinner,
    IonTitle,
    IonToolbar,
  ],
  template: `
    <ion-header
      ><ion-toolbar color="light"
        ><ion-title>Approve terminal sign-in</ion-title></ion-toolbar
      ></ion-header
    >
    <ion-content class="cardy">
      <ion-card>
        <ion-item-divider color="light"
          ><ion-label>Local access fixture</ion-label></ion-item-divider
        >
        <ion-card-content>
          <p>
            Check that this code matches the one in your terminal. Approve only
            a sign-in you started.
          </p>
          <ion-item
            ><ion-input
              label="Sign-in code"
              labelPlacement="stacked"
              [value]="code()"
              [disabled]="pending()"
              (ionInput)="setCode($event.detail.value ?? '')"
          /></ion-item>
          <ion-button fill="outline" [disabled]="pending()" (click)="review()"
            >Review request</ion-button
          >
          @if (pending()) {
            <ion-spinner aria-label="Working" />
          }
          @if (error()) {
            <p role="alert">{{ error() }}</p>
          }
          @if (preview(); as request) {
            <dl>
              <dt>Code</dt>
              <dd>{{ request.user_code }}</dd>
              <dt>App</dt>
              <dd>{{ request.client.name }} ({{ request.client.id }})</dd>
              <dt>Product</dt>
              <dd>{{ request.client.product }}</dd>
              <dt>Expires</dt>
              <dd>{{ request.expires_at }}</dd>
            </dl>
            <p>Requested access:</p>
            <ul>
              @for (scope of request.scopes; track $index) {
                <li>{{ scope }}</li>
              }
            </ul>
            <p>Signed in as {{ reviewerName() }}.</p>
            <ion-button
              fill="solid"
              expand="block"
              [disabled]="pending()"
              (click)="decide('approve')"
              >Approve sign-in</ion-button
            >
            <ion-button
              fill="outline"
              [disabled]="pending()"
              (click)="decide('deny')"
              >Deny sign-in</ion-button
            >
          } @else if (!pending() && !error() && !outcome()) {
            <p>Enter the code from your terminal to review its request.</p>
          }
          @if (outcome()) {
            <p role="status">{{ outcome() }} Return to your terminal.</p>
          }
          <p><a routerLink="/">Return to DataTug</a></p>
        </ion-card-content>
      </ion-card>
    </ion-content>
  `,
})
export class DeviceConsentComponent {
  private readonly auth = inject(SNEAT_FIREBASE_AUTH);
  private readonly route = inject(ActivatedRoute);
  private reviewer: User | null = null;
  private active?: AbortController;
  private destroyed = false;
  private readonly attempted = new Set<string>();
  readonly code = signal(
    this.route.snapshot.queryParamMap.get('user_code') ?? '',
  );
  readonly preview = signal<DevicePreview | null>(null);
  readonly reviewerName = signal('');
  readonly pending = signal(false);
  readonly error = signal('');
  readonly outcome = signal('');

  constructor() {
    const unsubscribe = this.auth.onAuthStateChanged((user) => {
      if (this.reviewer && user !== this.reviewer) {
        this.active?.abort();
        this.preview.set(null);
        this.error.set(
          'Your signed-in account changed. Review the request again.',
        );
      }
    });
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.active?.abort();
      unsubscribe();
    });
  }

  setCode(value: string): void {
    if (this.pending()) return;
    this.code.set(value);
    this.preview.set(null);
    this.error.set('');
    this.outcome.set('');
  }

  private sameUser(user: User): boolean {
    return (
      !this.destroyed &&
      this.auth.currentUser === user &&
      !user.isAnonymous &&
      this.auth.app.options.projectId === realm
    );
  }

  async review(): Promise<void> {
    if (this.pending()) return;
    this.preview.set(null);
    this.error.set('');
    this.outcome.set('');
    const code = this.code().trim().toUpperCase();
    if (!/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code)) {
      this.error.set(
        'Enter the eight-character sign-in code from your terminal.',
      );
      return;
    }
    if (this.attempted.has(code)) {
      this.error.set(
        'A decision was already sent for this code. Check your terminal before starting a new sign-in.',
      );
      return;
    }
    const user = this.auth.currentUser;
    if (!user || !this.sameUser(user)) {
      this.error.set(
        'Sign in to the local access fixture before reviewing a terminal request.',
      );
      return;
    }
    this.reviewer = user;
    this.pending.set(true);
    this.active = new AbortController();
    try {
      const response = await fetch(
        `${protocol}/device?format=json&user_code=${encodeURIComponent(code)}`,
        { signal: this.active.signal, redirect: 'error', credentials: 'omit' },
      );
      if (!response.ok) throw new Error();
      const raw = await response.text();
      if (raw.length > 65536) throw new Error();
      const preview: DevicePreview = JSON.parse(raw);
      if (
        !this.sameUser(user) ||
        this.active.signal.aborted ||
        preview.user_code !== code ||
        typeof preview.client?.id !== 'string' ||
        !preview.client.id ||
        typeof preview.client.name !== 'string' ||
        !preview.client.name ||
        typeof preview.client.product !== 'string' ||
        !preview.client.product ||
        !Array.isArray(preview.scopes) ||
        preview.scopes.some((scope) => typeof scope !== 'string') ||
        !(Date.parse(preview.expires_at) > Date.now())
      )
        throw new Error();
      this.code.set(code);
      this.reviewerName.set(user.email || user.uid);
      this.preview.set(preview);
    } catch {
      this.error.set(
        'The request could not be reviewed. Check your sign-in and code, then review again.',
      );
    } finally {
      this.pending.set(false);
    }
  }

  async decide(decision: 'approve' | 'deny'): Promise<void> {
    const request = this.preview();
    const user = this.reviewer;
    if (this.pending() || !request || !user) return;
    this.pending.set(true);
    this.error.set('');
    this.active = new AbortController();
    try {
      if (
        !this.sameUser(user) ||
        !(Date.parse(request.expires_at) > Date.now())
      )
        throw new Error();
      const token = await user.getIdToken(false);
      // A completed async token request must never switch the consenting account.
      if (!this.sameUser(user) || this.active.signal.aborted) throw new Error();
      this.attempted.add(request.user_code);
      const response = await fetch(`${protocol}/oauth/device/decision`, {
        method: 'POST',
        redirect: 'error',
        credentials: 'omit',
        signal: this.active.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ user_code: request.user_code, decision }),
      });
      if (response.status !== 200) throw new Error();
      const acknowledgment: { decision?: unknown } = await response.json();
      if (
        acknowledgment.decision !== decision ||
        !this.sameUser(user) ||
        this.active.signal.aborted
      )
        throw new Error();
      this.outcome.set(
        decision === 'approve' ? 'Sign-in approved.' : 'Sign-in denied.',
      );
    } catch {
      this.error.set(
        'The decision could not be confirmed. Check your terminal. No decision will be retried automatically.',
      );
    } finally {
      this.preview.set(null);
      this.pending.set(false);
    }
  }
}
