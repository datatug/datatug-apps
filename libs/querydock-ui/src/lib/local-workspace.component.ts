import { NgTemplateOutlet } from '@angular/common';
import {
  Component,
  ChangeDetectionStrategy,
  HostListener,
  input,
  output,
  signal,
  computed,
  viewChild,
  ElementRef,
  inject,
  Injector,
  afterNextRender,
  DestroyRef,
} from '@angular/core';
import { IonApp } from '@ionic/angular/ion-app';
import { IonButton } from '@ionic/angular/ion-button';
import { IonButtons } from '@ionic/angular/ion-buttons';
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
import { ThemeSwitcherComponent } from '@datatug/query-ui/theme';
import { LocalWorkspaceController } from './local-workspace-controller';
@Component({
  selector: 'datatug-local-workspace',
  imports: [
    NgTemplateOutlet,
    ThemeSwitcherComponent,
    IonApp,
    IonButton,
    IonButtons,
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
    this.storageDetailsOpen.set(false);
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
      this.controller() === c &&
      c.snapshot() === snapshot &&
      c.workspace.executionGeneration === generation;
    afterNextRender(
      () => {
        if (!current()) return stop();
        reconcileCompletion = this.revealResults() && !!c.workspace.running();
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
  readonly focused = signal(false);
  readonly storageDetailsOpen = signal(false);
  readonly storageSummary =
    viewChild<ElementRef<HTMLButtonElement>>('storageSummary');
  closeStorageDetails(): void {
    this.storageDetailsOpen.set(false);
    this.storageSummary()?.nativeElement.focus();
  }
  readonly storageLabel = computed(() => {
    const c = this.controller();
    if (!c.workspace.ready()) return c.t('loading');
    if (
      c.workspace.drafts.status().phase === 'error' ||
      c.workspace.validationError() ||
      c.hasParameterError()
    )
      return c.locale() === 'ru' ? 'Не сохранено' : 'Not saved';
    if (c.workspace.drafts.status().phase === 'saving')
      return c.locale() === 'ru' ? 'Сохранение…' : 'Saving…';
    return c.locale() === 'ru' ? 'Только в браузере' : 'Local only';
  });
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
    if (event.key === 'Escape' && this.storageDetailsOpen()) {
      this.closeStorageDetails();
      event.preventDefault();
      return;
    }
    this.controller().onKey(event);
  }
}
