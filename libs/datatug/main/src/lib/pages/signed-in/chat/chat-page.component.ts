import { DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { SneatAuthStateService } from '@sneat/auth-core';
import { firstValueFrom, Subject } from 'rxjs';
import { AgGridReadyDirective } from '@datatug/ag-grid';
import { AgGridAngular } from 'ag-grid-angular';
import { type CellClickedEvent, type ColDef, type SelectionChangedEvent } from 'ag-grid-community';
import {
  IonAlert, IonButton, IonButtons, IonCard, IonCardContent, IonChip, IonContent, IonItemDivider, IonFooter, IonHeader,
  IonPopover, IonIcon, IonInput, IonItem, IonLabel, IonMenuButton, IonModal,
  IonSelect, IonSelectOption, IonSegment, IonSegmentButton, IonSpinner, IonText, IonTextarea, IonTitle, IonToast, IonToolbar,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import {
  addOutline,
  bookmarkOutline,
  checkboxOutline,
  closeOutline,
  codeSlashOutline,
  ellipsisVerticalOutline,
  eyeOutline,
  folderOutline,
  gridOutline,
  listOutline,
  saveOutline,
  sendOutline,
  serverOutline,
} from 'ionicons/icons';
import { SneatDatatugPageTitleComponent } from '../../../components/page-title/sneat-datatug-page-title.component';
import { ProjectAIService, defaultsToBrowserSqlite, type ProjectAIContext } from '../../../chat/project-ai.service';
import { ManagedAIGatewayService } from '../../../chat/managed-ai-gateway.service';
import { isChinookChatProject } from '../../../chat/chinook-chat-project';
import { ChatInterpretService } from '../../../chat/chat-interpret.service';
import { ChinookChatDataService } from '../../../chat/chinook-chat-data.service';
import { ChatProviderService, providerPresets } from '../../../chat/chat-provider.service';
import { ChatJoinChoice, ChatProvider, ChatTurn, CHINOOK_SCHEMA } from '../../../chat/chat.types';
import { isJoinedTugQLQuery } from '@dalgo/core';
import { ChatSession, ChatSessionService } from '../../../chat/chat-session.service';
import {
  chatBookmarkRows, ChatBookmark, ChatContextKind, ChatContextReference, ChatDock, ChatWorkspaceAction, emptyChatWorkspace,
} from '../../../chat/chat-workspace';
import { chatTugqlYaml, chatSQLite } from '../../../chat/chat-query-format';
import { chatErrorView, type ChatErrorView } from '../../../chat/chat-error-message';
import { ChatJoinService } from '../../../chat/chat-join.service';
import { ChatJoinAmbiguityError, ChatJoinCandidate, ambiguousChatJoinRequest, chatJoinCandidateLabel, validateChatJoinChoice } from '../../../chat/chat-joins';
import { IProjectRef, equalProjectRef, isSharedProjectRef, isLocalProjectRef } from '../../../core/project-context';
import { ProjectTracker } from '../../../services/nav/contexts/project.tracker';
import { DatatugNavContextService } from '../../../services/nav/datatug-nav-context.service';
import { ChatSessionsNavService } from '../../../chat/chat-sessions-nav.service';
import { ProjectAIEligibilityService, type ProjectAIEligibility } from '../../../services/project/project-ai-eligibility.service';

type SponsorEligibilityCheck =
  | { readonly kind: 'allowed' }
  | { readonly kind: 'stale' }
  | { readonly kind: 'denied'; readonly message: string };

/** Only prefixes that identify one provider: a plain `sk-` key can be OpenAI or DeepSeek, so it changes nothing. */
export function providerPresetFromKey(apiKey: string): 'Anthropic' | 'OpenAI' | undefined {
  const key = apiKey.trim();
  if (key.startsWith('sk-ant-')) return 'Anthropic';
  if (key.startsWith('sk-proj-') || key.startsWith('sk-svcacct-')) return 'OpenAI';
  return undefined;
}

const phoneQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(max-width: 540px)') : undefined;
const pendingQuestionKey = 'datatug.chat.pendingQuestion';
const pendingQuestionMaxAgeMs = 30 * 60 * 1000;

/** The page a pending question belongs to. A GitHub project's `?ref=` is part of which project it is. */
function chatPath(url: string | undefined): string {
  const [path, query] = (url || '').split('#')[0].split('?');
  const ref = new URLSearchParams(query).get('ref');
  return ref ? `${path}?ref=${ref}` : path;
}

/**
 * Storage can be unavailable (private mode, blocked site data); the question then just does not survive a redirect.
 * An old question is dropped: it runs by itself once AI is ready, and that should follow the asking.
 */
function readPendingQuestion(url: string | undefined): string {
  try {
    const saved = JSON.parse(sessionStorage.getItem(pendingQuestionKey) || 'null') as { path?: string; question?: string; at?: number } | null;
    const fresh = !!saved?.at && Date.now() - saved.at < pendingQuestionMaxAgeMs;
    return fresh && saved?.path === chatPath(url) ? saved?.question || '' : '';
  } catch {
    return '';
  }
}

function writePendingQuestion(url: string | undefined, question: string): void {
  try {
    if (question) sessionStorage.setItem(pendingQuestionKey, JSON.stringify({ path: chatPath(url), question, at: Date.now() }));
    else sessionStorage.removeItem(pendingQuestionKey);
  } catch {
    // See readPendingQuestion.
  }
}

addIcons({ addOutline, bookmarkOutline, checkboxOutline, closeOutline, codeSlashOutline, ellipsisVerticalOutline, eyeOutline, folderOutline, gridOutline, listOutline, saveOutline, sendOutline, serverOutline });

const contextIcons: Record<ChatContextKind, string> = {
  project: 'folder-outline',
  source: 'server-outline',
  table: 'grid-outline',
  query: 'code-slash-outline',
  recordset: 'list-outline',
  view: 'eye-outline',
  selection: 'checkbox-outline',
  bookmark: 'bookmark-outline',
};

@Component({
  selector: 'sneat-datatug-chat-page',
  templateUrl: './chat-page.component.html',
  styleUrls: ['./chat-page.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule, DecimalPipe, NgTemplateOutlet, AgGridAngular, AgGridReadyDirective, IonHeader, IonToolbar, IonButtons, IonMenuButton,
    IonTitle, IonContent, IonCard, IonCardContent, IonChip, IonItemDivider, IonFooter, IonModal,
    IonSelect, IonSelectOption, IonPopover, IonIcon, IonInput, IonButton, IonItem, IonLabel, IonText,
    IonSpinner, IonSegment, IonSegmentButton, IonTextarea, IonToast, IonAlert, SneatDatatugPageTitleComponent, RouterLink,
  ],
})
export class ChatPageComponent {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly joiner = inject(ChatJoinService);
  private readonly candidateCache = new WeakMap<ChatTurn, readonly ChatJoinCandidate[]>();
  private readonly candidateErrors = new WeakMap<ChatTurn, ChatErrorView>();
  private cellAnchor?: { recordSetId: string; sourceRow: number; column: string };
  private readonly gridRowCache = new WeakMap<readonly Record<string, unknown>[], Record<string, unknown>[]>();
  private readonly gridColumnCache = new WeakMap<readonly Record<string, unknown>[], Map<string, ColDef[]>>();
  private readonly dockRowCache = new Map<string, {
    state: ReturnType<typeof emptyChatWorkspace>; turns: readonly ChatTurn[]; rows: Record<string, unknown>[];
  }>();
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router, { optional: true });
  private readonly destroyRef = inject(DestroyRef);
  private readonly trackerDestroyed = new Subject<void>();
  private readonly projectTracker = new ProjectTracker(this.trackerDestroyed, this.route);
  private readonly auth = inject(SneatAuthStateService);
  private readonly projectAI = inject(ProjectAIEligibilityService);
  private authRevision = signal(0);
  private authIdentity = signal<string | undefined>(undefined);
  readonly projectRefRouteValid = signal(true);
  readonly projectRef = signal<IProjectRef | undefined>(undefined);
  private authInitialized = signal(false);
  private readonly interpreter = inject(ChatInterpretService);
  private readonly data = inject(ChinookChatDataService);
  private readonly sessionStore = inject(ChatSessionService);
  readonly providers = inject(ChatProviderService);

  private readonly projectAssistant = inject(ProjectAIService);
  readonly managedGateway = inject(ManagedAIGatewayService);
  private readonly sessionsNav = inject(ChatSessionsNavService);
  readonly managed = signal(!this.providers.selectedId() || this.providers.selectedId() === '__managed__');
  readonly projectContext = signal<ProjectAIContext | undefined>(undefined);
  readonly environment = signal(this.route.snapshot.queryParamMap?.get('env') || '');
  readonly connectionId = signal(this.route.snapshot.queryParamMap?.get('aiConnection') || '');
  readonly runtimeId = signal(this.route.snapshot.queryParamMap?.get('aiRuntime') || '');
  readonly pinnedBrowserAvailable = computed(() => !!this.projectContext()?.connections.find((item) => item.id === this.connectionId())?.browserFixture);
  readonly serverProject = computed(() => !!this.projectRef() && (isLocalProjectRef(this.projectRef()) || isSharedProjectRef(this.projectRef() as IProjectRef)));
  /** The default runtime's label: a DataTug Cloud project's pinned DemoDB.dev entry runs in the browser by default. */
  readonly defaultRuntimeLabel = computed(() => {
    const ref = this.projectRef();
    const connection = this.projectContext()?.connections.find((item) => item.id === this.connectionId());
    if (ref && defaultsToBrowserSqlite(ref as IProjectRef, connection)) return 'Project default (browser SQLite)';
    return this.serverProject() ? 'Project server (saved queries)' : 'Project default (pinned source)';
  });
  readonly workingCopies = computed(() => this.projectAssistant.workingCopies(this.projectContext(), this.connectionId()));
  readonly demoProject = computed(() => isChinookChatProject(this.storeId(), this.projectId()));
  private requestController?: AbortController;
  private contextController?: AbortController;

  readonly storeId = signal(this.route.snapshot.paramMap.get('storeId') || this.route.parent?.snapshot.paramMap.get('storeId') || '');
  readonly projectId = signal(this.route.snapshot.paramMap.get('projectId') || this.route.parent?.snapshot.paramMap.get('projectId') || '');
  private readonly currentProject = toSignal(inject(DatatugNavContextService).currentProject, { initialValue: undefined });
  /** The project's human title (as in the page header), falling back to its id while the summary loads. */
  readonly projectTitle = computed(() => {
    const project = this.currentProject();
    const id = this.projectId();
    const current = project?.ref?.projectId === id ? project : undefined;
    return current?.brief?.title || current?.summary?.title || id;
  });
  /** Managed AI needs a signed-in DataTug account; a signed-out visitor gets a sign-in prompt, not an allowance error. */
  private readonly authStatus = signal<string | undefined>(undefined);
  readonly signedOut = computed(() => this.authInitialized() && !this.authIdentity());
  readonly seedState = signal<'loading' | 'ready' | 'error'>('loading');
  readonly seedError = signal<string | undefined>(undefined);
  readonly turns = signal<readonly ChatTurn[]>([]);
  readonly sessions = signal<readonly ChatSession[]>([]);
  readonly workspace = signal(emptyChatWorkspace());
  readonly savedSelections = computed(() => Object.values(this.workspace().selections));
  readonly bookmarks = signal<readonly ChatBookmark[]>([]);
  readonly allBookmarks = signal<readonly ChatBookmark[]>([]);
  readonly bookmarkSearch = signal('');
  readonly bookmarkTags = signal('');
  readonly openBookmark = signal<ChatBookmark | undefined>(undefined);
  readonly tables = CHINOOK_SCHEMA.tables;
  readonly currentSelection = computed(() => {
    const state = this.workspace();
    return state.currentSelectionId ? state.selections[state.currentSelectionId] : undefined;
  });
  readonly selectedRows = computed(() => {
    const selection = this.currentSelection();
    const view = selection && this.workspace().views[selection.viewId];
    const turn = this.turns().find((item) => item.recordSetId === view?.recordSetId);
    return selection && turn?.rows ? selection.rows.map((index) => turn.rows?.[index]).filter((row): row is Record<string, unknown> => !!row) : [];
  });
  readonly activeSessionId = signal('');
  readonly activeSessionTitle = computed(() => this.sessions().find((session) => session.id === this.activeSessionId())?.title || 'Chat session');
  readonly sessionBusy = signal(false);
  /** The workspace save in flight (resolved when none is), so a later grid selection can wait for it. */
  private workspaceActionInFlight: Promise<void> = Promise.resolve();
  /** The newest grid selection not yet saved; only the latest state matters. */
  private pendingGridSelection?: { recordSetId: string; rows: number[] };
  private gridSelectionFlushing = false;
  readonly sessionState = signal<'loading' | 'ready' | 'error'>('loading');
  readonly sessionError = signal<string | undefined>(undefined);
  readonly renameModalOpen = signal(false);
  readonly sessionTitleDraft = signal('');
  readonly sessionAction = signal<{ kind: 'clear' | 'delete'; id: string } | undefined>(undefined);
  readonly sessionAlertHeader = computed(() => this.sessionAction()?.kind === 'clear' ? 'Clear chat?' : 'Delete chat?');
  readonly sessionAlertMessage = computed(() => this.sessionAction()?.kind === 'clear'
    ? 'Remove this chat’s messages and saved results? The chat will remain.'
    : 'Remove this chat and all its saved results?');
  readonly sessionAlertButtons = [
    { text: 'Cancel', role: 'cancel' },
    { text: 'Confirm', role: 'confirm', handler: () => { void this.confirmSessionAction(); } },
  ];
  readonly turnTabs = signal<Readonly<Record<string, 'rows' | 'tugql' | 'sql' | 'metrics'>>>({});
  readonly question = signal('');
  readonly submitting = signal(false);
  readonly workspaceActionBlocked = computed(() => this.submitting() || this.sessionBusy() || this.sessionState() !== 'ready');
  readonly providerModalOpen = signal(false);
  /** Chat settings (allowance, environment, connection, runtime) open in a modal, not the composer footer. */
  readonly settingsOpen = signal(false);
  /** What the composer's source chip reads: the environment and connection a question runs against. */
  readonly settingsSummary = computed(() =>
    [this.environment(), this.connectionId()].filter(Boolean).join(' · ') || 'Chat settings',
  );
  /** The sign-in offer waits for auth to answer: a signed-in visitor is `authenticating` until their token arrives. */
  readonly offerSignIn = computed(() => this.authStatus() === 'notAuthenticated');
  /** The chosen AI cannot answer yet: Managed AI needs sign-in, your own provider needs saving. */
  readonly aiNeedsSetup = computed(() => (this.managed() ? this.signedOut() : !this.selectedProvider()));
  /** A question asked before AI was set up. It survives the sign-in redirect and runs once AI is ready. */
  readonly pendingQuestion = signal(readPendingQuestion(this.router?.url));
  /** The visitor chose an AI that needs setup, before asking anything. */
  readonly setupRequested = signal(false);
  readonly setupCardVisible = computed(() => this.aiNeedsSetup() && (!!this.pendingQuestion() || this.setupRequested()));
  /** Locked only while the card can unlock it: once AI is set up the question is back in the input. */
  readonly inputLocked = computed(() => this.setupCardVisible() && !!this.pendingQuestion());
  /** AI setup just finished: the question restored to the input, sent when its context is ready unless it was edited. */
  private readonly sendWhenReady = signal<string | undefined>(undefined);
  /** Why Send is blocked by the data source, shown above the composer with a link to Chat settings. */
  readonly sendBlockedReason = computed(() => {
    const context = this.projectContext();
    if (!context) return '';
    const connection = this.connectionId();
    if ((this.managed() || !this.demoProject() || connection) && !connection)
      return 'Choose a connection to ask about.';
    if (connection && !this.connectionAvailable(connection))
      return 'Choose a connection available in the selected environment.';
    return '';
  });
  /** Everything but the question itself that a question needs before it can run. */
  private readonly contextBlocked = computed(() =>
    ((this.managed() || !this.demoProject() || !!this.connectionId()) && (!this.projectContext() || !this.connectionId()))
    || this.seedState() !== 'ready' || this.sessionState() !== 'ready' || this.submitting() || this.sessionBusy());
  /** Attaching files is planned; until then the button says so. */
  readonly attachNoticeOpen = signal(false);
  /** The composer's phone layout moves the AI dropdown into the chip flow, so the template needs to know. */
  readonly phone = signal(phoneQuery?.matches ?? false);
  /** Asking never waits for AI setup: the setup card answers that send. */
  readonly sendDisabled = computed(() => !this.question().trim() || this.submitting() || (!this.aiNeedsSetup() && this.contextBlocked()));
  readonly providerChoice = signal(this.providers.selectedId() || '__managed__');
  readonly providerError = signal<string | undefined>(undefined);
  readonly editingId = signal<string | undefined>(undefined);
  readonly presetName = signal('DeepSeek');
  readonly draft = signal<Omit<ChatProvider, 'id'>>({ ...providerPresets['DeepSeek'], apiKey: '' });
  readonly selectedProvider = computed(() => this.providers.providers().find((item) => item.id === this.providers.selectedId()));
  readonly focusedJoin = signal<{ turnId: string; candidateId: string } | undefined>(undefined);
  /** Plain-language text for a failed chat session or local data load; the raw message is kept as the technical detail. */
  readonly sessionErrorView = computed(() => this.failureOf(this.sessionError(), 'Something went wrong with this chat session.'));
  readonly seedErrorView = computed(() => this.failureOf(this.seedError(), 'Project context could not be loaded.'));
  /** Plain-language text for a failed turn; the stored `turn.error` keeps the engine's own message. */
  readonly errorView = chatErrorView;

  constructor() {
    effect(() => {
      if (this.aiNeedsSetup()) return;
      const pending = this.pendingQuestion();
      untracked(() => {
        this.setupRequested.set(false);
        if (!pending) return;
        this.setPendingQuestion('');
        this.question.set(pending);
        this.sendWhenReady.set(pending);
      });
    });
    effect(() => {
      const restored = this.sendWhenReady();
      if (restored === undefined || this.contextBlocked()) return;
      untracked(() => {
        this.sendWhenReady.set(undefined);
        if (this.question().trim() === restored) void this.submit();
      });
    });
    effect(() => {
      if (!this.setupCardVisible()) return;
      // In a long chat the card lands below the fold, while Send has just locked the input.
      setTimeout(() => this.host.nativeElement.querySelector('.ai-setup-card')?.scrollIntoView?.({ block: 'nearest' }));
    });
    effect(() => {
      const ref = this.projectRef();
      this.sessionsNav.publish(ref, this.sessions(), this.activeSessionId(), this.submitting() || this.sessionBusy(), untracked(() => this.router?.url));
    });
    effect(() => {
      const request = this.sessionsNav.request();
      if (!request || this.sessionState() !== 'ready' || this.sessionBusy() || this.submitting()) return;
      untracked(() => {
        this.sessionsNav.request.set(undefined);
        void (request.kind === 'new' ? this.newSession() : this.switchSession(request.id));
      });
    });
    this.auth.authState.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((state) => {
      const identity = state.status === 'authenticated' ? state.user?.uid : undefined;
      this.authStatus.set(state.status);
      const changed = this.authIdentity() !== identity;
      if (changed) this.authRevision.update((revision) => revision + 1);
      this.authIdentity.set(identity);
      if (!this.authInitialized()) this.managedGateway.reset();
      if (this.authInitialized() && changed) this.resetCurrentSession(true);
      this.authInitialized.set(true);
    });
    this.projectTracker.projectRef.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (ref) => this.updateProjectRef(ref),
      error: () => this.invalidateProjectRef(),
    });
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      const environment = params.get('env') || '';
      const connection = params.get('aiConnection') || '';
      const runtime = params.get('aiRuntime') || '';
      if (environment !== this.environment() || connection !== this.connectionId() || runtime !== this.runtimeId()) { this.environment.set(environment); this.connectionId.set(connection); this.runtimeId.set(runtime); this.resetCurrentSession(true); }
    });
    const onPhoneChange = (event: MediaQueryListEvent) => this.phone.set(event.matches);
    phoneQuery?.addEventListener('change', onPhoneChange);
    this.destroyRef.onDestroy(() => {
      phoneQuery?.removeEventListener('change', onPhoneChange);
      this.sessionsNav.request.set(undefined);
      this.sessionsNav.publish(this.projectRef(), this.sessions(), this.activeSessionId(), false, this.router?.url);
      this.requestController?.abort();
      this.contextController?.abort();
      this.managedGateway.reset();
      this.trackerDestroyed.next();
      this.trackerDestroyed.complete();
    });
  }

  /** Ionic reuses this page when navigating back, without a signal change: show its chats again. */
  ionViewWillEnter(): void {
    this.sessionsNav.publish(this.projectRef(), this.sessions(), this.activeSessionId(), this.submitting() || this.sessionBusy(), this.router?.url);
  }

  async newSession(): Promise<void> {
    if (this.submitting() || this.sessionBusy()) return;
    this.cancelSetup();
    this.sessionBusy.set(true);
    const scope = this.scope();
    const ref = this.projectRef();
    const authRevision = this.authRevision();
    const authIdentity = this.authIdentity();
    try {
      const session = await this.sessionStore.create(scope);
      if (!this.isCurrentContext(scope, ref, authRevision, authIdentity)) return;
      await this.refreshSessions();
      if (!this.isCurrentContext(scope, ref, authRevision, authIdentity)) return;
      this.activeSessionId.set(session.id);
      this.turns.set([]);
      this.turnTabs.set({});
      this.workspace.set(session.workspace || emptyChatWorkspace());
      this.sessionState.set('ready');
      this.sessionError.set(undefined);
    } catch (error) {
      if (this.isCurrentContext(scope, ref, authRevision, authIdentity)) this.showSessionError(error);
    } finally {
      if (this.isCurrentContext(scope, ref, authRevision, authIdentity)) this.sessionBusy.set(false);
    }
  }

  retrySessions(): void {
    void this.restoreSessions();
  }

  async switchSession(id: string): Promise<void> {
    if (!id || id === this.activeSessionId() || this.submitting() || this.sessionBusy()) return;
    this.cancelSetup();
    const scope = this.scope();
    const ref = this.projectRef();
    const authRevision = this.authRevision();
    const authIdentity = this.authIdentity();
    this.sessionBusy.set(true);
    this.activeSessionId.set(id);
    this.turns.set([]);
    this.turnTabs.set({});
    try {
      this.sessionState.set('loading');
      const restored = await this.sessionStore.load(scope, id);
      if (!this.isCurrentContext(scope, ref, authRevision, authIdentity)) return;
      await this.sessionStore.activate(scope, id);
      if (!this.isCurrentContext(scope, ref, authRevision, authIdentity)) return;
      this.turns.set(restored.turns);
      this.workspace.set(restored.session.workspace || emptyChatWorkspace());
      this.turnTabs.set({});
      await this.refreshSessions();
      if (!this.isCurrentContext(scope, ref, authRevision, authIdentity)) return;
      this.sessionState.set('ready');
      this.sessionError.set(undefined);
    } catch (error) {
      if (this.isCurrentContext(scope, ref, authRevision, authIdentity)) {
        this.showSessionError(error);
        this.sessionState.set('error');
      }
    } finally {
      if (this.isCurrentContext(scope, ref, authRevision, authIdentity)) this.sessionBusy.set(false);
    }
  }

  async selectSessionAction(popover: Pick<IonPopover, 'dismiss'>, kind: 'rename' | 'clear' | 'delete'): Promise<void> {
    const id = this.activeSessionId();
    if (!id || this.submitting() || this.sessionBusy()) return;
    const scope = this.scope();
    const ref = this.projectRef();
    const authRevision = this.authRevision();
    const authIdentity = this.authIdentity();
    // Finish the menu's overlay lifecycle before presenting another overlay.
    if (!await popover.dismiss()) return;
    if (this.destroyRef.destroyed || !this.isCurrentContext(scope, ref, authRevision, authIdentity) || id !== this.activeSessionId() || this.submitting() || this.sessionBusy()) return;
    if (kind === 'rename') this.openRename();
    else this.askSessionAction(kind);
  }

  openRename(): void {
    const session = this.sessions().find((item) => item.id === this.activeSessionId());
    if (!session) return;
    this.sessionTitleDraft.set(session.title);
    this.renameModalOpen.set(true);
  }

  async saveRename(): Promise<void> {
    if (this.sessionBusy() || this.submitting()) return;
    const scope = this.scope();
    const id = this.activeSessionId();
    const ref = this.projectRef();
    const authRevision = this.authRevision();
    const authIdentity = this.authIdentity();
    this.sessionBusy.set(true);
    try {
      await this.sessionStore.rename(scope, id, this.sessionTitleDraft());
      if (!this.isCurrentContext(scope, ref, authRevision, authIdentity) || id !== this.activeSessionId()) return;
      await this.refreshSessions();
      if (!this.isCurrentContext(scope, ref, authRevision, authIdentity) || id !== this.activeSessionId()) return;
      this.renameModalOpen.set(false);
      this.sessionError.set(undefined);
    } catch (error) {
      if (this.isCurrentContext(scope, ref, authRevision, authIdentity)) this.showSessionError(error);
    } finally {
      if (this.isCurrentContext(scope, ref, authRevision, authIdentity)) this.sessionBusy.set(false);
    }
  }

  askSessionAction(kind: 'clear' | 'delete'): void {
    const id = this.activeSessionId();
    if (id && !this.submitting() && !this.sessionBusy()) this.sessionAction.set({ kind, id });
  }

  async confirmSessionAction(): Promise<void> {
    const action = this.sessionAction();
    if (!action || this.sessionBusy() || this.submitting()) return;
    const scope = this.scope();
    const ref = this.projectRef();
    const authRevision = this.authRevision();
    const authIdentity = this.authIdentity();
    this.sessionBusy.set(true);
    try {
      if (action.kind === 'clear') {
        await this.sessionStore.clear(scope, action.id);
        if (this.isCurrentContext(scope, ref, authRevision, authIdentity) && action.id === this.activeSessionId()) this.turns.set([]);
        if (this.isCurrentContext(scope, ref, authRevision, authIdentity) && action.id === this.activeSessionId()) this.workspace.set(emptyChatWorkspace());
      } else {
        await this.sessionStore.delete(scope, action.id);
        if (this.isCurrentContext(scope, ref, authRevision, authIdentity) && action.id === this.activeSessionId()) {
          this.activeSessionId.set('');
          this.turns.set([]);
          this.workspace.set(emptyChatWorkspace());
        }
      }
      if (this.isCurrentContext(scope, ref, authRevision, authIdentity)) await this.restoreSessions();
    } catch (error) {
      if (this.isCurrentContext(scope, ref, authRevision, authIdentity)) this.showSessionError(error);
    } finally {
      if (this.isCurrentContext(scope, ref, authRevision, authIdentity)) this.sessionBusy.set(false);
    }
  }

  choosePreset(name: string): void {
    this.presetName.set(name);
    this.editingId.set(undefined);
    this.draft.set({ ...this.providers.preset(name), apiKey: '' });
    this.providerError.set(undefined);
  }

  edit(provider: ChatProvider): void {
    this.providerModalOpen.set(true);
    this.editingId.set(provider.id);
    this.presetName.set(provider.name in providerPresets ? provider.name : 'DeepSeek');
    this.draft.set({ name: provider.name, protocol: provider.protocol, baseUrl: provider.baseUrl, model: provider.model, apiKey: provider.apiKey });
    this.providerError.set(undefined);
  }

  updateDraft(field: keyof Omit<ChatProvider, 'id'>, value: string): void {
    this.draft.update((draft) => ({ ...draft, [field]: value } as Omit<ChatProvider, 'id'>));
    this.providerError.set(undefined);
  }

  /** The setup card's provider field: a plain `sk-` key says nothing about its provider, so choosing one keeps it. */
  chooseSetupPreset(name: string): void {
    const apiKey = this.draft().apiKey;
    this.choosePreset(name);
    this.updateDraft('apiKey', apiKey);
  }

  /** A new provider's key field: a key that names its provider selects it, unless the endpoint was already changed by hand. */
  updateSetupKey(apiKey: string): void {
    const preset = providerPresetFromKey(apiKey);
    const draft = this.draft(), current = this.providers.preset(this.presetName());
    const untouched = !this.editingId() && draft.baseUrl === current.baseUrl && draft.name === current.name && draft.model === current.model;
    if (preset && preset !== this.presetName() && untouched) this.choosePreset(preset);
    this.updateDraft('apiKey', apiKey);
  }

  saveProvider(): void {
    const draft = this.draft();
    if (!draft.name.trim() || !draft.baseUrl.trim() || !draft.model.trim() || !draft.apiKey.trim()) {
      this.providerError.set('Enter a name, base URL, model, and API key.');
      return;
    }
    const provider = this.providers.save(draft, this.editingId());
    this.managed.set(false);
    this.providers.select(provider.id);
    this.providerChoice.set(provider.id);
    this.resetCurrentSession(true);
    this.choosePreset('DeepSeek');
    this.providerModalOpen.set(false);
  }

  selectProvider(value: string): void {
    if (value === '__managed__') { this.providers.select(value); this.managed.set(true); this.providerChoice.set(value); this.setupRequested.set(this.signedOut()); this.resetCurrentSession(true); return; }
    if (value === '__add_provider__' || value === '__manage_providers__') {
      if (value === '__add_provider__') this.choosePreset('DeepSeek');
      this.settingsOpen.set(false);
      this.providerModalOpen.set(true);
      return;
    }
    if (this.managed()) { this.managed.set(false); this.resetCurrentSession(true); }
    this.providers.select(value);
    this.providerChoice.set(this.managed() ? '__managed__' : this.providers.selectedId() || '');
  }

  contextIcon(kind: ChatContextKind): string {
    return contextIcons[kind] ?? 'list-outline';
  }

  /** Enter sends; Shift+Enter starts a new line. */
  onQuestionEnter(event: Event): void {
    // Enter while composing confirms an IME candidate; it is not a request to send.
    const key = event as KeyboardEvent;
    if (key.shiftKey || key.isComposing || key.keyCode === 229) return;
    event.preventDefault();
    if (!this.sendDisabled()) void this.submit();
  }

  /** The add and manage entries only open a dialog, so the dropdown goes back to showing the AI in use. */
  onProviderChange(event: Event): void {
    const select = event.target as HTMLIonSelectElement;
    this.selectProvider(select.value);
    if (select.value === '__add_provider__' || select.value === '__manage_providers__') {
      select.value = this.managed() ? '__managed__' : this.providers.selectedId() || '';
    }
  }

  /** Give up on setup for now: the question goes back to the input, unsent. */
  cancelSetup(): void {
    const pending = this.pendingQuestion();
    this.clearSetupPrompt();
    if (pending) this.question.set(pending);
  }

  /** The setup card's "More options": the full provider form, keeping what the card already holds. */
  openProviderOptions(): void {
    this.settingsOpen.set(false);
    this.providerModalOpen.set(true);
  }

  closeProviderModal(): void {
    this.providerModalOpen.set(false);
    this.providerError.set(undefined);
    // Editing borrowed the draft; otherwise it is what the setup card holds, so "More options" and back keeps it.
    if (this.editingId()) this.choosePreset('DeepSeek');
    this.providerChoice.set(this.managed() ? '__managed__' : this.providers.selectedId() || '');
  }

  removeProvider(provider: ChatProvider): void {
    this.providers.remove(provider.id);
    this.providerChoice.set(this.managed() ? '__managed__' : this.providers.selectedId() || '');
    if (this.editingId() === provider.id) this.choosePreset('DeepSeek');
  }

  connectionAvailable(id: string | undefined): boolean {
    const connection = this.projectContext()?.connections.find((item) => item.id === id);
    return !!connection && (connection.environment === undefined || connection.environment === this.environment()) &&
      (connection.environments === undefined || connection.environments.includes(this.environment()));
  }

  changeAIContext(kind: 'environment' | 'connection' | 'runtime', value: string): void {
    if (kind === 'environment') this.environment.set(value);
    else if (kind === 'connection') { this.connectionId.set(value); this.runtimeId.set(''); }
    else this.runtimeId.set(value);
    this.resetCurrentSession(true);
    void this.router?.navigate([], { relativeTo: this.route, queryParamsHandling: 'merge', queryParams: { env: this.environment() || null, aiConnection: this.connectionId() || null, aiRuntime: this.runtimeId() || null }, replaceUrl: true });
  }

  cancelRequest(): void { this.requestController?.abort(); }

  async refreshAllowance(): Promise<void> {
    try { await this.managedGateway.usage(); } catch { /* The gateway exposes the unavailable state inline. */ }
  }

  private async submitManaged(): Promise<void> {
    const question = this.question().trim();
    const projectRef = this.projectRef();
    const context = this.projectContext();
    const sessionId = this.activeSessionId();
    if (!question || !projectRef || !context || !sessionId || this.submitting() || this.sessionBusy() || this.sessionState() !== 'ready') return;
    const scope = this.scope(), authRevision = this.authRevision(), authIdentity = this.authIdentity();
    if (this.managed() && !authIdentity) { this.sessionError.set('Sign in to use Managed AI. No provider API key is needed.'); return; }
    if (!this.managed() && !this.selectedProvider()) { this.sessionError.set('Choose your own provider or Managed AI.'); return; }
    const provider = this.managed() ? undefined : this.selectedProvider();
    const allowance = this.managedGateway.allowance();
    if (!provider && allowance && allowance.used >= allowance.limit) { this.sessionError.set('Your Managed AI allowance is exhausted. Wait for the reset or explicitly choose your own provider.'); return; }
    const controller = new AbortController();
    this.requestController = controller;
    this.submitting.set(true);
    let id: string | undefined;
    const current = () => this.isCurrentRequest(scope, sessionId, projectRef, authRevision, authIdentity);
    try {
      const eligibility = await this.checkSponsorEligibility(scope, sessionId, projectRef, authRevision, authIdentity);
      if (eligibility.kind !== 'allowed') { if (eligibility.kind === 'denied' && current()) this.sessionError.set(eligibility.message); return; }
      controller.signal.throwIfAborted();
      const pending = await this.sessionStore.appendQuestion(scope, sessionId, question);
      id = pending.id;
      if (!current()) { await this.cancelStaleQuestion(scope, sessionId, id); return; }
      this.question.set('');
      this.turns.update((turns) => [...turns, pending]);
      const latestEligibility = await this.checkSponsorEligibility(scope, sessionId, projectRef, authRevision, authIdentity);
      if (latestEligibility.kind !== 'allowed') throw new Error(latestEligibility.kind === 'denied' ? latestEligibility.message : 'The request context changed.');
      if (!current()) { await this.cancelStaleQuestion(scope, sessionId, id); return; }
      const result = await this.projectAssistant.answer(context, this.environment(), this.connectionId(), question, this.turns(), controller.signal, provider, this.runtimeId() || undefined);
      if (!current()) { await this.cancelStaleQuestion(scope, sessionId, id); return; }
      controller.signal.throwIfAborted();
      const completed = await this.sessionStore.completeQuery(scope, sessionId, id, { ...result, source: `${scope}/project-query` });
      if (current()) { this.replaceTurn(id, completed); await this.refreshSessions(); }
    } catch (error) {
      if (!current()) { if (id) await this.cancelStaleQuestion(scope, sessionId, id); return; }
      const message = controller.signal.aborted ? 'This request was cancelled. Ask again when ready.' : error instanceof Error ? error.message : 'Managed AI could not answer this question.';
      if (id) this.replaceTurn(id, await this.sessionStore.failQuestion(scope, sessionId, id, message));
      else this.sessionError.set(message);
    } finally {
      if (current()) this.submitting.set(false);
      if (this.requestController === controller) this.requestController = undefined;
    }
  }

  async submit(): Promise<void> {
    if (this.aiNeedsSetup()) {
      const asked = this.question().trim();
      if (asked) { this.setPendingQuestion(asked); this.question.set(''); }
      return;
    }
    if (this.managed() || !this.demoProject() || this.connectionId()) { await this.submitManaged(); return; }
    const question = this.question().trim();
    const provider = this.selectedProvider();
    if (!question || !provider || this.seedState() !== 'ready' || this.sessionState() !== 'ready' || !this.activeSessionId() || this.submitting() || this.sessionBusy()) return;
    const scope = this.scope();
    const sessionId = this.activeSessionId();
    const projectRef = this.projectRef();
    if (!projectRef || !this.projectRefRouteValid()) {
      this.showSessionError(new Error('Project AI access could not be verified.'));
      return;
    }
    const authRevision = this.authRevision();
    const authIdentity = this.authIdentity();
    const dataScope = `${this.storeId()}:${this.projectId()}`;
    this.submitting.set(true);
    let id: string | undefined;
    try {
      const context = this.sessionStore.context(this.turns(), this.workspace(), this.projectId(), this.allBookmarks()) + this.joinContext();
      const firstEligibility = await this.checkSponsorEligibility(scope, sessionId, projectRef, authRevision, authIdentity);
      if (firstEligibility.kind !== 'allowed') {
        if (firstEligibility.kind === 'denied' && this.isCurrentRequest(scope, sessionId, projectRef, authRevision, authIdentity)) this.sessionError.set(firstEligibility.message);
        return;
      }
      const pending = await this.sessionStore.appendQuestion(scope, sessionId, question);
      id = pending.id;
      if (!this.isCurrentRequest(scope, sessionId, projectRef, authRevision, authIdentity)) {
        await this.cancelStaleQuestion(scope, sessionId, id);
        return;
      }
      this.question.set('');
      this.turns.update((turns) => [...turns, pending]);
      await this.refreshSessions();
      if (!this.isCurrentRequest(scope, sessionId, projectRef, authRevision, authIdentity)) {
        await this.cancelStaleQuestion(scope, sessionId, id);
        return;
      }
      const latest = this.turns()
        .filter((turn) => turn.tugql && turn.recordSetId)
        .at(-1);
      if (latest?.recordSetId) {
        const ambiguity = ambiguousChatJoinRequest(question, latest.recordSetId, this.candidatesFor(latest));
        if (ambiguity) throw ambiguity;
      }
      const latestEligibility = await this.checkSponsorEligibility(scope, sessionId, projectRef, authRevision, authIdentity);
      if (latestEligibility.kind !== 'allowed') {
        if (latestEligibility.kind === 'stale' || !this.isCurrentRequest(scope, sessionId, projectRef, authRevision, authIdentity)) {
          await this.cancelStaleQuestion(scope, sessionId, id);
        } else {
          const failed = await this.sessionStore.failQuestion(scope, sessionId, id, latestEligibility.message);
          if (this.isCurrentRequest(scope, sessionId, projectRef, authRevision, authIdentity)) {
            this.replaceTurn(id, failed);
            await this.refreshSessions();
          }
        }
        return;
      }
      if (!this.isCurrentRequest(scope, sessionId, projectRef, authRevision, authIdentity)) throw new Error('The project or sign-in changed before this request could be sent.');
      const interpretation = await this.interpreter.interpret(question, provider, context);
      if (!this.isCurrentRequest(scope, sessionId, projectRef, authRevision, authIdentity)) throw new Error('The project or sign-in changed before this result could be queried.');
      if (interpretation.joinCandidate) {
        const { recordSetId, candidateId } = interpretation.joinCandidate;
        this.assertJoinChoice(question, recordSetId, candidateId);
        if (!this.isCurrentRequest(scope, sessionId, projectRef, authRevision, authIdentity)) throw new Error('The project or sign-in changed before this result could be saved.');
        const completed = await this.joiner.apply(scope, sessionId, recordSetId, candidateId, id, dataScope, interpretation.metrics);
        if (this.isCurrentRequest(scope, sessionId, projectRef, authRevision, authIdentity)) {
          this.replaceTurn(id, completed);
          await this.refreshSessions();
        }
        return;
      }
      if (interpretation.workspaceAction) {
        if (!this.isCurrentRequest(scope, sessionId, projectRef, authRevision, authIdentity)) throw new Error('The project or sign-in changed before this result could be saved.');
        const completed = await this.sessionStore.completeWorkspaceAction(scope, sessionId, id, interpretation.workspaceAction, interpretation.metrics);
        if (this.isCurrentRequest(scope, sessionId, projectRef, authRevision, authIdentity)) {
          this.workspace.set(completed.workspace);
          this.replaceTurn(id, completed.turn);
          await this.refreshSessions();
        }
        return;
      }
      if (!interpretation.tugql) throw new Error('The AI provider did not return a query or workspace action.');
      const bound = await this.sessionStore.bindRecordSet(scope, sessionId, interpretation.tugql);
      if (!this.isCurrentRequest(scope, sessionId, projectRef, authRevision, authIdentity)) throw new Error('The project or sign-in changed before this result could be queried.');
      const queryStarted = performance.now();
      const { rows, query } = await this.data.query(dataScope, bound.tugql);
      if (!this.isCurrentRequest(scope, sessionId, projectRef, authRevision, authIdentity)) throw new Error('The project or sign-in changed before this result could be saved.');
      const result = await this.sessionStore.completeQuery(scope, sessionId, id, {
        tugql: bound.tugql,
        generatedTugql: interpretation.tugql,
        parentRecordSetId: bound.parentRecordSetId,
        tugqlYaml: chatTugqlYaml(query),
        sql: chatSQLite(query),
        rows,
        columns: rows.length
          ? Object.keys(rows[0])
          : isJoinedTugQLQuery(query)
            ? query.columns?.map((column) => column.as || (column.expression?.kind === 'field' ? column.expression.field.field : '')).filter(Boolean) || []
            : [...(CHINOOK_SCHEMA.tables.find((table) => `${table.schema}.${table.name}` === query.source.name)?.fields || [])],
        metrics: {
          ...interpretation.metrics,
          queryMs: performance.now() - queryStarted,
        },
        source: `${scope}/chinook`,
      });
      if (this.isCurrentRequest(scope, sessionId, projectRef, authRevision, authIdentity)) {
        this.replaceTurn(id, result);
        await this.refreshSessions();
      }
    } catch (error) {
      if (!this.isCurrentRequest(scope, sessionId, projectRef, authRevision, authIdentity)) {
        if (id) await this.cancelStaleQuestion(scope, sessionId, id);
        return;
      }
      const message = error instanceof Error ? error.message : 'Unable to answer that question.';
      if (id) {
        try {
          const failed = await this.sessionStore.failQuestion(scope, sessionId, id, message, error instanceof ChatJoinAmbiguityError ? error.choices : undefined);
          if (this.isCurrentRequest(scope, sessionId, projectRef, authRevision, authIdentity)) this.replaceTurn(id, failed);
        } catch (saveError) {
          if (this.isCurrentRequest(scope, sessionId, projectRef, authRevision, authIdentity)) this.showSessionError(saveError);
        }
      } else {
        this.showSessionError(error);
      }
    } finally {
      if (this.isCurrentContext(scope, projectRef, authRevision, authIdentity)) this.submitting.set(false);
    }
  }

  applyJoinChoice(choice: ChatJoinChoice): void {
    const parent = this.turns().find((turn) => turn.recordSetId === choice.recordSetId);
    const candidate = parent && this.candidatesFor(parent).find((item) => item.id === choice.candidateId);
    if (parent && candidate) void this.applyJoin(parent, candidate);
    else this.sessionError.set('That relationship is no longer available. Refresh the result and choose a current edge.');
  }

  private joinContext(): string {
    const recent = this.turns().filter((turn) => turn.recordSetId && turn.tugql).slice(-3);
    if (!recent.length) return '';
    const lines = recent.map((turn, index) => {
      const candidates = this.candidatesFor(turn);
      return `RecordSet ${turn.recordSetId}${index === recent.length - 1 ? ' (latest)' : ''}: ` +
        candidates.map((candidate) => JSON.stringify({
          candidateId: candidate.id, source: candidate.sourceAlias, target: candidate.targetTable,
          sourceFields: candidate.sourceFields, targetFields: candidate.targetFields,
        })).join('; ');
    });
    return `\nForeign-key JOIN candidates (metadata only; use exact IDs):\n${lines.join('\n')}`.slice(0, 6000);
  }

  private assertJoinChoice(question: string, recordSetId: string, candidateId: string): void {
    const successful = this.turns().filter((turn) => turn.recordSetId && turn.tugql);
    const latest = successful[successful.length - 1];
    const parent = successful.find((turn) => turn.recordSetId === recordSetId);
    if (!parent || !latest?.recordSetId) throw new Error('The selected result is unavailable in this chat session.');
    validateChatJoinChoice(question, recordSetId, latest.recordSetId, candidateId, this.candidatesFor(parent));
  }

  candidatesFor(turn: ChatTurn): readonly ChatJoinCandidate[] {
    if (this.managed() || !this.demoProject() || this.connectionId()) return [];
    if (!turn.tugql || !turn.recordSetId) return [];
    let candidates = this.candidateCache.get(turn);
    if (!candidates) {
      try { candidates = this.joiner.candidates(turn.tugql); }
      catch (error) {
        candidates = [];
        this.candidateErrors.set(turn, chatErrorView(error instanceof Error ? error.message : 'The saved query cannot be read with the current schema.'));
      }
      this.candidateCache.set(turn, candidates);
    }
    return candidates;
  }

  /** Why the related-table choices could not be built, in plain language with the technical text on demand. */
  private failureOf(raw: string | undefined, fallback: string): ChatErrorView | undefined {
    return raw ? chatErrorView(raw, fallback) : undefined;
  }

  candidateError(turn: ChatTurn): ChatErrorView | undefined {
    this.candidatesFor(turn);
    return this.candidateErrors.get(turn);
  }

  joinGroups(turn: ChatTurn): readonly { source: string; candidates: readonly ChatJoinCandidate[] }[] {
    const groups = new Map<string, ChatJoinCandidate[]>();
    for (const candidate of this.candidatesFor(turn)) {
      const key = `${candidate.sourcePath.join('.')}|${candidate.sourceAlias}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)?.push(candidate);
    }
    return [...groups.values()].map((candidates) => ({ source: `${candidates[0].sourceAlias} · ${candidates[0].sourceTable}`, candidates }));
  }

  joinLabel(candidate: ChatJoinCandidate, turn: ChatTurn): string {
    return chatJoinCandidateLabel(candidate, this.candidatesFor(turn));
  }

  selectedJoin(turn: ChatTurn): ChatJoinCandidate | undefined {
    return this.candidatesFor(turn).find((candidate) => candidate.id === this.focusedJoin()?.candidateId && this.focusedJoin()?.turnId === turn.id);
  }

  focusJoin(turn: ChatTurn, candidate: ChatJoinCandidate): void {
    this.focusedJoin.set({ turnId: turn.id, candidateId: candidate.id });
    this.workspace.update((state) => ({ ...state, activeTab: 'selected' }));
  }

  onJoinKeys(event: KeyboardEvent, turn: ChatTurn): void {
    const groups = this.joinGroups(turn);
    if (!groups.length || !['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', ' ', 'Escape'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') {
      const grid = [...this.host.nativeElement.querySelectorAll<HTMLElement>('.chat-grid')]
        .find((item) => item.dataset['turnId'] === turn.id);
      grid?.querySelector<HTMLElement>('.ag-cell[tabindex], .ag-header-cell[tabindex]')?.focus();
      return;
    }
    const selected = this.selectedJoin(turn) || groups[0].candidates[0];
    const groupIndex = Math.max(0, groups.findIndex((group) => group.candidates.includes(selected)));
    const candidateIndex = groups[groupIndex].candidates.indexOf(selected);
    if (event.key === ' ') { void this.applyJoin(turn, selected); return; }
    if (event.key === 'Enter') { this.focusJoin(turn, selected); return; }
    const nextGroup = event.key === 'ArrowUp' ? Math.max(0, groupIndex - 1) :
      event.key === 'ArrowDown' ? Math.min(groups.length - 1, groupIndex + 1) : groupIndex;
    const nextCandidate = event.key === 'ArrowLeft' ? Math.max(0, candidateIndex - 1) :
      event.key === 'ArrowRight' ? Math.min(groups[nextGroup].candidates.length - 1, candidateIndex + 1) : candidateIndex;
    this.focusJoin(turn, groups[nextGroup].candidates[Math.min(nextCandidate, groups[nextGroup].candidates.length - 1)]);
  }

  async applyJoin(parent: ChatTurn, candidate: ChatJoinCandidate): Promise<void> {
    if (!parent.recordSetId || this.seedState() !== 'ready' || this.sessionState() !== 'ready' || this.submitting() || this.sessionBusy()) return;
    const scope = this.scope();
    const sessionId = this.activeSessionId();
    const ref = this.projectRef();
    if (!ref) return;
    const authRevision = this.authRevision();
    const authIdentity = this.authIdentity();
    const isCurrent = () => this.isCurrentRequest(scope, sessionId, ref, authRevision, authIdentity);
    const question = `Join ${candidate.sourceAlias} to ${candidate.targetTable} via ${candidate.sourceFields.join(', ')}`;
    this.submitting.set(true);
    let id: string | undefined;
    try {
      const pending = await this.sessionStore.appendQuestion(scope, sessionId, question);
      id = pending.id;
      if (!isCurrent()) return;
      this.turns.update((turns) => [...turns, pending]);
      const completed = await this.joiner.apply(scope, sessionId, parent.recordSetId, candidate.id, id, `${this.storeId()}:${this.projectId()}`);
      if (isCurrent()) {
        this.replaceTurn(id, completed);
        await this.refreshSessions();
      }
    } catch (error) {
      if (!isCurrent()) return;
      const message = error instanceof Error ? error.message : 'Unable to apply the relationship.';
      if (id) {
        try {
          const failed = await this.sessionStore.failQuestion(scope, sessionId, id, message);
          if (isCurrent()) this.replaceTurn(id, failed);
        } catch (saveError) {
          if (isCurrent()) this.showSessionError(saveError);
        }
      } else this.showSessionError(error);
    } finally {
      if (this.isCurrentContext(scope, ref, authRevision, authIdentity)) this.submitting.set(false);
    }
  }

  keyMask(provider: ChatProvider): string {
    return provider.apiKey.length > 9
      ? `${provider.apiKey.slice(0, 5)}••••${provider.apiKey.slice(-4)}`
      : '••••';
  }

  columnsFor(rows: readonly Record<string, unknown>[], visibleColumns?: readonly string[]): ColDef[] {
    const fields = visibleColumns || Object.keys(rows[0] || {});
    const key = fields.join('\u0000');
    let byFields = this.gridColumnCache.get(rows);
    if (!byFields) {
      byFields = new Map();
      this.gridColumnCache.set(rows, byFields);
    }
    let columns = byFields.get(key);
    if (!columns) {
      columns = fields.map((field) => ({
        colId: field, headerName: field, valueGetter: (params) => params.data?.[field],
        sortable: true, resizable: true, minWidth: 120,
      }));
      byFields.set(key, columns);
    }
    return columns;
  }

  gridRows(rows: readonly Record<string, unknown>[]): Record<string, unknown>[] {
    let gridRows = this.gridRowCache.get(rows);
    if (!gridRows) {
      gridRows = rows.map((row, index) => ({ ...row, __sourceRowIndex: index }));
      this.gridRowCache.set(rows, gridRows);
    }
    return gridRows;
  }

  workspaceAction(action: ChatWorkspaceAction): Promise<void> {
    if (this.workspaceActionBlocked()) return Promise.resolve();
    const run = this.runWorkspaceAction(action);
    this.workspaceActionInFlight = run;
    return run;
  }

  private async runWorkspaceAction(action: ChatWorkspaceAction): Promise<void> {
    const scope = this.scope();
    const sessionId = this.activeSessionId();
    const ref = this.projectRef();
    if (!ref) return;
    const authRevision = this.authRevision();
    const authIdentity = this.authIdentity();
    const isCurrent = () => this.isCurrentRequest(scope, sessionId, ref, authRevision, authIdentity);
    this.sessionBusy.set(true);
    try {
      const state = await this.sessionStore.workspaceAction(scope, sessionId, action);
      if (isCurrent()) {
        this.workspace.set(state);
        await this.refreshBookmarks();
      }
    } catch (error) {
      if (isCurrent()) this.showSessionError(error);
    } finally {
      if (this.isCurrentContext(scope, ref, authRevision, authIdentity)) this.sessionBusy.set(false);
    }
  }

  setWorkspaceTab(tab: string | number | undefined): void {
    if (tab === 'project' || tab === 'selected' || tab === 'docked' || tab === 'bookmarks') void this.workspaceAction({ kind: 'setTab', tab });
  }

  bookmarkReference(bookmark: ChatBookmark): ChatContextReference {
    return { kind: 'bookmark', projectId: this.projectId(), sourceId: this.connectionId() || 'chinook', objectId: bookmark.id, title: bookmark.title };
  }

  async refreshBookmarks(): Promise<void> {
    const scope = this.scope();
    const ref = this.projectRef();
    const authRevision = this.authRevision();
    const authIdentity = this.authIdentity();
    const tags = this.bookmarkTags()
      .split(',')
      .map((tag) => tag.trim())
      .filter(Boolean);
    const [all, bookmarks] = await Promise.all([this.sessionStore.listBookmarks(scope), this.sessionStore.listBookmarks(scope, this.bookmarkSearch(), tags)]);
    if (this.isCurrentContext(scope, ref, authRevision, authIdentity)) {
      this.allBookmarks.set(all);
      this.bookmarks.set(bookmarks);
    }
  }

  filterBookmarks(): void { void this.refreshBookmarks(); }
  bookmarkCurrent(): void {
    const selection = this.currentSelection();
    const reference = this.selectionReference();
    if (selection && reference) void this.workspaceAction({ kind: 'bookmark', reference, title: selection.title });
  }
  renameBookmark(bookmark: ChatBookmark): void {
    if (this.workspaceActionBlocked()) return;
    const title = window.prompt('Bookmark name', bookmark.title);
    if (title !== null) void this.workspaceAction({ kind: 'renameBookmark', bookmarkId: bookmark.id, title });
  }
  addBookmarkTag(bookmark: ChatBookmark): void {
    if (this.workspaceActionBlocked()) return;
    const tag = window.prompt('Tag');
    if (tag !== null) void this.workspaceAction({ kind: 'addBookmarkTag', bookmarkId: bookmark.id, tag });
  }
  removeBookmarkTag(bookmark: ChatBookmark, tag: string): void { void this.workspaceAction({ kind: 'removeBookmarkTag', bookmarkId: bookmark.id, tag }); }
  deleteBookmark(bookmark: ChatBookmark): void {
    if (this.workspaceActionBlocked()) return;
    if (window.confirm(`Delete bookmark “${bookmark.title}”?`)) void this.workspaceAction({ kind: 'deleteBookmark', bookmarkId: bookmark.id });
  }
  showBookmark(bookmark: ChatBookmark): void { this.openBookmark.set(bookmark); }
  bookmarkRows(bookmark: ChatBookmark): Record<string, unknown>[] {
    return [...chatBookmarkRows(bookmark)];
  }

  projectReference(): ChatContextReference {
    return { kind: 'project', projectId: this.projectId(), objectId: this.projectId(), title: this.projectTitle() };
  }

  /** Where sign-in returns the visitor: this chat page, query and all. */
  returnPath(): string {
    return this.router?.url ?? '';
  }

  sourceReference(): ChatContextReference {
    return { kind: 'source', projectId: this.projectId(), sourceId: this.connectionId() || 'chinook', objectId: 'chinook', title: 'Chinook' };
  }

  tableReference(schema: string, name: string): ChatContextReference {
    return { kind: 'table', projectId: this.projectId(), sourceId: this.connectionId() || 'chinook', objectId: `${schema}.${name}`, title: name };
  }

  attached(reference: ChatContextReference): boolean {
    return this.workspace().attachments.some((item) => item.kind === reference.kind && item.objectId === reference.objectId && item.sourceId === reference.sourceId);
  }

  toggleAttachment(reference: ChatContextReference): void {
    void this.workspaceAction({ kind: this.attached(reference) ? 'detach' : 'attach', reference });
  }

  onGridSelection(turn: ChatTurn, event: SelectionChangedEvent): void {
    if (!turn.recordSetId) return;
    if (!['checkboxSelected', 'rowClicked', 'spaceKey', 'keyboardSelectAll', 'uiSelectAll'].includes(event.source)) return;
    const rows = event.api.getSelectedNodes().map((node) => (node.data as { __sourceRowIndex?: number } | undefined)?.__sourceRowIndex)
      .filter((index): index is number => Number.isInteger(index));
    // A checkbox toggled while the previous workspace save is still running must not be lost: the grid already shows
    // it, so the workspace has to follow. Keep only the latest grid state and save it once that save ends. A toggle
    // made while another operation blocks workspace actions (submit, session load or rename) is still dropped.
    this.pendingGridSelection = { recordSetId: turn.recordSetId, rows };
    void this.flushGridSelection();
  }

  private async flushGridSelection(): Promise<void> {
    if (this.gridSelectionFlushing) return;
    this.gridSelectionFlushing = true;
    try {
      while (this.pendingGridSelection) {
        await this.workspaceActionInFlight;
        const pending = this.pendingGridSelection;
        this.pendingGridSelection = undefined;
        const { recordSetId, rows } = pending;
        if (rows.length) await this.workspaceAction({ kind: 'select', recordSetId, rows, title: `${rows.length} selected rows` });
        else if (this.currentSelection()) await this.workspaceAction({ kind: 'clearSelection' });
      }
    } finally {
      this.gridSelectionFlushing = false;
    }
  }

  onGridCell(turn: ChatTurn, event: CellClickedEvent): void {
    const index = (event.data as { __sourceRowIndex?: number } | undefined)?.__sourceRowIndex;
    const column = event.column.getColId();
    if (!turn.recordSetId || !Number.isInteger(index) || index === undefined || !turn.columns?.includes(column)) return;
    const pointer = event.event;
    const shifted = pointer instanceof MouseEvent && pointer.shiftKey && this.cellAnchor?.recordSetId === turn.recordSetId;
    if (shifted && this.cellAnchor && turn.columns) {
      const anchor = this.cellAnchor;
      const displayCount = event.api.getDisplayedRowCount();
      let anchorDisplay = -1;
      for (let displayed = 0; displayed < displayCount; displayed++) {
        if ((event.api.getDisplayedRowAtIndex(displayed)?.data as { __sourceRowIndex?: number } | undefined)?.__sourceRowIndex === anchor.sourceRow) {
          anchorDisplay = displayed;
          break;
        }
      }
      const targetDisplay = event.node.rowIndex;
      const startColumn = turn.columns.indexOf(anchor.column);
      const endColumn = turn.columns.indexOf(column);
      if (anchorDisplay >= 0 && targetDisplay !== null && startColumn >= 0 && endColumn >= 0) {
        const rows: number[] = [];
        for (let displayed = Math.min(anchorDisplay, targetDisplay); displayed <= Math.max(anchorDisplay, targetDisplay); displayed++) {
          const source = (event.api.getDisplayedRowAtIndex(displayed)?.data as { __sourceRowIndex?: number } | undefined)?.__sourceRowIndex;
          if (source !== undefined) rows.push(source);
        }
        const columns = turn.columns.slice(Math.min(startColumn, endColumn), Math.max(startColumn, endColumn) + 1);
        void this.workspaceAction({
          kind: 'select', recordSetId: turn.recordSetId, rows, columns,
          ranges: [{ rowIndices: rows, columns }], title: `${rows.length} × ${columns.length} cells`,
        });
        return;
      }
    }
    this.cellAnchor = { recordSetId: turn.recordSetId, sourceRow: index, column };
    void this.workspaceAction({
      kind: 'select', recordSetId: turn.recordSetId, rows: [index], columns: [column],
      ranges: [{ rowIndices: [index], columns: [column] }],
      title: `${column} · row ${index + 1}`,
    });
  }

  selectionReference(): ChatContextReference | undefined {
    const selection = this.currentSelection();
    return selection ? { kind: 'selection', projectId: this.projectId(), sourceId: this.connectionId() || 'chinook', objectId: selection.id, title: selection.title } : undefined;
  }

  viewReference(): ChatContextReference | undefined {
    const selection = this.currentSelection();
    const view = selection && this.workspace().views[selection.viewId];
    return view ? { kind: 'view', projectId: this.projectId(), sourceId: this.connectionId() || 'chinook', objectId: view.id, title: view.title } : undefined;
  }

  resultReference(turn: ChatTurn): ChatContextReference | undefined {
    return turn.recordSetId ? {
      kind: 'recordset', projectId: this.projectId(), sourceId: this.connectionId() || 'chinook', objectId: turn.recordSetId,
      title: turn.question.slice(0, 60),
    } : undefined;
  }

  selectedEntries(): readonly { key: string; value: unknown }[] {
    const row = this.selectedRows()[0];
    const selection = this.currentSelection();
    return row && selection ? selection.columns.map((key) => ({ key, value: row[key] })) : [];
  }

  dockRows(dock: ChatDock): Record<string, unknown>[] {
    if (dock.reference.kind === 'bookmark') {
      const bookmark = this.allBookmarks().find((item) => item.id === dock.reference.objectId);
      return bookmark ? [...this.bookmarkRows(bookmark)] : [];
    }
    const state = this.workspace();
    const turns = this.turns();
    const cached = this.dockRowCache.get(dock.id);
    if (cached?.state === state && cached.turns === turns) return cached.rows;
    const selection = dock.reference.kind === 'selection' ? state.selections[dock.reference.objectId] : undefined;
    const view = selection ? state.views[selection.viewId] : dock.reference.kind === 'view' ? state.views[dock.reference.objectId] : undefined;
    const recordSetId = view?.recordSetId || (dock.reference.kind === 'recordset' ? dock.reference.objectId : undefined);
    const source = turns.find((turn) => turn.recordSetId === recordSetId)?.rows;
    const rows = source ? (selection?.rows || view?.rowIndices || source.map((_, index) => index))
      .map((index) => source[index]).filter((row): row is Record<string, unknown> => !!row) : [];
    if (this.dockRowCache.size > 32) this.dockRowCache.clear();
    this.dockRowCache.set(dock.id, { state, turns, rows });
    return rows;
  }

  dockColumns(dock: ChatDock): readonly string[] | undefined {
    const state = this.workspace();
    const selection = dock.reference.kind === 'selection' ? state.selections[dock.reference.objectId] : undefined;
    const view = selection ? state.views[selection.viewId] : dock.reference.kind === 'view' ? state.views[dock.reference.objectId] : undefined;
    return selection?.columns || view?.columns;
  }

  turnTab(turn: ChatTurn): 'rows' | 'tugql' | 'sql' | 'metrics' {
    return this.turnTabs()[turn.id] || 'rows';
  }

  selectTurnTab(turnId: string, tab: string | number | undefined): void {
    if (tab !== 'rows' && tab !== 'tugql' && tab !== 'sql' && tab !== 'metrics') return;
    this.turnTabs.update((tabs) => ({ ...tabs, [turnId]: tab }));
  }

  private async seed(): Promise<void> {
    const scope = this.scope();
    const ref = this.projectRef();
    const authRevision = this.authRevision();
    const authIdentity = this.authIdentity();
    if (!ref) return;
    this.seedState.set('loading');
    this.seedError.set(undefined);
    try {
      if (this.demoProject()) await this.data.ensureSeed(this.storeId(), this.projectId());
      this.contextController?.abort();
      const controller = new AbortController();
      this.contextController = controller;
      if (!this.demoProject() || this.managed() || this.connectionId()) {
        try {
          const context = await this.projectAssistant.context(ref, controller.signal);
          if (!this.isCurrentContext(scope, ref, authRevision, authIdentity)) return;
          this.projectContext.set(context);
          if (!this.connectionId() && !this.environment() && context.connections.length) {
            const first = context.connections[0];
            const environment = first.environment || first.environments?.[0] || context.environments[0]?.id || '';
            if (first.id) {
              this.environment.set(environment); this.connectionId.set(first.id);
              this.resetCurrentSession(true);
              void this.router?.navigate([], { relativeTo: this.route, queryParamsHandling: 'merge', queryParams: { env: environment || null, aiConnection: first.id }, replaceUrl: true });
              return;
            }
          }


        } catch (error) {
          if (!this.demoProject()) throw error;
          // BYOK's bundled demo remains available when its project metadata cannot be read.
          this.seedError.set(error instanceof Error ? error.message : 'Project metadata could not be read.');
        }
      }
      if (!this.isCurrentContext(scope, ref, authRevision, authIdentity)) return;
      this.seedState.set('ready');
      if (this.managed() && this.authIdentity()) void this.refreshAllowance();
    } catch (error) {
      if (!this.isCurrentContext(scope, ref, authRevision, authIdentity)) return;
      this.seedError.set(error instanceof Error ? error.message : 'Project context is unavailable.');
      this.seedState.set('error');
    }
  }

  private updateProjectRef(ref: IProjectRef): void {
    const previous = this.projectRef();
    this.projectRefRouteValid.set(true);
    if (previous && equalProjectRef(ref, previous)) return;
    if (previous) this.clearSetupPrompt();
    const initialScopeMatches = !previous && ref.storeId === this.storeId() && ref.projectId === this.projectId();
    this.projectRef.set(ref);
    this.storeId.set(ref.storeId);
    this.projectId.set(ref.projectId);
    if (initialScopeMatches) {
      void this.seed();
      void this.restoreSessions();
      return;
    }
    this.resetCurrentSession(true);
  }

  private invalidateProjectRef(): void {
    this.projectRefRouteValid.set(false);
    if (!this.projectRef()) return;
    this.projectRef.set(undefined);
    this.resetCurrentSession();
    this.sessionState.set('error');
    this.showSessionError(new Error('Project AI access could not be verified.'));
  }

  private setPendingQuestion(question: string): void {
    this.pendingQuestion.set(question);
    writePendingQuestion(this.router?.url, question);
  }

  private clearSetupPrompt(): void {
    this.setPendingQuestion('');
    this.setupRequested.set(false);
    this.sendWhenReady.set(undefined);
  }

  private resetCurrentSession(reseed = false): void {
    this.requestController?.abort();
    this.contextController?.abort();
    this.projectContext.set(undefined);
    this.managedGateway.reset();
    this.turns.set([]);
    this.sessions.set([]);
    this.bookmarks.set([]);
    this.allBookmarks.set([]);
    this.openBookmark.set(undefined);
    this.workspace.set(emptyChatWorkspace());
    this.activeSessionId.set('');
    this.sessionError.set(undefined);
    this.sessionState.set('loading');
    this.submitting.set(false);
    this.sessionBusy.set(false);
    if (this.projectRef()) {
      if (reseed) void this.seed();
      void this.restoreSessions();
    }
  }

  private scope(): string {
    return (this.managed() || !this.demoProject() || this.connectionId()) ? JSON.stringify(['managed-project-ai/1', this.projectRef(), this.environment(), this.connectionId(), this.runtimeId(), this.authIdentity()]) : JSON.stringify([this.storeId(), this.projectId()]);
  }

  private async cancelStaleQuestion(scope: string, sessionId: string, id: string): Promise<void> {
    try {
      await this.sessionStore.failQuestion(scope, sessionId, id, 'This request was interrupted. Ask it again to retry.');
    } catch {
      // Do not surface an old request's storage error in the current project context.
    }
  }

  private requiresSponsorEligibility(ref: IProjectRef): boolean {
    return ref.projectApi === 'cloud' || isSharedProjectRef(ref);
  }

  private async checkSponsorEligibility(scope: string, sessionId: string, ref: IProjectRef, authRevision: number, authIdentity: string | undefined): Promise<SponsorEligibilityCheck> {
    if (!this.projectRefRouteValid())
      return {
        kind: 'denied',
        message: 'Project AI access could not be verified.',
      };
    if (!this.requiresSponsorEligibility(ref)) return { kind: 'allowed' };
    if (!authIdentity)
      return {
        kind: 'denied',
        message: 'Project AI access could not be verified.',
      };
    let result: ProjectAIEligibility;
    try {
      result = await firstValueFrom(this.projectAI.read(ref));
    } catch {
      return this.isCurrentRequest(scope, sessionId, ref, authRevision, authIdentity)
        ? {
            kind: 'denied',
            message: 'Project AI access could not be verified.',
          }
        : { kind: 'stale' };
    }
    if (!this.isCurrentRequest(scope, sessionId, ref, authRevision, authIdentity)) return { kind: 'stale' };
    if (result?.aiAllowed === true) return { kind: 'allowed' };
    if (result?.aiAllowed === false) {
      return {
        kind: 'denied',
        message: result.reason === 'plan_ended' ? 'The sponsor plan for this shared project has ended.' : 'AI access for this shared project is currently unavailable.',
      };
    }
    return {
      kind: 'denied',
      message: 'Project AI access could not be verified.',
    };
  }

  private isCurrentRequest(scope: string, sessionId: string, ref: IProjectRef, authRevision: number, authIdentity: string | undefined): boolean {
    return this.isCurrentContext(scope, ref, authRevision, authIdentity) && sessionId === this.activeSessionId() && authRevision === this.authRevision() && authIdentity === this.authIdentity();
  }

  private isCurrentContext(scope: string, ref: IProjectRef | undefined, authRevision: number, authIdentity: string | undefined): boolean {
    const current = this.projectRef();
    return !!ref && !!current && this.projectRefRouteValid() && scope === this.scope() && equalProjectRef(ref, current) && authRevision === this.authRevision() && authIdentity === this.authIdentity();
  }

  private async restoreSessions(): Promise<void> {
    const scope = this.scope();
    const ref = this.projectRef();
    const authRevision = this.authRevision();
    const authIdentity = this.authIdentity();
    if (!ref || !this.projectRefRouteValid()) return;
    const isCurrent = () => this.isCurrentContext(scope, ref, authRevision, authIdentity);
    this.sessionState.set('loading');
    try {
      let sessions = await this.sessionStore.list(scope);
      if (!isCurrent()) return;
      if (!sessions.length) {
        await this.sessionStore.create(scope);
        if (!isCurrent()) return;
        sessions = await this.sessionStore.list(scope);
        if (!isCurrent()) return;
      }
      this.sessions.set(sessions);
      const selectedId = this.activeSessionId();
      const selected = sessions.find((session) => session.id === selectedId) || sessions[0];
      this.activeSessionId.set(selected.id);
      this.turns.set([]);
      const restored = await this.sessionStore.load(scope, selected.id);
      if (!isCurrent()) return;
      this.turns.set(restored.turns);
      this.workspace.set(restored.session.workspace || emptyChatWorkspace());
      await this.refreshBookmarks();
      if (!isCurrent()) return;
      this.turnTabs.set({});
      this.sessionState.set('ready');
      this.sessionError.set(undefined);
    } catch (error) {
      if (!isCurrent()) return;
      this.showSessionError(error);
      this.sessionState.set('error');
    }
  }

  private async refreshSessions(): Promise<void> {
    const scope = this.scope();
    const ref = this.projectRef();
    const authRevision = this.authRevision();
    const authIdentity = this.authIdentity();
    const sessions = await this.sessionStore.list(scope);
    if (this.isCurrentContext(scope, ref, authRevision, authIdentity)) this.sessions.set(sessions);
  }

  private showSessionError(error: unknown): void {
    this.sessionError.set(error instanceof Error ? error.message : 'Could not save this chat session.');
  }

  private replaceTurn(id: string, replacement: ChatTurn): void {
    this.turns.update((turns) => turns.map((turn) => turn.id === id ? replacement : turn));
  }
}
