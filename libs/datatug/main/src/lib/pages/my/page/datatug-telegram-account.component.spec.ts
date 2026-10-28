import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import {
  SneatApiAuthTokenBridge,
  SneatApiBaseUrl,
  SneatApiService,
} from '@sneat/api';
import {
  AuthStatuses,
  ISneatUserState,
  SneatAuthStateService,
  SneatUserService,
} from '@sneat/auth-core';
import { LoginWithTelegramComponent } from '@sneat/auth-ui';
import { ErrorLogger } from '@sneat/core';
import { BehaviorSubject } from 'rxjs';
import {
  DATATUG_TELEGRAM_API_BASE_URL,
  DatatugTelegramAccountComponent,
} from './datatug-telegram-account.component';

function widgetHandle(
  fixture: ComponentFixture<DatatugTelegramAccountComponent>,
) {
  const expression = fixture.nativeElement
    .querySelector('script[data-onauth]')
    ?.getAttribute('data-onauth');
  const name = /^([A-Za-z_$][\w$]*)\(user\)$/.exec(expression ?? '')?.[1];
  if (!name)
    throw new Error('Expected the real shared Widget callback expression');
  const callback = (window as unknown as Record<string, unknown>)[name];
  if (typeof callback !== 'function')
    throw new Error('Expected the shared Widget callback');
  return { name, callback: (data: unknown) => callback(data) };
}

