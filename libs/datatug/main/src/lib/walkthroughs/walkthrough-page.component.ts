import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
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
  type ViewDidLeave,
  type ViewWillEnter,
} from '@ionic/angular';
import { SneatAuthStateService, type ISneatAuthState } from '@sneat/auth-core';
import { map, of } from 'rxjs';
import { PageContentComponent } from '../components/page-content/page-content.component';
import { NoticeCardComponent } from '../components/notice-card/notice-card.component';
import {
  WALKTHROUGH_ANONYMOUS_IDENTITY,
  WalkthroughRouteCoordinator,
  type WalkthroughChapterRow,
  type WalkthroughPageFailure,
  type WalkthroughStepRow,
} from './walkthrough-route-coordinator';

/**
 * The page's private-context identity: a real Firebase uid only for an
 * authenticated, non-anonymous principal. The raw token/email never enters it.
 */
function walkthroughIdentity(
  authState: ISneatAuthState | null | undefined,
): string {
  const user = authState?.user;
  return authState?.status === 'authenticated' &&
    !!user?.uid &&
    user.isAnonymous !== true
    ? `user:${user.uid}`
    : WALKTHROUGH_ANONYMOUS_IDENTITY;
}

/**
 * The ordinary `/1` walkthrough route page: the walkthrough index
 * (`…/walkthrough/<id>`) and one chapter (`…/walkthrough/<id>/<chapterId>`).
 *
 * It renders only declaration content, the access prompt, the readiness notice
 * and this tab's retained step status. It never opens a target, runs SQL or a
 * Check, applies a capture or mutates progress. The later activity driver
 * expands the chapter body through this page's coordinator.
 */
@Component({
  selector: 'sneat-datatug-walkthrough-page',
  templateUrl: './walkthrough-page.component.html',
  styleUrls: ['./walkthrough-page.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [WalkthroughRouteCoordinator],
  imports: [
    RouterLink,
    NoticeCardComponent,
    PageContentComponent,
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
export class WalkthroughPageComponent implements ViewWillEnter, ViewDidLeave {
  public readonly state = inject(WalkthroughRouteCoordinator);
  private readonly route = inject(ActivatedRoute);
  private readonly auth = inject(SneatAuthStateService, { optional: true });

  protected readonly title = computed(
    () =>
      this.state.chapter()?.title ??
      this.state.declaration()?.title ??
      'Walkthrough',
  );

  public constructor() {
    this.state.bindRoute(this.route);
    const destroyRef = inject(DestroyRef);
    // Identity first: the first declaration load must use the current
    // principal, and a later user A → user B switch is not just a boolean.
    const identity$ =
      this.auth?.authState.pipe(map(walkthroughIdentity)) ??
      of(WALKTHROUGH_ANONYMOUS_IDENTITY);
    identity$
      .pipe(takeUntilDestroyed(destroyRef))
      .subscribe((identity) => this.state.setIdentity(identity));
    this.route.paramMap
      .pipe(takeUntilDestroyed(destroyRef))
      .subscribe(() => void this.state.load());
    this.route.queryParamMap
      .pipe(takeUntilDestroyed(destroyRef))
      .subscribe((query) => this.state.applyRouteQuery(query));
  }

  protected changeMode(value: string | number | undefined): void {
    if (value === 'guided' || value === 'explore') {
      this.state.setMode(value);
    }
  }

  /** Ionic can cache and re-enter this page: re-read the declaration and gate. */
  public ionViewWillEnter(): void {
    // The route subscriptions already load the first entry; reenter() only
    // reloads after a real Ionic-cached leave.
    this.state.reenter();
  }

  /**
   * A cached page is only suspended, not destroyed: it clears its private
   * view and fences in-flight answers, then reloads on the next real entry.
   * Final owner-event disposal happens once, with the component itself.
   */
  public ionViewDidLeave(): void {
    this.state.suspend();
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
