import { QueryDockOffline } from './offline/offline.service';
import { OfflineEditor } from './offline/editor-state';
import { OfflinePanelComponent } from './offline/offline-panel.component';
import {
  fragmentValues,
  withFragmentValue,
  queryFromFragment,
  sourceAddress,
  incomingSnapshotFragment,
  queryContentFingerprint,
} from './query-fragment';
import { WebsiteAnalytics } from './website-analytics/website-analytics';
import { WebsiteConsentComponent } from './website-analytics/website-consent.component';
import { ImproveItFeedbackComponent } from '@datatug/product-profiles';
import { productFeedbackAllowed, QUERYDOCK_FEEDBACK } from './product-feedback';
import { ThemeService, ThemeSwitcherComponent } from '@datatug/query-ui/theme';
import { LocalWorkspaceController } from '@datatug/querydock-ui/controller';
import { LocalWorkspaceComponent } from '@datatug/querydock-ui/workspace';
import { assertSafeAuthLocation } from './publishing/auth-location';
import {
  HostListener,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  EnvironmentInjector,
  InjectionToken,
  computed,
  inject,
  signal,
  effect,
  untracked,
  viewChild,
} from '@angular/core';
import {
  AlertController,
  IonButton,
  IonCard,
  IonCardContent,
  IonItemDivider,
  IonLabel,
  IonModal,
} from '@ionic/angular';
import {
  IndexedDbQueryDockDraftRepository,
  QueryDockWorkspaceController,
  exportSnapshot,
  snapshotDigest,
} from '@datatug/querydock';
import { EmbedDialogComponent } from './embed/embed-dialog.component';
import {
  EmbedFragmentError,
  decodeEmbedFragment,
  hasReadableEmbed,
  withoutEmbedFields,
} from './embed/fragment';
import { SAMPLE_SNAPSHOT, blankSnapshot } from './sample';
import { EXAMPLES } from './examples';
import CURATED_GUIDANCE from './curated-guidance.json';
import { CURATED_ROUTE, readCuratedExample } from './curated-examples';
import {
  decodeSnapshotFragment,
  encodeSnapshotFragment,
} from '@datatug/querydock/snapshot-transfer';
import { receipt } from '@datatug/querydock/public-reader';
import type { QueryDockEngine, QueryDockSnapshot } from '@datatug/querydock';
import { QueryDockPublicationCoordinator } from './publishing/coordinator';
import { IndexedDbPublicationMetadata } from './publishing/metadata';
import {
  PUBLIC_ID,
  readPublication,
  PublicationApiError,
} from './publishing/api';
import type {
  PublicationMetadataRepository,
  PublicationSession,
  PublicationReceipt,
  PendingDeletion,
} from './publishing/contracts';
import { PUBLICATION_LABELS, type PublicationLabel } from './publishing/labels';
import { revisionDiff } from './publishing/revision-diff';
export const QUERYDOCK_PUBLICATION_REPOSITORY =
  new InjectionToken<PublicationMetadataRepository>(
    'QUERYDOCK_PUBLICATION_REPOSITORY',
    { providedIn: 'root', factory: () => new IndexedDbPublicationMetadata() },
  );
export const QUERYDOCK_LOGIN = new InjectionToken<
  (language: string) => Promise<PublicationSession | null>
>('QUERYDOCK_LOGIN', {
  providedIn: 'root',
  factory: () => {
    const injector = inject(EnvironmentInjector);
    return async (language: string) => {
      assertSafeAuthLocation(language);
      const { openQueryDockLogin } = await import('./publishing/login-modal');
      return openQueryDockLogin(injector, language);
    };
  },
});
export const QUERYDOCK_WORKSPACE =
  new InjectionToken<QueryDockWorkspaceController>('QUERYDOCK_WORKSPACE', {
    providedIn: 'root',
    factory: () =>
      new QueryDockWorkspaceController(
        new IndexedDbQueryDockDraftRepository(),
        SAMPLE_SNAPSHOT,
      ),
  });
