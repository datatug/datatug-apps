import type { FeedbackConfig } from './improveit-embed';

export type FeedbackTheme = 'light' | 'dark';
const ORIGIN = 'https://improveit.now';
const READY_TIMEOUT = 15_000;
type Attempt = {
  frame: HTMLIFrameElement;
  source: Window | null;
  loads: number;
  initSent: boolean;
  timer?: number;
  message: (event: MessageEvent) => void;
  load: () => void;
  error: () => void;
};

/** First-party presentation/transport only. No workspace, storage, auth or API access. */
export class ImproveItFrameShell {
  readonly host: HTMLDivElement;
  private readonly dialog: HTMLDialogElement;
  private readonly closeButton: HTMLButtonElement;
  private attempt?: Attempt;
  private generation = 0;
  private revision = 0;
  private theme: FeedbackTheme = 'light';
  private openIntent = false;
  private disposed = false;
  private pageHidden = false;
  private returnFocus?: HTMLElement;
  private backdrop?: { id: number; released: boolean };
  private readonly russian: boolean;

  constructor(
    private readonly doc: Document,
    private readonly win: Window,
    private readonly config: FeedbackConfig,
    private readonly eligible: () => boolean,
    private readonly status: (state: 'loading' | 'ready' | 'failed') => void,
  ) {
    this.russian = [doc.documentElement.lang, win.navigator.language].some(
      (v) => /^ru(?:-|$)/i.test(v),
    );
    this.host = doc.createElement('div');
    this.host.dataset['improveitHost'] = 'local';
    const root = this.host.attachShadow({ mode: 'closed' });
    const style = doc.createElement('style');
    style.textContent = `:host{all:initial;--bar:#e2ebd2;--ink:#24332e;--border:#dce5cf;--body:#fbfcf7}:host([data-theme=dark]){--bar:#142019;--ink:#edf4e4;--border:#3e5041;--body:#2b3b31}dialog{padding:0;border:1px solid var(--border);border-radius:15px;position:fixed;inset:auto 20px 80px auto;margin:0;width:420px;height:min(680px,calc(100dvh - 110px));max-width:calc(100vw - 30px);max-height:calc(100dvh - 35px);overflow:hidden;background:var(--body);box-shadow:0 25px 90px #18351c40}dialog::backdrop{background:#15221b50}.bar{height:48px;box-sizing:border-box;background:var(--bar);color:var(--ink);border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;padding:0 7px 0 10px;font:600 13px system-ui}a{color:inherit;text-decoration:none;display:inline-flex;align-items:center;min-height:44px;padding:0 6px}button{background:none;color:inherit;border:0;font:24px system-ui;min-width:44px;min-height:44px;cursor:pointer}a:focus-visible,button:focus-visible{outline:3px solid var(--ink);outline-offset:-3px;border-radius:6px}iframe{display:block;width:100%;height:calc(100% - 48px);border:0}@media(max-width:480px){dialog{inset:12px;max-width:none;width:auto;height:calc(100dvh - 24px);max-height:none}}`;
    this.dialog = doc.createElement('dialog');
    this.dialog.setAttribute(
      'aria-label',
      this.russian ? 'Предложить улучшение' : 'Suggest an improvement',
    );
    const bar = doc.createElement('div');
    bar.className = 'bar';
    const brand = doc.createElement('a');
    brand.href = 'https://improveit.now/';
    brand.target = '_blank';
    brand.rel = 'noopener noreferrer';
    brand.referrerPolicy = 'no-referrer';
    brand.textContent = 'ImproveIt.now ↗';
    this.closeButton = doc.createElement('button');
    this.closeButton.type = 'button';
    this.closeButton.textContent = '×';
    this.closeButton.setAttribute(
      'aria-label',
      this.russian ? 'Закрыть' : 'Close',
    );
    bar.append(brand, this.closeButton);
    this.dialog.append(bar);
    root.append(style, this.dialog);
    this.win.addEventListener('pagehide', this.onPageHide);
    this.win.addEventListener('pageshow', this.onPageShow);
    this.closeButton.addEventListener('click', this.onClose);
    this.dialog.addEventListener('cancel', this.onCancel);
    this.dialog.addEventListener('close', this.onClose);
    this.dialog.addEventListener('pointerdown', this.onPointerDown);
    this.dialog.addEventListener('pointerup', this.onPointerUp);
    this.dialog.addEventListener('pointercancel', this.onPointerCancel);
    this.dialog.addEventListener('click', this.onBackdropClick);
  }

