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
  IonItemDivider,
  IonLabel,
  IonList,
  IonMenuButton,
  IonSpinner,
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
import { DatatugServicesStoreModule } from '../../../services/repo/datatug-services-store.module';
import { DatatugServicesUnsortedModule } from '../../../services/unsorted/datatug-services-unsorted.module';
import { EntityService } from '../../../services/unsorted/entity.service';
import { EntityFieldDialogComponent } from './entity-field-dialog/entity-field-dialog.component';
import { ErrorLogger, IErrorLogger } from '@sneat/core';

@Component({
  selector: 'sneat-datatug-entity-edit',
  templateUrl: './entity-edit-page.component.html',
  imports: [
    // `EntityService` is a plain `@Injectable()` provided by these modules (it needs `StoreApiService`), and no
    // ancestor route supplies them: without them opening this page threw NG0201 (see entity-page.component.ts).
    DatatugServicesStoreModule,
    DatatugServicesUnsortedModule,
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
    IonItemDivider,
    IonLabel,
    IonInput,
    IonList,
    IonButton,
    IonIcon,
    JsonPipe,
    IonBadge,
    IonSpinner,
    IonText,
  ],
})
export class EntityEditPageComponent implements OnDestroy {
  private readonly errorLogger = inject<IErrorLogger>(ErrorLogger);
  private readonly route = inject(ActivatedRoute);
  private readonly navContextService = inject(DatatugNavContextService);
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
  /** The name field was left or a create was tried: only then is a missing name reported. */
  readonly nameTouched = signal(false);
  readonly creating = signal(false);
  readonly createError = signal<string | undefined>(undefined);
  readonly nameValid = () => !!this.entity().title?.trim();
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
    this.nameTouched.set(true);
    const project = this.project();
    const title = this.entity().title?.trim();
    if (!project || !title || this.creating()) {
      return;
    }
    this.creating.set(true);
    this.createError.set(undefined);
    // The agent keys an entity file by its ID: the name without spaces or punctuation (`Customer orders` → `CustomerOrders`).
    const id = entityIdFromTitle(title);
    if (!id) {
      this.creating.set(false);
      this.createError.set('Use letters or digits in the name.');
      return;
    }
    try {
      this.entityService
        .createEntity(project.ref, { ...this.entity(), id, title })
        .subscribe({
          next: (value) => {
            this.datatugNavService.goEntity(project, {
              id: value.id,
              title: value.dbo?.title,
            });
          },
          error: (e) => {
            this.creating.set(false);
            this.createError.set(
              'The entity could not be created. Check the connection and try again.',
            );
            this.errorLogger.logError(e, 'Failed to create entity');
          },
        });
    } catch (e) {
      this.creating.set(false);
      this.createError.set('The entity could not be created.');
      this.errorLogger.logError(e, 'Failed to create entity');
    }
  }

  async addProperty(event: Event) {
    const popover = await this.popoverCtrl.create({
      component: EntityFieldDialogComponent,
      event,
    });
    popover.onDidDismiss().then((response) => {
      // Cancel and backdrop dismissals carry no property: only a saved one is added.
      const field = response.role === 'save' ? (response.data as IEntityFieldDef | undefined) : undefined;
      if (!field) return;
      this.entity.update((entity) => ({
        ...entity,
        fields: [...entity.fields, field],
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
    this.createError.set(undefined);
  }
}

/** `Customer orders` → `CustomerOrders`; empty when the name has no letter or digit. */
export function entityIdFromTitle(title: string): string {
  return title
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join('');
}
