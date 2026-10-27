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
import { WalkthroughRouteCoordinator } from './walkthrough-route-coordinator';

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
  template: '<ng-container></ng-container>',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WalkthroughSessionHostComponent {
  private readonly injector = inject(Injector);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  /**
   * Resolved only when a real primary activation exists, so the idle defer
   * block never constructs the full walkthrough runtime before the app's first
   * successful navigation (and never resolves its owner ports during bootstrap).
   */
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
          if (!this.router.navigated) return;
          this.sessionOwner().observeNavigationStart(event.url);
          return;
        }
        // Completed, cancelled and failed navigations all rebind only the
        // router state that is actually visible now.
        this.enterActualRoute();
      });
    afterNextRender(() => this.enterActualRoute());
  }

  private sessionOwner(): WalkthroughRouteCoordinator {
    return (this.coordinator ??= this.injector.get(
      WalkthroughRouteCoordinator,
    ));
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
    void this.sessionOwner().enterRoute(route);
  }
}
