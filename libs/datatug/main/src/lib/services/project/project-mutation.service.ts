import { inject, Injectable, Injector } from '@angular/core';
import { ModalController } from '@ionic/angular';
import { IProjectRef } from '../../core/project-context';
import { isReadOnlyDemoProject } from './project-mutation-policy';
import { ProjectForkDialogComponent } from '../../project/new-project/project-fork-dialog.component';

/** Shared demo boundary. Provider authorization is still required for every write. */
@Injectable({ providedIn: 'root' })
export class ProjectMutationService {
  private readonly injector = inject(Injector);
  private opening?: Promise<void>;
  isDemo(ref: IProjectRef | undefined): boolean { return isReadOnlyDemoProject(ref); }
  async allow(ref: IProjectRef | undefined, action: string): Promise<boolean> {
    if (!ref) return false;
    if (!this.isDemo(ref)) return true;
    if (!this.opening) {
      this.opening = this.offerFork(ref, action).finally(() => { this.opening = undefined; });
    }
    await this.opening;
    return false;
  }
  async fork(ref: IProjectRef | undefined): Promise<void> {
    if (!ref || !['github', 'github.com'].includes(ref.storeId)) return;
    if (!this.opening) this.opening = this.offerFork(ref, 'Fork project').finally(() => { this.opening = undefined; });
    await this.opening;
  }
  private async offerFork(ref: IProjectRef, action: string): Promise<void> {
    const modal = await this.injector.get(ModalController).create({
      id: 'project-fork-dialog',
      component: ProjectForkDialogComponent,
      componentProps: { projectRef: ref, action },
    });
    await modal.present();
    await modal.onDidDismiss();
  }
}
