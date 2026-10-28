import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  effect,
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

  private readonly injector = inject(Injector);
  private readonly router = inject(Router);
  private readonly heading = viewChild<ElementRef<HTMLElement>>('caseHeading');
  private focusedCaseId = '';

  public constructor() {
    // Opening the view (or switching to another admitted Case) is the explicit
    // focus request. A re-render of the same Case never steals focus.
    effect(() => {
      const caseId = this.view().id;
      if (caseId === this.focusedCaseId) return;
      this.focusedCaseId = caseId;
      afterNextRender(
        () => this.heading()?.nativeElement.focus({ preventScroll: true }),
        { injector: this.injector },
      );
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
