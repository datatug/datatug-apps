import { NewItemDestinationComponent } from '../../project/new-project/new-item-destination.component';
import { inject, Injectable, Injector } from '@angular/core';
import { Router } from '@angular/router';
import { ModalController } from '@ionic/angular';
import { IProjectRef, isSharedProjectRef } from '../../core/project-context';
import { projectPageHref } from '../../nav/project-page-href';
import { AddDbServerComponent } from '../../db/modals/add-db-serve/add-db-server.component';
import { AddDemoDbSheetComponent } from '../../db/modals/add-demodb/add-demodb-sheet.component';

export type NewProjectItem = 'board' | 'meaning' | 'database';
/** Each action reaches a real editor or offers an explicitly writable destination. */
@Injectable({ providedIn: 'root' })
export class ProjectItemCreationService {
  private get router(): Router { return this.injector.get(Router); }
  private readonly injector = inject(Injector);
  /** `cloudProject`: the project `create_cloud_project` made (its summary's `dedicatedSpace`); only it adds DemoDB samples. */
  async open(ref: IProjectRef | undefined, kind: NewProjectItem, options?: { readonly cloudProject?: boolean }): Promise<void> {
    if (!ref) return;
    if (kind === 'database' && options?.cloudProject === true && isSharedProjectRef(ref) && !ref.projectApi && !ref.branch) {
      // A DataTug Cloud project adds DemoDB.dev samples through save_connection (journey REQ add-demodb-database).
      const modal = await this.injector.get(ModalController).create({
        component: AddDemoDbSheetComponent,
        componentProps: { projectRef: ref },
        breakpoints: [0, 0.6, 1],
        initialBreakpoint: 0.6,
      });
      await modal.present(); return;
    }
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
