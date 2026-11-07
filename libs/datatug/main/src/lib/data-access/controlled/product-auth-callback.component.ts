import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  PendingTasks,
  signal,
} from '@angular/core';
import { NavigationStart, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  IonButton,
  IonContent,
  IonHeader,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';
import { ControlledProductSessionService } from './controlled-product-session.service';
import { ProductCallback } from './product-authorization';

declare global {
  interface Window {
    __datatugTakeProductAuthorization?: () => ProductCallback | undefined;
  }
}
@Component({
  selector: 'sneat-datatug-product-auth-callback',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, IonButton, IonContent, IonHeader, IonTitle, IonToolbar],
  template: `<ion-header
      ><ion-toolbar color="light"
        ><ion-title>Product authorization</ion-title></ion-toolbar
      ></ion-header
    >
    <ion-content class="ion-padding">
      @if (pending()) {
        <p role="status">Verifying authorization…</p>
      } @else {
        <p role="alert">{{ error() }}</p>
        <p>Return to the same project's Data access page to restart.</p>
        <ion-button routerLink="/">Home</ion-button>
      }
    </ion-content>`,
})
export class ProductAuthCallbackComponent {
  protected readonly pending = signal(true);
  protected readonly error = signal('');
  private readonly session = inject(ControlledProductSessionService, {
    optional: true,
  });
  private readonly router = inject(Router);
  private attempt?: ReturnType<ControlledProductSessionService['ownCallback']>;
  private alive = true;
  private handingOff = false;
  ionViewWillLeave(): void {
    if (!this.handingOff) this.attempt?.cancel();
  }
  constructor() {
    const destroy = inject(DestroyRef);
    destroy.onDestroy(() => {
      this.alive = false;
      this.attempt?.cancel();
    });
    this.router.events.pipe(takeUntilDestroyed(destroy)).subscribe((event) => {
      if (event instanceof NavigationStart && !this.handingOff)
        this.attempt?.cancel();
    });
    const take = window.__datatugTakeProductAuthorization;
    delete window.__datatugTakeProductAuthorization;
    const callback = take?.();
    inject(PendingTasks).run(async () => {
      try {
        if (!this.alive) return;
        if (!this.session) {
          this.error.set(
            'Product authorization is unavailable here. Nothing was submitted.',
          );
          return;
        }
        if (!callback) throw new Error('Product authorization is unavailable.');
        const attempt = this.session.ownCallback();
        this.attempt = attempt;
        const path = await attempt.complete(callback);
        if (!this.alive || !attempt.current()) return;
        // The accepted continuation, not another callback's cleanup, now owns this session.
        this.handingOff = true;
        attempt.release();
        await this.router.navigateByUrl(path, { replaceUrl: true });
      } catch {
        if (!this.alive || (this.attempt && !this.attempt.current())) return;
        this.attempt?.cancel();
        this.error.set(
          'Authorization expired, was cancelled, or could not be verified. Nothing was submitted.',
        );
      } finally {
        if (this.alive) this.pending.set(false);
      }
    });
  }
}
