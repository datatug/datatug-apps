import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
  ActivatedRoute,
  convertToParamMap,
  provideRouter,
  Router,
} from '@angular/router';
import { ToastController } from '@ionic/angular/toast-controller';
import { SneatApiBaseUrl, SneatApiService } from '@sneat/api';
import {
  ISneatAuthState,
  ISneatUserState,
  SneatAuthStateService,
  SneatUserService,
  UserRecordService,
} from '@sneat/auth-core';
import {
  APP_INFO,
  AnalyticsService,
  ErrorLogger,
  SNEAT_FIREBASE_AUTH,
} from '@sneat/core';
import { RANDOM_ID_OPTIONS } from '@sneat/random';
import { BehaviorSubject, NEVER, of } from 'rxjs';
import { TelegramLoginConfig } from '@sneat/auth-ui';
import { DATATUG_BUSINESS_CHECKOUT_API_ORIGIN } from './business-checkout-config';
import { BusinessCheckoutPageComponent } from './business-checkout-page.component';
import { TEST_CHECKOUT_ORIGIN } from './checkout-config.mjs';
import {
  CheckoutPageComponent,
  DATATUG_CHECKOUT_REDIRECT,
} from './checkout-page.component';

const redirectSpy = vi.fn();

type CheckoutKind = 'pro' | 'business-return';

const readyAuth = (uid = 'buyer'): ISneatAuthState =>
  ({
    status: 'authenticated',
    loadingPhase: 'ready',
    token: 'test-auth-state-token',
    user: { uid, email: `${uid}@example.invalid`, isAnonymous: false },
  }) as ISneatAuthState;

const readyUser = (
  uid = 'buyer',
  userRecordStatus: ISneatUserState['userRecordStatus'] = 'ready',
): ISneatUserState =>
  ({
    status: 'authenticated',
    user: { uid, email: `${uid}@example.invalid`, isAnonymous: false },
    record: {
      title: uid,
      spaces: {
        space_1: { title: 'Admin Space', type: 'group', roles: ['owner'] },
      },
    },
    userRecordStatus,
  }) as ISneatUserState;

const proQuote = {
  sessionId: 'cs_test_fixture',
  url: 'https://checkout.stripe.com/c/setup/cs_test_fixture',
  mode: 'test',
  accountId: 'buyer',
  accountKind: 'personal',
  amount: { currency: 'eur', list: 19000, due: 13300, taxIncluded: true },
  appliedDiscount: { kind: 'launch', percentOff: 30, duration: 'forever' },
  offer: {
    applied: true,
    reserved: false,
    duration: 'forever',
    percentOff: 30,
  },
};

let fixture:
  | ComponentFixture<CheckoutPageComponent>
  | ComponentFixture<BusinessCheckoutPageComponent>
  | undefined;
let authStates: BehaviorSubject<ISneatAuthState>;
let userStates: BehaviorSubject<ISneatUserState>;
let currentUser: {
  uid: string;
  isAnonymous: boolean;
  getIdToken: () => Promise<string>;
} | null;
let fetcher: ReturnType<typeof vi.fn>;
let retryUserRecordInitialization: ReturnType<typeof vi.fn>;

function proPath(): string {
  return '/subscribe?plan=pro&period=yearly&checkout=test';
}

function businessReturnPath(): string {
  return '/business/checkout/return?spaceID=space_1&mode=test&session_id=cs_test_123';
}

