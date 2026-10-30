import { ProjectAIService } from '../../../chat/project-ai.service';
import { ManagedAIGatewayService } from '../../../chat/managed-ai-gateway.service';
import { DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { CUSTOM_ELEMENTS_SCHEMA, provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import type { SelectionChangedEvent } from 'ag-grid-community';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { IonModal } from '@ionic/angular';
import { SneatAuthStateService } from '@sneat/auth-core';
import { BehaviorSubject, of, Subject, throwError } from 'rxjs';
import { ChatInterpretService } from '../../../chat/chat-interpret.service';
import { ChatJoinService } from '../../../chat/chat-join.service';
import { ChatProviderService, providerPresets } from '../../../chat/chat-provider.service';
import { ChatSessionService } from '../../../chat/chat-session.service';
import { ChatTurn } from '../../../chat/chat.types';
import { ChatWorkspaceAction, ChatWorkspaceState, emptyChatWorkspace } from '../../../chat/chat-workspace';
import { ChinookChatDataService } from '../../../chat/chinook-chat-data.service';
import { ChatPageComponent, providerPresetFromKey } from './chat-page.component';
import { ChatSessionsNavService } from '../../../chat/chat-sessions-nav.service';
import { ProjectAIEligibilityService } from '../../../services/project/project-ai-eligibility.service';
import { DatatugNavContextService } from '../../../services/nav/datatug-nav-context.service';

const engineError = 'join_aggregate at orderBy[0]: c.Country is neither aggregated nor present in GROUP BY';
const session = {
  id: 's1',
  title: 'Chat',
  updatedAt: '2026-10-02T00:00:00Z',
  workspace: emptyChatWorkspace(),
};
const failedTurn: ChatTurn = {
  id: 'old',
  question: 'Sales by country?',
  state: 'error',
  error: engineError,
};

describe('ChatPageComponent failed turns', () => {
  let fixture: ComponentFixture<ChatPageComponent>;
  let restored: ChatTurn[];
  const store = {
    list: vi.fn(async () => [session]),
    create: vi.fn(async () => session),
    load: vi.fn(async () => ({ session, turns: restored })),
    listBookmarks: vi.fn(async () => []),
    workspaceAction: vi.fn<(scope: string, session: string, action: ChatWorkspaceAction) => Promise<ChatWorkspaceState>>(
      async () => emptyChatWorkspace(),
    ),
    context: vi.fn(() => ''),
    appendQuestion: vi.fn(async (_scope: string, _session: string, question: string): Promise<ChatTurn> => ({ id: 'new', question, state: 'loading' })),
    bindRecordSet: vi.fn(async (_scope: string, _session: string, tugql: string) => ({
      tugql,
      parentRecordSetId: undefined,
    })),
    failQuestion: vi.fn(
      async (_scope: string, _session: string, id: string, message: string): Promise<ChatTurn> => ({
        id,
        question: 'Sales by country?',
        state: 'error',
        error: message,
      }),
    ),
    completeQuery: vi.fn(async (_scope: string, _session: string, id: string) => ({ id, question: 'Question', state: 'empty' as const })),
    completeWorkspaceAction: vi.fn(async (_scope: string, _session: string, id: string) => ({
      workspace: emptyChatWorkspace(),
      turn: { id, question: 'Sales by country?', state: 'result' as const },
    })),
  };
  const assistant = { workingCopies: () => [], context: vi.fn(async (ref) => ({ ref, connections: [], environments: [], queries: [], entities: [] })), answer: vi.fn(async () => ({ tugql: 'from: Equipment', generatedTugql: '{}', tugqlYaml: '', sql: '', rows: [], columns: [], source: '', metrics: { requestBytes: 0, responseBytes: 0, interpretMs: 0, queryMs: 0 } })) };
  const data = {
    ensureSeed: vi.fn<(...args: Parameters<ChinookChatDataService['ensureSeed']>) => Promise<void>>(
      async () => undefined,
    ),
    query: vi.fn(),
  };
  const joiner = { candidates: vi.fn((): unknown[] => []) };
  const interpreter = {
    interpret: vi.fn<ChatInterpretService['interpret']>(async () => ({
      tugql: '{}',
      metrics: { requestBytes: 0, responseBytes: 0, interpretMs: 0 },
    })),
  };
  const eligibility = { read: vi.fn(() => of({ aiAllowed: true })) };
  let routeParams: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  let deferredRouteParams: Subject<ReturnType<typeof convertToParamMap>> | undefined;
  let routeQuery: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  let authState: BehaviorSubject<{ status: string; user?: { uid: string } }>;
  let navProject: BehaviorSubject<unknown>;

  const text = (): string => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const details = (): HTMLDetailsElement | null => (fixture.nativeElement as HTMLElement).querySelector('details.error-detail');

  async function render(
    turns: ChatTurn[],
    params: Record<string, string> = {
      storeId: 'store',
      projectId: 'datatug-demo-project',
    },
    query: Record<string, string> = {},
    deferProjectRef = false,
  ): Promise<void> {
    restored = turns;
    routeParams = new BehaviorSubject(convertToParamMap(params));
    deferredRouteParams = deferProjectRef ? new Subject() : undefined;
    routeQuery = new BehaviorSubject(convertToParamMap(query));
    authState = new BehaviorSubject<{ status: string; user?: { uid: string } }>({ status: 'authenticated', user: { uid: 'actor-1' } });
    navProject = new BehaviorSubject<unknown>(undefined);
    const route = {
      get snapshot() {
        return { paramMap: routeParams.value, queryParamMap: routeQuery.value };
      },
      paramMap: deferredRouteParams?.asObservable() || routeParams.asObservable(),
      queryParamMap: routeQuery.asObservable(),
    };
    TestBed.configureTestingModule({
      imports: [ChatPageComponent],
      providers: [
        provideZonelessChangeDetection(),
      { provide: ProjectAIService, useValue: assistant },
      { provide: ManagedAIGatewayService, useValue: { allowance: signal(undefined), usageState: signal('unavailable'), usageError: signal(undefined), reset: vi.fn() } },
        { provide: ActivatedRoute, useValue: route },
        { provide: ChatSessionService, useValue: store },
        { provide: ChinookChatDataService, useValue: data },
        { provide: ChatInterpretService, useValue: interpreter },
        { provide: ChatJoinService, useValue: joiner },
        { provide: ProjectAIEligibilityService, useValue: eligibility },
        { provide: DatatugNavContextService, useValue: { currentProject: navProject.asObservable() } },
        {
          provide: SneatAuthStateService,
          useValue: { authState: authState.asObservable() },
        },
        {
          provide: ChatProviderService,
          useValue: {
            providers: signal([
              {
                id: 'p1',
                name: 'Test',
                protocol: 'openai-chat',
                baseUrl: 'https://ai.example.test',
                model: 'm',
                apiKey: 'k',
              },
            ]),
            selectedId: signal('p1'),
            preset: (name: string) => providerPresets[name],
          },
        },
      ],
    }).overrideComponent(ChatPageComponent, {
      set: {
        // IonModal renders Chat settings (keepContentsMounted) so its controls can be asserted.
        imports: [DecimalPipe, NgTemplateOutlet, IonModal],
        schemas: [CUSTOM_ELEMENTS_SCHEMA],
      },
    });
    fixture = TestBed.createComponent(ChatPageComponent);
    await fixture.whenStable();
  }

  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    joiner.candidates.mockImplementation(() => []);
    eligibility.read.mockImplementation(() => of({ aiAllowed: true }));
    interpreter.interpret.mockImplementation(async () => ({
      tugql: '{}',
      metrics: { requestBytes: 0, responseBytes: 0, interpretMs: 0 },
    }));
  });

  describe('result grid selection while a workspace save is in flight', () => {
    const turn: ChatTurn = { id: 't1', question: 'Show customers', state: 'result', recordSetId: 'rs1' };
    const gridEvent = (rows: number[]) => ({
      source: 'checkboxSelected',
      api: { getSelectedNodes: () => rows.map((index) => ({ data: { __sourceRowIndex: index } })) },
    }) as unknown as SelectionChangedEvent;
    const selectedState = (rows: number[]): ChatWorkspaceState => ({
      ...emptyChatWorkspace(),
      currentSelectionId: 'sel1',
      selections: { sel1: { id: 'sel1', viewId: 'v1', title: `${rows.length} selected rows`, rows, columns: [], ranges: [], createdAt: '2026-10-26T00:00:00Z' } },
    });
    let saves: { action: ChatWorkspaceAction; done: (state: ChatWorkspaceState) => void }[];

    beforeEach(() => {
      saves = [];
      store.workspaceAction.mockImplementation((_scope, _session, action) => new Promise((done) => saves.push({ action, done })));
    });

    it('saves the latest grid selection after the save in flight instead of dropping it', async () => {
      await render([]);
      const component = fixture.componentInstance;
      component.onGridSelection(turn, gridEvent([0, 1]));
      await vi.waitFor(() => expect(saves).toHaveLength(1));
      expect(saves.map((save) => save.action)).toEqual([{ kind: 'select', recordSetId: 'rs1', rows: [0, 1], title: '2 selected rows' }]);
      // Two more toggles while the first save is still running: only the newest grid state is saved, once.
      component.onGridSelection(turn, gridEvent([1]));
      component.onGridSelection(turn, gridEvent([0, 1, 2]));
      expect(saves).toHaveLength(1);
      saves[0].done(selectedState([0, 1]));
      await vi.waitFor(() => expect(saves).toHaveLength(2));
      expect(saves[1].action).toEqual({ kind: 'select', recordSetId: 'rs1', rows: [0, 1, 2], title: '3 selected rows' });
      saves[1].done(selectedState([0, 1, 2]));
      await fixture.whenStable();
      expect(component.currentSelection()?.rows).toEqual([0, 1, 2]);
      expect(saves).toHaveLength(2);
    });

    it('clears the selection when the last checkbox is unticked while the previous change is saving', async () => {
      await render([]);
      const component = fixture.componentInstance;
      component.onGridSelection(turn, gridEvent([1]));
      await vi.waitFor(() => expect(saves).toHaveLength(1));
      component.onGridSelection(turn, gridEvent([]));
      expect(saves).toHaveLength(1);
      saves[0].done(selectedState([1]));
      await vi.waitFor(() => expect(saves).toHaveLength(2));
      expect(saves[1].action).toEqual({ kind: 'clearSelection' });
      saves[1].done(emptyChatWorkspace());
      await fixture.whenStable();
      expect(component.currentSelection()).toBeUndefined();
    });
  });

  it.each(['rename', 'clear', 'delete'] as const)('waits for the session menu dismissal before %s', async (kind) => {
    await render([]);
    const component = fixture.componentInstance;
    let resolve!: (dismissed: boolean) => void;
    const popover = { dismiss: vi.fn(() => new Promise<boolean>((done) => { resolve = done; })) };
    const pending = component.selectSessionAction(popover, kind);
    expect(popover.dismiss).toHaveBeenCalledOnce();
    expect(component.renameModalOpen()).toBe(false);
    expect(component.sessionAction()).toBeUndefined();
    resolve(true);
    await pending;
    if (kind === 'rename') expect(component.renameModalOpen()).toBe(true);
    else expect(component.sessionAction()).toEqual({ kind, id: 's1' });
  });

  it.each(['cancelled', 'identity changed', 'session changed', 'busy', 'destroyed'] as const)('does not open a session action after menu dismissal when %s', async (change) => {
    await render([]);
    const component = fixture.componentInstance;
    let resolve!: (dismissed: boolean) => void;
    const pending = component.selectSessionAction({ dismiss: () => new Promise<boolean>((done) => { resolve = done; }) }, 'delete');
    if (change === 'identity changed') authState.next({ status: 'authenticated', user: { uid: 'other-actor' } });
    if (change === 'session changed') component.activeSessionId.set('other-session');
    if (change === 'busy') component.sessionBusy.set(true);
    if (change === 'destroyed') fixture.destroy();
    resolve(change !== 'cancelled');
    await pending;
    expect(component.sessionAction()).toBeUndefined();
    expect(component.renameModalOpen()).toBe(false);
  });

  it.each(['auth', 'environment', 'connection'])('cancels generic AI and prevents stale result persistence when %s changes', async (change) => {
    await render([], { storeId: 'local', projectId: 'equipment-project' }, { env: 'prod', aiConnection: 'factory' });
    const component = fixture.componentInstance;
    component.managed.set(true);
    let resolve!: (value: Awaited<ReturnType<typeof assistant.answer>>) => void;
    let signal: AbortSignal | undefined;
    assistant.answer.mockImplementationOnce(async (...args: unknown[]) => {
      signal = args[5] as AbortSignal;
      return new Promise((done) => { resolve = done; });
    });
    component.question.set('Show equipment');
    const pending = component.submit();
    await vi.waitFor(() => expect(resolve).toBeDefined());
    if (change === 'auth') authState.next({ status: 'authenticated', user: { uid: 'other-actor' } });
    else routeQuery.next(convertToParamMap({ env: change === 'environment' ? 'test' : 'prod', aiConnection: change === 'connection' ? 'shipping' : 'factory' }));
    expect(signal?.aborted).toBe(true);
    resolve({ tugql: 'from: Equipment', generatedTugql: '{}', tugqlYaml: '', sql: '', rows: [], columns: [], source: '', metrics: { requestBytes: 0, responseBytes: 0, interpretMs: 0, queryMs: 0 } });
    await pending;
    expect(store.completeQuery).not.toHaveBeenCalled();
    expect(component.turns()).toEqual([]);
    expect(store.failQuestion).toHaveBeenCalledWith(expect.any(String), 's1', 'new', 'This request was interrupted. Ask it again to retry.');
  });

  it('shows the project title from the navigation context instead of the raw project id', async () => {
    await render([]);
    const component = fixture.componentInstance;
    expect(component.projectTitle()).toBe('datatug-demo-project');
    navProject.next({ ref: { projectId: 'datatug-demo-project' }, brief: { title: 'DataTug Demo Project' } });
    await fixture.whenStable();
    expect(component.projectTitle()).toBe('DataTug Demo Project');
    expect(text()).toContain('DataTug Demo Project · Chat');
    expect(component.projectReference().title).toBe('DataTug Demo Project');
    navProject.next({ ref: { projectId: 'another-project' }, brief: { title: 'Another project' } });
    await fixture.whenStable();
    expect(component.projectTitle()).toBe('datatug-demo-project');
  });

  it('asks a signed-out visitor to choose AI when they send, keeping the question', async () => {
    await render([]);
    const component = fixture.componentInstance;
    const element = fixture.nativeElement as HTMLElement;
    component.managed.set(true);
    authState.next({ status: 'notAuthenticated' });
    await fixture.whenStable();
    expect(component.signedOut()).toBe(true);
    expect(element.querySelector('[data-testid="ai-setup-card"]')).toBeNull();
    component.question.set('Which table has the most rows?');
    await fixture.whenStable();
    expect(component.sendDisabled()).toBe(false);
    await component.submit();
    await fixture.whenStable();
    expect(component.pendingQuestion()).toBe('Which table has the most rows?');
    expect(component.question()).toBe('');
    const card = element.querySelector('[data-testid="ai-setup-card"]');
    expect(card?.querySelector('ion-item-divider')?.getAttribute('color')).toBe('warning');
    expect(card?.querySelector('[aria-label="Managed AI status"]')?.textContent).toContain('Sign in for Managed AI');
    expect(card?.querySelector('[aria-label="AI provider setup"]')?.textContent).toContain('Save and continue');
    expect(text()).toContain('Which table has the most rows?');
    expect((element.querySelector('ion-textarea.composer-question') as unknown as { disabled?: boolean } | null)?.disabled).toBe(true);
    expect(text()).not.toContain('Allowance unavailable');
  });

  it('runs a question saved before the sign-in redirect as soon as AI is ready', async () => {
    sessionStorage.setItem('datatug.chat.pendingQuestion', JSON.stringify({ path: '/', question: 'Show customers', at: Date.now() }));
    const submit = vi.spyOn(ChatPageComponent.prototype, 'submit').mockResolvedValue();
    await render([]);
    const component = fixture.componentInstance;
    await vi.waitFor(() => expect(submit).toHaveBeenCalled());
    expect(component.question()).toBe('Show customers');
    expect(component.pendingQuestion()).toBe('');
    expect(sessionStorage.getItem('datatug.chat.pendingQuestion')).toBeNull();
    submit.mockRestore();
  });

  it('holds a question until a provider is saved, then runs it', async () => {
    await render([]);
    const component = fixture.componentInstance;
    component.managed.set(false);
    component.providers.providers.set([]);
    component.providers.selectedId.set(undefined);
    await vi.waitFor(() => expect(component.sessionState()).toBe('ready'));
    component.question.set('Show customers');
    await component.submit();
    expect(component.pendingQuestion()).toBe('Show customers');
    expect(JSON.parse(sessionStorage.getItem('datatug.chat.pendingQuestion') || '{}').question).toBe('Show customers');
    const submit = vi.spyOn(component, 'submit').mockResolvedValue();
    component.providers.providers.set([{ id: 'p1', name: 'Test', protocol: 'openai-chat', baseUrl: 'https://ai.example.test', model: 'm', apiKey: 'k' }]);
    component.providers.selectedId.set('p1');
    await vi.waitFor(() => expect(submit).toHaveBeenCalled());
    expect(component.question()).toBe('Show customers');
    expect(component.pendingQuestion()).toBe('');
  });

  it('shows the setup card when a signed-out visitor picks Managed AI, and starts over on a new chat', async () => {
    await render([]);
    const component = fixture.componentInstance;
    component.providers.select = vi.fn();
    authState.next({ status: 'notAuthenticated' });
    component.selectProvider('__managed__');
    await fixture.whenStable();
    expect(component.setupCardVisible()).toBe(true);
    await vi.waitFor(() => expect(component.sessionState()).toBe('ready'));
    await component.newSession();
    expect(component.setupCardVisible()).toBe(false);
  });

  it('never leaves the input locked once AI is set up, whatever the project context does', async () => {
    await render([]);
    const component = fixture.componentInstance;
    component.managed.set(false);
    component.providers.providers.set([]);
    component.providers.selectedId.set(undefined);
    await vi.waitFor(() => expect(component.sessionState()).toBe('ready'));
    component.question.set('Show customers');
    await component.submit();
    expect(component.inputLocked()).toBe(true);
    component.seedState.set('error');
    component.providers.providers.set([{ id: 'p1', name: 'Test', protocol: 'openai-chat', baseUrl: 'https://ai.example.test', model: 'm', apiKey: 'k' }]);
    component.providers.selectedId.set('p1');
    await fixture.whenStable();
    expect(component.inputLocked()).toBe(false);
    expect(component.question()).toBe('Show customers');
    expect(component.pendingQuestion()).toBe('');
  });

  it('does not send a restored question the visitor has since edited', async () => {
    await render([]);
    const component = fixture.componentInstance;
    component.managed.set(false);
    component.providers.providers.set([]);
    component.providers.selectedId.set(undefined);
    await vi.waitFor(() => expect(component.sessionState()).toBe('ready'));
    component.question.set('Show customers');
    await component.submit();
    component.seedState.set('loading');
    const submit = vi.spyOn(component, 'submit').mockResolvedValue();
    component.providers.providers.set([{ id: 'p1', name: 'Test', protocol: 'openai-chat', baseUrl: 'https://ai.example.test', model: 'm', apiKey: 'k' }]);
    component.providers.selectedId.set('p1');
    await fixture.whenStable();
    expect(component.question()).toBe('Show customers');
    component.question.set('Show customers and');
    component.seedState.set('ready');
    await fixture.whenStable();
    expect(submit).not.toHaveBeenCalled();
    expect(component.question()).toBe('Show customers and');
  });

  it('returns a parked question to the input when starting a new chat', async () => {
    await render([]);
    const component = fixture.componentInstance;
    component.managed.set(false);
    component.providers.providers.set([]);
    component.providers.selectedId.set(undefined);
    await vi.waitFor(() => expect(component.sessionState()).toBe('ready'));
    component.question.set('Show customers');
    await component.submit();
    await component.newSession();
    expect(component.pendingQuestion()).toBe('');
    expect(component.question()).toBe('Show customers');
  });

  it('keeps a pasted key when the provider is chosen by hand', async () => {
    await render([]);
    const component = fixture.componentInstance;
    component.updateSetupKey('sk-abc');
    component.chooseSetupPreset('OpenAI');
    expect(component.presetName()).toBe('OpenAI');
    expect(component.draft().apiKey).toBe('sk-abc');
  });

  it('offers neither sign-in nor Managed AI until auth has answered', async () => {
    await render([]);
    const component = fixture.componentInstance;
    component.providers.select = vi.fn();
    authState.next({ status: 'authenticating' });
    component.selectProvider('__managed__');
    await fixture.whenStable();
    const card = () => (fixture.nativeElement as HTMLElement).querySelector('[data-testid="ai-setup-card"]');
    expect(card()?.textContent).not.toContain('Sign in');
    expect(card()?.textContent).not.toContain('Use Managed AI');
    authState.next({ status: 'notAuthenticated' });
    await fixture.whenStable();
    expect(card()?.textContent).toContain('Sign in for Managed AI');
  });

  it('sends on Enter and leaves Shift+Enter to start a new line', async () => {
    await render([]);
    const component = fixture.componentInstance;
    const submit = vi.spyOn(component, 'submit').mockResolvedValue();
    await vi.waitFor(() => expect(component.sessionState()).toBe('ready'));
    component.question.set('Show customers');
    await fixture.whenStable();
    const shift = { shiftKey: true, preventDefault: vi.fn() };
    component.onQuestionEnter(shift as unknown as Event);
    expect(shift.preventDefault).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    component.onQuestionEnter({ isComposing: true, preventDefault: vi.fn() } as unknown as Event);
    expect(submit).not.toHaveBeenCalled();
    const enter = { shiftKey: false, preventDefault: vi.fn() };
    component.onQuestionEnter(enter as unknown as Event);
    expect(enter.preventDefault).toHaveBeenCalled();
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('says Attach is coming soon, and labels attachments by type with an icon', async () => {
    await render([]);
    const component = fixture.componentInstance;
    const element = fixture.nativeElement as HTMLElement;
    element.querySelector('.composer-attach')?.dispatchEvent(new Event('click'));
    await fixture.whenStable();
    expect(component.attachNoticeOpen()).toBe(true);
    expect(component.contextIcon('table')).toBe('grid-outline');
    expect(component.contextIcon('view')).toBe('eye-outline');
  });

  it('returns the question to the input on Cancel', async () => {
    await render([]);
    const component = fixture.componentInstance;
    component.managed.set(false);
    component.providers.providers.set([]);
    component.providers.selectedId.set(undefined);
    component.question.set('Show customers');
    await component.submit();
    component.cancelSetup();
    expect(component.question()).toBe('Show customers');
    expect(component.setupCardVisible()).toBe(false);
    expect(component.inputLocked()).toBe(false);
  });

  it('drops a saved question that is too old to run by itself', async () => {
    sessionStorage.setItem('datatug.chat.pendingQuestion', JSON.stringify({ path: '/', question: 'Old', at: Date.now() - 31 * 60 * 1000 }));
    await render([]);
    expect(fixture.componentInstance.pendingQuestion()).toBe('');
    expect(fixture.componentInstance.question()).toBe('');
  });

  it('offers Managed AI, not sign-in, to a signed-in visitor without a provider', async () => {
    await render([]);
    const component = fixture.componentInstance;
    component.managed.set(false);
    component.providers.providers.set([]);
    component.providers.selectedId.set(undefined);
    component.question.set('Show customers');
    await component.submit();
    await fixture.whenStable();
    const card = (fixture.nativeElement as HTMLElement).querySelector('[data-testid="ai-setup-card"]');
    expect(card?.textContent).toContain('Use Managed AI');
    expect(card?.textContent).not.toContain('Sign in');
  });

  it('resets the dropdown to the AI in use after its add or manage entry', async () => {
    await render([]);
    const component = fixture.componentInstance;
    const select = { value: '__manage_providers__' } as HTMLIonSelectElement;
    component.managed.set(false);
    component.onProviderChange({ target: select } as unknown as Event);
    expect(component.providerModalOpen()).toBe(true);
    expect(select.value).toBe('p1');
  });

  it('keeps an endpoint changed by hand when the key names another provider', async () => {
    await render([]);
    const component = fixture.componentInstance;
    component.updateDraft('baseUrl', 'https://proxy.example.test');
    component.updateSetupKey('sk-ant-abc');
    expect(component.presetName()).toBe('DeepSeek');
    expect(component.draft().baseUrl).toBe('https://proxy.example.test');
    expect(component.draft().apiKey).toBe('sk-ant-abc');
  });

  it('selects the provider a key names, and leaves an ambiguous key alone', async () => {
    await render([]);
    const component = fixture.componentInstance;
    expect(providerPresetFromKey('  sk-ant-abc')).toBe('Anthropic');
    expect(providerPresetFromKey('sk-proj-abc')).toBe('OpenAI');
    expect(providerPresetFromKey('sk-svcacct-abc')).toBe('OpenAI');
    expect(providerPresetFromKey('sk-abc')).toBeUndefined();
    component.updateSetupKey('sk-ant-abc');
    expect(component.presetName()).toBe('Anthropic');
    expect(component.draft().apiKey).toBe('sk-ant-abc');
    component.updateSetupKey('sk-abc');
    expect(component.presetName()).toBe('Anthropic');
    expect(component.draft().apiKey).toBe('sk-abc');
  });

  it('acts on a chat chosen in the left panel', async () => {
    await render([]);
    const component = fixture.componentInstance;
    const nav = TestBed.inject(ChatSessionsNavService);
    await vi.waitFor(() => expect(component.sessionState()).toBe('ready'));
    await vi.waitFor(() => expect(nav.sessions().length).toBeGreaterThan(0));
    nav.request.set({ kind: 'new' });
    await vi.waitFor(() => expect(store.create).toHaveBeenCalled());
    await vi.waitFor(() => expect(nav.request()).toBeUndefined());
    await vi.waitFor(() => expect(component.sessionBusy()).toBe(false));
    nav.request.set({ kind: 'switch', id: 'other' });
    await vi.waitFor(() => expect(store.load).toHaveBeenCalledWith(expect.anything(), 'other'));
    expect(nav.request()).toBeUndefined();
  });

  it('hides provider setup when a provider is saved', async () => {
    await render([]);
    const component = fixture.componentInstance;
    component.providers.providers.set([]);
    component.providers.selectedId.set(undefined);
    component.providers.save = (draft) => {
      const provider = { ...draft, id: 'saved' };
      component.providers.providers.set([provider]);
      return provider;
    };
    component.providers.select = (id) => component.providers.selectedId.set(id);
    component.selectProvider('__add_provider__');
    await fixture.whenStable();
    component.updateDraft('apiKey', 'test-key');
    component.saveProvider();
    await fixture.whenStable();
    expect(component.providerModalOpen()).toBe(false);
    expect(component.providerChoice()).toBe('saved');
    expect(component.selectedProvider()?.id).toBe('saved');
    expect((fixture.nativeElement as HTMLElement).querySelector('[data-testid="ai-setup-card"]')).toBeNull();
  });

  it('shows a saved engine failure in plain language, with the engine text behind an expandable detail', async () => {
    await render([failedTurn]);
    expect(text()).toMatch(/needs totals or counts/);
    expect(details()).not.toBeNull();
    expect(details()?.open).toBe(false);
    expect(details()?.querySelector('summary')?.textContent).toContain('Technical details');
    expect(details()?.querySelector('pre')?.textContent).toBe(engineError);
    // The raw text is only inside the collapsed detail, never the headline.
    const headline = (fixture.nativeElement as HTMLElement).querySelector('.turn-error ion-text')?.textContent ?? '';
    expect(headline).not.toContain('join_aggregate');
  });

  it('starts local seed and session restore when the initial project reference arrives asynchronously', async () => {
    await render([], { storeId: 'store', projectId: 'datatug-demo-project' }, {}, true);
    const component = fixture.componentInstance;

    expect(component.projectRef()).toBeUndefined();
    expect(component.seedState()).toBe('loading');
    expect(component.sessionState()).toBe('loading');
    expect(data.ensureSeed).not.toHaveBeenCalled();
    expect(store.list).not.toHaveBeenCalled();

    deferredRouteParams?.next(convertToParamMap({ storeId: 'store', projectId: 'datatug-demo-project' }));
    await fixture.whenStable();
    await vi.waitFor(() => expect(component.sessionState()).toBe('ready'));

    expect(component.seedState()).toBe('ready');
    expect(component.sessionState()).toBe('ready');
    expect(data.ensureSeed).toHaveBeenCalledWith('store', 'datatug-demo-project');
    expect(store.list).toHaveBeenCalledWith(JSON.stringify(['store', 'datatug-demo-project']));
  });

  it('shows an already plain message as it is, with no technical detail', async () => {
    await render([
      {
        ...failedTurn,
        error: 'The AI provider rejected the request (HTTP 401).',
      },
    ]);
    expect(text()).toContain('The AI provider rejected the request (HTTP 401).');
    expect(details()).toBeNull();
  });

  it('keeps the engine message on the stored turn and shows the friendly text when a question fails', async () => {
    data.query.mockRejectedValue(new TypeError(engineError));
    await render([]);
    const component = fixture.componentInstance;
    component.question.set('Sales by country?');
    await component.submit();
    await fixture.whenStable();
    expect(store.failQuestion).toHaveBeenCalledWith(expect.any(String), 's1', 'new', engineError, undefined);
    expect(text()).toMatch(/needs totals or counts/);
    expect(details()?.querySelector('pre')?.textContent).toBe(engineError);
  });

  it('does not create a pending turn when a shared project sponsor has expired', async () => {
    eligibility.read.mockReturnValueOnce(of({ aiAllowed: false, reason: 'plan_ended' }));
    await render([], { storeId: 'github.com', projectId: 'datatug-demo-project' }, { projectApi: 'cloud', branch: 'main' });
    const component = fixture.componentInstance;
    component.question.set('Sales by country?');
    await component.submit();
    expect(eligibility.read).toHaveBeenCalledWith({
      storeId: 'github.com',
      projectId: 'datatug-demo-project',
      projectApi: 'cloud',
      branch: 'main',
    });
    expect(interpreter.interpret).not.toHaveBeenCalled();
    expect(store.appendQuestion).not.toHaveBeenCalled();
    expect(store.failQuestion).not.toHaveBeenCalled();
    expect(component.question()).toBe('Sales by country?');
    expect(component.sessionError()).toBe('The sponsor plan for this shared project has ended.');
    expect(component.submitting()).toBe(false);
  });

  it('fails closed on an unavailable eligibility read without exposing its server error', async () => {
    eligibility.read.mockReturnValueOnce(throwError(() => new Error('private backend detail')));
    await render([], {
      storeId: 'firestore',
      projectId: 'project_1',
      spaceId: 'space_1',
    });
    const component = fixture.componentInstance;
    component.question.set('Sales by country?');
    await component.submit();
    expect(interpreter.interpret).not.toHaveBeenCalled();
    expect(store.appendQuestion).not.toHaveBeenCalled();
    expect(store.failQuestion).not.toHaveBeenCalled();
    expect(component.question()).toBe('Sales by country?');
    expect(text()).not.toContain('private backend detail');
  });

  it('fails closed when the eligibility response has no boolean decision', async () => {
    eligibility.read.mockReturnValueOnce(of({} as { aiAllowed: boolean }));
    await render([], {
      storeId: 'firestore',
      projectId: 'project_1',
      spaceId: 'space_1',
    });
    const component = fixture.componentInstance;
    component.question.set('Sales by country?');
    await component.submit();
    expect(interpreter.interpret).not.toHaveBeenCalled();
    expect(store.appendQuestion).not.toHaveBeenCalled();
    expect(store.failQuestion).not.toHaveBeenCalled();
    expect(component.sessionError()).toBe('Project AI access could not be verified.');
  });

  it('resolves an already-created pending turn when fresh eligibility expires before interpretation', async () => {
    eligibility.read.mockReturnValueOnce(of({ aiAllowed: true })).mockReturnValueOnce(of({ aiAllowed: false, reason: 'plan_ended' }));
    await render([], { storeId: 'github.com', projectId: 'datatug-demo-project' }, { projectApi: 'cloud', branch: 'main' });
    const component = fixture.componentInstance;
    component.question.set('Sales by country?');
    await component.submit();
    expect(store.appendQuestion).toHaveBeenCalledTimes(1);
    expect(store.failQuestion).toHaveBeenCalledWith(expect.any(String), 's1', 'new', 'The sponsor plan for this shared project has ended.');
    expect(interpreter.interpret).not.toHaveBeenCalled();
    expect(component.turns().find((turn) => turn.id === 'new')?.state).toBe('error');
  });

  it('allows read-only project AI while the sponsor remains paid even when query saving is disabled', async () => {
    eligibility.read.mockReturnValueOnce(of({ aiAllowed: true })).mockReturnValueOnce(of({ aiAllowed: true }));
    interpreter.interpret.mockResolvedValueOnce({
      workspaceAction: {
        kind: 'attach',
        reference: {
          kind: 'project',
          projectId: 'datatug-demo-project',
          objectId: 'datatug-demo-project',
          title: 'Project',
        },
      },
      metrics: { requestBytes: 0, responseBytes: 0, interpretMs: 0 },
    });
    await render([], { storeId: 'github.com', projectId: 'datatug-demo-project' }, { projectApi: 'cloud', branch: 'main' });
    const component = fixture.componentInstance;
    component.question.set('Show me this project');
    await component.submit();
    expect(interpreter.interpret).toHaveBeenCalledTimes(1);
    expect(store.completeWorkspaceAction).toHaveBeenCalled();
  });

  it.each([
    ['local', 'local-project'],
    ['github.com', 'public-repo'],
    ['firestore', 'private-firestore-project'],
  ])('keeps ordinary %s BYOK interpretation outside shared sponsorship', async (storeId, projectId) => {
    await render([], { storeId, projectId });
    const component = fixture.componentInstance;
    component.question.set('Sales by country?');
    await component.submit();
    expect(eligibility.read).not.toHaveBeenCalled();
    expect(assistant.answer).toHaveBeenCalledTimes(1);
  });

  it('ignores a restore failure from the previous full project ref', async () => {
    await render([{ ...failedTurn, id: 'current', question: 'Current session' }]);
    const deferred = new Subject<(typeof session)[]>();
    store.list.mockReturnValueOnce(deferred as unknown as Promise<(typeof session)[]>);
    const component = fixture.componentInstance;
    const staleRestore = (component as unknown as { restoreSessions(): Promise<void> }).restoreSessions();
    await Promise.resolve();
    routeQuery.next(convertToParamMap({ projectApi: 'cloud', branch: 'other' }));
    await fixture.whenStable();
    deferred.error(new Error('stale restore failure'));
    await staleRestore;
    await fixture.whenStable();
    expect(component.sessionError()).toBeUndefined();
    expect(component.sessionState()).toBe('ready');
  });

  it('discards a deferred eligibility response after the full project ref changes', async () => {
    const deferred = new Subject<{ aiAllowed: boolean }>();
    eligibility.read.mockReturnValueOnce(deferred);
    await render([], { storeId: 'github.com', projectId: 'datatug-demo-project' }, { projectApi: 'cloud', branch: 'main' });
    const component = fixture.componentInstance;
    component.question.set('Sales by country?');
    const pending = component.submit();
    await Promise.resolve();
    routeQuery.next(convertToParamMap({ projectApi: 'cloud', branch: 'other' }));
    deferred.next({ aiAllowed: true });
    deferred.complete();
    await pending;
    expect(interpreter.interpret).not.toHaveBeenCalled();
  });

  it.each([
    [{ projectApi: 'cloud', branch: 'other' }, 'branch'],
    [{ projectApi: 'private', branch: 'main' }, 'API'],
  ])('discards a denied eligibility response after a full ref %s change', async (nextQuery) => {
    const deferred = new Subject<{ aiAllowed: boolean; reason?: string }>();
    eligibility.read.mockReturnValueOnce(deferred);
    await render([], { storeId: 'github.com', projectId: 'datatug-demo-project' }, { projectApi: 'cloud', branch: 'main', spaceId: 'space-1' });
    const component = fixture.componentInstance;
    component.question.set('Sales by country?');
    const pending = component.submit();
    await Promise.resolve();
    routeQuery.next(convertToParamMap(nextQuery));
    deferred.next({ aiAllowed: false, reason: 'plan_ended' });
    deferred.complete();
    await pending;
    expect(store.appendQuestion).not.toHaveBeenCalled();
    expect(store.failQuestion).not.toHaveBeenCalled();
    expect(interpreter.interpret).not.toHaveBeenCalled();
    expect(component.sessionError()).not.toBe('The sponsor plan for this shared project has ended.');
  });

  it('discards a denied eligibility response after the Space changes during the read', async () => {
    const deferred = new Subject<{ aiAllowed: boolean; reason?: string }>();
    eligibility.read.mockReturnValueOnce(deferred);
    await render([], {
      storeId: 'firestore',
      projectId: 'project_1',
      spaceId: 'space-1',
    });
    const component = fixture.componentInstance;
    component.question.set('Sales by country?');
    const pending = component.submit();
    await Promise.resolve();
    routeParams.next(
      convertToParamMap({
        storeId: 'firestore',
        projectId: 'project_1',
        spaceId: 'space-2',
      }),
    );
    deferred.next({ aiAllowed: false, reason: 'plan_ended' });
    deferred.complete();
    await pending;
    expect(store.appendQuestion).not.toHaveBeenCalled();
    expect(store.failQuestion).not.toHaveBeenCalled();
    expect(interpreter.interpret).not.toHaveBeenCalled();
    expect(component.sessionError()).not.toBe('The sponsor plan for this shared project has ended.');
  });

  it('terminalizes a persisted pending question when the branch changes during fresh eligibility', async () => {
    const deferred = new Subject<{ aiAllowed: boolean }>();
    eligibility.read.mockReturnValueOnce(of({ aiAllowed: true })).mockReturnValueOnce(deferred);
    await render([], { storeId: 'github.com', projectId: 'datatug-demo-project' }, { projectApi: 'cloud', branch: 'main' });
    const component = fixture.componentInstance;
    component.question.set('Sales by country?');
    const pendingSubmit = component.submit();
    await vi.waitFor(() => expect(eligibility.read).toHaveBeenCalledTimes(2));

    routeQuery.next(convertToParamMap({ projectApi: 'cloud', branch: 'other' }));
    deferred.next({ aiAllowed: true });
    deferred.complete();
    await pendingSubmit;
    await fixture.whenStable();

    expect(store.appendQuestion).toHaveBeenCalledTimes(1);
    expect(store.failQuestion).toHaveBeenCalledWith(
      JSON.stringify(['github.com', 'datatug-demo-project']),
      's1',
      'new',
      'This request was interrupted. Ask it again to retry.',
    );
    expect(interpreter.interpret).not.toHaveBeenCalled();
    expect(data.query).not.toHaveBeenCalled();
    expect(component.turns().some((turn) => turn.id === 'new')).toBe(false);
    expect(component.sessionError()).toBeUndefined();
  });

  it('terminalizes a pending question when the provider rejects after the branch changes', async () => {
    let rejectInterpret!: (error: Error) => void;
    interpreter.interpret.mockImplementationOnce(
      () => new Promise((_resolve, reject) => (rejectInterpret = reject)),
    );
    await render([], { storeId: 'github.com', projectId: 'datatug-demo-project' }, { projectApi: 'cloud', branch: 'main' });
    const component = fixture.componentInstance;
    component.question.set('Sales by country?');
    const pendingSubmit = component.submit();
    await vi.waitFor(() => expect(interpreter.interpret).toHaveBeenCalledTimes(1));

    routeQuery.next(convertToParamMap({ projectApi: 'cloud', branch: 'other' }));
    rejectInterpret(new Error('stale provider detail'));
    await pendingSubmit;
    await fixture.whenStable();

    expect(store.failQuestion).toHaveBeenCalledWith(
      JSON.stringify(['github.com', 'datatug-demo-project']),
      's1',
      'new',
      'This request was interrupted. Ask it again to retry.',
    );
    expect(data.query).not.toHaveBeenCalled();
    expect(component.turns().some((turn) => turn.id === 'new')).toBe(false);
    expect(component.sessionError()).toBeUndefined();
  });

  it('re-seeds after auth changes while an older local seed is still loading', async () => {
    await render([]);
    const component = fixture.componentInstance;
    component.seedState.set('loading');
    let resolveOldSeed!: () => void;
    const oldSeedResult = new Promise<void>((resolve) => (resolveOldSeed = resolve));
    data.ensureSeed.mockImplementationOnce(() => oldSeedResult);
    const oldSeed = (component as unknown as { seed(): Promise<void> }).seed();
    await Promise.resolve();

    authState.next({ status: 'anonymous' });
    authState.next({ status: 'authenticated', user: { uid: 'actor-2' } });
    await fixture.whenStable();
    expect(component.seedState()).toBe('ready');

    resolveOldSeed();
    await oldSeed;
    expect(component.seedState()).toBe('ready');
  });

  it('discards a deferred eligibility response after the authenticated actor changes', async () => {
    const deferred = new Subject<{ aiAllowed: boolean }>();
    eligibility.read.mockReturnValueOnce(deferred);
    await render([], { storeId: 'github.com', projectId: 'datatug-demo-project' }, { projectApi: 'cloud', branch: 'main' });
    const component = fixture.componentInstance;
    component.question.set('Sales by country?');
    const pending = component.submit();
    await Promise.resolve();
    authState.next({ status: 'authenticated', user: { uid: 'actor-2' } });
    deferred.next({ aiAllowed: true });
    deferred.complete();
    await pending;
    expect(interpreter.interpret).not.toHaveBeenCalled();
  });

  describe('when the related tables cannot be built for a saved result', () => {
    const result: ChatTurn = {
      id: 'r1',
      question: 'Customers?',
      state: 'result',
      recordSetId: 'rs1',
      tugql: '{}',
      rows: [{ CustomerId: 1 }],
    };
    const relatedError = (): HTMLElement | null => (fixture.nativeElement as HTMLElement).querySelector('.join-candidates .turn-error');

    it('explains an engine error in plain language, with the engine text behind an expandable detail', async () => {
      const raw = 'join_scope at from.joins[0].on[0].left: forward alias c';
      joiner.candidates.mockImplementation(() => {
        throw new Error(raw);
      });
      await render([result]);
      expect(relatedError()?.querySelector('ion-text')?.textContent).toMatch(/table or column that is not available/);
      expect(relatedError()?.querySelector('ion-text')?.textContent).not.toContain('join_scope');
      expect(relatedError()?.querySelector('details.error-detail summary')?.textContent).toContain('Technical details');
      expect(relatedError()?.querySelector('details.error-detail pre')?.textContent).toBe(raw);
      expect(text()).not.toContain('No further foreign-key relationships');
    });

    it('shows an already plain failure as it is, with no technical detail', async () => {
      joiner.candidates.mockImplementation(() => {
        throw 'not an Error';
      });
      await render([result]);
      expect(relatedError()?.querySelector('ion-text')?.textContent).toContain('The saved query cannot be read with the current schema.');
      expect(relatedError()?.querySelector('details')).toBeNull();
    });
  });

  describe('when the chat session or the local data cannot be loaded', () => {
    const alert = (): HTMLElement | null => (fixture.nativeElement as HTMLElement).querySelector('.chat-history > .ion-padding .turn-error');

    it('shows a library failure while restoring the session in plain language, with the raw text on demand', async () => {
      store.list.mockRejectedValueOnce(new Error('Failed to execute transaction on IDBDatabase: closing'));
      await render([]);
      expect(alert()?.querySelector('ion-text')?.textContent).toBe('Something went wrong with this chat session.');
      expect(alert()?.querySelector('details.error-detail pre')?.textContent).toBe('Failed to execute transaction on IDBDatabase: closing');
    });

    it('shows a failure of the local Chinook data in plain language, with the raw text on demand', async () => {
      data.ensureSeed.mockRejectedValueOnce(new Error('QuotaExceededError: the quota has been exceeded'));
      await render([]);
      expect(alert()?.querySelector('ion-text')?.textContent).toBe('Project context could not be loaded.');
      expect(alert()?.querySelector('details.error-detail pre')?.textContent).toBe('QuotaExceededError: the quota has been exceeded');
    });

    it('shows DataTug’s own sentence as it is, with no technical detail', async () => {
      data.ensureSeed.mockRejectedValueOnce(new Error('The local Chinook seed fixture is unavailable.'));
      await render([]);
      expect(alert()?.querySelector('ion-text')?.textContent).toBe('The local Chinook seed fixture is unavailable.');
      expect(alert()?.querySelector('details')).toBeNull();
    });
  });
});
