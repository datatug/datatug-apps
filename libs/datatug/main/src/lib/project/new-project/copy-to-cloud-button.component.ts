import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import { NavigationStart, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { IonButton } from '@ionic/angular';
import { NewProjectService } from './new-project.service';
import { resolveDemoProjectCopySource } from './github-project-copy-source';

/** A cloud project copy keeps the source definitions; edited browser database bytes stay in their current browser. */
@Component({
  selector: 'sneat-datatug-copy-to-cloud-button',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [NewProjectService],
  imports: [IonButton],
  template: `<ion-button
      data-testid="project-copy-cloud"
      [disabled]="busy()"
      (click)="copy()"
      >{{ busy() ? 'Verifying source…' : 'Make my own cloud copy' }}</ion-button
    >
    @if (error()) {
      <p role="alert">{{ error() }}</p>
    }`,
})
export class CopyToCloudButtonComponent {
  private readonly newProject = inject(NewProjectService);
  private readonly router = inject(Router);
  private readonly destroy = inject(DestroyRef);
  readonly busy = signal(false);
  readonly error = signal('');
  private generation = 0;
  constructor() {
    this.router.events.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (event instanceof NavigationStart) {
        this.generation++;
        this.busy.set(false);
      }
    });
    this.destroy.onDestroy(() => {
      this.generation++;
    });
  }
  async copy(): Promise<void> {
    if (this.busy()) return;
    const generation = ++this.generation;
    this.busy.set(true);
    this.error.set('');
    try {
      const source = await resolveDemoProjectCopySource();
      if (generation !== this.generation || this.destroy.destroyed) return;
      this.newProject.navigateToNewProjectPage(
        'cloud',
        undefined,
        undefined,
        source,
      );
    } catch {
      if (generation === this.generation && !this.destroy.destroyed)
        this.error.set(
          'The demo revision could not be verified. Keep exploring or retry the copy.',
        );
    } finally {
      if (generation === this.generation && !this.destroy.destroyed)
        this.busy.set(false);
    }
  }
}
