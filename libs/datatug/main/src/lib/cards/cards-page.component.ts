import { DemoMutationActionsComponent } from '../project/new-project/demo-mutation-actions.component';
import { ProjectLifecycleService } from '../project/lifecycle/project-lifecycle.service';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  Injector,
  signal,
  untracked,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  IonBackButton,
  IonButton,
  IonBadge,
  IonButtons,
  IonChip,
  IonContent,
  IonHeader,
  IonIcon,
  IonItem,
  IonLabel,
  IonList,
  IonMenuButton,
  IonNote,
  IonSkeletonText,
  IonToolbar,
} from '@ionic/angular';
import { addIcons } from 'ionicons';
import { addOutline, idCardOutline, ellipsisHorizontalOutline } from 'ionicons/icons';
import type { ProjectCardBrief } from '@datatug/board-models';
import { ErrorStateComponent } from '../components/error-state/error-state.component';
import { ListCardComponent } from '../components/list-card/list-card.component';
import { matchesListFilter } from '../components/list-card/list-filter';
import {
  ListSortDirection,
  SORT_BY_NAME,
  SORT_BY_NEWEST,
} from '../components/list-card/list-sort';
import { NoticeCardComponent } from '../components/notice-card/notice-card.component';
import { PageContentComponent } from '../components/page-content/page-content.component';
import { sortByNameOrCreatedAt } from '../lists/created-at-sort';
import { SneatDatatugPageTitleComponent } from '../components/page-title/sneat-datatug-page-title.component';
import { DatatugCoreModule } from '../core/datatug-core.module';
import { DatatugServicesNavModule } from '../services/nav/datatug-services-nav.module';
import { DatatugServicesProjectModule } from '../services/project/datatug-services-project.module';
import { DatatugServicesStoreModule } from '../services/repo/datatug-services-store.module';
import { DatatugServicesUnsortedModule } from '../services/unsorted/datatug-services-unsorted.module';
import { injectCardsContext } from './cards-context';
import { displayLabel, parameterChips } from './card-model';
import { ProjectCardsService } from './project-cards.service';

addIcons({ addOutline, idCardOutline, ellipsisHorizontalOutline });

interface CardRow {
  readonly card: ProjectCardBrief;
  readonly chips: string[];
  readonly display: string;
}

/**
 * Cards list: every project card with what it needs (parameter chips such as
 * `customerId ← Customer.CustomerID`) and how it shows beside a grid.
 *
 * Flow: Cards ──"New card"──▶ cards/new ──Save──▶ card/:id ──Back/Delete──▶ Cards
 */
