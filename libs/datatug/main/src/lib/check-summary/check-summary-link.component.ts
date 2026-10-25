import { DatePipe, DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  HostListener,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  IonButton,
  IonCard,
  IonCardContent,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonList,
} from '@ionic/angular';
import { tabStorage } from '@datatug/product-profiles';
import { SneatAuthStateService } from '@sneat/auth-core';
import { map } from 'rxjs';
import type { IProjectRef } from '../core/project-context';
import { projectPageHref } from '../nav/project-page-href';
import { CheckSummaryApiService } from './check-summary-api.service';
import {
  CHECK_SUMMARY_PREFIX,
  parseCheckSummaryFragment,
  type CheckSummary,
  type CheckSummaryLink,
} from './check-summary-contract';

export const PENDING_CHECK_SUMMARY_KEY = 'datatug.check-summary.pending.v1';
const MAX_PENDING_AGE = 30 * 60 * 1000;
function forgetPendingSummary(): void {
  try {
    tabStorage()?.removeItem(PENDING_CHECK_SUMMARY_KEY);
  } catch {
    /* Storage may be blocked. */
  }
}
const UNAVAILABLE =
  'This Check summary is unavailable. It may have expired, or your account may no longer have access. Ask the sender for a new link.';
type LinkState =
  | { kind: 'none' | 'checking' | 'invalid' | 'sign-in' }
  | {
      kind: 'open';
      link: CheckSummaryLink;
      ref: IProjectRef;
      actor: string;
      key: string;
    };
type ReadState =
  | { key: string; kind: 'loading' | 'unavailable' }
  | { key: string; kind: 'loaded'; summary: CheckSummary };

/** App-route lifetime: clear the tab-only sign-in return even when signing out on another page. */
export function clearPendingCheckSummaryOnSignOut(): void {
  let signedIn = false;
  const auth = inject(SneatAuthStateService, { optional: true });
  if (!auth) return;
  const subscription = auth.authState.subscribe((state) => {
    const now =
      state?.status === 'authenticated' &&
      !!state.user?.uid &&
      state.user.isAnonymous !== true;
    if (signedIn && !now && state?.status !== 'authenticating')
      forgetPendingSummary();
    if (state?.status !== 'authenticating') signedIn = now;
  });
  inject(DestroyRef).onDestroy(() => subscription.unsubscribe());
}

