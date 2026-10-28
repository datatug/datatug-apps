import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { CUSTOM_ELEMENTS_SCHEMA, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormsModule } from '@angular/forms';
import { provideRouter, RouterLink } from '@angular/router';
import { IonInput } from '@ionic/angular';
import {
  SneatApiAuthTokenBridge,
  SneatApiBaseUrl,
  SneatApiService,
} from '@sneat/api';
import {
  AuthStatuses,
  SneatAuthStateService,
  SneatUserService,
} from '@sneat/auth-core';
import { TelegramLoginConfig, UserAuthAccountsComponent } from '@sneat/auth-ui';
import { ErrorLogger } from '@sneat/core';
import { of } from 'rxjs';
import { HostedCloudLogsAccessService } from '../cloud-logs/hosted-cloud-logs-access.service';
import {
  DATATUG_TELEGRAM_API_BASE_URL,
  DatatugMyPageComponent,
} from './datatug-my-page.component';

describe('My page shared Quick logins integration', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    const user = { uid: 'synthetic-user', providerData: [] };
    await TestBed.configureTestingModule({
      imports: [DatatugMyPageComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: SneatApiBaseUrl, useValue: 'https://root-api.test/v0/' },
        { provide: TelegramLoginConfig, useValue: { botID: 'RootBot' } },
        {
          provide: HostedCloudLogsAccessService,
          useValue: { state: signal({ status: 'disabled' }) },
        },
        {
          provide: SneatAuthStateService,
          useValue: {
            authState: of({ status: AuthStatuses.authenticated, user }),
            authUser: of(user),
          },
        },
        { provide: SneatUserService, useValue: { userState: of({ user }) } },
        {
          provide: ErrorLogger,
          useValue: { logError: vi.fn(), logErrorHandler: () => vi.fn() },
        },
      ],
    })
      .overrideComponent(DatatugMyPageComponent, {
        // Keep the production page template and complete shared auth tree.
        // Unrelated My-page widgets do not participate in this integration.
        set: {
          imports: [
            FormsModule,
            RouterLink,
            IonInput,
            UserAuthAccountsComponent,
          ],
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
        },
      })
      .compileComponents();
    TestBed.inject(SneatApiAuthTokenBridge).setExplicitToken(
      'synthetic-bearer',
    );
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    http.verify();
    TestBed.resetTestingModule();
  });

  it('renders Telegram in shared Quick logins and disconnects through DataTug', async () => {
    const confirm = vi.fn(() => true);
    vi.stubGlobal('confirm', confirm);
    const fixture = TestBed.createComponent(DatatugMyPageComponent);
    await fixture.whenStable();
    const status = http.expectOne(
      DATATUG_TELEGRAM_API_BASE_URL + 'auth/telegram-link',
    );
    expect(status.request.headers.get('Authorization')).toBe(
      'Bearer synthetic-bearer',
    );
    status.flush({ connected: true, username: 'synthetic_telegram' });
    await fixture.whenStable();
    const accounts = fixture.nativeElement.querySelector(
      'sneat-user-auth-accounts',
    );
    const row = accounts.querySelector('sneat-telegram-auth-account');
    expect(row.closest('ion-list').textContent).toContain('Quick logins');
    expect(row.textContent).toContain('Connected as @synthetic_telegram');
    expect(accounts.textContent).not.toMatch(/WhatsApp|Viber|Messaging apps/);
    expect(
      fixture.nativeElement.querySelector('sneat-datatug-telegram-account'),
    ).toBeNull();
    const disconnect = Array.from(
      row.querySelectorAll('ion-button') as NodeListOf<HTMLElement>,
    ).find((button) => button.textContent?.trim() === 'Disconnect');
    expect(disconnect).toBeTruthy();
    disconnect?.click();
    expect(confirm).toHaveBeenCalledOnce();
    expect(confirm).toHaveBeenCalledWith(
      expect.stringMatching(/disconnect.*telegram/i),
    );
    const unlink = http.expectOne(
      DATATUG_TELEGRAM_API_BASE_URL + 'auth/disconnect?provider=telegram',
    );
    expect(unlink.request.method).toBe('DELETE');
    expect(unlink.request.headers.get('Authorization')).toBe(
      'Bearer synthetic-bearer',
    );
    unlink.flush({});
    await fixture.whenStable();
    http
      .match(DATATUG_TELEGRAM_API_BASE_URL + 'auth/telegram-link')
      .forEach((request) => request.flush({ connected: false }));
    await fixture.whenStable();
    expect(row.textContent).toContain('Not connected yet');
    const nonce = http.expectOne(
      DATATUG_TELEGRAM_API_BASE_URL +
        'auth/telegram-oidc-nonce?botID=DataTugBot',
    );
    expect(nonce.request.headers.has('Authorization')).toBe(false);
    nonce.flush({}, { status: 400, statusText: 'Synthetic widget fallback' });
    TestBed.inject(SneatApiService).get('unchanged-provider-api').subscribe();
    http.expectOne('https://root-api.test/v0/unchanged-provider-api').flush({});
    expect(TestBed.inject(TelegramLoginConfig).botID).toBe('RootBot');
  });
});
