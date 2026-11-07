// @vitest-module-isolation
// The native-shadow ARIA canary needs a fresh Ionic module-level write queue.
// In the shared suite, normal RAF ran while Ionic writeTask stayed pending.
// Keep the original native assertion in its own module realm.
import {
  CUSTOM_ELEMENTS_SCHEMA,
  signal,
  EnvironmentProviders,
  Provider,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { Window as BrowserWindow } from 'happy-dom';
import { SneatAuthStateService } from '@sneat/auth-core';
import {
  ImproveItFeedbackTrigger,
  PRODUCT_PROFILE,
  PRODUCT_PROFILES,
} from '@datatug/product-profiles';

import { DatatugHomePageComponent } from './datatug-home-page.component';

const configure = (
  authStatus: 'authenticated' | 'notAuthenticated' | undefined,
  profile?: (typeof PRODUCT_PROFILES)[keyof typeof PRODUCT_PROFILES],
) => {
  const providers: Array<Provider | EnvironmentProviders> = [
    provideRouter([]),
    {
      provide: SneatAuthStateService,
      useValue: { authStatus: of(authStatus) },
    },
  ];
  if (profile) {
    providers.push({ provide: PRODUCT_PROFILE, useValue: profile });
  }
  TestBed.configureTestingModule({
    imports: [DatatugHomePageComponent],
    providers,
    schemas: [CUSTOM_ELEMENTS_SCHEMA],
  })
    // Keep the real template for the header/footer assertions but render
    // child components as unknown elements (same trick as the menu spec).
    .overrideComponent(DatatugHomePageComponent, {
      set: { imports: [], providers: [], schemas: [CUSTOM_ELEMENTS_SCHEMA] },
    });
  const fixture = TestBed.createComponent(DatatugHomePageComponent);
  fixture.detectChanges();
  return fixture;
};

describe('HomePage', () => {
  it('should create', () => {
    TestBed.configureTestingModule({
      imports: [DatatugHomePageComponent],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      providers: [
        provideRouter([]),
        {
          provide: SneatAuthStateService,
          useValue: { authStatus: of(undefined) },
        },
      ],
    })
      .overrideComponent(DatatugHomePageComponent, {
        set: {
          imports: [],
          template: '',
          providers: [],
          schemas: [CUSTOM_ELEMENTS_SCHEMA],
        },
      })
      .compileComponents();
    const fixture = TestBed.createComponent(DatatugHomePageComponent);
    expect(fixture.componentInstance).toBeTruthy();
  });
});

describe('HomePage header & footer (UX brief §1/§2/§14)', () => {
  afterEach(() => TestBed.resetTestingModule());

  it.each(['notAuthenticated', 'authenticated'] as const)(
    '%s: Home header carries brand, motto, and menu affordance',
    (status) => {
      const fixture = configure(status);
      const title = fixture.nativeElement.querySelector('ion-title');
      expect(title.innerHTML).toContain('DataTug.app');
      expect(title.innerHTML).toContain(PRODUCT_PROFILES.datatug.motto);
      expect(
        fixture.nativeElement.querySelector('[data-testid="home-menu-button"]'),
      ).toBeTruthy();
    },
  );

  it('keeps the existing authenticated header for profiles without the DataTug Home menu', () => {
    const fixture = configure('authenticated', PRODUCT_PROFILES.incidentius);
    const title = fixture.nativeElement.querySelector('ion-title');
    expect(title.innerHTML).not.toContain('Incidentius');
    expect(
      fixture.nativeElement.querySelector('[data-testid="home-menu-button"]'),
    ).toBeNull();
  });

  it.each(['notAuthenticated', 'authenticated'] as const)(
    'uses the shared account entry for %s',
    (status) => {
      const fixture = configure(status);
      expect(
        fixture.nativeElement.querySelector(
          'ion-buttons[slot="end"] sneat-datatug-header-auth',
        ),
      ).toBeTruthy();
    },
  );

  it('offers an embedded feedback entry that follows the shared owner without collecting page context', async () => {
    // The shared setup stubs observers; Ionic needs real mutation delivery.
    const observerWindow = new BrowserWindow();
    onTestFinished(async () => {
      try {
        TestBed.resetTestingModule();
      } finally {
        vi.unstubAllGlobals();
        await observerWindow.happyDOM.close();
      }
    });
    const feedbackButton: { current?: HTMLElement } = {};
    let observerDelivered = false;
    const RealMutationObserver = observerWindow.MutationObserver;
    class FeedbackMutationObserver extends RealMutationObserver {
      constructor(...args: ConstructorParameters<typeof RealMutationObserver>) {
        const [callback] = args;
        super((records, observer) => {
          if (
            records.some(
              (record) =>
                Object.is(record.target, feedbackButton.current) &&
                record.attributeName === 'aria-busy',
            )
          ) {
            observerDelivered = true;
          }
          callback.call(observer, records, observer);
        });
      }
    }
    vi.stubGlobal('MutationObserver', FeedbackMutationObserver);
    const fixture = configure('notAuthenticated');
    expect(
      fixture.nativeElement.querySelector('[data-testid="home-feedback"]'),
    ).toBeNull();
    const port = {
      available: signal(true),
      loading: signal(false),
      failed: signal(false),
      label: signal('Suggest an improvement'),
      open: vi.fn(),
      retry: vi.fn(),
    };
    const disconnect = TestBed.inject(ImproveItFeedbackTrigger).connect(port);
    await fixture.whenStable();
    const button: HTMLElement = fixture.nativeElement.querySelector(
      '[data-testid="home-feedback"]',
    );
    feedbackButton.current = button;
    expect(button.textContent).toContain('Suggest an improvement');
    // Ionic forwards ARIA attributes to its accessible native shadow button.
    const nativeButton = button.shadowRoot?.querySelector('button');
    expect(nativeButton).not.toBeNull();
    expect(nativeButton?.getAttribute('aria-haspopup')).toBe('dialog');
    button.click();
    expect(port.open).toHaveBeenCalledTimes(1);
    expect(port.open.mock.calls[0][0].target).toBe(button);
    port.loading.set(true);
    await fixture.whenStable();
    await vi.waitFor(() =>
      expect(
        nativeButton?.getAttribute('aria-busy'),
        JSON.stringify({
          ownerLoading: port.loading() === true,
          hostBusy: button.getAttribute('aria-busy') === 'true',
          nativeBusy: nativeButton?.getAttribute('aria-busy') === 'true',
          currentNode:
            nativeButton === button.shadowRoot?.querySelector('button'),
          isConnected: nativeButton?.isConnected === true,
          observerDelivered,
        }),
      ).toBe('true'),
    );
    button.click();
    expect(port.open).toHaveBeenCalledTimes(1);
    disconnect();
    await fixture.whenStable();
    expect(
      fixture.nativeElement.querySelector('[data-testid="home-feedback"]'),
    ).toBeNull();
  });

  it('places the profile-conditional DALgo badge beside the app-version row', () => {
    const fixture = configure(undefined);
    const footer = fixture.nativeElement.querySelector('.home-footer');
    const version = footer.querySelector('sneat-app-version');
    const credit = footer.querySelector('[data-testid="powered-by-dalgo"]');
    expect(version).toBeTruthy();
    expect(credit).toBeTruthy();
    expect(version.parentElement).toBe(footer);
    expect(credit.closest('.home-footer')).toBe(footer);
    expect(credit.classList.contains('powered-by-badge')).toBe(true);
    expect(footer.classList.contains('home-footer')).toBe(true);
    expect(credit.closest('sneat-app-version')).toBeNull();
    expect(credit.closest('ion-item')).toBeNull();
    expect(credit.closest('ion-card')).toBeNull();
  });

  it('links the header brand to the landing with a full page load', () => {
    const fixture = configure(undefined);
    const brand = fixture.nativeElement.querySelector('.home-header-brand');
    expect(brand.getAttribute('href')).toBe('/');
    expect(brand.hasAttribute('routerLink')).toBe(false);
  });

  it('drops the legacy static sneat-copyright block', () => {
    const fixture = configure(undefined);
    expect(fixture.nativeElement.querySelector('sneat-copyright')).toBeNull();
  });

  it('profile-fallback: with no motto the header shows the brand, and the DALgo credit is declarative', () => {
    const fixture = configure(undefined, PRODUCT_PROFILES.incidentius);
    const title = fixture.nativeElement.querySelector('ion-title');
    expect(title.innerHTML).toContain('Incidentius');
    expect(
      fixture.nativeElement.querySelector('[data-testid="powered-by-dalgo"]'),
    ).toBeNull();
  });
});

describe('HomePage composition', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('pairs the home value proposition with the hero image without a redundant card header', () => {
    const fixture = configure('notAuthenticated');
    const hero = fixture.nativeElement.querySelector(
      '[data-testid="home-hero"]',
    );
    expect(hero.querySelector('h1')?.textContent).toContain(
      'Ask better questions of your data.',
    );
    expect(hero.querySelector('.hero-copy')?.textContent).toContain(
      'connected data, and saved queries together',
    );
    expect(hero.querySelector('ion-item[color="light"]')).toBeNull();
    const image = hero.querySelector('img.hero-visual');
    expect(image?.getAttribute('src')).toBe(
      'assets/home/hero-data-panorama.webp',
    );
    expect(image?.getAttribute('alt')).toContain('tugboat');
    expect(hero.querySelector('ion-list')).toBeNull();
  });
  it('offers a private Incident-first entry without claiming the public demo is writable', () => {
    const fixture = configure('notAuthenticated');
    const headings = Array.from(
      fixture.nativeElement.querySelectorAll('h2') as NodeListOf<Element>,
    ).map((heading) => heading.textContent?.trim());
    expect(headings).toContain('Record an Incident in a private project');
    expect(fixture.nativeElement.textContent).not.toContain(
      'Try Detective with real checks',
    );
    expect(fixture.nativeElement.textContent).not.toContain(
      'Explore the public demo',
    );
  });
});
