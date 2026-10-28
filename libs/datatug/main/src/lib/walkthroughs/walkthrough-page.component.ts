import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  IonBackButton,
  IonBadge,
  IonButton,
  IonButtons,
  IonCard,
  IonCardContent,
  IonContent,
  IonHeader,
  IonIcon,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonList,
  IonSegment,
  IonSegmentButton,
  IonTitle,
  IonToolbar,
  type ViewDidEnter,
  type ViewDidLeave,
  type ViewWillEnter,
} from '@ionic/angular';
import { PageContentComponent } from '../components/page-content/page-content.component';
import { NoticeCardComponent } from '../components/notice-card/notice-card.component';
import {
  WalkthroughRouteCoordinator,
  type WalkthroughChapterRow,
  type WalkthroughPageFailure,
  type WalkthroughStepRow,
} from './walkthrough-route-coordinator';
import {
  walkthroughCaseRefusalMessage,
  type WalkthroughCaseSelectionRefusal,
} from './walkthrough-training-case';
import { WalkthroughTrainingCasePanelComponent } from './walkthrough-training-case-panel.component';

/**
 * The ordinary `/1` walkthrough route page: the walkthrough index
 * (`…/walkthrough/<id>`) and one chapter (`…/walkthrough/<id>/<chapterId>`).
 *
 * It renders only declaration content, the access prompt, the readiness notice
 * and this tab's retained step status. It never opens a target, runs SQL or a
 * Check, applies a capture or mutates progress. It is a binding client of the
 * one root session owner: a target route of the same project takes over the
 * admitted chapter lifetime without this page's Ionic leave destroying it.
 */
