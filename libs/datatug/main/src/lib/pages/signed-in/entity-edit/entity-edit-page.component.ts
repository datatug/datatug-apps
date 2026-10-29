import { DatatugServicesUnsortedModule } from '../../../services/unsorted/datatug-services-unsorted.module';
import { DatatugServicesNavModule } from '../../../services/nav/datatug-services-nav.module';
import { ProjectMutationService } from '../../../services/project/project-mutation.service';
import { JsonPipe } from '@angular/common';
import {
  Component,
  OnDestroy,
  ViewChild,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { SneatErrorCardComponent } from '@sneat/components';
import { Subject } from 'rxjs';
import {
  IonBackButton,
  IonBadge,
  IonButton,
  IonButtons,
  IonCard,
  IonContent,
  IonHeader,
  IonIcon,
  IonInput,
  IonItem,
  IonLabel,
  IonList,
  IonMenuButton,
  IonText,
  IonTitle,
  IonToolbar,
  PopoverController,
} from '@ionic/angular';
import {
  IEntity,
  IEntityFieldDef,
} from '../../../models/definition/metapedia/entity';
import { IProjectContext } from '../../../nav/nav-models';
import { projectPageHref } from '../../../nav/project-page-href';
import { DatatugNavContextService } from '../../../services/nav/datatug-nav-context.service';
import { DatatugNavService } from '../../../services/nav/datatug-nav.service';
import { EntityService } from '../../../services/unsorted/entity.service';
import { EntityFieldDialogComponent } from './entity-field-dialog/entity-field-dialog.component';
import { ErrorLogger, IErrorLogger } from '@sneat/core';

@Component({
  selector: 'sneat-datatug-entity-edit',
  templateUrl: './entity-edit-page.component.html',
  imports: [
    DatatugServicesNavModule, DatatugServicesUnsortedModule,
    FormsModule,
    SneatErrorCardComponent,
    IonHeader,
    IonToolbar,
    IonButtons,
    IonMenuButton,
    IonBackButton,
    IonContent,
    IonTitle,
    IonCard,
    IonItem,
    IonLabel,
    IonInput,
    IonList,
    IonButton,
    IonIcon,
    JsonPipe,
    IonBadge,
    IonText,
  ],
})
export class EntityEditPageComponent implements OnDestroy {
  private readonly errorLogger = inject<IErrorLogger>(ErrorLogger);
  private readonly route = inject(ActivatedRoute);
  private readonly navContextService = inject(DatatugNavContextService);
  private readonly mutations = inject(ProjectMutationService);
  private readonly entityService = inject(EntityService);
  private readonly datatugNavService = inject(DatatugNavService);
  private readonly popoverCtrl = inject(PopoverController);

  mode?: 'new' | 'edit';
  // A signal, not a plain field: this app is zoneless
  // (provideZonelessChangeDetection(), main.ts) — addProperty() below writes
  // it from inside a `.then()` callback, which never triggers change
  // detection on its own for a plain field. See AGENTS.md's "Change
  // detection & state" section and
  // pages/signed-in/project/project-page.component.ts (PR #95) for the
  // established pattern.
  public readonly entity = signal<IEntity>({ fields: [] });
  // Signals, not plain fields: both written from inside the `.subscribe()`
  // callback in the constructor below, same reasoning as `entity` above.
  backUrl = signal('/');
  project = signal<IProjectContext | undefined>(undefined);
  @ViewChild('nameInput') nameInput?: IonInput;
  public error: unknown;
  public showNewPropForm = false;
  private readonly destroyed = new Subject<void>();

  constructor() {
    const route = this.route;
    const navContextService = this.navContextService;

    try {
      this.mode = !route.snapshot.paramMap.get('entityId') ? 'new' : 'edit';
      this.entity.set({
        fields: [],
      });
      this.showNewPropForm = true;
      navContextService.currentProject.subscribe({
        next: (currentProject) => {
          try {
            this.project.set(currentProject);
            this.backUrl.set(projectPageHref(currentProject?.ref, 'meanings'));
          } catch (e) {
            this.errorLogger.logError(e, 'Failed to process current project');
          }
        },
      });
    } catch (e) {
      this.error = this.errorLogger.logError(
        e,
        'Failed in EntityEditPage.constructor()',
      );
    }
  }

  ionViewDidEnter() {
    try {
      this.nameInput
        ?.setFocus()
        .catch((e) =>
          this.errorLogger.logError(e, 'Failed to set focus to "name" input'),
        );
    } catch (e) {
      this.errorLogger.logError(e, 'Failed to process ionViewDidEnter');
    }
  }

  ngOnDestroy(): void {
    this.destroyed.next();
    this.destroyed.complete();
  }

  createEntity(): void {
    const project = this.project();
    if (!project) {
      return;
    }
    if (this.mutations.isDemo(project.ref)) { void this.mutations.allow(project.ref, 'New entity'); return; }
    try {
      this.entityService
        .createEntity(project.ref, this.entity())
        .subscribe({
          next: (value) => {
            this.datatugNavService.goEntity(project, {
              id: value.id,
              title: value.dbo?.title,
            });
          },
        });
    } catch (e) {
      this.errorLogger.logError(e, 'Failed to create entity');
    }
  }

  saveEntityChanges(): void {
    // TODO: Implement entity changes save logic
  }

  async addProperty(event: Event) {
    const popover = await this.popoverCtrl.create({
      component: EntityFieldDialogComponent,
      event,
    });
    popover.onDidDismiss().then((response) => {
      this.entity.update((entity) => ({
        ...entity,
        fields: [...entity.fields, response.data as IEntityFieldDef],
      }));
    });
    return await popover.present();
  }

  deleteField(id: string): void {
    this.entity.update((entity) => ({
      ...entity,
      fields: entity.fields.filter((f) => f.id !== id),
    }));
  }

  protected updateEntityTitle(title: string): void {
    this.entity.update((entity) => ({ ...entity, title }));
  }
}
