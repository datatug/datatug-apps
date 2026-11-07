import { DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationStart, Router } from '@angular/router';
import { resolveDemoProjectCopySource } from './github-project-copy-source';
import { NewProjectService } from './new-project.service';

/**
 * The demo project's "copy to DataTug Cloud" flow: pin the published source, then open the Cloud create form with it.
 * A cloud copy keeps the source definitions; edited browser database bytes stay in their current browser.
 * Construct it in an injection context of a component that provides NewProjectService.
 */
export class DemoCloudCopy {
  private readonly newProject = inject(NewProjectService);
  private readonly destroy = inject(DestroyRef);
  readonly busy = signal(false);
  readonly error = signal('');
  private generation = 0;

  constructor() {
    inject(Router)
      .events.pipe(takeUntilDestroyed())
      .subscribe((event) => {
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
