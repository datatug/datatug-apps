import { NewItemDestinationComponent } from '../../project/new-project/new-item-destination.component';
import { inject, Injectable, Injector } from '@angular/core';
import { Router } from '@angular/router';
import { ModalController } from '@ionic/angular';
import { IProjectRef, isSharedProjectRef } from '../../core/project-context';
import { projectPageHref } from '../../nav/project-page-href';
import { AddDbServerComponent } from '../../db/modals/add-db-serve/add-db-server.component';

export type NewProjectItem = 'board' | 'meaning' | 'database';
/** Each action reaches a real editor or offers an explicitly writable destination. */
@Injectable({ providedIn: 'root' })
export class ProjectItemCreationService {
  private get router(): Router { return this.injector.get(Router); }
  private readonly injector = inject(Injector);
  async open(ref: IProjectRef | undefined, kind: NewProjectItem): Promise<void> {
    if (!ref) return;
    if (kind === 'database') {
      const modal = await this.injector.get(ModalController).create({ component: AddDbServerComponent, componentProps: { projectRef: ref } });
      await modal.present(); return;
    }
    if (isSharedProjectRef(ref) && !ref.projectApi && !ref.branch) {
      await this.router.navigateByUrl(projectPageHref(ref, kind === 'board' ? ['boards','new'] : ['meanings','new-entity']));
      return;
    }
    const modal = await this.injector.get(ModalController).create({ component: NewItemDestinationComponent, componentProps: { kind } });
    await modal.present();
  }
}
