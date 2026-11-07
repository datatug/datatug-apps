import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  effect,
  computed,
  inject,
  input,
  untracked,
  Input,
  signal,
  output,
} from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { FEEDBACK_HOST_AUTH } from './feedback-host-auth';
import { ImproveItFeedbackTrigger } from './improveit-feedback-trigger.service';
import {
  ImproveItEmbed,
  feedbackConfigKey,
  type FeedbackConfig,
} from './improveit-embed';

@Component({
  selector: 'datatug-improveit-feedback',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.launcher-hidden]': '!launcher()' },
  template: `
    @if (launcher() && available() && !failed()) {
      <button
        type="button"
        aria-haspopup="dialog"
        [attr.aria-disabled]="loading() || null"
        [attr.aria-busy]="loading()"
        (click)="open($event)"
      >
        <svg viewBox="0 0 64 64" aria-hidden="true" focusable="false">
          <rect width="64" height="64" rx="18" fill="currentColor" />
          <path
            d="M18 46 46 18M20 18h26v26"
            fill="none"
            stroke="var(--feedback-mark-arrow, #202c2a)"
            stroke-width="6"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
        {{ label() }}
      </button>
    } @else if (launcher() && failed()) {
      <button type="button" (click)="retry($event)">
        <svg viewBox="0 0 64 64" aria-hidden="true" focusable="false">
          <rect width="64" height="64" rx="18" fill="currentColor" />
          <path
            d="M18 46 46 18M20 18h26v26"
            fill="none"
            stroke="var(--feedback-mark-arrow, #202c2a)"
            stroke-width="6"
            stroke-linecap="round"
            stroke-linejoin="round"
          />
        </svg>
        {{ label() }}
      </button>
    }
  `,
  styles: `
    :host(.launcher-hidden) {
      display: none;
    }
    :host {
      position: absolute;
      right: max(16px, env(safe-area-inset-right, 0px));
      bottom: var(
        --product-feedback-bottom,
        calc(
          var(--datatug-walkthrough-dock-height, 0px) + 16px +
            env(safe-area-inset-bottom, 0px)
        )
      );
      z-index: 100;
    }
    :host {
      --feedback-background: #eff7dc;
      --feedback-foreground: #202c2a;
      --feedback-border: #788d63;
      --feedback-mark: #d4ef83;
      --feedback-mark-arrow: #202c2a;
    }
    :host-context(.ion-palette-dark) {
      --feedback-background: #344538;
      --feedback-foreground: #e2edcf;
      --feedback-border: #82976c;
      --feedback-mark: #b4cb83;
    }
    button {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      min-height: 48px;
      padding: 8px 16px 8px 10px;
      border: 1px solid var(--feedback-border);
      border-radius: 28px;
      background: var(--feedback-background);
      color: var(--feedback-foreground);
      font: 600 13px/1.4 var(--ion-font-family, system-ui, sans-serif);
      box-shadow: 0 4px 16px #17291820;
      cursor: pointer;
    }
    svg {
      width: 28px;
      height: 28px;
      flex: none;
      color: var(--feedback-mark);
    }
    button:hover {
      filter: brightness(0.96);
    }
    button:focus-visible {
      outline: 3px solid var(--feedback-foreground);
      outline-offset: 3px;
    }
    @media (max-width: 991.98px) {
      :host {
        bottom: var(
          --product-feedback-bottom,
          calc(
            var(--datatug-walkthrough-dock-height, 0px) + 72px +
              env(safe-area-inset-bottom, 0px)
          )
        );
      }
    }
  `,
})
export class ImproveItFeedbackComponent {
  /** Normal app pages use embedded entries; standalone hosts keep their launcher. */
  readonly launcher = input(true);
  /** Layout only: hosts can keep scrollable content clear of this launcher. */
  readonly launcherHeightChange = output<number>();
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  /**
   * One product and origin policy per document. Structural changes disable feedback;
   * a different policy needs a fresh document. Equivalent copies reuse the runtime.
   */
  private readonly configState = signal<FeedbackConfig | undefined>(undefined);
  readonly config = this.configState.asReadonly();
  private readonly disabledState = signal(false);
  readonly disabled = this.disabledState.asReadonly();
  private readonly eligibilityState = signal<() => boolean>(() => true);
  readonly eligibility = this.eligibilityState.asReadonly();