@Component({
  selector: 'sneat-datatug-cards-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `.card-link { color: inherit; text-decoration: none; display: flex; align-items: center; min-height: 44px; box-sizing: border-box; padding-block: 8px; }`,
  imports: [
    DemoMutationActionsComponent,
    DatatugCoreModule,
    DatatugServicesNavModule,
    DatatugServicesProjectModule,
    DatatugServicesStoreModule,
    DatatugServicesUnsortedModule,
    RouterLink,
    ErrorStateComponent,
    ListCardComponent,
    NoticeCardComponent,
    PageContentComponent,
    SneatDatatugPageTitleComponent,
    IonBackButton,
    IonButton,
    IonBadge,
    IonButtons,
    IonChip,
    IonContent,
    IonHeader,
    IonIcon,
    IonItem,
    IonLabel,
    IonList,
    IonMenuButton,
    IonNote,
    IonSkeletonText,
    IonToolbar,
  ],
  template: `
    <ion-header>
      <ion-toolbar color="light">
        <ion-buttons slot="start">
          <ion-back-button [defaultHref]="ctx.href('overview')" />
          <ion-menu-button />
        </ion-buttons>
        <sneat-datatug-page-title pageTitle="Cards" />
        @if (ctx.canWrite() && !ctx.needsEnvironment()) {
          <ion-buttons slot="end">
            <ion-button [routerLink]="ctx.url(['cards', 'new'])">
              <ion-icon slot="start" name="add-outline" />
              New card
            </ion-button>
          </ion-buttons>
        }
      <ion-buttons slot="end"><sneat-datatug-demo-mutation-actions [projectRef]="ctx.ref()" primary="New card" /></ion-buttons>
  </ion-toolbar>
    </ion-header>

    <ion-content color="light">
      <sneat-datatug-page-content>
        @if (ctx.needsEnvironment()) {
          <sneat-datatug-notice-card cardTitle="Choose an environment">
            <p>
              Cards of a shared project live in an environment. Add
              <code>?environment=&lt;name&gt;</code> to the address, or open the
              project from an environment.
            </p>
          </sneat-datatug-notice-card>
        } @else if (error(); as failure) {
          <sneat-datatug-error-state
            what="the cards"
            [error]="failure"
            (retry)="reload()"
          />
        } @else {
          <sneat-datatug-list-card
            cardTitle="Cards"
            filterNoun="cards"
            testId="cards-list-card"
            [count]="rows()?.length"
            [matchCount]="visible().length"
            [hideSort]="!rows()?.length"
            [sortOptions]="sortOptions"
            [syncUrl]="true"
            [(filter)]="filter"
            [(sort)]="sort"
            [(direction)]="direction"
          >
            @if (!rows()) {
              <ion-list aria-label="Loading cards" lines="full">
                @for (n of [1, 2, 3]; track n) {
                  <ion-item>
                    <ion-label>
                      <ion-skeleton-text [animated]="true" style="width: 40%" />
                      <ion-skeleton-text [animated]="true" style="width: 70%" />
                    </ion-label>
                  </ion-item>
                }
              </ion-list>
            }
            @if (rows()) {
              <ion-list listRows aria-label="Project cards">
                @for (row of visible(); track row.card.id) {
                  <ion-item
                    [lines]="$last ? 'none' : undefined"
                  >
                    <ion-icon
                      slot="start"
                      name="id-card-outline"
                      color="medium"
                      aria-hidden="true"
                    />
                    <ion-label>
                      <h2>
                        <a class="card-link" [routerLink]="ctx.url(['card', row.card.id])"><strong>{{ row.card.title || row.card.id }}</strong></a>
                      </h2>
                      @if (row.card.description) {
                        <p>{{ row.card.description }}</p>
                      }
                      @if (row.chips.length) {
                        <p>
                          @for (chip of row.chips; track chip) {
                            <ion-chip outline>{{ chip }}</ion-chip>
                          }
                        </p>
                      }
                    </ion-label>
                    <ion-badge slot="end" color="medium">{{
                      row.display
                    }}</ion-badge>
                    <ion-buttons slot="end"><ion-button fill="clear" color="medium" [attr.aria-label]="'Manage card ' + (row.card.title || row.card.id)" title="Manage card" (click)="manageCard(row.card)"><ion-icon slot="icon-only" name="ellipsis-horizontal-outline" /></ion-button></ion-buttons>
                  </ion-item>
                } @empty {
                  <ion-item lines="none" data-testid="cards-empty">
                    <ion-label color="medium">
                      <h2>No cards yet</h2>
                      <p>
                        A card shows one thing about a record: a customer, an
                        order, a device. Select a matching cell in a table or a
                        query result and the card appears beside the grid,
                        ready to read without leaving the data.
                      </p>
                    </ion-label>
                    @if (ctx.canWrite()) {
                      <ion-button
                        slot="end"
                        [routerLink]="ctx.url(['cards', 'new'])"
                      >
                        <ion-icon slot="start" name="add-outline" />
                        New card
                      </ion-button>
                    }
                  </ion-item>
                }
              </ion-list>
            }
            @if (rows() && !ctx.canWrite()) {
              <ion-list listFooter>
                <ion-item lines="none">
                  <ion-note>Cards of this project are read-only here.</ion-note>
                </ion-item>
              </ion-list>
            }
          </sneat-datatug-list-card>
        }
      </sneat-datatug-page-content>
    </ion-content>
  `,
})
export class CardsPageComponent {
  private readonly cards = inject(ProjectCardsService);
  private readonly injector = inject(Injector);
  protected readonly ctx = injectCardsContext();

