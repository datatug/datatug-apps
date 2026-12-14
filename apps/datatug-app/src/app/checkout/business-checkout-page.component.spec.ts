import { BusinessComingSoonComponent } from './business-coming-soon.component';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import {
  ActivatedRoute,
  RouterLink,
  convertToParamMap,
  provideRouter,
} from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  SneatAuthStateService,
  SneatUserService,
  type ISneatAuthState,
  type ISneatUserState,
} from '@sneat/auth-core';
import { BehaviorSubject, of } from 'rxjs';
import { TEST_CHECKOUT_ORIGIN } from './checkout-config.mjs';
import {
  DATATUG_BUSINESS_CHECKOUT_API_ORIGIN,
  DATATUG_BUSINESS_CHECKOUT_LIVE_API_ORIGIN,
} from './business-checkout-config';
import { BusinessCheckoutPageComponent } from './business-checkout-page.component';
import template from './business-checkout-page.component.html?raw';

const authenticated = {
  status: 'authenticated',
  loadingPhase: 'ready',
  token: 'in-memory-test-token',
  user: { uid: 'buyer', email: 'buyer@example.invalid', isAnonymous: false },
} as ISneatAuthState;

let states: BehaviorSubject<ISneatAuthState>;
let userStates: BehaviorSubject<ISneatUserState>;
let fixture: ComponentFixture<BusinessCheckoutPageComponent>;
let fetcher: ReturnType<typeof vi.fn>;