describe('DataTug Telegram account', () => {
  const user = { uid: 'current-google-user' } as ISneatUserState['user'];
  let state: BehaviorSubject<ISneatUserState>;
  let http: HttpTestingController;
  const signInWithToken = vi.fn(() => Promise.resolve());
  const showError = vi.fn();

  beforeEach(async () => {
    state = new BehaviorSubject<ISneatUserState>({
      status: AuthStatuses.authenticating,
    });
    signInWithToken.mockClear();
    showError.mockClear();
    await TestBed.configureTestingModule({
      imports: [DatatugTelegramAccountComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([{ path: 'my', children: [] }]),
        { provide: SneatApiBaseUrl, useValue: 'https://root-api.test/v0/' },
        {
          provide: SneatUserService,
          useValue: { userState: state.asObservable() },
        },
        {
          provide: SneatAuthStateService,
          useValue: { signInWithToken, authState: state.asObservable() },
        },
        {
          provide: ErrorLogger,
          useValue: { logErrorHandler: () => showError },
        },
      ],
    }).compileComponents();
    TestBed.inject(SneatApiAuthTokenBridge).setExplicitToken(
      'synthetic-google-bearer',
    );
    http = TestBed.inject(HttpTestingController);
    await TestBed.inject(Router).navigateByUrl('/my');
  });

  afterEach(() => {
    http.verify();
    TestBed.resetTestingModule();
  });

  function ready(accounts: string[] = [], currentUser = user) {
    state.next({
      status: AuthStatuses.authenticated,
      user: currentUser,
      userRecordStatus: 'ready',
      record: { title: 'Current account', accounts },
    });
  }

  it('keeps the linker absent while loading, signed out, or unable to load the current user', async () => {
    const fixture = TestBed.createComponent(DatatugTelegramAccountComponent);
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Loading your account');
    expect(
      fixture.debugElement.query(By.directive(LoginWithTelegramComponent)),
    ).toBeNull();
    state.next({ status: AuthStatuses.notAuthenticated });
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Sign in to connect');
    state.next({
      status: AuthStatuses.authenticated,
      user,
      userRecordStatus: 'failed',
    });
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeTruthy();
    expect(
      fixture.debugElement.query(By.directive(LoginWithTelegramComponent)),
    ).toBeNull();
  });

  it('scopes the authenticated linker to DataTug Cloud and permits retained-account authorization', async () => {
    ready(['telegram::retained-account']);
    const fixture = TestBed.createComponent(DatatugTelegramAccountComponent);
    await fixture.whenStable();
    const nonce = http.expectOne(
      DATATUG_TELEGRAM_API_BASE_URL +
        'auth/telegram-oidc-nonce?botID=DataTugBot',
    );
    expect(nonce.request.headers.has('Authorization')).toBe(false);
    nonce.flush({}, { status: 400, statusText: 'No OpenID client' });
    const linker = fixture.debugElement.query(
      By.directive(LoginWithTelegramComponent),
    );
    expect(linker.componentInstance.isUserAuthenticated()).toBe(true);
    expect(linker.componentInstance.botID()).toBe('DataTugBot');
    expect(fixture.nativeElement.textContent).toContain(
      'Telegram is listed on this account',
    );
    expect(fixture.nativeElement.textContent).not.toMatch(
      /WhatsApp|Viber|Sneat\.app/,
    );
    const scopedApi = linker.injector.get(SneatApiService);
    expect(scopedApi).not.toBe(TestBed.inject(SneatApiService));
    expect(linker.injector.get(SneatApiAuthTokenBridge)).toBe(
      TestBed.inject(SneatApiAuthTokenBridge),
    );
    const callback = widgetHandle(fixture).callback;
    const syntheticProof = {
      id: 123,
      first_name: 'Test',
      auth_date: 1,
      hash: 'synthetic-test-only',
    };
    // Invoke the existing Widget callback; HttpTestingController intercepts it.
    callback(syntheticProof);
    const request = http.expectOne(
      DATATUG_TELEGRAM_API_BASE_URL +
        'auth/login-from-telegram-widget?botID=DataTugBot',
    );
    expect(request.request.headers.get('Authorization')).toBe(
      'Bearer synthetic-google-bearer',
    );
    request.flush({ token: 'synthetic-response' });
    expect(signInWithToken).toHaveBeenCalledWith('synthetic-response');
    signInWithToken.mockClear();
    callback(syntheticProof);
    http
      .expectOne(
        DATATUG_TELEGRAM_API_BASE_URL +
          'auth/login-from-telegram-widget?botID=DataTugBot',
      )
      .flush(
        { error: 'already linked elsewhere' },
        { status: 409, statusText: 'Conflict' },
      );
    expect(showError).toHaveBeenCalled();
    expect(signInWithToken).not.toHaveBeenCalled();
    TestBed.inject(SneatApiService).get('unchanged-global').subscribe();
    http.expectOne('https://root-api.test/v0/unchanged-global').flush({});
    TestBed.inject(SneatApiService)
      .postAsAnonymous('auth/unchanged-login', {})
      .subscribe();
    const anonymous = http.expectOne(
      'https://root-api.test/v0/auth/unchanged-login',
    );
    expect(anonymous.request.headers.has('Authorization')).toBe(false);
    anonymous.flush({});
    expect(TestBed.inject(Router).url).toBe('/my');
    expect(state.value.user?.uid).toBe('current-google-user');
    // A delayed popup callback cannot survive the current account becoming
    // unavailable (for example, while an account switch is being resolved).
    state.next({
      status: AuthStatuses.authenticated,
      user,
      userRecordStatus: 'loading',
    });
    await fixture.whenStable();
    expect(
      fixture.debugElement.query(By.directive(LoginWithTelegramComponent)),
    ).toBeNull();
    callback(syntheticProof);
    expect(signInWithToken).not.toHaveBeenCalled();
  });

  it('destroys the old popup control on a direct ready-account UID change', async () => {
    ready();
    const fixture = TestBed.createComponent(DatatugTelegramAccountComponent);
    await fixture.whenStable();
    http
      .expectOne(
        DATATUG_TELEGRAM_API_BASE_URL +
          'auth/telegram-oidc-nonce?botID=DataTugBot',
      )
      .flush({}, { status: 400, statusText: 'No OpenID client' });
    const oldLinker = fixture.debugElement.query(
      By.directive(LoginWithTelegramComponent),
    ).componentInstance;
    const oldHandle = widgetHandle(fixture);
    const oldCallback = oldHandle.callback;

    const nextUser = {
      ...user,
      uid: 'next-google-user',
    } as ISneatUserState['user'];
    // No intervening loading render: Angular may coalesce an account change.
    ready([], nextUser);
    TestBed.inject(SneatApiAuthTokenBridge).setExplicitToken(
      'synthetic-next-google-bearer',
    );
    // A callback can arrive before Angular renders the new UID-keyed view.
    oldCallback({
      id: 123,
      first_name: 'Old popup',
      auth_date: 1,
      hash: 'synthetic-old-proof',
    });
    http.expectNone(
      DATATUG_TELEGRAM_API_BASE_URL +
        'auth/login-from-telegram-widget?botID=DataTugBot',
    );
    await fixture.whenStable();
    oldCallback({
      id: 123,
      first_name: 'Old popup',
      auth_date: 1,
      hash: 'synthetic-old-proof',
    });
    http.expectNone(
      DATATUG_TELEGRAM_API_BASE_URL +
        'auth/login-from-telegram-widget?botID=DataTugBot',
    );
    expect(signInWithToken).not.toHaveBeenCalled();

    const nextLinker = fixture.debugElement.query(
      By.directive(LoginWithTelegramComponent),
    ).componentInstance;
    expect(nextLinker).not.toBe(oldLinker);
    http
      .expectOne(
        DATATUG_TELEGRAM_API_BASE_URL +
          'auth/telegram-oidc-nonce?botID=DataTugBot',
      )
      .flush({}, { status: 400, statusText: 'No OpenID client' });
    const nextHandle = widgetHandle(fixture);
    // Re-resolve the old script's expression, rather than only its saved function.
    const oldLookup = (window as unknown as Record<string, unknown>)[
      oldHandle.name
    ];
    if (typeof oldLookup === 'function')
      oldLookup({
        id: 123,
        first_name: 'Old popup',
        auth_date: 1,
        hash: 'synthetic-old-proof',
      });
    http.expectNone(
      DATATUG_TELEGRAM_API_BASE_URL +
        'auth/login-from-telegram-widget?botID=DataTugBot',
    );
    expect(oldLookup).toBeUndefined();
    expect(nextHandle.name).not.toBe(oldHandle.name);
    const nextCallback = nextHandle.callback;
    nextCallback({
      id: 456,
      first_name: 'New popup',
      auth_date: 1,
      hash: 'synthetic-new-proof',
    });
    const request = http.expectOne(
      DATATUG_TELEGRAM_API_BASE_URL +
        'auth/login-from-telegram-widget?botID=DataTugBot',
    );
    expect(request.request.headers.get('Authorization')).toBe(
      'Bearer synthetic-next-google-bearer',
    );
    request.flush({ token: 'synthetic-next-response' });
    expect(signInWithToken).toHaveBeenCalledWith('synthetic-next-response');
    expect(state.value.user?.uid).toBe('next-google-user');
    expect(TestBed.inject(Router).url).toBe('/my');
  });

  it('cancels an account-A pending link when the ready account becomes B', async () => {
    ready();
    const fixture = TestBed.createComponent(DatatugTelegramAccountComponent);
    await fixture.whenStable();
    http
      .expectOne(
        DATATUG_TELEGRAM_API_BASE_URL +
          'auth/telegram-oidc-nonce?botID=DataTugBot',
      )
      .flush({}, { status: 400, statusText: 'No OpenID client' });
    const callback = widgetHandle(fixture).callback;
    callback({
      id: 123,
      first_name: 'A',
      auth_date: 1,
      hash: 'synthetic-pending-proof',
    });
    const pending = http.expectOne(
      DATATUG_TELEGRAM_API_BASE_URL +
        'auth/login-from-telegram-widget?botID=DataTugBot',
    );
    expect(pending.request.headers.get('Authorization')).toBe(
      'Bearer synthetic-google-bearer',
    );
    const nextUser = {
      ...user,
      uid: 'next-google-user',
    } as ISneatUserState['user'];
    ready([], nextUser);
    TestBed.inject(SneatApiAuthTokenBridge).setExplicitToken(
      'synthetic-next-google-bearer',
    );
    await fixture.whenStable();
    http
      .expectOne(
        DATATUG_TELEGRAM_API_BASE_URL +
          'auth/telegram-oidc-nonce?botID=DataTugBot',
      )
      .flush({}, { status: 400, statusText: 'No OpenID client' });
    expect(pending.cancelled).toBe(true);
    expect(() => pending.flush({ token: 'late-account-A-response' })).toThrow(
      /cancelled/i,
    );
    expect(signInWithToken).not.toHaveBeenCalled();
    expect(state.value.user?.uid).toBe('next-google-user');
    expect(TestBed.inject(Router).url).toBe('/my');
  });
});