  protected readonly briefs = signal<ProjectCardBrief[] | undefined>(undefined);
  protected readonly error = signal<unknown>(undefined);
  protected readonly filter = signal('');
  protected readonly sortOptions = [SORT_BY_NAME, SORT_BY_NEWEST] as const;
  protected readonly sort = signal<string>(SORT_BY_NAME.id);
  protected readonly direction = signal<ListSortDirection>('asc');
  private readonly reloads = signal(0);
  private forceReload = false;
  private readonly loadedScope = signal<(() => boolean) | undefined>(undefined);
  protected async manageCard(card: ProjectCardBrief): Promise<void> {
    const loaded = this.loadedScope();
    const ref = this.ctx.ref(), environment = this.ctx.environment();
    if (!loaded?.() || !ref || this.ctx.needsEnvironment() || !this.briefs()?.includes(card)) return;
    const current = () => loaded === this.loadedScope() && loaded() && this.ctx.ref() === ref && this.ctx.environment() === environment && !!this.briefs()?.includes(card);
    try {
      const result = await this.injector.get(ProjectLifecycleService).manage(ref, {kind: 'card', id: card.id}, card.title || card.id, {environment,
        scopeCurrent: current});
      if (result?.refresh && current()) this.reload();
    } catch {
      if (current()) this.error.set(new Error('Project usage could not be opened. Try again.'));
    }
  }

  protected readonly rows = computed<CardRow[] | undefined>(() =>
    this.briefs()?.map((card) => ({
      card,
      chips: parameterChips(card),
      display: displayLabel(card.display),
    })),
  );
  protected readonly visible = computed(() => {
    const filter = this.filter();
    const matching = (this.rows() ?? []).filter((r) =>
      matchesListFilter(
        filter,
        r.card.title,
        r.card.id,
        r.card.description,
        ...r.chips,
      ),
    );
    return sortByNameOrCreatedAt(
      matching.map((row) => ({
        row,
        name: row.card.title || row.card.id,
        createdAt: row.card.createdAt,
      })),
      this.sort(),
      this.direction(),
    ).map((entry) => entry.row);
  });

  constructor() {
    effect((onCleanup) => {
      const ref = this.ctx.ref();
      const environment = this.ctx.environment();
      const readIdentity = this.ctx.readIdentity();
      const blocked = this.ctx.needsEnvironment();
      this.reloads();
      this.loadedScope.set(undefined);
      untracked(() => {
        this.briefs.set(undefined);
        this.error.set(undefined);
      });
      if (!ref || blocked) return;
      const force = this.forceReload;
      this.forceReload = false;
      let active = true;
      const current = () => active && this.ctx.readIdentity() === readIdentity && this.ctx.ref() === ref && this.ctx.environment() === environment && !this.ctx.needsEnvironment();
      const subscription = this.cards
        .listCards(ref, environment, force)
        .subscribe({
          next: (briefs) => { if (current()) { this.loadedScope.set(current); this.briefs.set(briefs); } },
          error: (err: unknown) => { if (current()) this.error.set(err ?? new Error()); },
        });
      onCleanup(() => { active = false; subscription.unsubscribe(); });
    });
  }

  /** Ionic keeps routed pages alive: re-entering shows the cards as saved elsewhere. */
  ionViewWillEnter(): void {
    if (this.briefs()) this.reload();
  }

  protected reload(): void {
    this.forceReload = true;
    this.reloads.update((n) => n + 1);
  }
}
