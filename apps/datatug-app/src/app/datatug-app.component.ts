import {
  ApplicationRef,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  EnvironmentInjector,
  InjectionToken,
  afterNextRender,
  computed,
  inject,
  output,
  signal,
  viewChild,
  effect,
  type Type,
} from '@angular/core';
import { Location, NgComponentOutlet } from '@angular/common';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, map } from 'rxjs';
import { isCheckoutShellAddress } from './checkout/checkout-privacy-state';
import {
  NavigationCancel,
  NavigationEnd,
  NavigationError,
  NavigationStart,
  Router,
  RouterLink,
  RouterOutlet,
} from '@angular/router';
import { IonApp } from '@ionic/angular/ion-app';
import { IonButton } from '@ionic/angular/ion-button';
import { IonButtons } from '@ionic/angular/ion-buttons';
import { IonContent } from '@ionic/angular/ion-content';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonMenu } from '@ionic/angular/ion-menu';
import { IonMenuButton } from '@ionic/angular/ion-menu-button';
import { IonRouterOutlet } from '@ionic/angular/ion-router-outlet';
import { IonSplitPane } from '@ionic/angular/ion-split-pane';
import { IonTitle } from '@ionic/angular/ion-title';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { MenuController } from '@ionic/angular/menu-controller';
import { ErrorLogger } from '@sneat/core';
import { SneatAuthStateService } from '@sneat/auth-core';
import { ResizableMenuDirective } from '@sneat/ui';
import {
  PRODUCT_PROFILE,
  ImproveItFeedbackComponent,
} from '@datatug/product-profiles';
import { PageToolbarAdoption } from './page-toolbar-adoption';

/**
 * Loads the lazily rendered session host. The dynamic import stays inside this
 * factory (never the eager module closure); the token exists so a spec can
 * exercise the rejected-import diagnostic without touching the real chunk.
 */
export const WALKTHROUGH_SESSION_HOST_LOADER = new InjectionToken<
  () => Promise<Type<unknown>>
>('WALKTHROUGH_SESSION_HOST_LOADER', {
  providedIn: 'root',
  factory: () => () =>
    import('@sneat/datatug-main/app-runtime').then(
      (module) => module.loadWalkthroughSessionHost(),
    ),
});

/**
 * The app root's only reference to the lazy walkthrough session host.
 *
 * `@sneat/datatug-main/app-runtime` is a lazy public entrypoint (its route table
 * is imported on demand), so the eager app shell must not statically import it. This tiny
 * slot is rendered inside the root's `@defer (on idle)` block; only then does
 * it ask for the host component; the host binds the root session coordinator
 * on the first real primary activation. It renders no UI and owns no
 * walkthrough state.
 */
