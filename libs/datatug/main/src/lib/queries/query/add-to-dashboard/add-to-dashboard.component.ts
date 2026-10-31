import { HttpErrorResponse } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { Router } from '@angular/router';
import {
  IonButton,
  IonButtons,
  IonContent,
  IonFooter,
  IonHeader,
  IonIcon,
  IonInput,
  IonItem,
  IonItemDivider,
  IonLabel,
  IonList,
  IonNote,
  IonRadio,
  IonRadioGroup,
  IonSegment,
  IonSegmentButton,
  IonSelect,
  IonSelectOption,
  IonSpinner,
  IonText,
  IonTitle,
  IonToolbar,
} from '@ionic/angular';
import type { Board } from '@datatug/board-models';
import { addIcons } from 'ionicons';
import { addOutline, closeOutline } from 'ionicons/icons';
import { firstValueFrom } from 'rxjs';
import type { IProjectRef } from '../../../core/project-context';
import type { IProjBoard } from '../../../models/definition/project';
import { projectPageHref, withQuery } from '../../../nav/project-page-href';
import {
  ProjectAssetsApiService,
  type BoardAssetWrite,
} from '../../../services/project/project-assets-api.service';
import { serverSaveReason } from '../../query-editor-state-service';
import { addSavedQueryWidget, newDashboardBoard, type DashboardWidgetChoice } from './add-to-dashboard';

const NEW_BOARD = 'new';

/**
 * REQ add-to-dashboard: the "Add to dashboard" sheet of a saved query on a DataTug Cloud project. The user picks a
 * new dashboard (with a title) or an existing one, then Table or Chart, and confirms. The board is saved through
 * `boards/save_board` in the project's environment: a new board with `ifNoneMatch`, an existing one with `ifMatch` on
 * the revision read in this sheet. A `409` re-reads the board and asks again; it never overwrites.
 */
@Component({
  selector: 'sneat-datatug-add-to-dashboard',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    IonHeader, IonToolbar, IonTitle, IonButtons, IonButton, IonContent, IonFooter, IonIcon, IonList, IonItem, IonItemDivider, IonLabel,
    IonRadioGroup, IonRadio, IonInput, IonSegment, IonSegmentButton, IonSelect, IonSelectOption, IonSpinner, IonText,
    IonNote,
  ],
  template: `
    <ion-header>
      <ion-toolbar color="light">
        <ion-title>Add to dashboard</ion-title>
        <ion-buttons slot="end">
          <ion-button data-testid="add-to-dashboard-close" aria-label="Close" (click)="dismissed.emit()">
            <ion-icon name="close-outline" slot="icon-only" />
          </ion-button>
        </ion-buttons>
      </ion-toolbar>
    </ion-header>
    <ion-content class="ion-padding-vertical">
      <ion-list>
        <ion-item-divider color="light"><ion-label>Dashboard</ion-label></ion-item-divider>
        <ion-radio-group [value]="target()" (ionChange)="onTargetChange($event)">
          <ion-item>
            <ion-radio value="new" data-testid="add-to-dashboard-new">New dashboard</ion-radio>
          </ion-item>
          @if (target() === 'new') {
            <ion-item>
              <ion-input data-testid="add-to-dashboard-title" label="Title" labelPlacement="stacked"
                placeholder="Sales" [value]="newTitle()" (ionInput)="newTitle.set($event.detail.value ?? '')" />
            </ion-item>
          }
          @for (board of boards(); track board.id) {
            <ion-item>
              <ion-radio [value]="board.id" [attr.data-testid]="'add-to-dashboard-board-' + board.id">{{ board.title || board.id }}</ion-radio>
            </ion-item>
          }
        </ion-radio-group>
        @if (boardsLoading()) {
          <ion-item lines="none"><ion-spinner name="dots" slot="start" /><ion-label>Loading dashboards…</ion-label></ion-item>
        }
        @if (boardsError(); as error) {
          <ion-item lines="none"><ion-text color="danger"><p>{{ error }}</p></ion-text></ion-item>
        }
        <ion-item-divider color="light"><ion-label>Show as</ion-label></ion-item-divider>
        <ion-item lines="none">
          <ion-segment [value]="kind()" (ionChange)="chooseKind($event.detail.value)" aria-label="Widget type">
            <ion-segment-button value="table" data-testid="add-to-dashboard-table"><ion-label>Table</ion-label></ion-segment-button>
            <ion-segment-button value="chart" data-testid="add-to-dashboard-chart" [disabled]="columns().length < 2">
              <ion-label>Chart</ion-label>
            </ion-segment-button>
          </ion-segment>
        </ion-item>
        @if (columns().length < 2) {
          <ion-item lines="none"><ion-note>Run the query first to choose chart columns.</ion-note></ion-item>
        }
        @if (kind() === 'chart') {
          <ion-item>
            <ion-select label="Category column" data-testid="add-to-dashboard-category" [value]="categoryColumn()"
              (ionChange)="categoryColumn.set($event.detail.value)">
              @for (column of columns(); track column) { <ion-select-option [value]="column">{{ column }}</ion-select-option> }
            </ion-select>
          </ion-item>
          <ion-item>
            <ion-select label="Value column" data-testid="add-to-dashboard-value" [value]="valueColumn()"
              (ionChange)="valueColumn.set($event.detail.value)">
              @for (column of columns(); track column) { <ion-select-option [value]="column">{{ column }}</ion-select-option> }
            </ion-select>
          </ion-item>
        }
      </ion-list>
      @if (error(); as message) {
        <p class="ion-padding-horizontal" role="alert" data-testid="add-to-dashboard-error"><ion-text color="danger">{{ message }}</ion-text></p>
      }
    </ion-content>
    <ion-footer>
      <ion-toolbar>
        <ion-buttons slot="end">
          <ion-button fill="outline" data-testid="add-to-dashboard-cancel" (click)="dismissed.emit()"><ion-label>Cancel</ion-label></ion-button>
          <ion-button color="primary" fill="solid" data-testid="add-to-dashboard-confirm" [disabled]="!canConfirm()" (click)="confirm()">
            @if (saving()) { <ion-spinner name="dots" slot="start" /> } @else { <ion-icon name="add-outline" slot="start" /> }
            <ion-label>Add to dashboard</ion-label>
          </ion-button>
        </ion-buttons>
      </ion-toolbar>
    </ion-footer>
  `,
})
export class AddToDashboardComponent {
  private readonly api = inject(ProjectAssetsApiService);
  private readonly router = inject(Router);

