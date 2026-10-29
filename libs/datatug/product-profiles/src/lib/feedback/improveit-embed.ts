import type { ProductProfile } from '../product-profile';

export type FeedbackConfig = NonNullable<ProductProfile['feedback']>;

type WidgetWindow = Window & {
  ImproveIt?: { open(): void; close(): void };
};

/** Owns one document-lifetime embed; route changes only attach/detach its host. */
export class ImproveItEmbed {
  private script: HTMLScriptElement | undefined;
  private host: HTMLElement | undefined;
  private enabled = false;
  private destroyed = false;

  constructor(
    private readonly doc: Document,
    private readonly win: WidgetWindow,
    private readonly config: FeedbackConfig,
    private readonly ready: (ready: boolean) => void,
  ) {}

  setEnabled(enabled: boolean): void {
    if (this.destroyed) return;
    this.enabled =
      enabled && this.config.origins.includes(this.win.location.origin);
    if (!this.enabled) {
      this.ready(false);
      this.win.ImproveIt?.close();
      // Disconnecting the iframe's host destroys its browsing context on protected routes.
      this.host?.remove();
      return;
    }
    if (this.host && this.win.ImproveIt) {
      this.doc.body.append(this.host);
      this.ready(true);
      return;
    }
    if (this.script) return;
    const script = this.doc.createElement('script');
    this.script = script;
    script.src = 'https://improveit.now/widget.js';
    script.async = true;
    script.referrerPolicy = 'no-referrer';
    script.dataset['space'] = this.config.space;
    script.dataset['app'] = this.config.app;
    script.dataset['screen'] = 'app';
    script.dataset['launcher'] = 'hidden';
    script.dataset['lang'] = this.isRussian() ? 'ru' : 'en';
    script.addEventListener('load', this.loaded, { once: true });
    script.addEventListener('error', this.failed, { once: true });
    this.doc.head.append(script);
  }

  open(): void {
    if (this.enabled && this.host?.isConnected) this.win.ImproveIt?.open();
  }

  destroy(): void {
    this.destroyed = true;
    this.enabled = false;
    this.ready(false);
    this.win.ImproveIt?.close();
    this.host?.remove();
    this.script?.remove();
    // Keep the one-shot load handler: a script that finishes during teardown must remove its late host.
  }

  private readonly loaded = (): void => {
    this.script?.removeEventListener('error', this.failed);
    this.host =
      this.doc.querySelector<HTMLElement>('[data-improveit-host]') ?? undefined;
    if (this.destroyed || !this.enabled) {
      this.win.ImproveIt?.close();
      this.host?.remove();
      return;
    }
    this.ready(!!this.host && !!this.win.ImproveIt);
  };

  private readonly failed = (): void => {
    this.script?.removeEventListener('load', this.loaded);
    this.ready(false);
  };

  private isRussian(): boolean {
    return [this.doc.documentElement.lang, this.win.navigator.language].some(
      (language) => /^ru(?:-|$)/i.test(language),
    );
  }
}