@Component({
  selector: 'querydock-root',
  imports: [
    OfflinePanelComponent,
    ThemeSwitcherComponent,
    WebsiteConsentComponent,
    ImproveItFeedbackComponent,
    LocalWorkspaceComponent,
    IonButton,
    IonCard,
    IonCardContent,
    IonItemDivider,
    IonLabel,
    IonModal,
    EmbedDialogComponent,
  ],
  templateUrl: './app.html',
  styleUrl: './app.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class App extends LocalWorkspaceController {
  readonly offlineEditor = new OfflineEditor(this);
  /** Completion of browser recovery and the initial route, including native IDB work. */
  readonly initialization: Promise<void>;
  #editorDisposed = false;
  #importIntent = 0;
  readonly offline = inject(QueryDockOffline);
  readonly offlineReloadBlocked = signal(false);
  readonly feedbackConfig = QUERYDOCK_FEEDBACK;
  readonly feedbackHeight = signal(56);
  // The launcher sits 72px above the page bottom. A 48px footer allowance
  // leaves at least 8px clearance with the workspace's minimum 56px footer.
  readonly feedbackClearance = computed(
    () =>
      `calc(${Math.max(56, this.feedbackHeight()) + 24}px + env(safe-area-inset-bottom, 0px))`,
  );
  private readonly feedbackPageAllowed = signal(
    productFeedbackAllowed(location),
  );
  readonly feedbackAllowed = this.feedbackPageAllowed.asReadonly();
  private readonly feedbackAuthentication = signal(false);
  readonly feedbackAuthActive = this.feedbackAuthentication.asReadonly();
  private readonly feedbackView = viewChild(ImproveItFeedbackComponent);
  readonly feedbackEligibility = () =>
    this.feedbackAllowed() &&
    !this.feedbackAuthActive() &&
    productFeedbackAllowed(location);
  readonly theme = inject(ThemeService);
  readonly themeLabels = computed(() =>
    this.locale() === 'ru'
      ? {
          name: 'Цветовая тема',
          light: 'Светлая',
          dark: 'Тёмная',
          auto: 'Системная',
        }
      : { name: 'Colour theme', light: 'Light', dark: 'Dark', auto: 'System' },
  );
  readonly websiteAnalytics = new WebsiteAnalytics(window, document);
  readonly examples = EXAMPLES;
  readonly lessonDrafts = signal<Readonly<Record<string, string>>>({});
  readonly lesson = computed(() => {
    const identity =
      this.lessonDrafts()[this.workspace.drafts.workspace().activeFiddleId];
    if (!identity) return undefined;
    const local = EXAMPLES.find((example) => example.id === identity);
    if (local)
      return this.locale() === 'ru'
        ? {
            goal: local.ruDescription,
            why: local.ruWhy,
            expected: local.ruExpected,
            tryNext: local.ruTryNext,
          }
        : {
            goal: local.description,
            why: local.why,
            expected: local.expected,
            tryNext: local.tryNext,
          };
    const curated = Object.hasOwn(CURATED_GUIDANCE, identity)
      ? (
          CURATED_GUIDANCE as Record<
            string,
            {
              goal: string;
              why: string;
              ruGoal: string;
              ruWhy: string;
              tryNext: string;
              ruTryNext: string;
              columns: string[];
              rows: unknown[][];
              rowCount: number;
            }
          >
        )[identity]
      : undefined;
    if (!curated) return undefined;
    return {
      goal: this.locale() === 'ru' ? curated.ruGoal : curated.goal,
      why: this.locale() === 'ru' ? curated.ruWhy : curated.why,
      expected: `${curated.rowCount} ${this.locale() === 'ru' ? 'строк' : 'rows'} · ${curated.columns.join(', ')}\n${JSON.stringify(curated.rows, null, 2)}`,
      tryNext:
        this.locale() === 'ru'
          ? curated.ruTryNext +
            ' Ожидания относятся к исходному запросу; показаны первые три строки.'
          : curated.tryNext +
            ' Expectations describe the original query; up to three sample rows are shown.',
    };
  });
  readonly examplesView = signal(/\/examples\/$/.test(location.pathname));
  readonly homepage = signal(
    location.pathname === '/' ||
      /^\/(en|ru)\/(?:examples\/|sql\/(?:postgres|sqlite|duckdb)\/run\/)?$/.test(
        location.pathname,
      ),
  );
  readonly handoffRecovery = signal('');
  readonly handoffBusy = signal(false);
  #handoffGeneration = 0;
  #handoffController: AbortController | undefined;
  readonly #login = inject(QUERYDOCK_LOGIN);
  readonly #publicationRepository = inject(QUERYDOCK_PUBLICATION_REPOSITORY);
  #session: PublicationSession | null = null;
  #queryRouteReady = false;
  #querySource = sourceAddress(location.href);
  #defaultQueryId = '';
  #authActive = false;
  #publicRead = 0;
  #publicReadController: AbortController | undefined;
  readonly #linkedLocal = signal<
    | {
        address: string;
        localId: string;
        snapshot: string;
        kind: 'example' | 'public';
      }
    | undefined
  >(undefined);
  readonly signedIn = signal(false);
  readonly publication = new QueryDockPublicationCoordinator(
    this.#publicationRepository,
    {
      context: () => ({
        localId: this.workspace.drafts.workspace().activeFiddleId,
        snapshot: this.snapshot(),
        bufferKey: JSON.stringify([
          this.parameterBuffers(),
          this.parameterErrors(),
          this.mappingBuffer(),
          this.mappingError(),
        ]),
        valid:
          this.workspace.ready() &&
          !this.workspace.validationError() &&
          !this.hasParameterError(),
      }),
      session: () => this.#session,
      login: async () => {
        this.#session = await this.loginWithSafeQueryAddress();
        this.signedIn.set(!!this.#session);
        return this.#session;
      },
    },
  );
  readonly recoveredPublications = computed(() => {
    const data = this.publication.currentMetadata();
    return (data.publications ?? []).filter(
      (p) => !Object.values(data.receipts).some((r) => r.id === p.receipt.id),
    );
  });
  readonly publicNotice = signal('');
  readonly historyOpen = signal(false);
  readonly historyBusy = signal(false);
  readonly historyError = signal('');
  readonly revisionNumbers = signal<readonly number[]>([]);
  readonly selectedRevision = signal(1);
  readonly comparisonRevision = signal(1);
  readonly comparison = signal<
    | (ReturnType<typeof revisionDiff> & {
        beforeRevision: number;
        afterRevision: number;
        publicationId: string;
      })
    | null
  >(null);
  #historyGeneration = 0;
  #historyController: AbortController | undefined;
  readonly cloneSource = computed(() => {
    const source = this.publication.currentMetadata().forkedFrom;
    return source &&
      PUBLIC_ID.test(source.id) &&
      Number.isSafeInteger(source.revision) &&
      source.revision > 0
      ? { ...source, url: `/sql/${source.id}/${source.revision}` }
      : undefined;
  });
  readonly copiedLink = signal('');
  readonly embedOpen = signal(false);
  readonly embedInvalid = computed(
    () =>
      !this.workspace.ready() ||
      !!this.workspace.validationError() ||
      this.hasParameterError(),
  );
  /** The existing exact-digest check: only an unchanged saved revision gets a short link. */
  readonly embedShortUrl = computed(() =>
    this.embedInvalid()
      ? null
      : (this.publication.shareReceipt()?.canonicalUrl ?? null),
  );
  readonly curatedError = signal(false);
  readonly pendingDeletions = computed(() =>
    Object.entries(this.publication.metadata()).flatMap(([localId, data]) =>
      data.deletions.map((value) => ({ ...value, localId })),
    ),
  );
  constructor() {
    super(inject(QUERYDOCK_WORKSPACE), inject(AlertController));
    this.initialization = this.workspace.initialize().then(async () => {
      await this.offlineEditor.initialize();
      if (this.#editorDisposed) return;
      await this.openRoute();
      this.offlineEditor.changed();
    });
    effect(() => {
      this.workspace.drafts.workspace();
      this.snapshot();
      this.parameterBuffers();
      this.mappingBuffer();
      this.seedTableIndex();
      untracked(() => this.offlineEditor.changed());
    });
    effect(() => {
      const engine = this.snapshot().engine,
        phase = this.workspace.failedPhase();
      untracked(() => {
        void this.offline.executionFailed(engine, phase);
      });
    });
    let observedResult = this.workspace.result(),
      observedPlan = this.workspace.plan();
    effect(() => {
      // Explain preserves the previous query result. Always subscribe to both
      // signals, and admit only a newly completed result/plan, never that old result.
      const result = this.workspace.result(),
        plan = this.workspace.plan();
      const freshSqlite =
        (result !== observedResult && result?.engine === 'sqlite') ||
        (plan !== observedPlan && plan?.engine === 'sqlite');
      observedResult = result;
      observedPlan = plan;
      if (freshSqlite && this.snapshot().engine === 'sqlite')
        untracked(() => {
          void this.offline.executionSucceeded('sqlite');
        });
    });
    void this.publication.initialize();
    effect(() => {
      this.handoffKey();
      untracked(() => {
        this.closeRevisionHistory();
        this.#handoffGeneration++;
        this.#handoffController?.abort();
        this.handoffBusy.set(false);
        if (!this.hasParameterError() && !this.workspace.validationError())
          this.actionError.set('');
      });
    });
    effect(() => {
      this.workspace.ready();
      this.snapshot();
      this.workspace.drafts.workspace();
      this.workspace.validationError();
      this.hasParameterError();
      untracked(() => {
        this.publication.contextChanged();
        this.copiedLink.set('');
      });
    });
    effect(() => {
      const url = this.publication.shareReceipt()?.canonicalUrl;
      untracked(() => {
        if (this.copiedLink() !== url) this.copiedLink.set('');
      });
    });
    effect(() => {
      const imported = this.#linkedLocal();
      const snapshot = this.snapshot();
      const localId = this.workspace.drafts.workspace().activeFiddleId;
      const saved = this.workspace.drafts.status().phase === 'saved';
      const valid =
        this.workspace.ready() &&
        !this.workspace.validationError() &&
        !this.hasParameterError();
      if (!imported) return;
      if (sourceAddress(location.href) !== sourceAddress(imported.address)) {
        untracked(() => this.#linkedLocal.set(undefined));
        return;
      }
      if (
        !saved ||
        !valid ||
        (localId === imported.localId &&
          queryContentFingerprint(snapshot) ===
            queryContentFingerprint(imported.snapshot))
      )
        return;
      // The source address names the published query or original example. Once
      // a changed local copy is durable, reload must restore that local copy.
      untracked(() => {
        history.replaceState(
          {
            querydockQuery: { localId, queryId: this.snapshot().activeQueryId },
          },
          '',
          '/sql/' + location.hash,
        );
        this.#querySource = sourceAddress(location.href);
        this.#linkedLocal.set(undefined);
        if (
          imported.kind === 'example' ||
          this.publicNotice() !== this.p('forked')
        )
          this.publicNotice.set('');
        this.applyLocalRoute();
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.#editorDisposed = true;
      this.#importIntent++;
      this.offlineEditor.dispose();
      this.websiteAnalytics.dispose();
      this.#handoffGeneration++;
      this.#handoffController?.abort();
      this.#publicRead++;
      this.#publicReadController?.abort();
      this.closeRevisionHistory();
      this.workspace.dispose();
      this.publication.dispose();
    });
  }
  @HostListener('input', ['$event'])
  @HostListener('change', ['$event'])
  offlineInputChanged(event: Event): void {
    // File selection is an asynchronous replacement, not a raw editor edit.
    // Its immutable File is admitted below after recovery has completed.
    if (
      event.target instanceof HTMLInputElement &&
      event.target.type === 'file'
    )
      return;
    this.#importIntent++;
    this.offlineEditor.changed(true);
  }
  async reloadOfflineUpdate(): Promise<void> {
    this.offlineReloadBlocked.set(false);
    const idle = () =>
      !this.publication.busy() && !this.handoffBusy() && !this.#authActive;
    if (!idle() || !(await this.offlineEditor.canReload()) || !idle()) {
      this.offlineReloadBlocked.set(true);
      return;
    }
    location.reload();
  }
  downloadOfflineRecovery(): void {
    this.exportRecovery();
    this.offlineEditor.downloadStoredRecovery();
  }
  @HostListener('window:beforeunload', ['$event']) protectUnsaved(
    event: BeforeUnloadEvent,
  ): void {
    if (
      this.hasParameterError() ||
      !!this.workspace.validationError() ||
      ['saving', 'error'].includes(this.workspace.drafts.status().phase) ||
      ['saving', 'error'].includes(this.offlineEditor.status())
    ) {
      event.preventDefault();
      event.returnValue = '';
    }
  }
  @HostListener('document:click', ['$event']) protectNavigation(
    event: MouseEvent,
  ): void {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    const anchor = (event.target as Element | null)?.closest('a');
    if (
      !anchor ||
      anchor.target === '_blank' ||
      !anchor.href ||
      anchor.download
    )
      return;
    const url = new URL(anchor.href, location.href);
    if (
      url.href === location.href ||
      (url.origin === location.origin &&
        url.pathname === location.pathname &&
        url.hash)
    )
      return;
    event.preventDefault();
    if (this.hasParameterError() || !!this.workspace.validationError()) {
      this.actionError.set(this.t('editInvalid'));
      return;
    }
    const key = this.handoffKey(),
      original = location.href;
    void this.workspace.drafts.flush().then(() => {
      if (key !== this.handoffKey() || original !== location.href) return;
      const saved = this.workspace.drafts.lastSavedWorkspace();
      if (
        !saved ||
        JSON.stringify(saved) !==
          JSON.stringify(this.workspace.drafts.workspace())
      ) {
        this.actionError.set(
          this.locale() === 'ru'
            ? 'Сохранение не подтверждено. Скачайте JSON перед переходом.'
            : 'Saving is not confirmed. Download JSON before leaving.',
        );
        return;
      }
      location.assign(url.href);
    });
  }
  @HostListener('window:popstate')
  onRouteChange(): void {
    this.closeRevisionHistory();
    if (sourceAddress(location.href) === this.#querySource) {
      this.applyLocalRoute();
      if (this.#queryRouteReady) this.applyQueryFragment();
      return;
    }
    this.#queryRouteReady = false;
    this.#querySource = sourceAddress(location.href);
    this.#publicRead++;
    this.#publicReadController?.abort();
    this.#handoffGeneration++;
    this.#handoffController?.abort();
    this.applyLocalRoute();
    // History can return to an immutable source after local edits detached
    // its address. Resolve that source before applying its query selector.
    void this.openRoute();
  }
  @HostListener('window:hashchange')
  onQueryHashChange(): void {
    this.updateFeedbackAllowed();
    if (
      sourceAddress(location.href) === this.#querySource &&
      this.#queryRouteReady
    )
      this.applyQueryFragment();
  }
  private acceptQueryRoute(defaultId = this.snapshot().activeQueryId): void {
    this.#querySource = sourceAddress(location.href);
    this.#queryRouteReady = true;
    this.#defaultQueryId = defaultId;
    this.applyQueryFragment();
  }
  private applyQueryFragment(): void {
    if (this.#authActive) return;
    try {
      const state = history.state?.querydockQuery;
      const historic =
        state?.localId === this.workspace.drafts.workspace().activeFiddleId &&
        this.snapshot().queries.some((query) => query.id === state.queryId)
          ? state.queryId
          : this.#defaultQueryId;
      const requested =
        queryFromFragment(location.hash, this.snapshot()) ??
        (!fragmentValues(location.hash, 'q').length ? historic : undefined);
      if (!requested || requested === this.snapshot().activeQueryId) return;
      const before = this.snapshot().activeQueryId;
      super.selectQuery(requested);
      if (this.snapshot().activeQueryId === before)
        history.replaceState(
          null,
          '',
          location.pathname +
            location.search +
            withFragmentValue(location.hash, 'q', before),
        );
    } catch {
      this.actionError.set(
        this.locale() === 'ru'
          ? 'Недопустимый фрагмент ссылки. Текущий запрос сохранён.'
          : 'Invalid URL fragment. The current query is preserved.',
      );
    }
  }
  private writeQueryFragment(push = false, beforeQueryId?: string): void {
    if (!this.#queryRouteReady) return;
    if (this.#authActive) {
      // Refresh local history ownership without exposing a fragment to the
      // provider popup. Clones can retain exactly the same query IDs.
      const prior =
        history.state && typeof history.state === 'object' ? history.state : {};
      history.replaceState(
        {
          ...prior,
          querydockQuery: {
            localId: this.workspace.drafts.workspace().activeFiddleId,
            queryId: this.snapshot().activeQueryId,
          },
        },
        '',
        location.href,
      );
      return;
    }
    if (
      !this.snapshot().queries.some(
        (query) => query.id === this.#defaultQueryId,
      )
    )
      this.#defaultQueryId = this.snapshot().activeQueryId;
    try {
      const hash = withFragmentValue(
        location.hash,
        'q',
        this.snapshot().activeQueryId,
      );
      const localId = this.workspace.drafts.workspace().activeFiddleId;
      const prior =
        history.state && typeof history.state === 'object' ? history.state : {};
      if (
        hash === location.hash &&
        prior.querydockQuery?.localId === localId &&
        prior.querydockQuery?.queryId === this.snapshot().activeQueryId
      )
        return;
      if (push && beforeQueryId)
        history.replaceState(
          { ...prior, querydockQuery: { localId, queryId: beforeQueryId } },
          '',
          location.href,
        );
      history[push ? 'pushState' : 'replaceState'](
        {
          ...prior,
          querydockQuery: { localId, queryId: this.snapshot().activeQueryId },
        },
        '',
        location.pathname + location.search + hash,
      );
      this.applyLocalRoute();
    } catch {
      this.actionError.set(
        this.locale() === 'ru'
          ? 'Фрагмент ссылки слишком велик. Запрос сохранён локально.'
          : 'URL fragment is too large. Your query remains local.',
      );
    }
  }
  override selectQuery(id: string): void {
    const before = this.snapshot().activeQueryId;
    super.selectQuery(id);
    if (before !== this.snapshot().activeQueryId)
      this.writeQueryFragment(true, before);
  }
  override createQuery(): void {
    const before = this.querySelectionKey();
    super.createQuery();
    this.reconcileQuerySelection(before);
  }
  override duplicateQuery(): void {
    const before = this.querySelectionKey();
    super.duplicateQuery();
    this.reconcileQuerySelection(before);
  }
  override async deleteQuery(): Promise<void> {
    const before = this.querySelectionKey();
    await super.deleteQuery();
    this.reconcileQuerySelection(before);
  }
  override createFiddle(): void {
    const before = this.querySelectionKey();
    super.createFiddle();
    this.reconcileQuerySelection(before);
  }
  override duplicateFiddle(): void {
    const before = this.querySelectionKey();
    super.duplicateFiddle();
    this.reconcileQuerySelection(before);
  }
  override selectFiddle(id: string): void {
    const before = this.querySelectionKey();
    super.selectFiddle(id);
    this.reconcileQuerySelection(before);
  }
  override async deleteFiddle(
    id = this.workspace.drafts.activeDraft().id,
  ): Promise<void> {
    const before = this.querySelectionKey();
    await super.deleteFiddle(id);
    this.reconcileQuerySelection(before);
  }
  override async importFile(
    event: Event,
    kind: 'snapshot' | 'schema' | 'query' | 'seed',
  ): Promise<void> {
    const input = event.target as HTMLInputElement,
      file = input.files?.[0];
    if (!file) return;
    const intent = ++this.#importIntent;
    // Do not reread a mutable FileList after recovery or let an older selection
    // replace a newer import/raw edit. The inherited reader fences later edits.
    const selected = {
      target: { files: [file], value: '' },
    } as unknown as Event;
    await this.initialization;
    if (this.#editorDisposed || intent !== this.#importIntent) return;
    if (this.offlineEditor.status() === 'error') {
      this.actionError.set(this.t('editInvalid'));
      return;
    }
    const before = this.querySelectionKey();
    await super.importFile(selected, kind);
    if (input.files?.[0] === file) input.value = '';
    this.reconcileQuerySelection(before);
  }
  private querySelectionKey(): string {
    return JSON.stringify([
      this.workspace.drafts.workspace().activeFiddleId,
      this.snapshot().activeQueryId,
    ]);
  }
  private reconcileQuerySelection(before: string): void {
    if (before !== this.querySelectionKey()) this.writeQueryFragment();
  }
  private async loginWithSafeQueryAddress(): Promise<PublicationSession | null> {
    if (this.#authActive)
      throw new Error(
        this.locale() === 'ru'
          ? 'Вход уже открыт.'
          : 'Sign-in is already open.',
      );
    const authSource = sourceAddress(location.href);
    const authLocalId = this.workspace.drafts.workspace().activeFiddleId;
    const authQueryId = this.snapshot().activeQueryId;
    let removedQuery = false;
    this.#authActive = true;
    this.setFeedbackAuthentication(true);
    try {
      const q = fragmentValues(location.hash, 'q');
      if (
        q.length === 1 &&
        !withFragmentValue(location.hash, 'q') &&
        queryFromFragment(location.hash, this.snapshot()) ===
          this.snapshot().activeQueryId
      ) {
        const before = location.href,
          snapshot = exportSnapshot(this.snapshot()),
          localId = this.workspace.drafts.workspace().activeFiddleId;
        await this.workspace.drafts.flush();
        if (
          location.href !== before ||
          exportSnapshot(this.snapshot()) !== snapshot ||
          this.workspace.drafts.workspace().activeFiddleId !== localId
        )
          throw new Error(this.t('editInvalid'));
        if (this.workspace.drafts.status().phase !== 'saved')
          throw new Error(this.t('unsaved'));
        history.replaceState(null, '', location.pathname + location.search);
        removedQuery = true;
      }
      return await this.#login(this.locale());
    } finally {
      this.#authActive = false;
      this.setFeedbackAuthentication(false);
      if (
        (removedQuery || this.snapshot().activeQueryId !== authQueryId) &&
        sourceAddress(location.href) === authSource &&
        this.workspace.drafts.workspace().activeFiddleId === authLocalId
      )
        this.writeQueryFragment();
    }
  }
  private setFeedbackAuthentication(active: boolean): void {
    this.feedbackAuthentication.set(active);
    if (active) this.feedbackView()?.cancel();
  }
  private updateFeedbackAllowed(): void {
    const allowed = productFeedbackAllowed(location);
    this.feedbackPageAllowed.set(allowed);
    if (!allowed) this.feedbackView()?.cancel();
  }
  private applyLocalRoute(): void {
    this.updateFeedbackAllowed();
    this.websiteAnalytics.updateRoute();
    const match = /^\/(en|ru)\//.exec(location.pathname);
    const home =
      location.pathname === '/' || /^\/(en|ru)\/$/.test(location.pathname);
    if (match || location.pathname === '/') {
      this.locale.set(match?.[1] === 'ru' ? 'ru' : 'en');
      document.documentElement.lang = this.locale();
      const canonical =
        home && this.locale() === 'en' ? '/' : location.pathname;
      const canonicalLink =
        document.querySelector<HTMLLinkElement>('link[rel="canonical"]') ??
        document.head.appendChild(document.createElement('link'));
      canonicalLink.rel = 'canonical';
      canonicalLink.href = `https://querydock.run${canonical}`;
      for (const language of ['en', 'ru', 'x-default']) {
        const alternate =
          document.querySelector<HTMLLinkElement>(
            `link[rel="alternate"][hreflang="${language}"]`,
          ) ?? document.head.appendChild(document.createElement('link'));
        const targetLocale = language === 'ru' ? 'ru' : 'en';
        const path = home
          ? targetLocale === 'en'
            ? '/'
            : '/ru/'
          : location.pathname.replace(/^\/(en|ru)\//, `/${targetLocale}/`);
        alternate.rel = 'alternate';
        alternate.hreflang = language;
        alternate.href = `https://querydock.run${path}`;
      }
      const ogUrl =
        document.querySelector<HTMLMetaElement>('meta[property="og:url"]') ??
        document.head.appendChild(document.createElement('meta'));
      ogUrl.setAttribute('property', 'og:url');
      ogUrl.content = `https://querydock.run${canonical}`;
    }
    this.examplesView.set(/\/examples\/$/.test(location.pathname));
    this.homepage.set(
      home ||
        /^\/(en|ru)\/(?:examples\/|sql\/(?:postgres|sqlite|duckdb)\/run\/)?$/.test(
          location.pathname,
        ),
    );
    const engine = /^\/(en|ru)\/sql\/(postgres|sqlite|duckdb)\/run\/$/.exec(
      location.pathname,
    )?.[2];
    const engineName =
      engine === 'postgres'
        ? 'PostgreSQL'
        : engine === 'sqlite'
          ? 'SQLite'
          : 'DuckDB';
    document.title = this.examplesView()
      ? this.locale() === 'ru'
        ? 'Бесплатные примеры SQL — QueryDock'
        : 'Free SQL examples — QueryDock'
      : engine
        ? this.locale() === 'ru'
          ? `${engineName} — бесплатная SQL-песочница QueryDock`
          : `Free ${engineName} playground — QueryDock`
        : this.locale() === 'ru'
          ? 'Бесплатная SQL-песочница — QueryDock'
          : 'Free SQL playground — QueryDock';
    const ogTitle =
      document.querySelector<HTMLMetaElement>('meta[property="og:title"]') ??
      document.head.appendChild(document.createElement('meta'));
    ogTitle.setAttribute('property', 'og:title');
    ogTitle.content = document.title;
  }
  navigateLocal(examples: boolean, locale = this.locale()): void {
    this.closeRevisionHistory();
    // Retain all raw buffers in this mounted controller; no document reload.
    this.#publicRead++;
    this.#publicReadController?.abort();
    this.#handoffGeneration++;
    this.#handoffController?.abort();
    const path = examples
      ? `/${locale}/examples/`
      : locale === 'en'
        ? '/'
        : '/ru/';
    history.pushState(null, '', path);
    this.applyLocalRoute();
    this.acceptQueryRoute();
  }
  openExample(id: string): void {
    const example = this.examples.find((value) => value.id === id);
    if (!example || !this.workspace.ready()) return;
    const before = this.workspace.drafts.workspace().activeFiddleId;
    this.mutate((drafts) => drafts.createFiddle(example.snapshot));
    if (before !== this.workspace.drafts.workspace().activeFiddleId) {
      this.lessonDrafts.update((lessons) => ({
        ...lessons,
        [this.workspace.drafts.workspace().activeFiddleId]: id,
      }));
      this.navigateLocal(false);
    }
  }
  cloneWorkspace(): void {
    if (this.publication.shareReceipt() || this.latestReceipt())
      this.forkLocally();
    else this.duplicateFiddle();
  }
  private handoffKey(): string {
    return JSON.stringify([
      this.workspace.drafts.workspace().activeFiddleId,
      this.snapshot(),
      this.parameterBuffers(),
      this.parameterErrors(),
      this.mappingBuffer(),
      this.mappingError(),
    ]);
  }
  async openInDataTug(): Promise<void> {
    if (
      !this.workspace.ready() ||
      this.workspace.validationError() ||
      this.hasParameterError()
    )
      return;
    const generation = ++this.#handoffGeneration;
    this.#handoffController?.abort();
    const controller = (this.#handoffController = new AbortController());
    const key = this.handoffKey(),
      url = location.href,
      frame = this.snapshot();
    // Reserve a user-activated window before asynchronous digest/compression.
    const popup = window.open('about:blank', '_blank');
    if (popup) popup.opener = null;
    const current = () =>
      generation === this.#handoffGeneration &&
      !controller.signal.aborted &&
      key === this.handoffKey() &&
      url === location.href &&
      !this.hasParameterError() &&
      !this.workspace.validationError();
    this.handoffBusy.set(true);
    this.handoffRecovery.set('');
    try {
      const saved = this.publication.shareReceipt();
      let target: string;
      if (saved && (await snapshotDigest(frame)) === receipt(saved).digest) {
        const admitted = receipt(saved);
        target = `https://datatug.app/fiddle/querydock/${admitted.id}/${admitted.revision}?sha256=${admitted.digest}`;
      } else {
        const transfer = await encodeSnapshotFragment(frame, controller.signal);
        if (!current())
          throw new Error(
            this.locale() === 'ru'
              ? 'Черновик изменился. Повторите открытие.'
              : 'The draft changed. Open it again.',
          );
        if (transfer.kind === 'download') {
          popup?.close();
          this.handoffRecovery.set(transfer.json);
          this.publicNotice.set(
            this.locale() === 'ru'
              ? 'Полный запрос слишком велик для ссылки. Скачайте JSON и импортируйте его в DataTug.'
              : 'This complete query is too large for a link. Download JSON and import it into DataTug.',
          );
          return;
        }
        target = `https://datatug.app/fiddle/import${transfer.fragment}`;
      }
      if (!current())
        throw new Error(
          this.locale() === 'ru'
            ? 'Черновик изменился. Повторите открытие.'
            : 'The draft changed. Open it again.',
        );
      if (!popup)
        throw new Error(
          this.locale() === 'ru'
            ? 'Разрешите новое окно и повторите действие.'
            : 'Allow a new window and try again.',
        );
      popup.location.replace(target);
    } catch (error) {
      popup?.close();
      this.publicNotice.set(
        error instanceof Error ? error.message : this.t('failed'),
      );
    } finally {
      if (generation === this.#handoffGeneration) this.handoffBusy.set(false);
    }
  }
  downloadHandoff(): void {
    const json = this.handoffRecovery();
    if (json) this.download(json, 'querydock-fiddle.json');
  }
  p(key: PublicationLabel): string {
    return PUBLICATION_LABELS[this.locale()][key];
  }
  async signInOnline(): Promise<void> {
    this.closeRevisionHistory();
    try {
      this.#session = await this.loginWithSafeQueryAddress();
      this.signedIn.set(!!this.#session);
      this.publication.accountChanged();
    } catch (error) {
      this.publicNotice.set(
        error instanceof Error ? error.message : this.t('failed'),
      );
    }
  }
  async signOutOnline(): Promise<void> {
    this.closeRevisionHistory();
    this.publication.accountChanged();
    this.#session = null;
    this.signedIn.set(false);
    try {
      const { signOutPublication } =
        await import('./publishing/firebase-session');
      await signOutPublication();
    } catch {
      this.publicNotice.set('Sign-out failed. Browser edits are unchanged.');
    }
  }
  saveOnline(): void {
    void this.publication.save(() => this.confirm(this.p('unlisted')));
  }
  openEmbed(): void {
    this.embedOpen.set(true);
  }
  /** Signed-in Save first from the Embed dialog: the existing flow, including its confirmation. */
  saveForShortLink(): void {
    if (this.signedIn()) this.saveOnline();
  }
  async shareOnline(): Promise<void> {
    this.publicNotice.set('');
    try {
      const frame = this.snapshot(),
        localId = this.workspace.drafts.workspace().activeFiddleId;
      if (this.workspace.validationError() || this.hasParameterError())
        throw new Error(this.p('needsSave'));
      const saved = this.publication.shareReceipt();
      if (!saved) throw new Error(this.p('needsSave'));
      if (
        (await snapshotDigest(frame)) !== saved.digest ||
        exportSnapshot(frame) !== exportSnapshot(this.snapshot()) ||
        localId !== this.workspace.drafts.workspace().activeFiddleId ||
        this.hasParameterError() ||
        this.workspace.validationError()
      )
        throw new Error(this.p('needsSave'));
      await navigator.clipboard.writeText(saved.canonicalUrl);
      this.copiedLink.set(saved.canonicalUrl);
      this.publicNotice.set(this.p('copied'));
    } catch (error) {
      this.publicNotice.set(
        error instanceof Error ? error.message : this.t('failed'),
      );
    }
  }
  forkLocally(): void {
    const source = this.publication.shareReceipt() ?? this.latestReceipt();
    if (!source) return;
    let id: string | undefined;
    this.mutate((drafts) => {
      id = drafts.createFiddle(this.snapshot());
    });
    if (id) {
      void this.publication.setSource(id, source).then(
        () => this.publicNotice.set(this.p('forked')),
        (error) => this.publicNotice.set(String(error)),
      );
    }
  }
  readonly deleteConfirmation = () => this.confirm(this.p('deleteConfirm'));
  deleteOnline(): void {
    const saved = this.latestReceipt();
    if (saved)
      void this.publication.delete(
        this.workspace.drafts.workspace().activeFiddleId,
        saved.id,
        () => this.confirm(this.p('deleteConfirm')),
      );
    else this.publicNotice.set(this.p('signIn'));
  }
  retryDeletion(pending: PendingDeletion & { localId: string }): void {
    void this.publication.delete(pending.localId, pending.id, () =>
      this.confirm(this.p('deleteConfirm')),
    );
  }
  resolveRevision(): void {
    const saved = this.latestReceipt();
    if (saved)
      void this.publication.refreshBase(saved.id, (revision) =>
        this.confirm(
          this.locale() === 'ru'
            ? `Использовать ревизию ${revision} как основу следующего сохранения? Локальные правки останутся.`
            : `Use revision ${revision} as the next append base? Your local edits remain unchanged.`,
        ),
      );
  }
  closeRevisionHistory(): void {
    this.#historyGeneration++;
    this.#historyController?.abort();
    this.historyOpen.set(false);
    this.historyBusy.set(false);
    this.historyError.set('');
    this.revisionNumbers.set([]);
    this.comparison.set(null);
  }
  selectComparisonRevision(
    value: string,
    side: 'before' | 'after' = 'before',
  ): void {
    const revision = Number(value);
    if (this.revisionNumbers().includes(revision)) {
      this.#historyGeneration++;
      this.#historyController?.abort();
      this.historyBusy.set(false);
      (side === 'before' ? this.selectedRevision : this.comparisonRevision).set(
        revision,
      );
      this.comparison.set(null);
      this.historyError.set('');
    }
  }
  async revisionHistory(compare = false): Promise<void> {
    const source = this.latestReceipt();
    if (
      !source ||
      this.historyBusy() ||
      this.hasParameterError() ||
      this.workspace.validationError()
    )
      return;
    const key = this.handoffKey(),
      address = sourceAddress(location.href);
    const publicationContext = () =>
      JSON.stringify([
        this.#session?.uid,
        this.#session?.epoch(),
        this.latestReceipt(),
      ]);
    const initialPublication = publicationContext();
    const generation = ++this.#historyGeneration;
    this.#historyController?.abort();
    const controller = (this.#historyController = new AbortController());
    const beforeRevision = this.selectedRevision(),
      afterRevision = this.comparisonRevision();
    if (
      compare &&
      (!this.revisionNumbers().includes(beforeRevision) ||
        !this.revisionNumbers().includes(afterRevision))
    )
      return;
    this.historyOpen.set(true);
    this.historyBusy.set(true);
    this.historyError.set('');
    this.comparison.set(null);
    const current = () =>
      generation === this.#historyGeneration &&
      !controller.signal.aborted &&
      key === this.handoffKey() &&
      address === sourceAddress(location.href) &&
      initialPublication === publicationContext() &&
      (!compare ||
        (beforeRevision === this.selectedRevision() &&
          afterRevision === this.comparisonRevision()));
    try {
      // At most two bounded pinned GETs. Never send or replace the local draft.
      const saved = await readPublication(
        source.id,
        compare ? beforeRevision : undefined,
        fetch,
        controller.signal,
      );
      if (!current()) return;
      if (saved.receipt.revision > 100)
        throw new Error('Unsupported revision count.');
      if (compare) {
        const target =
          beforeRevision === afterRevision
            ? saved
            : await readPublication(
                source.id,
                afterRevision,
                fetch,
                controller.signal,
              );
        if (!current()) return;
        this.comparison.set({
          ...revisionDiff(saved.snapshot, target.snapshot),
          beforeRevision: saved.receipt.revision,
          afterRevision: target.receipt.revision,
          publicationId: saved.receipt.id,
        });
      } else {
        this.revisionNumbers.set(
          Array.from(
            { length: saved.receipt.revision },
            (_, index) => index + 1,
          ),
        );
        this.selectedRevision.set(
          Math.min(source.revision, saved.receipt.revision),
        );
        this.comparisonRevision.set(saved.receipt.revision);
      }
    } catch {
      if (current())
        this.historyError.set(
          this.locale() === 'ru'
            ? 'Ревизия недоступна. Повторите запрос. Локальные правки сохранены.'
            : 'Revision unavailable. Retry the read. Your local edits are preserved.',
        );
    } finally {
      if (current()) this.historyBusy.set(false);
      else if (generation === this.#historyGeneration)
        this.closeRevisionHistory();
    }
  }
  async openRoute(): Promise<void> {
    this.#queryRouteReady = false;
    this.#querySource = sourceAddress(location.href);
    this.applyLocalRoute();
    if (
      location.pathname === '/sql/example' ||
      location.pathname.startsWith('/sql/example/')
    ) {
      const route = CURATED_ROUTE.exec(location.pathname);
      if (!route) {
        this.curatedError.set(true);
        this.publicNotice.set(
          this.locale() === 'ru'
            ? 'Неизвестный пример. Повторите загрузку или создайте новый запрос.'
            : 'Unknown example. Retry or start a new query.',
        );
      } else
        await this.openIncoming(
          (signal) =>
            readCuratedExample(route[1], route[2], route[3], fetch, signal),
          false,
        );
      return;
    }
    const workspacePath = /^(?:\/(?:en|ru))?\/sql\/?$/.test(location.pathname);
    if (workspacePath && hasReadableEmbed(location.hash)) {
      // Embed "Open in QueryDock" carries the same readable fragment.
      const hash = location.hash;
      await this.openIncoming(
        async (signal) =>
          // Inside the import fence: an oversized link fails as a message.
          (await decodeEmbedFragment(withFragmentValue(hash, 'q'), signal))
            .snapshot,
        true,
      );
      return;
    }
    let portable: string | undefined;
    try {
      portable = incomingSnapshotFragment(location.hash);
    } catch (error) {
      this.publicNotice.set(
        error instanceof Error ? error.message : this.t('failed'),
      );
      return;
    }
    if (workspacePath && portable) {
      const snapshotFragment = portable;
      await this.openIncoming(
        (signal) => decodeSnapshotFragment(snapshotFragment, signal),
        true,
      );
      return;
    }
    const engineRoute =
      /^(?:\/(?:en|ru))?\/sql\/(postgres|sqlite|duckdb)(?:\/run)?\/?$/.exec(
        location.pathname,
      );
    if (engineRoute) {
      this.mutate((drafts) =>
        drafts.createFiddle(
          blankSnapshot(
            engineRoute[1] as QueryDockEngine,
            this.t('defaultTitle'),
          ),
        ),
      );
      this.acceptQueryRoute();
      return;
    }
    const route =
      /^\/sql\/([A-Za-z0-9_-]{16,128})(?:\/([1-9][0-9]*))?\/?$/.exec(
        location.pathname,
      );
    if (route)
      await this.openPublic(route[1], route[2] ? Number(route[2]) : undefined);
    else {
      const historicId = history.state?.querydockQuery?.localId;
      if (
        historicId &&
        this.workspace.drafts
          .workspace()
          .drafts.some((draft) => draft.id === historicId) &&
        historicId !== this.workspace.drafts.workspace().activeFiddleId
      )
        super.selectFiddle(historicId);
      this.acceptQueryRoute();
    }
  }
  /** Import a bounded portable link into a new local draft; execution requires Run. */
  private async openIncoming(
    load: (signal: AbortSignal) => Promise<QueryDockSnapshot>,
    portable: boolean,
  ): Promise<void> {
    if (
      !this.workspace.ready() ||
      this.workspace.validationError() ||
      this.hasParameterError()
    ) {
      this.publicNotice.set(this.t('editInvalid'));
      return;
    }
    this.curatedError.set(false);
    this.#linkedLocal.set(undefined);
    this.#queryRouteReady = false;
    this.#querySource = sourceAddress(location.href);
    const generation = ++this.#publicRead;
    this.#publicReadController?.abort();
    const controller = (this.#publicReadController = new AbortController());
    const address = location.href;
    const before = this.snapshot();
    const localId = this.workspace.drafts.workspace().activeFiddleId;
    this.publicNotice.set(
      this.locale() === 'ru'
        ? 'Открываем локальную копию…'
        : 'Opening a local copy…',
    );
    try {
      const snapshot = await load(controller.signal);
      if (
        generation !== this.#publicRead ||
        sourceAddress(address) !== sourceAddress(location.href)
      )
        return;
      if (
        !this.workspace.ready() ||
        before !== this.snapshot() ||
        localId !== this.workspace.drafts.workspace().activeFiddleId ||
        this.workspace.validationError() ||
        this.hasParameterError()
      ) {
        this.publicNotice.set(
          this.locale() === 'ru'
            ? 'Импорт отменён: черновик изменился. Ссылка и правки сохранены.'
            : 'Import cancelled because the draft changed. Your link and edits are preserved.',
        );
        return;
      }
      this.workspace.mutate((drafts) => drafts.createFiddle(snapshot));
      this.resetTransitionBuffers();
      const importedId = this.workspace.drafts.workspace().activeFiddleId;
      const curated = CURATED_ROUTE.exec(location.pathname);
      if (!portable && curated)
        this.lessonDrafts.update((lessons) => ({
          ...lessons,
          [importedId]: curated[3],
        }));
      this.acceptQueryRoute(snapshot.activeQueryId);
      await this.workspace.drafts.flush();
      if (
        generation !== this.#publicRead ||
        sourceAddress(address) !== sourceAddress(location.href)
      )
        return;
      if (
        this.workspace.drafts.status().phase === 'saved' &&
        importedId === this.workspace.drafts.workspace().activeFiddleId
      ) {
        // Strip private input only after its complete local draft is durably saved.
        if (portable) {
          history.replaceState(
            null,
            '',
            location.pathname +
              location.search +
              withoutEmbedFields(location.hash),
          );
          this.#querySource = sourceAddress(location.href);
        } else
          this.#linkedLocal.set({
            address,
            localId: importedId,
            snapshot: exportSnapshot(snapshot),
            kind: 'example',
          });
        this.publicNotice.set(
          portable
            ? this.locale() === 'ru'
              ? 'Запрос открыт локально. Ничего не выполнено; остальные черновики сохранены.'
              : 'Query opened locally. Nothing has run; your other drafts are preserved.'
            : this.locale() === 'ru'
              ? 'Готово к выполнению. Ничего не выполнено; остальные черновики сохранены.'
              : 'Ready to run. Nothing has run; your other drafts are preserved.',
        );
      } else {
        this.publicNotice.set(
          this.locale() === 'ru'
            ? 'Локальное сохранение не подтверждено. Сохраните исходную ссылку и скачайте JSON.'
            : 'Local saving is not confirmed. Keep the original link and download JSON.',
        );
      }
    } catch (error) {
      if (
        generation !== this.#publicRead ||
        sourceAddress(address) !== sourceAddress(location.href)
      )
        return;
      this.curatedError.set(!portable);
      // A readable embed link names the exact field or limit that failed.
      const detail =
        error instanceof EmbedFragmentError ? ' ' + error.message : '';
      this.publicNotice.set(
        portable
          ? (this.locale() === 'ru'
              ? 'Не удалось открыть ссылку. Проверьте формат и поддерживаемую версию движка. Черновики не изменены.'
              : 'Unable to open this link. Check its format and supported engine version. Your drafts are unchanged.') +
              detail
          : this.locale() === 'ru'
            ? 'Не удалось загрузить пример. Повторите загрузку или создайте новый запрос. Черновики не изменены.'
            : 'Unable to load this example. Retry or start a new query. Your drafts are unchanged.',
      );
    }
  }
  startBlankFromExample(): void {
    const before = this.workspace.drafts.workspace().activeFiddleId;
    this.createFiddle();
    if (before !== this.workspace.drafts.workspace().activeFiddleId) {
      this.curatedError.set(false);
      this.publicNotice.set('');
      this.navigateLocal(false);
    }
  }
  async openPublic(id: string, revision?: number): Promise<void> {
    if (!PUBLIC_ID.test(id)) return;
    if (
      !this.workspace.ready() ||
      this.workspace.validationError() ||
      this.hasParameterError()
    ) {
      this.publicNotice.set(this.t('editInvalid'));
      return;
    }
    this.#queryRouteReady = false;
    this.#querySource = sourceAddress(location.href);
    const generation = ++this.#publicRead;
    this.#publicReadController?.abort();
    const controller = (this.#publicReadController = new AbortController());
    const localId = this.workspace.drafts.workspace().activeFiddleId,
      before = exportSnapshot(this.snapshot()),
      address = location.href;
    const previousLink = this.#linkedLocal();
    this.#linkedLocal.set(undefined);
    try {
      await this.publication.initialize();
      const saved = await readPublication(
        id,
        revision,
        fetch,
        controller.signal,
      );
      if (
        generation !== this.#publicRead ||
        sourceAddress(address) !== sourceAddress(location.href) ||
        !this.workspace.ready() ||
        this.workspace.validationError() ||
        this.hasParameterError() ||
        localId !== this.workspace.drafts.workspace().activeFiddleId ||
        before !== exportSnapshot(this.snapshot())
      )
        throw new Error(
          'Draft changed while loading. Your edits are preserved.',
        );
      this.publication.markAvailable(saved.receipt.id);
      const savedJson = exportSnapshot(saved.snapshot);
      const existing = this.workspace.drafts
        .workspace()
        .drafts.find((draft) => {
          const data = this.publication.metadata()[draft.id];
          const known = [
            ...(data?.source ? [data.source] : []),
            ...Object.values(data?.receipts ?? {}),
          ];
          return (
            known.some(
              (r) =>
                r.id === saved.receipt.id &&
                r.revision === saved.receipt.revision &&
                r.digest === saved.receipt.digest,
            ) &&
            queryContentFingerprint(draft.snapshot) ===
              queryContentFingerprint(savedJson)
          );
        });
      let created = '';
      this.workspace.mutate((drafts) => {
        if (existing) {
          created = existing.id;
          drafts.selectFiddle(existing.id);
        } else created = drafts.createFiddle(saved.snapshot);
      });
      this.resetTransitionBuffers();
      // Remember the verified source even if persistence fails. The effect
      // changes its address only after the current complete draft is saved.
      this.#linkedLocal.set({
        address,
        localId: created,
        snapshot: savedJson,
        kind: 'public',
      });
      if (!existing) await this.publication.setSource(created, saved.receipt);
      if (
        generation !== this.#publicRead ||
        sourceAddress(address) !== sourceAddress(location.href) ||
        created !== this.workspace.drafts.workspace().activeFiddleId
      )
        return;
      this.acceptQueryRoute(saved.snapshot.activeQueryId);
      await this.workspace.drafts.flush();
      if (
        generation !== this.#publicRead ||
        sourceAddress(address) !== sourceAddress(location.href)
      )
        return;
      this.publicNotice.set(
        `${this.p('source')}: ${saved.receipt.id}/${saved.receipt.revision}`,
      );
    } catch (error) {
      if (
        generation !== this.#publicRead ||
        sourceAddress(address) !== sourceAddress(location.href)
      )
        return;
      if (!this.#linkedLocal() && previousLink?.address === address)
        this.#linkedLocal.set(previousLink);
      if (error instanceof PublicationApiError && error.status === 404)
        this.publication.markUnavailable(id);
      let unchanged = false;
      try {
        unchanged =
          localId === this.workspace.drafts.workspace().activeFiddleId &&
          before === exportSnapshot(this.snapshot());
      } catch {
        /* Invalid late edits are retained without an unrelated read error. */
      }
      if (unchanged) this.publicNotice.set(this.p('unavailable'));
    }
  }
  latestReceipt(): PublicationReceipt | undefined {
    const data = this.publication.currentMetadata(),
      uid = this.#session?.uid;
    if (uid)
      return (
        (Object.hasOwn(data.receipts, uid) ? data.receipts[uid] : undefined) ??
        data.source
      );
    return data.source ?? Object.values(data.receipts)[0];
  }
}
