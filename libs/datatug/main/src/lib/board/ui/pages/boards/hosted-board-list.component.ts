import { isSharedProjectRef } from '../../../../core/project-context';
import { ProjectLifecycleService } from '../../../../project/lifecycle/project-lifecycle.service';
import { projectItemScope } from '../../../../project/lifecycle/project-item-scope';
import { DatePipe } from '@angular/common';
import { IProjBoard } from '../../../../models/definition/project';
import { ProjectFavoritesService } from '../../../../services/project/project-favorites.service';
import { SelectableChipsComponent } from '../../../../components/selectable-chips/selectable-chips.component';
import { IonCard, IonItemDivider, IonChip } from '@ionic/angular';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  Injector,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  IonButton,
  IonButtons,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonSelect,
  IonSelectOption,
} from '@ionic/angular';
import { firstValueFrom } from 'rxjs';
import { ListCardComponent } from '../../../../components/list-card/list-card.component';
import { matchesListFilter } from '../../../../components/list-card/list-filter';
import {
  ListSortDirection,
  SORT_BY_NAME,
  SORT_BY_NEWEST,
  applyListDirection,
  compareNames,
} from '../../../../components/list-card/list-sort';
import { HostedBoardScope } from '../../../core/hosted-board-scope';
import { ProjectAssetsApiService } from '../../../../services/project/project-assets-api.service';
import { projectPageHref } from '../../../../nav/project-page-href';
import { detectiveErrorMessage } from '../../../../detective/detective-client.service';
@Component({
  selector: 'sneat-datatug-hosted-board-list',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [HostedBoardScope],
  imports: [
    RouterLink, DatePipe, SelectableChipsComponent, IonCard, IonItemDivider, IonChip,
    ListCardComponent,
    IonButton,
    IonButtons,
    IonIcon,
    IonItem,
    IonLabel,
    IonList,
    IonSelect,
    IonSelectOption,
  ],
  styles: ['.board-row { display:flex; align-items:center; } .board-row ion-item { flex:1; min-width:0; } .board-row ion-button { min-width:44px; min-height:44px; }'],
  template: `
    @if (managementError()) { <p role="alert">{{ managementError() }}</p> }
    @if (favoriteState()?.error) { <p role="alert">{{ favoriteState()?.error }} <ion-button size="small" fill="clear" (click)="retryFavorites()">Retry favorites</ion-button></p> }
    @if (favoriteBoards().length) {
      <ion-card role="region" aria-label="Favorite boards">
        <ion-item-divider color="light"><ion-label>Favorite boards</ion-label></ion-item-divider>
        <ion-list>@for (board of favoriteBoards(); track board.id) {
          <div class="board-row"><ion-item [routerLink]="href(board.id)" [queryParams]="{ environment: scope.environment() }"><ion-label>{{ board.title || board.id }}
                @if (board.tags?.length) { <p>@for (tag of board.tags; track tag) { <ion-chip color="medium">{{ tag }}</ion-chip> }</p> }
                @if (sort() === 'newest') { <p>{{ board.updatedAt ? (board.updatedAt | date:'mediumDate') : 'Last modified unavailable' }}</p> }
              </ion-label></ion-item><ion-buttons><ion-button fill="clear" color="medium" title="Manage board" aria-label="Manage board" [disabled]="!canManage(board)" (click)="manageBoard(board)"><ion-icon slot="icon-only" name="ellipsis-horizontal-outline" /></ion-button></ion-buttons></div>
        }</ion-list>
      </ion-card>
    }

    <sneat-datatug-list-card
      cardTitle="Boards"
      filterNoun="boards"
      testId="hosted-boards-card"
      [count]="scope.admitted() && !loading() && !error() ? boards().length : undefined"
      [filterable]="scope.admitted()"
      [hideSort]="!boards().length"
      [matchCount]="filteredBoards().length"
      [sortOptions]="sortOptions"
      [sortAsSelect]="true"
      [syncUrl]="true"
      [(filter)]="filter"
      [(sort)]="sort"
      [(direction)]="direction"
    >
      <ion-button listActions size="small" fill="outline" [disabled]="!scope.canWrite()" [routerLink]="scope.canWrite() ? newHref() : undefined" [queryParams]="{ environment: scope.environment() }">+ New board</ion-button>
      @if (tagItems().length) { <sneat-datatug-selectable-chips listFilters groupLabel="Tags" [items]="tagItems()" [(selected)]="selectedTags" /> }
      <ion-list>
        <ion-item lines="full"
          ><ion-label>Environment</ion-label
          ><ion-select
            aria-label="Board environment"
            [value]="scope.environment()"
            (ionChange)="scope.choose($event.detail.value)"
          >
            @for (env of scope.environments(); track env) {
              <ion-select-option [value]="env">{{ env }}</ion-select-option>
            }
          </ion-select></ion-item
        >
        @if (scope.loading() || loading()) {
          <ion-item lines="none"
            ><ion-label role="status">Loading boards…</ion-label></ion-item
          >
        }
        @if (scope.error()) {
          <ion-item lines="none"
            ><ion-label role="alert" class="ion-text-wrap">{{
              scope.error()
            }}</ion-label>
            <ion-button slot="end" (click)="reload()"
              >Retry project access</ion-button
            ></ion-item
          >
        }
        @if (!scope.loading() && !scope.error() && !scope.admitted()) {
          <ion-item lines="none"
            ><ion-label role="status" class="ion-text-wrap"
              >Choose an available environment to view boards.</ion-label
            ></ion-item
          >
        }
        @if (error()) {
          <ion-item lines="none"
            ><ion-label role="alert" class="ion-text-wrap">{{
              error()
            }}</ion-label>
            <ion-button slot="end" (click)="reload()"
              >Retry loading boards</ion-button
            ></ion-item
          >
        }
        @if (scope.admitted()) {
          @if (!loading() && !error() && !boards().length) {
            <ion-item lines="none"
              ><ion-label color="medium">No boards yet.</ion-label></ion-item
            >
          }
        }
      </ion-list>
      <ion-list listRows aria-label="Project boards">
        @for (board of filteredBoards(); track board.id) {
            <div class="board-row"><ion-item
              detail
              [lines]="$last ? 'none' : undefined"
              [routerLink]="href(board.id)"
              [queryParams]="{ environment: scope.environment() }"
              ><ion-icon
                name="easel-outline"
                slot="start"
                color="medium"
                aria-hidden="true"
              />
              <ion-label>{{ board.title || board.id }}
                @if (board.tags?.length) { <p>@for (tag of board.tags; track tag) { <ion-chip color="medium">{{ tag }}</ion-chip> }</p> }
                @if (sort() === 'newest') { <p>{{ board.updatedAt ? (board.updatedAt | date:'mediumDate') : 'Last modified unavailable' }}</p> }
              </ion-label></ion-item><ion-buttons><ion-button fill="clear" color="medium" title="Manage board" aria-label="Manage board" [disabled]="!canManage(board)" (click)="manageBoard(board)"><ion-icon slot="icon-only" name="ellipsis-horizontal-outline" /></ion-button></ion-buttons></div>
          }
      </ion-list>
    </sneat-datatug-list-card>
  `,
})
export class HostedBoardListComponent {
  readonly scope = inject(HostedBoardScope);
  private readonly destroy = inject(DestroyRef);
  private readonly injector = inject(Injector);
  private readonly managementScope = projectItemScope(() => this.scope.page.ref(), () => this.scope.environment());
  private readonly loadedManagement = signal<{identity: string; rows: IProjBoard[]; ids: Map<IProjBoard, string>} | undefined>(undefined);
  readonly managing = signal(false);
  readonly managementError = signal('');
  canManage(board: IProjBoard): boolean {
    const loaded = this.loadedManagement(), ref = this.scope.page.ref();
    return !this.destroy.destroyed && !!ref && isSharedProjectRef(ref) && this.scope.admitted() &&
      !this.scope.loading() && !this.scope.error() && !this.loading() && !this.error() && !this.managing() &&
      loaded?.identity === this.managementScope() && loaded.rows === this.boards() && loaded.rows.includes(board) && loaded.ids.get(board) === board.id;
  }
  async manageBoard(board: IProjBoard): Promise<void> {
    if (!this.canManage(board)) return;
    const ref = this.scope.page.ref(), loaded = this.loadedManagement(), generation = this.generation;
    const identity = this.scope.identity(), id = board.id;
    const current = () => !this.destroy.destroyed && generation === this.generation && this.scope.admitted() &&
      identity === this.scope.identity() && loaded === this.loadedManagement() && loaded?.identity === this.managementScope() &&
      loaded.rows === this.boards() && loaded.rows.includes(board) && board.id === id && loaded.ids.get(board) === id;
    this.managing.set(true); this.managementError.set('');
    try {
      const result = await this.injector.get(ProjectLifecycleService).manage(ref, {kind: 'board', id: board.id}, board.title || board.id,
        {environment: this.scope.environment(), scopeCurrent: current});
      if (current() && result?.refresh) this.reload();
    } catch { if (current()) this.managementError.set('Board usage could not be opened. Try again.'); }
    finally { if (!this.destroy.destroyed) this.managing.set(false); }
  }
  private readonly api = inject(ProjectAssetsApiService);
  readonly boards = signal<IProjBoard[]>([]);
  readonly favorites = inject(ProjectFavoritesService);
  readonly favoriteState = computed(() => this.favorites.state(this.scope.page.ref()));
  readonly favoriteBoards = computed(() => { const ref = this.scope.page.ref(); return ref ? this.boards().filter(board => this.favorites.contains(ref, 'board', board.id)) : []; });
  retryFavorites(): void { this.favorites.load(this.scope.page.ref(), true); }
  readonly selectedTags = signal<ReadonlySet<string>>(new Set());
  readonly tagItems = computed(() => [...new Set(this.boards().flatMap(board => board.tags ?? []))].sort(compareNames).map(tag => ({ id: tag, label: tag })));
  protected readonly sortOptions = [SORT_BY_NAME, { ...SORT_BY_NEWEST, label: 'Last modified' }] as const;
  readonly filter = signal('');
  readonly sort = signal<string>(SORT_BY_NAME.id);
  readonly direction = signal<ListSortDirection>('asc');
  protected readonly filteredBoards = computed(() => {
    const filter = this.filter();
    const direction = this.direction();
    return this.boards()
      .filter((board) => (!this.selectedTags().size || (board.tags ?? []).some(tag => this.selectedTags().has(tag))) && matchesListFilter(filter, board.title, board.id, ...(board.tags ?? [])))
      .sort((a, b) => {
        if (this.sort() === SORT_BY_NEWEST.id) {
          const left = a.updatedAt ? Date.parse(a.updatedAt) : NaN, right = b.updatedAt ? Date.parse(b.updatedAt) : NaN;
          if (Number.isFinite(left) && !Number.isFinite(right)) return -1;
          if (!Number.isFinite(left) && Number.isFinite(right)) return 1;
          if (Number.isFinite(left) && Number.isFinite(right) && left !== right) return applyListDirection(left - right, direction);
        }
        return applyListDirection(compareNames(a.title || a.id, b.title || b.id), direction);
      });
  });
  readonly error = signal('');
  readonly loading = signal(false);
  private generation = 0;
  reload(): void {
    this.generation++;
    this.boards.set([]);
    this.error.set('');
    this.loading.set(true);
    this.scope.refresh();
  }
  constructor() {
    effect(() => { if (this.scope.admitted()) this.favorites.load(this.scope.page.ref()); });
    effect((onCleanup) => {
      const admitted = this.scope.admitted();
      const identity = this.scope.identity();
      const managementIdentity = this.managementScope();
      this.selectedTags.set(new Set());
      const generation = ++this.generation;
      let cancelled = false;
      const current = () =>
        !cancelled &&
        generation === this.generation &&
        this.scope.identity() === identity &&
        this.scope.admitted();
      this.boards.set([]);
      this.loadedManagement.set(undefined);
      this.managementError.set('');
      this.error.set('');
      this.loading.set(false);
      if (!admitted) return;
      untracked(() => {
        const ref = this.scope.page.ref();
        if (!ref) return;
        this.loading.set(true);
        void firstValueFrom(this.api.boards(ref, this.scope.environment()))
          .then((boards) => {
            if (current() && managementIdentity === this.managementScope()) { this.boards.set(boards); this.loadedManagement.set({identity: managementIdentity, rows: boards, ids: new Map(boards.map(board => [board, board.id]))}); }
          })
          .catch((error) => {
            if (current()) this.error.set(detectiveErrorMessage(error, true));
          })
          .finally(() => {
            if (current()) this.loading.set(false);
          });
      });
      onCleanup(() => {
        cancelled = true;
      });
    });
  }
  newHref() {
    return projectPageHref(this.scope.page.ref(), ['boards', 'new']);
  }
  href(id: string) {
    return projectPageHref(this.scope.page.ref(), ['board', id]);
  }
}
