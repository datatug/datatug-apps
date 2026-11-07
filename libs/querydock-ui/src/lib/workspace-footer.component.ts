import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { IonButton } from '@ionic/angular/ion-button';
import { IonSpinner } from '@ionic/angular/ion-spinner';
import { LocalWorkspaceController } from './local-workspace-controller';

@Component({
  selector: 'datatug-workspace-footer',
  imports: [IonButton, IonSpinner],
  templateUrl: './workspace-footer.component.html',
  styleUrl: './workspace-footer.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WorkspaceFooterComponent {
  readonly controller = input.required<LocalWorkspaceController>();
  readonly querydockActions = input(false);
  readonly showFocus = input(false);
  readonly focused = input(false);
  readonly focusRequested = output<void>();
  readonly focusLabel = computed(() => {
    const russian = this.controller().locale() === 'ru';
    return this.focused()
      ? russian
        ? 'Обзор'
        : 'Overview'
      : russian
        ? 'Фокус'
        : 'Focus';
  });
  readonly runRequested = output<void>();
  readonly cloneRequested = output<void>();
  readonly handoffRequested = output<void>();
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
  closeDetailsWithoutFocus(): void {
    this.storageDetailsOpen.set(false);
  }
}
