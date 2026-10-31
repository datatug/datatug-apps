import { LocalBoardCreateDialogComponent } from '../../project/new-project/local-board-create-dialog.component';
import { isLocalProjectRef } from '../../core/project-context';
import { ProjectContextService } from './project-context.service';
import { equalProjectRef } from '../../core/project-context';
import { ProjectMutationService } from './project-mutation.service';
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
  async open(ref: IProjectRef | undefined, kind: NewProjectItem, options?: { readonly cloudProject?: boolean }): Promise<void> {
    const origin = this.router.url;
    ref = ref && {...ref};
    if (!ref || !(await this.injector.get(ProjectMutationService).allow(ref, `New ${kind}`))) return;
    if (kind === 'board' && isLocalProjectRef(ref) && (!ref.projectApi || (ref.projectApi === 'local' && !!ref.branch))) {
      const context = this.injector.get(ProjectContextService);
      if (this.router.url !== origin || !equalProjectRef(ref, context.current)) return;
      const modalId = `local-board-create-${crypto.randomUUID()}`;
      let pending = false;
      const modal = await this.injector.get(ModalController).create({
        id: modalId, component: LocalBoardCreateDialogComponent,
        componentProps: { projectRef: ref, modalId, pendingChanged: (value: boolean) => { pending = value; } },
        canDismiss: async (_data, role) => role === 'created' || !pending,
      });
      if (this.router.url !== origin || !equalProjectRef(ref, context.current)) { await modal.dismiss(); return; }
      await modal.present(); return;
    }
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
    const modal = await this.injector.get(ModalController).create({ component: NewItemDestinationComponent, componentProps: { kind, projectRef: ref } });
    await modal.present();
  }
}