async function render(
  query: Record<string, string | string[]>,
  apiOrigin: string | null,
  initialAuth: ISneatAuthState = authenticated,
  recordUID = 'buyer',
  returning = false,
  liveApiOrigin: string | null = null,
) {
  states = new BehaviorSubject(initialAuth);
  userStates = new BehaviorSubject<ISneatUserState>({
    status: 'authenticated',
    user: { ...authenticated.user, uid: recordUID } as ISneatUserState['user'],
    record: { title: 'Buyer', spaces: {} },
    userRecordStatus: 'ready',
  } as ISneatUserState);
  await TestBed.configureTestingModule({
    imports: [BusinessCheckoutPageComponent],
    providers: [
      provideRouter([]),
      { provide: DATATUG_BUSINESS_CHECKOUT_API_ORIGIN, useValue: apiOrigin },
      {
        provide: DATATUG_BUSINESS_CHECKOUT_LIVE_API_ORIGIN,
        useValue: liveApiOrigin,
      },
      {
        provide: SneatAuthStateService,
        useValue: {
          authState: states,
          fbAuth: {
            currentUser: {
              uid: initialAuth.user?.uid ?? 'buyer',
              isAnonymous: false,
              getIdToken: async () => 'token-only-header',
            },
          },
          signOut: async () => states.next({ status: 'notAuthenticated' }),
        },
      },
      {
        provide: SneatUserService,
        useValue: { userState: userStates },
      },
      {
        provide: ActivatedRoute,
        useValue: {
          queryParamMap: of(convertToParamMap(query)),
          snapshot: {
            data: { businessCheckoutReturn: returning },
            queryParamMap: convertToParamMap(query),
          },
        },
      },
    ],
  })
    .overrideComponent(BusinessCheckoutPageComponent, {
      set: {
        imports: [BusinessComingSoonComponent, RouterLink],
        schemas: [CUSTOM_ELEMENTS_SCHEMA],
      },
    })
    .compileComponents();
  fixture = TestBed.createComponent(BusinessCheckoutPageComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  await new Promise((resolve) => setTimeout(resolve, 0));
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

beforeEach(() => {
  fetcher = vi.fn(async () => ({
    ok: false,
    status: 503,
    headers: new Headers(),
    json: async () => ({
      code: 'coming_soon',
      message: 'DataTug Business is coming soon.',
    }),
  }));
  vi.stubGlobal('fetch', fetcher);
});

afterEach(() => {
  fixture?.destroy();
  vi.unstubAllGlobals();
  TestBed.resetTestingModule();
});

it('embeds the shared auth panel for signed-out Business return checks', () => {
  expect(template).toContain('<sneat-auth-panel');
  expect(template).toContain('[returnTo]="authReturnTo()"');
  expect(template).toContain('[showIntro]="false"');
  expect(template).not.toContain('Sign in to continue</button>');
  expect(template).not.toContain('#embedded');
});

it('displays Coming soon cleanly on Business checkout entry without calling backend APIs', async () => {
  const root = await render(
    { planID: 'datatug-business-usage-monthly', checkout: 'test' },
    TEST_CHECKOUT_ORIGIN,
    { status: 'notAuthenticated' },
    'buyer',
    false,
  );
  expect(root.textContent).toContain('DataTug Business');
  expect(root.textContent).toContain('Coming soon');
  expect(root.textContent).toContain('DataTug Business is coming soon.');
  expect(root.textContent).toContain('Check DataTug Pro availability');
  expect(fetcher).not.toHaveBeenCalled();
});

it('handles 503 coming_soon on Business checkout return gracefully without a broken error', async () => {
  const root = await render(
    { spaceID: 'group_1', mode: 'test', session_id: 'cs_test_123' },
    TEST_CHECKOUT_ORIGIN,
    authenticated,
    'buyer',
    true,
  );
  expect(fetcher).toHaveBeenCalledOnce();
  expect(root.textContent).toContain('Coming soon');
  expect(root.textContent).toContain('DataTug Business is coming soon.');
  expect(root.textContent).not.toContain('Checkout is unavailable right now');
  expect(root.textContent).not.toContain('Check again');
});

it('shows Coming soon on Business return when no Business API origin is configured', async () => {
  const root = await render(
    { spaceID: 'group_1', mode: 'live', session_id: 'cs_live_123' },
    null,
    authenticated,
    'buyer',
    true,
    null,
  );
  expect(root.textContent).toContain('Coming soon');
  expect(root.textContent).toContain('DataTug Business is coming soon.');
  expect(fetcher).not.toHaveBeenCalled();
});

it('rejects a return whose explicit mode conflicts with its session prefix', async () => {
  const root = await render(
    { spaceID: 'group_1', mode: 'live', session_id: 'cs_test_123' },
    TEST_CHECKOUT_ORIGIN,
    authenticated,
    'buyer',
    true,
  );
  expect(root.textContent).toContain(
    'does not identify a valid TEST or LIVE session',
  );
  expect(fetcher).not.toHaveBeenCalled();
});

it('labels TEST activity separately from LIVE access on the return page', async () => {
  const root = await render(
    { spaceID: 'group_1', mode: 'test', session_id: 'cs_test_123' },
    TEST_CHECKOUT_ORIGIN,
    authenticated,
    'buyer',
    true,
  );
  const state = fixture.componentInstance['state'];
  state.set({ stage: 'business-active', spaceID: 'group_1' });
  fixture.detectChanges();
  expect(root.textContent).toContain('TEST Business access is active');
  expect(root.textContent).toContain('does not activate LIVE access');
  expect(root.textContent).not.toContain('Create a project in this Space');
  state.set({ stage: 'business-ended' });
  fixture.detectChanges();
  expect(root.textContent).toContain('TEST Business access has ended');
});

it('renders Coming soon on a real cold /business/checkout route without stalling', async () => {
  states = new BehaviorSubject(authenticated);
  await TestBed.configureTestingModule({
    imports: [BusinessCheckoutPageComponent],
    providers: [
      provideRouter([
        { path: 'business/checkout', component: BusinessCheckoutPageComponent },
      ]),
      { provide: DATATUG_BUSINESS_CHECKOUT_API_ORIGIN, useValue: null },
      {
        provide: SneatAuthStateService,
        useValue: {
          authState: states,
          fbAuth: { currentUser: { isAnonymous: false } },
          signOut: async () => states.next({ status: 'notAuthenticated' }),
        },
      },
      {
        provide: SneatUserService,
        useValue: {
          userState: of({
            status: 'authenticated',
            user: authenticated.user,
            record: { title: 'Buyer', spaces: {} },
            userRecordStatus: 'ready',
          }),
        },
      },
    ],
  })
    .overrideComponent(BusinessCheckoutPageComponent, {
      set: {
        imports: [BusinessComingSoonComponent, RouterLink],
        schemas: [CUSTOM_ELEMENTS_SCHEMA],
      },
    })
    .compileComponents();

  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(
    '/business/checkout',
    BusinessCheckoutPageComponent,
  );
  await harness.fixture.whenStable();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await harness.fixture.whenStable();

  expect(harness.routeNativeElement?.textContent).toContain('Coming soon');
  expect(harness.routeNativeElement?.textContent).toContain(
    'DataTug Business is coming soon.',
  );
  expect(fetcher).not.toHaveBeenCalled();
});