  readonly projectRef = input.required<IProjectRef>();
  readonly environment = input.required<string>();
  readonly query = input.required<{ readonly id: string; readonly title?: string }>();
  /** The columns of the query's last result; a chart needs two to map. */
  readonly columns = input<readonly string[]>([]);
  readonly dismissed = output<void>();

  readonly boards = signal<readonly IProjBoard[]>([]);
  readonly boardsLoading = signal(false);
  readonly boardsError = signal<string | undefined>(undefined);
  readonly target = signal<string>(NEW_BOARD);
  readonly newTitle = signal('');
  readonly kind = signal<'table' | 'chart'>('table');
  readonly categoryColumn = signal('');
  readonly valueColumn = signal('');
  /** The existing board as read in this sheet, with the revision its save is conditioned on. */
  readonly loaded = signal<{ readonly board: Board; readonly revision: string } | undefined>(undefined);
  readonly loadingBoard = signal(false);
  readonly saving = signal(false);
  readonly error = signal<string | undefined>(undefined);

  private newBoardId = 'board-' + crypto.randomUUID();
  private readonly cardId = 'card-' + crypto.randomUUID();
  private pending?: { readonly key: string; readonly write: BoardAssetWrite };
  private boardRead = 0;

  readonly canConfirm = computed(
    () =>
      !this.saving() &&
      !this.loadingBoard() &&
      (this.target() === NEW_BOARD ? !!this.newTitle().trim() : !!this.loaded()) &&
      (this.kind() === 'table' || (!!this.categoryColumn() && !!this.valueColumn())),
  );

  constructor() {
    addIcons({ addOutline, closeOutline });
    effect(() => {
      const ref = this.projectRef();
      const environment = this.environment();
      untracked(() => this.loadBoards(ref, environment));
    });
  }

  private loadBoards(ref: IProjectRef, environment: string): void {
    this.boardsLoading.set(true);
    this.boardsError.set(undefined);
    firstValueFrom(this.api.boards(ref, environment))
      .then((boards) => this.boards.set(boards))
      .catch(() => this.boardsError.set('Your dashboards could not be loaded. You can still add this query to a new one.'))
      .finally(() => this.boardsLoading.set(false));
  }

