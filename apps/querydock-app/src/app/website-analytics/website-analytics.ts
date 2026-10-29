import { signal } from '@angular/core';

export const WEBSITE_ANALYTICS_ID = 'G-0Y3KSYJCEF';
/** Shared with QueryDock marketing pages on this origin; no workspace data. */
export const WEBSITE_ANALYTICS_CONSENT = 'querydock.analytics-consent.v1';
export type WebsiteAnalyticsChoice = 'granted' | 'denied';
const DISABLE = `ga-disable-${WEBSITE_ANALYTICS_ID}`;
const ORIGIN = 'https://querydock.run';
const SCRIPT = `https://www.googletagmanager.com/gtag/js?id=${WEBSITE_ANALYTICS_ID}`;
type Gtag = (...args: unknown[]) => void;
interface AnalyticsGlobals {
  dataLayer?: unknown[];
  [DISABLE]?: boolean;
}
interface SafePage {
  page_location: string;
  page_title: 'QueryDock website' | 'QueryDock examples';
  page_referrer: typeof ORIGIN;
}
const SETTINGS = Object.freeze({
  send_page_view: false,
  allow_google_signals: false,
  allow_ad_personalization_signals: false,
  ignore_referrer: true,
  url_passthrough: false,
});
/** Exact public website routes only. No fallback, query/hash scrubbing or IDs. */
export function safeWebsitePage(
  location: Pick<Location, 'origin' | 'pathname' | 'search' | 'hash' | 'href'>,
): SafePage | undefined {
  if (
    location.origin !== ORIGIN ||
    location.search ||
    location.hash ||
    location.href !== `${ORIGIN}${location.pathname}`
  )
    return;
  if (location.pathname === '/') return {
    page_location: `${ORIGIN}/`, page_title: 'QueryDock website', page_referrer: ORIGIN,
  };
  const route = /^\/(en|ru)\/(examples\/)?$/.exec(location.pathname);
  if (!route) return;
  return {
    page_location: `${ORIGIN}/${route[1]}/${route[2] ? 'examples/' : ''}`,
    page_title: route[2] ? 'QueryDock examples' : 'QueryDock website',
    page_referrer: ORIGIN,
  };
}
/** Basic opt-in, modeled on the family consent implementation without its app graph.
 * Only explicit safe pageviews are authored here. GA still receives its ordinary
 * browser/IP metadata; this is not isolation from a third-party SDK's DOM access.
 */
