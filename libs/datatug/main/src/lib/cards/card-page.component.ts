import { ProjectLifecycleService } from '../project/lifecycle/project-lifecycle.service';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { toSignal, takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink, UrlTree } from '@angular/router';
import { SneatAuthStateService } from '@sneat/auth-core';
import { AgentContextService } from '@sneat/datatug-semantic';
import {
  IonBackButton,
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonInput,
  IonLabel,
  IonMenuButton,
  IonSegment,
  IonSegmentButton,
  IonSkeletonText,
  IonSpinner,
  IonTextarea,
  IonSelect,
  IonSelectOption,
  IonToolbar,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import {
  addOutline,
  arrowDownOutline,
  arrowUpOutline,
  refreshOutline,
  ellipsisVertical,
  trashOutline,
} from 'ionicons/icons';
import {
  CARD_ID_PATTERN,
  validateProjectCard,
  type BoardWidget,
  type CardParameterDef,
  type ProjectCard,
  type TabWidget,
  type TabsWidgetDef,
} from '@datatug/board-models';
import { SneatDatatugPageTitleComponent } from '../components/page-title/sneat-datatug-page-title.component';
import { PROJECT_CARD_RESULTS } from '../board/core/board-query-results.service';
import { DatatugCoreModule } from '../core/datatug-core.module';
import { QueriesService } from '../queries/queries.service';
import { DatatugServicesNavModule } from '../services/nav/datatug-services-nav.module';
import { DatatugServicesProjectModule } from '../services/project/datatug-services-project.module';
import { DatatugServicesStoreModule } from '../services/repo/datatug-services-store.module';
import { DatatugServicesUnsortedModule } from '../services/unsorted/datatug-services-unsorted.module';
import { CardParametersEditorComponent } from './card-parameters-editor.component';
import {
  CardQueryChoice,
  CardWidgetEditorComponent,
} from './card-widget-editor.component';
import {
  EditableWidgetKind,
  WIDGET_KIND_LABELS,
  isEditableKind,
  newWidget,
} from './card-widget-model';
import {
  cardValidationError,
  coercePreviewValue,
  finishCard,
  flattenQueryFolder,
  newCardTemplate,
  slugifyCardId,
  uniqueCardId,
} from './card-model';
import { injectCardsContext } from './cards-context';
import {
  cardEntityNames,
  cardQueryIds,
  queryTitlesById,
  type RelatedQueryFolder,
} from './related-links';
import { ProjectCardViewComponent } from './project-card-view.component';
import {
  ParameterLookupButtonComponent,
  type ParameterLookupPick,
} from '../components/parameters/parameter-lookup-button.component';
import type { ParameterLookupHost } from '../components/parameters/parameter-lookup.service';
import type { IParameterDef } from '../models/definition/parameter';
import {
  CardNotFoundError,
  ProjectCardsService,
} from './project-cards.service';
import { ProductActivityService } from '../services/product-activity.service';
import {
  activityProjectFromRef,
  activityScalarFromTypedValue,
} from '../services/product-activity-projection';
import { isLocalProjectRef } from '../core/project-context';
import { agentBaseUrl } from '../services/repo/agent-url';
import {
  GITHUB_AUTHORITY_CHANGED_EVENT,
  GITHUB_SIGNED_OUT_EVENT,
} from '../services/repo/github/github-user-token';
import type {
  WalkthroughActivityProject,
  WalkthroughActivityScalar,
} from '@datatug/product-profiles/tab-runtime';

addIcons({
  addOutline,
  arrowDownOutline,
  arrowUpOutline,
  refreshOutline,
  ellipsisVertical,
  trashOutline,
});

type EditorTab = 'build' | 'preview' | 'json';

interface TabView {
  readonly title: string;
  readonly widgets: BoardWidget[];
}

/** The exact applied draft a native ionChange may later commit. */
interface PreviewDraftStamp {
  readonly text: string;
  readonly identity: string;
  readonly cardId: string;
  readonly loadGeneration: number;
  readonly visit: number;
}

/** A visible preview edit is not evidence that a card has been saved. */
interface PreviewInputOwnerStamp {
  readonly identity: string;
  readonly draft: ProjectCard;
  readonly preview: ProjectCard;
  readonly parameter: NonNullable<ProjectCard['parameters']>[number];
  readonly routeCardId: string;
  readonly loadGeneration: number;
  readonly visit: number;
  readonly node?: EventTarget | null;
}

const PREVIEW_DEBOUNCE_MS = 300;

const errorText = (error: unknown, fallback: string): string =>
  error instanceof Error && error.message ? error.message : fallback;

function move<T>(list: T[], index: number, delta: number): void {
  const to = index + delta;
  if (to < 0 || to >= list.length) return;
  const [item] = list.splice(index, 1);
  list.splice(to, 0, item);
}

/**
 * Card page: create (`cards/new`) and edit (`card/:cardId`) a project card.
 *
 * Flow: Cards ──"New card"──▶ cards/new ──Save──▶ card/:id (replaceUrl)
 *       card/:id ──Manage → usage review → Archive/Delete──▶ Cards;  Back ──▶ Cards.
 * A cold deep-link to card/:id loads the card from the URL's id.
 */
@Component({
  selector: 'sneat-datatug-card-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatatugCoreModule,
    DatatugServicesNavModule,
    DatatugServicesProjectModule,
    DatatugServicesStoreModule,
    DatatugServicesUnsortedModule,
    CardParametersEditorComponent,
    CardWidgetEditorComponent,
    ProjectCardViewComponent,
    ParameterLookupButtonComponent,
    RouterLink,
    SneatDatatugPageTitleComponent,
    IonBackButton,
    IonButton,
    IonButtons,
    IonContent,
    IonHeader,
    IonIcon,
    IonInput,
    IonLabel,
    IonMenuButton,
    IonSegment,
    IonSegmentButton,
    IonSkeletonText,
    IonSpinner,
    IonTextarea,
    IonSelect,
    IonSelectOption,
    IonToolbar,
  ],
  templateUrl: './card-page.component.html',
  styleUrl: './card-page.component.scss',
})
export class CardPageComponent {
  private readonly cards = inject(ProjectCardsService);
  private readonly queriesService = inject(QueriesService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly lifecycle = inject(ProjectLifecycleService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly productActivity = inject(ProductActivityService);
  private readonly auth = inject(SneatAuthStateService, { optional: true });
  private readonly agent = inject(AgentContextService, { optional: true });
  /**
   * A publication-only authority/visit fence. It is not an auth owner: it only
   * observes the one accepted auth stream so a same-UID credential replacement
   * invalidates work started before it. The value is never shown.
   */
  private readonly credentialGeneration = signal(0);
  private readonly publicationVisit = signal(0);
  private readonly publicationVisible = signal(true);
  /** Increments whenever a card read settles, so an old batch cannot survive it. */
  private readonly loadGeneration = signal(0);
  private enteredOnce = false;
  private lastRouteLoadedKey: string | undefined;
  /**
   * The draft origin captured by each native ionInput. A later ionChange may
   * commit only the draft it belongs to, so a scope/UID/authority, card reload,
   * card switch, leave/re-enter or destroy between draft and commit is stale.
   */
  private readonly previewDraftStamps = new Map<string, PreviewDraftStamp>();
  // At most one open select; its origin predates an asynchronous overlay change.
  private readonly previewBooleanStarts = new Map<
    string,
    PreviewInputOwnerStamp
  >();
  private cardAdmission = signal<
    | {
        readonly identity: string;
        readonly project: WalkthroughActivityProject;
        readonly cardId: string;
      }
    | undefined
  >(undefined);
  protected readonly ctx = injectCardsContext();
  protected readonly cache = inject(PROJECT_CARD_RESULTS);
  protected readonly kindLabels = WIDGET_KIND_LABELS;

  readonly isNew = this.route.snapshot.data['newCard'] === true;
  private readonly params = toSignal(this.route.paramMap, {
    initialValue: this.route.snapshot.paramMap,
  });
  protected readonly cardId = computed(() => this.params().get('cardId') ?? '');

  protected readonly tab = signal<EditorTab>('build');
  protected readonly card = signal<ProjectCard>(newCardTemplate());
  /** The saved form of the card (JSON), to tell unsaved changes. */
  private readonly baseline = signal(
    JSON.stringify(finishCard(newCardTemplate())),
  );
  protected readonly jsonText = signal(
    JSON.stringify(newCardTemplate(), null, 2),
  );
  protected readonly jsonError = signal<string | undefined>(undefined);
  protected readonly loading = signal(!this.isNew);
  protected readonly loadError = signal<string | undefined>(undefined);
  protected readonly notFound = signal(false);
  protected readonly saving = signal(false);
  protected readonly saveError = signal<string | undefined>(undefined);
  protected readonly savedNotice = signal(false);
  private readonly idTouched = signal(false);
  private readonly existingIds = signal<readonly string[]>([]);
  protected readonly queries = signal<readonly CardQueryChoice[]>([]);
  protected readonly queriesError = signal<string | undefined>(undefined);
  private readonly reloads = signal(0);

  protected readonly previewText = signal<Record<string, string>>({});
  protected readonly previewInputError = signal<Record<string, string>>({});
  /** The card the preview shows: last valid form, after a short pause in editing. */
  protected readonly previewCard = signal<ProjectCard | undefined>(undefined);
  private readonly view = viewChild(ProjectCardViewComponent);

  protected readonly finished = computed(() => finishCard(this.card()));
  /** Entities this card shows, for its Related list. */
  protected readonly relatedEntities = computed(() =>
    cardEntityNames(this.card()),
  );
  /** Saved queries this card's widgets read, for its Related list. */
  protected readonly relatedQueries = computed(() => cardQueryIds(this.card()));
  /** Saved query titles by folder-qualified id, for the Related list. */
  private readonly queryTitles = signal<ReadonlyMap<string, string>>(new Map());
  protected queryTitle(queryId: string): string {
    return this.queryTitles().get(queryId) ?? queryId;
  }

  /** A saved query's page: the id rides in `?id=` (see the `query/**` route). */
  protected queryUrl(queryId: string): UrlTree | undefined {
    const tree = this.ctx.url(['query', ...queryId.split('/')]);
    if (tree) tree.queryParams = { ...tree.queryParams, id: queryId };
    return tree;
  }
  protected readonly problem = computed<string | undefined>(() => {
    const card = this.finished();
    if (!card.title.trim()) return 'Give the card a title.';
    if (!CARD_ID_PATTERN.test(card.id))
      return 'The card id may use letters, digits, - and _ (up to 128).';
    if (this.isNew && this.existingIds().includes(card.id))
      return `A card with the id "${card.id}" already exists.`;
    const duplicate = (card.parameters ?? []).find(
      (p, i, all) => all.findIndex((q) => q.id === p.id) !== i,
    );
    if (duplicate) return `Two inputs are named "${duplicate.id}".`;
    return cardValidationError(card);
  });
  protected readonly dirty = computed(
    () => JSON.stringify(this.finished()) !== this.baseline(),
  );
  protected readonly canSubmit = computed(
    () =>
      this.ctx.canWrite() &&
      !this.ctx.needsEnvironment() &&
      !this.problem() &&
      !this.jsonError() &&
      (this.isNew || this.dirty()) &&
      !this.saving() &&
      !this.loading(),
  );
  /** Why Save is disabled, shown beside it; undefined while it can save. */
  protected readonly saveBlockedReason = computed<string | undefined>(() => {
    if (this.saving() || this.loading() || this.canSubmit()) return undefined;
    if (this.jsonError()) return 'Fix the JSON tab error before saving.';
    const problem = this.problem();
    if (problem) return `Not ready to save: ${problem}`;
    if (!this.isNew && !this.dirty()) return 'No unsaved changes.';
    return undefined;
  });
  protected readonly parameters = computed<CardParameterDef[]>(
    () => this.card().parameters ?? [],
  );
  protected readonly previewInputs = computed(() =>
    (this.previewCard()?.parameters ?? []).map((p) => ({
      ...p,
      multiline: p.type === 'record' || p.type === 'recordset',
      boolean: p.type === 'boolean' || p.type === 'bit',
      emptyChoiceLabel:
        p.defaultValue === undefined
          ? 'Not supplied'
          : 'Use default: ' + JSON.stringify(p.defaultValue),
    })),
  );
  /** Remount only typed selects when their owner changes, never for a picked value. */
  protected readonly previewBooleanOwners = computed(() => [
    {
      draft: this.card(),
      preview: this.previewCard(),
      identity: this.publicationIdentity(),
      credential: this.credentialGeneration(),
      route: this.cardId(),
      visit: this.publicationVisit(),
      load: this.loadGeneration(),
    },
  ]);
  protected readonly previewValues = computed<Record<string, unknown>>(() => {
    const out: Record<string, unknown> = {};
    for (const p of this.previewCard()?.parameters ?? []) {
      const text = this.previewText()[p.id] ?? '';
      try {
        if (
          (p.type === 'boolean' || p.type === 'bit') &&
          !['', 'true', 'false'].includes(text)
        )
          continue;
        const value = coercePreviewValue(p.type, text);
        if (value !== undefined) out[p.id] = value;
      } catch {
        // The input shows its own error; the card just runs without the value.
      }
    }
    return out;
  });
  protected readonly tabs = computed<TabView[] | undefined>(() => {
    const widget = this.card().widget;
    if (widget?.name !== 'tabs') return undefined;
    const tabs = (widget.data as TabsWidgetDef | undefined)?.tabs ?? [];
    return tabs.map((tab) => ({
      title: tab.title,
      widgets: tab.widgets ?? (tab.widget ? [tab.widget] : []),
    }));
  });
  protected readonly rootKind = computed(() => this.card().widget?.name ?? '');
  protected readonly scopeIdentity = computed(() =>
    JSON.stringify([this.ctx.ref(), this.ctx.environment()]),
  );
  private readonly loadedScope = signal<(() => boolean) | undefined>(undefined);
  protected readonly addable: EditableWidgetKind[] = ['text', 'fields', 'SQL'];

  constructor() {
    const invalidateCredential = (): void => {
      // A same-UID token replacement/forget/refusal is a real authority change
      // that Firebase authState does not announce. Old admissions stay invalid.
      this.credentialGeneration.update((n) => n + 1);
    };
    globalThis.addEventListener?.(
      GITHUB_SIGNED_OUT_EVENT,
      invalidateCredential,
    );
    globalThis.addEventListener?.(
      GITHUB_AUTHORITY_CHANGED_EVENT,
      invalidateCredential,
    );
    this.destroyRef.onDestroy(() => {
      globalThis.removeEventListener?.(
        GITHUB_SIGNED_OUT_EVENT,
        invalidateCredential,
      );
      globalThis.removeEventListener?.(
        GITHUB_AUTHORITY_CHANGED_EVENT,
        invalidateCredential,
      );
    });
    if (this.auth)
      this.auth.authState
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(() => {
          // A same-UID token replacement must also invalidate pending work.
          this.credentialGeneration.update((n) => n + 1);
        });
    // Load an existing card from the URL's id (cold deep links have no router state).
    effect((onCleanup) => {
      const ref = this.ctx.ref();
      const environment = this.ctx.environment();
      const blocked = this.ctx.needsEnvironment();
      const id = this.cardId();
      const readIdentity = this.ctx.readIdentity();
      this.reloads();
      this.loadedScope.set(undefined);
      if (this.isNew || !ref || blocked || !id) return;
      const admissionIdentity = this.publicationIdentity();
      untracked(() => {
        this.loading.set(true);
        this.loadError.set(undefined);
        this.notFound.set(false);
      });
      let active = true;
      const current = () =>
        active &&
        !this.destroyRef.destroyed &&
        this.ctx.readIdentity() === readIdentity &&
        this.ctx.ref() === ref &&
        this.ctx.environment() === environment &&
        this.cardId() === id &&
        !this.ctx.needsEnvironment();
      const subscription = this.cards.getCard(ref, id, environment).subscribe({
        next: (card) => {
          if (!current() || card.id !== id) return;
          this.loadedScope.set(current);
          this.adopt(card);
          this.loading.set(false);
          const project = activityProjectFromRef(this.ctx.ref());
          if (
            project &&
            card.id &&
            admissionIdentity !== undefined &&
            this.publicationIdentity() === admissionIdentity
          ) {
            this.cardAdmission.set({
              identity: admissionIdentity,
              project,
              cardId: card.id,
            });
            this.publishRouteLoadedIfCurrent();
          }
        },
        error: (error: unknown) => {
          if (!current()) return;
          this.loading.set(false);
          if (error instanceof CardNotFoundError) this.notFound.set(true);
          else
            this.loadError.set(
              errorText(error, 'The card could not be loaded.'),
            );
        },
      });
      onCleanup(() => {
        active = false;
        subscription.unsubscribe();
      });
    });
    // A new card picks a free id from the cards that exist.
    effect((onCleanup) => {
      const ref = this.ctx.ref();
      const environment = this.ctx.environment();
      if (!this.isNew || !ref || this.ctx.needsEnvironment()) return;
      const subscription = this.cards.listCards(ref, environment).subscribe({
        next: (briefs) => {
          this.existingIds.set(briefs.map((b) => b.id));
          this.refreshAutoId();
        },
        error: () => undefined,
      });
      onCleanup(() => subscription.unsubscribe());
    });
    // Saved queries for the widget pickers.
    effect((onCleanup) => {
      const ref = this.ctx.ref();
      untracked(() => {
        this.queries.set([]);
        this.queriesError.set(undefined);
      });
      if (!ref || this.ctx.needsEnvironment()) return;
      const subscription = this.queriesService
        .getQueriesFolder(ref, '~')
        .subscribe({
          next: (folder) => {
            this.queries.set(flattenQueryFolder(folder));
            this.queryTitles.set(
              queryTitlesById(folder as RelatedQueryFolder | null | undefined),
            );
          },
          error: () =>
            this.queriesError.set('Saved queries could not be loaded.'),
        });
      onCleanup(() => subscription.unsubscribe());
    });
    // The preview follows the last valid card, after a short pause.
    effect((onCleanup) => {
      const card = this.finished();
      const target =
        !this.problem() || this.isIdOnlyProblem() ? card : undefined;
      // Tracked on purpose: whatever resets the preview, the effect brings it back to the card being edited.
      const shown = this.previewCard();
      if (shown === target) return;
      const timer = setTimeout(
        () => this.previewCard.set(target),
        shown === undefined ? 0 : PREVIEW_DEBOUNCE_MS,
      );
      onCleanup(() => clearTimeout(timer));
    });
    const warn = (event: BeforeUnloadEvent): void => {
      if (!this.dirty()) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    this.destroyRef.onDestroy(() =>
      window.removeEventListener('beforeunload', warn),
    );
  }

  /** The preview works while only the id is taken: the card itself is fine. */
  private isIdOnlyProblem(): boolean {
    const card = this.finished();
    return (
      this.isNew &&
      this.existingIds().includes(card.id) &&
      cardValidationError(card) === undefined &&
      !!card.title.trim()
    );
  }

  /** Ionic keeps routed pages: coming back shows what is saved unless there are unsaved edits. */
  ionViewWillEnter(): void {
    if (this.enteredOnce) this.publicationVisit.update((n) => n + 1);
    this.enteredOnce = true;
    this.publicationVisible.set(true);
    const willReload = !this.isNew && !this.dirty() && !!this.ctx.ref();
    // A reload is the fresh admission of this visit; without one the already
    // admitted card is what the person sees again.
    if (!willReload) this.publishRouteLoadedIfCurrent();
    if (willReload) {
      const ref = this.ctx.ref();
      if (ref) this.cards.invalidate(ref);
      this.reloads.update((n) => n + 1);
    }
  }

  ionViewWillLeave(): void {
    // A cached page can be hidden without being destroyed: no pending load may
    // publish into that hidden visit.
    this.publicationVisible.set(false);
    this.publicationVisit.update((n) => n + 1);
  }

  /** The current full project plus the accepted owner credential identity. */
  private publicationIdentity(): string | undefined {
    const ref = this.ctx.ref();
    const project = activityProjectFromRef(ref);
    if (!ref || !project) return undefined;
    const credential = isLocalProjectRef(ref)
      ? (this.agent
          ?.contextFor(agentBaseUrl(ref.storeId))
          ?.securityContextId?.() ?? '')
      : '';
    return JSON.stringify([
      project,
      credential,
      untracked(() => this.credentialGeneration()),
    ]);
  }

  /**
   * One settled, visible route visit of this exact card, under the exact owner
   * identity that admitted it. Same-visit reloads and cache repaints are not a
   * second visit; a genuine leave/re-enter is.
   */
  private publishRouteLoadedIfCurrent(): void {
    const admission = this.cardAdmission();
    if (!admission || !this.publicationVisible()) return;
    if (this.publicationIdentity() !== admission.identity) return;
    const key = JSON.stringify([
      admission.identity,
      admission.cardId,
      this.publicationVisit(),
    ]);
    if (this.lastRouteLoadedKey === key) return;
    this.lastRouteLoadedKey = key;
    this.productActivity.publish({
      signal: 'route.loaded',
      project: admission.project,
      routeKind: 'card',
      assetIds: [admission.cardId],
    });
  }

  private adopt(card: ProjectCard): void {
    this.loadGeneration.update((n) => n + 1);
    this.card.set(card);
    this.baseline.set(JSON.stringify(finishCard(card)));
    this.jsonText.set(JSON.stringify(card, null, 2));
    this.jsonError.set(undefined);
    this.previewText.set({});
  }

  private refreshAutoId(): void {
    if (!this.isNew || this.idTouched()) return;
    const id = uniqueCardId(
      slugifyCardId(this.card().title),
      this.existingIds(),
    );
    if (id !== this.card().id) this.card.update((c) => ({ ...c, id }));
  }

  /** Applies a change to a copy of the card and publishes it to the form and the JSON view. */
  protected mutate(fn: (draft: ProjectCard) => void): void {
    const draft = JSON.parse(JSON.stringify(this.card())) as ProjectCard;
    fn(draft);
    this.setCard(draft);
  }

  private setCard(card: ProjectCard): void {
    this.card.set(card);
    this.jsonText.set(JSON.stringify(card, null, 2));
    this.jsonError.set(undefined);
    this.savedNotice.set(false);
    this.saveError.set(undefined);
  }

  protected val(event: unknown): string {
    const value = (event as { detail?: { value?: unknown } }).detail?.value;
    return value == null ? '' : String(value);
  }

  protected setTitle(title: string): void {
    this.mutate((c) => (c.title = title));
    this.refreshAutoId();
  }
  protected setId(id: string): void {
    this.idTouched.set(true);
    this.mutate((c) => (c.id = id));
  }
  protected setDescription(text: string): void {
    this.mutate((c) => {
      if (text) c.description = text;
      else delete c.description;
    });
  }
  protected setDisplay(display: string): void {
    this.mutate(
      (c) => (c.display = display === 'tooltip' ? 'tooltip' : 'panel'),
    );
  }
  protected setParameters(parameters: CardParameterDef[]): void {
    this.mutate((c) => (c.parameters = parameters));
  }

  // ---- content (tabs and widgets) -------------------------------------------------

  private tabsOf(draft: ProjectCard): TabWidget[] {
    return (draft.widget?.data as TabsWidgetDef).tabs;
  }
  private tabWidgets(tab: TabWidget): BoardWidget[] {
    const widgets = tab.widgets ?? (tab.widget ? [tab.widget] : []);
    delete tab.widget;
    tab.widgets = widgets;
    return widgets;
  }

  protected convertToTabs(): void {
    this.mutate((c) => {
      const widget = c.widget;
      c.widget = {
        name: 'tabs',
        data: {
          tabs: [
            {
              id: 'details',
              title: 'Details',
              widgets: widget ? [widget] : [],
            },
          ],
        },
      };
    });
  }
  protected addTab(): void {
    this.mutate((c) => {
      const tabs = this.tabsOf(c);
      let n = tabs.length + 1;
      while (tabs.some((t) => t.id === `tab${n}`)) n++;
      tabs.push({
        id: `tab${n}`,
        title: `Tab ${tabs.length + 1}`,
        widgets: [{ name: 'text', data: { markdown: '' } }],
      });
    });
  }
  protected removeTab(index: number): void {
    this.mutate((c) => this.tabsOf(c).splice(index, 1));
  }
  protected moveTab(index: number, delta: number): void {
    this.mutate((c) => move(this.tabsOf(c), index, delta));
  }
  protected setTabTitle(index: number, title: string): void {
    this.mutate((c) => (this.tabsOf(c)[index].title = title));
  }
  protected addWidget(tab: number, kind: EditableWidgetKind): void {
    this.mutate((c) =>
      this.tabWidgets(this.tabsOf(c)[tab]).push(
        newWidget(kind, c.parameters ?? [], this.queries()[0]?.id ?? ''),
      ),
    );
  }
  protected removeWidget(tab: number, index: number): void {
    this.mutate((c) => this.tabWidgets(this.tabsOf(c)[tab]).splice(index, 1));
  }
  protected moveWidget(tab: number, index: number, delta: number): void {
    this.mutate((c) =>
      move(this.tabWidgets(this.tabsOf(c)[tab]), index, delta),
    );
  }
  protected setWidget(tab: number, index: number, widget: BoardWidget): void {
    this.mutate((c) => (this.tabWidgets(this.tabsOf(c)[tab])[index] = widget));
  }
  protected kindLabel(widget: BoardWidget): string {
    return isEditableKind(widget.name)
      ? WIDGET_KIND_LABELS[widget.name]
      : `${widget.name} widget`;
  }

  // ---- JSON ----------------------------------------------------------------------

  protected onJson(text: string): void {
    this.jsonText.set(text);
    try {
      const parsed: unknown = JSON.parse(text);
      validateProjectCard(parsed);
      this.card.set(parsed as ProjectCard);
      this.jsonError.set(undefined);
      this.savedNotice.set(false);
    } catch (error) {
      this.jsonError.set(errorText(error, 'The JSON is not a valid card.'));
    }
  }

  // ---- preview -------------------------------------------------------------------

  /** Where preview input pickers look values up (parameter-lookup); a card has no host source. */
  protected readonly previewLookupContext = computed<ParameterLookupHost>(
    () => {
      const environment = this.ctx.environment();
      return {
        projectRef: this.ctx.ref(),
        ...(environment ? { environment } : {}),
      };
    },
  );
  /** Preview inputs whose value was picked in the lookup ("from lookup"). */
  protected readonly previewPicked = signal<Readonly<Record<string, true>>>({});

  protected previewLookupPicked(id: string, pick: ParameterLookupPick): void {
    // Apply the pick exactly as before. Publishing a card lookup pick is
    // withheld to B2: the shared lookup child captures only its parameter,
    // awaits the modal/API, and its host reuse key omits store/branch/Space/
    // transport, so the pre-await origin cannot be proven here.
    this.setPreviewText(id, String(pick.value), false);
    // A lookup pick is not a typed draft: nothing may later commit it as one.
    this.previewDraftStamps.delete(id);
    this.previewPicked.update((all) => ({ ...all, [id]: true }));
  }

  protected asParameterDef(param: object): IParameterDef {
    return param as IParameterDef;
  }

  protected beginPreviewBooleanSelection(
    id: string,
    fresh = false,
    event?: Event,
  ): void {
    // pointer/keyboard starts win; their following click must not restamp an old origin.
    if (!fresh && this.previewBooleanStarts.has(id)) return;
    this.previewBooleanStarts.clear();
    const card = this.previewCard();
    const parameter = card?.parameters?.find((p) => p.id === id);
    if (parameter?.type !== 'boolean' && parameter?.type !== 'bit') return;
    const identity = this.publicationIdentity();
    const stamp =
      card?.id && identity
        ? this.previewInputOwnerStamp(
            identity,
            card,
            parameter,
            event?.currentTarget,
          )
        : undefined;
    if (stamp) this.previewBooleanStarts.set(id, stamp);
  }

  private previewInputOwnerStamp(
    identity: string,
    preview: ProjectCard,
    parameter: NonNullable<ProjectCard['parameters']>[number],
    node?: EventTarget | null,
  ): PreviewInputOwnerStamp | undefined {
    if (!this.publicationVisible() || this.destroyRef.destroyed)
      return undefined;
    const draft = this.card(),
      routeCardId = this.cardId();
    // A debounced older preview cannot admit an edit for a replacement draft.
    if (preview !== this.finished() || draft.id !== preview.id)
      return undefined;
    if (
      this.isNew
        ? routeCardId !== ''
        : !this.publicationStamp(identity, preview.id)
    )
      return undefined;
    return {
      identity,
      draft,
      preview,
      parameter,
      routeCardId,
      loadGeneration: this.loadGeneration(),
      visit: this.publicationVisit(),
      node,
    };
  }

  private isPreviewInputOwnerCurrent(
    stamp: PreviewInputOwnerStamp,
    event: unknown,
  ): boolean {
    if (
      !this.publicationVisible() ||
      this.destroyRef.destroyed ||
      this.publicationIdentity() !== stamp.identity ||
      this.publicationVisit() !== stamp.visit ||
      this.loadGeneration() !== stamp.loadGeneration ||
      this.cardId() !== stamp.routeCardId ||
      this.card() !== stamp.draft ||
      this.previewCard() !== stamp.preview ||
      this.finished() !== stamp.preview ||
      !stamp.preview.parameters?.includes(stamp.parameter)
    )
      return false;
    if (
      stamp.node &&
      ((event as Event | null)?.target !== stamp.node ||
        (stamp.node instanceof Node && !stamp.node.isConnected))
    )
      return false;
    // Saved input activity retains its separate, stricter admitted-route check.
    return this.isNew
      ? stamp.routeCardId === ''
      : !!this.publicationStamp(stamp.identity, stamp.preview.id);
  }

  protected cancelPreviewBooleanSelection(id: string): void {
    this.previewBooleanStarts.delete(id);
  }

  protected onPreviewBooleanChange(id: string, event: unknown): void {
    const origin = this.previewBooleanStarts.get(id);
    this.previewBooleanStarts.delete(id);
    const text = (event as { detail?: { value?: unknown } } | null)?.detail
      ?.value;
    if (
      !origin ||
      typeof text !== 'string' ||
      !['', 'true', 'false'].includes(text) ||
      !this.isPreviewInputOwnerCurrent(origin, event)
    )
      return;
    this.setPreviewText(id, text, false);
    this.onPreviewCommit(id, text);
  }

  protected setPreviewText(id: string, text: string, commit = true): void {
    if (this.previewPicked()[id])
      this.previewPicked.update((all) => {
        const next = { ...all };
        delete next[id];
        return next;
      });
    this.previewText.update((all) => ({ ...all, [id]: text }));
    const type = this.previewCard()?.parameters?.find((p) => p.id === id)?.type;
    let message = '';
    if (
      (type === 'boolean' || type === 'bit') &&
      !['', 'true', 'false'].includes(text)
    )
      message = 'Choose Yes, No, or Not supplied.';
    else if (type)
      try {
        coercePreviewValue(type, text);
      } catch {
        message = 'Enter valid JSON.';
      }
    this.previewInputError.update((all) => ({ ...all, [id]: message }));
    if (commit) {
      this.publishPreviewTextCommit(id, text);
      return;
    }
    const card = this.previewCard();
    const identity = this.publicationIdentity();
    const stamp =
      card?.id && identity
        ? this.publicationStamp(identity, card.id)
        : undefined;
    if (stamp && card?.id && identity)
      this.previewDraftStamps.set(id, {
        text,
        identity,
        cardId: card.id,
        loadGeneration: stamp.loadGeneration,
        visit: stamp.visit,
      });
    else this.previewDraftStamps.delete(id);
  }

  /**
   * The native ionChange commit: the draft already applied this exact text.
   * Publishing reads the applied preview/owner state and never calls
   * `setPreviewText` again, so a commit cannot replay draft work. The commit
   * must still belong to the exact draft/owner/load/visit that was typed.
   */
  protected onPreviewCommit(id: string, text: string): void {
    if (this.destroyRef.destroyed) return;
    if (this.previewText()[id] !== text) return;
    const draft = this.previewDraftStamps.get(id);
    if (!draft || draft.text !== text) return;
    const identity = this.publicationIdentity();
    if (!identity || draft.identity !== identity) return;
    const current = this.publicationStamp(identity, draft.cardId);
    if (
      !current ||
      current.cardId !== draft.cardId ||
      current.loadGeneration !== draft.loadGeneration ||
      current.visit !== draft.visit
    )
      return;
    this.publishPreviewTextCommit(id, text);
  }

  /**
   * The one native commit seam for a manual preview input: it runs only after
   * the native coercion. Hydration/default/rebind writes `previewText` directly
   * and never reaches it. A lookup pick passes `commit = false` because its
   * asynchronous origin is withheld to B2.
   */
  private publishPreviewTextCommit(id: string, text: string): void {
    const card = this.previewCard();
    const parameter = card?.parameters?.find((p) => p.id === id);
    const project = activityProjectFromRef(this.ctx.ref());
    const identity = this.publicationIdentity();
    if (!card?.id || !parameter || !project || !identity) return;
    if (
      (parameter.type === 'boolean' || parameter.type === 'bit') &&
      !['', 'true', 'false'].includes(text)
    )
      return;
    const stamp = this.publicationStamp(identity, card.id);
    if (!stamp) return;
    let native: unknown;
    try {
      native = coercePreviewValue(parameter.type, text);
    } catch {
      // Invalid record JSON is an input error, never a committed value.
      return;
    }
    // Blank means "not supplied" in the card preview: the native clear state.
    if (native === undefined) return;
    const scalar = this.previewScalar(parameter.type, native);
    if (!scalar) return;
    // Re-check after native coercion and before the synchronous publish: a
    // listener may have navigated, switched cards or left during coercion.
    if (!this.isPublicationStampCurrent(stamp)) return;
    this.productActivity.publish({
      signal: 'parameter.set',
      project,
      owner: 'card',
      ownerId: card.id,
      name: id,
      value: scalar,
    });
  }

  /**
   * A numeric card parameter is admitted by the native owner through
   * `Number(text)`: the event says what the preview really holds (shortest
   * round-tripping form, `-0` preserved), not a more precise-looking lexeme the
   * person typed. Non-numeric owners keep their native typed value.
   */
  private previewScalar(
    type: string,
    native: unknown,
  ): WalkthroughActivityScalar | undefined {
    if (['integer', 'number', 'float', 'money'].includes(type)) {
      if (typeof native !== 'number' || !Number.isFinite(native))
        return undefined;
      return activityScalarFromTypedValue(native);
    }
    return activityScalarFromTypedValue(native);
  }

  /**
   * The full origin of one distinct card publication, captured before the first
   * synchronous publish. It includes the visible visit, the admitted card/load
   * object generation and the current route card id, so a reentrant listener
   * cannot let the remainder of a batch ship under a new card or visit.
   */
  private publicationStamp(
    identity: string,
    cardId: string,
  ):
    | {
        readonly identity: string;
        readonly cardId: string;
        readonly loadGeneration: number;
        readonly visit: number;
      }
    | undefined {
    if (!this.publicationVisible() || this.destroyRef.destroyed)
      return undefined;
    if (this.cardId() !== cardId || this.card().id !== cardId) return undefined;
    if (!this.isNew) {
      const admission = this.cardAdmission();
      if (!admission || admission.identity !== identity) return undefined;
      if (admission.cardId !== cardId) return undefined;
    }
    return {
      identity,
      cardId,
      loadGeneration: this.loadGeneration(),
      visit: this.publicationVisit(),
    };
  }

  private isPublicationStampCurrent(stamp: {
    readonly identity: string;
    readonly cardId: string;
    readonly loadGeneration: number;
    readonly visit: number;
  }): boolean {
    if (!this.publicationVisible() || this.destroyRef.destroyed) return false;
    if (this.publicationVisit() !== stamp.visit) return false;
    if (this.loadGeneration() !== stamp.loadGeneration) return false;
    if (this.publicationIdentity() !== stamp.identity) return false;
    if (this.cardId() !== stamp.cardId || this.card().id !== stamp.cardId)
      return false;
    if (!this.isNew) {
      const admission = this.cardAdmission();
      if (!admission || admission.identity !== stamp.identity) return false;
      if (admission.cardId !== stamp.cardId) return false;
    }
    return true;
  }

  /** The card's own input form was filled in: the preview inputs show (and keep) the same values. */
  protected previewValuesEntered(values: Record<string, unknown>): void {
    const card = this.previewCard();
    const project = activityProjectFromRef(this.ctx.ref());
    const identity = this.publicationIdentity();
    const stamp =
      card?.id && identity
        ? this.publicationStamp(identity, card.id)
        : undefined;
    // The form submits its own native batch; a stale typed draft must not later
    // commit again as a second manual action.
    this.previewDraftStamps.clear();
    // Snapshot the whole batch origin before the first synchronous publish: a
    // listener that navigates cannot cause the remainder to be relabelled.
    const text: Record<string, string> = {};
    const commits: {
      readonly name: string;
      readonly scalar: WalkthroughActivityScalar;
    }[] = [];
    for (const p of card?.parameters ?? []) {
      const value = values[p.id];
      if (value === undefined || value === null) continue;
      text[p.id] =
        typeof value === 'object' ? JSON.stringify(value) : String(value);
      const scalar = activityScalarFromTypedValue(value);
      if (scalar) commits.push({ name: p.id, scalar });
    }
    this.previewText.set(text);
    this.previewInputError.set({});
    if (!card?.id || !project || !identity || !stamp) return;
    for (const commit of commits) {
      // Immutable payloads alone do not authorize the rest of the batch.
      if (!this.isPublicationStampCurrent(stamp)) return;
      this.productActivity.publish({
        signal: 'parameter.set',
        project,
        owner: 'card',
        ownerId: card.id,
        name: commit.name,
        value: commit.scalar,
      });
    }
  }
  protected refreshPreview(): void {
    this.view()?.refresh();
  }

  // ---- save / delete ---------------------------------------------------------------

  protected async save(): Promise<void> {
    const ref = this.ctx.ref();
    if (!ref || !this.canSubmit()) return;
    const card = this.finished();
    const environment = this.ctx.environment();
    this.saving.set(true);
    this.saveError.set(undefined);
    this.cards[this.isNew ? 'createCard' : 'saveCard'](
      ref,
      card,
      environment,
    ).subscribe({
      next: () => {
        this.saving.set(false);
        this.baseline.set(JSON.stringify(card));
        if (this.isNew) {
          const url = this.ctx.url(['card', card.id]);
          if (url) void this.router.navigateByUrl(url, { replaceUrl: true });
        } else {
          this.savedNotice.set(true);
        }
      },
      error: (error: unknown) => {
        this.saving.set(false);
        this.saveError.set(errorText(error, 'The card could not be saved.'));
      },
    });
  }

  protected async manageCard(): Promise<void> {
    const loaded = this.loadedScope();
    const ref = this.ctx.ref(),
      id = this.card().id,
      environment = this.ctx.environment();
    if (
      !loaded?.() ||
      !ref ||
      id !== this.cardId() ||
      this.isNew ||
      this.loading() ||
      this.saving() ||
      this.dirty()
    )
      return;
    const current = () =>
      loaded === this.loadedScope() &&
      loaded() &&
      this.ctx.ref() === ref &&
      this.ctx.environment() === environment &&
      this.card().id === id &&
      !this.dirty();
    try {
      const result = await this.lifecycle.manage(
        ref,
        { kind: 'card', id },
        this.card().title || id,
        { environment, scopeCurrent: current },
      );
      if (!result?.refresh || !current()) return;
      const url = this.ctx.url(['cards']);
      if (url) await this.router.navigateByUrl(url, { replaceUrl: true });
    } catch {
      if (current())
        this.saveError.set('Project usage could not be opened. Try again.');
    }
  }
}
