import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { NoticeCardComponent } from '../components/notice-card/notice-card.component';

/**
 * The light "Public demo" notice shown above a public demo page: a notice card whose title and paragraphs come from
 * the page that shows it (so no page's wording lives here).
 */
@Component({
  selector: 'sneat-datatug-demo-notice',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NoticeCardComponent],
  template: `
    <sneat-datatug-notice-card
      [cardTitle]="noticeTitle()"
      [icon]="icon()"
      [testId]="testId()"
    >
      @for (text of paragraphs(); track $index) {
        <p>{{ text }}</p>
      }
    </sneat-datatug-notice-card>
  `,
  styles: `
    :host {
      display: block;
    }
    /* Same left and right edge as the list card (16px, 8px on a phone); the notice card keeps Ionic's 10px. */
    sneat-datatug-notice-card {
      margin-inline: 6px;
    }
    @media (max-width: 767px) {
      sneat-datatug-notice-card {
        margin-inline: -2px;
      }
    }
  `,
})
export class DemoNoticeComponent {
  readonly noticeTitle = input('Public demo');
  readonly paragraphs = input.required<readonly string[]>();
  readonly icon = input<string | undefined>(undefined);
  readonly testId = input<string | undefined>(undefined);
}
