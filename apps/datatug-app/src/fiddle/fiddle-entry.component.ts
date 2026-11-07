import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import {
  ImproveItFeedbackComponent,
  PRODUCT_PROFILES,
} from '@datatug/product-profiles';
import { FiddleComponent } from './fiddle.component';

/** Local-only entry: the feedback adapter receives fixed product constants, never the workspace. */
@Component({
  selector: 'datatug-fiddle-entry',
  imports: [FiddleComponent, ImproveItFeedbackComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '[style.--workspace-feedback-clearance]':
      "feedback ? feedbackClearance() : '0px'",
  },
  template: `<datatug-fiddle-root /><datatug-improveit-feedback
      [config]="feedback"
      [theme]="feedbackTheme()"
      (launcherHeightChange)="feedbackHeight.set($event)"
    />`,
  styles: `
    datatug-improveit-feedback {
      position: fixed;
      --product-feedback-bottom: calc(88px + env(safe-area-inset-bottom, 0px));
    }
  `,
})
export class FiddleEntryComponent {
  protected readonly feedbackHeight = signal(56);
  // Match the 88px launcher offset while leaving the Run footer in place.
  protected readonly feedbackClearance = computed(
    () =>
      `calc(${Math.max(56, this.feedbackHeight()) + 40}px + env(safe-area-inset-bottom, 0px))`,
  );
  private readonly root = inject(DOCUMENT).documentElement;
  protected readonly feedbackTheme = signal(this.readTheme());
  protected readonly feedback = PRODUCT_PROFILES.datatug.feedback && {
    ...PRODUCT_PROFILES.datatug.feedback,
    screen: 'datatug-fiddle',
    transport: 'local-frame' as const,
  };

  constructor() {
    // The before-paint script owns preference/OS resolution, including on this
    // minimal entry. Follow its rendered result without loading the app shell.
    const observer = new MutationObserver(() =>
      this.feedbackTheme.set(this.readTheme()),
    );
    observer.observe(this.root, {
      attributes: true,
      attributeFilter: ['class'],
    });
    inject(DestroyRef).onDestroy(() => observer.disconnect());
  }

  private readTheme(): 'light' | 'dark' {
    return this.root.classList.contains('ion-palette-dark') ? 'dark' : 'light';
  }
}
