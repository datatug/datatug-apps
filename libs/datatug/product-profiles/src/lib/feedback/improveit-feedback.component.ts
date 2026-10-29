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
        {{ russian ? 'Предложить улучшение' : 'Suggest an improvement' }}
      </button>
    } @else if (failed()) {
      <button type="button" (click)="retry()">
        {{ russian ? 'Повторить загрузку обратной связи' : 'Retry feedback' }}
      </button>
    }
  `,
  styles: `
    :host {
      position: absolute;
      inset-inline-end: max(16px, env(safe-area-inset-right, 0px));
      bottom: var(
        --product-feedback-bottom,
        calc(
          var(--datatug-walkthrough-dock-height, 0px) + 16px +
            env(safe-area-inset-bottom, 0px)
        )
      );
      z-index: 100;
    }
    button {
      min-height: 44px;
      padding: 8px 16px;
      border: 1px solid var(--ion-color-primary, #3880ff);
      border-radius: 24px;
      background: var(--ion-background-color, white);
      color: var(--ion-color-primary, #3880ff);
      font: 500 14px var(--ion-font-family, system-ui, sans-serif);
      cursor: pointer;
    }
    button:focus-visible {
      outline: 2px solid currentColor;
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