  private allowed(): boolean {
    try {
      return (
        !this.disposed &&
        !this.pageHidden &&
        this.host.isConnected &&
        this.eligible()
      );
    } catch {
      return false;
    }
  }

  setTheme(theme: FeedbackTheme): void {
    if (this.disposed || (theme !== 'light' && theme !== 'dark')) return;
    this.host.dataset['theme'] = theme;
    this.dialog.style.colorScheme = theme;
    if (this.theme === theme) return;
    this.theme = theme;
    if (this.revision === Number.MAX_SAFE_INTEGER) return this.fail();
    this.revision++;
    if (this.openIntent && this.attempt?.initSent) this.send('improveit:theme');
  }

  open(): void {
    if (!this.allowed() || this.openIntent) return;
    if (
      this.generation === Number.MAX_SAFE_INTEGER ||
      this.revision === Number.MAX_SAFE_INTEGER ||
      typeof this.dialog.showModal !== 'function'
    )
      return this.fail();
    this.returnFocus = this.doc.activeElement as HTMLElement | undefined;
    this.generation++;
    this.openIntent = true;
    this.dialog.showModal();
    this.closeButton.focus();
    if (!this.allowed()) return this.cancel();
    if (this.attempt?.initSent) {
      // The retained child sends ready only once. No reload, deadline or API ack.
      this.send('improveit:init');
      return;
    }
    this.createAttempt();
  }

  private createAttempt(): void {
    const frame = this.doc.createElement('iframe');
    frame.title = this.russian ? 'Обратная связь' : 'Product feedback';
    frame.referrerPolicy = 'no-referrer';
    frame.allow = '';
    const url = new URL('/widget', ORIGIN);
    url.searchParams.set('app', this.config.app);
    url.searchParams.set('space', this.config.space);
    url.searchParams.set('screen', this.config.screen ?? 'app');
    url.searchParams.set('lang', this.russian ? 'ru' : 'en');
    url.searchParams.set('theme', this.theme);
    // WebKit requires src before first append for its initial no-referrer GET.
    frame.src = url.toString();
    const attempt: Attempt = {
      frame,
      source: null,
      loads: 0,
      initSent: false,
      message: (event) => this.receive(attempt, event),
      load: () => {
        if (this.attempt !== attempt) return;
        // The first load may follow ready/init/ordinary close. Reopen never resets it.
        if (++attempt.loads > 1) this.fail();
      },
      error: () => {
        if (this.attempt === attempt) this.fail();
      },
    };
    this.attempt = attempt;
    this.win.addEventListener('message', attempt.message);
    frame.addEventListener('load', attempt.load);
    frame.addEventListener('error', attempt.error);
    attempt.timer = this.win.setTimeout(() => {
      if (this.attempt === attempt && !attempt.initSent) this.fail();
    }, READY_TIMEOUT);
    this.dialog.append(frame);
    // A synchronous append/error/host interruption must not revive a removed attempt.
    if (this.attempt !== attempt) return;
    if (!this.openIntent || !this.allowed()) return this.cancel();
    attempt.source = frame.contentWindow;
    this.status('loading');
  }

  private receive(attempt: Attempt, event: MessageEvent): void {
    if (
      this.attempt !== attempt ||
      !this.openIntent ||
      !this.allowed() ||
      event.origin !== ORIGIN ||
      !attempt.source ||
      event.source !== attempt.source ||
      event.source !== attempt.frame.contentWindow
    )
      return;
    const data: unknown = event.data;
    if (
      !data ||
      typeof data !== 'object' ||
      Array.isArray(data) ||
      Object.getPrototypeOf(data) !== Object.prototype
    )
      return;
    const value = data as Record<string, unknown>;
    const keys = Object.keys(value);
    if (!Object.hasOwn(value, 'type')) return;
    // Guest initialization is unchanged; the new ready correlation is bounded
    // but is not an authentication credential or an outbound payload field.
    const readyShape =
      keys.length === 1 ||
      (keys.length === 2 &&
        Object.hasOwn(value, 'challenge') &&
        typeof value['challenge'] === 'string' &&
        /^[-a-zA-Z0-9_]{16,100}$/.test(value['challenge']));
    if (value['type'] === 'improveit:ready' && readyShape) {
      if (attempt.initSent) return;
      this.win.clearTimeout(attempt.timer);
      attempt.timer = undefined;
      attempt.initSent = true;
      this.send('improveit:init');
      if (this.attempt === attempt) this.status('ready'); // Init dispatched, not API success.
    } else if (
      value['type'] === 'improveit:close' &&
      keys.length === 2 &&
      Object.hasOwn(value, 'generation') &&
      Number.isSafeInteger(value['generation']) &&
      value['generation'] === this.generation &&
      attempt.initSent
    )
      this.close();
  }

