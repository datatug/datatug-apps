import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  IonButton,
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
    RouterLink,
    ListCardComponent,
    IonButton,
    IonIcon,
    IonItem,
    IonLabel,
    IonList,
    IonSelect,
    IonSelectOption,
  ],
  template: `
    <sneat-datatug-list-card
      cardTitle="Boards"
      filterNoun="boards"
      testId="hosted-boards-card"
      [count]="scope.admitted() && !loading() && !error() ? boards().length : undefined"
      [filterable]="scope.admitted()"
      [hideSort]="!boards().length"
      [matchCount]="filteredBoards().length"
      [sortOptions]="sortOptions"
      [syncUrl]="true"
      [(filter)]="filter"
      [(sort)]="sort"
      [(direction)]="direction"
    >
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
          @if (scope.canWrite()) {
            <ion-item lines="full"
              ><ion-label>New board</ion-label>
              <ion-button
                slot="end"
                [routerLink]="newHref()"
                [queryParams]="{ environment: scope.environment() }"
                >Create board</ion-button
              ></ion-item
            >
          }
          @if (!loading() && !error() && !boards().length) {
            <ion-item lines="none"
              ><ion-label color="medium">No boards yet.</ion-label></ion-item
            >
          }
        }
      </ion-list>
      <ion-list listRows aria-label="Project boards">
        @for (board of filteredBoards(); track board.id) {
            <ion-item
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
              <ion-label>{{ board.title || board.id }}</ion-label></ion-item
            >
          }
      </ion-list>
    </sneat-datatug-list-card>
  `,
})
export class HostedBoardListComponent {
  readonly scope = inject(HostedBoardScope);
  private readonly api = inject(ProjectAssetsApiService);
  readonly boards = signal<{ id: string; title?: string }[]>([]);
  protected readonly sortOptions = [SORT_BY_NAME] as const;
  readonly filter = signal('');
  readonly sort = signal<string>(SORT_BY_NAME.id);
  readonly direction = signal<ListSortDirection>('asc');
  protected readonly filteredBoards = computed(() => {
    const filter = this.filter();
    const direction = this.direction();
    return this.boards()
      .filter((board) => matchesListFilter(filter, board.title, board.id))
      .sort((a, b) =>
        applyListDirection(
          compareNames(a.title || a.id, b.title || b.id),
          direction,
        ),
      );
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
    effect((onCleanup) => {
      const admitted = this.scope.admitted();
      const identity = this.scope.identity();
      const generation = ++this.generation;
      let cancelled = false;
      const current = () =>
        !cancelled &&
        generation === this.generation &&
        this.scope.identity() === identity &&
        this.scope.admitted();
      this.boards.set([]);
      this.error.set('');
      this.loading.set(false);
      if (!admitted) return;
      untracked(() => {
        const ref = this.scope.page.ref();
        if (!ref) return;
        this.loading.set(true);
        void firstValueFrom(this.api.boards(ref, this.scope.environment()))
          .then((boards) => {
            if (current()) this.boards.set(boards);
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
