import { Component, CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { ComponentFixture, DeferBlockState, TestBed } from '@angular/core/testing';
import { Location } from '@angular/common';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { MenuController } from '@ionic/angular/menu-controller';
import { ErrorLogger } from '@sneat/core';
import { SneatAuthStateService } from '@sneat/auth-core';
import { of } from 'rxjs';
import { ResizableMenuDirective } from '@sneat/ui';
import { PRODUCT_PROFILE, PRODUCT_PROFILES } from '@datatug/product-profiles';

// The shell reads auth status to decide whether the compact header shows
// its Sign-in affordance and whether the signed-out home page hides the
// side panel; `authenticated` keeps the pre-existing brand/menu assertions
// independent of it (the compact header only renders on narrow viewports,
// where jsdom/happy-dom matchMedia reports no match anyway).
const authMock = (
  status: 'authenticated' | 'notAuthenticated' | undefined = 'authenticated',
) => ({
  provide: SneatAuthStateService,
  useValue: { authStatus: of(status), authState: of({ status }) },
});

interface ShellInternals {
  homePanelHidden(): boolean;
  paneWhen(): boolean | string;
}
const peek = (c: DatatugAppComponent): ShellInternals =>
  c as unknown as ShellInternals;

import {
  DatatugAppComponent,
  WALKTHROUGH_SESSION_HOST_LOADER,
  WalkthroughSessionHostSlotComponent,
} from './datatug-app.component';

@Component({
  selector: 'sneat-test-walkthrough-dock-host',
  template: '<p>guide</p>',
  standalone: true,
})
class TestWalkthroughDockHostComponent {}

// ion-app schedules a 32ms timer that reads `window` when it connects. Let the last one fire before Vitest tears the
// environment down, or it fails the whole run as an unhandled rejection on a fast machine. File level: every describe
// below connects one.
afterAll(() => new Promise((resolve) => setTimeout(resolve, 100)));

describe('AppComponent', () => {
  let fixture: ComponentFixture<DatatugAppComponent>;
  let menuCtrl: { close: ReturnType<typeof vi.fn> };

  beforeEach(async () => {
    menuCtrl = { close: vi.fn().mockResolvedValue(true) };

    await TestBed.configureTestingModule({
      imports: [DatatugAppComponent],
      providers: [
        provideRouter([]),
        { provide: MenuController, useValue: menuCtrl },
        authMock(),
        {
          provide: ErrorLogger,
          useValue: {
            logError: vi.fn(),
            logErrorHandler: vi.fn(() => vi.fn()),
          },
        },
      ],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
    }).compileComponents();

    fixture = TestBed.createComponent(DatatugAppComponent);
  });

  it('should create the app', () => {
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('enables the shared resizable menu with DataTug-specific width storage', () => {
    fixture.detectChanges();

    const menu = fixture.debugElement.query(
      By.directive(ResizableMenuDirective),
    );

    expect(menu).toBeTruthy();
    expect(
      menu.injector.get(ResizableMenuDirective).sneatResizableMenuStorageKey,
    ).toBe('datatug.menu.width');
  });

  it('renders the brand as a link to the home route', () => {
    fixture.detectChanges();

    const link: HTMLAnchorElement =
      fixture.nativeElement.querySelector('a.brand-home-link');

    expect(link).toBeTruthy();
    expect(link.getAttribute('aria-label')).toBe('DataTug.app home');
    expect(link.textContent?.trim()).toBe('DataTug.app');
  });

  it('navigates to the home route when the brand link is activated', async () => {
    fixture.detectChanges();

    const router = TestBed.inject(Router);
    const navigateSpy = vi
      .spyOn(router, 'navigateByUrl')
      .mockResolvedValue(true);

    const link: HTMLAnchorElement =
      fixture.nativeElement.querySelector('a.brand-home-link');
    link.click();
    fixture.detectChanges();
    await fixture.whenStable();

    expect(navigateSpy).toHaveBeenCalled();
    const target = navigateSpy.mock.calls[0][0];
    expect(target.toString()).toBe('/');
  });

  it('closes the side menu when the brand link is activated', () => {
    fixture.detectChanges();

    const link: HTMLAnchorElement =
      fixture.nativeElement.querySelector('a.brand-home-link');
    link.click();

    expect(menuCtrl.close).toHaveBeenCalled();
  });
});

describe('DatatugAppComponent shell — Home panel closed by default', () => {
  const render = async (status: 'authenticated' | 'notAuthenticated') => {
    await TestBed.configureTestingModule({
      imports: [DatatugAppComponent],
      providers: [
        provideRouter([
          { path: 'home', children: [] },
          { path: '**', children: [] },
        ]),
        { provide: MenuController, useValue: { close: vi.fn() } },
        authMock(status),
        {
          provide: ErrorLogger,
          useValue: {
            logError: vi.fn(),
            logErrorHandler: vi.fn(() => vi.fn()),
          },
        },
      ],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
    }).compileComponents();
    const fixture = TestBed.createComponent(DatatugAppComponent);
    // The panel-hiding rule keys off the profile's start page (/home for
    // datatug), not the '/' redirect pass-through — navigate there first.
    await TestBed.inject(Router).navigateByUrl('/home');
    fixture.detectChanges();
    return fixture;
  };

  it.each(['notAuthenticated', 'authenticated'] as const)(
    '%s on the start page: panel hidden at every width, menu stays enabled',
    async (status) => {
      const fixture = await render(status);
      const c = fixture.componentInstance;
      expect(peek(c).homePanelHidden()).toBe(true);
      expect(peek(c).paneWhen()).toBe(false);
      const menu = fixture.nativeElement.querySelector('ion-menu');
      expect(menu.disabled).toBe(false);
      expect(menu.style.display).toBe('');
    },
  );
});

// The shared app shell (brand header) rendered under each product-profile
// token this build serves (hub `product-profiles` REQ:profile-config-is-declarative:
// "a screen can be rendered under every profile token that build serves in
// one test run"). A separate top-level `describe`, not nested in the suite
// above, because each case needs `PRODUCT_PROFILE` overridden with
// `TestBed.overrideProvider` *before* `createComponent()` runs — the suite
// above creates its fixture once in a shared `beforeEach`.
describe('DatatugAppComponent shell — rendered under each profile token', () => {
  let menuCtrl: { close: ReturnType<typeof vi.fn> };

  const render = (
    profile: (typeof PRODUCT_PROFILES)[keyof typeof PRODUCT_PROFILES],
  ): ComponentFixture<DatatugAppComponent> => {
    menuCtrl = { close: vi.fn().mockResolvedValue(true) };
    TestBed.configureTestingModule({
      imports: [DatatugAppComponent],
      providers: [
        provideRouter([]),
        { provide: MenuController, useValue: menuCtrl },
        authMock(),
        {
          provide: ErrorLogger,
          useValue: {
            logError: vi.fn(),
            logErrorHandler: vi.fn(() => vi.fn()),
          },
        },
        { provide: PRODUCT_PROFILE, useValue: profile },
      ],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
    });
    const fixture = TestBed.createComponent(DatatugAppComponent);
    fixture.detectChanges();
    return fixture;
  };

  it('datatug: brand "DataTug.app", no planned badge', () => {
    const fixture = render(PRODUCT_PROFILES.datatug);
    const link: HTMLAnchorElement =
      fixture.nativeElement.querySelector('a.brand-home-link');

    expect(link.getAttribute('aria-label')).toBe('DataTug.app home');
    expect(link.textContent?.trim()).toBe('DataTug.app');
    expect(link.querySelector('.brand-planned-badge')).toBeNull();
  });

  it('incidentius: live app hostname removes the planned badge', () => {
    const fixture = render(PRODUCT_PROFILES.incidentius);
    const link: HTMLAnchorElement =
      fixture.nativeElement.querySelector('a.brand-home-link');

    expect(link.getAttribute('aria-label')).toBe('Incidentius home');
    expect(link.textContent?.trim()).toBe('Incidentius');
    expect(link.querySelector('.brand-planned-badge')).toBeNull();
  });
});

describe('DatatugAppComponent — lazy walkthrough session host', () => {
  let logError: ReturnType<typeof vi.fn>;

  const render = async (): Promise<ComponentFixture<DatatugAppComponent>> => {
    logError = vi.fn();
    await TestBed.configureTestingModule({
      imports: [DatatugAppComponent],
      providers: [
        provideRouter([]),
        { provide: MenuController, useValue: { close: vi.fn() } },
        authMock(),
        {
          provide: ErrorLogger,
          useValue: {
            logError,
            logErrorHandler: vi.fn(() => vi.fn()),
          },
        },
      ],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
    }).compileComponents();
    const fixture = TestBed.createComponent(DatatugAppComponent);
    fixture.detectChanges();
    return fixture;
  };

  it('reserves only the measured guide height and clears the reservation', async () => {
    const fixture = await render();
    const app = fixture.nativeElement.querySelector('ion-app') as HTMLElement;
    const height = (
      fixture.componentInstance as unknown as {
        walkthroughDockHeight: { set(value: number): void };
      }
    ).walkthroughDockHeight;

    expect(app.classList.contains('walkthrough-docked')).toBe(false);
    expect(
      app.style.getPropertyValue('--datatug-walkthrough-dock-height'),
    ).toBe('0px');

    height.set(120);
    fixture.detectChanges();
    expect(app.classList.contains('walkthrough-docked')).toBe(true);
    expect(
      app.style.getPropertyValue('--datatug-walkthrough-dock-height'),
    ).toBe('120px');

    height.set(0);
    fixture.detectChanges();
    expect(app.classList.contains('walkthrough-docked')).toBe(false);
    expect(
      app.style.getPropertyValue('--datatug-walkthrough-dock-height'),
    ).toBe('0px');
  });

  it('measures the dock content and resets the reservation on removal', async () => {
    TestBed.resetTestingModule();
    let observerCallback: ResizeObserverCallback | undefined;
    const disconnect = vi.fn();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        public constructor(callback: ResizeObserverCallback) {
          observerCallback = callback;
        }
        public observe(): void {
          // The test drives the one measured element directly.
        }
        public disconnect(): void {
          disconnect();
        }
      },
    );
    await TestBed.configureTestingModule({
      imports: [WalkthroughSessionHostSlotComponent],
      providers: [
        {
          provide: WALKTHROUGH_SESSION_HOST_LOADER,
          useValue: () => Promise.resolve(TestWalkthroughDockHostComponent),
        },
        {
          provide: ErrorLogger,
          useValue: {
            logError: vi.fn(),
            logErrorHandler: vi.fn(() => vi.fn()),
          },
        },
      ],
    }).compileComponents();
    const slot = TestBed.createComponent(WalkthroughSessionHostSlotComponent);
    const heights: number[] = [];
    slot.componentInstance.dockHeightChange.subscribe((height) =>
      heights.push(height),
    );
    slot.detectChanges();
    await slot.whenStable();
    slot.detectChanges();

    const dock = slot.nativeElement.querySelector(
      '.walkthrough-dock',
    ) as HTMLElement;
    Object.defineProperty(dock, 'offsetHeight', {
      configurable: true,
      value: 120,
    });
    observerCallback?.([], {} as ResizeObserver);
    expect(heights.at(-1)).toBe(120);

    // An inactive guide shrinks to nothing: the reservation follows the
    // measured content instead of keeping a phantom slot.
    Object.defineProperty(dock, 'offsetHeight', {
      configurable: true,
      value: 0,
    });
    observerCallback?.([], {} as ResizeObserver);
    expect(heights.at(-1)).toBe(0);

    slot.destroy();
    expect(disconnect).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('applies the docking rule from the component that owns the dock element', async () => {
    // The dock div is declared by the slot's template, so an emulated rule in
    // the app shell's stylesheet is scoped to the shell's own nodes and never
    // reaches it. The rule must therefore live with (and carry the scope of)
    // the slot component itself.
    TestBed.resetTestingModule();
    await TestBed.configureTestingModule({
      imports: [WalkthroughSessionHostSlotComponent],
      providers: [
        {
          provide: WALKTHROUGH_SESSION_HOST_LOADER,
          useValue: () => Promise.resolve(TestWalkthroughDockHostComponent),
        },
        {
          provide: ErrorLogger,
          useValue: {
            logError: vi.fn(),
            logErrorHandler: vi.fn(() => vi.fn()),
          },
        },
      ],
    }).compileComponents();
    const slot = TestBed.createComponent(WalkthroughSessionHostSlotComponent);
    slot.detectChanges();
    await slot.whenStable();
    slot.detectChanges();

    const dock = slot.nativeElement.querySelector(
      '.walkthrough-dock',
    ) as HTMLElement;
    expect(dock).not.toBeNull();

    // The element carries exactly the emulated scope of the component whose
    // template declared it; the docking rule must match that same scope.
    const scope = Array.from(dock.attributes)
      .map((attribute) => attribute.name)
      .find((name) => name.startsWith('_ngcontent-'));
    expect(scope).toBeTruthy();
    const styleText = Array.from(document.querySelectorAll('style'))
      .map((style) => style.textContent ?? '')
      .filter((text) => text.includes('.walkthrough-dock'));
    expect(styleText).toHaveLength(1);
    const rule = styleText[0] ?? '';
    const scopedRule = rule.slice(rule.indexOf(`.walkthrough-dock[${scope}]`));
    expect(scopedRule).toContain('position: absolute');
    expect(scopedRule).toContain('inset: auto 0 0');
    expect(scopedRule).toContain('z-index: 50');
    // The dock can never take the whole viewport: the measured inset it
    // publishes is therefore bounded, and the routed page keeps a scrollport.
    expect(scopedRule).toContain('max-block-size: 60dvh');
    expect(scopedRule).toContain('overflow: hidden');
  });

  it('keeps the session host inside one idle defer block, out of the eager render', async () => {
    const fixture = await render();

    expect(
      fixture.nativeElement.querySelector(
        'sneat-datatug-walkthrough-session-host',
      ),
    ).toBeNull();

    // Exactly one defer block owns the root watcher; it is not part of the
    // eager app shell render. The host's own spec proves it renders once when
    // that block completes.
    const blocks = await fixture.getDeferBlocks();
    expect(blocks).toHaveLength(1);
  });

  it(
    'instantiates the real lazily imported host once when the idle defer block completes',
    async () => {
      const fixture = await render();
      const blocks = await fixture.getDeferBlocks();
      expect(blocks).toHaveLength(1);

      await blocks[0]?.render(DeferBlockState.Complete);
      fixture.detectChanges();
      await vi.waitFor(
        () => {
          fixture.detectChanges();
          expect(
            fixture.nativeElement.querySelector(
              'sneat-datatug-walkthrough-session-host',
            ),
          ).toBeTruthy();
        },
        { timeout: 15000, interval: 100 },
      );

      // The slot resolved the real dynamic import and rendered the actual host
      // through NgComponentOutlet; the host's own spec proves that component
      // resolves the one root coordinator the real page injects.
      expect(
        fixture.nativeElement.querySelectorAll(
          'sneat-datatug-walkthrough-session-host',
        ),
      ).toHaveLength(1);
      expect(logError).not.toHaveBeenCalled();
    },
    30000,
  );

  it('reports a bounded diagnostic when the lazy runtime import rejects', async () => {
    const logError = vi.fn();
    await TestBed.configureTestingModule({
      imports: [DatatugAppComponent],
      providers: [
        provideRouter([]),
        { provide: MenuController, useValue: { close: vi.fn() } },
        authMock(),
        {
          provide: ErrorLogger,
          useValue: {
            logError,
            logErrorHandler: vi.fn(() => vi.fn()),
          },
        },
        {
          provide: WALKTHROUGH_SESSION_HOST_LOADER,
          useValue: () =>
            Promise.reject(
              new Error('chunk https://example.com/private?uid=abc failed'),
            ),
        },
      ],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
    }).compileComponents();
    const fixture = TestBed.createComponent(DatatugAppComponent);
    fixture.detectChanges();
    const blocks = await fixture.getDeferBlocks();
    await blocks[0]?.render(DeferBlockState.Complete);
    fixture.detectChanges();

    await vi.waitFor(() => expect(logError).toHaveBeenCalled());
    const [error, message, options] = logError.mock.calls[0] ?? [];
    expect(String(error)).not.toContain('https://example.com');
    expect(String(error)).not.toContain('uid=abc');
    expect(String(message)).not.toContain('https://example.com');
    expect(String(message)).not.toContain('uid=abc');
    expect(options).toMatchObject({
      report: false,
      feedback: false,
      show: false,
    });
    expect(
      fixture.nativeElement.querySelector(
        'sneat-datatug-walkthrough-session-host',
      ),
    ).toBeNull();
  });
});

describe('DatatugAppComponent shell — first render on a direct /home load', () => {
  it('hides the side panel from the first render, before the first navigation completes', async () => {
    await TestBed.configureTestingModule({
      imports: [DatatugAppComponent],
      providers: [
        provideRouter([
          { path: 'home', children: [] },
          { path: '**', children: [] },
        ]),
        // The router has not navigated yet (router.url is '/'), but the address bar says /home.
        { provide: Location, useValue: { path: () => '/home' } },
        { provide: MenuController, useValue: { close: vi.fn() } },
        authMock('notAuthenticated'),
        {
          provide: ErrorLogger,
          useValue: {
            logError: vi.fn(),
            logErrorHandler: vi.fn(() => vi.fn()),
          },
        },
      ],
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
    }).compileComponents();
    expect(TestBed.inject(Router).url).toBe('/');
    const fixture = TestBed.createComponent(DatatugAppComponent);
    fixture.detectChanges();
    const c = peek(fixture.componentInstance);
    expect(c.homePanelHidden()).toBe(true);
    expect(c.paneWhen()).toBe(false);
  });
});
