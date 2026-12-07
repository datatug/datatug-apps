import {
  ChangeDetectionStrategy,
  Component,
  OnDestroy,
  inject,
  signal,
} from '@angular/core';
import { ActivatedRoute, ParamMap, Router, RouterLink } from '@angular/router';
import { IonButton } from '@ionic/angular/ion-button';
import { IonCard } from '@ionic/angular/ion-card';
import { IonCardContent } from '@ionic/angular/ion-card-content';
import { IonChip } from '@ionic/angular/ion-chip';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonItemDivider } from '@ionic/angular/ion-item-divider';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { SneatAuthStateService, SneatUserService } from '@sneat/auth-core';
import { AuthPanelComponent } from '@sneat/auth-ui';
import { Subscription } from 'rxjs';
import type { CheckoutState } from './checkout-contracts';
import { appCheckoutAuth } from './checkout-auth';
import { checkoutApi } from './checkout-api.mjs';
import { createReturnFlow } from './checkout-flow.mjs';
import {
  DATATUG_BUSINESS_CHECKOUT_API_ORIGIN,
  DATATUG_BUSINESS_CHECKOUT_LIVE_API_ORIGIN,
  isTrustedBusinessCheckoutOrigin,
} from './business-checkout-config';

type CheckoutMode = 'test' | 'live';

const validSpaceID = (value: string | null): value is string =>
  !!value && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const modeForSessionID = (value: string | null): CheckoutMode | undefined =>
  value && /^cs_test_[A-Za-z0-9_]+$/.test(value)
    ? 'test'
    : value && /^cs_live_[A-Za-z0-9_]+$/.test(value)
      ? 'live'
      : undefined;

