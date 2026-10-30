import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { Router } from '@angular/router';
import { IonButton, IonNote, IonSpinner } from '@ionic/angular';
import { SneatAuthStateService } from '@sneat/auth-core';
import { Subject, TimeoutError, firstValueFrom, filter, take, takeUntil, timeout } from 'rxjs';
import { isSharedProjectRef } from '../core/project-context';
import { projectPageHref } from '../nav/project-page-href';
import {
  DetectiveClientService,
  detectiveOperationId,
  detectiveErrorMessage,
} from './detective-client.service';

/** How long the server gets to create the private demo project before the button reports a failure. */
const DEMO_PROJECT_TIMEOUT_MS = 30000;
const SIGN_IN_TIMEOUT_MS = 15000;

interface StarterAuthState {
  readonly status?: string;
  readonly user?: {
    readonly uid?: string;
    readonly isAnonymous?: boolean;
  } | null;
}

/**
 * A person the server can own a private project for: authenticated (so the ID token is ready) and not an anonymous
 * session. The public demo pages sign visitors in anonymously, and an anonymous uid must not count as signed in:
 * it would skip the Google sign-in and the server would refuse the request.
 */
export function isSignedInForDemo(
  state: StarterAuthState | undefined,
): boolean {
  return (
    state?.status === 'authenticated' &&
    !!state.user?.uid &&
    state.user.isAnonymous !== true
  );
}

/** Words for a failure of the sign-in popup or the demo-project request; never a raw library message. */
export function demoStarterErrorMessage(error: unknown): string {
  if (error instanceof TimeoutError) {
    return 'Signing in or creating the demo took too long. Check your connection and try again.';
  }
  if (error instanceof HttpErrorResponse && error.status === 409) {
    // Not the editor's "definition changed" wording: this is the demo opener, not a save.
    return 'Your private Detective demo could not be opened. Try again; if it keeps failing, contact support.';
  }
  const code = (error as { code?: unknown } | null)?.code;
  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'Sign-in was cancelled. Try again to start the demo.';
    case 'auth/popup-blocked':
      return 'Your browser blocked the sign-in window. Allow pop-ups for this site and try again.';
    case 'auth/network-request-failed':
      return 'Could not reach the sign-in service. Check your connection and try again.';
  }
  return detectiveErrorMessage(error, true);
}

/** Public entry whose first persistent action creates a private, server-owned demo. */
@Component({
  selector: 'sneat-datatug-detective-demo-starter',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonButton, IonNote, IonSpinner],
  template: `
    <ion-button (click)="start()" [disabled]="busy()">
      @if (busy()) {
        <ion-spinner slot="start" name="dots" />
      }
      {{
        destination() === 'new-board' || destination() === 'new-meaning'
          ? signedIn() ? 'Create in my private project' : 'Sign in and create in my private project'
          : signedIn()
          ? destination() === 'sessions'
            ? 'Open private Sessions demo'
            : destination() === 'incidents'
              ? 'Set up private project for Incidents'
              : 'Open private Detective demo'
          : destination() === 'sessions'
            ? 'Sign in to start private Sessions demo'
            : destination() === 'incidents'
              ? 'Sign in to set up a private Incidents project'
              : 'Sign in to start Detective demo'
      }}
    </ion-button>
    @if (error()) {
      <ion-note color="danger" role="alert">{{ error() }}</ion-note>
    }
  `,
})
export class DetectiveDemoStarterComponent {
  readonly destination = input<
    'checks' | 'detective' | 'sessions' | 'incidents' | 'new-board' | 'new-meaning'
  >('detective');
  readonly opened = output<void>();
  private readonly auth = inject(SneatAuthStateService);
  private readonly client = inject(DetectiveClientService);
  private readonly router = inject(Router);
  private readonly authState = toSignal(this.auth.authState, {
    initialValue: undefined,
  });
  protected readonly signedIn = computed(() =>
    isSignedInForDemo(this.authState()),
  );
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  private operationId?: string;
  private generation = 0;
  private destroyed = false;
  private readonly cancelled = new Subject<void>();

  constructor() {
    inject(DestroyRef).onDestroy(() => { this.destroyed = true; this.cancel(); });
  }

  cancel(): void {
    this.generation++;
    this.cancelled.next();
    this.busy.set(false);
  }

  protected async start(): Promise<void> {
    if (this.busy() || this.destroyed) return;
    const generation = ++this.generation;
    const current = () => !this.destroyed && generation === this.generation;
    const destination = this.destination();
    this.busy.set(true);
    this.error.set('');
    this.operationId ??= detectiveOperationId();
    try {
      if (!this.signedIn()) {
        // signInWith uses signInWithPopup, which replaces an anonymous user (it does not link). The wait below still
        // ignores the old anonymous state, so only the new, non-anonymous, token-ready state lets the request go.
        await this.auth.signInWith('google.com');
        if (!current()) return;
        await firstValueFrom(
          this.auth.authState.pipe(
            filter((state) => isSignedInForDemo(state)),
            take(1),
            timeout(SIGN_IN_TIMEOUT_MS),
            takeUntil(this.cancelled),
          ),
        );
      }
      if (!current()) return;
      const ref = await firstValueFrom(
        this.client
          .demoProject(undefined, this.operationId)
          .pipe(timeout(DEMO_PROJECT_TIMEOUT_MS), takeUntil(this.cancelled)),
      );
      if (!current()) return;
      if (!isSharedProjectRef(ref))
        throw new Error(
          'The server returned an invalid demo project reference.',
        );
      this.operationId = undefined;
      const url = projectPageHref(ref, destination === 'new-board' ? ['boards','new'] : destination === 'new-meaning' ? ['meanings','new-entity'] : destination);
      const opened = await this.router.navigateByUrl(destination === 'new-board' || destination === 'new-meaning' ? `${url}?environment=demo` : url);
      if (!current()) return;
      // `false` (refused by a guard) and `null` (superseded or cancelled) both mean the person is not there.
      if (opened === false || opened === null) {
        this.error.set(
          'The private demo was created but could not be opened. Open it from your projects list.',
        );
      } else this.opened.emit();
    } catch (error) {
      if (current()) this.error.set(demoStarterErrorMessage(error));
    } finally {
      if (current()) this.busy.set(false);
    }
  }
}