async function render(
  kind: CheckoutKind,
  authState: ISneatAuthState,
  userState: ISneatUserState,
  authOnly = false,
): Promise<HTMLElement> {
  authStates = new BehaviorSubject(authState);
  userStates = new BehaviorSubject(userState);
  currentUser = authState.user?.uid
    ? {
        uid: authState.user.uid,
        isAnonymous: authState.user.isAnonymous === true,
        getIdToken: async () => 'request-bound-token',
      }
    : null;
  retryUserRecordInitialization = vi.fn();

  const authService = {
    authState: authStates,
    authStatus: of(authState.status),
    fbAuth: {
      get currentUser() {
        return currentUser;
      },
    },
    pendingCredentialLinkChanges: of(undefined),
    signInFailureChanges: of(undefined),
    dismissSignInFailure: vi.fn(),
    signInWith: vi.fn().mockResolvedValue(undefined),
    signOut: vi.fn().mockResolvedValue(undefined),
  };
  const userService = {
    userState: userStates,
    onUserSignedIn: vi.fn(),
    retryUserRecordInitialization,
  };

  await TestBed.configureTestingModule({
    imports: [
      kind === 'pro' ? CheckoutPageComponent : BusinessCheckoutPageComponent,
    ],
    providers: [
      provideRouter([]),
      { provide: DATATUG_CHECKOUT_REDIRECT, useValue: redirectSpy },
      {
        provide: ActivatedRoute,
        useValue: {
          queryParamMap: of(convertToParamMap(query(kind))),
          snapshot: {
            data: {
              checkoutReturn: false,
              businessCheckoutReturn: kind === 'business-return',
              checkoutAuth: authOnly,
            },
            queryParamMap: convertToParamMap(query(kind)),
          },
        },
      },
      { provide: SneatAuthStateService, useValue: authService },
      { provide: SneatUserService, useValue: userService },
      {
        provide: SneatApiBaseUrl,
        useValue: 'https://api.sneat.cloud/v0/',
      },
      {
        provide: DATATUG_BUSINESS_CHECKOUT_API_ORIGIN,
        useValue: TEST_CHECKOUT_ORIGIN,
      },
      { provide: APP_INFO, useValue: { requiredSpaceType: undefined } },
      {
        provide: AnalyticsService,
        useValue: { logEvent: vi.fn() },
      },
      {
        provide: ErrorLogger,
        useValue: {
          logError: vi.fn(),
          logErrorHandler: () => vi.fn(),
        },
      },
      { provide: SNEAT_FIREBASE_AUTH, useValue: {} },
      {
        provide: SneatApiService,
        useValue: {
          setApiAuthToken: vi.fn(),
          postAsAnonymous: () => NEVER,
          post: () => NEVER,
        },
      },
      {
        provide: UserRecordService,
        useValue: { initUserRecord: () => NEVER },
      },
      { provide: RANDOM_ID_OPTIONS, useValue: { len: 9 } },
      { provide: TelegramLoginConfig, useValue: { botID: '' } },
      {
        provide: ToastController,
        useValue: { create: vi.fn().mockResolvedValue({ present: vi.fn() }) },
      },
    ],
  }).compileComponents();

  vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  if (kind === 'pro') {
    const proFixture = TestBed.createComponent(CheckoutPageComponent);
    fixture = proFixture;
    proFixture.detectChanges();
  } else {
    const businessFixture = TestBed.createComponent(
      BusinessCheckoutPageComponent,
    );
    fixture = businessFixture;
    businessFixture.detectChanges();
  }
  await flush();
  return fixture.nativeElement as HTMLElement;
}

async function flush(): Promise<void> {
  await fixture?.whenStable();
  await new Promise((resolve) => setTimeout(resolve, 0));
  fixture?.detectChanges();
  await fixture?.whenStable();
  fixture?.detectChanges();
}

function continuation(kind: CheckoutKind): string {
  return kind === 'pro' ? proPath() : businessReturnPath();
}

function query(kind: CheckoutKind): Record<string, string> {
  return kind === 'pro'
    ? { plan: 'pro', period: 'yearly', checkout: 'test' }
    : {
        spaceID: 'space_1',
        mode: 'test',
        session_id: 'cs_test_123',
      };
}

function setupFetchMocks() {
  fetcher = vi.fn(async (url: URL, options?: RequestInit) => {
    void options;
    if (url.pathname.startsWith('/svg/')) {
      return {
        ok: true,
        headers: new Headers(),
        text: async () => '<svg></svg>',
        json: async () => ({}),
      };
    }
    if (url.pathname.endsWith('/config')) {
      return {
        ok: true,
        headers: new Headers(),
        json: async () => ({
          site: 'datatug',
          mode: 'test',
          plans: [
            {
              id: 'datatug-pro-annual',
              accountRequired: true,
              accountKind: 'personal',
              taxIncluded: true,
            },
          ],
        }),
      };
    }
    if (url.pathname.endsWith('/session')) {
      return {
        ok: true,
        headers: new Headers(),
        json: async () => proQuote,
      };
    }
    if (url.pathname.endsWith('/space-service/session-status')) {
      return {
        ok: false,
        status: 503,
        headers: new Headers(),
        json: async () => ({
          code: 'coming_soon',
          message: 'DataTug Business is coming soon.',
        }),
      };
    }
    return {
      ok: false,
      status: 500,
      headers: new Headers(),
      json: async () => ({}),
    };
  });
  vi.stubGlobal('fetch', fetcher);
}

function checkoutRequests() {
  return fetcher.mock.calls.filter(([url]) =>
    new URL(String(url)).pathname.startsWith('/v0/checkout/'),
  );
}

beforeEach(() => {
  redirectSpy.mockReset();
  localStorage.removeItem('emailForSignIn');
  setupFetchMocks();
});

afterEach(() => {
  fixture?.destroy();
  fixture = undefined;
  vi.unstubAllGlobals();
  TestBed.resetTestingModule();
});

