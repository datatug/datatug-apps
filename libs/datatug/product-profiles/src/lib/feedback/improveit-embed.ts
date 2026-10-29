import type { ProductProfile } from '../product-profile';

export type FeedbackConfig = NonNullable<ProductProfile['feedback']>;
type WidgetApi = {
  open(): void;
  close(): void;
  readonly sourceScript?: HTMLScriptElement;
  readonly appID?: string;
  readonly spaceID?: string;
};
type WidgetWindow = Window & { ImproveIt?: WidgetApi };
type LoadState = 'idle' | 'loading' | 'ready' | 'failed' | 'unavailable';
interface Owner {
  enabled: boolean;
  notify(ready: boolean, failed: boolean): void;
}

// The deployed script has a permanent global guard and an anonymous window listener.
// Retain its runtime for the document lifetime rather than trying to unload/re-execute it.
const runtimes = new WeakMap<Document, DocumentWidget>();

/** Equivalent copied configurations share one runtime; changing product or origin policy needs a new document. */
export function feedbackConfigKey(config: FeedbackConfig): string {
  return JSON.stringify([
    config.app,
    config.space,
    [...new Set(config.origins)].sort(),
  ]);
}

class DocumentWidget {
  readonly configKey: string;
  readonly owners = new Set<Owner>();
  private state: LoadState = 'idle';
  private host: HTMLElement | undefined;
  private api: WidgetApi | undefined;

  constructor(
    private readonly doc: Document,
    private readonly win: WidgetWindow,
    private readonly config: FeedbackConfig,
  ) {
    this.configKey = feedbackConfigKey(config);
  }

  update(): void {
    const active = [...this.owners].some((owner) => owner.enabled);
    if (active && this.state === 'idle') this.start();
    if (this.state === 'ready' && this.win.ImproveIt !== this.api)
      this.state = 'unavailable';
    if (active && this.state === 'ready' && this.host) {
      if (!this.host.isConnected) this.doc.body.append(this.host);
    } else {
      this.api?.close();
      // Detach the iframe on protected routes, while retaining ownership for re-entry.
      this.host?.remove();
    }
    for (const owner of this.owners) {
      owner.notify(
        owner.enabled && this.state === 'ready',
        owner.enabled && this.state === 'failed',
      );
    }
  }

  retry(): void {
    if (this.state !== 'failed') return;
    this.state = 'idle';
    this.update();
  }

  open(): void {
    if (
      this.state === 'ready' &&
      this.host?.isConnected &&
      this.win.ImproveIt === this.api
    )
      this.api?.open();
  }

  private start(): void {
    // Existing globals/hosts have no ownership proof. Never replace or close them.
    if (
      this.win.ImproveIt !== undefined ||
      this.doc.querySelector('[data-improveit-host]')
    ) {
      this.state = 'unavailable';
      return;
    }
    this.state = 'loading';
    const script = this.doc.createElement('script');
    script.src = 'https://improveit.now/widget.js';
    script.async = true;
    script.referrerPolicy = 'no-referrer';
    script.dataset['space'] = this.config.space;
    script.dataset['app'] = this.config.app;
    script.dataset['screen'] = 'app';
    script.dataset['launcher'] = 'hidden';
    script.dataset['lang'] = [
      this.doc.documentElement.lang,
      this.win.navigator.language,
    ].some((language) => /^ru(?:-|$)/i.test(language))
      ? 'ru'
      : 'en';
    const loaded = () => {
      script.removeEventListener('error', failed);
      const candidate = this.win.ImproveIt;
      // The SDK captures these at startup. Its exact script reference proves this
      // completion created the runtime; DOM appearance alone cannot prove ownership.
      if (
        !candidate ||
        candidate.sourceScript !== script ||
        candidate.appID !== this.config.app ||
        candidate.spaceID !== this.config.space
      ) {
        this.state = 'unavailable';
        this.update();
        return;
      }
      const host = this.doc.querySelector<HTMLElement>('[data-improveit-host]');
      if (host) {
        this.host = host;
        this.api = candidate;
        this.state = 'ready';
      } else this.state = 'unavailable';
      this.update();
    };
    const failed = () => {
      script.removeEventListener('load', loaded);
      script.remove();
      this.state = 'failed';
      this.update();
    };
    script.addEventListener('load', loaded, { once: true });
    script.addEventListener('error', failed, { once: true });
    this.doc.head.append(script);
  }
}

/** A view owns a subscription, while the guarded deployed runtime belongs to its document. */
export class ImproveItEmbed {
  private runtime: DocumentWidget | undefined;
  private destroyed = false;
  private readonly owner: Owner;
  private readonly config: FeedbackConfig;
  private readonly configKey: string;

  constructor(
    private readonly doc: Document,
    private readonly win: WidgetWindow,
    config: FeedbackConfig,
    ready: (ready: boolean) => void,
    failed: (failed: boolean) => void = () => undefined,
  ) {
    this.config = Object.freeze({
      app: config.app,
      space: config.space,
      origins: Object.freeze([...config.origins]),
    });
    this.configKey = feedbackConfigKey(this.config);
    this.owner = {
      enabled: false,
      notify: (isReady, isFailed) => {
        ready(isReady);
        failed(isFailed);
      },
    };
  }

  setEnabled(enabled: boolean): void {
    if (this.destroyed) return;
    this.owner.enabled =
      enabled && this.config.origins.includes(this.win.location.origin);
    if (this.owner.enabled && !this.runtime) {
      let runtime = runtimes.get(this.doc);
      if (!runtime) {
        runtime = new DocumentWidget(this.doc, this.win, this.config);
        runtimes.set(this.doc, runtime);
      }
      // One product/origin policy per document. Unsupported structural changes fail closed.
      if (runtime.configKey === this.configKey) {
        this.runtime = runtime;
        runtime.owners.add(this.owner);
      }
    }
    if (this.runtime) this.runtime.update();
    else this.owner.notify(false, false);
  }

  open(): void {
    if (this.owner.enabled && !this.destroyed) this.runtime?.open();
  }

  retry(): void {
    // One explicit attempt per click; route changes and failed downloads never loop.
    if (this.owner.enabled && !this.destroyed) this.runtime?.retry();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.owner.enabled = false;
    this.owner.notify(false, false);
    this.runtime?.owners.delete(this.owner);
    this.runtime?.update();
  }
}