  /**
   * The radio group's own `ionChange`. The New dashboard title `ion-input` sits inside the group, and its
   * `ionChange` (fired on blur) bubbles here too: taking that as a choice would make the typed title the target.
   */
  onTargetChange(event: Event): void {
    if (event.target !== event.currentTarget) return;
    this.chooseTarget((event as CustomEvent<{ value?: unknown }>).detail?.value);
  }

  chooseTarget(value: unknown): void {
    const target = typeof value === 'string' ? value : NEW_BOARD;
    this.target.set(target);
    this.error.set(undefined);
    this.loaded.set(undefined);
    if (target !== NEW_BOARD) void this.readBoard(target);
  }

  chooseKind(value: unknown): void {
    const kind = value === 'chart' && this.columns().length >= 2 ? 'chart' : 'table';
    this.kind.set(kind);
    if (kind === 'chart') {
      const [first, second] = this.columns();
      if (!this.categoryColumn()) this.categoryColumn.set(first);
      if (!this.valueColumn()) this.valueColumn.set(second);
    }
  }

  /** Reads the chosen board and the revision a save of it must match. */
  private async readBoard(id: string): Promise<void> {
    const read = ++this.boardRead;
    this.loadingBoard.set(true);
    try {
      const snapshot = await firstValueFrom(this.api.board(this.projectRef(), this.environment(), id));
      if (read === this.boardRead && this.target() === id) this.loaded.set(snapshot);
    } catch {
      if (read === this.boardRead) this.error.set('This dashboard could not be read. Choose it again or pick another one.');
    } finally {
      if (read === this.boardRead) this.loadingBoard.set(false);
    }
  }

  /** Whether the board as stored now already holds this sheet's card. */
  private async alreadySaved(boardId: string): Promise<boolean> {
    try {
      const current = await firstValueFrom(this.api.board(this.projectRef(), this.environment(), boardId));
      return !!current.board.rows?.some((row) => row.cards?.some((card) => card.id === this.cardId));
    } catch {
      return false;
    }
  }

  async confirm(): Promise<void> {
    if (!this.canConfirm()) return;
    const ref = this.projectRef();
    const environment = this.environment();
    const choice: DashboardWidgetChoice = this.kind() === 'chart'
      ? { kind: 'chart', categoryColumn: this.categoryColumn(), valueColumn: this.valueColumn() }
      : { kind: 'table' };
    const existing = this.target() === NEW_BOARD ? undefined : this.loaded();
    let write: BoardAssetWrite;
    try {
      const base = existing?.board ?? newDashboardBoard(this.newBoardId, this.newTitle());
      const board = addSavedQueryWidget(base, this.query(), choice, this.cardId);
      const condition = existing ? { ifMatch: existing.revision } : { ifNoneMatch: true as const };
      const key = JSON.stringify([board, condition]);
      // A retry of the very same write keeps its operation, so a lost reply never saves twice.
      write = this.pending?.key === key
        ? this.pending.write
        : { operationId: crypto.randomUUID(), ...condition, board };
      this.pending = { key, write };
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : 'This widget cannot be added.');
      return;
    }
    this.saving.set(true);
    this.error.set(undefined);
    const open = async (boardId: string) => {
      this.pending = undefined;
      await this.router.navigateByUrl(
        // `environment` selects the hosted board scope; `env` is the app-wide environment the widgets run in.
        withQuery(projectPageHref(ref, ['board', boardId]), `environment=${encodeURIComponent(environment)}&env=${encodeURIComponent(environment)}`),
      );
      this.dismissed.emit();
    };
    try {
      const saved = await firstValueFrom(this.api.saveBoard(ref, environment, write));
      await open(saved.boardId);
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status === 409) {
        // A replayed write whose first reply was lost may answer 409: if the board already holds this card, it landed.
        if (await this.alreadySaved(write.board.id)) {
          await open(write.board.id);
          return;
        }
        this.pending = undefined;
        if (existing) {
          // Never overwrite: show the current board and ask again.
          this.error.set('This dashboard changed since you opened it. It has been reloaded; confirm again to add the widget.');
          await this.readBoard(existing.board.id);
        } else {
          this.newBoardId = 'board-' + crypto.randomUUID();
          this.error.set('A dashboard with this identity already exists. Confirm again to create a new one.');
        }
      } else {
        const reason = serverSaveReason(error);
        this.error.set(reason
          ? `The dashboard was not saved: ${reason}`
          : 'The dashboard could not be saved. Your choice is kept; try again.');
      }
    } finally {
      this.saving.set(false);
    }
  }
}
