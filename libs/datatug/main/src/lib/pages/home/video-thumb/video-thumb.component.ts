import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { ImagePlaceholderDirective } from '../image-placeholder.directive';
import { IntroVideo } from '../intro-video';

const YOUTUBE_ID = /^[\w-]{6,20}$/;

/**
 * A YouTube film as a click-to-load poster. Nothing is requested from YouTube until the poster is
 * clicked: the poster is a local image, the link works as a plain `youtu.be` link without script,
 * and a click opens a modal player from the privacy-enhanced `youtube-nocookie.com`. Closing the
 * dialog removes the iframe, which stops playback. The component fills its positioned parent, so
 * the parent decides the box (and the page never shifts when the poster arrives).
 */
@Component({
  selector: 'sneat-datatug-video-thumb',
  templateUrl: './video-thumb.component.html',
  styleUrl: './video-thumb.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ImagePlaceholderDirective],
})
export class VideoThumbComponent {
  private readonly sanitizer = inject(DomSanitizer);

  readonly video = input.required<IntroVideo>();
  /** Local poster image path and its pixel size (set as width/height so the box is known up front). */
  readonly poster = input.required<string>();
  readonly posterWidth = input.required<number>();
  readonly posterHeight = input.required<number>();

  protected readonly playing = signal(false);
  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    afterNextRender(() => {
      const dialog = this.dialog()?.nativeElement;
      // a click on the backdrop (outside the player) closes it too
      dialog?.addEventListener('click', (event) => {
        if (event.target === dialog) {
          this.close();
        }
      });
    });
  }

  protected readonly watchUrl = computed(
    () => `https://youtu.be/${this.video().id}`,
  );

  protected readonly embedUrl = computed<SafeResourceUrl | null>(() => {
    const { id } = this.video();
    return YOUTUBE_ID.test(id)
      ? this.sanitizer.bypassSecurityTrustResourceUrl(
          `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`,
        )
      : null;
  });

  protected open(event: Event): void {
    const dialog = this.dialog()?.nativeElement;
    if (!dialog || typeof dialog.showModal !== 'function') {
      return; // no dialog support: the link opens YouTube itself
    }
    event.preventDefault();
    this.playing.set(true);
    dialog.showModal();
  }

  protected close(): void {
    this.dialog()?.nativeElement.close();
    this.playing.set(false);
  }
}
