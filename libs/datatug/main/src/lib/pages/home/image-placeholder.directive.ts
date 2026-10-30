import { DOCUMENT } from '@angular/common';
import {
  Directive,
  ElementRef,
  afterNextRender,
  inject,
  signal,
} from '@angular/core';

export type ImagePlaceholderState = 'loading' | 'loaded' | 'error';

const STYLE_ID = 'dt-img-placeholder-styles';

/**
 * The placeholder's whole stylesheet, injected once per document (so it is not repeated in every
 * component stylesheet). While an image loads it shows a soft base colour with a moving highlight
 * (~1.2s loop); on error the base colour stays, static; under `prefers-reduced-motion: reduce` the
 * placeholder is static too. `--dt-img-placeholder-base/-highlight` let a host restyle it.
 * `.dt-skeleton` is the same shimmer for a text-line stand-in inside a list row.
 */
export const IMAGE_PLACEHOLDER_CSS = `
img.dt-img-loading,
img.dt-img-error,
.dt-skeleton {
  border-radius: 6px;
  background-color: var(--dt-img-placeholder-base, var(--ion-color-light, #f4f5f8));
}
.dt-skeleton {
  display: block;
  width: var(--dt-skeleton-width, 45%);
  height: 1em;
}
img.dt-img-loading,
.dt-skeleton {
  background-image: linear-gradient(100deg, transparent 30%, var(--dt-img-placeholder-highlight, rgb(255 255 255 / 0.75)) 50%, transparent 70%);
  background-repeat: no-repeat;
  background-size: 220% 100%;
  animation: dt-img-shimmer 1.2s ease-in-out infinite;
}
.ion-palette-dark img.dt-img-loading,
.ion-palette-dark img.dt-img-error,
.ion-palette-dark .dt-skeleton {
  background-color: var(--dt-img-placeholder-base, var(--ion-background-color-step-100, #1a1a1a));
}
.ion-palette-dark img.dt-img-loading,
.ion-palette-dark .dt-skeleton {
  background-image: linear-gradient(100deg, transparent 30%, var(--dt-img-placeholder-highlight, rgb(255 255 255 / 0.12)) 50%, transparent 70%);
}
@media (prefers-reduced-motion: reduce) {
  img.dt-img-loading,
  .dt-skeleton {
    animation: none;
    background-image: none;
  }
}
@keyframes dt-img-shimmer {
  from { background-position: 120% 0; }
  to { background-position: -120% 0; }
}
`;

/** Injects the shared placeholder stylesheet once per document (also used by `.dt-skeleton` rows). */
export function ensureImagePlaceholderStyles(doc: Document): void {
  if (doc.getElementById(STYLE_ID)) {
    return;
  }
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = IMAGE_PLACEHOLDER_CSS;
  doc.head.appendChild(style);
}

/**
 * Loading placeholder for an `<img>` whose box is already reserved by `width`/`height` attributes
 * and/or CSS (so the page never shifts). While the image is loading it carries `dt-img-loading`
 * (a CSS-only shimmer, see IMAGE_PLACEHOLDER_CSS). On `load` the class is removed; on `error` it
 * becomes `dt-img-error` (static neutral background, no animation). An image that is already
 * complete when the directive initialises (cache hit) is never marked as loading.
 */
@Directive({
  selector: 'img[sneatImagePlaceholder]',
  host: {
    '[class.dt-img-loading]': "state() === 'loading'",
    '[class.dt-img-error]': "state() === 'error'",
    '(load)': 'state.set("loaded")',
    '(error)': 'state.set("error")',
  },
})
export class ImagePlaceholderDirective {
  private readonly img =
    inject<ElementRef<HTMLImageElement>>(ElementRef).nativeElement;

  protected readonly state = signal<ImagePlaceholderState>('loading');

  constructor() {
    ensureImagePlaceholderStyles(inject(DOCUMENT));
    this.syncFromElement();
    // [src] bindings land after construction, so look again once the first render is done.
    afterNextRender(() => this.syncFromElement());
  }

  private syncFromElement(): void {
    const img = this.img;
    if (
      this.state() !== 'loading' ||
      !img.complete ||
      !img.getAttribute('src')
    ) {
      return;
    }
    this.state.set(img.naturalWidth > 0 ? 'loaded' : 'error');
  }
}
