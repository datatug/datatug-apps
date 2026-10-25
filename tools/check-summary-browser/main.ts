import '@angular/compiler';
import { Location } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  Injectable,
  OnDestroy,
  computed,
  inject,
  provideEnvironmentInitializer,
  provideZonelessChangeDetection,
  signal,
  viewChild,
} from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import {
  ActivatedRoute,
  RouteReuseStrategy,
  Router,
  provideRouter,
} from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import {
  IonApp,
  IonButton,
  IonContent,
  IonHeader,
  IonRouterOutlet,
  IonTitle,
  IonToolbar,
  IonicRouteStrategy,
  provideIonicAngular,
  type ViewWillEnter,
  type ViewWillLeave,
} from '@ionic/angular';
import { SneatApiAuthTokenBridge, SneatApiBaseUrl } from '@sneat/api';
import { SneatAuthStateService, type ISneatAuthState } from '@sneat/auth-core';
import { initializeApp } from 'firebase/app';
import {
  connectAuthEmulator,
  initializeAuth,
  browserSessionPersistence,
  onIdTokenChanged,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import { BehaviorSubject } from 'rxjs';
import {
  CheckSummaryLinkComponent,
  clearPendingCheckSummaryOnSignOut,
} from '@sneat/datatug-main/check-summary-link';
import { checkSummaryFragment } from '@sneat/datatug-main/check-summary-contract';
import { projectPageHref } from '@sneat/datatug-main/project-page-href';
import '@ionic/angular/css/core.css';
import '@ionic/angular/css/normalize.css';
import '@ionic/angular/css/structure.css';
import '@ionic/angular/css/typography.css';

interface Config {
  apiBase: string;
  authEmulator: string;
  projectID: string;
  frontendOrigin: string;
  spaceID: string;
  project: string;
  environment: string;
  summaryId: string;
}
const config: Config = await fetch('/harness-config.json', {
  cache: 'no-store',
}).then((response) => {
  if (!response.ok) throw new Error('Missing root-owned harness fixture');
  return response.json();
});
const ref = {
  storeId: 'firestore',
  spaceID: config.spaceID,
  projectId: config.project,
};
const overview = projectPageHref(ref, ['overview']);
const fragment = checkSummaryFragment(
  { environment: config.environment, summaryId: config.summaryId },
  ref,
);
const firebase = initializeAuth(
  initializeApp({
    apiKey: 'synthetic-emulator-only',
    projectId: config.projectID,
    authDomain: 'localhost',
  }),
  { persistence: browserSessionPersistence },
);
connectAuthEmulator(firebase, config.authEmulator, { disableWarnings: true });
const authState = new BehaviorSubject<ISneatAuthState>({
  status: 'authenticating',
} as ISneatAuthState);
const bridge = new SneatApiAuthTokenBridge();
onIdTokenChanged(firebase, (user) => {
  const pending = bridge.beginAuthentication();
  if (!user) {
    pending.resolve(undefined);
    authState.next({ status: 'notAuthenticated' } as ISneatAuthState);
  } else {
    pending.resolveWithTokenResolver((forceRefresh) =>
      user.getIdToken(forceRefresh),
    );
    authState.next({
      status: 'authenticated',
      user,
    } as unknown as ISneatAuthState);
  }
});
@Injectable({ providedIn: 'root' })
class HarnessSession {
  readonly auth = toSignal(authState);
  async signIn(email: string, password: string) {
    await signInWithEmailAndPassword(firebase, email, password);
  }
  async signOut() {
    await signOut(firebase);
  }
}
let instances = 0;
@Component({
  selector: 'sneat-summary-harness-overview',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CheckSummaryLinkComponent,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonContent,
  ],
  template: `<ion-header
      ><ion-toolbar
        ><ion-title>Reference overview</ion-title></ion-toolbar
      ></ion-header
    ><ion-content
      ><p data-testid="overview-instance">{{ instance }}</p>
      <sneat-datatug-check-summary-link [projectRef]="projectRef()"
    /></ion-content>`,
})
class Overview implements ViewWillEnter, ViewWillLeave, OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.paramMap, {
    initialValue: this.route.snapshot.paramMap,
  });
  readonly projectRef = computed(() => ({
    ...ref,
    spaceID: this.params().get('space') || config.spaceID,
    projectId: this.params().get('project') || config.project,
  }));
  readonly instance = ++instances;
  private readonly panel = viewChild(CheckSummaryLinkComponent);
  ionViewWillEnter() {
    this.panel()?.enterView();
  }
  ionViewWillLeave() {
    this.panel()?.leaveView();
  }
  ngOnDestroy() {
    document.documentElement.setAttribute(
      'data-overview-destroyed',
      String(this.instance),
    );
  }
}
@Component({
  selector: 'sneat-summary-harness-checks',
  imports: [IonHeader, IonToolbar, IonTitle, IonContent, IonButton],
  template: `<ion-header
      ><ion-toolbar
        ><ion-title>Reference Checks destination</ion-title></ion-toolbar
      ></ion-header
    ><ion-content
      ><p>This reference destination does not execute Checks.</p>
      <ion-button (click)="back()">Back to summary</ion-button></ion-content
    >`,
})
class Checks {
  private readonly location = inject(Location);
  protected back() {
    this.location.back();
  }
}
@Component({
  selector: 'sneat-summary-harness-login',
  imports: [IonContent],
  template: `<ion-content
    ><h1>Firebase emulator sign-in</h1>
    <p>
      Synthetic fixture accounts only. This is a reference auth adapter, not the
      production sign-in screen.
    </p>
    <form (submit)="submit($event)">
      <label
        >Email
        <input
          aria-label="Email"
          autocomplete="username"
          [value]="email()"
          (input)="email.set($any($event.target).value)" /></label
      ><label
        >Password
        <input
          aria-label="Password"
          type="password"
          autocomplete="current-password"
          [value]="password()"
          (input)="password.set($any($event.target).value)" /></label
      ><button type="submit" [disabled]="busy()">Sign in</button>
    </form>
    @if (error()) {
      <p role="alert">Synthetic sign-in failed.</p>
    }
  </ion-content>`,
})
class Login {
  protected readonly email = signal('');
  protected readonly password = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal(false);
  private readonly session = inject(HarnessSession);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  protected async submit(event: Event) {
    event.preventDefault();
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(false);
    try {
      await this.session.signIn(this.email(), this.password());
      const returnTo = this.route.snapshot.queryParamMap.get('returnTo');
      await this.router.navigateByUrl(
        returnTo === overview ? returnTo : overview,
      );
    } catch {
      this.error.set(true);
    } finally {
      this.password.set('');
      this.busy.set(false);
    }
  }
}
@Component({
  selector: 'sneat-summary-harness',
  imports: [IonApp, IonRouterOutlet, IonButton],
  template: `<ion-app
    ><aside class="reference-banner">
      AG-free Check summary reference harness · synthetic Firebase emulator
      accounts · actual summary HTTP API
      @if (session.auth()?.status === 'authenticated') {
        <ion-button size="small" (click)="signOut()">Sign out</ion-button>
      }
    </aside>
    <ion-router-outlet [animated]="false"
  /></ion-app>`,
  styles: `
    .reference-banner {
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      z-index: 999;
      background: #fff4c2;
      padding: 8px;
      font: 14px sans-serif;
    }
    ion-router-outlet {
      top: 58px;
    }
  `,
})
class Harness {
  protected readonly session = inject(HarnessSession);
  protected async signOut() {
    await this.session.signOut();
  }
}
await bootstrapApplication(Harness, {
  providers: [
    provideZonelessChangeDetection(),
    provideHttpClient(),
    provideIonicAngular({ animated: false }),
    provideRouter([
      { path: overview.slice(1), component: Overview },
      { path: projectPageHref(ref, ['checks']).slice(1), component: Checks },
      {
        path: projectPageHref(ref, ['checks']).slice(1) + '/:checkId',
        component: Checks,
      },
      { path: 'login', component: Login },
      { path: '', redirectTo: overview.slice(1), pathMatch: 'full' },
      {
        path: 'space/:space/store/firestore/project/:project/overview',
        component: Overview,
      },
    ]),
    { provide: RouteReuseStrategy, useClass: IonicRouteStrategy },
    { provide: SneatApiBaseUrl, useValue: config.apiBase },
    { provide: SneatApiAuthTokenBridge, useValue: bridge },
    { provide: SneatAuthStateService, useValue: { authState } },
    provideEnvironmentInitializer(clearPendingCheckSummaryOnSignOut),
  ],
});
document.documentElement.setAttribute(
  'data-summary-handoff',
  overview + '#' + fragment,
);