@Component({
  selector: 'datatug-business-checkout-page',
  imports: [
    RouterLink,
    IonButton,
    IonCard,
    IonCardContent,
    IonChip,
    IonHeader,
    IonItemDivider,
    IonLabel,
    IonToolbar,
    IonTitle,
    IonContent,
    AuthPanelComponent,
  ],
  templateUrl: './business-checkout-page.component.html',
  styleUrl: './business-checkout-page.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BusinessCheckoutPageComponent implements OnDestroy {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly auth = inject(SneatAuthStateService);
  private readonly userService = inject(SneatUserService);
  private readonly configuredApiOrigin = inject(
    DATATUG_BUSINESS_CHECKOUT_API_ORIGIN,
  );
  private readonly configuredLiveApiOrigin = inject(
    DATATUG_BUSINESS_CHECKOUT_LIVE_API_ORIGIN,
  );
  private readonly routeSubscription: Subscription;
  private flow?: ReturnType<typeof createReturnFlow>;
  private leftPage = false;

  protected readonly returning =
    this.route.snapshot.data['businessCheckoutReturn'] === true;
  protected readonly mode = signal<CheckoutMode>('live');
  protected readonly authReturnTo = signal<string | undefined>(undefined);
  protected readonly state = signal<CheckoutState>({ stage: 'coming-soon' });

  constructor() {
    this.routeSubscription = this.route.queryParamMap.subscribe((params) =>
      this.start(params),
    );
  }

  private start(params: ParamMap = this.route.snapshot.queryParamMap): void {
    this.flow?.dispose();
    this.flow = undefined;
    this.authReturnTo.set(undefined);
    if (!this.returning) {
      const mode: CheckoutMode =
        params.get('checkout') === 'test' ? 'test' : 'live';
      this.mode.set(mode);
      this.state.set({
        stage: 'coming-soon',
        code: 'coming_soon',
        message: 'DataTug Business is coming soon.',
      });
      return;
    }

    const spaceParam = params.get('spaceID');
    const spaceID = validSpaceID(spaceParam) ? spaceParam : '';
    const sessionID = params.get('session_id');
    const sessionMode = modeForSessionID(sessionID);
    const rawReturnMode = params.get('mode');
    const returnMode =
      rawReturnMode === 'test' || rawReturnMode === 'live'
        ? rawReturnMode
        : undefined;
    const invalidModeSelector =
      params.has('checkout') ||
      params.getAll('mode').length !== 1 ||
      !returnMode ||
      returnMode !== sessionMode;
    const mode: CheckoutMode = returnMode ?? 'live';
    this.mode.set(mode);
    this.state.set({ stage: 'loading' });

    if (invalidModeSelector) {
      this.state.set({
        stage: 'unavailable',
        message:
          'This Business checkout return does not identify a valid TEST or LIVE session.',
      });
      return;
    }

    const allowed = ['spaceID', 'session_id', 'mode'];
    const extras = params.keys.some(
      (key) => !allowed.includes(key) || params.getAll(key).length !== 1,
    );
    const canonicalParams: Record<string, string> = {
      ...(spaceID ? { spaceID } : {}),
      ...(returnMode && sessionID ? { session_id: sessionID } : {}),
      ...(returnMode ? { mode: returnMode } : {}),
    };
    const currentParams = Object.fromEntries(
      params.keys.map((key) => [key, params.get(key)]),
    );
    const currentParamKeys = Object.keys(currentParams);
    const canonicalParamKeys = Object.keys(canonicalParams);
    const paramsMatch =
      currentParamKeys.length === canonicalParamKeys.length &&
      canonicalParamKeys.every(
        (key) => currentParams[key] === canonicalParams[key],
      );
    if (extras || !paramsMatch) {
      void this.router.navigate([], {
        relativeTo: this.route,
        queryParams: canonicalParams,
        replaceUrl: true,
      });
      return;
    }

    const apiOrigin = this.apiOriginFor(mode);
    if (!apiOrigin) {
      this.state.set({
        stage: 'coming-soon',
        code: 'coming_soon',
        message: 'DataTug Business is coming soon.',
      });
      return;
    }

    if (!spaceID || !sessionID || !returnMode) {
      this.state.set({
        stage: 'unavailable',
        message:
          'This Business checkout return link is incomplete or invalid.',
      });
      return;
    }

    const returnPath = `/business/checkout/return?spaceID=${encodeURIComponent(spaceID)}&mode=${mode}&session_id=${encodeURIComponent(sessionID)}`;
    this.authReturnTo.set(returnPath);
    const auth = appCheckoutAuth(
      this.auth,
      this.userService,
      this.router,
      returnPath,
      'DataTug Business checkout',
    );
    const api = checkoutApi({ apiOrigin, mode }, auth);
    this.flow = createReturnFlow({
      auth,
      api,
      mode,
      sessionId: sessionID,
      serviceScope: { spaceID, mode },
      render: (state) => this.state.set(state),
    });
    this.flow.start();
  }

  private apiOriginFor(mode: CheckoutMode): string | null {
    if (mode === 'test')
      return isTrustedBusinessCheckoutOrigin(this.configuredApiOrigin, mode)
        ? this.configuredApiOrigin
        : null;
    return isTrustedBusinessCheckoutOrigin(this.configuredLiveApiOrigin, mode)
      ? this.configuredLiveApiOrigin
      : null;
  }

  protected async signOut(): Promise<void> {
    try {
      await this.flow?.signOut();
    } catch {
      this.state.set({
        stage: 'error',
        message: 'Unable to switch accounts. Please retry.',
      });
    }
  }

  protected retry(): void {
    if (this.flow) void this.flow.refresh();
  }

  protected cancel(): void {
    void this.router.navigate(['/']);
  }

  protected backToPricing(): string {
    return (
      'https://datatug.app/en/pricing/?' +
      new URLSearchParams({
        period: 'monthly',
        ...(this.mode() === 'test' ? { checkout: 'test' } : {}),
      })
    );
  }

  ionViewWillLeave(): void {
    this.leftPage = true;
    this.flow?.dispose();
  }

  ionViewWillEnter(): void {
    if (this.leftPage) {
      this.leftPage = false;
      this.start();
    }
  }

  ngOnDestroy(): void {
    this.routeSubscription.unsubscribe();
    this.flow?.dispose();
  }
}
