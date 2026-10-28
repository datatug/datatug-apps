import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  ActivatedRoute,
  Router,
  type ParamMap,
} from '@angular/router';
import {
  IonContent,
  IonHeader,
  IonSpinner,
  IonTitle,
  IonToolbar,
  type ViewWillEnter,
  type ViewWillLeave,
} from '@ionic/angular';
import { walkthroughStoryEntryInitialMode } from './walkthrough-story-entry';
import {
  WalkthroughStoryEntryService,
  type WalkthroughStoryEntryQuery,
} from './walkthrough-story-entry.service';

interface StoryEntryView {
  readonly kind: 'loading' | 'unavailable';
  readonly message: string;
}

/**
 * The public direct-entry address
 * `/stories/<storyId>/v/<revision>/cases/<chapter>`.
 *
 * It resolves one immutable bundled alias, proves the alias's exact project
 * commit is publicly readable, and then replaces this address with the native
 * canonical chapter address. A public story opens in Guided unless the alias
 * explicitly names `?mode=explore`. It never renders walkthrough content itself,
 * runs no query or Check, stores no progress and invents no prerequisite state:
 * the ordinary walkthrough page owns all of that once the canonical address
 * opens.
 *
 * An unknown, unpinned, unreadable or mismatched alias shows the honest
 * unavailable state. A late owner answer is fenced by the abort signal, the
 * current parameter generation and the page's visible state, so a response for
 * an address this page no longer shows can never navigate anywhere.
 */
@Component({
  selector: 'sneat-datatug-walkthrough-story-entry',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonContent, IonHeader, IonSpinner, IonTitle, IonToolbar],
  template: `
    <ion-header>
      <ion-toolbar>
        <ion-title>Story</ion-title>
      </ion-toolbar>
    </ion-header>
    <ion-content class="ion-padding">
      <section [attr.aria-busy]="view().kind === 'loading'">
        @if (view().kind === 'unavailable') {
          <h1>Story unavailable</h1>
          <p role="status">{{ view().message }}</p>
        } @else {
          <h1>Opening story…</h1>
          <p role="status">
            Checking the published story and opening its pinned chapter…
          </p>
          <ion-spinner name="dots" aria-hidden="true"></ion-spinner>
        }
      </section>
    </ion-content>
  `,
})
export class WalkthroughStoryEntryComponent
  implements ViewWillEnter, ViewWillLeave
{
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly loader = inject(WalkthroughStoryEntryService);
  private readonly destroyRef = inject(DestroyRef);

  public readonly view = signal<StoryEntryView>({
    kind: 'loading',
    message: '',
  });

  /** The current address's controller; a new parameter or a leave aborts it. */
  #controller: AbortController | undefined;
  /** Monotonic fence: an answer from an older address is ignored. */
  #generation = 0;
  /** Ionic keeps a page alive while it is hidden; only a visible page may navigate. */
  #visible = true;

  public constructor() {
    this.route.paramMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((params) => {
        if (!this.#visible) return;
        this.#load(params);
      });
    this.destroyRef.onDestroy(() => this.#cancel());
  }

  /** Ionic can cache this page; a return to the address runs its check again. */
  public ionViewWillEnter(): void {
    if (this.#visible) return;
    this.#visible = true;
    this.#load();
  }

  /** Leaving the address, or being hidden by Ionic, stops every owned lookup. */
  public ionViewWillLeave(): void {
    this.#visible = false;
    this.#cancel();
  }

  #cancel(): void {
    this.#generation += 1;
    this.#controller?.abort();
    this.#controller = undefined;
  }

  #load(params: ParamMap = this.route.snapshot.paramMap): void {
    const mode = walkthroughStoryEntryInitialMode(
      this.route.snapshot.queryParamMap.get('mode'),
    );
    const query: WalkthroughStoryEntryQuery = {
      storyId: params.get('storyId') ?? '',
      revision: params.get('revision') ?? '',
      chapterId: params.get('chapter') ?? '',
      initialMode: mode,
    };

    this.#cancel();
    const generation = this.#generation;
    const controller = new AbortController();
    this.#controller = controller;
    this.view.set({ kind: 'loading', message: '' });

    void this.loader
      .load(query, controller.signal)
      .then((result) => {
        if (!this.#isCurrent(generation, controller)) return;
        if (result.kind === 'unavailable') {
          if (result.reason === 'cancelled') return;
          this.view.set({ kind: 'unavailable', message: result.message });
          return;
        }
        // One navigation to the alias's own canonical chapter address. The
        // alias entry is replaced in history so Back never re-enters it.
        void this.router
          .navigateByUrl(result.href, { replaceUrl: true })
          .then((navigated) => {
            if (!this.#isCurrent(generation, controller)) return;
            if (!navigated) {
              this.view.set({
                kind: 'unavailable',
                message: 'The story chapter could not be opened.',
              });
            }
          })
          .catch(() => {
            if (!this.#isCurrent(generation, controller)) return;
            this.view.set({
              kind: 'unavailable',
              message: 'The story chapter could not be opened.',
            });
          });
      })
      .catch(() => {
        if (!this.#isCurrent(generation, controller)) return;
        this.view.set({
          kind: 'unavailable',
          message: 'This story could not be opened.',
        });
      });
  }

  #isCurrent(generation: number, controller: AbortController): boolean {
    return (
      generation === this.#generation &&
      !controller.signal.aborted &&
      this.#visible
    );
  }
}
