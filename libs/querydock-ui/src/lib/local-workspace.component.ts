import { NgTemplateOutlet } from '@angular/common';
import {
  Component,
  ChangeDetectionStrategy,
  HostListener,
  input,
  output,
  signal,
  computed,
  effect,
  untracked,
  viewChild,
  ElementRef,
  inject,
  Injector,
  afterNextRender,
  DestroyRef,
} from '@angular/core';
import { IonApp } from '@ionic/angular/ion-app';
import { IonButton } from '@ionic/angular/ion-button';
import { IonCard } from '@ionic/angular/ion-card';
import { IonCardContent } from '@ionic/angular/ion-card-content';
import { IonCheckbox } from '@ionic/angular/ion-checkbox';
import { IonContent } from '@ionic/angular/ion-content';
import { IonFooter } from '@ionic/angular/ion-footer';
import { IonHeader } from '@ionic/angular/ion-header';
import { IonInput } from '@ionic/angular/ion-input';
import { IonItem } from '@ionic/angular/ion-item';
import { IonItemDivider } from '@ionic/angular/ion-item-divider';
import { IonLabel } from '@ionic/angular/ion-label';
import { IonSelect } from '@ionic/angular/ion-select';
import { IonSelectOption } from '@ionic/angular/ion-select-option';
import { IonSegment } from '@ionic/angular/ion-segment';
import { IonSegmentButton } from '@ionic/angular/ion-segment-button';
import { IonSpinner } from '@ionic/angular/ion-spinner';
import { IonToolbar } from '@ionic/angular/ion-toolbar';
import { SqlEditorComponent } from '@datatug/query-ui/sql-editor';
import { ResultsGridComponent } from '@datatug/query-ui/results-grid';
import { ThemeService, ThemeSwitcherComponent } from '@datatug/query-ui/theme';
import type { QueryGraphInput } from '@datatug/query-graph/core';
import { QueryGraphPanelComponent } from '@datatug/query-graph-ui';
import { LocalWorkspaceController } from './local-workspace-controller';
import { WorkspaceFooterComponent } from './workspace-footer.component';
import { WorkspacePaneNavigationComponent } from './workspace-pane-navigation.component';
@Component({
  selector: 'datatug-local-workspace',
  imports: [
    NgTemplateOutlet,
    WorkspaceFooterComponent,
    WorkspacePaneNavigationComponent,
    ThemeSwitcherComponent,
    QueryGraphPanelComponent,
    IonApp,
    IonButton,
    IonCard,
    IonCardContent,
    IonCheckbox,
    IonContent,
    IonFooter,
    IonHeader,
    IonInput,
    IonItem,
    IonItemDivider,
    IonLabel,
    IonSelect,
    IonSelectOption,
    IonSegment,
    IonSegmentButton,
    IonSpinner,
    IonToolbar,
    SqlEditorComponent,
    ResultsGridComponent,
  ],
  templateUrl: './local-workspace.component.html',
  styleUrl: './local-workspace.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LocalWorkspaceComponent {
  readonly graphTheme = inject(ThemeService).resolved;
  readonly graphInput = computed<QueryGraphInput | undefined>(() => {
    const c = this.controller();
    if (!c.workspace.ready()) return undefined;
    const snapshot = c.snapshot(),
      query = c.query();
    return {
      language: 'sql',
      source: query.sql,
      dialect: snapshot.engine === 'postgres' ? 'postgresql' : snapshot.engine,
      identity: `${c.workspace.drafts.workspace().activeFiddleId}:${snapshot.activeQueryId}`,
    };
  });
  constructor() {
    effect(() => {
      const c = this.controller();
      void c.workspace.drafts.workspace().activeFiddleId;
      void c.snapshot().activeQueryId;
      untracked(() => this.workspacePane.set('editors'));
    });
  }
  readonly themeLabels = computed(() =>
    this.controller().locale() === 'ru'
      ? {
          name: 'Цветовая тема',
          light: 'Светлая',
          dark: 'Тёмная',
          auto: 'Системная',
        }
      : { name: 'Colour theme', light: 'Light', dark: 'Dark', auto: 'System' },
  );
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);
  readonly scrollViewport = viewChild<IonContent, ElementRef<HTMLElement>>(
    'scrollViewport',
    { read: ElementRef },
  );
  readonly resultsCard = viewChild<IonCard, ElementRef<HTMLElement>>(
    'resultsCard',
    {
      read: ElementRef,
    },
  );
  async quickRun(): Promise<void> {
    const c = this.controller();
    if (
      !c.workspace.ready() ||
      c.workspace.running() ||
      c.workspace.validationError() ||
      c.hasParameterError()
    )
      return;
    this.footer()?.closeDetailsWithoutFocus();
    this.workspacePane.set('results');
    const snapshot = c.snapshot();
    const completion = c.run();
    const generation = c.workspace.executionGeneration;
    let abandoned = false,
      stopped = false,
      reconcileCompletion = false;
    const onIntent = (event: Event) => {
      if (
        event.type !== 'keydown' ||
        [
          'ArrowUp',
          'ArrowDown',
          'PageUp',
          'PageDown',
          'Home',
          'End',
          ' ',
        ].includes((event as KeyboardEvent).key)
      )
        abandoned = true;
    };
    const intents = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
    const stop = () => {
      if (stopped) return;
      stopped = true;
      for (const event of intents)
        document.removeEventListener(event, onIntent, true);
      unregister?.();
    };
    for (const event of intents)
      document.addEventListener(event, onIntent, {
        capture: true,
        passive: true,
      });
    const unregister = this.destroyRef.onDestroy(stop);
    const current = () =>
      !abandoned &&
      !stopped &&
      this.workspacePane() === 'results' &&
      this.controller() === c &&
      c.snapshot() === snapshot &&
      c.workspace.executionGeneration === generation;
    afterNextRender(
      () => {
        if (!current()) return stop();
        this.revealResults();
        reconcileCompletion = !!c.workspace.running();
        if (!reconcileCompletion) stop();
      },
      { injector: this.injector },
    );
    let callbackOwnsCleanup = false;
    try {
      await completion;
      if (!current()) return;
      const result = c.workspace.result(),
        error = c.workspace.error();
      if (!result && !error) return;
      afterNextRender(
        () => {
          try {
            if (
              current() &&
              reconcileCompletion &&
              c.workspace.result() === result &&
              c.workspace.error() === error
            )
              this.revealResults();
          } finally {
            stop();
          }
        },
        { injector: this.injector },
      );
      callbackOwnsCleanup = true;
    } finally {
      if (!callbackOwnsCleanup) stop();
    }
  }
  private revealResults(): boolean {
    const card = this.resultsCard()?.nativeElement;
    const viewport = this.scrollViewport()?.nativeElement;
    if (!card || !viewport) return false;
    const pane = card.getBoundingClientRect(),
      screen = viewport.getBoundingClientRect();
    if (pane.top >= screen.top && pane.bottom <= screen.bottom) return false;
    card.scrollIntoView({
      block: 'start',
      behavior:
        typeof matchMedia === 'function' &&
        matchMedia('(prefers-reduced-motion: reduce)').matches
          ? 'auto'
          : 'smooth',
    });
    return true;
  }
  readonly querydockActions = input(false);
  readonly accountLabel = input('Sign in');
  readonly accountRequested = output<void>();
  readonly homepage = input(false);
  readonly collapsed = signal(false);
  readonly mobileOpen = signal(false);
  readonly mobile = signal(
    typeof matchMedia !== 'undefined' &&
      matchMedia('(max-width: 720px)').matches,
  );
  readonly workspacePane = signal<'editors' | 'results'>('editors');
  selectWorkspacePane(value: unknown): void {
    if (value !== 'editors' && value !== 'results') return;
    if (value === this.workspacePane()) return;
    this.workspacePane.set(value);
    if (value !== 'results' || !this.mobile()) return;
    const c = this.controller(),
      snapshot = c.snapshot(),
      generation = c.workspace.executionGeneration;
    let abandoned = false;
    const onIntent = () => {
      abandoned = true;
    };
    const intents = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
    const stop = () => {
      for (const event of intents)
        document.removeEventListener(event, onIntent, true);
      unregister();
    };
    for (const event of intents)
      document.addEventListener(event, onIntent, {
        capture: true,
        passive: true,
      });
    const unregister = this.destroyRef.onDestroy(stop);
    afterNextRender(
      () => {
        try {
          if (
            !abandoned &&
            !this.destroyRef.destroyed &&
            this.mobile() &&
            this.workspacePane() === 'results' &&
            this.controller() === c &&
            c.snapshot() === snapshot &&
            c.workspace.executionGeneration === generation
          )
            this.revealResults();
        } finally {
          stop();
        }
      },
      { injector: this.injector },
    );
  }
  @HostListener('window:resize') updateViewport(): void {
    this.mobile.set(matchMedia('(max-width: 720px)').matches);
    if (!this.mobile()) this.mobileOpen.set(false);
  }
  toggleSidebar(): void {
    if (this.mobile()) this.mobileOpen.set(!this.mobileOpen());
    else this.collapsed.set(!this.collapsed());
  }
  toggleFocus(): void {
    this.focused.set(!this.focused());
    this.collapsed.set(this.focused());
    this.mobileOpen.set(false);
  }
  readonly queryInTabs = signal(false);
  readonly inputPane = signal<'schema' | 'seed' | 'query'>('schema');
  readonly queryLayoutLabel = computed(() => {
    const russian = this.controller().locale() === 'ru';
    return this.queryInTabs()
      ? russian
        ? 'Переместить запрос в правую колонку'
        : 'Move Query to right column'
      : russian
        ? 'Переместить запрос во вкладки'
        : 'Move Query into tabs';
  });
  selectInputPane(value: unknown): void {
    if (
      value === 'schema' ||
      value === 'seed' ||
      (value === 'query' && this.queryInTabs())
    ) {
      this.inputPane.set(value);
    }
  }
  toggleQueryLayout(): void {
    this.queryInTabs.set(!this.queryInTabs());
    this.inputPane.set(this.queryInTabs() ? 'query' : 'schema');
  }
  readonly focused = signal(false);
  readonly footer = viewChild(WorkspaceFooterComponent);
  readonly homeRequested = output<void>();
  readonly examplesRequested = output<void>();
  readonly cloneRequested = output<void>();
  readonly handoffRequested = output<void>();
  readonly localeRequested = output<'en' | 'ru'>();
  readonly controller = input.required<LocalWorkspaceController>();
  readonly brand = input('QueryDock');
  readonly suffix = input('.run');
  readonly privacyNotice = input<string>();
  @HostListener('document:keydown', ['$event']) onKey(
    event: KeyboardEvent,
  ): void {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
      event.preventDefault();
      void this.quickRun();
      return;
    }
    if (event.key === 'Escape' && this.footer()?.storageDetailsOpen()) {
      this.footer()?.closeStorageDetails();
      event.preventDefault();
      return;
    }
    this.controller().onKey(event);
  }
}
