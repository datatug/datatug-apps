import { CopyToCloudButtonComponent } from '../project/new-project/copy-to-cloud-button.component';
import { DemoMutationActionsComponent } from '../project/new-project/demo-mutation-actions.component';
import { BusinessClockChipComponent } from '../source-workspace/business-clock-chip.component';
import { isCanonicalPublicDemo } from '../detective/public-scenario-catalog';
import { NewProjectService } from '../project/new-project/new-project.service';
import { ProjectMutationService } from '../services/project/project-mutation.service';
import { projectItemScope } from '../project/lifecycle/project-item-scope';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  Injector,
  signal,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { addIcons } from 'ionicons';
import {
  addOutline,
  bookOutline,
  lockClosedOutline,
  warningOutline,
} from 'ionicons/icons';
import {
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { ActivatedRoute, Router, RouterLink, UrlTree } from '@angular/router';
import {
  IonBackButton,
  IonButton,
  IonButtons,
  IonCard,
  IonCardContent,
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
  IonTextarea,
  IonTitle,
  IonToolbar,
  ViewWillEnter,
  ViewWillLeave,
} from '@ionic/angular';
import { ErrorStateComponent } from '../components/error-state/error-state.component';
import { ListCardComponent } from '../components/list-card/list-card.component';
import { matchesListFilter } from '../components/list-card/list-filter';
import {
  applyListDirection,
  compareNames,
  SORT_BY_NAME,
  type ListSortDirection,
} from '../components/list-card/list-sort';
import { NoticeCardComponent } from '../components/notice-card/notice-card.component';
import { PageContentComponent } from '../components/page-content/page-content.component';
import { IRecord } from '@sneat/data';
import { IEntity } from '../models/definition/metapedia/entity';
import { isAgentStoreId } from '../nav/nav-models';
import { projectRefToString } from '../core/project-context';
import { firstValueFrom, map, of } from 'rxjs';
import { projectPageHref } from '../nav/project-page-href';
import { DatatugNavContextService } from '../services/nav/datatug-nav-context.service';
import { ProjectMeaningsService } from './project-meanings.service';
import { ProjectMeaningsCapacityError } from './project-meanings-contract';
import {
  activeMeaningEntities,
  activeMeaningFields,
  meaningArchived,
  archivedMeaningsFromDiscovery,
} from './meaning-visibility';
import type {
  MeaningEntity,
  MeaningField,
  MeaningIdentity,
  MeaningResource,
  ProjectMeaningAction,
  ProjectMeaningsCatalog,
} from './project-meanings-contract';

/** How many property names a list row names before it says "+N". */
const ROW_PROPERTY_LIMIT = 6;

/** One row of the Meanings list: a meaning definition, a project entity file, or both (matched by id or name). */
export interface MeaningRow {
  readonly key: string;
  readonly title: string;
  readonly id: string;
  /** Property (field or column) names, in declaration order, without duplicates. */
  readonly properties: readonly string[];
  readonly description?: string;
  readonly source: 'meaning' | 'entity-file' | 'both';
  readonly meaning?: MeaningEntity;
  readonly entityFileId?: string;
}

const ENTITY_FILES_FAILED =
  'The project entity files could not be loaded, so only meaning definitions are listed.';

const uniqueNames = (names: readonly string[]): string[] => {
  const seen = new Set<string>();
  return names.filter((name) => {
    const key = normalizeKey(name);
    if (!name || !key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const normalizeKey = (value: string | undefined): string =>
  (value ?? '').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

const meaningKey = (meaning: MeaningIdentity): string =>
  `${meaning.documentId}\u0000${meaning.conceptId}`;

/**
 * Which project entity file defines each meaning entity (same id or name). One file belongs to at most one meaning,
 * so a name shared by several meaning graphs links only one of them; the project's own definition wins.
 */
const matchEntityFiles = (
  meanings: readonly MeaningEntity[],
  files: readonly IRecord<IEntity>[],
): ReadonlyMap<string, IRecord<IEntity>> => {
  const result = new Map<string, IRecord<IEntity>>();
  const taken = new Set<string>();
  const ordered = [...meanings].sort(
    (a, b) => Number(b.origin === 'project') - Number(a.origin === 'project'),
  );
  for (const meaning of ordered) {
    const keys = [normalizeKey(meaning.conceptId), normalizeKey(meaning.name)];
    const file = files.find(
      (candidate) =>
        !taken.has(candidate.id) &&
        [normalizeKey(candidate.id), normalizeKey(candidate.dbo?.title)].some(
          (key) => key && keys.includes(key),
        ),
    );
    if (file) {
      taken.add(file.id);
      result.set(meaningKey(meaning), file);
    }
  }
  return result;
};

@Component({
  selector: 'sneat-datatug-meanings-page',
  providers: [NewProjectService],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './meanings-page.component.html',
  styles: [
    `
      ion-card {
        max-width: 70rem;
        margin-inline: auto;
      }
      form {
        padding: 1rem;
      }
      fieldset {
        border: 0;
        padding: 0;
        margin: 0;
      }
      .identity {
        overflow-wrap: anywhere;
      }
      ion-label p {
        white-space: normal;
        overflow-wrap: anywhere;
      }
      .clamp {
        display: -webkit-box;
        -webkit-line-clamp: 2;
        line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
      }
      .reasons {
        margin: 0;
        padding-inline-start: 1.25rem;
      }
    `,
  ],
  imports: [
    DemoMutationActionsComponent,
    CopyToCloudButtonComponent,
    BusinessClockChipComponent,
    ErrorStateComponent,
    ListCardComponent,
    NoticeCardComponent,
    PageContentComponent,
    ReactiveFormsModule,
    RouterLink,
    IonBackButton,
    IonButton,
    IonButtons,
    IonCard,
    IonCardContent,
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
    IonTextarea,
    IonTitle,
    IonToolbar,
  ],
})
export class MeaningsPageComponent implements ViewWillEnter, ViewWillLeave {
  private readonly route = inject(ActivatedRoute);
  private readonly injector = inject(Injector);
  readonly canCopyDemo = computed(() => isCanonicalPublicDemo(this.ref()));
  private readonly router = inject(Router);
  private readonly navContext = inject(DatatugNavContextService);
  private readonly service = inject(ProjectMeaningsService);
  private readonly readScope = projectItemScope(
    () => this.ref(),
    () => undefined,
  );
  private readonly project = toSignal(this.navContext.currentProject, {
    initialValue: undefined,
  });
  private readonly params = toSignal(this.route.queryParamMap, {
    initialValue: this.route.snapshot.queryParamMap,
  });
  private readonly routeData = toSignal(this.route.data, {
    initialValue: this.route.snapshot.data,
  });
  readonly ref = computed(() => this.project()?.ref);
  readonly effectiveRef = computed(() => {
    const ref = this.ref(),
      catalog = this.catalog();
    return ref && catalog ? this.service.refForCatalog(ref, catalog) : ref;
  });
  readonly mode = computed(
    () =>
      (this.routeData()['meaningMode'] as
        'list' | 'entity' | 'field' | 'new-entity' | 'new-field') || 'list',
  );
  readonly catalog = signal<ProjectMeaningsCatalog | undefined>(undefined);
  private readonly archivedMeanings = signal<ReadonlySet<string> | undefined>(
    undefined,
  );
  readonly archiveVisibilityLoading = signal(false);
  readonly archiveVisibilityError = signal('');
  readonly loading = signal(false);
  readonly error = signal('');
  readonly pending = signal(false);
  readonly confirmDelete = signal(false);
  readonly submitted = signal(false);
  readonly filter = signal('');
  private readonly retryVersion = signal(0);
  private lifetime = 0;
  private entered = false;
  ionViewWillEnter(): void {
    if (this.entered) this.retry();
    this.entered = true;
  }
  ionViewWillLeave(): void {
    this.lifetime++;
    this.pending.set(false);
    this.confirmDelete.set(false);
  }
  readonly entity = computed(() =>
    this.catalog()?.entities.find(
      (entity) =>
        entity.documentId === this.params().get('document') &&
        entity.conceptId === this.params().get('concept'),
    ),
  );
  readonly field = computed(() =>
    this.entity()?.fields.find(
      (field) =>
        field.conceptId === this.params().get('field') &&
        field.documentId ===
          (this.params().get('fieldDocument') ?? this.entity()?.documentId),
    ),
  );
  /** Discovery hides archived meanings; selected identities and reference metadata retain the complete catalog. */
  private meaningArchived(meaning: MeaningIdentity): boolean {
    return meaningArchived(meaning, this.archivedMeanings());
  }
  readonly activeEntityFields = computed(() =>
    activeMeaningFields(this.entity()?.fields ?? [], this.archivedMeanings()),
  );
  /** Retained project definitions for matching and direct links, never active-list authority. */
  readonly entityFiles = signal<IRecord<IEntity>[] | undefined>(undefined);
  readonly entityFilesFailed = signal(false);
  readonly sortOptions = [SORT_BY_NAME] as const;
  readonly sort = signal<string>(SORT_BY_NAME.id);
  readonly direction = signal<ListSortDirection>('asc');
  readonly entityFileMatches = computed(() =>
    matchEntityFiles(this.catalog()?.entities ?? [], this.entityFiles() ?? []),
  );
  /** Active meanings enriched with matching retained entity definitions. */
  readonly rows = computed<readonly MeaningRow[]>(() => {
    const matches = this.entityFileMatches();
    const meanings = this.catalog()?.entities ?? [];
    const originals = new Map(
      meanings.map((meaning) => [meaningKey(meaning), meaning]),
    );
    const result: MeaningRow[] = [];
    for (const meaning of activeMeaningEntities(
      meanings,
      this.archivedMeanings(),
    )) {
      const file = matches.get(meaningKey(meaning));
      const original = originals.get(meaningKey(meaning));
      const hiddenProperties = new Set(
        (original?.fields ?? [])
          .filter((field) => this.meaningArchived(field))
          .map((field) => normalizeKey(field.name)),
      );
      result.push({
        key: `m:${meaning.documentId}:${meaning.conceptId}`,
        title: meaning.name,
        id: meaning.conceptId,
        properties: uniqueNames([
          ...meaning.fields.map((field) => field.name),
          ...(file?.dbo?.fields ?? [])
            .map((field) => field.title || field.id)
            .filter((name) => !hiddenProperties.has(normalizeKey(name))),
        ]),
        description: meaning.description,
        source: file ? 'both' : 'meaning',
        meaning,
        entityFileId: file?.id,
      });
    }
    return result;
  });
  /** The entity file behind the meaning entity being viewed, so its detail page can link to the entity definition. */
  readonly selectedEntityFileHref = computed(() => {
    const meaning = this.entity();
    if (!meaning || this.mode() !== 'entity') return undefined;
    const file = this.entityFileMatches().get(meaningKey(meaning));
    return file ? projectPageHref(this.ref(), ['entity', file.id]) : undefined;
  });
  readonly filteredRows = computed(() => {
    const filter = this.filter();
    const direction = this.direction();
    return this.rows()
      .filter((row) =>
        matchesListFilter(filter, row.title, row.id, ...row.properties),
      )
      .sort((a, b) =>
        applyListDirection(compareNames(a.title, b.title), direction),
      );
  });
  /** Why meaning discovery is incomplete: one line per reason, shown in a single warning. */
  readonly discoveryReasons = computed<readonly string[]>(() => {
    const catalog = this.catalog();
    if (!catalog) return this.entityFilesFailed() ? [ENTITY_FILES_FAILED] : [];
    const reasons = [...(catalog.notices ?? [])];
    if (catalog.discoveryComplete === false && !reasons.length)
      reasons.push(
        'Some definitions or resource associations could not be verified.',
      );
    const matched = new Set(
      [...this.entityFileMatches().values()].map((file) => file.id),
    );
    if ((this.entityFiles() ?? []).some((file) => !matched.has(file.id)))
      reasons.push(
        'Additional entity definitions remain available by direct link. Their active status could not be verified for this list.',
      );
    if (this.entityFilesFailed()) reasons.push(ENTITY_FILES_FAILED);
    return reasons;
  });
  /** The list waits for BOTH sources (catalog and entity files) so it never shows "empty" and then fills in. */
  readonly listLoading = computed(
    () =>
      this.loading() ||
      (this.mode() === 'list' && this.archiveVisibilityLoading()) ||
      (this.mode() === 'list' &&
        !!this.ref() &&
        this.entityFiles() === undefined),
  );
  readonly canMutateEntityFiles = computed(() => {
    const ref = this.ref();
    return (
      !!ref && !ref.projectApi && !ref.branch && isAgentStoreId(ref.storeId)
    );
  });
  /** The "New entity" action: a meaning definition where the catalog is editable, else a project entity file. */
  readonly newEntityHref = computed(() => {
    if (this.mode() !== 'list') return undefined;
    if (this.catalog()?.writable) return this.href('new-entity');
    return this.canMutateEntityFiles()
      ? projectPageHref(this.ref(), 'new-entity')
      : undefined;
  });
  readonly creating = computed(
    () => this.mode() === 'new-entity' || this.mode() === 'new-field',
  );
  readonly canCreate = computed(
    () =>
      this.catalog()?.writable === true &&
      (this.mode() !== 'new-field' || this.entity()?.origin === 'project'),
  );
  readonly canDelete = computed(() => {
    const catalog = this.catalog(),
      entity = this.entity();
    if (
      !catalog?.writable ||
      !catalog.referencesComplete ||
      catalog.lifecycleComplete !== true ||
      entity?.origin !== 'project'
    )
      return false;
    return this.mode() === 'field'
      ? !!this.field() && this.field()?.resources.length === 0
      : this.mode() === 'entity' &&
          entity.resources.length === 0 &&
          entity.fields.length === 0;
  });
  readonly resources = computed(() =>
    this.mode() === 'field'
      ? (this.field()?.resources ?? [])
      : (this.entity()?.resources ?? []),
  );
  readonly title = computed(() =>
    this.mode() === 'new-entity'
      ? 'New meaning entity'
      : this.mode() === 'new-field'
        ? 'New meaning field'
        : this.mode() === 'field'
          ? this.field()?.name || 'Meaning field'
          : this.mode() === 'entity'
            ? this.entity()?.name || 'Meaning entity'
            : 'Meanings',
  );
  readonly form = new FormGroup({
    conceptId: new FormControl('', {
      nonNullable: true,
      validators: [
        Validators.required,
        Validators.maxLength(80),
        Validators.pattern(/^[a-z][a-z0-9]*(-[a-z][a-z0-9]*)*$/),
      ],
    }),
    name: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(512)],
    }),
    description: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.maxLength(4096)],
    }),
  });

  /** A specific message for one field, once it was touched or a save was tried; `undefined` while it is fine. */
  fieldError(name: 'conceptId' | 'name' | 'description'): string | undefined {
    const control = this.form.controls[name];
    if (!control.invalid || !(control.touched || this.submitted()))
      return undefined;
    const errors = control.errors ?? {};
    if (errors['required'])
      return {
        conceptId: 'Enter an ID.',
        name: 'Enter a name.',
        description: 'Enter a description.',
      }[name];
    if (errors['maxlength'])
      return `The ${name === 'conceptId' ? 'ID' : name} can be at most ${errors['maxlength'].requiredLength} characters.`;
    return 'Use lowercase letters, numbers and single hyphens, starting with a letter.';
  }

  private readonly formPending = effect(() => {
    if (this.pending()) this.form.disable({ emitEvent: false });
    else this.form.enable({ emitEvent: false });
  });

  constructor() {
    addIcons({ addOutline, bookOutline, lockClosedOutline, warningOutline });
  }

  private readonly load = effect((onCleanup) => {
    const ref = this.ref();
    this.retryVersion();
    this.mode();
    this.params();
    const scope = this.readScope();
    this.lifetime++;
    this.catalog.set(undefined);
    this.error.set('');
    this.pending.set(false);
    this.loading.set(false);
    this.confirmDelete.set(false);
    this.submitted.set(false);
    this.form.reset();
    if (!ref) return;
    this.loading.set(true);
    const subscription = this.service.catalog(ref).subscribe({
      next: (catalog) => {
        if (scope !== this.readScope()) return;
        this.catalog.set(catalog);
        this.loading.set(false);
      },
      error: (failure: unknown) => {
        if (scope !== this.readScope()) return;
        this.error.set(
          failure instanceof ProjectMeaningsCapacityError
            ? failure.message
            : 'Meanings could not be loaded. Check the project connection and try again.',
        );
        this.loading.set(false);
      },
    });
    onCleanup(() => subscription.unsubscribe());
  });

  /** The owning catalog and direct details remain readable if archive discovery is unavailable. */
  private readonly loadVisibility = effect((onCleanup) => {
    const ref = this.ref(),
      complete = this.catalog(),
      scope = this.readScope();
    this.retryVersion();
    this.mode();
    this.params();
    this.archivedMeanings.set(undefined);
    this.archiveVisibilityError.set('');
    this.archiveVisibilityLoading.set(!!ref && !!complete);
    if (!ref || !complete) return;
    const source = isCanonicalPublicDemo(ref)
      ? of(new Set<string>())
      : this.service
          .discovery(this.service.refForCatalog(ref, complete))
          .pipe(
            map((active) => archivedMeaningsFromDiscovery(complete, active)),
          );
    const subscription = source.subscribe({
      next: (archived) => {
        if (scope !== this.readScope() || complete !== this.catalog()) return;
        this.archivedMeanings.set(archived);
        this.archiveVisibilityLoading.set(false);
      },
      error: (failure: { status?: number }) => {
        if (scope !== this.readScope() || complete !== this.catalog()) return;
        this.archiveVisibilityError.set(
          [404, 501].includes(failure?.status ?? 0)
            ? 'Active meaning discovery is unavailable on this server. Update DataTug CLI for a local project, then reload. Direct definitions remain available.'
            : 'Active meaning lists could not be verified. Reload to retry; direct definitions remain available.',
        );
        this.archiveVisibilityLoading.set(false);
      },
    });
    onCleanup(() => subscription.unsubscribe());
  });

  /** Entity files are read once per project (and on Reload), not on every list/detail switch. */
  private readonly loadEntityFiles = effect((onCleanup) => {
    const ref = this.ref();
    // Reload (and coming back to the page) reads the files again instead of the cached list.
    const scope = this.readScope();
    this.retryVersion();
    untracked(() => {
      this.entityFiles.set(undefined);
      this.entityFilesFailed.set(false);
    });
    if (!ref) return;
    if (ref.spaceID) {
      untracked(() => this.entityFiles.set([]));
      return;
    }
    const subscription = untracked(() =>
      this.service.entityFiles(ref).subscribe({
        next: (entities) => {
          if (scope === this.readScope()) this.entityFiles.set(entities);
        },
        error: () => {
          if (scope !== this.readScope()) return;
          this.entityFiles.set([]);
          this.entityFilesFailed.set(true);
        },
      }),
    );
    onCleanup(() => subscription.unsubscribe());
  });

  async copyDemoProject(): Promise<void> {
    await this.injector.get(ProjectMutationService).fork(this.ref());
  }

  retry(): void {
    this.retryVersion.update((version) => version + 1);
  }
  link(href: string): UrlTree {
    return this.router.parseUrl(href);
  }
  href(
    mode = 'list',
    entity: MeaningIdentity | undefined = this.entity(),
    field?: MeaningField,
  ): string {
    const path = mode === 'list' ? 'meanings' : ['meanings', mode];
    const target = new URL(
      projectPageHref(this.effectiveRef(), path),
      'https://datatug.app',
    );
    if (entity && mode !== 'list' && mode !== 'new-entity') {
      target.searchParams.set('document', entity.documentId);
      target.searchParams.set('concept', entity.conceptId);
    }
    if (field) {
      target.searchParams.set('field', field.conceptId);
      if (field.documentId !== entity?.documentId)
        target.searchParams.set('fieldDocument', field.documentId);
    }
    return target.pathname + target.search;
  }
  /** The list row's detail page: the meaning when there is one, else the project entity file. */
  rowHref(row: MeaningRow): string {
    return row.meaning
      ? this.href('entity', row.meaning)
      : projectPageHref(this.ref(), ['entity', row.entityFileId ?? row.id]);
  }
  /** "a, b, c, +4": the first properties of a row, then how many more there are. */
  propertiesLabel(row: MeaningRow): string {
    const shown = row.properties.slice(0, ROW_PROPERTY_LIMIT).join(', ');
    const more = row.properties.length - ROW_PROPERTY_LIMIT;
    return more > 0 ? `${shown}, +${more}` : shown;
  }
  backHref(): string {
    return this.mode() === 'list'
      ? projectPageHref(this.effectiveRef(), 'overview')
      : this.mode() === 'field' || this.mode() === 'new-field'
        ? this.href('entity')
        : this.href();
  }
  sourceLabel(entity: MeaningEntity, useFieldSource = true): string {
    const source =
      (useFieldSource ? this.field()?.source : undefined) ?? entity.source;
    if (source)
      return `${source.kind === 'core' ? 'Core meaning' : source.kind === 'custom' ? 'Custom meaning' : 'Project repository'} · ${source.repository.replace('https://github.com/', '')} @ ${source.revision.length === 40 ? source.revision.slice(0, 7) : source.revision}`;
    return entity.origin === 'project'
      ? 'Project definition'
      : `Defined in ${entity.resources.find((resource) => resource.kind === 'query')?.title || 'saved query'}`;
  }
  sourceHref(): string | undefined {
    const source = this.field()?.source ?? this.entity()?.source;
    if (
      !source ||
      !source.path ||
      !/^https:\/\/github\.com\/[a-z0-9_.-]+\/[a-z0-9_.-]+$/.test(
        source.repository,
      ) ||
      !/^[a-f0-9]{40}$/.test(source.revision)
    )
      return undefined;
    return `${source.repository}/blob/${source.revision}/${source.path.split('/').map(encodeURIComponent).join('/')}`;
  }
  resourceHref(resource: MeaningResource): string {
    const path =
      resource.kind === 'query'
        ? ['query', resource.id]
        : resource.kind === 'board'
          ? ['board', resource.id]
          : ['env', resource.environment || '', 'db', resource.id];
    const target = new URL(
      projectPageHref(this.effectiveRef(), path),
      'https://datatug.app',
    );
    if (resource.kind === 'query') target.searchParams.set('id', resource.id);
    if (resource.environment)
      target.searchParams.set('env', resource.environment);
    return target.pathname + target.search;
  }
  async save(): Promise<void> {
    if (this.pending() || !this.canCreate()) return;
    this.submitted.set(true);
    this.form.markAllAsTouched();
    if (this.form.invalid) return;
    const value = this.form.getRawValue();
    if (!value.name.trim() || !value.description.trim()) {
      this.error.set('Enter a name and description.');
      return;
    }
    const entity = this.entity();
    const change: ProjectMeaningAction =
      this.mode() === 'new-field' && entity
        ? {
            action: 'add-field',
            entity: this.identity(entity),
            ...value,
            name: value.name.trim(),
            description: value.description.trim(),
          }
        : {
            action: 'add-entity',
            ...value,
            name: value.name.trim(),
            description: value.description.trim(),
          };
    await this.mutate(change, (catalog) => {
      const created =
        this.mode() === 'new-field'
          ? catalog.entities.find(
              (item) =>
                item.documentId === entity?.documentId &&
                item.conceptId === entity.conceptId,
            )
          : catalog.entities.find(
              (item) =>
                item.documentId === 'project' &&
                item.conceptId === value.conceptId,
            );
      if (!created)
        throw new Error('Created meaning is missing from the save receipt.');
      const field =
        this.mode() === 'new-field'
          ? created.fields.find((item) => item.conceptId === value.conceptId)
          : undefined;
      if (this.mode() === 'new-field' && !field)
        throw new Error('Created field is missing from the save receipt.');
      return this.href(field ? 'field' : 'entity', created, field);
    });
  }
  async deleteSelected(): Promise<void> {
    const entity = this.entity(),
      field = this.field();
    if (!this.canDelete() || !entity || this.pending() || !this.confirmDelete())
      return;
    const change: ProjectMeaningAction =
      this.mode() === 'field' && field
        ? {
            action: 'delete-field',
            entity: this.identity(entity),
            field: this.identity(field),
          }
        : { action: 'delete-entity', entity: this.identity(entity) };
    await this.mutate(change, () =>
      this.mode() === 'field' ? this.href('entity', entity) : this.href(),
    );
  }
  private identity(value: MeaningIdentity): MeaningIdentity {
    return { documentId: value.documentId, conceptId: value.conceptId };
  }
  private contextKey(): string {
    return JSON.stringify([
      projectRefToString(this.ref()),
      this.readScope(),
      this.router.url,
      this.mode(),
      this.params().get('document'),
      this.params().get('concept'),
      this.params().get('field'),
      this.params().get('fieldDocument'),
    ]);
  }
  private async mutate(
    change: ProjectMeaningAction,
    destination: (catalog: ProjectMeaningsCatalog) => string,
  ): Promise<void> {
    const ref = this.effectiveRef(),
      catalog = this.catalog();
    if (!ref || !catalog || this.pending()) return;
    const lifetime = this.lifetime,
      context = this.contextKey();
    const active = () =>
      lifetime === this.lifetime && context === this.contextKey();
    this.pending.set(true);
    this.error.set('');
    try {
      const saved = await firstValueFrom(
        this.service.change(ref, {
          operationId: crypto.randomUUID(),
          ifMatch: catalog.revision,
          change,
        }),
      );
      if (!active()) return;
      const href = destination(saved);
      this.catalog.set(saved);
      await this.router.navigateByUrl(href, { replaceUrl: true });
    } catch {
      if (active())
        this.error.set(
          'The change could not be saved. Reload to check the latest definition and references before retrying.',
        );
    } finally {
      if (active()) this.pending.set(false);
    }
  }
}
