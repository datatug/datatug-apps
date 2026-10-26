import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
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
        { provide: SneatAuthStateService, useValue: { signInWithToken } },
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

  function ready(accounts: string[] = []) {
    state.next({
      status: AuthStatuses.authenticated,
      user,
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
    expect(fixture.nativeElement.textContent).not.toMatch(/WhatsApp|Viber|Sneat\.app/);
    const scopedApi = linker.injector.get(SneatApiService);
    expect(scopedApi).not.toBe(TestBed.inject(SneatApiService));
    expect(linker.injector.get(SneatApiAuthTokenBridge)).toBe(
      TestBed.inject(SneatApiAuthTokenBridge),
    );
    const callback = (
      window as Window & { onTelegramAuth?: (data: unknown) => void }
    ).onTelegramAuth;
    if (!callback) throw new Error('Expected the real shared Widget callback');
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
    TestBed.inject(SneatApiService).postAsAnonymous('auth/unchanged-login', {}).subscribe();
    const anonymous = http.expectOne('https://root-api.test/v0/auth/unchanged-login');
    expect(anonymous.request.headers.has('Authorization')).toBe(false);
    anonymous.flush({});
    expect(TestBed.inject(Router).url).toBe('/my');
    expect(state.value.user?.uid).toBe('current-google-user');
    // A delayed popup callback cannot survive the current account becoming
    // unavailable (for example, while an account switch is being resolved).
    state.next({ status: AuthStatuses.authenticated, user, userRecordStatus: 'loading' });
    await fixture.whenStable();
    expect(fixture.debugElement.query(By.directive(LoginWithTelegramComponent))).toBeNull();
    callback(syntheticProof);
    expect(signInWithToken).not.toHaveBeenCalled();
  });
});