  // Setters synchronously cancel before scheduled rendering/effects can observe
  // an input transition. Signal state still drives the zoneless template.
  @Input('config') set configInput(value: FeedbackConfig | undefined) {
    this.configState.set(value);
    if ((value && feedbackConfigKey(value)) !== this.embedConfigKey)
      this.cancel();
  }
  @Input('disabled') set disabledInput(value: boolean) {
    this.disabledState.set(value);
    if (value) this.cancel();
  }
  @Input('eligibility') set eligibilityInput(value: () => boolean) {
    if (value !== this.eligibility()) this.cancel();
    this.eligibilityState.set(value);
  }
  private readonly themeState = signal<'light' | 'dark'>('light');
  @Input('theme') set themeInput(value: 'light' | 'dark') {
    if (value === 'light' || value === 'dark') this.themeState.set(value);
  }
  readonly available = signal(false);
  readonly loading = signal(false);
  readonly failed = signal(false);
  private readonly doc = inject(DOCUMENT);
  private readonly hostAuth = inject(FEEDBACK_HOST_AUTH, { optional: true });
  protected readonly russian = [
    this.doc.documentElement.lang,
    this.doc.defaultView?.navigator.language ?? '',
  ].some((language) => /^ru(?:-|$)/i.test(language));
  readonly label = computed(() =>
    this.failed()
      ? this.russian
        ? 'Повторить загрузку обратной связи'
        : 'Retry feedback'
      : this.loading()
        ? this.russian
          ? 'Загрузка обратной связи…'
          : 'Loading feedback…'
        : this.russian
          ? 'Предложить улучшение'
          : 'Suggest an improvement',
  );
  private readonly rendered = signal(false);
  private embed: ImproveItEmbed | undefined;
  private embedConfigKey: string | undefined;

  constructor() {
    const destroyRef = inject(DestroyRef);
    const trigger = inject(ImproveItFeedbackTrigger);
    effect((onCleanup) => {
      if (!this.launcher()) onCleanup(untracked(() => trigger.connect(this)));
    });
    afterNextRender(() => {
      this.rendered.set(true);
      if (typeof ResizeObserver !== 'function') return;
      let previous = -1;
      const observer = new ResizeObserver(() => {
        if (destroyRef.destroyed) return;
        const height = Math.ceil(
          this.host.nativeElement.getBoundingClientRect().height,
        );
        if (height === previous) return;
        previous = height;
        this.launcherHeightChange.emit(height);
      });
      observer.observe(this.host.nativeElement);
      destroyRef.onDestroy(() => observer.disconnect());
    });
    effect(() => {
      const config = this.config();
      if (!this.rendered()) return;
      const key = config && feedbackConfigKey(config);
      if (key !== this.embedConfigKey) {
        this.embed?.destroy();
        this.embed = undefined;
        this.embedConfigKey = key;
      }
      if (!this.embed && config && this.doc.defaultView) {
        this.embed = new ImproveItEmbed(
          this.doc,
          this.doc.defaultView,
          config,
          () => undefined,
          (failed) => this.failed.set(failed),
          (available, loading) => {
            this.available.set(available);
            this.loading.set(loading);
          },
          () => this.isEligible(key),
          this.hostAuth ?? undefined,
        );
      }
      this.embed?.setTheme(this.themeState());
      this.embed?.setEnabled(this.isEligible(key));
    });
    destroyRef.onDestroy(() => this.embed?.destroy());
  }

  private isEligible(key: string | undefined): boolean {
    try {
      const current = this.config();
      return (
        !!current &&
        !this.disabled() &&
        feedbackConfigKey(current) === key &&
        this.eligibility()()
      );
    } catch {
      return false;
    }
  }

  /** Called directly by hosts before transient authentication can render. */
  cancel(): void {
    this.embed?.cancel();
  }

  private focusTarget(event: Event): HTMLElement | undefined {
    const host = event.currentTarget as HTMLElement | null;
    // Ionic's host is not focusable. The connected native button supplies the
    // browser dialog's previous-focus target even for touch activation.
    const native =
      host?.tagName === 'ION-BUTTON'
        ? host.shadowRoot?.querySelector<HTMLButtonElement>('button')
        : undefined;
    return native?.isConnected && native.ownerDocument === this.doc
      ? native
      : (host ?? undefined);
  }

  open(event: Event): void {
    if (this.config()?.transport === 'local-frame' && !event.isTrusted) return;
    if (!this.loading()) this.embed?.open(this.focusTarget(event));
  }

  retry(event: Event): void {
    if (this.config()?.transport === 'local-frame' && !event.isTrusted) return;
    this.embed?.retry(this.focusTarget(event));
  }
}
