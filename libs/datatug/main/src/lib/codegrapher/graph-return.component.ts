import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  signal,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  IonButton,
  IonContent,
  IonHeader,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';
import { GraphNavigationService } from './graph-navigation.service';
@Component({
  selector: 'sneat-datatug-graph-return',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, IonButton, IonContent, IonHeader, IonTitle, IonToolbar],
  template: `<ion-header
      ><ion-toolbar color="light"
        ><ion-title>Return from CodeGrapher</ion-title></ion-toolbar
      ></ion-header
    ><ion-content class="ion-padding">
      @if (error()) {
        <p role="alert">{{ error() }}</p>
        <ion-button routerLink="/">Open DataTug</ion-button>
      } @else if (restored()) {
        <p role="status">The table opened in your original DataTug tab.</p>
      } @else {
        <p role="status">Restoring your project context…</p>
      }
    </ion-content>`,
})
export class GraphReturnComponent {
  readonly error = signal('');
  readonly restored = signal(false);
  private readonly navigation = inject(GraphNavigationService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly params = toSignal(this.route.paramMap, {
    initialValue: this.route.snapshot.paramMap,
  });
  constructor() {
    effect(() => {
      if (!this.navigation.ready()) return;
      const id = this.params().get('returnId') ?? '';
      if (this.navigation.inOriginalTab(id)) {
        void this.navigation.openInOriginalTab(id).then((opened) => {
          if (opened) this.restored.set(true);
          else
            this.error.set(
              'Your original browser database tab is unavailable. Reopen the graph from that tab; an edited database will not be recreated automatically.',
            );
        });
        return;
      }
      const path = this.navigation.resolve(id);
      if (!path) {
        this.error.set(
          'This project context is unavailable, expired, or belongs to another account. Reopen its graph from your original DataTug project.',
        );
        return;
      }
      void this.router
        .navigateByUrl(path, { replaceUrl: true })
        .catch(() =>
          this.error.set(
            'This project route could not be restored. Reopen it from DataTug.',
          ),
        );
    });
  }
}