it('mounts the real shared email sign-up and sign-in controls inline for Pro checkout auth', async () => {
  const root = await render(
    'pro',
    { status: 'notAuthenticated' },
    { status: 'notAuthenticated' },
    true,
  );
  const renderedFixture = fixture;
  if (!renderedFixture) {
    throw new Error('Checkout fixture was not rendered');
  }
  const panel = renderedFixture.debugElement.query(By.css('sneat-auth-panel'));
  const emailForm = renderedFixture.debugElement.query(
    By.css('sneat-email-login-form'),
  );

  expect(panel).not.toBeNull();
  expect(panel.componentInstance.returnTo()).toBe(continuation('pro'));
  expect(panel.componentInstance.initialMode()).toBe('sign-up');
  expect(emailForm).not.toBeNull();
  expect(emailForm.componentInstance.returnTo()).toBe(continuation('pro'));
  expect(emailForm.componentInstance.initialMode()).toBe('sign-up');
  expect(root.querySelector('ion-input[name="email"]')).not.toBeNull();
  expect(root.querySelector('ion-input[name="first_name"]')).not.toBeNull();
  expect(root.querySelector('ion-segment-button[value="in"]')).not.toBeNull();
  expect(checkoutRequests()).toHaveLength(0);

  root.querySelector<HTMLElement>('ion-segment-button[value="in"]')?.click();
  await flush();
  expect(root.querySelector('ion-input[name="first_name"]')).toBeNull();
  expect(root.querySelector('ion-input[type="password"]')).not.toBeNull();
  expect(root.textContent?.replace(/\s+/g, ' ')).toContain(
    'Sign in with password',
  );
});

it.each(['pro', 'business-return'] as const)(
  'offers setup retry and resumes only after the persisted record is ready for %s',
  async (kind) => {
    const root = await render(
      kind,
      readyAuth(),
      readyUser('buyer', 'failed'),
      kind === 'pro',
    );
    expect(root.textContent).toContain('Retry account setup');
    expect(checkoutRequests()).toHaveLength(0);
    root.querySelector('ion-button')?.click();
    expect(retryUserRecordInitialization).toHaveBeenCalledOnce();

    userStates.next(readyUser());
    await flush();
    if (kind === 'pro') {
      expect(TestBed.inject(Router).navigateByUrl).toHaveBeenCalledWith(
        proPath(),
        { replaceUrl: true },
      );
      expect(checkoutRequests()).toHaveLength(0);
    } else {
      expect(checkoutRequests().length).toBeGreaterThan(0);
      expect(root.textContent).toContain('Coming soon');
    }
    expect(root.textContent).not.toContain('Retry account setup');
    expect(redirectSpy).not.toHaveBeenCalled();
  },
);

it.each(['pro', 'business-return'] as const)(
  'restores shared credentials on token failure and resumes after same-UID recovery for %s',
  async (kind) => {
    const root = await render(
      kind,
      { ...readyAuth(), loadingPhase: 'failed', token: 'old-token' },
      readyUser(),
      kind === 'pro',
    );
    expect(root.querySelector('sneat-email-login-form')).not.toBeNull();
    expect(checkoutRequests()).toHaveLength(0);

    authStates.next(readyAuth());
    await flush();
    if (kind === 'pro') {
      expect(TestBed.inject(Router).navigateByUrl).toHaveBeenCalledWith(
        proPath(),
        { replaceUrl: true },
      );
      expect(checkoutRequests()).toHaveLength(0);
    } else {
      expect(checkoutRequests().length).toBeGreaterThan(0);
      expect(root.textContent).toContain('Coming soon');
    }
    expect(redirectSpy).not.toHaveBeenCalled();
  },
);

it('shows the shared form on HTTP 401 and recovers on the same Pro checkout', async () => {
  let rejectOnce = true;
  fetcher.mockImplementation(async (url: URL) => {
    if (url.pathname.endsWith('/session') && rejectOnce) {
      rejectOnce = false;
      return {
        ok: false,
        status: 401,
        headers: new Headers(),
        json: async () => ({ code: 'sign_in_required' }),
      };
    }
    if (url.pathname.endsWith('/config')) {
      return {
        ok: true,
        headers: new Headers(),
        json: async () => ({
          site: 'datatug',
          mode: 'test',
          plans: [
            {
              id: 'datatug-pro-annual',
              accountRequired: true,
              accountKind: 'personal',
              taxIncluded: true,
            },
          ],
        }),
      };
    }
    return {
      ok: true,
      headers: new Headers(),
      json: async () => proQuote,
    };
  });
  let root = await render('pro', readyAuth(), readyUser());
  expect(root.querySelector('sneat-email-login-form')).toBeNull();
  expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith(
    ['/checkout/sign-in'],
    { queryParams: query('pro'), replaceUrl: true },
  );
  fixture?.destroy();
  TestBed.resetTestingModule();
  root = await render('pro', readyAuth(), readyUser());

  authStates.next({ status: 'notAuthenticated' });
  userStates.next({ status: 'notAuthenticated' });
  await flush();
  currentUser = {
    uid: 'buyer',
    isAnonymous: false,
    getIdToken: async () => 'request-bound-token',
  };
  authStates.next(readyAuth());
  userStates.next(readyUser());
  await flush();

  expect(checkoutRequests().length).toBeGreaterThan(0);
  expect(root.textContent).toContain('€133.00');
  expect(
    root.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked,
  ).toBe(false);
  expect(redirectSpy).not.toHaveBeenCalled();
});
