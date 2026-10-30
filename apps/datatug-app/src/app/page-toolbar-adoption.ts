// One header per page on narrow layouts (founder, 2026-10-22: "we should have only 1 page header").
//
// Below the side-panel breakpoint the shell used to render its own compact header (menu + brand +
// motto + Sign in) above every routed page, and most pages add their own `ion-header` (back button +
// title) under it, so two bars were stacked. Now a routed page that owns a header keeps it as THE
// header: the shell hides its compact bar (see `styles.scss`, "One header per page") and this class
// puts back what that bar carried, into the page's own toolbar:
//
//   - Sign in, while signed out, at every width (narrow layouts hide the side panel that also offers it);
//   - a menu button, when the toolbar has none (a page that has its own `ion-menu-button` keeps it).
//
// Pages without an `ion-header` of their own (and Home, whose header yields to the shell's) keep the
// shell's compact bar, so nothing loses its way into the menu or Sign in.
//
// The routed pages are rendered by Ionic and are not known to the shell, so the adoption watches the
// outlet's DOM. It is idempotent (a toolbar is adopted once) and releases a toolbar's extras when the
// page is destroyed.
import {
  ApplicationRef,
  ChangeDetectionStrategy,
  Component,
  EnvironmentInjector,
  type ComponentRef,
  computed,
  createComponent,
  inject,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { IonButton } from '@ionic/angular/ion-button';
import { IonMenuButton } from '@ionic/angular/ion-menu-button';
import { SneatAuthStateService } from '@sneat/auth-core';

/** A page header that yields to the shell's compact header instead of replacing it (Home). */
export const SHELL_OWNED_HEADER_CLASS = 'home-header';

/** Checkout and subscription pages run their own sign-in step; a second Sign in in their header would compete with it. */
export const NO_SIGN_IN_SELECTOR =
  'datatug-checkout-page, datatug-business-checkout-page, datatug-checkout-load-error, datatug-subscription-settings-page';

/** A back affordance in a page toolbar: Ionic's back button, or a plain link marked `page-back-link`. */
export const BACK_SELECTOR = 'ion-back-button, .page-back-link';

@Component({
  selector: 'sneat-datatug-adopted-sign-in',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonButton],
  template: `
    @if (signedOut()) {
      <ion-button
        color="primary"
        data-testid="page-sign-in"
        (click)="signIn()"
      >
        Sign in
      </ion-button>
    }
  `,
})
export class AdoptedSignInComponent {
  private readonly authStatus = toSignal(inject(SneatAuthStateService).authStatus);
  protected readonly signedOut = computed(() => this.authStatus() === 'notAuthenticated');
  private readonly router = inject(Router, { optional: true });

  /**
   * The address is read at click time, not when the toolbar was adopted: the page may have changed it since (the join
   * page restores its `#pin`, a project page switches tabs). Only the join page gets a `returnTo`.
   */
  protected signIn(): void {
    const queryParams = signInQueryParamsFor(this.router?.url);
    void this.router?.navigate(['/login'], queryParams ? { queryParams } : {});
  }
}

/**
 * Where Sign in returns to. Only the DataTug join page asks to come back: to its own address without the fragment,
 * so the `#pin` never goes into `returnTo` (the join page keeps it in sessionStorage across the round trip).
 */
export function signInQueryParamsFor(
  url: string | undefined,
): { returnTo: string } | undefined {
  const address = url?.split('#')[0];
  return address && /^\/join\/[A-Za-z0-9_-]+(?:\?|$)/.test(address)
    ? { returnTo: address }
    : undefined;
}

@Component({
  selector: 'sneat-datatug-adopted-menu-button',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonMenuButton],
  template: `
    <ion-menu-button
      menuIcon="menu-outline"
      class="app-level-menu-button"
      aria-label="Open navigation menu"
    ></ion-menu-button>
  `,
})
export class AdoptedMenuButtonComponent {}

/** The first header of a routed page that takes over from the shell's compact header, if it has one. */
export function pageOwnToolbar(page: Element): Element | null {
  return page.querySelector(`ion-header:not(.${SHELL_OWNED_HEADER_CLASS}) > ion-toolbar`);
}

export class PageToolbarAdoption {
  readonly #adopted = new Map<Element, readonly ComponentRef<unknown>[]>();
  #observer?: MutationObserver;
  #frame = 0;

  constructor(
    private readonly outlet: Element,
    private readonly injector: EnvironmentInjector,
    private readonly appRef: ApplicationRef,
  ) {}

  start(): void {
    this.#observer = new MutationObserver(() => this.#schedule());
    this.#observer.observe(this.outlet, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class'],
    });
    this.adopt();
  }

  stop(): void {
    this.#observer?.disconnect();
    cancelAnimationFrame(this.#frame);
    for (const refs of this.#adopted.values()) this.#release(refs);
    this.#adopted.clear();
  }

  /** Adopts every visible routed page's own toolbar and releases the ones whose page is gone. */
  adopt(): void {
    for (const [toolbar, refs] of this.#adopted) {
      if (toolbar.isConnected) continue;
      this.#release(refs);
      this.#adopted.delete(toolbar);
    }
    const pages = this.outlet.querySelectorAll(':scope > .ion-page:not(.ion-page-hidden)');
    for (const page of Array.from(pages)) {
      const toolbar = pageOwnToolbar(page);
      if (toolbar && !this.#adopted.has(toolbar)) this.#adopted.set(toolbar, this.#adoptToolbar(toolbar));
    }
  }

  #schedule(): void {
    if (this.#frame) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0;
      this.adopt();
    });
  }

  #adoptToolbar(toolbar: Element): readonly ComponentRef<unknown>[] {
    const refs: ComponentRef<unknown>[] = [];
    if (toolbar.querySelector(BACK_SELECTOR)) {
      // Back on the left, menu at the end: below the side-panel breakpoint the menu is the only way to the
      // project navigation, so a back button must not displace it (the page's own menu button is hidden).
      refs.push(this.#mount(AdoptedMenuButtonComponent, toolbar, 'end', 'shell-adopted-menu'));
    } else {
      const own = toolbar.querySelector('ion-menu-button');
      if (own) own.classList.add('app-level-menu-button');
      else refs.push(this.#mount(AdoptedMenuButtonComponent, toolbar, 'start', 'shell-adopted-menu'));
    }
    if (!toolbar.closest(NO_SIGN_IN_SELECTOR) && !/\b(?:sign in|log ?in)\b/i.test(toolbar.textContent ?? '')) {
      refs.push(this.#mount(AdoptedSignInComponent, toolbar, 'end', 'shell-adopted'));
    }
    return refs;
  }

  /** Mounts a component in an `ion-buttons` slot of the toolbar, so Ionic lays it out like the page's own buttons. */
  #mount(
    type: typeof AdoptedMenuButtonComponent | typeof AdoptedSignInComponent,
    toolbar: Element,
    slot: 'start' | 'end',
    className: string,
  ): ComponentRef<unknown> {
    const host = document.createElement('ion-buttons');
    host.setAttribute('slot', slot);
    host.classList.add('shell-adopted', className);
    if (slot === 'start') toolbar.prepend(host);
    else toolbar.append(host);
    const ref = createComponent(type, { environmentInjector: this.injector, hostElement: host });
    this.appRef.attachView(ref.hostView);
    return ref;
  }

  #release(refs: readonly ComponentRef<unknown>[]): void {
    for (const ref of refs) {
      const host = ref.location.nativeElement as Element;
      this.appRef.detachView(ref.hostView);
      ref.destroy();
      host.remove();
    }
  }
}
