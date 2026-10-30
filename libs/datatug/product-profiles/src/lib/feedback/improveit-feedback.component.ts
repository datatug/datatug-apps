import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  inject,
  input,
  signal,
} from '@angular/core';
import { DOCUMENT } from '@angular/common';
import {
  ImproveItEmbed,
  feedbackConfigKey,
  type FeedbackConfig,
} from './improveit-embed';

@Component({
  selector: 'datatug-improveit-feedback',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (ready()) {
      <button type="button" aria-haspopup="dialog" (click)="open()">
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
        {{ russian ? 'Предложить улучшение' : 'Suggest an improvement' }}
      </button>
    } @else if (failed()) {
      <button type="button" (click)="retry()">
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
        {{ russian ? 'Повторить загрузку обратной связи' : 'Retry feedback' }}
      </button>
    }
  `,
  styles: `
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
  /**
   * One product and origin policy per document. Structural changes disable feedback;
   * a different policy needs a fresh document. Equivalent copies reuse the runtime.
   */
  readonly config = input<FeedbackConfig>();
  readonly disabled = input(false);
  protected readonly ready = signal(false);
  protected readonly failed = signal(false);
  private readonly doc = inject(DOCUMENT);
  protected readonly russian = [
    this.doc.documentElement.lang,
    this.doc.defaultView?.navigator.language ?? '',
  ].some((language) => /^ru(?:-|$)/i.test(language));
  private readonly rendered = signal(false);
  private embed: ImproveItEmbed | undefined;
  private embedConfigKey: string | undefined;

  constructor() {
    afterNextRender(() => this.rendered.set(true));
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
          (ready) => this.ready.set(ready),
          (failed) => this.failed.set(failed),
        );
      }
      this.embed?.setEnabled(!!config && !this.disabled());
    });
    inject(DestroyRef).onDestroy(() => this.embed?.destroy());
  }

  protected open(): void {
    this.embed?.open();
  }

  protected retry(): void {
    this.embed?.retry();
  }
}