@Component({
  selector: 'sneat-datatug-walkthrough-session-host-slot',
  template: `
    <div #dock class="walkthrough-dock">
      @if (component(); as component) {
        <ng-container *ngComponentOutlet="component" />
      }
    </div>
  `,
  /*
   * The dock element is declared by THIS template, so its rule must carry this
   * component's emulated scope: the same selector written in the app shell's
   * stylesheet is scoped to the shell's own nodes and can never match this div.
   *
   * The one persistent walkthrough guide sits at the app edge. It is ordinary
   * content at the edge of the app, not a fixed overlay: the shell insets the
   * split pane's bottom by the measured dock height, so a page's own toolbar,
   * editor and Run controls stay reachable, and no space is reserved while the
   * guide is absent. `inset: auto 0 0` keeps the compact header's own top
   * offset (including its safe area) untouched.
   *
   * The viewport bound is part of the dock contract, not decoration: an
   * arbitrarily long dialogue/checklist must never grow the dock past 60% of
   * the viewport and cover the routed page (the real Case blocker). The shell
   * scrolls its own body inside this box; `overflow: hidden` means a future
   * content regression clips at the bound instead of overlaying the page.
   */
  styles: `
    .walkthrough-dock {
      position: absolute;
      inset: auto 0 0;
      z-index: 50;
      max-block-size: 60dvh;
      overflow: hidden;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgComponentOutlet],
})
export class WalkthroughSessionHostSlotComponent {
  protected readonly component = signal<Type<unknown> | undefined>(undefined);
  /**
   * The measured height of the rendered guide, so the app's content area is
   * inset by exactly what the shell occupies and by nothing when it is absent.
   */
  readonly dockHeightChange = output<number>();
  private readonly dock = viewChild<ElementRef<HTMLElement>>('dock');
  private observer: ResizeObserver | undefined;
  private lastHeight = 0;
  private readonly loadHost = inject(WALKTHROUGH_SESSION_HOST_LOADER);
  private readonly errorLogger = inject(ErrorLogger);

  public constructor() {
    afterNextRender(() => {
      const element = this.dock()?.nativeElement;
      if (element === undefined) return;
      if (typeof ResizeObserver === 'undefined') {
        this.publishHeight(element.offsetHeight);
        return;
      }
      this.observer = new ResizeObserver(() => {
        const current = this.dock()?.nativeElement;
        if (current !== undefined) this.publishHeight(current.offsetHeight);
      });
      this.observer.observe(element);
      this.publishHeight(element.offsetHeight);
    });
    inject(DestroyRef).onDestroy(() => {
      this.observer?.disconnect();
      this.observer = undefined;
    });
    void this.loadHost()
      .then((component) => this.component.set(component))
      .catch((reason: unknown) => {
        // A rejected chunk/barrel load silently degrades the whole persistent
        // lifetime, so it is observable through the app's existing error
        // logger. The diagnostic is bounded: no address, query, principal or
        // user content, only the failure kind.
        this.errorLogger.logError(
          new Error(
            `The walkthrough session runtime did not load (${
              reason instanceof Error ? reason.name : 'unknown error'
            }).`,
          ),
          'Walkthrough session runtime unavailable',
          { report: false, feedback: false, show: false },
        );
      });
  }

  private publishHeight(height: number): void {
    const rounded = Math.max(0, Math.ceil(height));
    if (rounded === this.lastHeight) return;
    this.lastHeight = rounded;
    this.dockHeightChange.emit(rounded);
  }
}

@Component({
  selector: 'sneat-datatug-root',
  templateUrl: 'datatug-app.component.html',
  styleUrl: 'datatug-app.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    IonApp,
    NgComponentOutlet,
    IonSplitPane,
    IonMenu,
    ResizableMenuDirective,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonContent,
    IonRouterOutlet,
    IonButtons,
    IonMenuButton,
    IonButton,
    RouterOutlet,
    RouterLink,
    WalkthroughSessionHostSlotComponent,
    ImproveItFeedbackComponent,
  ],
})
export class DatatugAppComponent {
  protected readonly headerAuth = signal<Type<unknown> | undefined>(undefined);
  private readonly loadHeaderAuth = effect(() => {
    if (this.compactHeader() && !this.headerAuth()) {
      void import('@sneat/datatug-main/app-runtime')
        .then((module) => module.loadDatatugHeaderAuth())
        .then((component) => this.headerAuth.set(component))
        .catch((error) =>
          this.errorLogger.logError(error, 'Failed to load account header'),
        );
    }
  });
  private readonly router = inject(Router);
  // Before the first navigation completes `router.url` is still '/', so a direct
  // load of /home would render the shell as for '/' (side panel revealed, content
  // narrowed) and then collapse the panel when the route resolves: the whole page
  // shifts sideways and reflows. The browser's address already names the target, so
  // seed the first render from it; later navigations replace it as before.
  private readonly bootUrl = (() => {
    const routerUrl = this.router.url;
    return routerUrl === '/'
      ? inject(Location).path(true) || routerUrl
      : routerUrl;
  })();
  protected readonly checkout = toSignal(
    this.router.events.pipe(
      filter(
        (
          event,
        ): event is
          | NavigationStart
          | NavigationEnd
          | NavigationCancel
          | NavigationError =>
          event instanceof NavigationStart ||
          event instanceof NavigationEnd ||
          event instanceof NavigationCancel ||
          event instanceof NavigationError,
      ),
      map((event) =>
        event instanceof NavigationStart
          ? isCheckoutShellAddress(this.router.url) ||
            isCheckoutShellAddress(event.url)
          : isCheckoutShellAddress(
              event instanceof NavigationEnd
                ? event.urlAfterRedirects
                : this.router.url,
            ),
      ),
    ),
    { initialValue: isCheckoutShellAddress(this.bootUrl) },
  );
  private readonly currentUrl = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map((event) => event.urlAfterRedirects),
    ),
    { initialValue: this.bootUrl },
  );
  // On the start page the brand opens the landing, which only a full page load of `/` reaches: the router would
  // redirect `/` straight back to `/home`. Everywhere else it stays in the app and goes to the start page.
  protected readonly brandOpensLanding = computed(() =>
    /^\/home\/?(?:[?#]|$)/.test(this.currentUrl()),
  );
  protected readonly checkoutAuth = computed(() =>
    /^\/(?:login|sso(?:\/callback)?|sign-in-from-email-link)\/?(?:[?#]|$)/.test(
      this.currentUrl(),
    ),
  );
  private readonly menuController = inject(MenuController);
  private readonly errorLogger = inject(ErrorLogger);
  /** The shell's measured height; zero when there is no admitted guide. */
  protected readonly walkthroughDockHeight = signal(0);

  // Single source for the side-panel breakpoint: at or above it the split
  // pane reveals the panel, below it the shell renders its own compact
  // header (menu affordance + brand + motto + Sign in) — UX brief §1.
  // Keep datatug-app.component.scss and datatug-home-page.component.scss
  // media queries in sync with this value.
  // The MediaQueryList change event calls the signal write directly, so it
  // is zoneless-safe without a manual change-detection nudge.
  private static readonly PANEL_MIN_WIDTH = 992;
  private readonly narrowQuery = window.matchMedia(
    `(max-width: ${DatatugAppComponent.PANEL_MIN_WIDTH - 0.02}px)`,
  );
  protected readonly menuHidden = signal(this.narrowQuery.matches);

  // The auth service seeds 'authenticating' synchronously on subscribe, so
  // `authStatus()` starts as 'authenticating': neither the Sign-in button
  // (not 'notAuthenticated') nor the hidden-panel branch fires until the
  // state settles — no flash for returning signed-in users.
  protected readonly authStatus = toSignal(
    inject(SneatAuthStateService).authStatus,
  );

  // The profile's start page, read declaratively (`homePath`, so e.g.
  // incidentius' /incidents is never treated as home here); the bare '/'
  // redirect pass-through is deliberately excluded so a signed-out boot
  // under other profiles never flashes the panel hidden.
  private readonly appHomePath = computed(() => {
    const path = this.currentUrl().split(/[?#]/)[0];
    return path === `/${this.profile.homePath}`;
  });

  // Home has no side-panel content for either auth state. Keep the overlay
  // menu available from the Home header, while the split pane remains
  // collapsed so Home never displays the panel by default.
  protected readonly homePanelHidden = computed(
    () =>
      this.profile.minimalSignedOutHome === true &&
      this.appHomePath() &&
      !this.checkoutAuth(),
  );

  // Auth pages provide navigation in their own page headers. The checkout shell
  // (`checkout()` disables the menu by design) must not show a menu-button
  // that can never open — the compact header only earns its place when the
  // menu is genuinely reachable-but-hidden. Elsewhere on narrow layouts it
  // is the menu + brand + motto affordance.
  protected readonly compactHeader = computed(
    () => this.menuHidden() && !this.checkoutAuth() && !this.checkout(),
  );

  // Split-pane visibility: hidden for the checkout shell and Home, where the
  // menu remains available as an overlay from the page header.
  protected readonly paneWhen = computed(() =>
    this.checkout() || this.homePanelHidden()
      ? false
      : `(min-width: ${DatatugAppComponent.PANEL_MIN_WIDTH}px)`,
  );

  constructor() {
    const onChange = (event: MediaQueryListEvent) =>
      this.menuHidden.set(event.matches);
    this.narrowQuery.addEventListener('change', onChange);
    inject(DestroyRef).onDestroy(() =>
      this.narrowQuery.removeEventListener('change', onChange),
    );
    // A routed page with its own header is the page's single header on narrow layouts: the shell hides
    // its compact bar (styles.scss) and the page's toolbar gets Sign in + menu instead.
    const injector = inject(EnvironmentInjector);
    const appRef = inject(ApplicationRef);
    afterNextRender(() => {
      const outlet = document.getElementById('main-content');
      if (!outlet) return;
      const adoption = new PageToolbarAdoption(outlet, injector, appRef);
      adoption.start();
      this.stopAdoption = () => adoption.stop();
    });
    inject(DestroyRef).onDestroy(() => this.stopAdoption());
  }

  private stopAdoption: () => void = () => undefined;

  // The active product profile (hub `product-profiles` REQ:profile-table),
  // resolved once at bootstrap (config override -> hostname -> `datatug`
  // default) or substituted directly in a test — see `PRODUCT_PROFILE`'s own
  // doc comment. The shell reads only its declarative `brandName`/`planned`
  // fields, never branches on the profile's identity
  // (REQ:profile-config-is-declarative).
  protected readonly profile = inject(PRODUCT_PROFILE);

  // The side menu (`ion-menu type="overlay"`) is an overlay on small
  // screens: clicking the "DataTug.app" brand navigates home via
  // `routerLink`, but on an overlay that leaves the user behind the still-open
  // menu panel. Explicitly close it so the home screen underneath is what
  // they land on. On wide screens ion-split-pane keeps the menu permanently
  // revealed (not "open" in the overlay sense), so `close()` there resolves
  // to `false` and is a harmless no-op.
  protected closeMenu(): void {
    this.menuController
      .close()
      .catch(this.errorLogger.logErrorHandler('Failed to close menu'));
  }
}
