/**
 * The lazily rendered root binding of the one ordinary `/1` walkthrough session
 * owner.
 *
 * The app root renders this component once, behind `@defer (on idle)`, beside
 * the main router outlet. It has no UI, controls, status DTO or analytics: it
 * only feeds the root `WalkthroughRouteCoordinator` the actual router
 * navigation lifecycle, so an admitted chapter lifetime survives a transfer to
 * a real generic target route of the same project, is re-admitted after a cold
 * refresh from the tab pointer and the declaring project's source, and is
 * fenced and cleared when the visitor leaves the resolved project.
 *
 * It is the only persistent consumer of router events. The walkthrough page
 * binds its own visible route and is ignored while Ionic caches it; the host
 * binds the actual deepest primary route on every settled navigation, so an
 * obsolete destroyed route is never retained as authority.
 */
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  Injector,
  afterNextRender,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  ActivatedRoute,
  NavigationCancel,
  NavigationEnd,
  NavigationError,
  NavigationStart,
  Router,
} from '@angular/router';
import { filter } from 'rxjs';
import { parseProjectUrl } from '../nav/nav-models';
import { WalkthroughRouteCoordinator } from './walkthrough-route-coordinator';
import { WalkthroughShellComponent } from './walkthrough-shell.component';

/**
 * The deepest activated PRIMARY-outlet route of the router's actual state, or
 * `undefined` when no primary outlet has activated yet.
 *
 * The root may legitimately have only its named `menu` outlet matched (or no
 * children at all while an initial lazy guard is still pending). Neither is a
 * real project activation, so this never falls back to `firstChild` and a
 * named-outlet route can never become the project authority.
 */
export function deepestPrimaryRoute(
  route: ActivatedRoute,
): ActivatedRoute | undefined {
  let current: ActivatedRoute | undefined = route.children.find(
    (child) => child.outlet === 'primary',
  );
  if (current === undefined) return undefined;
  for (;;) {
    const next: ActivatedRoute | undefined = current.children.find(
      (child) => child.outlet === 'primary',
    );
    if (next === undefined) return current;
    current = next;
  }
}

@Component({
  selector: 'sneat-datatug-walkthrough-session-host',
  template: `
    @if (owner(); as owner) {
      @if (owner.shellView(); as view) {
        <sneat-datatug-walkthrough-shell
          [view]="view"
          (shellCommand)="owner.runShellCommand($event)"
          (dialogueCommand)="owner.runDialogueCommand($event)"
        />
      }
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [WalkthroughShellComponent],
})
export class WalkthroughSessionHostComponent {
  private readonly injector = inject(Injector);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  /**
   * Resolved only when a real primary activation exists, and only for a route
   * that can own a project guide. An unrelated profile's home, auth and
   * checkout routes never construct the walkthrough runtime at all.
   */
  protected readonly owner = signal<WalkthroughRouteCoordinator | undefined>(
    undefined,
  );
  private coordinator?: WalkthroughRouteCoordinator;

  public constructor() {
    // The defer block renders this only when the browser is idle, so the
    // coordinator and its runtime dependencies are never part of the eager
    // app bootstrap closure.
    this.router.events
      .pipe(
        filter(
          (
            event,
          ): event is
            | NavigationStart
            | NavigationEnd
            | NavigationCancel
            | NavigationError =>
            event instanceof NavigationStart ||
            event instanceof NavigationEnd ||
            event instanceof NavigationCancel ||
            event instanceof NavigationError,
        ),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((event) => {
        if (event instanceof NavigationStart) {
          // Nothing can be admitted before the first real activation, so no
          // private session exists to fence yet. Once one does, a recognized
          // outside-project target fences the private view before it activates;
          // the pointer survives until the router settles.
          if (!this.router.navigated || this.coordinator === undefined) return;
          this.coordinator.observeNavigationStart(event.url);
          return;
        }
        // Completed, cancelled and failed navigations all rebind only the
        // router state that is actually visible now.
        this.enterActualRoute();
      });
    afterNextRender(() => this.enterActualRoute());
  }

  private sessionOwner(): WalkthroughRouteCoordinator {
    if (this.coordinator === undefined) {
      this.coordinator = this.injector.get(WalkthroughRouteCoordinator);
      this.owner.set(this.coordinator);
    }
    return this.coordinator;
  }

  private enterActualRoute(): void {
    // `@defer (on idle)` can instantiate this host before the app's initial
    // (non-blocking) router navigation and its lazy guards settle. Until one
    // real primary activation has succeeded, the empty root says nothing about
    // the visible project: binding it would clear a pointer stored before
    // app boot. A cancelled initial guard leaves `navigated` false (or the root
    // still childless), so the cold pointer survives and the first real
    // `NavigationEnd` restores the chapter.
    if (!this.router.navigated) return;
    const route = deepestPrimaryRoute(this.router.routerState.root);
    if (route === undefined) return;
    // An unrelated profile's home/auth/checkout route has no project guide
    // capability: do not construct the runtime for it. An already constructed
    // owner still settles the route, so leaving a project clears exactly as
    // before.
    if (this.coordinator === undefined && !this.#onProjectRoute()) return;
    void this.sessionOwner().enterRoute(route);
  }

  /** The existing project-address route capability, not a profile branch. */
  #onProjectRoute(): boolean {
    return parseProjectUrl(this.router.url.split(/[?#]/)[0]).ok;
  }
}