export class WebsiteAnalytics {
  readonly eligible = signal(false);
  readonly choice = signal<WebsiteAnalyticsChoice | null>(null);
  readonly promptVisible = signal(false);
  readonly storageUnavailable = signal(false);
  readonly #globals: AnalyticsGlobals;
  #gtag: Gtag | undefined;
  #requested = false;
  #configured = false;
  #lastPage = '';
  #disposed = false;
  readonly #onNavigation = () => this.updateRoute();
  readonly #onPageExit = () => this.#disable();
  readonly #onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== WEBSITE_ANALYTICS_CONSENT) return;
    this.choice.set(this.#readChoice());
    if (this.choice() !== 'granted') this.#deleteCookies();
    this.updateRoute();
  };
  constructor(
    readonly window: Window,
    readonly document: Document,
  ) {
    this.#globals = window as unknown as AnalyticsGlobals;
    this.#globals[DISABLE] = true;
    this.choice.set(this.#readChoice());
    window.addEventListener('storage', this.#onStorage);
    window.addEventListener('popstate', this.#onNavigation, true);
    window.addEventListener('hashchange', this.#onNavigation, true);
    // Installed before loading GA, so exit disables it before its exit handlers.
    window.addEventListener('pageshow', this.#onNavigation, true);
    window.addEventListener('pagehide', this.#onPageExit, true);
    window.addEventListener('beforeunload', this.#onPageExit, true);
    this.updateRoute();
  }
  #readChoice(): WebsiteAnalyticsChoice | null {
    try {
      const value = this.window.localStorage.getItem(WEBSITE_ANALYTICS_CONSENT);
      this.storageUnavailable.set(false);
      return value === 'granted' || value === 'denied' ? value : null;
    } catch {
      this.storageUnavailable.set(true);
      return null;
    }
  }
  #page(): SafePage | undefined {
    if (this.#disposed || this.window.top !== this.window.self) return;
    return safeWebsitePage(this.window.location);
  }
  #canTrack(): boolean {
    return this.choice() === 'granted' && !!this.#page();
  }
  openSettings(): void {
    if (this.#page()) this.promptVisible.set(true);
  }
  choose(value: WebsiteAnalyticsChoice): void {
    if (!this.#page()) return;
    this.choice.set(value);
    try {
      this.window.localStorage.setItem(WEBSITE_ANALYTICS_CONSENT, value);
      this.storageUnavailable.set(false);
    } catch {
      this.storageUnavailable.set(true);
    }
    this.promptVisible.set(false);
    if (value === 'denied') {
      this.#disable();
      this.#deleteCookies();
    } else this.#enable();
  }
  updateRoute(): void {
    const page = this.#page();
    this.eligible.set(!!page);
    if (!page) {
      this.promptVisible.set(false);
      this.#disable();
      return;
    }
    if (this.choice() === null) this.promptVisible.set(true);
    if (this.choice() === 'granted') this.#enable();
    else this.#disable();
  }
  #call(...args: unknown[]): void {
    // Fresh admission before every command: no raw URL goes into a GA call.
    if (this.#canTrack()) this.#gtag?.(...args);
  }
  #enable(): void {
    const page = this.#page();
    if (!page || !this.#canTrack()) return;
    this.#globals[DISABLE] = false;
    if (!this.#requested) {
      this.#globals.dataLayer = this.#globals.dataLayer || [];
      const globals = this.#globals;
      // Google's public gtag contract requires native Arguments; arrays are ignored.
      // https://developers.google.com/tag-platform/tag-manager/datalayer
      this.#gtag = function () {
        // eslint-disable-next-line prefer-rest-params -- Preserve the gtag.js Arguments protocol.
        (globals.dataLayer as unknown[]).push(arguments);
      };
      this.#call('consent', 'default', {
        analytics_storage: 'granted',
        ad_storage: 'denied',
        ad_user_data: 'denied',
        ad_personalization: 'denied',
      });
      this.#call('set', { ...SETTINGS, ...page });
      this.#call('js', new Date());
    }
    if (this.#lastPage !== page.page_location) {
      this.#call('set', { ...SETTINGS, ...page });
      this.#call('config', WEBSITE_ANALYTICS_ID, {
        ...SETTINGS,
        ...page,
        ...(this.#configured ? { update: true } : {}),
      });
      this.#call('event', 'page_view', {
        ...page,
        send_to: WEBSITE_ANALYTICS_ID,
      });
      this.#configured = true;
      this.#lastPage = page.page_location;
    }
    if (!this.#requested) {
      // No Google request, preconnect or inline tag exists before explicit opt-in.
      this.#requested = true;
      const script = this.document.createElement('script');
      script.id = 'querydock-website-analytics';
      script.async = true;
      script.referrerPolicy = 'no-referrer';
      script.src = SCRIPT;
      this.document.head.appendChild(script);
    }
  }
  #disable(): void {
    // Do not send a denied-consent ping. Google's documented opt-out switch is
    // checked before it sets cookies or sends data, including automatic events.
    this.#globals[DISABLE] = true;
    this.#lastPage = '';
  }
  #deleteCookies(): void {
    try {
      for (const part of this.document.cookie.split(';')) {
        const name = part.split('=')[0].trim();
        if (name !== '_ga' && !name.startsWith('_ga_')) continue;
        for (const domain of [
          '',
          '; domain=querydock.run',
          '; domain=.querydock.run',
        ]) {
          this.document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/${domain}`;
        }
      }
    } catch {
      // Cookie access can be disabled independently of local storage. The
      // opt-out flag remains true; optional analytics never blocks the editor.
    }
  }
  dispose(): void {
    this.#disable();
    this.#disposed = true;
    this.window.removeEventListener('storage', this.#onStorage);
    this.window.removeEventListener('popstate', this.#onNavigation, true);
    this.window.removeEventListener('hashchange', this.#onNavigation, true);
    this.window.removeEventListener('pageshow', this.#onNavigation, true);
    this.window.removeEventListener('pagehide', this.#onPageExit, true);
    this.window.removeEventListener('beforeunload', this.#onPageExit, true);
  }
}