@Component({
  selector: 'sneat-datatug-walkthrough-page',
  templateUrl: './walkthrough-page.component.html',
  styleUrls: ['./walkthrough-page.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    NoticeCardComponent,
    PageContentComponent,
    WalkthroughTrainingCasePanelComponent,
    IonHeader,
    IonToolbar,
    IonButtons,
    IonBackButton,
    IonTitle,
    IonContent,
    IonSegment,
    IonSegmentButton,
    IonIcon,
    IonBadge,
    IonButton,
    IonCard,
    IonCardContent,
    IonItem,
    IonItemDivider,
    IonLabel,
    IonList,
  ],
})
export class WalkthroughPageComponent
  implements ViewWillEnter, ViewDidEnter, ViewDidLeave
{
  public readonly state = inject(WalkthroughRouteCoordinator);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);
  private readonly chapterHeading =
    viewChild<ElementRef<HTMLElement>>('chapterHeading');
  /**
   * True only between Ionic's real view entry and leave. The Case panel uses
   * it to focus after the page it belongs to is actually visible, not while a
   * cached page or a transition would ignore the request.
   */
  protected readonly entered = signal(false);
  /** Ionic keeps this page alive while it is hidden; only a visible page drives. */
  #visible = true;
  /** True while the Case panel (or its refusal) owns the visible workspace. */
  #caseWasVisible = false;

  protected readonly title = computed(
    () =>
      this.state.chapter()?.title ??
      this.state.declaration()?.title ??
      'Walkthrough',
  );

  public constructor() {
    this.state.bindRoute(this.route);
    const destroyRef = inject(DestroyRef);
    this.route.paramMap.pipe(takeUntilDestroyed(destroyRef)).subscribe(() => {
      if (!this.#visible) return;
      this.state.bindRoute(this.route);
      void this.state.enterRoute(this.route);
    });
    this.route.queryParamMap
      .pipe(takeUntilDestroyed(destroyRef))
      .subscribe((query) => {
        if (!this.#visible) return;
        this.state.applyRouteQuery(query);
      });

    // Opening or switching a Case is handled by the panel itself. Closing it
    // returns focus to the guide heading that the visitor is looking at again.
    effect(() => {
      const visible =
        this.state.caseView() !== undefined ||
        this.state.caseRefusal() !== undefined;
      if (visible) {
        this.#caseWasVisible = true;
        return;
      }
      if (!this.#caseWasVisible) return;
      this.#caseWasVisible = false;
      afterNextRender(
        () =>
          this.chapterHeading()?.nativeElement.focus({ preventScroll: true }),
        { injector: this.injector },
      );
    });
  }

  protected changeMode(value: string | number | undefined): void {
    if (value === 'guided' || value === 'explore') {
      this.state.setMode(value);
    }
  }

  /** Ionic can cache and re-enter this page. */
  public ionViewWillEnter(): void {
    const wasHidden = !this.#visible;
    this.#visible = true;
    if (!wasHidden) return;
    // Bind the route this entry actually shows; the root session owner decides
    // whether that is a new admission or the already-admitted same address.
    this.state.bindRoute(this.route);
    void this.state.enterRoute(this.route);
  }

  /** Ionic reports real entry after the transition; focus may run from here. */
  public ionViewDidEnter(): void {
    this.entered.set(true);
  }

  /**
   * A cached page is only hidden, never destroyed: the root session owner keeps
   * the admitted chapter when a same-project target route takes over. A hidden
   * page's stale route subscriptions are ignored, so they cannot ghost-reload
   * or control the active session after leave.
   */
  public ionViewDidLeave(): void {
    this.#visible = false;
    this.entered.set(false);
  }

  protected chapterStatusLabel(row: WalkthroughChapterRow): string {
    switch (row.status) {
      case 'complete':
        return 'Complete';
      case 'in-progress':
        if (row.completedStepCount === 0) {
          return `No steps completed · ${row.skippedStepCount} skipped`;
        }
        return row.skippedStepCount === 0
          ? `In progress · ${row.completedStepCount} of ${row.stepCount} completed`
          : `${row.completedStepCount} of ${row.stepCount} completed · ${row.skippedStepCount} skipped`;
      default:
        return 'Not started';
    }
  }

  protected requirementLabel(row: WalkthroughChapterRow): string {
    switch (row.requirement) {
      case 'signed-in':
        return 'Sign-in required';
      case 'training-copy':
        return 'Training copy required';
      case 'unknown':
        return 'This chapter needs a newer version';
      default:
        return 'Open to everyone';
    }
  }

  protected stepStatusLabel(row: WalkthroughStepRow): string {
    switch (row.status) {
      case 'complete':
        return 'Completed';
      case 'skipped':
        return 'Skipped';
      default:
        return row.next ? 'Next step' : 'Not yet completed';
    }
  }

  protected stepIcon(row: WalkthroughStepRow): string {
    if (row.needsNewer) return 'alert-circle-outline';
    if (row.blocked) return 'lock-closed-outline';
    switch (row.status) {
      case 'complete':
        return 'checkmark-circle';
      case 'skipped':
        return 'arrow-forward-circle-outline';
      default:
        return row.next ? 'ellipse' : 'ellipse-outline';
    }
  }

  protected stepColor(row: WalkthroughStepRow): string {
    if (row.needsNewer) return 'warning';
    if (row.blocked) return 'warning';
    switch (row.status) {
      case 'complete':
        return 'success';
      case 'skipped':
        return 'medium';
      default:
        return row.next ? 'primary' : 'medium';
    }
  }

  protected chapterHref(chapterId: string): string {
    return this.state.chapterHref(chapterId);
  }

  /** The real Show Case link of a declared step in this chapter, or ''. */
  protected caseHref(row: WalkthroughStepRow): string {
    return this.state.caseHrefForStep(row.step);
  }

  /**
   * The link keeps its canonical full href; a plain left click stays in-app.
   * A modified click is left to the browser.
   */
  protected openInApp(event: MouseEvent, href: string): void {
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
    void this.router.navigateByUrl(href);
  }

  protected caseRefusalMessage(
    refusal: WalkthroughCaseSelectionRefusal,
  ): string {
    return walkthroughCaseRefusalMessage(refusal);
  }

  protected stepCount(): number {
    const declaration = this.state.declaration();
    return (
      declaration?.chapters.reduce(
        (count, chapter) => count + chapter.steps.length,
        0,
      ) ?? 0
    );
  }

  protected failureMessage(failure: WalkthroughPageFailure): string {
    switch (failure.kind) {
      case 'declaration':
        return failure.newerClient
          ? 'This walkthrough uses a newer declaration format than this version of DataTug understands.'
          : 'This walkthrough declaration was refused.';
      default:
        return failure.message;
    }
  }
}
