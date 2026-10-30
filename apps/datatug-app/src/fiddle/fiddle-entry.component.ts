import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import {
  ImproveItFeedbackComponent,
  PRODUCT_PROFILES,
} from '@datatug/product-profiles';
import { ThemeService } from '@datatug/query-ui/theme';
import { FiddleComponent } from './fiddle.component';

/** Local-only entry: the feedback adapter receives fixed product constants, never the workspace. */
@Component({
  selector: 'datatug-fiddle-entry',
  imports: [FiddleComponent, ImproveItFeedbackComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<datatug-fiddle-root /><datatug-improveit-feedback
      [config]="feedback"
      [theme]="theme.resolved()"
    />`,
  styles: `
    datatug-improveit-feedback {
      position: fixed;
      --product-feedback-bottom: calc(88px + env(safe-area-inset-bottom, 0px));
    }
  `,
})
export class FiddleEntryComponent {
  protected readonly theme = inject(ThemeService);
  protected readonly feedback = PRODUCT_PROFILES.datatug.feedback && {
    ...PRODUCT_PROFILES.datatug.feedback,
    screen: 'datatug-fiddle',
    transport: 'local-frame' as const,
  };
}