/** External link → native overview → sign-in → current-authority GET → existing Checks page / close. */
@Component({
  selector: 'sneat-datatug-check-summary-link',
  imports: [
    DatePipe,
    RouterLink,
    IonButton,
    IonCard,
    IonCardContent,
    IonItem,
    IonItemDivider,
    IonLabel,
    IonList,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@if (state().kind !== 'none') {
    <ion-card aria-label="Shared Check summary">
      <ion-item-divider color="light">
        <ion-label>Shared Check summary</ion-label>
        <ion-button slot="end" fill="clear" size="small" (click)="close()"
          >Close</ion-button
        >
      </ion-item-divider>
      <ion-card-content>
        @switch (state().kind) {
          @case ('invalid') {
            <p role="alert">
              This Check summary link can't be opened. Ask the sender for a new
              link.
            </p>
          }
          @case ('checking') {
            <p role="status">Checking this link…</p>
          }
          @case ('sign-in') {
            <p>
              Sign in to open this Check summary. The link gives no access by
              itself; your current project permissions are checked.
            </p>
            <ion-button (click)="signIn()">Sign in to open</ion-button>
          }
          @case ('open') {
            @if (summary(); as data) {
              <p>
                Client-reported summary. These results were reported by an
                execution client and are not server-attested evidence.
              </p>
              <p>Environment: {{ data.environment }}</p>
              <p>
                Executed {{ data.executedAt | date: 'medium' }} · Received
                {{ data.createdAt | date: 'medium' }}
              </p>
              <p>
                Expires {{ data.expiresAt | date: 'medium' }} (seven-day
                retention).
              </p>
              <ion-list>
                @for (check of data.checks; track $index) {
                  <ion-item>
                    <ion-label>
                      <h3>
                        <a [routerLink]="checkHref(check.checkId)">{{
                          check.checkId
                        }}</a>
                        · version {{ check.checkVersion }}
                      </h3>
                      <p>
                        {{ check.executionStatus }} · {{ check.outcome }}
                        @if (check.severity) {
                          · {{ check.severity }}
                        }
                        · {{ check.durationMs }} ms
                      </p>
                    </ion-label>
                  </ion-item>
                }
              </ion-list>
            } @else if (unavailable()) {
              <p role="alert">{{ unavailableMessage }}</p>
              <ion-button size="small" fill="outline" (click)="refresh()"
                >Retry access check</ion-button
              >
            } @else {
              <p role="status">Checking current summary access…</p>
            }
            <p>Opening this summary does not run a Check.</p>
            <ion-button fill="clear" [routerLink]="checksHref()"
              >Open project Checks</ion-button
            >
          }
        }
      </ion-card-content>
    </ion-card>
  }`,
})
export class CheckSummaryLinkComponent {
  readonly projectRef = input<IProjectRef>();
  private readonly router = inject(Router);
  private readonly changeDetector = inject(ChangeDetectorRef);
  private readonly route = inject(ActivatedRoute);
  private readonly api = inject(CheckSummaryApiService);
  private readonly document = inject(DOCUMENT);
  private readonly fragment = toSignal(this.route.fragment, {
    initialValue: null,
  });
  private readonly authRevision = toSignal(
    inject(SneatAuthStateService).authState.pipe(
      map((state, revision) => ({ state, revision })),
    ),
    { initialValue: undefined },
  );
  private readonly auth = computed(() => this.authRevision()?.state);
  private readonly retry = signal(0);
  private readonly viewEpoch = signal<number | undefined>(undefined);
  private nextViewEpoch = 0;
  private cancelRead: (() => void) | undefined;
  private readonly hidden = signal(this.document.visibilityState === 'hidden');
  private readonly readState = signal<ReadState | undefined>(undefined);
  protected readonly unavailableMessage = UNAVAILABLE;
  protected readonly state = computed<LinkState>(() => {
    if (this.viewEpoch() === undefined) return { kind: 'none' };
    const fragment = this.fragment(),
      ref = this.projectRef();
    if (!fragment?.startsWith(CHECK_SUMMARY_PREFIX)) return { kind: 'none' };
    if (!ref) return { kind: 'checking' };
    let link: CheckSummaryLink | undefined;
    try {
      link = parseCheckSummaryFragment(fragment, ref);
    } catch {
      return { kind: 'invalid' };
    }
    if (!link) return { kind: 'invalid' };
    const auth = this.auth();
    if (!auth || auth.status === 'authenticating') return { kind: 'checking' };
    if (
      auth.status !== 'authenticated' ||
      !auth.user?.uid ||
      auth.user.isAnonymous === true
    )
      return { kind: 'sign-in' };
    return {
      kind: 'open',
      link,
      ref,
      actor: auth.user.uid,
      key: JSON.stringify([
        auth.user.uid,
        this.authRevision()?.revision,
        ref,
        link,
        this.retry(),
        this.viewEpoch(),
      ]),
    };
  });
  private readonly currentRead = computed(() => {
    const state = this.state(),
      read = this.readState();
    return !this.hidden() && state.kind === 'open' && read?.key === state.key
      ? read
      : undefined;
  });
  protected readonly summary = computed(() => {
    const read = this.currentRead();
    return read?.kind === 'loaded' ? read.summary : undefined;
  });
  protected readonly unavailable = computed(
    () => this.currentRead()?.kind === 'unavailable',
  );
  protected readonly checksHref = computed(() =>
    projectPageHref(this.projectRef(), ['checks']),
  );
  protected checkHref(checkId: string) {
    return projectPageHref(this.projectRef(), ['checks', checkId]);
  }

  constructor() {
    effect((cleanup) => {
      const state = this.state(),
        hidden = this.hidden();
      // React to refreshed auth state too: no cached grant can authorize this read.
      this.auth();
      this.clearRead();
      if (state.kind !== 'open' || hidden) return;
      const controller = new AbortController();
      let expiry: ReturnType<typeof setTimeout> | undefined;
      const cancel = () => {
        controller.abort();
        clearTimeout(expiry);
      };
      this.cancelRead = cancel;
      cleanup(() => {
        cancel();
        if (this.cancelRead === cancel) this.cancelRead = undefined;
      });
      this.readState.set({ key: state.key, kind: 'loading' });
      void this.api
        .read(state.ref, state.link, controller.signal)
        .then((summary) => {
          if (controller.signal.aborted) return;
          this.readState.set({ key: state.key, kind: 'loaded', summary });
          expiry = setTimeout(
            () => {
              this.readState.set({ key: state.key, kind: 'unavailable' });
            },
            Math.max(0, Date.parse(summary.expiresAt) - Date.now()),
          );
        })
        .catch(() => {
          if (!controller.signal.aborted)
            this.readState.set({ key: state.key, kind: 'unavailable' });
        });
    });
    effect(() => {
      const auth = this.auth(),
        state = this.state(),
        ref = this.projectRef();
      if (
        this.viewEpoch() !== undefined &&
        state.kind === 'none' &&
        ref &&
        auth?.status === 'authenticated' &&
        auth.user?.uid &&
        auth.user.isAnonymous !== true
      )
        untracked(() => this.restorePending(ref));
    });
  }
  /** Ionic keeps overview instances and DOM in its stack; every entry starts a fresh authority read. */
  enterView(): void {
    this.clearRead();
    this.viewEpoch.set(++this.nextViewEpoch);
    this.changeDetector.detectChanges();
  }
  /** Clear the actual DOM even while Ionic has detached this cached view; cancel without waiting for an effect. */
  leaveView(): void {
    this.viewEpoch.set(undefined);
    this.clearRead();
    this.changeDetector.detectChanges();
  }
  private clearRead(): void {
    this.cancelRead?.();
    this.cancelRead = undefined;
    this.readState.set(undefined);
  }
  @HostListener('window:focus') protected refresh() {
    this.retry.update((value) => value + 1);
  }
  @HostListener('document:visibilitychange') protected visibilityChanged() {
    this.hidden.set(this.document.visibilityState === 'hidden');
    if (!this.hidden()) this.refresh();
  }
  private currentPath() {
    return this.router.url.split(/[?#]/u)[0];
  }
  private restorePending(ref: IProjectRef) {
    const store = tabStorage();
    let pending: unknown;
    try {
      pending = JSON.parse(store?.getItem(PENDING_CHECK_SUMMARY_KEY) || 'null');
    } catch {
      pending = undefined;
    }
    forgetPendingSummary();
    if (!pending) return;
    if (typeof pending !== 'object' || Array.isArray(pending)) return;
    const value = pending as Record<string, unknown>,
      age = Date.now() - (value['createdAt'] as number);
    if (
      value['path'] !== this.currentPath() ||
      typeof value['createdAt'] !== 'number' ||
      !Number.isFinite(age) ||
      age < 0 ||
      age >= MAX_PENDING_AGE ||
      typeof value['fragment'] !== 'string'
    )
      return;
    try {
      if (!parseCheckSummaryFragment(value['fragment'], ref)) return;
    } catch {
      return;
    }
    void this.router.navigate([], {
      relativeTo: this.route,
      fragment: value['fragment'],
      queryParamsHandling: 'preserve',
      replaceUrl: true,
    });
  }
  protected signIn() {
    if (this.state().kind !== 'sign-in') return;
    const path = this.currentPath();
    try {
      tabStorage()?.setItem(
        PENDING_CHECK_SUMMARY_KEY,
        JSON.stringify({
          path,
          fragment: this.fragment(),
          createdAt: Date.now(),
        }),
      );
    } catch {
      /* Reopen the original link if this tab blocks storage. */
    }
    void this.router.navigate(['/login'], { queryParams: { returnTo: path } });
  }
  protected close() {
    forgetPendingSummary();
    void this.router.navigate([], {
      relativeTo: this.route,
      fragment: undefined,
      queryParamsHandling: 'preserve',
      replaceUrl: true,
    });
  }
}