  private send(type: 'improveit:init' | 'improveit:theme'): void {
    const attempt = this.attempt;
    if (!attempt?.initSent || !this.openIntent || !this.allowed()) return;
    if (this.revision === Number.MAX_SAFE_INTEGER) return this.fail();
    attempt.source?.postMessage(
      {
        type,
        generation: this.generation,
        theme: this.theme,
        themeRevision: ++this.revision,
      },
      ORIGIN,
    );
  }

  close(): void {
    if (!this.openIntent) return;
    this.openIntent = false;
    this.backdrop = undefined;
    if (!this.attempt?.initSent) this.removeAttempt();
    if (this.dialog.open) this.dialog.close();
    if (
      this.allowed() &&
      this.returnFocus?.isConnected &&
      this.returnFocus.ownerDocument === this.doc
    )
      this.returnFocus.focus();
    this.status('ready');
  }

  /** Security interruption discards the frame; ordinary dismissal alone retains drafts. */
  cancel(): void {
    this.openIntent = false;
    this.backdrop = undefined;
    this.removeAttempt();
    if (this.dialog.open) this.dialog.close();
  }

  private removeAttempt(): void {
    const attempt = this.attempt;
    this.attempt = undefined;
    if (!attempt) return;
    this.win.clearTimeout(attempt.timer);
    this.win.removeEventListener('message', attempt.message);
    attempt.frame.removeEventListener('load', attempt.load);
    attempt.frame.removeEventListener('error', attempt.error);
    attempt.frame.remove();
  }

  private fail(): void {
    this.close();
    this.cancel();
    if (!this.disposed) this.status('failed');
  }

  dispose(): void {
    this.cancel();
    this.disposed = true;
    this.win.removeEventListener('pagehide', this.onPageHide);
    this.win.removeEventListener('pageshow', this.onPageShow);
    this.closeButton.removeEventListener('click', this.onClose);
    this.dialog.removeEventListener('cancel', this.onCancel);
    this.dialog.removeEventListener('close', this.onClose);
    this.dialog.removeEventListener('pointerdown', this.onPointerDown);
    this.dialog.removeEventListener('pointerup', this.onPointerUp);
    this.dialog.removeEventListener('pointercancel', this.onPointerCancel);
    this.dialog.removeEventListener('click', this.onBackdropClick);
    this.host.remove();
  }

  private readonly onPageHide = () => {
    this.pageHidden = true;
    this.cancel();
    this.status('ready');
  };
  private readonly onPageShow = () => {
    this.pageHidden = false;
  };
  private readonly onClose = () => this.close();
  private readonly onCancel = (event: Event) => {
    event.preventDefault();
    this.close();
  };
  private outside(event: PointerEvent | MouseEvent): boolean {
    const r = this.dialog.getBoundingClientRect();
    return (
      event.clientX < r.left ||
      event.clientX > r.right ||
      event.clientY < r.top ||
      event.clientY > r.bottom
    );
  }
  private readonly onPointerDown = (event: PointerEvent) => {
    this.backdrop =
      event.isTrusted &&
      event.isPrimary &&
      event.button === 0 &&
      event.target === this.dialog &&
      this.outside(event)
        ? { id: event.pointerId, released: false }
        : undefined;
  };
  private readonly onPointerUp = (event: PointerEvent) => {
    if (
      this.backdrop?.id === event.pointerId &&
      event.isTrusted &&
      event.isPrimary &&
      event.button === 0 &&
      event.target === this.dialog &&
      this.outside(event)
    )
      this.backdrop.released = true;
    else this.backdrop = undefined;
  };
  private readonly onPointerCancel = () => {
    this.backdrop = undefined;
  };
  private readonly onBackdropClick = (event: MouseEvent) => {
    const dismiss =
      this.backdrop?.released &&
      event.isTrusted &&
      event.target === this.dialog &&
      this.outside(event);
    this.backdrop = undefined;
    if (dismiss) {
      event.preventDefault();
      event.stopPropagation();
      this.close();
    }
  };
}
