import { DatatugServicesUnsortedModule } from '../../../services/unsorted/datatug-services-unsorted.module';
import { DatatugServicesNavModule } from '../../../services/nav/datatug-services-nav.module';
import { ProjectMutationService } from '../../../services/project/project-mutation.service';
import { JsonPipe } from '@angular/common';
import {
  Component,
  OnDestroy,
  ViewChild,
  computed,
  inject,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { SneatErrorCardComponent } from '@sneat/components';
import { Subject, take } from 'rxjs';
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
  IonNote,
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
import { addIcons } from 'ionicons';
import { add, closeOutline } from 'ionicons/icons';

// Registered, so the icons render from the bundle without fetching their SVG files.
addIcons({ add, closeOutline });

@Component({
  selector: 'sneat-datatug-entity-edit',
  templateUrl: './entity-edit-page.component.html',
  imports: [
    DatatugServicesNavModule,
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
    IonNote,
    IonSpinner,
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
  /** The name field was left or a create was tried: only then is a missing name reported. */
  readonly nameTouched = signal(false);
  readonly creating = signal(false);
  readonly createError = signal<string | undefined>(undefined);
  /** The IDs of the entities the project already has (so a create cannot overwrite one). */
  private readonly existingEntityIds = signal<readonly string[] | undefined>(undefined);
  /** The entity file ID derived from the name, shown under the field. */
  readonly entityId = computed(() => entityIdFromTitle(this.entity().title?.trim() ?? ''));
  /** The existing entity this ID would overwrite; IDs collide regardless of letter case. */
  readonly takenBy = computed(() => {
    const id = this.entityId().toLowerCase();
    return id ? this.existingEntityIds()?.find((existing) => existing.toLowerCase() === id) : undefined;
  });
  /** The specific problem with the name, reported once the field is touched; `undefined` while it is fine. */
  readonly nameError = computed(() => {
    if (!this.nameTouched()) return undefined;
    const title = this.entity().title?.trim();
    const id = this.entityId();
    if (!title) return 'Enter a name.';
    if (!id) return 'Use letters or digits in the name.';
    if (id.length > MAX_ENTITY_ID_LENGTH)
      return `The name is too long: its ID would have ${id.length} characters, at most ${MAX_ENTITY_ID_LENGTH} are allowed.`;
    const taken = this.takenBy();
    return taken ? `An entity with ID ${taken} already exists. Choose another name.` : undefined;
  });
  /** Name valid, project known, nothing in flight. */
  readonly canCreate = computed(() => {
    const id = this.entityId();
    return (
      !!this.project() &&
      !!this.entity().title?.trim() &&
      !!id &&
      id.length <= MAX_ENTITY_ID_LENGTH &&
      !this.takenBy() &&
      !this.creating()
    );
  });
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
            this.existingEntityIds.set(undefined);
            if (currentProject) this.readExistingIds(currentProject, false);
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

  /** Reads the project's entity IDs; a failure leaves them unknown (the create check reads again, forced). */
  private readExistingIds(
    project: IProjectContext,
    forceReload: boolean,
    then?: (ids: readonly string[]) => void,
    failed?: () => void,
  ): void {
    this.entityService
      .getAllEntities(project.ref, forceReload)
      .pipe(take(1))
      .subscribe({
        next: (records) => {
          const ids = records.map((record) => record.id).filter((id): id is string => !!id);
          this.existingEntityIds.set(ids);
          then?.(ids);
        },
        error: (e) => {
          this.errorLogger.logError(e, 'Failed to read the existing entities');
          failed?.();
        },
      });
  }

  createEntity(): void {
    this.nameTouched.set(true);
    const project = this.project();
    if (!project || !this.canCreate()) {
      return;
    }
    if (this.mutations.isDemo(project.ref)) { void this.mutations.allow(project.ref, 'New entity'); return; }
    const title = (this.entity().title as string).trim();
    // The agent keys an entity file by its ID: the name without spaces or punctuation (`Customer orders` → `CustomerOrders`).
    const id = this.entityId();
    this.creating.set(true);
    this.createError.set(undefined);
    // The agent writes the file without checking it exists, so read the current IDs first and refuse a collision.
    this.readExistingIds(
      project,
      true,
      () => {
        if (this.takenBy()) {
          this.creating.set(false);
          return;
        }
        this.save(project, id, title);
      },
      () => {
        this.creating.set(false);
        this.createError.set(
          'Could not check which entities exist, so nothing was created. Check the connection and try again.',
        );
      },
    );
  }

  private save(project: IProjectContext, id: string, title: string): void {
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
            this.createError.set(createFailureMessage(e));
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
      componentProps: { existingIds: this.entity().fields.map((field) => field.id) },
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

/** The ID is a file name and a key: the agent accepts at most this many characters. */
export const MAX_ENTITY_ID_LENGTH = 128;

/** What the user is told when the agent refuses or fails; a 400 says the entity itself was not accepted. */
function createFailureMessage(error: unknown): string {
  const failure = error as { status?: number; error?: unknown } | null;
  if (failure?.status === 400) {
    const body = failure.error;
    const detail = typeof body === 'string' ? body : (body as { message?: unknown; error?: unknown } | null)?.message ?? (body as { error?: unknown } | null)?.error;
    return typeof detail === 'string' && detail.trim() && detail.length <= 200
      ? `The agent did not accept this entity: ${detail.trim()}`
      : 'The agent did not accept this entity. Check its name and properties.';
  }
  return 'The entity could not be created. Check the connection and try again.';
}
