import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterRenderEffect,
  inject,
  input,
  viewChild,
} from '@angular/core';
import { Router } from '@angular/router';
import {
  IonCard,
  IonCardContent,
  IonItemDivider,
  IonLabel,
} from '@ionic/angular';
import type { WalkthroughCaseView } from './walkthrough-training-case';

/**
 * Read-only presentation of one supplied fictional training Case.
 *
 * It renders the admitted typed projection with interpolation only (no HTML,
 * URL or script path), so malicious text stays text. It never navigates except
 * through the parent-supplied canonical guide link, never executes a query/Check
 * and never changes a step. The parent owns selection and admission.
 */
@Component({
  selector: 'sneat-datatug-walkthrough-training-case',
  templateUrl: './walkthrough-training-case-panel.component.html',
  styleUrls: ['./walkthrough-training-case-panel.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    IonCard,
    IonCardContent,
    IonItemDivider,
    IonLabel,
  ],
})
export class WalkthroughTrainingCasePanelComponent {
  readonly view = input.required<WalkthroughCaseView>();
  /** The canonical chapter address without the Case selection. */
  readonly guideHref = input.required<string>();
  /**
   * True only while the routed page that owns this Case is actually entered.
   * A cached page is hidden by Ionic; its pending focus must not run there.
   */
  readonly active = input<boolean>(true);

  private readonly router = inject(Router);
  private readonly heading = viewChild<ElementRef<HTMLElement>>('caseHeading');
  private focusedCaseId = '';

  public constructor() {
    // Opening the view (or switching to another admitted Case) is the explicit
    // focus request; a re-render of the same Case never steals focus. This runs
    // after the real render, waits for the owning page to be entered, and then
    // lets the browser complete that render's layout before focusing: an Ionic
    // card that has not been laid out yet ignores focus. The frame is fenced by
    // the effect cleanup, so a leave, destroy or Case change cannot focus late.
    afterRenderEffect((onCleanup) => {
      const caseId = this.view().id;
      if (!this.active()) {
        // Leaving fences a pending request; the next entry is an explicit open.
        this.focusedCaseId = '';
        return;
      }
      if (caseId === this.focusedCaseId) return;
      const heading = this.heading()?.nativeElement;
      if (heading === undefined) return;
      const frame = requestAnimationFrame(() => {
        if (
          !this.active() ||
          this.view().id !== caseId ||
          !heading.isConnected
        ) {
          return;
        }
        this.focusedCaseId = caseId;
        heading.focus({ preventScroll: true });
        // Focus never scrolls here, so reveal the panel inside the page's own
        // scroll region after it has actually taken focus.
        heading.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
      });
      onCleanup(() => cancelAnimationFrame(frame));
    });
  }

  /**
   * The link keeps the canonical full href (open-in-new-tab and copy work), but
   * a plain left click stays an in-app navigation. Never intercept a modified
   * click.
   */
  protected openGuide(event: MouseEvent): void {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    void this.router.navigateByUrl(this.guideHref());
  }
}
